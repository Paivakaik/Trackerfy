"use client";

import { useState } from "react";
import { brl, num, pct } from "@/lib/format";

export type Metrics = {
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
export type OfertaRow = {
  id: string;
  name: string;
  keyword: string;
  activeCampaigns: number;
  products: { name: string; spend: number; sales: number; net: number }[];
} & Metrics;
export type ContaRow = { id: string; name: string; status: string; currency: string } & Metrics;
type CampRow = { name: string; oldName: boolean } & Metrics;

type Col = { key: string; label: string; get: (r: any) => number | string | null; fmt: (r: any) => string; tone?: boolean };

const metricCols: Col[] = [
  { key: "spend", label: "Gasto", get: (r) => r.spend, fmt: (r) => brl(r.spend) },
  { key: "sales", label: "Vendas", get: (r) => r.sales, fmt: (r) => String(r.sales) },
  { key: "gross", label: "Faturamento", get: (r) => r.gross, fmt: (r) => brl(r.gross) },
  { key: "profit", label: "Lucro", get: (r) => r.profit, fmt: (r) => brl(r.profit), tone: true },
  { key: "roi", label: "ROI", get: (r) => r.roi, fmt: (r) => (r.roi == null ? "—" : num(r.roi, 2)) },
  { key: "cpa", label: "CPA", get: (r) => r.cpa, fmt: (r) => (r.cpa == null ? "—" : brl(r.cpa)) },
  { key: "margin", label: "Margem", get: (r) => r.margin, fmt: (r) => pct(r.margin, 1) },
];

function sumRows(rows: Metrics[]): Metrics {
  const spend = rows.reduce((a, r) => a + r.spend, 0);
  const gross = rows.reduce((a, r) => a + r.gross, 0);
  const fees = rows.reduce((a, r) => a + r.gatewayFees, 0);
  const tax = rows.reduce((a, r) => a + r.tax, 0);
  const profit = rows.reduce((a, r) => a + r.profit, 0);
  const sales = rows.reduce((a, r) => a + r.sales, 0);
  const net = gross - fees;
  return {
    spend,
    gross,
    gatewayFees: fees,
    tax,
    profit,
    sales,
    roi: spend + tax > 0 ? net / (spend + tax) : null,
    cpa: sales > 0 ? spend / sales : null,
    ticket: sales > 0 ? gross / sales : null,
    margin: gross > 0 ? (profit / gross) * 100 : null,
  };
}

function Table({
  first,
  rows,
  extra,
  onPick,
  picked,
}: {
  first: string;
  rows: any[];
  extra?: Col[];
  onPick?: (r: any) => void;
  picked?: string | null;
}) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: "profit", dir: -1 });
  const cols = [...(extra || []), ...metricCols];
  const col = cols.find((c) => c.key === sort.key) || metricCols[3];
  const sorted = [...rows].sort((a, b) => {
    const x = col.get(a);
    const y = col.get(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (x > y ? 1 : x < y ? -1 : 0) * sort.dir;
  });
  const total = sumRows(rows);
  return (
    <div className="tbl-wrap">
      <table className="tbl">
        <thead>
          <tr>
            <th>{first}</th>
            {cols.map((c) => (
              <th key={c.key} style={{ cursor: "pointer" }} onClick={() => setSort({ key: c.key, dir: sort.key === c.key ? ((-sort.dir) as 1 | -1) : -1 })}>
                {c.label}
                {sort.key === c.key ? (sort.dir === -1 ? " ↓" : " ↑") : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr
              key={r.id ?? r.name}
              onClick={onPick ? () => onPick(r) : undefined}
              style={{ cursor: onPick ? "pointer" : undefined, background: picked && picked === r.id ? "#1a2136" : undefined }}
            >
              <td style={r.profit < 0 ? { color: "var(--danger)", fontWeight: 700 } : undefined}>
                {r.name}
                {r.status && r.status !== "ACTIVE" ? " ⚠" : ""}
                {r.oldName ? " (nome antigo)" : ""}
              </td>
              {cols.map((c) => (
                <td key={c.key} style={c.tone ? { color: r.profit < 0 ? "var(--danger)" : "var(--good)", fontWeight: 600 } : undefined}>
                  {c.fmt(r)}
                </td>
              ))}
            </tr>
          ))}
          <tr style={{ fontWeight: 700 }}>
            <td>Total</td>
            {cols.map((c) => (
              <td key={c.key}>{extra?.some((e) => e.key === c.key) ? "" : c.fmt(total)}</td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export default function VisaoTabelas({
  ofertas,
  contas,
  qs,
}: {
  ofertas: OfertaRow[];
  contas: ContaRow[];
  qs: string; // filtros atuais (período etc.)
}) {
  const [detail, setDetail] = useState<{ kind: "oferta" | "conta"; id: string; name: string } | null>(null);
  const [rows, setRows] = useState<CampRow[] | null>(null);

  async function open(kind: "oferta" | "conta", r: { id: string; name: string }) {
    if (detail?.id === r.id) {
      setDetail(null);
      return;
    }
    setDetail({ kind, id: r.id, name: r.name });
    setRows(null);
    const res = await fetch(`/api/visao/resumo?${qs}&${kind === "oferta" ? "detalheOferta" : "detalheConta"}=${r.id}`);
    const json = await res.json();
    setRows(json.campaigns || []);
  }

  return (
    <>
      <div className="vg-sub">Por oferta (clique numa linha para ver as campanhas)</div>
      <Table
        first="Oferta"
        rows={ofertas}
        extra={[{ key: "active", label: "Camp. ativas", get: (r) => r.activeCampaigns, fmt: (r) => String(r.activeCampaigns) }]}
        onPick={(r) => open("oferta", r)}
        picked={detail?.kind === "oferta" ? detail.id : null}
      />
      <details className="vg-note">
        <summary style={{ cursor: "pointer" }}>Como foi calculado (para conferir com o Resumo)</summary>
        {ofertas.map((o) => (
          <div key={o.id} style={{ marginTop: 8 }}>
            <b>{o.name}</b>: lucro = líquido das vendas − gasto{o.tax > 0 ? " − imposto" : ""}.
            {o.products.map((p) => (
              <div key={p.name}>
                Produto &quot;{p.name}&quot;: gasto {brl(p.spend)} · {p.sales} vendas · líquido {brl(p.net)} → {brl(p.net - p.spend)}
              </div>
            ))}
            Para conferir no Resumo: Produto = o(s) acima (não &quot;Qualquer&quot;) e o mesmo período.
          </div>
        ))}
      </details>
      <div className="vg-sub">Por conta de anúncios</div>
      <Table first="Conta" rows={contas} onPick={(r) => open("conta", r)} picked={detail?.kind === "conta" ? detail.id : null} />
      {detail && (
        <>
          <div className="vg-sub">Campanhas de {detail.name}</div>
          {rows === null ? (
            <div className="empty">Carregando...</div>
          ) : rows.length === 0 ? (
            <div className="empty">Sem campanhas com gasto ou venda neste período.</div>
          ) : (
            <Table first="Campanha" rows={rows.map((r) => ({ ...r, id: r.name }))} />
          )}
        </>
      )}
    </>
  );
}
