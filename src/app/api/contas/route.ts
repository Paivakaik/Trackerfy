import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { applyVisaoConfig } from "@/lib/visaoConfig";

export async function GET() {
  const { response } = await requireSession();
  if (response) return response;
  await applyVisaoConfig();
  const rows = await prisma.contaAnuncio.findMany({
    where: { hidden: false },
    orderBy: { name: "asc" },
    include: { offers: { select: { ofertaId: true } } },
  });
  return NextResponse.json({
    contas: rows.map((c) => ({
      id: c.id,
      metaId: c.metaId,
      name: c.name,
      status: c.status,
      currency: c.currency,
      syncedAt: c.syncedAt,
      ofertaIds: c.offers.map((o) => o.ofertaId),
    })),
  });
}
