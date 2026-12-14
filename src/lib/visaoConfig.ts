import { prisma } from "@/lib/prisma";

// Lista que o Kaik me passa: quais contas de anúncios e quais ofertas valem na
// Visão Geral. Para mudar, edito aqui e aumento "version".
export const VISAO_CONFIG = {
  version: 2,
  // Só estas contas entram na lista (ID da Meta, com act_). Kaik Marketing:
  allowedAccounts: ["act_1397043661532870"],
  // Ofertas ativas (palavra-chave). As demais são pausadas uma vez por versão;
  // depois disso o que você pausar/reativar na tela é respeitado.
  activeKeywords: ["radio"],
};

// Zera o imposto das ofertas uma única vez (igual ao Resumo, que não desconta
// imposto sobre o gasto). Chave própria, pra rodar mesmo em quem já passou
// pela versão anterior da configuração.
async function resetTaxOnce() {
  const key = "visao:taxReset:1";
  if (await prisma.setting.findUnique({ where: { key } })) return;
  await prisma.oferta.updateMany({ data: { taxPct: 0 } });
  await prisma.setting.create({ data: { key, value: "1" } });
}

export async function applyVisaoConfig() {
  await resetTaxOnce();
  const key = "visao:configVersion";
  const saved = await prisma.setting.findUnique({ where: { key } });
  if (saved?.value === String(VISAO_CONFIG.version)) return;
  const ofertas = await prisma.oferta.findMany({ where: { status: "active" } });
  const toPause = ofertas.filter((o) => !VISAO_CONFIG.activeKeywords.includes(o.keyword.trim().toLowerCase())).map((o) => o.id);
  if (toPause.length) await prisma.oferta.updateMany({ where: { id: { in: toPause } }, data: { status: "paused" } });
  // Igual ao Resumo: sem imposto extra sobre o gasto (dá para pôr na oferta depois).
  await prisma.oferta.updateMany({ data: { taxPct: 0 } });
  await prisma.contaAnuncio.deleteMany({ where: { metaId: { notIn: VISAO_CONFIG.allowedAccounts } } });
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: String(VISAO_CONFIG.version) },
    update: { value: String(VISAO_CONFIG.version) },
  });
}
