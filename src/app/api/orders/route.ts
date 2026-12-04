import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { readScope, displayUtmName, sourceLabel } from "@/lib/scope";

// Lista de vendas (pedidos) do período, da mais nova pra mais antiga.
export async function GET(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;

  const { productWhere, start, end } = readScope(new URL(req.url).searchParams);

  const [events, products] = await Promise.all([
    prisma.event.findMany({
      where: { ...productWhere, type: "PURCHASE", createdAt: { gte: start, lte: end } },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: {
        id: true,
        productId: true,
        createdAt: true,
        value: true,
        netValue: true,
        saleStatus: true,
        paymentMethod: true,
        itemName: true,
        items: true,
        utmSource: true,
        utmCampaign: true,
        utmMedium: true,
        utmContent: true,
      },
    }),
    prisma.product.findMany({ select: { id: true, name: true } }),
  ]);
  const productName = new Map(products.map((p) => [p.id, p.name]));
  const show = (raw: string | null) => (raw ? displayUtmName(raw) : null);

  return NextResponse.json({
    orders: events.map((e) => ({
      id: e.id,
      createdAt: e.createdAt,
      item: e.itemName || productName.get(e.productId) || "Produto",
      bumps: (Array.isArray(e.items) ? (e.items as { name?: string; bump?: boolean }[]) : [])
        .filter((i) => i?.bump && i.name)
        .map((i) => i.name as string),
      value: e.value ?? 0,
      netValue: e.netValue ?? e.value ?? 0,
      status: e.saleStatus || "paid",
      paymentMethod: e.paymentMethod || "other",
      source: sourceLabel(e.utmSource),
      campaign: show(e.utmCampaign),
      adset: show(e.utmMedium),
      ad: show(e.utmContent),
    })),
  });
}
