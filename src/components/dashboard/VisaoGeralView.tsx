"use client";

import { useCallback, useEffect, useState } from "react";
import type { Product } from "@/lib/types";
import VisaoResumo from "./VisaoResumo";

type OfertaProduct = { id: string; name: string; slug: string };
type OfertaConta = { id: string; metaId: string; name: string; status: string; currency: string };
type Oferta = {
  id: string;
  name: string;
  keyword: string;
  pixel: string | null;
  status: "active" | "paused" | "archived";
  taxPct: number;
  products: OfertaProduct[];
  accounts: OfertaConta[];
};
type Conta = OfertaConta & { syncedAt: string; ofertaIds: string[] };

type Form = { id: string | null; name: string; keyword: string; pixel: string; taxPct: string; productIds: string[]; accountIds: string[] };
const EMPTY: Form = { id: null, name: "", keyword: "", pixel: "", taxPct: "12.15", productIds: [], accountIds: [] };

const STATUS_LABEL: Record<string, string> = {
  active: "Ativa",
  paused: "Pausada",
  archived: "Arquivada",
};
const ACCOUNT_LABEL: Record<string, string> = {
  ACTIVE: "Ativa",
  DISABLED: "Bloqueada",
  UNSETTLED: "Pagamento pendente",
  PENDING_RISK_REVIEW: "Em análise",
  PENDING_SETTLEMENT: "Pagamento pendente",
  IN_GRACE_PERIOD: "Período de carência",
  PENDING_CLOSURE: "Sendo encerrada",
  CLOSED: "Encerrada",
};

async function api(path: string, method: string, body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Erro ao salvar");
  return data;
}

