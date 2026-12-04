import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// Recebe eventos de pagamento da Wiapy (checkout externo) e registra como
// evento PURCHASE no produto indicado. O checkout da Wiapy roda no domínio
// deles, então o track.js nunca vê a venda acontecer — isso preenche o
// "Vendas" do funil e os cards de faturamento.
//
// URL configurada na Wiapy (Integrações > Webhook):
//   https://SEU-DOMINIO/api/webhooks/wiapy?product=slug-do-produto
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

export async function POST(req: NextRequest) {
  const expected = process.env.WIAPY_WEBHOOK_TOKEN;
  if (!expected || tokenFromRequest(req) !== expected) {
    return NextResponse.json({ error: "token inválido" }, { status: 401 });
  }

  const productSlug = new URL(req.url).searchParams.get("product");
  if (!productSlug) {
    return NextResponse.json({ error: "parâmetro 'product' é obrigatório" }, { status: 400 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "payload inválido" }, { status: 400 });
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
        utmSource: cleanUtm(tracking?.utm_source),
        utmMedium: cleanUtm(tracking?.utm_medium),
        utmCampaign: cleanUtm(tracking?.utm_campaign),
        utmContent: cleanUtm(tracking?.utm_content),
      },
    });
  }

  return NextResponse.json({ ok: true });
}
