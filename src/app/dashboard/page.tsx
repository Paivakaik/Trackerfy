"use client";

import { useEffect, useState, useCallback, useRef, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import Icon from "@/components/dashboard/Icons";
import ResumoView from "@/components/dashboard/ResumoView";
import MetaView from "@/components/dashboard/MetaView";
import PedidosView from "@/components/dashboard/PedidosView";
import RegrasView from "@/components/dashboard/RegrasView";
import IntegracoesView from "@/components/dashboard/IntegracoesView";
import VisaoGeralView from "@/components/dashboard/VisaoGeralView";
import {
  PeriodField,
  AccountField,
  ProductField,
  scopeParams,
  type FilterState,
  type AdAccountOption,
} from "@/components/dashboard/Filters";
import { ago } from "@/lib/format";
import type {
  Product,
  FunnelResponse,
  SummaryResponse,
  CampaignsResponse,
  CampaignLevel,
  Order,
} from "@/lib/types";

type View = "resumo" | "visao" | "meta" | "regras" | "pedidos" | "integracoes";

const NAV: { key: View; label: string; icon: string }[] = [
  { key: "resumo", label: "Resumo", icon: "resumo" },
  { key: "visao", label: "Visão Geral", icon: "visao" },
  { key: "meta", label: "Meta", icon: "meta" },
  { key: "regras", label: "Regras", icon: "regras" },
  { key: "pedidos", label: "Pedidos", icon: "pedidos" },
  { key: "integracoes", label: "Integrações", icon: "integracoes" },
];

function todayISO() {
  // Data de hoje no fuso de São Paulo (não UTC), pra bater com o período que
  // o servidor calcula no filtro "Personalizado".
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<div style={{ padding: 24, color: "var(--text-muted)" }}>Carregando...</div>}>
      <DashboardInner />
    </Suspense>
  );
}

function DashboardInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { data: session } = useSession();

  const returnedProductId = searchParams.get("productId");
  const metaConnected = searchParams.get("metaConnected") === "1";
  const metaError = searchParams.get("metaError");

  const [view, setView] = useState<View>(metaConnected || metaError ? "integracoes" : "resumo");
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [filters, setFilters] = useState<FilterState>({
    period: "today",
    from: todayISO(),
    to: todayISO(),
    productId: "all",
    account: "",
    platform: "",
  });
  const [accounts, setAccounts] = useState<AdAccountOption[]>([]);
  const [platforms, setPlatforms] = useState<string[]>([]);
  const [level, setLevel] = useState<CampaignLevel>("campaign");
  const [summary, setSummary] = useState<SummaryResponse | null>(null);
  const [funnel, setFunnel] = useState<FunnelResponse | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignsResponse | null>(null);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [, setTick] = useState(0);
  // Contador pra ignorar respostas antigas que chegam depois de uma mais nova
  // (trocar de filtro rápido) — senão um número "volta" pro filtro anterior.
  const req = useRef(0);

  useEffect(() => {
    fetch("/api/products")
      .then((r) => r.json())
      .then((data) => setProducts(data.products || []))
      .finally(() => setLoadingProducts(false));
    const timer = setInterval(() => setTick((t) => t + 1), 30000);
    return () => clearInterval(timer);
  }, []);

  // Limpa os parâmetros de retorno do login da Meta depois que a tela de
  // Integrações já montou e leu, pra não reprocessar num refresh.
  useEffect(() => {
    if (!loadingProducts && (metaConnected || metaError)) {
      const url = new URL(window.location.href);
      url.searchParams.delete("metaConnected");
      url.searchParams.delete("metaError");
      router.replace(url.pathname + url.search);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingProducts]);

  const load = useCallback(() => {
    const id = ++req.current;
    const qs = scopeParams(filters, accounts).toString();
    const get = (path: string) => fetch(`${path}${path.includes("?") ? "&" : "?"}${qs}`).then((r) => r.json());
    const fresh = () => id === req.current;

    get("/api/filters").then((d) => {
      if (!fresh()) return;
      setAccounts((prev) => (JSON.stringify(prev) === JSON.stringify(d.adAccounts || []) ? prev : d.adAccounts || []));
      setPlatforms(d.platforms || []);
    });
    if (view === "resumo") {
      get("/api/summary").then((d) => fresh() && setSummary(d));
      get("/api/funnel").then((d) => fresh() && setFunnel(d));
    } else if (view === "meta") {
      get(`/api/campaigns?level=${level}`).then((d) => fresh() && setCampaigns(d));
    } else if (view === "pedidos") {
      setOrders(null);
      get("/api/orders").then((d) => fresh() && setOrders(d.orders || []));
    }
    setLoadedAt(new Date());
  }, [filters, accounts, view, level]);

  useEffect(() => {
    load();
  }, [load]);

  // "Atualizar": puxa o gasto mais recente da Meta de cada conta conectada e
  // recarrega a tela.
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const ids = Array.from(new Set(accounts.map((a) => a.productId)));
      await Promise.all(
        ids.map((productId) =>
          fetch("/api/meta/sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ productId }),
          }).catch(() => null)
        )
      );
    } finally {
      setRefreshing(false);
      load();
    }
  }, [accounts, load]);

  // Ao abrir o painel, já busca o gasto novo da Meta uma vez.
  const autoSynced = useRef(false);
  useEffect(() => {
    if (!autoSynced.current && accounts.length > 0) {
      autoSynced.current = true;
      refresh();
    }
  }, [accounts, refresh]);

  const updatedLabel = refreshing ? "Atualizando..." : ago(loadedAt);
  const userName = session?.user?.name || "Usuário";
  const initials = userName
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const period = <PeriodField value={filters} onChange={setFilters} />;
  const account = <AccountField value={filters} onChange={setFilters} accounts={accounts} />;
  const product = <ProductField value={filters} onChange={setFilters} products={products} />;

  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-mark.png" alt="" />
          trackfy
        </div>
        <nav className="nav" aria-label="Seções">
          {NAV.map((item) => (
            <button
              key={item.key}
              className={`nav-item ${view === item.key ? "on" : ""}`}
              aria-current={view === item.key ? "page" : undefined}
              onClick={() => setView(item.key)}
            >
              <Icon name={item.icon} />
              {item.label}
            </button>
          ))}
        </nav>
      </aside>

      <main className="main">
        <div className="topbar">
          <h1>Dashboard - Trackfy</h1>
          <div className="user">
            <div className="user-name">
              {userName}
              <small>Usuário</small>
            </div>
            <span className="avatar" aria-hidden="true">
              {initials}
            </span>
            <button className="btn sm ghost" onClick={() => signOut({ callbackUrl: "/login" })}>
              Sair
            </button>
          </div>
        </div>

        {view === "resumo" && (
          <>
            <div className="card">
              <div className="panel-head">
                <h2>Resumo</h2>
                <div className="updated">
                  <span>{updatedLabel}</span>
                  <button className="btn" onClick={refresh} disabled={refreshing}>
                    {refreshing ? "Atualizando..." : "Atualizar"}
                  </button>
                </div>
              </div>
              <div className="filters">
                {period}
                {account}
                <div className="field">
                  <label htmlFor="f-platform">Fonte de Tráfego</label>
                  <select
                    id="f-platform"
                    value={filters.platform}
                    onChange={(e) => setFilters({ ...filters, platform: e.target.value })}
                  >
                    <option value="">Qualquer</option>
                    {platforms.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                {product}
              </div>
            </div>
            <ResumoView summary={summary} funnel={funnel} />
          </>
        )}

        {view === "visao" && <VisaoGeralView products={products} />}

        {view === "meta" && (
          <MetaView
            data={campaigns}
            level={level}
            onLevelChange={(l) => {
              setCampaigns(null);
              setLevel(l);
            }}
            filters={
              <>
                {period}
                {account}
                {product}
              </>
            }
            updatedLabel={updatedLabel}
            refreshing={refreshing}
            onRefresh={refresh}
            productId={scopeParams(filters, accounts).get("productId") || "all"}
            onChanged={load}
          />
        )}

        {view === "regras" && <RegrasView products={products} />}

        {view === "pedidos" && (
          <PedidosView
            orders={orders}
            filters={
              <>
                {period}
                {product}
              </>
            }
          />
        )}

        {view === "integracoes" &&
          (loadingProducts ? (
            <div className="empty">Carregando...</div>
          ) : (
            <IntegracoesView
              products={products}
              filters={filters}
              returnedProductId={returnedProductId}
              metaConnected={metaConnected}
              metaError={metaError}
              onProductsChange={setProducts}
              onDataChange={load}
            />
          ))}
      </main>
    </div>
  );
}
