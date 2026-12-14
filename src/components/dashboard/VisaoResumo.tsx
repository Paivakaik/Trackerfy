"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { brl, num, pct, ago } from "@/lib/format";
import VisaoTabelas, { type OfertaRow, type ContaRow } from "./VisaoTabelas";

type Metrics = {
  spend: number;
  gross: number;
  gatewayFees: number;
  tax: number;
  profit: number;
  roi: number | null;
  sales: number;
  cpa: number | null;
  ticket: number | null;
  margin: number | null;
};
type Resumo = {
  ofertas: OfertaRow[];
  contas: ContaRow[];
  total: Metrics;
  lastSync: string | null;
  syncErrors: string[];
  inactiveAccounts: { id: string; name: string; status: string }[];
  warnings: string[];
  setup: string[];
  rates: { currency: string; rate: number; date: string }[];
};
type Opt = { id: string; name: string };

const PERIODS: [string, string, number][] = [
  ["today", "Hoje", 1],
  ["yesterday", "Ontem", 2],
  ["7d", "7 dias", 7],
  ["30d", "30 dias", 30],
  ["custom", "Personalizado", 30],
];
const AUTO_MS = 10 * 60 * 1000;

function todayISO() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

function Multi({ label, options, value, onChange }: { label: string; options: Opt[]; value: string[]; onChange: (v: string[]) => void }) {
  const text = value.length === 0 ? "Todas" : value.length === 1 ? options.find((o) => o.id === value[0])?.name || "1 selecionada" : `${value.length} selecionadas`;
  return (
    <div className="field">
      <label>{label}</label>
      <details className="vg-multi">
        <summary>{text}</summary>
        <div className="vg-multi-list">
          {options.length === 0 && <small>Nada cadastrado.</small>}
          {options.map((o) => (
            <label key={o.id} className="vg-check">
              <input
                type="checkbox"
                checked={value.includes(o.id)}
                onChange={() => onChange(value.includes(o.id) ? value.filter((x) => x !== o.id) : [...value, o.id])}
              />
              {o.name}
            </label>
          ))}
          {value.length > 0 && (
            <button type="button" className="btn sm ghost" onClick={() => onChange([])}>
              Limpar (todas)
            </button>
          )}
        </div>
      </details>
    </div>
  );
}

