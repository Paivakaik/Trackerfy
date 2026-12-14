import { prisma } from "@/lib/prisma";

export const OFERTA_STATUS = ["active", "paused", "archived"] as const;

export const ofertaInclude = {
  products: { include: { product: { select: { id: true, name: true, slug: true } } } },
  accounts: { include: { conta: { select: { id: true, metaId: true, name: true, status: true, currency: true } } } },
} as const;

// Formato enxuto que a tela usa.
export function shapeOferta(o: any) {
  return {
    id: o.id,
    name: o.name,
    keyword: o.keyword,
    pixel: o.pixel,
    status: o.status,
    taxPct: o.taxPct,
    products: o.products.map((p: any) => p.product),
    accounts: o.accounts.map((a: any) => a.conta),
  };
}

export async function loadOferta(id: string) {
  const o = await prisma.oferta.findUnique({ where: { id }, include: ofertaInclude });
  return o ? shapeOferta(o) : null;
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? Array.from(new Set(v.filter((x): x is string => typeof x === "string"))) : [];
}

// Lê e valida o corpo do cadastro. Em edição parcial (partial) só valida o
// que veio; ids de produtos/contas, quando vierem, substituem a lista toda.
export function parseOfertaInput(body: any, partial: boolean) {
  const data: Record<string, any> = {};
  if (!partial || "name" in body) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) throw new Error("O nome da oferta é obrigatório");
    data.name = name;
  }
  if (!partial || "keyword" in body) {
    const keyword = typeof body.keyword === "string" ? body.keyword.trim() : "";
    if (!keyword) throw new Error("A palavra-chave das campanhas é obrigatória");
    data.keyword = keyword;
  }
  if ("pixel" in body) data.pixel = typeof body.pixel === "string" && body.pixel.trim() ? body.pixel.trim() : null;
  if ("taxPct" in body) {
    const t = Number(String(body.taxPct ?? 0).replace(",", "."));
    if (!Number.isFinite(t) || t < 0 || t > 100) throw new Error("Imposto deve ficar entre 0 e 100%");
    data.taxPct = t;
  }
  if ("status" in body) {
    if (!OFERTA_STATUS.includes(body.status)) throw new Error("Status inválido");
    data.status = body.status;
  }
  const productIds = "productIds" in body ? stringList(body.productIds) : null;
  const accountIds = "accountIds" in body ? stringList(body.accountIds) : null;
  return { data, productIds, accountIds };
}
