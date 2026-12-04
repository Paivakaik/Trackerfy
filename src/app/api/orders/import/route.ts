import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";

const STATUSES = ["paid", "pending", "refunded", "chargeback"];
const METHODS = ["pix", "card", "boleto", "other"];
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 500) : null);

// Lança ou corrige vendas à mão (ex: vendas de antes do webhook ser ligado).
// Corpo: { productId, sales: [{ key?, id?, createdAt, item, value, netValue,
// status, paymentMethod, utmSource, utmCampaign, utmMedium, utmContent, utmTerm }] }
// - com "id": corrige uma venda que já existe (só os campos enviados);
// - com "key": cria a venda uma vez só (reenviar a mesma key atualiza).
export async function POST(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;

  const body = await req.json().catch(() => null);
  const productId = text(body?.productId);
  const sales = Array.isArray(body?.sales) ? body.sales.slice(0, 200) : [];
  if (!productId || sales.length === 0) {
    return NextResponse.json({ error: "productId e sales são obrigatórios" }, { status: 400 });
  }
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) return NextResponse.json({ error: "produto não encontrado" }, { status: 404 });

  let created = 0;
  let updated = 0;
  for (const s of sales) {
    const data: Record<string, unknown> = {};
    const when = s?.createdAt ? new Date(s.createdAt) : null;
    if (when && !Number.isNaN(when.getTime())) data.createdAt = when;
    if (Number.isFinite(Number(s?.value)) && s?.value != null) data.value = Number(s.value);
    if (Number.isFinite(Number(s?.netValue)) && s?.netValue != null) data.netValue = Number(s.netValue);
    if (STATUSES.includes(s?.status)) data.saleStatus = s.status;
    if (METHODS.includes(s?.paymentMethod)) data.paymentMethod = s.paymentMethod;
    if (text(s?.item)) {
      data.itemName = text(s.item);
      data.items = [{ name: text(s.item), amount: Number(s?.netValue ?? s?.value) || 0, bump: false }];
    }
    for (const [field, key] of [
      ["utmSource", "utmSource"],
      ["utmCampaign", "utmCampaign"],
      ["utmMedium", "utmMedium"],
      ["utmContent", "utmContent"],
      ["utmTerm", "utmTerm"],
    ] as const) {
      if (text(s?.[key])) data[field] = text(s[key]);
    }

    const sessionId = text(s?.key) ? `manual:${text(s.key)}` : null;
    const existing = text(s?.id)
      ? await prisma.event.findFirst({ where: { id: text(s.id)!, productId, type: "PURCHASE" } })
      : sessionId
      ? await prisma.event.findFirst({ where: { productId, sessionId, type: "PURCHASE" } })
      : null;

    if (existing) {
      await prisma.event.update({ where: { id: existing.id }, data });
      updated++;
    } else if (sessionId) {
      await prisma.event.create({
        data: { saleStatus: "paid", paymentMethod: "other", ...data, productId, type: "PURCHASE", sessionId },
      });
      created++;
    }
  }

  return NextResponse.json({ ok: true, created, updated });
}
