import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";

export async function GET(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;
  const ruleId = new URL(req.url).searchParams.get("ruleId");
  const logs = await prisma.ruleLog.findMany({
    where: ruleId ? { ruleId } : {},
    orderBy: { createdAt: "desc" },
    take: 100,
    include: { rule: { select: { name: true } } },
  });
  return NextResponse.json({
    logs: logs.map((l) => ({
      id: l.id,
      rule: l.rule.name,
      entityName: l.entityName,
      level: l.level,
      detail: l.detail,
      ok: l.ok,
      dryRun: l.dryRun,
      createdAt: l.createdAt,
    })),
  });
}
