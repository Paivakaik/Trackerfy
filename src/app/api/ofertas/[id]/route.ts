import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { parseOfertaInput, loadOferta } from "@/lib/ofertas";

// Edita (parcial) a oferta. Pausar/arquivar é só mandar { status }.
// Não existe exclusão: o que não vale mais fica arquivado.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const { response } = await requireSession();
  if (response) return response;
  try {
    const { data, productIds, accountIds } = parseOfertaInput(await req.json(), true);
    await prisma.$transaction(async (tx) => {
      await tx.oferta.update({ where: { id: params.id }, data });
      if (productIds) {
        await tx.ofertaProduto.deleteMany({ where: { ofertaId: params.id } });
        await tx.ofertaProduto.createMany({ data: productIds.map((productId) => ({ ofertaId: params.id, productId })) });
      }
      if (accountIds) {
        await tx.ofertaConta.deleteMany({ where: { ofertaId: params.id } });
        await tx.ofertaConta.createMany({ data: accountIds.map((contaId) => ({ ofertaId: params.id, contaId })) });
      }
    });
    return NextResponse.json({ oferta: await loadOferta(params.id) });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
