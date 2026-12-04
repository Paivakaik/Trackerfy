import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { updateMetaEntity } from "@/lib/meta";

// Liga/pausa pelo interruptor da tela Meta. Identifica o item pelo nível e
// pelo nome normalizado (a "key" da linha); nomes repetidos mudam juntos.
export async function POST(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;

  const { level, key, active, productId } = await req.json();
  if (!["campaign", "adset", "ad"].includes(level) || typeof key !== "string") {
    return NextResponse.json({ error: "level e key são obrigatórios" }, { status: 400 });
  }
  const entities = await prisma.metaEntity.findMany({
    where: { level, nameKey: key, ...(productId && productId !== "all" ? { productId } : {}) },
  });
  if (entities.length === 0) {
    return NextResponse.json({ error: "Item não encontrado. Clique em Atualizar e tente de novo." }, { status: 404 });
  }
  const status = active ? "ACTIVE" : "PAUSED";
  try {
    for (const e of entities) {
      const connection = await prisma.adConnection.findUnique({
        where: { productId_platform: { productId: e.productId, platform: "meta" } },
      });
      if (!connection) continue;
      await updateMetaEntity(connection.accessToken, e.metaId, { status });
      await prisma.metaEntity.update({ where: { id: e.id }, data: { status } });
      if (level === "campaign") {
        await prisma.campaignStatus.updateMany({ where: { productId: e.productId, campaign: e.name }, data: { status } });
      }
    }
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true, status });
}
