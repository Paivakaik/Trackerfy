import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/requireSession";
import { fetchAdAccountDetails } from "@/lib/meta";
import { VISAO_CONFIG, applyVisaoConfig } from "@/lib/visaoConfig";

// Lê, em cada login da Meta já conectado, as contas de anúncios com status e
// moeda e grava/atualiza a lista. Não cria conexão nova nem mexe nas atuais.
export async function POST() {
  const { response } = await requireSession();
  if (response) return response;

  const connections = await prisma.adConnection.findMany({ where: { platform: "meta" } });
  // Um token por usuário da Meta (várias conexões podem repetir o mesmo login).
  const seen = new Set<string>();
  const unique = connections.filter((c) => {
    const key = c.metaUserId || c.accessToken;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Só entram as contas já conectadas a algum produto (as que você usa de
  // verdade); as outras do login da Meta ficam de fora e saem da lista.
  const wanted = new Set(
    connections.map((c) => c.adAccountId).filter((x): x is string => !!x && VISAO_CONFIG.allowedAccounts.includes(x))
  );
  await applyVisaoConfig();
  let total = 0;
  const errors: string[] = [];
  for (const conn of unique) {
    try {
      const accounts = await fetchAdAccountDetails(conn.accessToken);
      for (const a of accounts) {
        if (!wanted.has(a.id)) continue;
        await prisma.contaAnuncio.upsert({
          where: { metaId: a.id },
          create: { metaId: a.id, name: a.name, status: a.status, currency: a.currency, connectionId: conn.id },
          update: { name: a.name, status: a.status, currency: a.currency, connectionId: conn.id, syncedAt: new Date() },
        });
        total++;
      }
    } catch (err: any) {
      errors.push(err.message);
    }
  }
  if (errors.length === 0) {
    await prisma.contaAnuncio.deleteMany({ where: { metaId: { notIn: Array.from(wanted) } } });
  }
  return NextResponse.json({ ok: errors.length === 0, total, errors });
}
