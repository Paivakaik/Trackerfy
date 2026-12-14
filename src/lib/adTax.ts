import { prisma } from "@/lib/prisma";
import { getAdSpendTotal } from "@/lib/adspend";

// Imposto sobre o gasto em anúncios (ex: 12,15% embutido na fatura da Meta),
// pelo % cadastrado em cada oferta ativa. Produto que não está em nenhuma
// oferta ativa não paga imposto. productId null = todos os produtos.
export async function getAdTax(productId: string | null, start: Date, end: Date): Promise<number> {
  const links = await prisma.ofertaProduto.findMany({
    where: { ...(productId ? { productId } : {}), oferta: { status: "active", taxPct: { gt: 0 } } },
    select: { productId: true, oferta: { select: { taxPct: true } } },
  });
  const seen = new Set<string>();
  let tax = 0;
  for (const l of links) {
    if (seen.has(l.productId)) continue;
    seen.add(l.productId);
    tax += ((await getAdSpendTotal(l.productId, null, start, end)) * l.oferta.taxPct) / 100;
  }
  return tax;
}
