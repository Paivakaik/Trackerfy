import { prisma } from "@/lib/prisma";
import { displayUtmName, normalizeUtmName } from "@/lib/scope";

export type Level = "account" | "campaign" | "adset" | "ad";

type Acc = {
  name: string;
  parent: string | null;
  spend: number;
  impressions: number;
  linkClicks: number;
  videoHook: number;
  videoHold: number;
  metaLpv: number;
  metaIc: number;
  clicks: Set<string>;
  pageViews: Set<string>;
  ics: Set<string>;
  salesInit: Set<string>;
  salesApproved: Set<string>;
  revenue: number;
};

type SpendLike = {
  amount: number;
  impressions: number | null;
  linkClicks: number | null;
  videoHook: number | null;
  videoHold: number | null;
  landingPageViews: number | null;
  initiateCheckouts: number | null;
};

type EventLike = {
  type: string;
  sessionId: string;
  saleStatus: string | null;
  value: number | null;
  netValue: number | null;
};

const SPEND_SELECT = {
  amount: true,
  impressions: true,
  linkClicks: true,
  videoHook: true,
  videoHold: true,
  landingPageViews: true,
  initiateCheckouts: true,
} as const;

class Table {
  rows = new Map<string, Acc>();

  get(key: string, name: string, parent: string | null = null): Acc {
    let row = this.rows.get(key);
    if (!row) {
      row = {
        name,
        parent,
        spend: 0,
        impressions: 0,
        linkClicks: 0,
        videoHook: 0,
        videoHold: 0,
        metaLpv: 0,
        metaIc: 0,
        clicks: new Set(),
        pageViews: new Set(),
        ics: new Set(),
        salesInit: new Set(),
        salesApproved: new Set(),
        revenue: 0,
      };
      this.rows.set(key, row);
    }
    if (!row.parent && parent) row.parent = parent;
    return row;
  }

  addSpend(row: Acc, s: SpendLike) {
    row.spend += s.amount;
    row.impressions += s.impressions ?? 0;
    row.linkClicks += s.linkClicks ?? 0;
    row.videoHook += s.videoHook ?? 0;
    row.videoHold += s.videoHold ?? 0;
    row.metaLpv += s.landingPageViews ?? 0;
    row.metaIc += s.initiateCheckouts ?? 0;
  }

  addEvent(row: Acc, e: EventLike) {
    if (e.type === "CLICK") row.clicks.add(e.sessionId);
    else if (e.type === "PAGE_VIEW") row.pageViews.add(e.sessionId);
    else if (e.type === "INITIATE_CHECKOUT") row.ics.add(e.sessionId);
    else if (e.type === "PURCHASE") {
      row.salesInit.add(e.sessionId);
      if (e.saleStatus && e.saleStatus !== "pending") {
        row.salesApproved.add(e.sessionId);
        if (e.saleStatus === "paid") row.revenue += e.netValue ?? e.value ?? 0;
      }
    }
  }
}

export type RowExtra = { status: string | null; budget: number | null; budgetType: "daily" | "lifetime" | null };

function finalize(key: string, r: Acc, extra?: RowExtra) {
  // Cliques e ICs: os da Meta quando existem (como na UTMify); senão, os do
  // script instalado no site.
  const clicks = r.linkClicks > 0 ? r.linkClicks : r.clicks.size;
  const ics = r.metaIc > 0 ? r.metaIc : r.ics.size;
  const approved = r.salesApproved.size;
  const profit = r.revenue - r.spend;
  return {
    key,
    name: r.name,
    parent: r.parent,
    status: extra?.status ?? null,
    budget: extra?.budget ?? null,
    budgetType: extra?.budgetType ?? null,
    spend: r.spend,
    impressions: r.impressions,
    clicks,
    pageViews: r.metaLpv > 0 ? r.metaLpv : r.pageViews.size,
    ics,
    salesInit: r.salesInit.size,
    salesApproved: approved,
    revenue: r.revenue,
    profit,
    roas: r.spend > 0 ? r.revenue / r.spend : null,
    roi: r.spend > 0 ? r.revenue / r.spend : null,
    margin: r.revenue > 0 ? (profit / r.revenue) * 100 : null,
    cpa: approved > 0 ? r.spend / approved : null,
    cpi: ics > 0 ? r.spend / ics : null,
    convRate: clicks > 0 ? (approved / clicks) * 100 : 0,
    cpc: r.linkClicks > 0 ? r.spend / r.linkClicks : null,
    cpm: r.impressions > 0 ? (r.spend / r.impressions) * 1000 : null,
    ctr: r.impressions > 0 ? (r.linkClicks / r.impressions) * 100 : null,
    hookRate: r.impressions > 0 ? (r.videoHook / r.impressions) * 100 : null,
    holdRate: r.videoHook > 0 ? (r.videoHold / r.videoHook) * 100 : null,
  };
}

const EVENT_SELECT = {
  productId: true,
  type: true,
  sessionId: true,
  utmCampaign: true,
  utmMedium: true,
  utmContent: true,
  saleStatus: true,
  value: true,
  netValue: true,
} as const;

export type MetricRow = ReturnType<typeof finalize>;

