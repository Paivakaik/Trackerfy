import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const EVENT_MAP: Record<string, string> = {
  click: "CLICK",
  page_view: "PAGE_VIEW",
  initiate_checkout: "INITIATE_CHECKOUT",
  purchase: "PURCHASE",
};

const SALE_STATUSES = new Set(["paid", "pending", "refunded", "chargeback"]);
const PAYMENT_METHODS = new Set(["pix", "card", "boleto", "other"]);

// Robôs (revisão de anúncio da Meta, prévias de link, buscadores, navegador
// automático) não são gente: não entram no funil.
const BOT_UA =
  /bot|crawl|spider|slurp|facebookexternalhit|facebookcatalog|meta-external|headless|lighthouse|pagespeed|inspectiontool|adsbot|preview|python|curl|wget|phantom|puppeteer|playwright|selenium/i;

function isBot(req: NextRequest): boolean {
  const ua = req.headers.get("user-agent") || "";
  if (!ua) return true;
  if (BOT_UA.test(ua)) return true;
  // Pré-carregamento da página pelo app do Facebook/Instagram (a pessoa ainda não clicou).
  const purpose = `${req.headers.get("purpose") || ""} ${req.headers.get("sec-purpose") || ""} ${req.headers.get("x-purpose") || ""}`;
  return /prefetch|preview/i.test(purpose);
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    const { product, event, session_id: sessionId } = body;

    if (event !== "purchase" && isBot(req)) {
      return NextResponse.json({ ok: true, ignored: "bot" }, { status: 200, headers: CORS_HEADERS });
    }

    // Clique, visita e IC só contam quando vêm de anúncio: precisam trazer
    // alguma UTM ou o fbclid. Visita direta, teste sem UTM e robô que abre a
    // página "limpa" ficam de fora. Venda sempre entra.
    if (event !== "purchase" && !hasAdOrigin(body)) {
      return NextResponse.json({ ok: true, ignored: "sem-origem" }, { status: 200, headers: CORS_HEADERS });
    }

    // Robô de revisão de anúncio da Meta: chega com as UTMs do anúncio, mas com
    // o nome da campanha com "+" no lugar dos espaços ("CTV+KIDS+4|id"). Gente
    // de verdade chega com espaço ("CTV KIDS 4|id").
    if (event !== "purchase" && isReviewRobotCampaign(body.utm_campaign)) {
      return NextResponse.json({ ok: true, ignored: "robo-revisao" }, { status: 200, headers: CORS_HEADERS });
    }

    if (!product || typeof product !== "string") {
      return NextResponse.json(
        { error: "campo 'product' é obrigatório" },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (!event || !EVENT_MAP[event]) {
      return NextResponse.json(
        { error: "campo 'event' inválido" },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (!sessionId || typeof sessionId !== "string") {
      return NextResponse.json(
        { error: "campo 'session_id' é obrigatório" },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const slug = product.trim().toLowerCase().slice(0, 100);

    const productRecord = await prisma.product.upsert({
      where: { slug },
      update: {},
      create: { slug, name: slug },
    });

    let value: number | null = null;
    let taxAmount: number | null = null;
    let saleStatus: string | null = null;
    let paymentMethod: string | null = null;

    if (event === "purchase") {
      const parsed = Number(body.value);
      value = Number.isFinite(parsed) ? parsed : null;

      const parsedTax = Number(body.tax);
      taxAmount = Number.isFinite(parsedTax) ? parsedTax : null;

      const statusInput =
        typeof body.status === "string" ? body.status.toLowerCase() : null;
      saleStatus = statusInput && SALE_STATUSES.has(statusInput) ? statusInput : "paid";

      const methodInput =
        typeof body.payment_method === "string" ? body.payment_method.toLowerCase() : null;
      paymentMethod =
        methodInput && PAYMENT_METHODS.has(methodInput) ? methodInput : "other";
    }

    await prisma.event.create({
      data: {
        productId: productRecord.id,
        type: EVENT_MAP[event],
        sessionId: sessionId.slice(0, 100),
        value,
        // Sem gateway/marketplace no meio (venda lançada direto pelo script),
        // o valor recebido é o valor cheio.
        netValue: value,
        taxAmount,
        saleStatus,
        paymentMethod,
        url: typeof body.url === "string" ? body.url.slice(0, 2000) : null,
        referrer:
          typeof body.referrer === "string" ? body.referrer.slice(0, 2000) : null,
        utmSource: normalizeUtm(body.utm_source),
        utmMedium: normalizeUtm(body.utm_medium),
        utmCampaign: normalizeUtm(body.utm_campaign),
        utmContent: normalizeUtm(body.utm_content),
        utmTerm: normalizeUtm(body.utm_term),
        adAccount: normalizeUtm(body.ad_account),
        userAgent: (req.headers.get("user-agent") || "").slice(0, 400) || null,
      },
    });

    return NextResponse.json({ ok: true }, { status: 201, headers: CORS_HEADERS });
  } catch (err) {
    console.error("Erro em /api/track", err);
    return NextResponse.json(
      { error: "erro interno" },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}

const ORIGIN_FIELDS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid"];

function hasAdOrigin(body: Record<string, unknown>): boolean {
  if (ORIGIN_FIELDS.some((k) => typeof body[k] === "string" && (body[k] as string).trim() !== "")) {
    return true;
  }
  // Reserva: script antigo em cache não manda o fbclid, mas ele está na URL.
  return typeof body.url === "string" && /[?&](fbclid|utm_[a-z]+)=[^&#]/i.test(body.url);
}

function isReviewRobotCampaign(v: unknown): boolean {
  if (typeof v !== "string") return false;
  const name = v.split("|")[0];
  return name.includes("+") && !/\s/.test(name);
}

function normalizeUtm(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 200);
}
