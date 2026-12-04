"use client";

import { useCallback, useEffect, useState } from "react";
import type { Product } from "@/lib/types";

type Condition = { metric: string; op: string; value: string };
type Rule = {
  id: string;
  name: string;
  enabled: boolean;
  dryRun: boolean;
  productId: string | null;
  target: string;
  targetStatus: string;
  nameFilter: string | null;
  action: string;
  actionValue: number | null;
  actionUnit: string | null;
  maxBudget: number | null;
  conditionLevel: string;
  conditions: { metric: string; op: string; value: number }[];
  period: string;
  frequencyMinutes: number;
  windowStart: number | null;
  windowEnd: number | null;
  dailyLimit: number | null;
  lastRunAt: string | null;
};
type Log = { id: string; rule: string; entityName: string; detail: string; ok: boolean; dryRun: boolean; createdAt: string };

const TARGETS: [string, string][] = [
  ["campaign:active", "Campanhas Ativas"],
  ["adset:active", "Conjuntos Ativos"],
  ["ad:active", "Anúncios Ativos"],
  ["campaign:paused", "Campanhas Pausadas"],
  ["adset:paused", "Conjuntos Pausados"],
  ["ad:paused", "Anúncios Pausados"],
];
const LEVEL_PLURAL: Record<string, string> = { campaign: "Campanhas", adset: "Conjuntos", ad: "Anúncios" };
const ACTIONS: [string, string][] = [
  ["activate", "Ativar"],
  ["pause", "Pausar"],
  ["increase_budget", "Aumentar Orçamento em"],
  ["decrease_budget", "Diminuir Orçamento em"],
  ["set_budget", "Definir Orçamento"],
];
const METRICS: [string, string][] = [
  ["spend", "Gasto"],
  ["cpa", "CPA"],
  ["roi", "ROI"],
  ["roas", "ROAS"],
  ["profit", "Lucro"],
  ["margin", "Margem de Lucro"],
  ["cpc", "CPC"],
  ["budget", "Orçamento"],
  ["cpi", "CPI"],
  ["sales", "Vendas"],
  ["ics", "ICs"],
  ["ctr", "CTR"],
  ["cpm", "CPM"],
  ["clicks", "Cliques"],
  ["pageViews", "Vis. de Pág"],
];
const OPS: [string, string][] = [
  ["gt", "Maior que"],
  ["lt", "Menor que"],
  ["gte", "Maior ou igual a"],
  ["lte", "Menor ou igual a"],
];
const DAYS = [2, 3, 4, 5, 6, 7, 30];
const PERIODS: [string, string][] = [
  ["max", "Máximo"],
  ["today", "Hoje"],
  ["yesterday", "Ontem"],
  ...DAYS.map((d) => [`${d}d_excl`, `Últimos ${d} dias, excluindo hoje`] as [string, string]),
  ...DAYS.map((d) => [`${d}d_incl`, `Últimos ${d} dias, incluindo hoje`] as [string, string]),
];
const FREQS: [number, string][] = [
  [10, "A cada 10 minutos"],
  [15, "A cada 15 minutos"],
  [30, "A cada 30 minutos"],
  [60, "A cada hora"],
  [120, "A cada 2 horas"],
  [180, "A cada 3 horas"],
  [360, "A cada 6 horas"],
  [1440, "Uma vez por dia"],
];
const label = (list: [string | number, string][], key: string | number) => list.find((l) => l[0] === key)?.[1] ?? String(key);

type Form = {
  id?: string;
  name: string;
  productId: string;
  target: string;
  nameFilter: string;
  action: string;
  actionValue: string;
  actionUnit: string;
  maxBudget: string;
  conditionLevel: string;
  conditions: Condition[];
  period: string;
  frequencyMinutes: number;
  windowStart: string;
  windowEnd: string;
  dailyLimit: string;
  dryRun: boolean;
};

const EMPTY: Form = {
  name: "",
  productId: "all",
  target: "campaign:active",
  nameFilter: "",
  action: "pause",
  actionValue: "",
  actionUnit: "percent",
  maxBudget: "",
  conditionLevel: "object",
  conditions: [{ metric: "spend", op: "gte", value: "" }],
  period: "today",
  frequencyMinutes: 15,
  windowStart: "",
  windowEnd: "",
  dailyLimit: "",
  dryRun: false,
};

