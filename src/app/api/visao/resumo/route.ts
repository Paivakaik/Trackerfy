import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/requireSession";
import { resolvePeriod, PeriodKey } from "@/lib/dateRanges";
import { computeVisao } from "@/lib/visao";
import { listSavedRates } from "@/lib/fx";

export const maxDuration = 60;

const list = (v: string | null) => (v ? v.split(",").filter(Boolean) : null);

export async function GET(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;
  const sp = new URL(req.url).searchParams;
  const period = (sp.get("period") as PeriodKey) || "today";
  const { start, end } = resolvePeriod(period, sp.get("from"), sp.get("to"));
  const detOferta = sp.get("detalheOferta");
  const detConta = sp.get("detalheConta");
  const data = await computeVisao({
    start,
    end,
    ofertaIds: list(sp.get("ofertaIds")),
    contaIds: list(sp.get("contaIds")),
    detail: detOferta || detConta ? { ofertaId: detOferta || undefined, contaId: detConta || undefined } : undefined,
  });
  const { _contas, ...rest } = data;
  return NextResponse.json({ ...rest, rates: await listSavedRates() });
}
