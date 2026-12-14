import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/requireSession";
import { syncVisaoSpend } from "@/lib/visao";
import { prisma } from "@/lib/prisma";
import { syncMetaAdConnection } from "@/lib/metaSync";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;
  const body = await req.json().catch(() => ({}));
  const days = Number(body?.days) || 3;
  const force = body?.force === true;
  // Primeiro atualiza o gasto do painel principal (o mesmo do "Atualizar" do
  // Resumo) dos produtos que estão em ofertas ativas.
  const conns = await prisma.adConnection.findMany({
    where: {
      platform: "meta",
      adAccountId: { not: null },
      product: { ofertaProdutos: { some: { oferta: { status: "active" } } } },
    },
  });
  const dashErrors: string[] = [];
  await Promise.all(
    conns.map(async (c) => {
      const fresh = c.lastSyncedAt && Date.now() - c.lastSyncedAt.getTime() < 4 * 60 * 1000;
      if (fresh && !force) return;
      try {
        await syncMetaAdConnection(c, Math.min(Math.max(Math.ceil(days), 3), 30));
      } catch (err: any) {
        dashErrors.push(err.message);
      }
    })
  );
  const result = await syncVisaoSpend(days, force);
  result.errors.push(...dashErrors);
  return NextResponse.json(result);
}
