"use client";

import { useState } from "react";
import type { Product } from "@/lib/types";
import type { FilterState } from "./Filters";
import MetaConnect from "./MetaConnect";
import AdSpendCard from "./AdSpendCard";
import InstallSnippet from "./InstallSnippet";

export default function IntegracoesView({
  products,
  filters,
  returnedProductId,
  metaConnected,
  metaError,
  onProductsChange,
  onDataChange,
}: {
  products: Product[];
  filters: FilterState;
  returnedProductId: string | null;
  metaConnected: boolean;
  metaError: string | null;
  onProductsChange: (list: Product[]) => void;
  onDataChange: () => void;
}) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, slug }),
      });
      const data = await res.json();
      if (!res.ok) return setError(data.error || "erro ao criar produto");
      onProductsChange([data.product, ...products]);
      setName("");
      setSlug("");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(p: Product) {
    const typed = window.prompt(
      `Excluir "${p.name}" apaga todo o histórico de eventos, vendas, gasto e a conexão de anúncios desse produto, sem volta.\n\nPara confirmar, digite o slug do produto: ${p.slug}`
    );
    if (typed?.trim() !== p.slug) return;
    const res = await fetch(`/api/products?id=${p.id}`, { method: "DELETE" });
    if (res.ok) {
      onProductsChange(products.filter((x) => x.id !== p.id));
      onDataChange();
    }
  }

  return (
    <div>
      <div className="card">
        <div className="panel-head">
          <h2>Integrações</h2>
        </div>
        <div className="block">
          <h3>Vendas (webhook da Wiapy)</h3>
          <p style={{ margin: "0 0 8px", lineHeight: 1.6 }}>
            As vendas entram sozinhas pelo webhook da Wiapy. Cada venda vai para o produto cujo nome aparece no
            checkout, conforme o mapa da URL:
          </p>
          <code style={{ display: "block", padding: 12, borderRadius: 5, background: "var(--bg)", overflowX: "auto", fontSize: 12.5 }}>
            {origin}/api/webhooks/wiapy?map=trecho-do-nome:slug-do-produto,...
          </code>
        </div>
      </div>

      <div className="section-title">Produtos</div>
      {products.length === 0 && <div className="empty">Nenhum produto ainda. Crie o primeiro abaixo.</div>}
      {products.map((p) => (
        <div className="card block" key={p.id} style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", marginBottom: 14 }}>
            <div>
              <h3 style={{ margin: 0 }}>{p.name}</h3>
              <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>slug: {p.slug}</span>
            </div>
            <button className="btn sm danger" onClick={() => handleDelete(p)}>
              Excluir produto
            </button>
          </div>
          <MetaConnect
            productId={p.id}
            justConnected={metaConnected && returnedProductId === p.id}
            connectError={returnedProductId === p.id ? metaError : null}
            onSynced={onDataChange}
          />
          <AdSpendCard
            productId={p.id}
            period={filters.period}
            from={filters.from}
            to={filters.to}
            campaign=""
            onSaved={onDataChange}
          />
          <div style={{ marginTop: 12 }}>
            <InstallSnippet slug={p.slug} />
          </div>
        </div>
      ))}

      <div className="section-title">Novo produto</div>
      <form className="card block" onSubmit={handleCreate}>
        <div className="filters" style={{ padding: 0 }}>
          <div className="field">
            <label htmlFor="np-name">Nome do produto</label>
            <input id="np-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="np-slug">Slug (opcional)</label>
            <input id="np-slug" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="ex: meu-produto" />
          </div>
          <div className="field" style={{ alignSelf: "end" }}>
            <button className="btn" type="submit" disabled={saving} style={{ width: "100%", height: 38, padding: 0 }}>
              {saving ? "Criando..." : "Criar produto"}
            </button>
          </div>
        </div>
        {error && <div style={{ color: "var(--danger)", marginTop: 10 }}>{error}</div>}
      </form>
    </div>
  );
}
