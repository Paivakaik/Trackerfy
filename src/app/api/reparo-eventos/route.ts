import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";

// TEMPORÁRIA: (GET) mostra os eventos de hoje com o navegador de cada um;
// (POST) repõe as visitas reais de 07/12 apagadas junto com os robôs.
const P = "cmxblmv50000016bi898q8ewa";
const SINCE = new Date("2026-12-07T03:00:00.000Z");

export async function GET() {
  const { response } = await requireSession();
  if (response) return response;
  const ev = await prisma.event.findMany({
    where: { productId: P, createdAt: { gte: SINCE } },
    select: { type: true, sessionId: true, utmSource: true, utmCampaign: true, userAgent: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json({ ev });
}

export async function POST(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;
  const { rows, confirm } = (await req.json()) as {
    rows: { campaign: string; clicks: number; views: number; ics: number }[];
    confirm?: boolean;
  };
  const data: any[] = [];
  const at = new Date("2026-12-07T09:00:00.000Z");
  for (const r of rows) {
    for (let i = 0; i < r.clicks; i++) {
      const sessionId = `reposto-0712-${r.campaign.split("|")[1] || r.campaign}-${i}`;
      const base = { productId: P, sessionId, utmSource: "FB", utmCampaign: r.campaign, createdAt: at, userAgent: "reposto (apagado por engano em 07/12)" };
      data.push({ ...base, type: "CLICK" });
      if (i < r.views) data.push({ ...base, type: "PAGE_VIEW" });
      if (i < r.ics) data.push({ ...base, type: "INITIATE_CHECKOUT" });
    }
  }
  if (!confirm) return NextResponse.json({ wouldInsert: data.length });
  const res = await prisma.event.createMany({ data });
  return NextResponse.json({ inserted: res.count });
}