function toForm(r: Rule, copy = false): Form {
  return {
    id: copy ? undefined : r.id,
    name: copy ? `${r.name} (cópia)` : r.name,
    productId: r.productId ?? "all",
    target: `${r.target}:${r.targetStatus}`,
    nameFilter: r.nameFilter ?? "",
    action: r.action,
    actionValue: r.actionValue?.toString() ?? "",
    actionUnit: r.actionUnit ?? "percent",
    maxBudget: r.maxBudget?.toString() ?? "",
    conditionLevel: r.conditionLevel,
    conditions: r.conditions.map((c) => ({ ...c, value: String(c.value) })),
    period: r.period,
    frequencyMinutes: r.frequencyMinutes,
    windowStart: r.windowStart?.toString() ?? "",
    windowEnd: r.windowEnd?.toString() ?? "",
    dailyLimit: r.dailyLimit?.toString() ?? "",
    dryRun: r.dryRun,
  };
}

function describeAction(r: Rule) {
  const what = LEVEL_PLURAL[r.target];
  if (r.action === "pause") return `Pausar ${what}`;
  if (r.action === "activate") return `Ativar ${what}`;
  if (r.action === "set_budget") return `Definir Orçamento ${what}: R$ ${r.actionValue}`;
  const unit = r.actionUnit === "brl" ? `R$ ${r.actionValue}` : `${r.actionValue}%`;
  return `${r.action === "increase_budget" ? "Aumentar" : "Diminuir"} Orçamento em ${unit}`;
}

function describeConditions(r: Rule) {
  return "Se " + r.conditions.map((c) => `${label(METRICS, c.metric)} ${label(OPS, c.op)} ${c.value}`).join(" e ");
}

