import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { prisma } from "@/lib/prisma";
import { runRulesOnSale } from "@/lib/rules";

export const maxDuration = 60;

// Recebe eventos de pagamento da Wiapy (checkout externo) e registra como
// evento PURCHASE no produto indicado. O checkout da Wiapy roda no domínio
// deles, então o track.js nunca vê a venda acontecer — isso preenche o
// "Vendas" do funil e os cards de faturamento.
//
// URL configurada na Wiapy (Integrações > Webhook), em um de dois formatos:
//   1) um webhook por produto do Trackfy:
//      https://SEU-DOMINIO/api/webhooks/wiapy?product=slug-do-produto
//   2) um webhook só para todos os produtos, escolhendo o slug pelo nome do
//      checkout/produto na Wiapy (trecho do nome:slug, separados por vírgula):
//      https://SEU-DOMINIO/api/webhooks/wiapy?map=calistenia:calistenia-secreta,transpetro:transpetro-150-questoes
// e, no campo "Token para autenticação", o mesmo valor de WIAPY_WEBHOOK_TOKEN.
// A Wiapy manda esse token no header "Authorization" de cada requisição.
//
// Formato do payload: https://help.wiapy.com/pt-br/article/webhook-jtggmu/
// Todos os valores vêm em CENTAVOS (1770 = R$ 17,70).
//
// Cada pagamento (payment.id) vira UMA linha de Event, atualizada conforme o
// status muda (pendente -> pago -> estornado / chargeback), igual ao webhook
// do Lastlink — assim a mesma venda nunca conta duas vezes.

const PAYMENT_METHOD_MAP: Record<string, string> = {
  credit_card: "card",
  pix: "pix",
  boleto: "boleto",
};

// payment.status da Wiapy -> saleStatus do Trackfy. "credit_card_declined"
// fica de fora de propósito: cartão recusado não é venda.
const STATUS_MAP: Record<string, string> = {
  paid: "paid",
  unpaid: "pending",
  refunded: "refunded",
  chargedback: "chargeback",
};

const RANK: Record<string, number> = { pending: 0, paid: 1, refunded: 2, chargeback: 2 };

function mapPaymentMethod(method: unknown): string {
  if (typeof method !== "string") return "other";
  return PAYMENT_METHOD_MAP[method.toLowerCase()] || "other";
}

function centsToReais(raw: unknown): number | null {
  const cents = Number(raw);
  if (raw === null || raw === undefined || !Number.isFinite(cents)) return null;
  return Math.round(cents) / 100;
}

function cleanUtm(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, 500) : null;
}

// Aceita "Authorization: TOKEN" (formato documentado pela Wiapy) e também
// "Authorization: Bearer TOKEN", caso o campo seja preenchido assim.
function tokenFromRequest(req: NextRequest): string | null {
  const header = req.headers.get("authorization");
  if (!header) return null;
  return header.replace(/^Bearer\s+/i, "").trim() || null;
}

// O campo de URL da Wiapy aceita só 300 caracteres e já está cheio: as ofertas
// novas entram aqui em vez de no "map" da URL (que continua valendo e vem antes).
const BUILTIN_MAP: Array<[string, string]> = [
  ["tela fácil", "tela-facil-40"],
  ["dono do conserto", "dono-do-conserto"],
  ["cara que resolve", "dono-do-conserto"],
];

// "map=trecho:slug,trecho:slug" -> [[trecho, slug], ...]
function parseMap(raw: string | null): Array<[string, string]> {
  if (!raw) return [];
  return raw
    .split(",")
    .map((pair) => pair.split(":").map((p) => p.trim()))
    .filter((p): p is [string, string] => p.length === 2 && !!p[0] && !!p[1])
    .map(([needle, slug]) => [needle.toLowerCase(), slug]);
}

// Procura o trecho no título do checkout e nos títulos dos produtos da venda.
function slugFromMap(map: Array<[string, string]>, body: any): string | null {
  const titles: string[] = [];
  if (typeof body?.checkout?.title === "string") titles.push(body.checkout.title);
  if (Array.isArray(body?.products)) {
    for (const p of body.products) if (typeof p?.title === "string") titles.push(p.title);
  }
  const haystack = titles.join(" | ").toLowerCase();
  for (const [needle, slug] of map) if (haystack.includes(needle)) return slug;
  return null;
}

type SaleItem = { name: string; amount: number; bump: boolean };

const cleanTitle = (raw: unknown) => (typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 200) : null);

