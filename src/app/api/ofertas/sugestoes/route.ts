import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";

// Produtos que já têm conta de anúncios conectada (com filtro de campanha) e
// ainda não estão em nenhuma oferta: dá para criar a oferta com um clique.
export async function GET() {
  const { response } = await requireSession();
  if (response) return response;
  const conns = await prisma.adConnection.findMany({
    where: { platform: "meta", adAccountId: { not: null }, campaignFilter: { not: null } },
    include: { product: { select: { id: true, name: true, ofertaProdutos: { select: { id: true } } } } },
  });
  const contas = await prisma.contaAnuncio.findMany({ select: { id: true, metaId: true } });
  const byMeta = new Map(contas.map((c) => [c.metaId, c.id]));
  const suggestions = conns
    .filter((c) => c.campaignFilter?.trim() && c.product.ofertaProdutos.length === 0)
    .map((c) => ({
      productId: c.product.id,
      name: c.product.name,
      keyword: c.campaignFilter!.trim(),
      contaId: byMeta.get(c.adAccountId!) ?? null,
    }));
  return NextResponse.json({ suggestions });
}
