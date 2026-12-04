import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { runRule } from "@/lib/rules";

export const maxDuration = 60;

// "Executar agora": roda a regra na hora, ignorando frequência e horário.
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const { response } = await requireSession();
  if (response) return response;
  const rule = await prisma.rule.findUnique({ where: { id: params.id } });
  if (!rule) return NextResponse.json({ error: "regra não encontrada" }, { status: 404 });
  try {
    return NextResponse.json(await runRule(rule, true));
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
