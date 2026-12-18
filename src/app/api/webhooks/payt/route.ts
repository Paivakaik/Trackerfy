import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// Recebe o postback "PayT V1" da Payt (checkout externo) e registra como
// evento PURCHASE no produto indicado, igual à rota da Lastlink.
//
// URL configurada na Payt (Ferramentas > Postbacks, tipo "PayT V1"):
//   https://SEU-DOMINIO/api/webhooks/payt?token=SEU_TOKEN&product=slug-do-produto
//
// Cada compra (transaction_id) vira UMA linha de Event, atualizada conforme o
// status muda (aguardando -> pago -> reembolsado / chargeback). O valor já
// inclui os order bumps, porque a Payt manda o total da transação.

const PAYMENT_METHOD_MAP: Record<string, string> = {
  credit_card: "card",
  pix: "pix",
  boleto: "boleto",
};

function mapPaymentMethod(method: unknown): string {
  if (typeof method !== "string") return "other";
  return PAYMENT_METHOD_MAP[method.toLowerCase()] || "other";
}

// A Payt manda dinheiro em centavos.
function centsToReais(raw: unknown): number | null {
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed / 100 : null;
}

function extractNetValue(commission: any): number | null {
  if (!Array.isArray(commission)) return null;
  const producer = commission.filter((c) => c?.type === "producer");
  if (producer.length === 0) return null;
  const total = producer.reduce((sum, c) => sum + (Number(c?.amount) || 0), 0);
  return Number.isFinite(total) ? total / 100 : null;
}

// O status do pagamento é mais preciso que o status do pedido (que não
// distingue reembolso de chargeback), então ele tem prioridade.
function resolveSaleStatus(body: any): string | undefined {
  const payment = String(body?.transaction?.payment_status || "").toLowerCase();
  if (payment === "chargeback" || payment === "chargeback_presented") return "chargeback";
  if (payment.startsWith("refunded") || payment === "one_click_buy_refunded") return "refunded";
  if (payment === "paid" || payment === "reprocessed") return "paid";
  if (payment === "waiting_payment") return "pending";

  const status = String(body?.status || "").toLowerCase();
  if (status === "paid" || status === "billed") return "paid";
  if (status === "waiting_payment") return "pending";
  return undefined;
}

export async function POST(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get("token");
  const productSlug = searchParams.get("product");

  const expected = process.env.PAYT_WEBHOOK_TOKEN || process.env.LASTLINK_WEBHOOK_TOKEN;
  if (!expected || token !== expected) {
    return NextResponse.json({ error: "token inválido" }, { status: 401 });
  }
  if (!productSlug) {
    return NextResponse.json({ error: "parâmetro 'product' é obrigatório" }, { status: 400 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "payload inválido" }, { status: 400 });
  }

  // Postback de teste ("Testar URL" na Payt) só confirma que a URL está no ar.
  if (body?.test === true || body?.test === "true") {
    return NextResponse.json({ ok: true, test: true });
  }

  const transactionId = body?.transaction_id as string | undefined;
  const type = String(body?.type || "").toLowerCase();
  const saleStatus = resolveSaleStatus(body);

  // Carrinho abandonado, entrega, assinatura etc. não são venda: responde ok
  // para a Payt não ficar retentando.
  if (!saleStatus || !transactionId || type === "abandoned-cart" || type === "abandoned_cart") {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const productRecord = await prisma.product.upsert({
    where: { slug: productSlug },
    update: {},
    create: { slug: productSlug, name: productSlug },
  });

  const sessionKey = `payt:${transactionId}`;
  const value = centsToReais(body?.transaction?.total_price);
  const netValue = extractNetValue(body?.commission);
  const paymentMethod = mapPaymentMethod(body?.transaction?.payment_method);
  const sources = body?.link?.sources;

  const existing = await prisma.event.findFirst({
    where: { productId: productRecord.id, sessionId: sessionKey, type: "PURCHASE" },
  });

  // Não deixa um postback atrasado "reviver" a venda como paga, nem um
  // "aguardando pagamento" sobrescrever uma venda já paga.
  const RANK: Record<string, number> = { pending: 0, paid: 1, refunded: 2, chargeback: 2 };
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
        utmSource: sources?.utm_source || null,
        utmMedium: sources?.utm_medium || null,
        utmCampaign: sources?.utm_campaign || null,
        utmContent: sources?.utm_content || null,
        utmTerm: sources?.utm_term || null,
      },
    });
  }

  return NextResponse.json({ ok: true });
}
