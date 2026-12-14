import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/requireSession";
import { syncVisaoSpend } from "@/lib/visao";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;
  const body = await req.json().catch(() => ({}));
  const result = await syncVisaoSpend(Number(body?.days) || 3, body?.force === true);
  return NextResponse.json(result);
}
