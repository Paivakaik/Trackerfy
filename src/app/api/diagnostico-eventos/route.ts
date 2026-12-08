import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";

// Rota TEMPORÁRIA, só de leitura e só para quem está logado: lista os eventos
// do script (clique, visita, IC) de um produto num intervalo, para separar
// robô de gente. Não apaga nem altera nada.
export async function GET(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;

  const params = new URL(req.url).searchParams;
  const slug = params.get("produto") || "";
  const from = new Date(params.get("de") || "");
  const to = new Date(params.get("ate") || "");
  if (!slug || isNaN(from.getTime()) || isNaN(to.getTime())) {
    return NextResponse.json({ error: "use ?produto=&de=&ate=" }, { status: 400 });
  }

  const product = await prisma.product.findUnique({ where: { slug } });
  if (!product) return NextResponse.json({ error: "produto não encontrado" }, { status: 404 });

  const events = await prisma.event.findMany({
    where: { productId: product.id, createdAt: { gte: from, lte: to } },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      type: true,
      sessionId: true,
      createdAt: true,
      url: true,
      referrer: true,
      utmSource: true,
      utmMedium: true,
      utmCampaign: true,
      utmContent: true,
      utmTerm: true,
      saleStatus: true,
      userAgent: true,
    },
  });

  return NextResponse.json({ total: events.length, events });
}
