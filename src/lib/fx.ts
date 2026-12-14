import { prisma } from "@/lib/prisma";

// Cotação da moeda da conta para BRL. BRL = 1. Outras moedas vêm da AwesomeAPI
// (grátis, sem chave), guardadas em Setting uma vez por dia; se a busca falhar,
// usa a última cotação guardada.
export async function getRateToBRL(currency: string): Promise<number> {
  const cur = (currency || "BRL").toUpperCase();
  if (cur === "BRL") return 1;
  const key = `fx:${cur}`;
  const today = new Date().toISOString().slice(0, 10);
  const saved = await prisma.setting.findUnique({ where: { key } });
  let cached: { rate: number; date: string } | null = null;
  try {
    cached = saved ? JSON.parse(saved.value) : null;
  } catch {
    cached = null;
  }
  if (cached && cached.date === today) return cached.rate;
  try {
    const res = await fetch(`https://economia.awesomeapi.com.br/last/${cur}-BRL`, { cache: "no-store" });
    const data = await res.json();
    const rate = Number(data?.[`${cur}BRL`]?.bid);
    if (!res.ok || !Number.isFinite(rate) || rate <= 0) throw new Error("cotação inválida");
    await prisma.setting.upsert({
      where: { key },
      create: { key, value: JSON.stringify({ rate, date: today }) },
      update: { value: JSON.stringify({ rate, date: today }) },
    });
    return rate;
  } catch (err) {
    if (cached) return cached.rate;
    throw new Error(`Não consegui a cotação ${cur}→BRL`);
  }
}

export async function listSavedRates(): Promise<{ currency: string; rate: number; date: string }[]> {
  const rows = await prisma.setting.findMany({ where: { key: { startsWith: "fx:" } } });
  const out: { currency: string; rate: number; date: string }[] = [];
  for (const r of rows) {
    try {
      const v = JSON.parse(r.value);
      out.push({ currency: r.key.slice(3), rate: v.rate, date: v.date });
    } catch {
      /* ignora */
    }
  }
  return out;
}
