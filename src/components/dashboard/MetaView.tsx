"use client";

import { useMemo, useState } from "react";
import type { CampaignLevel, CampaignRow, CampaignsResponse } from "@/lib/types";
import { brl, num, pct, money } from "@/lib/format";
import Icon from "./Icons";

const LEVELS: { key: CampaignLevel; label: string; icon: string; col: string; total: string; filter: string }[] = [
  { key: "account", label: "Contas", icon: "contas", col: "Conta", total: "CONTAS", filter: "Nome da Conta" },
  { key: "campaign", label: "Campanhas", icon: "campanhas", col: "Campanha", total: "CAMPANHAS", filter: "Nome da Campanha" },
  { key: "adset", label: "Conjuntos", icon: "conjuntos", col: "Conjunto", total: "CONJUNTOS", filter: "Nome do Conjunto" },
  { key: "ad", label: "Anúncios", icon: "anuncios", col: "Anúncio", total: "ANÚNCIOS", filter: "Nome do Anúncio" },
];

type Col = {
  key: string;
  label: string;
  hint?: string;
  value: (r: CampaignRow) => number | null;
  show: (r: CampaignRow) => string;
  tone?: boolean;
};

const ratio = (v: number | null) => (v === null ? "N/A" : num(v, 2));

const COLS: Col[] = [
  { key: "sales", label: "Vendas", value: (r) => r.salesApproved, show: (r) => num(r.salesApproved) },
  { key: "cpa", label: "CPA", hint: "Gasto ÷ vendas aprovadas", value: (r) => r.cpa, show: (r) => money(r.cpa) },
  { key: "spend", label: "Gastos", value: (r) => r.spend, show: (r) => brl(r.spend) },
  { key: "revenue", label: "Faturamento", hint: "Líquido, já sem a taxa do checkout", value: (r) => r.revenue, show: (r) => brl(r.revenue) },
  { key: "profit", label: "Lucro", value: (r) => r.profit, show: (r) => brl(r.profit), tone: true },
  { key: "roas", label: "ROAS", value: (r) => r.roas, show: (r) => ratio(r.roas) },
  { key: "margin", label: "Margem", value: (r) => r.margin, show: (r) => pct(r.margin) },
  { key: "roi", label: "ROI", value: (r) => r.roi, show: (r) => ratio(r.roi) },
  { key: "ics", label: "IC", hint: "Inícios de checkout", value: (r) => r.ics, show: (r) => num(r.ics) },
  { key: "cpi", label: "CPI", hint: "Gasto ÷ inícios de checkout", value: (r) => r.cpi, show: (r) => money(r.cpi) },
  { key: "cpc", label: "CPC", value: (r) => r.cpc, show: (r) => money(r.cpc) },
  { key: "ctr", label: "CTR", value: (r) => r.ctr, show: (r) => pct(r.ctr) },
  { key: "cpm", label: "CPM", value: (r) => r.cpm, show: (r) => money(r.cpm) },
  { key: "impressions", label: "Impressões", value: (r) => r.impressions, show: (r) => num(r.impressions) },
  { key: "clicks", label: "Cliques", value: (r) => r.clicks, show: (r) => num(r.clicks) },
  { key: "hook", label: "Hook", hint: "Quem passou do começo do vídeo ÷ impressões", value: (r) => r.hookRate, show: (r) => pct(r.hookRate) },
  { key: "hold", label: "Retenção", hint: "Quem viu até o fim ÷ quem passou do começo", value: (r) => r.holdRate, show: (r) => pct(r.holdRate) },
];

