import { prisma } from "@/lib/prisma";
import {
  fetchDailyCampaignSpend,
  fetchCampaignStatuses,
  fetchDailyBreakdownSpend,
  fetchMetaEntities,
  type DailyBreakdownSpend,
} from "@/lib/meta";
import type { AdConnection } from "@prisma/client";
import { subDays, format } from "date-fns";
import { dayBoundsBRT } from "@/lib/dateRanges";
import { normalizeUtmName } from "@/lib/scope";

// Sincroniza os últimos `daysBack` dias (padrão 3, para cobrir atraso de
// atribuição/fuso horário) de gasto por campanha da Meta Ads para dentro do
// AdSpend. Cada dia gera uma linha por campanha (source="meta") mais uma
// linha "__all__" com o total do dia, para que o filtro "todas as campanhas"
// funcione mesmo que o nome da campanha na Meta não bata com o utm_campaign.
type Totals = {
  amount: number;
  impressions: number;
  linkClicks: number;
  videoHook: number;
  videoHold: number;
  landingPageViews: number;
  initiateCheckouts: number;
};

const METRIC_KEYS = [
  "amount",
  "impressions",
  "linkClicks",
  "videoHook",
  "videoHold",
  "landingPageViews",
  "initiateCheckouts",
] as const;

function pickMetrics(row: Totals): Totals {
  const out = {} as Totals;
  for (const k of METRIC_KEYS) out[k] = row[k];
  return out;
}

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
  const [allRows, allStatuses, allAdsetRows, allAdRows] = await Promise.all([
    fetchDailyCampaignSpend(connection.accessToken, connection.adAccountId, sinceStr, untilStr),
    fetchCampaignStatuses(connection.accessToken, connection.adAccountId).catch(() => []),
    fetchDailyBreakdownSpend(connection.accessToken, connection.adAccountId, "adset", sinceStr, untilStr).catch(noBreakdown),
    fetchDailyBreakdownSpend(connection.accessToken, connection.adAccountId, "ad", sinceStr, untilStr).catch(noBreakdown),
  ]);

  // Conta dividida entre produtos: fica só com as campanhas deste produto.
  const needle = connection.campaignFilter?.trim().toLowerCase();
  const mine = <T extends { campaign: string }>(list: T[]) =>
    needle ? list.filter((r) => r.campaign.toLowerCase().includes(needle)) : list;
  const rows = mine(allRows);
  const statuses = mine(allStatuses);
  const adsetRows = mine(allAdsetRows);
  const adRows = mine(allAdRows);

  const totalsByDay = new Map<string, Totals>();
  for (const row of rows) {
    const acc = totalsByDay.get(row.date);
    if (!acc) totalsByDay.set(row.date, pickMetrics(row));
    else for (const k of METRIC_KEYS) acc[k] += row[k];
  }

  const writes = [];

  for (const row of rows) {
    const { start: periodStart, end: periodEnd } = dayBoundsBRT(row.date);
    const fields = pickMetrics(row);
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
        update: { status: s.status, dailyBudget: s.dailyBudget, lifetimeBudget: s.lifetimeBudget },
        create: {
          productId: connection.productId,
          campaign: s.campaign,
          status: s.status,
          dailyBudget: s.dailyBudget,
          lifetimeBudget: s.lifetimeBudget,
        },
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
      else for (const k of METRIC_KEYS) acc[k] += row[k];
    }
    for (const row of merged.values()) {
      const { start: periodStart, end: periodEnd } = dayBoundsBRT(row.date);
      const fields = { ...pickMetrics(row), periodEnd };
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

  await syncMetaEntities(connection).catch(() => null);

  await prisma.adConnection.update({
    where: { id: connection.id },
    data: { lastSyncedAt: new Date(), lastSyncError: null },
  });

  return { days: totalsByDay.size, campaigns: rows.length };
}

// Atualiza a lista de campanhas/conjuntos/anúncios (ID, status, orçamento) do
// produto. Só grava o que mudou, pra ficar leve de rodar a cada poucos minutos.
export async function syncMetaEntities(connection: AdConnection) {
  if (!connection.adAccountId) return;
  const needle = connection.campaignFilter?.trim().toLowerCase();
  const all = await fetchMetaEntities(connection.accessToken, connection.adAccountId);
  const mine = needle ? all.filter((e) => e.campaign.toLowerCase().includes(needle)) : all;

  const existing = await prisma.metaEntity.findMany({ where: { productId: connection.productId } });
  const byKey = new Map(existing.map((e) => [`${e.level}:${e.metaId}`, e]));
  const seen = new Set<string>();
  const writes = [];
  for (const e of mine) {
    const key = `${e.level}:${e.metaId}`;
    seen.add(key);
    const data = {
      name: e.name,
      nameKey: normalizeUtmName(e.name),
      campaignName: e.campaign,
      status: e.status,
      dailyBudget: e.dailyBudget,
      lifetimeBudget: e.lifetimeBudget,
    };
    const old = byKey.get(key);
    if (!old) {
      writes.push(
        prisma.metaEntity.create({ data: { productId: connection.productId, level: e.level, metaId: e.metaId, ...data } })
      );
    } else if (
      old.name !== data.name ||
      old.status !== data.status ||
      old.dailyBudget !== data.dailyBudget ||
      old.lifetimeBudget !== data.lifetimeBudget ||
      old.campaignName !== data.campaignName
    ) {
      writes.push(prisma.metaEntity.update({ where: { id: old.id }, data }));
    }
  }
  const gone = existing.filter((e) => !seen.has(`${e.level}:${e.metaId}`)).map((e) => e.id);
  if (gone.length) writes.push(prisma.metaEntity.deleteMany({ where: { id: { in: gone } } }));
  if (writes.length) await prisma.$transaction(writes);
}
