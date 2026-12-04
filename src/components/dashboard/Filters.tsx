"use client";

import type { PeriodKey, Product } from "@/lib/types";

export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: "max", label: "Máximo" },
  { key: "today", label: "Hoje" },
  { key: "yesterday", label: "Ontem" },
  { key: "7d", label: "Últimos 7 dias" },
  { key: "month", label: "Esse mês" },
  { key: "lastMonth", label: "Mês passado" },
  { key: "custom", label: "Personalizado" },
];

export type FilterState = {
  period: PeriodKey;
  from: string;
  to: string;
  productId: string; // "all" = Qualquer
  account: string; // "" = Qualquer (nome da conta de anúncio)
  platform: string; // "" = Qualquer (utm_source)
};

export type AdAccountOption = { productId: string; name: string };

export function PeriodField({ value, onChange }: { value: FilterState; onChange: (v: FilterState) => void }) {
  return (
    <div className="field">
      <label htmlFor="f-period">Período de Visualização</label>
      <select
        id="f-period"
        value={value.period}
        onChange={(e) => onChange({ ...value, period: e.target.value as PeriodKey })}
      >
        {PERIODS.map((p) => (
          <option key={p.key} value={p.key}>
            {p.label}
          </option>
        ))}
      </select>
      {value.period === "custom" && (
        <div className="dates">
          <input
            type="date"
            aria-label="De"
            value={value.from}
            max={value.to}
            onChange={(e) => onChange({ ...value, from: e.target.value })}
          />
          <input
            type="date"
            aria-label="Até"
            value={value.to}
            min={value.from}
            onChange={(e) => onChange({ ...value, to: e.target.value })}
          />
        </div>
      )}
    </div>
  );
}

export function AccountField({
  value,
  onChange,
  accounts,
}: {
  value: FilterState;
  onChange: (v: FilterState) => void;
  accounts: AdAccountOption[];
}) {
  const names = Array.from(new Set(accounts.map((a) => a.name)));
  return (
    <div className="field">
      <label htmlFor="f-account">Conta de Anúncio</label>
      <select id="f-account" value={value.account} onChange={(e) => onChange({ ...value, account: e.target.value })}>
        <option value="">Qualquer</option>
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ProductField({
  value,
  onChange,
  products,
}: {
  value: FilterState;
  onChange: (v: FilterState) => void;
  products: Product[];
}) {
  return (
    <div className="field">
      <label htmlFor="f-product">Produto</label>
      <select
        id="f-product"
        value={value.productId}
        onChange={(e) => onChange({ ...value, productId: e.target.value })}
      >
        <option value="all">Qualquer</option>
        {products.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}

// Monta a query string comum das rotas a partir dos filtros. A conta de
// anúncio é ligada a um produto, então escolher a conta restringe o produto.
export function scopeParams(f: FilterState, accounts: AdAccountOption[]): URLSearchParams {
  let productId = f.productId;
  if (productId === "all" && f.account) {
    // Conta usada por um produto só: restringe a ele. Se vários produtos
    // dividem a conta, ela já equivale a "todos" esses produtos.
    const matches = accounts.filter((a) => a.name === f.account);
    if (matches.length === 1) productId = matches[0].productId;
  }
  const params = new URLSearchParams({ productId, period: f.period });
  if (f.period === "custom") {
    params.set("from", f.from);
    params.set("to", f.to);
  }
  if (f.platform) params.set("platform", f.platform);
  return params;
}
