"use client";

import type { FunnelResponse, SummaryResponse, PaymentMethod, NamedCount } from "@/lib/types";
import { brl, num } from "@/lib/format";
import FunnelChart from "./FunnelChart";
import TrackerIA from "./TrackerIA";
import Icon from "./Icons";

const METHOD_LABEL: Record<PaymentMethod, string> = { pix: "Pix", card: "Cartão", boleto: "Boleto", other: "Outros" };
const METHOD_COLOR: Record<PaymentMethod, string> = {
  pix: "#0d5ef5",
  card: "#00cfe8",
  boleto: "#ff9f43",
  other: "#ea5455",
};

function Stat({
  label,
  value,
  hint,
  tone,
  span = "c3",
  big,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "good" | "bad";
  span?: string;
  big?: boolean;
}) {
  return (
    <div className={`card stat ${span} ${tone ?? ""} ${big ? "big" : ""}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && (
        <span className="info" title={hint}>
          <Icon name="info" size={16} />
        </span>
      )}
    </div>
  );
}

function CountList({ rows, empty }: { rows: NamedCount[]; empty: string }) {
  if (rows.length === 0) return <div className="empty">{empty}</div>;
  return (
    <div>
      {rows.map((r) => (
        <div className="list-row" key={r.name}>
          <span className="grow">{r.name}</span>
          <b>{r.count}</b>
          <span
            className="ring"
            style={{ background: `conic-gradient(var(--accent) ${r.pct}%, #1a2136 ${r.pct}% 100%)` }}
          />
          <b style={{ minWidth: 52, textAlign: "right" }}>{num(r.pct, 1)}%</b>
        </div>
      ))}
    </div>
  );
}

function Donut({ summary }: { summary: SummaryResponse }) {
  let acc = 0;
  const stops = summary.paymentBreakdown
    .filter((b) => b.count > 0)
    .map((b) => {
      const from = acc;
      acc += b.pct;
      return `${METHOD_COLOR[b.method]} ${from}% ${acc}%`;
    });
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 24, flexWrap: "wrap" }}>
      <div
        style={{
          width: 140,
          height: 140,
          borderRadius: "50%",
          position: "relative",
          flexShrink: 0,
          background: stops.length ? `conic-gradient(${stops.join(", ")})` : "#1a2136",
        }}
      >
        <div
          style={{
            position: "absolute",
            inset: 22,
            borderRadius: "50%",
            background: "var(--bg-card)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Total</span>
          <span style={{ fontSize: 24, fontWeight: 600, color: "var(--text-strong)" }}>{summary.paidCount}</span>
        </div>
      </div>
      <div style={{ flex: 1, minWidth: 120 }}>
        {summary.paymentBreakdown.map((b) => (
          <div className="list-row" key={b.method}>
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: METHOD_COLOR[b.method] }} />
            <span className="grow">{METHOD_LABEL[b.method]}</span>
            <b>{num(b.pct, 0)}%</b>
          </div>
        ))}
      </div>
    </div>
  );
}

function Hours({ summary }: { summary: SummaryResponse }) {
  const max = Math.max(1, ...summary.byHour.map((h) => h.count));
  return (
    <div className="hours" role="img" aria-label="Vendas pagas por hora do dia">
      {summary.byHour.map((h) => (
        <div className="col" key={h.hour} title={`${String(h.hour).padStart(2, "0")}:00 · ${h.count} vendas`}>
          {h.count > 0 && <span style={{ color: "var(--text)" }}>{num(h.pct, 0)}%</span>}
          <div className={`bar ${h.count === 0 ? "zero" : ""}`} style={{ height: `${(h.count / max) * 80}%` }} />
          <span>{h.hour % 3 === 0 ? String(h.hour).padStart(2, "0") : ""}</span>
        </div>
      ))}
    </div>
  );
}

const ratio = (v: number | null) => (v === null ? "N/A" : num(v, 2));

export default function ResumoView({
  summary,
  funnel,
}: {
  summary: SummaryResponse | null;
  funnel: FunnelResponse | null;
}) {
  if (!summary) return <div className="empty" style={{ marginTop: 24 }}>Carregando resumo...</div>;
  const s = summary;
  const tone = (v: number | null, base: number) => (v === null ? undefined : v >= base ? "good" : "bad");

  return (
    <div className="resumo">
      <Stat
        span="c4"
        big
        label="Faturamento Líquido"
        value={brl(s.netRevenue)}
        hint={`O que cai pra você, já sem a taxa do checkout. Bruto: ${brl(s.grossRevenue)}.`}
      />
      <Stat span="c3 m12" label="Gastos com anúncios" value={brl(s.spend)} big />
      <Stat span="c2" label="ROAS" value={ratio(s.roas)} tone={tone(s.roas, 1)} hint="Faturamento líquido ÷ gastos com anúncios." big />
      <Stat label="Lucro" value={brl(s.profit)} tone={s.profit >= 0 ? "good" : "bad"} hint="Faturamento líquido − gastos com anúncios." big />

      <div className="card block c4 r3">
        <h3>Vendas por Produto</h3>
        <CountList rows={s.byProduct} empty="Nenhuma venda paga nesse período." />
      </div>
      <Stat span="c3 m12" label="Vendas Pendentes" value={brl(s.pendingRevenue)} />
      <Stat span="c2" label="ROI" value={ratio(s.roi)} tone={tone(s.roi, 1)} hint="Retorno sobre o investimento em anúncios." />
      <Stat label="Custos de Produto" value={brl(0)} hint="Sem custo de produto cadastrado." />

      <Stat label="Vendas Reembolsadas" value={brl(s.refundedRevenue)} />
      <Stat
        span="c2"
        label="Margem"
        value={s.profitMargin === null ? "N/A" : `${num(s.profitMargin, 1)}%`}
        tone={tone(s.profitMargin, 0)}
        hint="Lucro ÷ faturamento líquido."
      />
      <Stat label="Taxas" value={brl(s.fees)} hint="Taxa do checkout nas vendas pagas (já descontada do faturamento líquido)." />

      <Stat label="Imposto total" value={brl(s.tax)} />
      <Stat span="c2" label="Chargeback" value={`${num(s.chargebackRate, 1)}%`} />
      <Stat label="Reembolso" value={`${num(s.refundRate, 1)}%`} />

      <div className="card block c5">
        <h3>Vendas por Fonte</h3>
        <CountList rows={s.bySource} empty="Nenhuma venda paga nesse período." />
      </div>
      <div className="card block c4">
        <h3>Taxa de Aprovação</h3>
        {s.approval.map((a) => (
          <div className="list-row" key={a.method}>
            <span className="grow">{METHOD_LABEL[a.method]}</span>
            <b>{a.rate === null ? "N/A" : `${num(a.rate, 1)}%`}</b>
          </div>
        ))}
      </div>
      <Stat label="ARPU" value={brl(s.arpu)} hint="Faturamento líquido médio por venda paga." />

      <div className="card block c12">
        <h3>Funil de Conversão{funnel?.source === "meta" ? " (Meta Ads)" : ""}</h3>
        {funnel ? <FunnelChart stages={funnel.stages} /> : <div className="empty">Carregando funil...</div>}
      </div>

      <div className="card block c5">
        <h3>Vendas por Pagamento</h3>
        <Donut summary={s} />
      </div>
      <div className="card block c7">
        <h3>Vendas por Horário</h3>
        <Hours summary={s} />
      </div>

      <div className="c12">
        <TrackerIA funnel={funnel} summary={summary} />
      </div>
    </div>
  );
}
