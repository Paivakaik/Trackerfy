import { resolvePeriod, PeriodKey } from "@/lib/dateRanges";

// Lê os filtros comuns das rotas do painel. productId vazio ou "all" quer
// dizer "Produto: Qualquer" — a rota soma todos os produtos.
export function readScope(searchParams: URLSearchParams) {
  const rawProduct = searchParams.get("productId");
  const productId = rawProduct && rawProduct !== "all" ? rawProduct : null;
  const period = (searchParams.get("period") as PeriodKey) || "today";
  const { start, end } = resolvePeriod(period, searchParams.get("from"), searchParams.get("to"));
  return {
    productId,
    productWhere: productId ? { productId } : {},
    start,
    end,
    campaign: searchParams.get("campaign") || null,
    platform: searchParams.get("platform") || null,
    adAccount: searchParams.get("adAccount") || null,
  };
}

// O nome no gasto (Meta) é o nome puro ("PETRO 5 — V1"). Já o utm do clique
// costuma vir como "nome|id" (UTM dinâmica da Meta), às vezes url-encoded uma
// ou duas vezes. Decodifica em até 2 passadas antes de comparar.
function decodeMaybeTwice(value: string): string {
  let out = value;
  for (let i = 0; i < 2 && /%[0-9A-Fa-f]{2}/.test(out); i++) {
    try {
      out = decodeURIComponent(out);
    } catch {
      break;
    }
  }
  return out;
}

export function displayUtmName(raw: string): string {
  const beforePipe = raw.split("|")[0].replace(/\+/g, " ");
  return decodeMaybeTwice(beforePipe).trim();
}

export function normalizeUtmName(raw: string): string {
  return displayUtmName(raw).toLowerCase();
}

const META_SOURCES = ["fb", "facebook", "ig", "instagram", "meta", "an", "msg", "th", "threads"];

export function isMetaSource(source: string | null | undefined): boolean {
  if (!source) return false;
  const s = source.toLowerCase();
  return META_SOURCES.some((m) => s === m || s.startsWith(m + "_") || s.includes("facebook") || s.includes("instagram"));
}

export function sourceLabel(source: string | null | undefined): string {
  if (!source) return "Não identificado";
  if (isMetaSource(source)) return "MetaAds";
  const s = source.toLowerCase();
  if (s.includes("google") || s === "adwords" || s === "youtube") return "Google";
  if (s.includes("tiktok")) return "TikTok";
  if (s.includes("kwai")) return "Kwai";
  if (s.includes("taboola")) return "Taboola";
  return source;
}