export default function VisaoGeralView({ products }: { products: Product[] }) {
  const [ofertas, setOfertas] = useState<Oferta[] | null>(null);
  const [contas, setContas] = useState<Conta[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [version, setVersion] = useState(0);

  const [suggestions, setSuggestions] = useState<{ productId: string; name: string; keyword: string; contaId: string | null }[]>([]);

  const load = useCallback(async () => {
    const [o, c, s] = await Promise.all([
      fetch("/api/ofertas").then((r) => r.json()),
      fetch("/api/contas").then((r) => r.json()),
      fetch("/api/ofertas/sugestoes").then((r) => r.json()).catch(() => ({})),
    ]);
    setOfertas(o.ofertas || []);
    setContas(c.contas || []);
    setSuggestions(s.suggestions || []);
    setVersion((v) => v + 1);
  }, []);

  // Ao abrir a aba, já atualiza a lista de contas (só as conectadas).
  useEffect(() => {
    fetch("/api/contas/sync", { method: "POST" })
      .catch(() => null)
      .finally(() => load());
  }, [load]);

  async function createFromSuggestion(sg: { productId: string; name: string; keyword: string; contaId: string | null }) {
    setError(null);
    try {
      await api("/api/ofertas", "POST", {
        name: sg.name,
        keyword: sg.keyword,
        taxPct: "12.15",
        productIds: [sg.productId],
        accountIds: sg.contaId ? [sg.contaId] : [],
      });
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function syncContas() {
    setSyncing(true);
    setError(null);
    try {
      const data = await api("/api/contas/sync", "POST");
      if (data.errors?.length) setError(`Algumas contas não carregaram: ${data.errors.join("; ")}`);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSyncing(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setError(null);
    setSaving(true);
    try {
      const body = {
        name: form.name,
        keyword: form.keyword,
        pixel: form.pixel,
        taxPct: form.taxPct,
        productIds: form.productIds,
        accountIds: form.accountIds,
      };
      if (form.id) await api(`/api/ofertas/${form.id}`, "PATCH", body);
      else await api("/api/ofertas", "POST", body);
      setForm(null);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function setStatus(o: Oferta, status: Oferta["status"]) {
    if (status === "archived" && !window.confirm(`Arquivar "${o.name}"? Ela sai de todas as somas (dá para reativar depois).`)) return;
    setError(null);
    try {
      await api(`/api/ofertas/${o.id}`, "PATCH", { status });
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function toggleContaOferta(c: Conta, ofertaId: string) {
    const next = c.ofertaIds.includes(ofertaId) ? c.ofertaIds.filter((x) => x !== ofertaId) : [...c.ofertaIds, ofertaId];
    setContas((list) => list.map((x) => (x.id === c.id ? { ...x, ofertaIds: next } : x)));
    try {
      await api(`/api/contas/${c.id}`, "PATCH", { ofertaIds: next });
      await load();
    } catch (e: any) {
      setError(e.message);
      await load();
    }
  }

  async function contaAction(c: Conta, body: object, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setError(null);
    try {
      await api(`/api/contas/${c.id}`, "PATCH", body);
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  }

  function edit(o: Oferta) {
    setError(null);
    setForm({
      id: o.id,
      name: o.name,
      keyword: o.keyword,
      pixel: o.pixel || "",
      taxPct: String(o.taxPct),
      productIds: o.products.map((p) => p.id),
      accountIds: o.accounts.map((a) => a.id),
    });
  }

  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const visible = (ofertas || []).filter((o) => showArchived || o.status !== "archived");
  const usable = (ofertas || []).filter((o) => o.status !== "archived");

  return (
    <>
      <VisaoResumo
        ofertas={usable.filter((o) => o.status === "active").map((o) => ({ id: o.id, name: o.name }))}
        contas={contas.map((c) => ({ id: c.id, name: c.name }))}
        version={version}
      />

      {suggestions.length > 0 && (
        <div className="card">
          <div className="panel-head">
            <h2>Criar oferta com 1 clique</h2>
          </div>
          <div className="vg-note">Estes produtos já têm conta de anúncios conectada. Clique para criar a oferta já com tudo ligado.</div>
          <div className="vg-row-actions" style={{ padding: "0 14px 14px" }}>
            {suggestions.map((sg) => (
              <button key={sg.productId} className="btn" onClick={() => createFromSuggestion(sg)}>
                {sg.name} ({sg.keyword})
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <div className="panel-head">
          <h2>Cadastro</h2>
          <div className="updated">
            <button
              className="btn"
              onClick={() => {
                setError(null);
                setForm({ ...EMPTY });
              }}
            >
              Nova oferta
            </button>
          </div>
        </div>
        <div className="vg-note">Cadastre cada oferta e ligue aos checkouts e às contas de anúncios. Só ofertas ativas entram nas somas.</div>
        {error && <div className="vg-error">{error}</div>}
      </div>

      {form && (
        <form className="card vg-form" onSubmit={save}>
          <div className="panel-head">
            <h2>{form.id ? "Editar oferta" : "Nova oferta"}</h2>
          </div>
          <div className="filters">
            <div className="field">
              <label htmlFor="vg-name">Nome</label>
              <input id="vg-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Cartões de Plantão Radio" required />
            </div>
            <div className="field">
              <label htmlFor="vg-key">Palavra-chave das campanhas</label>
              <input id="vg-key" value={form.keyword} onChange={(e) => setForm({ ...form, keyword: e.target.value })} placeholder="RADIO" required />
            </div>
            <div className="field">
              <label htmlFor="vg-pixel">Pixel (ID, só para referência)</label>
              <input id="vg-pixel" value={form.pixel} onChange={(e) => setForm({ ...form, pixel: e.target.value })} placeholder="opcional" />
            </div>
            <div className="field">
              <label htmlFor="vg-tax">Imposto sobre o gasto (%)</label>
              <input id="vg-tax" inputMode="decimal" value={form.taxPct} onChange={(e) => setForm({ ...form, taxPct: e.target.value })} />
            </div>
          </div>
          <div className="vg-lists">
            <fieldset>
              <legend>Produtos / checkouts Wiapy</legend>
              {products.length === 0 && <small>Nenhum produto cadastrado ainda.</small>}
              {products.map((p) => (
                <label key={p.id} className="vg-check">
                  <input type="checkbox" checked={form.productIds.includes(p.id)} onChange={() => setForm({ ...form, productIds: toggle(form.productIds, p.id) })} />
                  {p.name}
                </label>
              ))}
            </fieldset>
            <fieldset>
              <legend>Contas de anúncios</legend>
              {contas.length === 0 && <small>Clique em &quot;Sincronizar contas&quot; abaixo para listar.</small>}
              {contas.map((c) => (
                <label key={c.id} className="vg-check">
                  <input type="checkbox" checked={form.accountIds.includes(c.id)} onChange={() => setForm({ ...form, accountIds: toggle(form.accountIds, c.id) })} />
                  {c.name}
                </label>
              ))}
            </fieldset>
          </div>
          <div className="vg-actions">
            <button type="button" className="btn ghost" onClick={() => setForm(null)}>
              Cancelar
            </button>
            <button className="btn" disabled={saving}>
              {saving ? "Salvando..." : "Salvar"}
            </button>
          </div>
        </form>
      )}

      <div className="card">
        <div className="panel-head">
          <h2>Ofertas</h2>
          <label className="vg-check">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            Mostrar arquivadas
          </label>
        </div>
        {ofertas === null ? (
          <div className="empty">Carregando...</div>
        ) : visible.length === 0 ? (
          <div className="empty">Nenhuma oferta cadastrada. Clique em &quot;Nova oferta&quot;.</div>
        ) : (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Oferta</th>
                  <th>Palavra-chave</th>
                  <th>Checkouts</th>
                  <th>Contas</th>
                  <th>Imposto</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((o) => (
                  <tr key={o.id} style={o.status === "active" ? undefined : { opacity: 0.6 }}>
                    <td>{o.name}</td>
                    <td>{o.keyword}</td>
                    <td>{o.products.map((p) => p.name).join(", ") || "—"}</td>
                    <td>{o.accounts.map((a) => a.name).join(", ") || "—"}</td>
                    <td>{o.taxPct.toLocaleString("pt-BR")}%</td>
                    <td>{STATUS_LABEL[o.status]}</td>
                    <td className="vg-row-actions">
                      <button className="btn sm ghost" onClick={() => edit(o)}>
                        Editar
                      </button>
                      {o.status === "active" && (
                        <button className="btn sm ghost" onClick={() => setStatus(o, "paused")}>
                          Pausar
                        </button>
                      )}
                      {o.status !== "active" && (
                        <button className="btn sm ghost" onClick={() => setStatus(o, "active")}>
                          Reativar
                        </button>
                      )}
                      {o.status !== "archived" && (
                        <button className="btn sm danger" onClick={() => setStatus(o, "archived")}>
                          Arquivar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="panel-head">
          <h2>Contas de anúncios</h2>
          <div className="updated">
            <button className="btn" onClick={syncContas} disabled={syncing}>
              {syncing ? "Sincronizando..." : "Sincronizar contas"}
            </button>
          </div>
        </div>
        {contas.length === 0 ? (
          <div className="empty">Nenhuma conta listada. Clique em &quot;Sincronizar contas&quot; para ler as contas do seu login da Meta.</div>
        ) : (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Conta</th>
                  <th>ID</th>
                  <th>Status</th>
                  <th>Moeda</th>
                  <th>Ofertas ligadas</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {contas.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>{c.metaId.replace("act_", "")}</td>
                    <td style={c.status === "ACTIVE" ? undefined : { color: "var(--danger)", fontWeight: 700 }}>
                      {ACCOUNT_LABEL[c.status] || c.status}
                    </td>
                    <td>{c.currency}</td>
                    <td>
                      {usable.length === 0 ? (
                        "—"
                      ) : (
                        <div className="vg-chips">
                          {usable.map((o) => (
                            <label key={o.id} className="vg-check">
                              <input type="checkbox" checked={c.ofertaIds.includes(o.id)} onChange={() => toggleContaOferta(c, o.id)} />
                              {o.name}
                            </label>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="vg-row-actions">
                      <button
                        className="btn sm ghost"
                        onClick={() =>
                          contaAction(c, { keepOnly: true }, `Manter só "${c.name}" e tirar todas as outras contas da lista (e dos vínculos)?`)
                        }
                      >
                        Manter só esta
                      </button>
                      <button className="btn sm danger" onClick={() => contaAction(c, { hidden: true }, `Tirar "${c.name}" da lista?`)}>
                        Tirar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