function when(iso: string) {
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function RegrasView({ products }: { products: Product[] }) {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [logs, setLogs] = useState<Log[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/rules").then((r) => r.json()).then((d) => setRules(d.rules || []));
    fetch("/api/rules/logs").then((r) => r.json()).then((d) => setLogs(d.logs || []));
  }, []);
  useEffect(load, [load]);

  const send = (url: string, method: string, body?: unknown) =>
    fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }));

  async function save() {
    if (!form) return;
    setError(null);
    const [target, targetStatus] = form.target.split(":");
    const payload = { ...form, target, targetStatus };
    setBusy("save");
    const res = await send(form.id ? `/api/rules/${form.id}` : "/api/rules", form.id ? "PATCH" : "POST", payload);
    setBusy(null);
    if (!res.ok) return setError(res.data.error || "Não consegui salvar a regra");
    setForm(null);
    load();
  }

  async function toggle(r: Rule) {
    setRules((list) => list?.map((x) => (x.id === r.id ? { ...x, enabled: !r.enabled } : x)) ?? null);
    await send(`/api/rules/${r.id}`, "PATCH", { enabled: !r.enabled });
    load();
  }

  async function runNow(r: Rule) {
    const what = r.dryRun ? "simular" : "executar";
    if (!window.confirm(`Confirma que quer ${what} agora a regra "${r.name}"?`)) return;
    setBusy(r.id);
    setNotice(null);
    const res = await send(`/api/rules/${r.id}/run`, "POST");
    setBusy(null);
    setNotice(
      res.ok
        ? `"${r.name}": ${res.data.checked} itens verificados, ${res.data.acted} ${r.dryRun ? "seriam alterados" : "alterados"}${res.data.errors ? `, ${res.data.errors} com erro` : ""}.`
        : res.data.error || "A execução falhou."
    );
    load();
  }

  async function remove(r: Rule) {
    if (!window.confirm(`Quer mesmo deletar a regra "${r.name}"? Essa ação não pode ser desfeita.`)) return;
    await send(`/api/rules/${r.id}`, "DELETE");
    load();
  }

  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const budgetAction = form?.action.includes("budget");
  const productName = (id: string | null) => (id ? products.find((p) => p.id === id)?.name ?? "Produto" : "Todos os produtos");

  return (
    <div>
      <div className="card">
        <div className="panel-head">
          <h2>Regras</h2>
          <button className="btn" onClick={() => { setError(null); setForm(EMPTY); }}>
            Criar regra
          </button>
        </div>
        {notice && <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)" }}>{notice}</div>}
        {!rules ? (
          <div className="empty" style={{ padding: 28 }}>Carregando...</div>
        ) : rules.length === 0 ? (
          <div className="empty" style={{ padding: 28, textAlign: "center" }}>
            Nenhuma regra ainda. Crie a primeira para pausar, ativar ou ajustar orçamento automaticamente.
          </div>
        ) : (
          <div className="tbl-wrap">
            <table className="tbl rules">
              <thead>
                <tr>
                  {["Status", "Nome e Produto", "Aplicada a", "Ação e Condição", "Frequência e Período", "Mais"].map((h) => (
                    <th key={h} className="l" style={{ cursor: "default" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id}>
                    <td className="l">
                      <button
                        className={`switch ${r.enabled ? "on" : ""}`}
                        role="switch"
                        aria-checked={r.enabled}
                        aria-label={`Regra ${r.name} ${r.enabled ? "ligada" : "desligada"}`}
                        onClick={() => toggle(r)}
                      />
                    </td>
                    <td className="cell">
                      {r.name}
                      {r.dryRun && <span className="badge pending" style={{ marginLeft: 8 }}>Só simula</span>}
                      <small>{productName(r.productId)}</small>
                    </td>
                    <td className="cell">
                      {label(TARGETS, `${r.target}:${r.targetStatus}`)}
                      <small>{r.nameFilter ? `Nome contém "${r.nameFilter}"` : "Qualquer nome"}</small>
                    </td>
                    <td className="cell">
                      {describeAction(r)}
                      <small>{describeConditions(r)}</small>
                    </td>
                    <td className="cell">
                      {label(FREQS, r.frequencyMinutes)}
                      <small>
                        Período: {label(PERIODS, r.period)}
                        {r.lastRunAt ? ` · última: ${when(r.lastRunAt)}` : " · ainda não rodou"}
                      </small>
                    </td>
                    <td className="l">
                      <div style={{ display: "flex", gap: 6, justifyContent: "center", flexWrap: "wrap" }}>
                        <button className="btn sm ghost" disabled={busy === r.id} onClick={() => runNow(r)}>
                          {busy === r.id ? "Rodando..." : "Executar agora"}
                        </button>
                        <button className="btn sm ghost" onClick={() => { setError(null); setForm(toForm(r)); }}>Editar</button>
                        <button className="btn sm ghost" onClick={() => { setError(null); setForm(toForm(r, true)); }}>Duplicar</button>
                        <button className="btn sm danger" onClick={() => remove(r)}>Deletar</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="section-title">Histórico de execuções</div>
      <div className="card">
        {logs.length === 0 ? (
          <div className="empty" style={{ padding: 24 }}>Nada executado ainda.</div>
        ) : (
          <div className="tbl-wrap" style={{ maxHeight: 420 }}>
            <table className="tbl rules">
              <thead>
                <tr>
                  {["Quando", "Regra", "Item", "O que aconteceu"].map((h) => (
                    <th key={h} className="l" style={{ cursor: "default" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="l">{when(l.createdAt)}</td>
                    <td className="cell">{l.rule}</td>
                    <td className="cell">{l.entityName}</td>
                    <td className="cell" style={{ color: l.ok ? undefined : "var(--danger)" }}>{l.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {form && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setForm(null)}>
          <div className="modal card" role="dialog" aria-modal="true" aria-label="Regra">
            <div className="modal-head">
              <div>
                <h2>{form.id ? "Editar regra" : "Criar regra personalizada"}</h2>
                <p>Atualize campanhas, conjuntos ou anúncios por meio de regras automatizadas.</p>
              </div>
              <button className="btn sm ghost" aria-label="Fechar" onClick={() => setForm(null)}>✕</button>
            </div>
            <div className="modal-body scrollbar">
              <div className="field">
                <label htmlFor="r-name">Nome da regra</label>
                <input id="r-name" placeholder="Nome da regra" value={form.name} onChange={(e) => set({ name: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="r-product">Produto</label>
                <select id="r-product" value={form.productId} onChange={(e) => set({ productId: e.target.value })}>
                  <option value="all">Qualquer</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="r-target">Aplicar regra a</label>
                <select id="r-target" value={form.target} onChange={(e) => set({ target: e.target.value })}>
                  {TARGETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="r-filter">Filtrar por nome</label>
                <input id="r-filter" placeholder="Qualquer (ou um trecho do nome, ex: PETRO)" value={form.nameFilter} onChange={(e) => set({ nameFilter: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="r-action">Ação</label>
                <select id="r-action" value={form.action} onChange={(e) => set({ action: e.target.value, dailyLimit: e.target.value.endsWith("crease_budget") && !form.dailyLimit ? "1" : form.dailyLimit })}>
                  {ACTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              {budgetAction && (
                <div className="row2">
                  <div className="field">
                    <label htmlFor="r-value">{form.action === "set_budget" ? "Orçamento diário (R$)" : "Valor"}</label>
                    <input id="r-value" type="number" min="0" step="0.01" value={form.actionValue} onChange={(e) => set({ actionValue: e.target.value })} />
                  </div>
                  {form.action !== "set_budget" ? (
                    <div className="field">
                      <label htmlFor="r-unit">Em</label>
                      <select id="r-unit" value={form.actionUnit} onChange={(e) => set({ actionUnit: e.target.value })}>
                        <option value="percent">Porcentagem (%)</option>
                        <option value="brl">Reais (R$)</option>
                      </select>
                    </div>
                  ) : <div />}
                  <div className="field">
                    <label htmlFor="r-max">Teto de orçamento (R$, opcional)</label>
                    <input id="r-max" type="number" min="0" step="0.01" value={form.maxBudget} onChange={(e) => set({ maxBudget: e.target.value })} />
                  </div>
                </div>
              )}
              <div className="field">
                <label htmlFor="r-level">Nível das Condições</label>
                <select id="r-level" value={form.conditionLevel} onChange={(e) => set({ conditionLevel: e.target.value })}>
                  <option value="object">Nível do Objeto (campanha/conjunto/anúncio)</option>
                  <option value="dashboard">Nível do Dashboard</option>
                </select>
              </div>
              <div className="field">
                <label>Condições (todas precisam valer)</label>
                {form.conditions.map((c, i) => (
                  <div className="cond" key={i}>
                    <select aria-label="Métrica" value={c.metric} onChange={(e) => set({ conditions: form.conditions.map((x, j) => (j === i ? { ...x, metric: e.target.value } : x)) })}>
                      {METRICS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                    <select aria-label="Comparação" value={c.op} onChange={(e) => set({ conditions: form.conditions.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)) })}>
                      {OPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                    <input aria-label="Valor" type="number" step="0.01" placeholder="valor" value={c.value} onChange={(e) => set({ conditions: form.conditions.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
                    <button className="btn sm ghost" aria-label="Remover condição" onClick={() => set({ conditions: form.conditions.filter((_, j) => j !== i) })}>✕</button>
                  </div>
                ))}
                <button className="btn sm ghost" onClick={() => set({ conditions: [...form.conditions, { metric: "sales", op: "lte", value: "0" }] })}>
                  + condição
                </button>
              </div>
              <div className="row2">
                <div className="field">
                  <label htmlFor="r-period">Período de Cálculo</label>
                  <select id="r-period" value={form.period} onChange={(e) => set({ period: e.target.value })}>
                    {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="r-freq">Frequência</label>
                  <select id="r-freq" value={form.frequencyMinutes} onChange={(e) => set({ frequencyMinutes: Number(e.target.value) })}>
                    {FREQS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </div>
              </div>
              <div className="row2">
                <div className="field">
                  <label htmlFor="r-ws">Intervalo de Execução: das (hora)</label>
                  <input id="r-ws" type="number" min="0" max="23" placeholder="Qualquer" value={form.windowStart} onChange={(e) => set({ windowStart: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="r-we">até (hora)</label>
                  <input id="r-we" type="number" min="0" max="23" placeholder="Qualquer" value={form.windowEnd} onChange={(e) => set({ windowEnd: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="r-limit">Limite de Execuções Diária (por item)</label>
                  <select id="r-limit" value={form.dailyLimit} onChange={(e) => set({ dailyLimit: e.target.value })}>
                    <option value="">Sem Limite</option>
                    {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              </div>
              <label className="check">
                <input type="checkbox" checked={form.dryRun} onChange={(e) => set({ dryRun: e.target.checked })} />
                Só simular: registra no histórico o que faria, sem mexer na Meta
              </label>
              {error && <div style={{ color: "var(--danger)" }}>{error}</div>}
            </div>
            <div className="modal-foot">
              <button className="btn ghost" onClick={() => setForm(null)}>Cancelar</button>
              <button className="btn" onClick={save} disabled={busy === "save"}>{busy === "save" ? "Salvando..." : "Salvar"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
