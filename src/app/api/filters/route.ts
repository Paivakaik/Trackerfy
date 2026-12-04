import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { readScope } from "@/lib/scope";

export async function GET(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;

  const { productWhere, start, end } = readScope(new URL(req.url).searchParams);
  const where = { ...productWhere, createdAt: { gte: start, lte: end } };

  const [campaignRows, sourceRows, connections] = await Promise.all([
    prisma.event.findMany({
      where: { ...where, utmCampaign: { not: null } },
      select: { utmCampaign: true },
      distinct: ["utmCampaign"],
    }),
    prisma.event.findMany({
      where: { ...where, utmSource: { not: null } },
      select: { utmSource: true },
      distinct: ["utmSource"],
    }),
    prisma.adConnection.findMany({
      where: { adAccountId: { not: null } },
      select: { productId: true, adAccountName: true },
    }),
  ]);

  const clean = (arr: (string | null)[]) =>
    Array.from(new Set(arr.filter((v): v is string => Boolean(v)))).sort((a, b) => a.localeCompare(b));

  return NextResponse.json({
    campaigns: clean(campaignRows.map((r) => r.utmCampaign)),
    platforms: clean(sourceRows.map((r) => r.utmSource)),
    // Contas de anúncio conectadas (uma por produto), pro filtro "Conta de Anúncio".
    adAccounts: connections.map((c) => ({ productId: c.productId, name: c.adAccountName || "Conta" })),
  });
}