// Linha de totais: soma o que é volume e recalcula as taxas em cima da soma.
function totalsRow(rows: CampaignRow[]): CampaignRow {
  const sum = (f: (r: CampaignRow) => number) => rows.reduce((a, r) => a + f(r), 0);
  const spend = sum((r) => r.spend);
  const revenue = sum((r) => r.revenue);
  const impressions = sum((r) => r.impressions);
  const clicks = sum((r) => r.clicks);
  const ics = sum((r) => r.ics);
  const approved = sum((r) => r.salesApproved);
  const weighted = (f: (r: CampaignRow) => number | null) =>
    impressions > 0 ? sum((r) => ((f(r) ?? 0) * r.impressions)) / impressions : null;
  const budgets = rows.filter((r) => r.budget !== null);
  return {
    key: "__total__",
    name: "",
    status: null,
    budget: budgets.length ? budgets.reduce((a, r) => a + (r.budget ?? 0), 0) : null,
    budgetType: null,
    spend,
    impressions,
    clicks,
    pageViews: sum((r) => r.pageViews),
    ics,
    salesInit: sum((r) => r.salesInit),
    salesApproved: approved,
    revenue,
    profit: revenue - spend,
    roas: spend > 0 ? revenue / spend : null,
    roi: spend > 0 ? revenue / spend : null,
    margin: revenue > 0 ? ((revenue - spend) / revenue) * 100 : null,
    cpa: approved > 0 ? spend / approved : null,
    cpi: ics > 0 ? spend / ics : null,
    convRate: clicks > 0 ? (approved / clicks) * 100 : 0,
    cpc: clicks > 0 ? spend / clicks : null,
    cpm: impressions > 0 ? (spend / impressions) * 1000 : null,
    ctr: impressions > 0 ? (clicks / impressions) * 100 : null,
    hookRate: weighted((r) => r.hookRate),
    holdRate: weighted((r) => r.holdRate),
  };
}

const isActive = (status: string | null) => status === "ACTIVE";