function Stat({ label, value, tone, hint }: { label: string; value: string; tone?: "good" | "bad"; hint?: string }) {
  return (
    <div className={`card stat c3 ${tone ?? ""}`} title={hint}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}

export default function VisaoResumo({ ofertas, contas, version }: { ofertas: Opt[]; contas: Opt[]; version: number }) {
  const [period, setPeriod] = useState("today");
  const [from, setFrom] = useState(todayISO());
  const [to, setTo] = useState(todayISO());
  const [ofertaIds, setOfertaIds] = useState<string[]>([]);
  const [contaIds, setContaIds] = useState<string[]>([]);
  const [data, setData] = useState<Resumo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const [quick, setQuick] = useState<{ y: Metrics; t: Metrics } | null>(null);
  const seq = useRef(0);

  const days = useCallback(() => {
    if (period === "custom") {
      const ms = new Date(todayISO()).getTime() - new Date(from).getTime();
      return Math.min(Math.max(Math.ceil(ms / 86400000) + 1, 1), 90);
    }
    return PERIODS.find((p) => p[0] === period)?.[2] ?? 1;
  }, [period, from]);

  const run = useCallback(
    async (force: boolean) => {
      const id = ++seq.current;
      setBusy(true);
      setError(null);
      try {
        await fetch("/api/visao/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ days: Math.max(days(), 2), force }),
        }).catch(() => null);
        const qs = new URLSearchParams({ period });
        if (period === "custom") {
          qs.set("from", from);
          qs.set("to", to);
        }
        if (ofertaIds.length) qs.set("ofertaIds", ofertaIds.join(","));
        if (contaIds.length) qs.set("contaIds", contaIds.join(","));
        const res = await fetch(`/api/visao/resumo?${qs}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Erro ao carregar");
        if (id === seq.current) setData(json);
        // Faixa fixa: lucro de ontem e de hoje, sem depender dos filtros.
        const [y, t] = await Promise.all(
          ["yesterday", "today"].map((p) => fetch(`/api/visao/resumo?period=${p}`).then((r) => r.json()))
        );
        if (id === seq.current && y.total && t.total) setQuick({ y: y.total, t: t.total });
      } catch (e: any) {
        if (id === seq.current) setError(e.message);
      } finally {
        if (id === seq.current) setBusy(false);
      }
    },
    [period, from, to, ofertaIds, contaIds, days]
  );

  // Recarrega ao mudar filtro ou quando o cadastro mudou (version).
  useEffect(() => {
    run(false);
  }, [run, version]);

  // Atualização automática a cada 10 min enquanto a aba está aberta, e o
  // relógio do "atualizado há" a cada 30 s.
  useEffect(() => {
    const a = setInterval(() => run(true), AUTO_MS);
    const t = setInterval(() => setTick((x) => x + 1), 30000);
    return () => {
      clearInterval(a);
      clearInterval(t);
    };
  }, [run]);

  const qsNow = (() => {
    const q = new URLSearchParams({ period });
    if (period === "custom") {
      q.set("from", from);
      q.set("to", to);
    }
    if (ofertaIds.length) q.set("ofertaIds", ofertaIds.join(","));
    if (contaIds.length) q.set("contaIds", contaIds.join(","));
    return q.toString();
  })();
  const t = data?.total;
  const money = (v: number | undefined | null) => (v == null ? "—" : brl(v));

  return (
    <div className="card">
      <div className="panel-head">
        <h2>Painel consolidado</h2>
        <div className="updated">
          <span>{busy ? "Atualizando..." : data?.lastSync ? ago(data.lastSync) : "ainda não atualizado"}</span>
          <button className="btn" onClick={() => run(true)} disabled={busy}>
            {busy ? "Atualizando..." : "Atualizar"}
          </button>
        </div>
      </div>
      {quick && (
        <div className="vg-quick">
          {(
            [
              ["Lucro de ontem", quick.y],
              ["Lucro de hoje", quick.t],
            ] as [string, Metrics][]
          ).map(([label, m]) => (
            <div key={label} className={`vg-quick-box ${m.profit < 0 ? "bad" : "good"}`}>
              <small>{label}</small>
              <b>{brl(m.profit)}</b>
              <span>
                Faturou {brl(m.gross)} · Gastou {brl(m.spend)} · {m.sales} {m.sales === 1 ? "venda" : "vendas"}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="filters">
        <div className="field">
          <label htmlFor="vg-period">Período</label>
          <select id="vg-period" value={period} onChange={(e) => setPeriod(e.target.value)}>
            {PERIODS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
          {period === "custom" && (
            <div className="dates">
              <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
              <input type="date" value={to} min={from} max={todayISO()} onChange={(e) => setTo(e.target.value)} />
            </div>
          )}
        </div>
        <Multi label="Oferta" options={ofertas} value={ofertaIds} onChange={setOfertaIds} />
        <Multi label="Conta de anúncios" options={contas} value={contaIds} onChange={setContaIds} />
      </div>
      {error && <div className="vg-error">{error}</div>}
      {data?.syncErrors.map((m) => (
        <div className="vg-error" key={m}>
          Não consegui ler o gasto: {m}
        </div>
      ))}
      {data && data.inactiveAccounts.length > 0 && (
        <div className="vg-error">
          Conta com problema: {data.inactiveAccounts.map((a) => `${a.name} (${a.status === "DISABLED" ? "bloqueada" : a.status})`).join(", ")}
        </div>
      )}
      {data?.setup.map((m) => (
        <div className="vg-error" key={m}>
          {m}
        </div>
      ))}
      {data?.warnings.map((m) => (
        <div className="vg-note" key={m}>
          {m}
        </div>
      ))}
      {data?.rates.length ? (
        <div className="vg-note">Cotação usada: {data.rates.map((r) => `${r.currency} = ${num(r.rate, 4)} BRL (${r.date})`).join(" · ")}</div>
      ) : null}

      {data && data.ofertas.length === 0 && (
        <div className="vg-error">Nenhuma oferta ativa cadastrada. Use &quot;Nova oferta&quot; em Cadastro, mais abaixo.</div>
      )}
      {!data ? (
        <div className="empty">Carregando...</div>
      ) : (
        <div className="resumo vg-cards">
          <Stat label="Gasto em anúncios" value={money(t?.spend)} />
          <Stat label="Faturamento" value={money(t?.gross)} hint="Vendas aprovadas, valor cheio" />
          <Stat label="Lucro líquido" value={money(t?.profit)} tone={t && t.profit < 0 ? "bad" : "good"} hint="Faturamento − gasto − taxas Wiapy − imposto" />
          <Stat label="ROI (retorno por R$ 1)" value={t?.roi == null ? "—" : num(t.roi, 2)} hint="Faturamento líquido ÷ (gasto + imposto)" />
          <Stat label="Vendas" value={String(t?.sales ?? 0)} />
          <Stat label="CPA médio" value={money(t?.cpa)} />
          <Stat label="Ticket médio" value={money(t?.ticket)} />
          <Stat label="Margem" value={pct(t?.margin ?? null, 1)} tone={t?.margin != null && t.margin < 0 ? "bad" : undefined} />
          <Stat label="Taxas Wiapy" value={money(t?.gatewayFees)} />
          <Stat label="Imposto" value={money(t?.tax)} />
        </div>
      )}
      {data && data.ofertas.length > 0 && <VisaoTabelas ofertas={data.ofertas} contas={data.contas} qs={qsNow} />}
    </div>
  );
}
