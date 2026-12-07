import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";

// TEMPORÁRIA: apaga cliques, visitas e ICs de hoje do Raízes gravados antes do
// filtro de robôs (sem navegador gravado). Vendas (PURCHASE) nunca são tocadas.
export async function POST(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;
  const { productId, confirm } = await req.json();
  const where = {
    productId,
    type: { in: ["CLICK", "PAGE_VIEW", "INITIATE_CHECKOUT"] },
    userAgent: null,
    createdAt: { gte: new Date("2026-12-07T03:00:00.000Z") },
  };
  const count = await prisma.event.count({ where });
  if (confirm !== true) return NextResponse.json({ wouldDelete: count });
  const r = await prisma.event.deleteMany({ where });
  return NextResponse.json({ deleted: r.count });
}
