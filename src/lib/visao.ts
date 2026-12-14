import { prisma } from "@/lib/prisma";
import { fetchDailyCampaignSpend } from "@/lib/meta";
import { getRateToBRL } from "@/lib/fx";
import { getAdSpendTotal } from "@/lib/adspend";
import { syncMetaAdConnection } from "@/lib/metaSync";
import { normalizeUtmName, displayUtmName as displayName } from "@/lib/scope";

const SP = "America/Sao_Paulo";
export function dateStrBRT(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: SP, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

// ---------------------------------------------------------------- sincronia
const FRESH_MS = 4 * 60 * 1000;

export type SyncResult = { synced: number; skipped: number; errors: string[] };

// Lê o gasto por campanha de cada conta ligada a alguma oferta ativa. Pula a
// conta lida há menos de 4 min que já cobre os dias pedidos (a menos que
// force=true), pra não estourar o limite de chamadas da Meta.
export async function syncVisaoSpend(days: number, force: boolean): Promise<SyncResult> {
  const span = Math.min(Math.max(Math.floor(days) || 3, 1), 90);
  const contas = await prisma.contaAnuncio.findMany({
    where: { offers: { some: { oferta: { status: "active" } } } },
  });
  const result: SyncResult = { synced: 0, skipped: 0, errors: [] };
  const until = new Date();
  const since = new Date(until.getTime() - (span - 1) * 86400000);
  const sinceStr = dateStrBRT(since);
  const untilStr = dateStrBRT(until);

  await Promise.all(
    contas.map(async (c) => {
      const fresh = c.spendSyncedAt && Date.now() - c.spendSyncedAt.getTime() < FRESH_MS && c.spendDays >= span;
      if (fresh && !force) {
        result.skipped++;
        return;
      }
      try {
        let conn = c.connectionId ? await prisma.adConnection.findUnique({ where: { id: c.connectionId } }) : null;
        if (!conn) conn = await prisma.adConnection.findFirst({ where: { platform: "meta" } });
        if (!conn) throw new Error("sem conexão com a Meta para ler esta conta");
        const rate = await getRateToBRL(c.currency);
        const raw = await fetchDailyCampaignSpend(conn.accessToken, c.metaId, sinceStr, untilStr);
        // Campanhas com o mesmo nome no mesmo dia somam numa linha só.
        const merged = new Map<string, { campaign: string; date: string; amount: number }>();
        for (const r of raw) {
          const k = `${r.campaign}|${r.date}`;
          const prev = merged.get(k);
          if (prev) prev.amount += r.amount;
          else merged.set(k, { campaign: r.campaign, date: r.date, amount: r.amount });
        }
        const rows = Array.from(merged.values());
        await prisma.$transaction([
          prisma.gastoConta.deleteMany({ where: { contaId: c.id, date: { gte: sinceStr, lte: untilStr } } }),
          prisma.gastoConta.createMany({
            data: rows
              .filter((r) => r.amount > 0)
              .map((r) => ({ contaId: c.id, campaign: r.campaign, date: r.date, amount: r.amount, rate })),
            skipDuplicates: true,
          }),
          prisma.contaAnuncio.update({
            where: { id: c.id },
            data: { spendSyncedAt: new Date(), spendDays: Math.max(span, 0), spendError: null },
          }),
        ]);
        result.synced++;
      } catch (err: any) {
        result.errors.push(`${c.name}: ${err.message}`);
        await prisma.contaAnuncio.update({ where: { id: c.id }, data: { spendError: err.message } }).catch(() => null);
      }
    })
  );
  return result;
}

// ------------------------------------------------------------------ cálculo
export type Metrics = {
  spend: number;
  gross: number; // faturamento (vendas aprovadas, valor cheio)
  gatewayFees: number; // taxas da Wiapy
  tax: number; // imposto sobre o gasto
  profit: number;
  roi: number | null; // faturamento líquido ÷ (gasto + imposto)
  sales: number;
  cpa: number | null;
  ticket: number | null;
  margin: number | null;
};

type Acc = { spend: number; gross: number; net: number; sales: number };
const blank = (): Acc => ({ spend: 0, gross: 0, net: 0, sales: 0 });

function finish(a: Acc, taxPct: number): Metrics {
  const tax = (a.spend * taxPct) / 100;
  const gatewayFees = Math.max(0, a.gross - a.net);
  const profit = a.net - a.spend - tax; // igual ao Resumo: líquido − gasto
  const cost = a.spend + tax;
  return {
    spend: a.spend,
    gross: a.gross,
    gatewayFees,
    tax,
    profit,
    roi: cost > 0 ? a.net / cost : null,
    sales: a.sales,
    cpa: a.sales > 0 ? a.spend / a.sales : null,
    ticket: a.sales > 0 ? a.gross / a.sales : null,
    margin: a.gross > 0 ? (profit / a.gross) * 100 : null,
  };
}

export type VisaoInput = {
  start: Date;
  end: Date;
  ofertaIds: string[] | null; // null = todas
  contaIds: string[] | null;
  // Quando pedido, devolve também o detalhe por campanha dessa oferta ou conta.
  detail?: { ofertaId?: string; contaId?: string };
};

export type CampaignRow = Metrics & { name: string; oldName: boolean };

export async function computeVisao(input: VisaoInput) {
  const startStr = dateStrBRT(input.start);
  const endStr = dateStrBRT(input.end);

  const ofertas = await prisma.oferta.findMany({
    where: { status: "active" },
    orderBy: { createdAt: "asc" },
    include: { products: true, accounts: { include: { conta: true } } },
  });
  const shown = ofertas.filter((o) => !input.ofertaIds || input.ofertaIds.includes(o.id));
  const contaFilter = input.contaIds ? new Set(input.contaIds) : null;
  const warnings: string[] = [];
  const setup: string[] = [];
  for (const o of shown) {
    if (o.products.length === 0) setup.push(`${o.name}: falta ligar o produto/checkout (sem isso não aparecem vendas).`);
    if (o.accounts.length === 0) setup.push(`${o.name}: falta ligar a conta de anúncios (sem isso não aparece gasto).`);
  }

  const contaIdsAll = Array.from(new Set(ofertas.flatMap((o) => o.accounts.map((a) => a.contaId))));
  const [gastos, campaignNames] = await Promise.all([
    prisma.gastoConta.findMany({
      where: { contaId: { in: contaIdsAll }, date: { gte: startStr, lte: endStr } },
      select: { contaId: true, campaign: true, amount: true, rate: true },
    }),
    // nome da campanha → conta (de qualquer dia), pra descobrir de qual conta veio uma venda
    prisma.gastoConta.findMany({
      where: { contaId: { in: contaIdsAll } },
      distinct: ["contaId", "campaign"],
      select: { contaId: true, campaign: true },
    }),
  ]);

  const perOferta = new Map<string, Acc>(shown.map((o) => [o.id, blank()]));
  const perConta = new Map<string, Acc>();
  const perProduct = new Map<string, { spend: number; sales: number; net: number }>();
  const perOfertaConta = new Map<string, Acc>();
  // Detalhe por campanha (só quando pedido): chave = nome normalizado.
  const camps = new Map<string, { name: string; acc: Acc; hasSpend: boolean; taxPct: number }>();
  const campOf = (name: string, taxPct: number) => {
    const k = normalizeUtmName(name);
    let c = camps.get(k);
    if (!c) camps.set(k, (c = { name: displayName(name), acc: blank(), hasSpend: false, taxPct }));
    return c;
  };
  const wanted = (ofertaId: string, contaId: string | null) =>
    !!input.detail &&
    (!input.detail.ofertaId || input.detail.ofertaId === ofertaId) &&
    (!input.detail.contaId || input.detail.contaId === contaId);
  const bump = (m: Map<string, Acc>, k: string) => {
    let a = m.get(k);
    if (!a) m.set(k, (a = blank()));
    return a;
  };

  // Gasto, mesma fonte do Resumo: soma do AdSpend dos produtos da oferta (é o
  // que o painel principal usa). Contas ligadas à oferta que NÃO são a conta
  // conectada de algum produto dela (outra conta, outra moeda) somam por fora,
  // pela leitura própria da Visão Geral (GastoConta), por palavra-chave.
  const connections = await prisma.adConnection.findMany({
    where: { platform: "meta", productId: { in: Array.from(new Set(ofertas.flatMap((o) => o.products.map((p) => p.productId)))) } },
    select: { productId: true, adAccountId: true },
  });
  for (const o of shown) {
    const connected = new Set(connections.filter((c) => o.products.some((p) => p.productId === c.productId)).map((c) => c.adAccountId));
    let dash = 0;
    for (const p of o.products) {
      const v = await getAdSpendTotal(p.productId, null, input.start, input.end);
      dash += v;
      perProduct.set(p.productId, { spend: v, sales: 0, net: 0 });
    }
    // a conta conectada recebe o gasto do painel principal
    const home = o.accounts.find((a) => connected.has(a.conta.metaId));
    if (home && (!contaFilter || contaFilter.has(home.contaId))) {
      perOferta.get(o.id)!.spend += dash;
      bump(perConta, home.contaId).spend += dash;
      bump(perOfertaConta, `${o.id}|${home.contaId}`).spend += dash;
    } else if (!home && !contaFilter) {
      perOferta.get(o.id)!.spend += dash;
    }
  }
  const extraContaIds = new Set<string>();
  for (const o of shown) {
    const connected = new Set(connections.filter((c) => o.products.some((p) => p.productId === c.productId)).map((c) => c.adAccountId));
    for (const a of o.accounts) if (!connected.has(a.conta.metaId)) extraContaIds.add(a.contaId);
  }
  for (const g of gastos) {
    const name = g.campaign.toLowerCase();
    const cands = ofertas
      .filter((o) => o.accounts.some((a) => a.contaId === g.contaId) && name.includes(o.keyword.toLowerCase()))
      .sort((a, b) => b.keyword.length - a.keyword.length);
    const owner = cands[0];
    if (!owner || !perOferta.has(owner.id)) continue;
    if (contaFilter && !contaFilter.has(g.contaId)) continue;
    const brl = g.amount * g.rate;
    const isHome = !extraContaIds.has(g.contaId);
    if (!isHome) {
      perOferta.get(owner.id)!.spend += brl;
      bump(perConta, g.contaId).spend += brl;
      bump(perOfertaConta, `${owner.id}|${g.contaId}`).spend += brl;
    }
    if (wanted(owner.id, g.contaId)) {
      const c = campOf(g.campaign, owner.taxPct);
      c.acc.spend += brl;
      c.hasSpend = true;
    }
  }

  // Vendas: toda venda dos produtos da oferta conta, mesmo se o nome da
  // campanha mudou. A conta é achada pelo nome; se a oferta tem uma conta só,
  // é ela.
  const productOwner = new Map<string, string>();
  for (const o of shown) {
    for (const p of o.products) {
      if (productOwner.has(p.productId)) warnings.push(`O checkout de um produto está em mais de uma oferta (${o.name}); a venda foi contada só na primeira.`);
      else productOwner.set(p.productId, o.id);
    }
  }
  const campToConta = new Map<string, string>();
  for (const c of campaignNames) campToConta.set(normalizeUtmName(c.campaign), c.contaId);

  const events = productOwner.size
    ? await prisma.event.findMany({
        where: {
          type: "PURCHASE",
          saleStatus: "paid",
          productId: { in: Array.from(productOwner.keys()) },
          createdAt: { gte: input.start, lte: input.end },
        },
        select: { productId: true, value: true, netValue: true, taxAmount: true, utmCampaign: true },
      })
    : [];

  for (const ev of events) {
    const ofertaId = productOwner.get(ev.productId)!;
    const oferta = shown.find((o) => o.id === ofertaId)!;
    let contaId: string | null = null;
    if (oferta.accounts.length === 1) contaId = oferta.accounts[0].contaId;
    else if (ev.utmCampaign) contaId = campToConta.get(normalizeUtmName(ev.utmCampaign)) ?? null;
    if (contaFilter && (!contaId || !contaFilter.has(contaId))) continue;
    const gross = ev.value ?? 0;
    const net = (ev.netValue ?? ev.value ?? 0) - (ev.taxAmount ?? 0);
    const pp = perProduct.get(ev.productId);
    if (pp && (!contaFilter || (contaId && contaFilter.has(contaId)))) {
      pp.sales += 1;
      pp.net += net;
    }
    if (wanted(ofertaId, contaId)) {
      const c = campOf(ev.utmCampaign || "(sem campanha identificada)", oferta.taxPct);
      c.acc.gross += gross;
      c.acc.net += net;
      c.acc.sales += 1;
    }
    for (const a of [perOferta.get(ofertaId)!, ...(contaId ? [bump(perConta, contaId), bump(perOfertaConta, `${ofertaId}|${contaId}`)] : [])]) {
      a.gross += gross;
      a.net += net;
      a.sales += 1;
    }
  }

  // Campanhas ativas por oferta (status atual da Meta, dos produtos ligados).
  const statuses = await prisma.campaignStatus.findMany({
    where: { productId: { in: Array.from(productOwner.keys()) }, status: "ACTIVE" },
    select: { productId: true, campaign: true },
  });
  const prodNames = new Map((await prisma.product.findMany({ select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  const rows = shown.map((o) => {
    const pids = new Set(o.products.map((p) => p.productId));
    const kw = o.keyword.toLowerCase();
    const active = new Set(statuses.filter((s) => pids.has(s.productId) && s.campaign.toLowerCase().includes(kw)).map((s) => s.campaign)).size;
    return {
      id: o.id,
      name: o.name,
      keyword: o.keyword,
      activeCampaigns: active,
      products: o.products.map((p) => ({ name: prodNames.get(p.productId) || p.productId, ...(perProduct.get(p.productId) || { spend: 0, sales: 0, net: 0 }) })),
      ...finish(perOferta.get(o.id)!, o.taxPct),
    };
  });

  // Total: soma dos números de cada oferta (cada uma com o seu imposto).
  const sumAcc = blank();
  let taxTotal = 0;
  for (const o of shown) {
    const a = perOferta.get(o.id)!;
    sumAcc.spend += a.spend;
    sumAcc.gross += a.gross;
    sumAcc.net += a.net;
    sumAcc.sales += a.sales;
    taxTotal += (a.spend * o.taxPct) / 100;
  }
  const total = finish(sumAcc, 0);
  total.tax = taxTotal;
  total.profit = sumAcc.net - sumAcc.spend - taxTotal;
  total.roi = sumAcc.spend + taxTotal > 0 ? sumAcc.net / (sumAcc.spend + taxTotal) : null;
  total.margin = sumAcc.gross > 0 ? (total.profit / sumAcc.gross) * 100 : null;

  const contas = await prisma.contaAnuncio.findMany({
    where: { id: { in: contaIdsAll } },
    select: { id: true, name: true, currency: true, status: true, spendSyncedAt: true, spendError: true },
  });
  const lastSync = contas.reduce<Date | null>((m, c) => (c.spendSyncedAt && (!m || c.spendSyncedAt > m) ? c.spendSyncedAt : m), null);

  // Por conta: o imposto de cada oferta incide sobre o gasto dela naquela conta.
  const contaRows = contas
    .filter((c) => !contaFilter || contaFilter.has(c.id))
    .map((c) => {
      const a = perConta.get(c.id) ?? blank();
      let taxSum = 0;
      for (const o of shown) taxSum += ((perOfertaConta.get(`${o.id}|${c.id}`)?.spend ?? 0) * o.taxPct) / 100;
      const m = finish(a, 0);
      m.tax = taxSum;
      m.profit = a.net - a.spend - taxSum;
      m.roi = a.spend + taxSum > 0 ? a.net / (a.spend + taxSum) : null;
      m.margin = a.gross > 0 ? (m.profit / a.gross) * 100 : null;
      return { id: c.id, name: c.name, status: c.status, currency: c.currency, ...m };
    });

  const campaigns: CampaignRow[] = Array.from(camps.values()).map((c) => {
    const m = finish(c.acc, c.taxPct);
    return { name: c.name, oldName: !c.hasSpend, ...m };
  });

  return {
    ofertas: rows,
    contas: contaRows,
    campaigns,
    total,
    lastSync,
    syncErrors: contas.filter((c) => c.spendError).map((c) => `${c.name}: ${c.spendError}`),
    inactiveAccounts: contas.filter((c) => c.status !== "ACTIVE").map((c) => ({ id: c.id, name: c.name, status: c.status })),
    warnings: Array.from(new Set(warnings)),
    setup,
    // acumuladores por conta e por oferta+conta ficam prontos para a etapa 3
    _contas: Array.from(perConta.entries()),
  };
}
