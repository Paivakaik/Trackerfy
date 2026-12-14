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

// Põe 12,15% de imposto sobre o gasto nas ofertas, uma única vez (a Meta
// embute esse imposto na fatura). Depois disso o que você editar vale.
async function setTaxOnce() {
  const key = "visao:taxSet:12.15";
  if (await prisma.setting.findUnique({ where: { key } })) return;
  await prisma.oferta.updateMany({ data: { taxPct: 12.15 } });
  await prisma.setting.create({ data: { key, value: "1" } });
}

export async function applyVisaoConfig() {
  await setTaxOnce();
  const key = "visao:configVersion";
  const saved = await prisma.setting.findUnique({ where: { key } });
  if (saved?.value === String(VISAO_CONFIG.version)) return;
  const ofertas = await prisma.oferta.findMany({ where: { status: "active" } });
  const toPause = ofertas.filter((o) => !VISAO_CONFIG.activeKeywords.includes(o.keyword.trim().toLowerCase())).map((o) => o.id);
  if (toPause.length) await prisma.oferta.updateMany({ where: { id: { in: toPause } }, data: { status: "paused" } });
  await prisma.contaAnuncio.deleteMany({ where: { metaId: { notIn: VISAO_CONFIG.allowedAccounts } } });
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: String(VISAO_CONFIG.version) },
    update: { value: String(VISAO_CONFIG.version) },
  });
}
