import { prisma } from "@/lib/prisma";

export type AdTotals = {
  spend: number;
  impressions: number;
  linkClicks: number;
  landingPageViews: number;
  initiateCheckouts: number;
};

// Soma todas as linhas de AdSpend (lançadas manualmente ou sincronizadas da
// Meta Ads) cujo período cai dentro do intervalo [start, end] selecionado no
// painel. productId null = todos os produtos.
export async function getAdTotals(
  productId: string | null,
  campaign: string | null,
  start: Date,
  end: Date
): Promise<AdTotals> {
  const rows = await prisma.adSpend.findMany({
    where: {
      ...(productId ? { productId } : {}),
      campaign: campaign ?? "__all__",
      periodStart: { gte: start },
      periodEnd: { lte: end },
    },
    select: {
      amount: true,
      impressions: true,
      linkClicks: true,
      landingPageViews: true,
      initiateCheckouts: true,
    },
  });

  const totals: AdTotals = { spend: 0, impressions: 0, linkClicks: 0, landingPageViews: 0, initiateCheckouts: 0 };
  for (const r of rows) {
    totals.spend += r.amount;
    totals.impressions += r.impressions ?? 0;
    totals.linkClicks += r.linkClicks ?? 0;
    totals.landingPageViews += r.landingPageViews ?? 0;
    totals.initiateCheckouts += r.initiateCheckouts ?? 0;
  }
  return totals;
}

export async function getAdSpendTotal(
  productId: string | null,
  campaign: string | null,
  start: Date,
  end: Date
): Promise<number> {
  return (await getAdTotals(productId, campaign, start, end)).spend;
}
