import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";

// Rota TEMPORÁRIA (só logado). Limpa cliques, visitas e ICs de robô e de teste
// do produto alfabetizacao-facil em 08/12/2026. Não toca em vendas nem em
// outros produtos. GET só conta; POST com ?confirmar=sim apaga.
const SLUG = "alfabetizacao-facil";
const DIA_INICIO = new Date("2026-12-08T03:00:00Z"); // 00:00 de Brasília
const CAMPANHAS_NO_AR = new Date("2026-12-08T09:00:00Z"); // 06:00 de Brasília
const TIPOS = ["CLICK", "PAGE_VIEW", "INITIATE_CHECKOUT"];

async function alvo() {
  const product = await prisma.product.findUnique({ where: { slug: SLUG } });
  if (!product) return null;
  const events = await prisma.event.findMany({
    where: { productId: product.id, type: { in: TIPOS }, createdAt: { gte: DIA_INICIO } },
    select: { id: true, type: true, sessionId: true, createdAt: true, utmSource: true, utmCampaign: true },
  });
  const apagar = events.filter((e) => {
    if (e.createdAt < CAMPANHAS_NO_AR) return true;
    if (!e.utmSource && !e.utmCampaign) return true;
    if (e.utmSource && /teste/i.test(e.utmSource)) return true;
    const nome = (e.utmCampaign || "").split("|")[0];
    return nome.includes("+") && !/\s/.test(nome);
  });
  const ids = new Set(apagar.map((e) => e.id));
  const manter = events.filter((e) => !ids.has(e.id));
  const conta = (list: typeof events) => ({
    eventos: list.length,
    sessoes: new Set(list.map((e) => e.sessionId)).size,
    cliques: list.filter((e) => e.type === "CLICK").length,
    visitas: list.filter((e) => e.type === "PAGE_VIEW").length,
    ics: list.filter((e) => e.type === "INITIATE_CHECKOUT").length,
  });
  return { ids: [...ids], apagar: conta(apagar), manter: conta(manter) };
}

export async function GET() {
  const { response } = await requireSession();
  if (response) return response;
  const a = await alvo();
  if (!a) return NextResponse.json({ error: "produto não encontrado" }, { status: 404 });
  return NextResponse.json({ apagar: a.apagar, manter: a.manter });
}

export async function POST(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;
  if (new URL(req.url).searchParams.get("confirmar") !== "sim") {
    return NextResponse.json({ error: "use ?confirmar=sim" }, { status: 400 });
  }
  const a = await alvo();
  if (!a) return NextResponse.json({ error: "produto não encontrado" }, { status: 404 });
  const r = await prisma.event.deleteMany({ where: { id: { in: a.ids }, type: { in: TIPOS } } });
  return NextResponse.json({ apagados: r.count, previsto: a.apagar, mantidos: a.manter });
}