// Quebra a venda em itens: a oferta do checkout e cada order bump comprado.
// O valor de cada item é o líquido (total pago menos a taxa), rateado pelo
// preço de tabela de cada um — assim a soma dos itens bate com o líquido.
function itemsFrom(body: any, netTotal: number | null): SaleItem[] {
  const checkout = body?.checkout;
  const main = cleanTitle(checkout?.title) || cleanTitle(body?.products?.[0]?.title);
  if (!main) return [];
  const raw: { name: string; list: number; bump: boolean }[] = [
    { name: main, list: Number(checkout?.amount) || 0, bump: false },
  ];
  if (Array.isArray(checkout?.orderbump)) {
    for (const ob of checkout.orderbump) {
      const name = cleanTitle(ob?.title);
      if (name) raw.push({ name, list: Number(ob?.amount) || 0, bump: true });
    }
  }
  const listTotal = raw.reduce((sum, r) => sum + r.list, 0);
  const total = netTotal ?? 0;
  let left = total;
  return raw.map((r, i) => {
    const share = i === raw.length - 1 ? left : listTotal > 0 ? +((total * r.list) / listTotal).toFixed(2) : 0;
    left = +(left - share).toFixed(2);
    return { name: r.name, amount: share, bump: r.bump };
  });
}

export async function POST(req: NextRequest) {
  const expected = process.env.WIAPY_WEBHOOK_TOKEN;
  if (!expected || tokenFromRequest(req) !== expected) {
    return NextResponse.json({ error: "token inválido" }, { status: 401 });
  }

  const params = new URL(req.url).searchParams;
  const fixedSlug = params.get("product");
  const urlMap = parseMap(params.get("map"));
  if (!fixedSlug && urlMap.length === 0) {
    return NextResponse.json({ error: "informe 'product' ou 'map' na URL" }, { status: 400 });
  }

  const map = [...urlMap, ...BUILTIN_MAP];

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "payload inválido" }, { status: 400 });
  }

  const productSlug = slugFromMap(map, body) || fixedSlug;
  if (!productSlug) {
    // Venda de um produto que não está no mapa (ex: o botão "Testar" da
    // Wiapy, que manda "Produto teste") — responde ok e não registra.
    return NextResponse.json({ ok: true, ignored: "produto fora do mapa" });
  }

  const payment = body?.payment;
  const paymentId = typeof payment?.id === "string" ? payment.id : undefined;
  const saleStatus =
    typeof payment?.status === "string" ? STATUS_MAP[payment.status.toLowerCase()] : undefined;

  if (!payment || !paymentId || !saleStatus) {
    // Carrinho abandonado (payment: null), cartão recusado ou status que não
    // conhecemos — responde ok para a Wiapy não ficar reenviando.
    return NextResponse.json({ ok: true, ignored: true });
  }

  const productRecord = await prisma.product.upsert({
    where: { slug: productSlug },
    update: {},
    create: { slug: productSlug, name: productSlug },
  });

  const sessionKey = `wiapy:${paymentId}`;
  // payment.amount é o total pago (produto + order bumps, já com descontos).
  const value = centsToReais(payment.amount);
  const fee = centsToReais(payment.fee);
  // Valor que cai para o produtor: total menos a taxa da Wiapy.
  const netValue = value !== null && fee !== null ? Math.max(0, +(value - fee).toFixed(2)) : null;
  const paymentMethod = mapPaymentMethod(payment.payment_method);
  const tracking = body?.tracking;
  const items = itemsFrom(body, netValue ?? value);
  const itemName = items[0]?.name ?? null;

  const existing = await prisma.event.findFirst({
    where: { productId: productRecord.id, sessionId: sessionKey, type: "PURCHASE" },
  });

  // Não deixa um estorno/chargeback atrasado "reviver" a venda como paga, nem
  // um aviso de pendente atrasado sobrescrever uma venda já paga.
  if (existing && RANK[saleStatus] < RANK[existing.saleStatus || "pending"]) {
    return NextResponse.json({ ok: true, skipped: "status mais antigo que o atual" });
  }

  if (existing) {
    await prisma.event.update({
      where: { id: existing.id },
      data: {
        saleStatus,
        value: value ?? existing.value,
        netValue: netValue ?? existing.netValue,
        paymentMethod: existing.paymentMethod || paymentMethod,
        itemName: itemName || existing.itemName,
        ...(items.length ? { items } : {}),
      },
    });
  } else {
    await prisma.event.create({
      data: {
        productId: productRecord.id,
        type: "PURCHASE",
        sessionId: sessionKey,
        value,
        netValue,
        saleStatus,
        paymentMethod,
        itemName,
        ...(items.length ? { items } : {}),
        utmSource: cleanUtm(tracking?.utm_source),
        utmMedium: cleanUtm(tracking?.utm_medium),
        utmCampaign: cleanUtm(tracking?.utm_campaign),
        utmContent: cleanUtm(tracking?.utm_content),
        utmTerm: cleanUtm(tracking?.utm_term),
      },
    });
  }

  // Venda que acabou de virar paga: roda as regras de escala na hora, depois
  // de responder para a Wiapy (não atrasa o webhook).
  if (saleStatus === "paid" && existing?.saleStatus !== "paid") {
    waitUntil(runRulesOnSale(productRecord.id).catch((err) => console.error("regras na venda", err)));
  }

  return NextResponse.json({ ok: true });
}
