const GRAPH_VERSION = "v21.0";
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Variável de ambiente ${name} não configurada`);
  return value;
}

export function getMetaRedirectUri(): string {
  const base = process.env.NEXTAUTH_URL || "http://localhost:3000";
  return `${base.replace(/\/$/, "")}/api/meta/callback`;
}

// Usa o fluxo "Login do Facebook para Empresas": as permissões (ads_read)
// ficam definidas na configuração (config_id) criada no painel da Meta, em
// vez de virem via parâmetro "scope" (fluxo clássico, que exige o produto
// "Facebook Login" tradicional — apps novos só ganham a variante "para
// Empresas").
export function buildMetaAuthUrl(state: string): string {
  const appId = requireEnv("META_APP_ID");
  const configId = requireEnv("META_CONFIG_ID");
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: getMetaRedirectUri(),
    state,
    response_type: "code",
    config_id: configId,
  });
  return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params.toString()}`;
}

async function graphFetch(path: string, params: Record<string, string>) {
  const url = `${GRAPH_BASE}${path}?${new URLSearchParams(params).toString()}`;
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok || data.error) {
    const msg = data?.error?.message || `Erro na Graph API (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

export async function exchangeCodeForToken(code: string): Promise<string> {
  const data = await graphFetch("/oauth/access_token", {
    client_id: requireEnv("META_APP_ID"),
    client_secret: requireEnv("META_APP_SECRET"),
    redirect_uri: getMetaRedirectUri(),
    code,
  });
  return data.access_token as string;
}

export async function exchangeForLongLivedToken(
  shortLivedToken: string
): Promise<{ accessToken: string; expiresInSeconds: number | null }> {
  const data = await graphFetch("/oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: requireEnv("META_APP_ID"),
    client_secret: requireEnv("META_APP_SECRET"),
    fb_exchange_token: shortLivedToken,
  });
  return {
    accessToken: data.access_token as string,
    expiresInSeconds: typeof data.expires_in === "number" ? data.expires_in : null,
  };
}

export async function fetchMetaUser(accessToken: string): Promise<{ id: string; name: string }> {
  const data = await graphFetch("/me", { access_token: accessToken, fields: "id,name" });
  return { id: data.id, name: data.name };
}

export type MetaAdAccount = { id: string; accountId: string; name: string };

export async function fetchAdAccounts(accessToken: string): Promise<MetaAdAccount[]> {
  const data = await graphFetch("/me/adaccounts", {
    access_token: accessToken,
    fields: "id,account_id,name",
    limit: "200",
  });
  return (data.data || []).map((a: any) => ({
    id: a.id,
    accountId: a.account_id,
    name: a.name || a.account_id,
  }));
}

export type MetaAdAccountDetail = {
  id: string; // act_123
  name: string;
  status: string; // ACTIVE | DISABLED | UNSETTLED | ...
  currency: string;
};

const ACCOUNT_STATUS: Record<number, string> = {
  1: "ACTIVE",
  2: "DISABLED",
  3: "UNSETTLED",
  7: "PENDING_RISK_REVIEW",
  8: "PENDING_SETTLEMENT",
  9: "IN_GRACE_PERIOD",
  100: "PENDING_CLOSURE",
  101: "CLOSED",
  201: "ANY_ACTIVE",
  202: "ANY_CLOSED",
};

// Contas que o token enxerga, com status e moeda (pra aba Visão Geral).
export async function fetchAdAccountDetails(accessToken: string): Promise<MetaAdAccountDetail[]> {
  const rows = await graphFetchAll("/me/adaccounts", {
    access_token: accessToken,
    fields: "id,account_id,name,account_status,currency",
    limit: "200",
  });
  return rows.map((a: any) => ({
    id: a.id,
    name: a.name || a.account_id,
    status: ACCOUNT_STATUS[a.account_status as number] || "UNKNOWN",
    currency: a.currency || "BRL",
  }));
}

export type DailyCampaignSpend = {
  date: string; // YYYY-MM-DD
  campaign: string;
  amount: number;
  impressions: number;
  linkClicks: number;
  videoHook: number;
  videoHold: number;
  landingPageViews: number;
  initiateCheckouts: number;
};

// Alguns campos de vídeo/ação da Insights API voltam como número simples e
// outros como array de { action_type, value } (um por tipo de ação) — soma
// os valores desse array, ou usa direto se já vier como número.
function sumActionField(raw: any): number {
  if (raw == null) return 0;
  if (typeof raw === "number" || typeof raw === "string") return Number(raw) || 0;
  if (Array.isArray(raw)) {
    return raw.reduce((sum, entry) => sum + (Number(entry?.value) || 0), 0);
  }
  return 0;
}

// Lê um tipo de ação do array "actions" da Insights API. A Meta repete a mesma
// ação com nomes diferentes (pixel, omni, etc.), então pega o primeiro nome
// da lista que existir, sem somar os repetidos.
function actionValue(actions: any, types: string[]): number {
  if (!Array.isArray(actions)) return 0;
  for (const t of types) {
    const hit = actions.find((a: any) => a?.action_type === t);
    if (hit) return Number(hit.value) || 0;
  }
  return 0;
}

const LPV_TYPES = ["landing_page_view", "omni_landing_page_view"];
const IC_TYPES = [
  "offsite_conversion.fb_pixel_initiate_checkout",
  "omni_initiated_checkout",
  "initiate_checkout",
];

const INSIGHT_METRICS =
  "spend,impressions,inline_link_clicks,video_p25_watched_actions,video_p100_watched_actions,actions";

function insightMetrics(row: any) {
  return {
    amount: Number(row.spend) || 0,
    impressions: Number(row.impressions) || 0,
    linkClicks: Number(row.inline_link_clicks) || 0,
    videoHook: sumActionField(row.video_p25_watched_actions),
    videoHold: sumActionField(row.video_p100_watched_actions),
    landingPageViews: actionValue(row.actions, LPV_TYPES),
    initiateCheckouts: actionValue(row.actions, IC_TYPES),
  };
}

// Segue a paginação da Graph API (com teto de páginas por segurança).
async function graphFetchAll(path: string, params: Record<string, string>): Promise<any[]> {
  let data = await graphFetch(path, params);
  const out: any[] = [];
  for (let page = 0; page < 20; page++) {
    out.push(...(data.data || []));
    const next = data?.paging?.next;
    if (!next) break;
    const res = await fetch(next);
    data = await res.json();
    if (!res.ok || data.error) break;
  }
  return out;
}

// Busca gasto + impressões/cliques/vídeo por campanha, por dia, num
// intervalo. adAccountId já deve vir no formato "act_123..." (é o que a
// Graph API retorna em /me/adaccounts). video_p25_watched_actions (chegou
// no primeiro quarto do vídeo) e video_p100_watched_actions (assistiu até o
// fim) alimentam Hook rate / Hold rate — o campo antigo de "3 segundos" foi
// descontinuado pela Meta.
export async function fetchDailyCampaignSpend(
  accessToken: string,
  adAccountId: string,
  sinceISODate: string,
  untilISODate: string
): Promise<DailyCampaignSpend[]> {
  const rows = await graphFetchAll(`/${adAccountId}/insights`, {
    access_token: accessToken,
    level: "campaign",
    fields: "campaign_name," + INSIGHT_METRICS,
    time_increment: "1",
    time_range: JSON.stringify({ since: sinceISODate, until: untilISODate }),
    limit: "500",
  });

  return rows.map((row: any) => ({
    date: row.date_start,
    campaign: row.campaign_name,
    ...insightMetrics(row),
  }));
}

export type DailyBreakdownSpend = DailyCampaignSpend & { adset: string; ad: string };

// Mesmo que fetchDailyCampaignSpend, mas no nível de conjunto ("adset") ou de
// anúncio ("ad"). Segue a paginação da Graph API (contas com muitos anúncios
// passam fácil de uma página), com um teto de páginas por segurança.
export async function fetchDailyBreakdownSpend(
  accessToken: string,
  adAccountId: string,
  level: "adset" | "ad",
  sinceISODate: string,
  untilISODate: string
): Promise<DailyBreakdownSpend[]> {
  const rows = await graphFetchAll(`/${adAccountId}/insights`, {
    access_token: accessToken,
    level,
    fields: "campaign_name,adset_name" + (level === "ad" ? ",ad_name" : "") + "," + INSIGHT_METRICS,
    time_increment: "1",
    time_range: JSON.stringify({ since: sinceISODate, until: untilISODate }),
    limit: "500",
  });

  return rows.map((row: any) => ({
    date: row.date_start,
    campaign: row.campaign_name || "",
    adset: row.adset_name || "",
    ad: level === "ad" ? row.ad_name || "" : "",
    ...insightMetrics(row),
  }));
}

export type CampaignStatusInfo = {
  campaign: string;
  status: string;
  // Em reais. null quando o orçamento fica no conjunto (ABO) e não na campanha.
  dailyBudget: number | null;
  lifetimeBudget: number | null;
};

// Status atual (ACTIVE/PAUSED/...) e orçamento de cada campanha da conta.
// É estado agora, não histórico. A Meta devolve o orçamento em centavos.
export async function fetchCampaignStatuses(
  accessToken: string,
  adAccountId: string
): Promise<CampaignStatusInfo[]> {
  const rows = await graphFetchAll(`/${adAccountId}/campaigns`, {
    access_token: accessToken,
    fields: "name,status,effective_status,daily_budget,lifetime_budget",
    limit: "500",
  });
  const money = (raw: any) => (raw != null && Number(raw) > 0 ? Number(raw) / 100 : null);

  return rows.map((row: any) => ({
    campaign: row.name,
    status: row.effective_status || row.status,
    dailyBudget: money(row.daily_budget),
    lifetimeBudget: money(row.lifetime_budget),
  }));
}

export type MetaEntityInfo = {
  level: "campaign" | "adset" | "ad";
  metaId: string;
  name: string;
  campaign: string;
  status: string;
  dailyBudget: number | null;
  lifetimeBudget: number | null;
};

const cents = (raw: any) => (raw != null && Number(raw) > 0 ? Number(raw) / 100 : null);

// Lista campanhas, conjuntos e anúncios (não arquivados) com ID, status e
// orçamento. "campaign" traz o nome da campanha de cada item, pro filtro por
// produto.
export async function fetchMetaEntities(accessToken: string, adAccountId: string): Promise<MetaEntityInfo[]> {
  const common = { access_token: accessToken, limit: "500" };
  // Sem pedir explicitamente, a Meta esconde da lista o que está "em
  // processamento" (logo depois de mudar o orçamento) ou "com problemas" — e
  // a campanha sumia do painel e das regras por alguns minutos.
  const STATUSES = [
    "ACTIVE", "PAUSED", "IN_PROCESS", "WITH_ISSUES", "CAMPAIGN_PAUSED", "ADSET_PAUSED",
    "PENDING_REVIEW", "DISAPPROVED", "PREAPPROVED", "PENDING_BILLING_INFO",
  ];
  const filtering = JSON.stringify([
    { field: "effective_status", operator: "IN", value: STATUSES },
  ]);
  const list = async (edge: string, fields: string) => {
    try {
      return await graphFetchAll(`/${adAccountId}/${edge}`, { ...common, fields, filtering });
    } catch {
      return graphFetchAll(`/${adAccountId}/${edge}`, { ...common, fields });
    }
  };
  const [campaigns, adsets, ads] = await Promise.all([
    list("campaigns", "id,name,effective_status,daily_budget,lifetime_budget"),
    list("adsets", "id,name,effective_status,daily_budget,lifetime_budget,campaign{name}"),
    list("ads", "id,name,effective_status,campaign{name}"),
  ]);
  const map = (level: MetaEntityInfo["level"]) => (row: any): MetaEntityInfo => ({
    level,
    metaId: row.id,
    name: row.name || row.id,
    campaign: level === "campaign" ? row.name || "" : row.campaign?.name || "",
    status: row.effective_status || "UNKNOWN",
    dailyBudget: cents(row.daily_budget),
    lifetimeBudget: cents(row.lifetime_budget),
  });
  return [...campaigns.map(map("campaign")), ...adsets.map(map("adset")), ...ads.map(map("ad"))];
}

// Altera um item na Meta (status e/ou orçamento diário, em reais). Precisa
// que o login tenha a permissão de gerenciar anúncios (ads_management).
export async function updateMetaEntity(
  accessToken: string,
  metaId: string,
  change: { status?: "ACTIVE" | "PAUSED"; dailyBudget?: number }
): Promise<void> {
  const body = new URLSearchParams({ access_token: accessToken });
  if (change.status) body.set("status", change.status);
  if (change.dailyBudget != null) body.set("daily_budget", String(Math.round(change.dailyBudget * 100)));
  const res = await fetch(`${GRAPH_BASE}/${metaId}`, { method: "POST", body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const msg: string = data?.error?.error_user_msg || data?.error?.message || `Erro na Graph API (${res.status})`;
    if (/permission|ads_management|\(#200\)|\(#10\)/i.test(msg)) {
      throw new Error("Sem permissão para alterar anúncios. Reconecte a Meta em Integrações. (" + msg + ")");
    }
    throw new Error(msg);
  }
}
