"use client";

import type { Order } from "@/lib/types";
import { brl } from "@/lib/format";

const STATUS: Record<Order["status"], string> = {
  paid: "Aprovada",
  pending: "Pendente",
  refunded: "Reembolsada",
  chargeback: "Chargeback",
};
const METHOD: Record<Order["paymentMethod"], string> = { pix: "Pix", card: "Cartão", boleto: "Boleto", other: "Outro" };

function when(iso: string) {
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function PedidosView({ orders, filters }: { orders: Order[] | null; filters: React.ReactNode }) {
  return (
    <div className="card">
      <div className="panel-head">
        <h2>Pedidos</h2>
        <span style={{ color: "var(--text-muted)" }}>{orders ? `${orders.length} no período` : ""}</span>
      </div>
      <div className="filters">{filters}</div>
      {!orders ? (
        <div className="empty" style={{ padding: 28 }}>Carregando...</div>
      ) : orders.length === 0 ? (
        <div className="empty" style={{ padding: 28, textAlign: "center" }}>Nenhum pedido nesse período.</div>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                {["Data", "Status", "Produto", "Valor", "Líquido", "Pagamento", "Fonte", "Campanha", "Conjunto", "Anúncio"].map(
                  (h) => (
                    <th key={h} className="l" style={{ cursor: "default" }}>
                      {h}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="l">{when(o.createdAt)}</td>
                  <td className="l">
                    <span className={`badge ${o.status}`}>{STATUS[o.status] ?? o.status}</span>
                  </td>
                  <td className="name">
                    {o.item}
                    {o.bumps?.map((b) => (
                      <small key={b}>+ order bump: {b}</small>
                    ))}
                  </td>
                  <td>{brl(o.value)}</td>
                  <td>{brl(o.netValue)}</td>
                  <td className="l">{METHOD[o.paymentMethod] ?? o.paymentMethod}</td>
                  <td className="l">{o.source}</td>
                  <td className="name">{o.campaign ?? "N/A"}</td>
                  <td className="name">{o.adset ?? "N/A"}</td>
                  <td className="name">{o.ad ?? "N/A"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="l">{orders.length} VENDAS</td>
                <td className="l">N/A</td>
                <td className="l">N/A</td>
                <td>{brl(orders.filter((o) => o.status === "paid").reduce((a, o) => a + o.value, 0))}</td>
                <td>{brl(orders.filter((o) => o.status === "paid").reduce((a, o) => a + o.netValue, 0))}</td>
                <td className="l" colSpan={5}>
                  totais das vendas aprovadas
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
