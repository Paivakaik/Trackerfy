import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/requireSession";
import { prisma } from "@/lib/prisma";
import { syncMetaAdConnection } from "@/lib/metaSync";

export const maxDuration = 60;

// Define o filtro de campanhas do produto (trecho do nome) e refaz o gasto
// vindo da Meta do zero, pra não sobrar gasto de campanhas de outro produto.
export async function POST(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;

  const { productId, campaignFilter } = await req.json();
  if (!productId) {
    return NextResponse.json({ error: "productId é obrigatório" }, { status: 400 });
  }
  const filter = typeof campaignFilter === "string" && campaignFilter.trim() ? campaignFilter.trim().slice(0, 100) : null;

  const connection = await prisma.adConnection
    .update({
      where: { productId_platform: { productId, platform: "meta" } },
      data: { campaignFilter: filter },
    })
    .catch(() => null);
  if (!connection) {
    return NextResponse.json({ error: "Nenhuma conexão com a Meta encontrada" }, { status: 404 });
  }
  if (!connection.adAccountId) return NextResponse.json({ ok: true });

  await prisma.$transaction([
    prisma.adSpend.deleteMany({ where: { productId, source: "meta" } }),
    prisma.adSpendBreakdown.deleteMany({ where: { productId } }),
    prisma.campaignStatus.deleteMany({ where: { productId } }),
  ]);

  try {
    await syncMetaAdConnection(connection, 30);
  } catch (err: any) {
    await prisma.adConnection.update({ where: { id: connection.id }, data: { lastSyncError: err.message } });
    return NextResponse.json({ ok: true, warning: `Filtro salvo, mas a sincronização falhou: ${err.message}` });
  }
  return NextResponse.json({ ok: true });
}