// Monta as linhas (conta / campanha / conjunto / anúncio) com gasto da Meta e
// vendas do período. Usado pela tela Meta e pelo motor de regras.
export async function buildRows(
  productWhere: { productId?: string },
  level: Level,
  start: Date,
  end: Date
) {
  const events = await prisma.event.findMany({
    where: { ...productWhere, createdAt: { gte: start, lte: end } },
    select: EVENT_SELECT,
  });

  // Selo "todas as vendas trackeadas": vendas pagas que chegaram sem campanha.
  const paidSales = events.filter((e) => e.type === "PURCHASE" && e.saleStatus === "paid");
  const tracking = {
    paid: paidSales.length,
    untracked: paidSales.filter((e) => !e.utmCampaign).length,
  };

  const table = new Table();
  const extras = new Map<string, RowExtra>();
  const period = { periodStart: { gte: start }, periodEnd: { lte: end } };

  if (level === "account") {
    const [connections, spendRows] = await Promise.all([
      prisma.adConnection.findMany({
        where: { ...productWhere, adAccountId: { not: null } },
        select: { productId: true, adAccountId: true, adAccountName: true, tokenExpiresAt: true },
      }),
      prisma.adSpend.findMany({
        where: { ...productWhere, campaign: "__all__", ...period },
        select: { productId: true, ...SPEND_SELECT },
      }),
    ]);
    const keyByProduct = new Map<string, string>();
    for (const c of connections) {
      const key = c.adAccountId!;
      keyByProduct.set(c.productId, key);
      table.get(key, c.adAccountName || key);
      const expired = c.tokenExpiresAt ? c.tokenExpiresAt.getTime() < Date.now() : false;
      extras.set(key, { status: expired ? "EXPIRED" : "ACTIVE", budget: null, budgetType: null });
    }
    for (const s of spendRows) {
      const key = keyByProduct.get(s.productId);
      if (key) table.addSpend(table.get(key, key), s);
    }
    for (const e of events) {
      const key = keyByProduct.get(e.productId);
      if (key) table.addEvent(table.get(key, key), e);
    }
  } else if (level === "campaign") {
    const [spendRows, statusRows] = await Promise.all([
      prisma.adSpend.findMany({
        where: { ...productWhere, campaign: { not: "__all__" }, ...period },
        select: { campaign: true, ...SPEND_SELECT },
      }),
      prisma.campaignStatus.findMany({
        where: productWhere,
        select: { campaign: true, status: true, dailyBudget: true, lifetimeBudget: true },
      }),
    ]);
    for (const s of statusRows) {
      extras.set(normalizeUtmName(s.campaign), {
        status: s.status,
        budget: s.dailyBudget ?? s.lifetimeBudget ?? null,
        budgetType: s.dailyBudget != null ? "daily" : s.lifetimeBudget != null ? "lifetime" : null,
      });
    }
    for (const s of spendRows) table.addSpend(table.get(normalizeUtmName(s.campaign), s.campaign), s);
    for (const e of events) {
      if (!e.utmCampaign) continue;
      table.addEvent(table.get(normalizeUtmName(e.utmCampaign), displayUtmName(e.utmCampaign)), e);
    }
  } else {
    // Conjunto <-> utm_medium, anúncio <-> utm_content (padrão "nome|id").
    const spendRows = await prisma.adSpendBreakdown.findMany({
      where: { ...productWhere, level, ...period },
      select: { campaign: true, adset: true, ad: true, ...SPEND_SELECT },
    });
    for (const s of spendRows) {
      const name = level === "adset" ? s.adset : s.ad;
      if (!name) continue;
      const parent = level === "adset" ? s.campaign : `${s.campaign} › ${s.adset}`;
      table.addSpend(table.get(normalizeUtmName(name), name, parent), s);
    }
    for (const e of events) {
      const raw = level === "adset" ? e.utmMedium : e.utmContent;
      if (!raw) continue;
      const campaignName = e.utmCampaign ? displayUtmName(e.utmCampaign) : null;
      const parent =
        level === "adset"
          ? campaignName
          : [campaignName, e.utmMedium ? displayUtmName(e.utmMedium) : null].filter(Boolean).join(" › ") || null;
      table.addEvent(table.get(normalizeUtmName(raw), displayUtmName(raw), parent), e);
    }
  }

  if (level === "adset" || level === "ad") {
    const entities = await prisma.metaEntity.findMany({
      where: { ...productWhere, level },
      select: { nameKey: true, status: true, dailyBudget: true, lifetimeBudget: true },
    });
    for (const e of entities) {
      const prev = extras.get(e.nameKey);
      // Nomes repetidos: basta um ativo pra linha contar como ativa.
      if (prev && prev.status === "ACTIVE") continue;
      extras.set(e.nameKey, {
        status: e.status,
        budget: e.dailyBudget ?? e.lifetimeBudget ?? null,
        budgetType: e.dailyBudget != null ? "daily" : e.lifetimeBudget != null ? "lifetime" : null,
      });
    }
  }

  const campaigns = Array.from(table.rows.entries())
    .map(([key, r]) => finalize(key, r, extras.get(key)))
    .sort((a, b) => b.salesApproved - a.salesApproved || b.revenue - a.revenue || b.spend - a.spend);

  return { campaigns, tracking };
}
