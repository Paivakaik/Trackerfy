import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { applyVisaoConfig } from "@/lib/visaoConfig";
import { ofertaInclude, shapeOferta, parseOfertaInput, loadOferta } from "@/lib/ofertas";

export async function GET() {
  const { response } = await requireSession();
  if (response) return response;
  await applyVisaoConfig();
  const rows = await prisma.oferta.findMany({ orderBy: { createdAt: "asc" }, include: ofertaInclude });
  return NextResponse.json({ ofertas: rows.map(shapeOferta) });
}

export async function POST(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;
  try {
    const { data, productIds, accountIds } = parseOfertaInput(await req.json(), false);
    const created = await prisma.oferta.create({
      data: {
        ...(data as { name: string; keyword: string }),
        products: { create: (productIds || []).map((productId) => ({ productId })) },
        accounts: { create: (accountIds || []).map((contaId) => ({ contaId })) },
      },
    });
    return NextResponse.json({ oferta: await loadOferta(created.id) }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
