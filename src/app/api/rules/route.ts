import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { parseRuleInput } from "@/lib/rules";

export async function GET() {
  const { response } = await requireSession();
  if (response) return response;
  const rules = await prisma.rule.findMany({ orderBy: { createdAt: "asc" } });
  return NextResponse.json({ rules });
}

export async function POST(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;
  try {
    const data = parseRuleInput(await req.json());
    const rule = await prisma.rule.create({ data });
    return NextResponse.json({ rule }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
