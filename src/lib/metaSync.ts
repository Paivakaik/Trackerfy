import { prisma } from "@/lib/prisma";
import {
  fetchDailyCampaignSpend,
  fetchCampaignStatuses,
  fetchDailyBreakdownSpend,
  type DailyBreakdownSpend,
} from "@/lib/meta";
import type { AdConnection } from "@prisma/client";
import { subDays, format } from "date-fns";
import { dayBoundsBRT } from "@/lib/dateRanges";

// Sincroniza os últimos `daysBack` dias (padrão 3, para cobrir atraso de
// atribuição/fuso horário) de gasto por campanha da Meta Ads para dentro do
// AdSpend. Cada dia gera uma linha por campanha (source="meta") mais uma
// linha "__all__" com o total do dia, para que o filtro "todas as campanhas"
// funcione mesmo que o nome da campanha na Meta não bata com o utm_campaign.
export async function syncMetaAdConnection(connection: AdConnection, daysBack = 3) {
  if (!connection.adAccountId) {
    throw new Error("Nenhuma conta de anúncios selecionada para esta conexão");
  }

  const until = new Date();
  const since = subDays(until, daysBack - 1);
  const sinceStr = format(since, "yyyy-MM-dd");
  const untilStr = format(until, "yyyy-MM-dd");

  // A quebra por conjunto/anúncio é um "a mais": se a Meta falhar nela, o
  // gasto por campanha (que alimenta todo o resto do painel) segue normal.
  const noBreakdown = (): DailyBreakdownSpend[] => [];
  const [rows, statuses, adsetRows, adRows] = await Promise.all([
    fetchDailyCampaignSpend(connection.accessToken, connection.adAccountId, sinceStr, untilStr),
    fetchCampaignStatuses(connection.accessToken, connection.adAccountId).catch(() => []),
    fetchDailyBreakdownSpend(connection.accessToken, connection.adAccountId, "adset", sinceStr, untilStr).catch(noBreakdown),
    fetchDailyBreakdownSpend(connection.accessToken, connection.adAccountId, "ad", sinceStr, untilStr).catch(noBreakdown),
  ]);

  const totalsByDay = new Map<
    string,
    { amount: number; impressions: number; linkClicks: number; videoHook: number; videoHold: number }
  >();
  for (const row of rows) {
    const acc = totalsByDay.get(row.date) ?? {
      amount: 0,
      impressions: 0,
      linkClicks: 0,
      videoHook: 0,
      videoHold: 0,
    };
    acc.amount += row.amount;
    acc.impressions += row.impressions;
    acc.linkClicks += row.linkClicks;
    acc.videoHook += row.videoHook;
    acc.videoHold += row.videoHold;
    totalsByDay.set(row.date, acc);
  }

  const writes = [];

  for (const row of rows) {
    const { start: periodStart, end: periodEnd } = dayBoundsBRT(row.date);
    const fields = {
      amount: row.amount,
      impressions: row.impressions,
      linkClicks: row.linkClicks,
      videoHook: row.videoHook,
      videoHold: row.videoHold,
    };
    writes.push(
      prisma.adSpend.upsert({
        where: {
          productId_campaign_periodStart_periodEnd_source: {
            productId: connection.productId,
            campaign: row.campaign,
            periodStart,
            periodEnd,
            source: "meta",
          },
        },
        update: fields,
        create: {
          productId: connection.productId,
          campaign: row.campaign,
          periodStart,
          periodEnd,
          source: "meta",
          ...fields,
        },
      })
    );
  }

  for (const [dateStr, total] of totalsByDay) {
    const { start: periodStart, end: periodEnd } = dayBoundsBRT(dateStr);
    writes.push(
      prisma.adSpend.upsert({
        where: {
          productId_campaign_periodStart_periodEnd_source: {
            productId: connection.productId,
            campaign: "__all__",
            periodStart,
            periodEnd,
            source: "meta",
          },
        },
        update: total,
        create: {
          productId: connection.productId,
          campaign: "__all__",
          periodStart,
          periodEnd,
          source: "meta",
          ...total,
        },
      })
    );
  }

  for (const s of statuses) {
    writes.push(
      prisma.campaignStatus.upsert({
        where: { productId_campaign: { productId: connection.productId, campaign: s.campaign } },
        update: { status: s.status },
        create: { productId: connection.productId, campaign: s.campaign, status: s.status },
      })
    );
  }

  await prisma.$transaction(writes);

  // Soma linhas repetidas (mesmo nome de conjunto/anúncio no mesmo dia) antes
  // de gravar, porque a chave única é por nome, não por id da Meta.
  const breakdownWrites = [];
  for (const [level, list] of [["adset", adsetRows], ["ad", adRows]] as const) {
    const merged = new Map<string, DailyBreakdownSpend>();
    for (const row of list) {
      if (!row.adset) continue;
      const key = [row.date, row.campaign, row.adset, row.ad].join("\u0001");
      const acc = merged.get(key);
      if (!acc) merged.set(key, { ...row });
      else {
        acc.amount += row.amount;
        acc.impressions += row.impressions;
        acc.linkClicks += row.linkClicks;
        acc.videoHook += row.videoHook;
        acc.videoHold += row.videoHold;
      }
    }
    for (const row of merged.values()) {
      const { start: periodStart, end: periodEnd } = dayBoundsBRT(row.date);
      const fields = {
        amount: row.amount,
        impressions: row.impressions,
        linkClicks: row.linkClicks,
        videoHook: row.videoHook,
        videoHold: row.videoHold,
        periodEnd,
      };
      breakdownWrites.push(
        prisma.adSpendBreakdown.upsert({
          where: {
            productId_level_campaign_adset_ad_periodStart: {
              productId: connection.productId,
              level,
              campaign: row.campaign,
              adset: row.adset,
              ad: row.ad,
              periodStart,
            },
          },
          update: fields,
          create: {
            productId: connection.productId,
            level,
            campaign: row.campaign,
            adset: row.adset,
            ad: row.ad,
            periodStart,
            ...fields,
          },
        })
      );
    }
  }
  if (breakdownWrites.length) await prisma.$transaction(breakdownWrites);

  await prisma.adConnection.update({
    where: { id: connection.id },
    data: { lastSyncedAt: new Date(), lastSyncError: null },
  });

  return { days: totalsByDay.size, campaigns: rows.length };
}
