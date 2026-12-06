import { prisma } from "@/lib/prisma";
import type { Rule, AdConnection } from "@prisma/client";
import { resolvePeriod, startOfDayBRT, endOfDayBRT, type PeriodKey } from "@/lib/dateRanges";
import { buildRows, type MetricRow } from "@/lib/rows";
import { syncMetaAdConnection } from "@/lib/metaSync";
import { updateMetaEntity } from "@/lib/meta";

export type Condition = { metric: string; op: "gt" | "lt" | "gte" | "lte"; value: number };

export const METRICS: Record<string, { label: string; get: (r: MetricRow) => number | null }> = {
  spend: { label: "Gasto", get: (r) => r.spend },
  cpa: { label: "CPA", get: (r) => r.cpa },
  roi: { label: "ROI", get: (r) => r.roi },
  roas: { label: "ROAS", get: (r) => r.roas },
  profit: { label: "Lucro", get: (r) => r.profit },
  margin: { label: "Margem de Lucro", get: (r) => r.margin },
  cpc: { label: "CPC", get: (r) => r.cpc },
  budget: { label: "Orçamento", get: (r) => r.budget },
  cpi: { label: "CPI", get: (r) => r.cpi },
  sales: { label: "Vendas", get: (r) => r.salesApproved },
  ics: { label: "ICs", get: (r) => r.ics },
  ctr: { label: "CTR", get: (r) => r.ctr },
  cpm: { label: "CPM", get: (r) => r.cpm },
  clicks: { label: "Cliques", get: (r) => r.clicks },
  pageViews: { label: "Vis. de Pág", get: (r) => r.pageViews },
};

export const OPS: Record<Condition["op"], { label: string; test: (a: number, b: number) => boolean }> = {
  gt: { label: "Maior que", test: (a, b) => a > b },
  lt: { label: "Menor que", test: (a, b) => a < b },
  gte: { label: "Maior ou igual a", test: (a, b) => a >= b },
  lte: { label: "Menor ou igual a", test: (a, b) => a <= b },
};

export const ACTIONS = ["pause", "activate", "set_budget", "increase_budget", "decrease_budget"] as const;