export default function MetaView({
  data,
  level,
  onLevelChange,
  filters,
  updatedLabel,
  refreshing,
  onRefresh,
  productId,
  onChanged,
}: {
  data: CampaignsResponse | null;
  level: CampaignLevel;
  onLevelChange: (l: CampaignLevel) => void;
  filters: React.ReactNode;
  updatedLabel: string;
  refreshing: boolean;
  onRefresh: () => void;
  productId: string;
  onChanged: () => void;
}) {
  const info = LEVELS.find((l) => l.key === level)!;
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const hasStatus = true;
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [toggleError, setToggleError] = useState<string | null>(null);

  // Liga/pausa na Meta pelo interruptor. Mostra o novo estado na hora e
  // desfaz se a Meta recusar.
  async function toggleStatus(r: CampaignRow) {
    const next = !isActive(pending[r.key] !== undefined ? (pending[r.key] ? "ACTIVE" : "PAUSED") : r.status);
    if (!window.confirm(`${next ? "Ativar" : "Pausar"} "${r.name}" na Meta?`)) return;
    setToggleError(null);
    setPending((p) => ({ ...p, [r.key]: next }));
    const res = await fetch("/api/meta/entity-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level, key: r.key, active: next, productId }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setToggleError(data.error || "Não consegui alterar o status.");
      setPending((p) => {
        const { [r.key]: _drop, ...rest } = p;
        return rest;
      });
      return;
    }
    onChanged();
  }
  const shownActive = (r: CampaignRow) => (pending[r.key] !== undefined ? pending[r.key] : isActive(r.status));
  const hasBudget = level === "campaign";

  const rows = useMemo(() => {
    if (!data || data.level !== level) return null;
    let list = data.campaigns.filter((c) => {
      if (search && !c.name.toLowerCase().includes(search.toLowerCase())) return false;
      if (hasStatus && status === "active" && !isActive(c.status)) return false;
      if (hasStatus && status === "paused" && (isActive(c.status) || !c.status)) return false;
      return true;
    });
    if (sort) {
      const col = COLS.find((c) => c.key === sort.key);
      const val = (r: CampaignRow) =>
        sort.key === "name" ? null : sort.key === "budget" ? r.budget : col ? col.value(r) : null;
      list = [...list].sort((a, b) =>
        sort.key === "name"
          ? a.name.localeCompare(b.name) * sort.dir
          : ((val(a) ?? -Infinity) - (val(b) ?? -Infinity)) * sort.dir
      );
    }
    return list;
  }, [data, level, search, status, sort, hasStatus]);

  const total = useMemo(() => (rows ? totalsRow(rows) : null), [rows]);
  const sortBy = (key: string) =>
    setSort((s) => (s?.key === key ? (s.dir === -1 ? { key, dir: 1 } : null) : { key, dir: -1 }));
  const arrow = (key: string) => (sort?.key === key ? (sort.dir === -1 ? " ↓" : " ↑") : "");
  const tracking = data?.tracking;

  return (
    <div>
      <div className="tabs" role="tablist" aria-label="Nível">
        {LEVELS.map((l) => (
          <button
            key={l.key}
            role="tab"
            aria-selected={l.key === level}
            className={`tab ${l.key === level ? "on" : ""}`}
            onClick={() => onLevelChange(l.key)}
          >
            <Icon name={l.icon} size={22} />
            {l.label}
          </button>
        ))}
      </div>

      <div className="card" style={{ borderTopLeftRadius: 0, borderTopRightRadius: 0 }}>
        <div className="toolbar">
          <div>
            {tracking && tracking.paid > 0 ? (
              tracking.untracked === 0 ? (
                <span className="pill">
                  <Icon name="check" size={14} /> Todas as vendas trackeadas
                </span>
              ) : (
                <span className="pill warn" title="Vendas pagas que chegaram sem utm_campaign">
                  <Icon name="alert" size={14} /> {tracking.untracked} de {tracking.paid} vendas sem campanha
                </span>
              )
            ) : null}
          </div>
          <div className="updated">
            <span>{updatedLabel}</span>
            <button className="btn" onClick={onRefresh} disabled={refreshing}>
              {refreshing ? "Atualizando..." : "Atualizar"}
            </button>
          </div>
        </div>

        {toggleError && (
          <div role="alert" style={{ padding: "10px 16px", color: "var(--danger)", borderBottom: "1px solid var(--border)" }}>
            {toggleError}
          </div>
        )}

        <div className="filters">
          <div className="field">
            <label htmlFor="f-name">{info.filter}</label>
            <input
              id="f-name"
              type="text"
              placeholder="Filtrar por nome"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {hasStatus && (
            <div className="field">
              <label htmlFor="f-status">Status</label>
              <select id="f-status" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">Qualquer</option>
                <option value="active">Ativo</option>
                <option value="paused">Pausado</option>
              </select>
            </div>
          )}
          {filters}
        </div>

        {!rows ? (
          <div className="empty" style={{ padding: 28 }}>Carregando...</div>
        ) : rows.length === 0 ? (
          <div className="empty" style={{ padding: 28, textAlign: "center" }}>
            {data!.campaigns.length === 0
              ? level === "account"
                ? "Nenhuma conta de anúncios conectada. Conecte em Integrações."
                : "Nada com gasto ou venda nesse período."
              : "Nada bate com esse filtro."}
          </div>
        ) : (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  {hasStatus && <th className="l" style={{ cursor: "default" }}>Status</th>}
                  <th className="l" onClick={() => sortBy("name")}>
                    {info.col}
                    {arrow("name")}
                  </th>
                  {hasBudget && (
                    <th onClick={() => sortBy("budget")}>
                      Orçamento{arrow("budget")}
                    </th>
                  )}
                  {COLS.map((c) => (
                    <th key={c.key} title={c.hint} onClick={() => sortBy(c.key)}>
                      {c.label}
                      {arrow(c.key)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    {hasStatus && (
                      <td className="l">
                        {r.status ? (
                          level === "account" ? (
                            <span className={`switch ${isActive(r.status) ? "on" : ""}`} role="img" aria-label="Conta conectada" />
                          ) : (
                            <button
                              className={`switch ${shownActive(r) ? "on" : ""}`}
                              role="switch"
                              aria-checked={shownActive(r)}
                              aria-label={`${r.name}: ${shownActive(r) ? "ativo" : "pausado"}`}
                              onClick={() => toggleStatus(r)}
                            />
                          )
                        ) : (
                          "N/A"
                        )}
                      </td>
                    )}
                    <td className="name" title={r.parent ? `${r.parent} › ${r.name}` : r.name}>
                      {r.name}
                      {r.parent && <small>{r.parent}</small>}
                    </td>
                    {hasBudget && (
                      <td>
                        {r.budget !== null ? (
                          <>
                            {brl(r.budget)}
                            <small className="sub">{r.budgetType === "daily" ? "Diário" : "Total"}</small>
                          </>
                        ) : (
                          "N/A"
                        )}
                      </td>
                    )}
                    {COLS.map((c) => {
                      const v = c.value(r);
                      return (
                        <td key={c.key} className={c.tone && v !== null && v !== 0 ? (v > 0 ? "pos" : "neg") : ""}>
                          {c.show(r)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              {total && (
                <tfoot>
                  <tr>
                    {hasStatus && <td className="l">N/A</td>}
                    <td className="l">
                      {rows.length} {info.total}
                    </td>
                    {hasBudget && <td>{money(total.budget)}</td>}
                    {COLS.map((c) => (
                      <td key={c.key}>{c.show(total)}</td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
