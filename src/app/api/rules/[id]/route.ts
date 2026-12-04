import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { parseRuleInput } from "@/lib/rules";

// PATCH com { enabled } só liga/desliga; com o formulário inteiro, edita.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const { response } = await requireSession();
  if (response) return response;
  const body = await req.json();
  try {
    const data = typeof body?.name === "string" ? parseRuleInput(body) : { enabled: body?.enabled === true };
    const rule = await prisma.rule.update({ where: { id: params.id }, data });
    return NextResponse.json({ rule });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { response } = await requireSession();
  if (response) return response;
  await prisma.rule.delete({ where: { id: params.id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
