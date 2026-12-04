import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/requireSession";
import { readScope } from "@/lib/scope";
import { buildRows, type Level } from "@/lib/rows";

export async function GET(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;

  const { searchParams } = new URL(req.url);
  const { productWhere, start, end } = readScope(searchParams);
  const levelParam = searchParams.get("level");
  const level: Level =
    levelParam === "account" || levelParam === "adset" || levelParam === "ad" ? levelParam : "campaign";

  const { campaigns, tracking } = await buildRows(productWhere, level, start, end);
  return NextResponse.json({ campaigns, level, tracking });
}
