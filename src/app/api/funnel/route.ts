import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { getAdTotals } from "@/lib/adspend";
import { readScope, isMetaSource } from "@/lib/scope";

export async function GET(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;

  const { productId, productWhere, start, end, campaign, platform, adAccount } = readScope(
    new URL(req.url).searchParams
  );

  const baseWhere = {
    ...productWhere,
    createdAt: { gte: start, lte: end },
    ...(campaign ? { utmCampaign: campaign } : {}),
    ...(platform ? { utmSource: platform } : {}),
    ...(adAccount ? { adAccount: adAccount } : {}),
  };

  const sessions = (type: string) =>
    prisma.event.findMany({ where: { ...baseWhere, type }, select: { sessionId: true }, distinct: ["sessionId"] });

  const [clickRows, pageViewRows, icRows, purchaseEvents, meta] = await Promise.all([
    sessions("CLICK"),
    sessions("PAGE_VIEW"),
    sessions("INITIATE_CHECKOUT"),
    prisma.event.findMany({
      where: { ...baseWhere, type: "PURCHASE" },
      select: { sessionId: true, value: true, saleStatus: true },
    }),
    getAdTotals(productId, campaign, start, end),
  ]);

  // Topo do funil: quando a Meta está conectada, usa os números dela (cliques
  // no link, visualizações da página de destino e ICs do pixel), como a
  // UTMify faz. Sem Meta (ou filtrando outra fonte), usa o script do site.
  const useMeta = meta.linkClicks > 0 && (!platform || isMetaSource(platform));
  // Os números da Meta chegam com horas de atraso; o script da página conta na
  // hora. Usa o maior dos dois em cada etapa pra o funil não ficar "de cabeça
  // pra baixo" (ex: 21 ICs reais com só 9 cliques ainda informados pela Meta).
  const clicks = useMeta ? Math.max(meta.linkClicks, clickRows.length) : clickRows.length;
  const pageViews = useMeta ? Math.max(meta.landingPageViews, pageViewRows.length) : pageViewRows.length;
  // ICs contam PESSOAS (sessões únicas do script). O pixel da Meta conta cada
  // evento (botão do plano, pop-up, abertura do checkout), então uma pessoa
  // vira 2-3 ICs e o funil passava de 100%. Meta só entra se o script não tiver.
  const initiateCheckouts = icRows.length || (useMeta ? meta.initiateCheckouts : 0);

  // Venda "iniciada": entrou no pagamento (inclui pix/boleto pendente).
  // Venda "aprovada": exclui só quem ficou parado em pendente.
  const purchases = new Set(purchaseEvents.map((r) => r.sessionId)).size;
  const approvedSales = new Set(
    purchaseEvents.filter((e) => e.saleStatus !== "pending").map((r) => r.sessionId)
  ).size;
  const revenue = purchaseEvents
    .filter((e) => e.saleStatus === "paid")
    .reduce((sum, e) => sum + (e.value ?? 0), 0);

  const pct = (n: number) => (clicks === 0 ? 0 : Math.round((n / clicks) * 1000) / 10);

  const stages = [
    { key: "click", label: "Cliques", count: clicks, pct: clicks === 0 ? 0 : 100 },
    { key: "page_view", label: "Vis. Página", count: pageViews, pct: pct(pageViews) },
    { key: "initiate_checkout", label: "ICs", count: initiateCheckouts, pct: pct(initiateCheckouts) },
    { key: "purchase", label: "Vendas Inic.", count: purchases, pct: pct(purchases) },
    { key: "approved", label: "Vendas Apr.", count: approvedSales, pct: pct(approvedSales) },
  ];

  const costPerSale = approvedSales > 0 && meta.spend > 0 ? meta.spend / approvedSales : null;

  return NextResponse.json({
    stages,
    source: useMeta ? "meta" : "script",
    revenue,
    spend: meta.spend,
    costPerSale,
    range: { start, end },
  });
}
