import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";

// Vincula a conta às ofertas escolhidas (substitui a lista toda).
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const { response } = await requireSession();
  if (response) return response;
  const body = await req.json();
  const ofertaIds: string[] = Array.isArray(body?.ofertaIds)
    ? Array.from(new Set(body.ofertaIds.filter((x: unknown): x is string => typeof x === "string")))
    : [];
  try {
    await prisma.$transaction(async (tx) => {
      await tx.ofertaConta.deleteMany({ where: { contaId: params.id } });
      await tx.ofertaConta.createMany({ data: ofertaIds.map((ofertaId) => ({ ofertaId, contaId: params.id })) });
    });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
