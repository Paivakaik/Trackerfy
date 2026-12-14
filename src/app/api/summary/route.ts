import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { getAdSpendTotal } from "@/lib/adspend";
import { getAdTax } from "@/lib/adTax";
import { readScope, sourceLabel } from "@/lib/scope";

const METHODS = ["pix", "card", "boleto", "other"] as const;

export async function GET(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;

  const { productId, productWhere, start, end, campaign, platform, adAccount } = readScope(
    new URL(req.url).searchParams
  );

  const where = {
    ...productWhere,
    type: "PURCHASE",
    createdAt: { gte: start, lte: end },
    ...(campaign ? { utmCampaign: campaign } : {}),
    ...(platform ? { utmSource: platform } : {}),
    ...(adAccount ? { adAccount: adAccount } : {}),
  };

  const [purchases, spend, products] = await Promise.all([
    prisma.event.findMany({
      where,
      select: {
        productId: true,
        value: true,
        netValue: true,
        taxAmount: true,
        saleStatus: true,
        paymentMethod: true,
        itemName: true,
        items: true,
        utmSource: true,
        createdAt: true,
      },
    }),
    getAdSpendTotal(productId, campaign, start, end),
    prisma.product.findMany({ select: { id: true, name: true } }),
  ]);
  const productName = new Map(products.map((p) => [p.id, p.name]));

  const paid = purchases.filter((p) => p.saleStatus === "paid");
  const pending = purchases.filter((p) => p.saleStatus === "pending");
  const refunded = purchases.filter((p) => p.saleStatus === "refunded");
  const chargeback = purchases.filter((p) => p.saleStatus === "chargeback");

  // Bruto: preço cheio que o cliente pagou. Líquido: o que você recebe de
  // fato (netValue já vem sem a taxa da plataforma; sem essa informação, cai
  // pro valor cheio).
  const grossRevenue = sum(paid.map((p) => p.value));
  const tax = sum(paid.map((p) => p.taxAmount));
  const netRevenue = sum(paid.map((p) => p.netValue ?? p.value)) - tax;
  const fees = Math.max(0, grossRevenue - sum(paid.map((p) => p.netValue ?? p.value)));
  const pendingRevenue = sum(pending.map((p) => p.netValue ?? p.value));
  const refundedRevenue = sum(refunded.map((p) => p.value));

  // Imposto sobre o gasto, pelo % da oferta (Visão Geral); 0 se não houver.
  const adTax = await getAdTax(productId, start, end);
  const profit = netRevenue - spend - adTax;
  const roas = spend > 0 ? netRevenue / spend : null;
  const roi = spend > 0 ? netRevenue / spend : null;
  const profitMargin = netRevenue > 0 ? (profit / netRevenue) * 100 : null;
  const arpu = paid.length > 0 ? netRevenue / paid.length : 0;
  const totalSalesCount = purchases.length;
  const refundRate = totalSalesCount > 0 ? (refunded.length / totalSalesCount) * 100 : 0;
  const chargebackRate = totalSalesCount > 0 ? (chargeback.length / totalSalesCount) * 100 : 0;

  const pct = (count: number, total: number) => (total > 0 ? Math.round((count / total) * 1000) / 10 : 0);

  const paymentBreakdown = METHODS.map((method) => {
    const count = paid.filter((p) => (p.paymentMethod || "other") === method).length;
    return { method, count, pct: pct(count, paid.length) };
  });

  // Taxa de aprovação por forma de pagamento: pagas / todas as iniciadas.
  const approval = METHODS.filter((m) => m !== "other").map((method) => {
    const all = purchases.filter((p) => p.paymentMethod === method);
    const ok = all.filter((p) => p.saleStatus && p.saleStatus !== "pending");
    return { method, rate: all.length > 0 ? pct(ok.length, all.length) : null };
  });

  const group = (keyOf: (p: (typeof paid)[number]) => string) => {
    const counts = new Map<string, number>();
    for (const p of paid) counts.set(keyOf(p), (counts.get(keyOf(p)) ?? 0) + 1);
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count, pct: pct(count, paid.length) }))
      .sort((a, b) => b.count - a.count);
  };

  // Vendas por produto: cada item da venda conta (oferta principal e cada
  // order bump), então a soma pode passar do número de pagamentos.
  const productCounts = new Map<string, number>();
  for (const p of paid) {
    const items = Array.isArray(p.items) ? (p.items as { name?: string }[]) : [];
    const names = items.length
      ? items.map((i) => i?.name || "Produto")
      : [p.itemName || productName.get(p.productId) || "Produto"];
    for (const n of names) productCounts.set(n, (productCounts.get(n) ?? 0) + 1);
  }
  const itemTotal = Array.from(productCounts.values()).reduce((a, b) => a + b, 0);
  const byProduct = Array.from(productCounts.entries())
    .map(([name, count]) => ({ name, count, pct: pct(count, itemTotal) }))
    .sort((a, b) => b.count - a.count);
  const bySource = group((p) => sourceLabel(p.utmSource));

  // Vendas pagas por hora do dia, no horário de Brasília (UTC-3 fixo).
  const hours = Array.from({ length: 24 }, () => 0);
  for (const p of paid) hours[(p.createdAt.getUTCHours() + 21) % 24]++;
  const byHour = hours.map((count, hour) => ({ hour, count, pct: pct(count, paid.length) }));

  return NextResponse.json({
    netRevenue,
    grossRevenue,
    spend,
    roas,
    profit,
    roi,
    profitMargin,
    pendingRevenue,
    refundedRevenue,
    refundRate,
    chargebackRate,
    arpu,
    tax: tax + adTax,
    fees,
    paidCount: paid.length,
    totalSalesCount,
    paymentBreakdown,
    approval,
    byProduct,
    bySource,
    byHour,
  });
}

function sum(values: (number | null)[]) {
  return values.reduce((acc: number, v) => acc + (v ?? 0), 0);
}
