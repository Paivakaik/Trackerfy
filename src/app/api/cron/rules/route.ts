import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { runDueRules } from "@/lib/rules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Chave do agendador externo: criada sozinha na primeira vez e guardada no banco.
async function cronKey(): Promise<string> {
  const row = await prisma.setting.findUnique({ where: { key: "rulesCronKey" } });
  if (row) return row.value;
  const value = randomBytes(24).toString("hex");
  await prisma.setting.create({ data: { key: "rulesCronKey", value } }).catch(() => null);
  return (await prisma.setting.findUnique({ where: { key: "rulesCronKey" } }))?.value ?? value;
}

// Chamado pelo agendador a cada poucos minutos: roda as regras que estão na
// hora. Aceita a chave no header Authorization (Bearer) ou quem está logado.
export async function GET(req: NextRequest) {
  const key = await cronKey();
  const sent = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  // O agendador da própria Vercel (vercel.json) manda o CRON_SECRET.
  const vercelCron = !!process.env.CRON_SECRET && sent === process.env.CRON_SECRET;
  const trusted = sent === key || vercelCron;
  const session = trusted ? null : await getServerSession(authOptions);
  if (!trusted && !session) {
    return NextResponse.json({ error: "não autorizado" }, { status: 401 });
  }
  // Logado e pedindo a chave (pra configurar o agendador): devolve só ela.
  if (session && new URL(req.url).searchParams.get("show") === "key") {
    return NextResponse.json({ key });
  }
  return NextResponse.json({ results: await runDueRules() });
}