// "today", "yesterday", "max" e "Nd_incl" / "Nd_excl" (últimos N dias,
// incluindo ou excluindo hoje), no fuso de Brasília.
export function resolveRulePeriod(key: string): { start: Date; end: Date } {
  const m = /^(\d+)d_(incl|excl)$/.exec(key);
  if (!m) return resolvePeriod((["today", "yesterday", "max"].includes(key) ? key : "today") as PeriodKey);
  const days = Number(m[1]);
  const [y, mo, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" })
    .format(new Date())
    .split("-")
    .map(Number);
  const shift = (delta: number) => {
    const dt = new Date(Date.UTC(y, mo - 1, d + delta));
    return [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()] as const;
  };
  const endDay = m[2] === "incl" ? shift(0) : shift(-1);
  const startDay = m[2] === "incl" ? shift(-(days - 1)) : shift(-days);
  return { start: startOfDayBRT(...startDay), end: endOfDayBRT(...endDay) };
}

function zeroRow(key: string, name: string, budget: number | null): MetricRow {
  return {
    key,
    name,
    parent: null,
    status: null,
    budget,
    budgetType: null,
    spend: 0,
    impressions: 0,
    clicks: 0,
    pageViews: 0,
    ics: 0,
    salesInit: 0,
    salesApproved: 0,
    revenue: 0,
    profit: 0,
    roas: null,
    roi: null,
    margin: null,
    cpa: null,
    cpi: null,
    convRate: 0,
    cpc: null,
    cpm: null,
    ctr: null,
    hookRate: null,
    holdRate: null,
  };
}

// Soma as linhas pra condição no "nível do dashboard" (o painel inteiro).
function totalRow(rows: MetricRow[]): MetricRow {
  const t = zeroRow("__total__", "Dashboard", null);
  for (const r of rows) {
    t.spend += r.spend;
    t.impressions += r.impressions;
    t.clicks += r.clicks;
    t.pageViews += r.pageViews;
    t.ics += r.ics;
    t.salesApproved += r.salesApproved;
    t.revenue += r.revenue;
  }
  t.profit = t.revenue - t.spend;
  t.roas = t.roi = t.spend > 0 ? t.revenue / t.spend : null;
  t.margin = t.revenue > 0 ? (t.profit / t.revenue) * 100 : null;
  t.cpa = t.salesApproved > 0 ? t.spend / t.salesApproved : null;
  t.cpi = t.ics > 0 ? t.spend / t.ics : null;
  t.cpc = t.clicks > 0 ? t.spend / t.clicks : null;
  t.cpm = t.impressions > 0 ? (t.spend / t.impressions) * 1000 : null;
  t.ctr = t.impressions > 0 ? (t.clicks / t.impressions) * 100 : null;
  return t;
}

function conditionsMet(conditions: Condition[], row: MetricRow): boolean {
  if (conditions.length === 0) return false; // regra sem condição nunca age sozinha
  return conditions.every((c) => {
    const value = METRICS[c.metric]?.get(row);
    // Métrica sem valor (ex: CPA sem nenhuma venda) não satisfaz a condição.
    return value !== null && value !== undefined && OPS[c.op]?.test(value, Number(c.value));
  });
}

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function brtHour(): number {
  return (new Date().getUTCHours() + 21) % 24;
}

export type RunResult = { ran: boolean; reason?: string; checked: number; acted: number; errors: number };

// Roda uma regra agora. force=true ignora frequência e janela de horário
// (botão "Executar agora"), mas respeita o limite diário por item.
// skipFrequency=true ignora só a frequência (usado quando chega uma venda).
export async function runRule(rule: Rule, force = false, skipFrequency = false): Promise<RunResult> {
  const skip = (reason: string): RunResult => ({ ran: false, reason, checked: 0, acted: 0, errors: 0 });
  if (!force) {
    if (!rule.enabled) return skip("desligada");
    const due = rule.lastRunAt ? rule.lastRunAt.getTime() + rule.frequencyMinutes * 60000 - 60000 : 0;
    if (!skipFrequency && Date.now() < due) return skip("ainda não é hora");
    if (rule.windowStart != null && rule.windowEnd != null) {
      const h = brtHour();
      const inside =
        rule.windowStart <= rule.windowEnd
          ? h >= rule.windowStart && h < rule.windowEnd
          : h >= rule.windowStart || h < rule.windowEnd;
      if (!inside) return skip("fora do horário");
    }
  }

  await prisma.rule.update({ where: { id: rule.id }, data: { lastRunAt: new Date() } });

  const connections = await prisma.adConnection.findMany({
    where: { platform: "meta", adAccountId: { not: null }, ...(rule.productId ? { productId: rule.productId } : {}) },
  });
  const conditions = (Array.isArray(rule.conditions) ? rule.conditions : []) as unknown as Condition[];
  const { start, end } = resolveRulePeriod(rule.period);
  const today = resolveRulePeriod("today");
  const level = rule.target as "campaign" | "adset" | "ad";
  const result: RunResult = { ran: true, checked: 0, acted: 0, errors: 0 };

  for (const connection of connections) {
    // Números frescos antes de decidir: gasto, status e orçamento da Meta.
    try {
      await syncMetaAdConnection(connection, 2);
    } catch (err: any) {
      await log(rule, { metaId: "-", name: "Sincronização com a Meta" }, level, `Falhou: ${err.message}`, false);
      result.errors++;
      continue;
    }

    const productWhere = { productId: connection.productId };
    const [{ campaigns: rows }, entities] = await Promise.all([
      buildRows(productWhere, level, start, end),
      prisma.metaEntity.findMany({ where: { ...productWhere, level } }),
    ]);
    const rowByKey = new Map(rows.map((r) => [r.key, r]));
    const dashboard =
      rule.conditionLevel === "dashboard"
        ? totalRow(level === "campaign" ? rows : (await buildRows(productWhere, "campaign", start, end)).campaigns)
        : null;
    const needle = rule.nameFilter?.trim().toLowerCase();

    for (const entity of entities) {
      // "Em processamento" e "com problemas" também contam como ligado.
      const active = ["ACTIVE", "IN_PROCESS", "WITH_ISSUES"].includes(entity.status);
      const paused = entity.status === "PAUSED" || entity.status.endsWith("_PAUSED");
      if (rule.targetStatus === "active" ? !active : !paused) continue;
      if (needle && !entity.name.toLowerCase().includes(needle)) continue;
      result.checked++;

      const row = rowByKey.get(entity.nameKey) ?? zeroRow(entity.nameKey, entity.name, entity.dailyBudget);
      row.budget = entity.dailyBudget ?? entity.lifetimeBudget ?? null;
      if (!conditionsMet(conditions, dashboard ?? row)) continue;

      const change = planChange(rule, entity);
      if (!change) continue; // já está como a regra quer

      if (rule.dailyLimit) {
        const done = await prisma.ruleLog.count({
          where: { ruleId: rule.id, entityId: entity.metaId, ok: true, dryRun: false, createdAt: { gte: today.start } },
        });
        if (done >= rule.dailyLimit) continue;
      }

      const numbers = `gasto ${brl(row.spend)}, ${row.salesApproved} venda(s), ROAS ${row.roas === null ? "N/A" : row.roas.toFixed(2)}`;
      if (rule.dryRun) {
        await log(rule, entity, level, `Simulação: ${change.text} (${numbers})`, true, true);
        result.acted++;
        continue;
      }
      try {
        await updateMetaEntity(connection.accessToken, entity.metaId, change.api);
        await prisma.metaEntity.update({ where: { id: entity.id }, data: change.local });
        if (level === "campaign" && change.local.status) {
          await prisma.campaignStatus.updateMany({
            where: { productId: connection.productId, campaign: entity.name },
            data: { status: change.local.status },
          });
        }
        await log(rule, entity, level, `${change.text} (${numbers})`, true);
        result.acted++;
      } catch (err: any) {
        await log(rule, entity, level, `Não consegui ${change.text.toLowerCase()}: ${err.message}`, false);
        result.errors++;
      }
    }
  }
  return result;
}

type Entity = { metaId: string; name: string; status?: string; dailyBudget?: number | null };

function planChange(rule: Rule, entity: Entity) {
  if (rule.action === "pause") {
    return { text: "Pausado", api: { status: "PAUSED" as const }, local: { status: "PAUSED" } };
  }
  if (rule.action === "activate") {
    return { text: "Ativado", api: { status: "ACTIVE" as const }, local: { status: "ACTIVE" } };
  }
  const current = entity.dailyBudget;
  const value = rule.actionValue ?? 0;
  if (current == null || value <= 0) return null; // orçamento não fica neste nível
  let next =
    rule.action === "set_budget"
      ? value
      : rule.action === "increase_budget"
      ? rule.actionUnit === "brl"
        ? current + value
        : current * (1 + value / 100)
      : rule.actionUnit === "brl"
      ? current - value
      : current * (1 - value / 100);
  if (rule.maxBudget) next = Math.min(next, rule.maxBudget);
  next = Math.max(6, Math.round(next * 100) / 100); // piso de segurança: R$ 6/dia
  if (Math.abs(next - current) < 0.01) return null;
  return {
    text: `Orçamento de ${brl(current)} para ${brl(next)}`,
    api: { dailyBudget: next },
    local: { dailyBudget: next } as { dailyBudget: number; status?: string },
  };
}

function log(rule: Rule, entity: Entity, level: string, detail: string, ok: boolean, dryRun = false) {
  return prisma.ruleLog.create({
    data: {
      ruleId: rule.id,
      entityId: entity.metaId,
      entityName: entity.name,
      level,
      action: rule.action,
      detail: detail.slice(0, 500),
      ok,
      dryRun,
    },
  });
}

// Roda todas as regras que estão na hora (chamado pelo agendador).
export async function runDueRules() {
  const rules = await prisma.rule.findMany({ where: { enabled: true }, orderBy: { createdAt: "asc" } });
  const out = [];
  for (const rule of rules) {
    try {
      out.push({ rule: rule.name, ...(await runRule(rule)) });
    } catch (err: any) {
      out.push({ rule: rule.name, ran: false, reason: err.message });
    }
  }
  return out;
}

// Chegou uma venda paga: roda na hora as regras ligadas que olham para vendas
// (escala de orçamento), sem esperar o agendador nem a frequência da regra.
export async function runRulesOnSale(productId: string) {
  const rules = await prisma.rule.findMany({
    where: { enabled: true, OR: [{ productId }, { productId: null }] },
    orderBy: { createdAt: "asc" },
  });
  for (const rule of rules) {
    const conditions = (Array.isArray(rule.conditions) ? rule.conditions : []) as unknown as Condition[];
    if (!conditions.some((c) => c.metric === "sales")) continue;
    try {
      await runRule(rule, false, true);
    } catch (err) {
      console.error("regra na venda falhou", rule.name, err);
    }
  }
}

// Limpa e valida o corpo vindo da tela antes de gravar.
export function parseRuleInput(body: any) {
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";
  if (!name) throw new Error("Dê um nome para a regra");
  const action = ACTIONS.includes(body?.action) ? body.action : null;
  if (!action) throw new Error("Escolha uma ação");
  const conditions: Condition[] = (Array.isArray(body?.conditions) ? body.conditions : [])
    .filter((c: any) => METRICS[c?.metric] && OPS[c?.op as Condition["op"]] && Number.isFinite(Number(c?.value)))
    .map((c: any) => ({ metric: c.metric, op: c.op, value: Number(c.value) }));
  if (conditions.length === 0) throw new Error("Adicione pelo menos uma condição");
  const budgetAction = action.includes("budget");
  const actionValue = budgetAction ? Number(body?.actionValue) : null;
  if (budgetAction && !(actionValue! > 0)) throw new Error("Informe o valor do orçamento");
  const hour = (v: any) => (v === null || v === undefined || v === "" ? null : Math.min(23, Math.max(0, Number(v) | 0)));
  const num = (v: any) => (Number(v) > 0 ? Number(v) : null);
  const target = ["campaign", "adset", "ad"].includes(body?.target) ? body.target : "campaign";
  if (budgetAction && target === "ad") throw new Error("Anúncio não tem orçamento; use campanha ou conjunto");
  return {
    name,
    enabled: body?.enabled !== false,
    dryRun: body?.dryRun === true,
    productId: typeof body?.productId === "string" && body.productId && body.productId !== "all" ? body.productId : null,
    target,
    targetStatus: body?.targetStatus === "paused" ? "paused" : "active",
    nameFilter: typeof body?.nameFilter === "string" && body.nameFilter.trim() ? body.nameFilter.trim().slice(0, 100) : null,
    action,
    actionValue,
    actionUnit: budgetAction && action !== "set_budget" ? (body?.actionUnit === "brl" ? "brl" : "percent") : null,
    maxBudget: budgetAction ? num(body?.maxBudget) : null,
    conditionLevel: body?.conditionLevel === "dashboard" ? "dashboard" : "object",
    conditions,
    period: typeof body?.period === "string" && /^(today|yesterday|max|\d+d_(incl|excl))$/.test(body.period) ? body.period : "today",
    frequencyMinutes: [10, 15, 30, 60, 120, 180, 360, 1440].includes(Number(body?.frequencyMinutes))
      ? Number(body.frequencyMinutes)
      : 15,
    windowStart: hour(body?.windowStart),
    windowEnd: hour(body?.windowEnd),
    dailyLimit: num(body?.dailyLimit),
  };
}
