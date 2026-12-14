import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";

// Três usos, conforme o corpo:
// { ofertaIds }  vincula a conta às ofertas escolhidas (substitui a lista);
// { hidden: true }  tira a conta da lista e desfaz os vínculos;
// { keepOnly: true }  mantém só esta conta e oculta todas as outras.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const { response } = await requireSession();
  if (response) return response;
  const body = await req.json();
  try {
    if (body?.keepOnly === true) {
      await prisma.$transaction([
        prisma.ofertaConta.deleteMany({ where: { contaId: { not: params.id } } }),
        prisma.contaAnuncio.updateMany({ where: { id: { not: params.id } }, data: { hidden: true } }),
        prisma.contaAnuncio.update({ where: { id: params.id }, data: { hidden: false } }),
      ]);
      return NextResponse.json({ ok: true });
    }
    if (typeof body?.hidden === "boolean") {
      await prisma.$transaction([
        ...(body.hidden ? [prisma.ofertaConta.deleteMany({ where: { contaId: params.id } })] : []),
        prisma.contaAnuncio.update({ where: { id: params.id }, data: { hidden: body.hidden } }),
      ]);
      return NextResponse.json({ ok: true });
    }
    const ofertaIds: string[] = Array.isArray(body?.ofertaIds)
      ? Array.from(new Set(body.ofertaIds.filter((x: unknown): x is string => typeof x === "string")))
      : [];
    await prisma.$transaction(async (tx) => {
      await tx.ofertaConta.deleteMany({ where: { contaId: params.id } });
      await tx.ofertaConta.createMany({ data: ofertaIds.map((ofertaId) => ({ ofertaId, contaId: params.id })) });
    });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
