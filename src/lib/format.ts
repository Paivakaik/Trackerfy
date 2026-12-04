export function brl(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function num(v: number, digits = 0) {
  return v.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function pct(v: number | null, digits = 2) {
  return v === null ? "N/A" : `${num(v, digits)}%`;
}

export function money(v: number | null) {
  return v === null ? "N/A" : brl(v);
}

export function ago(iso: string | Date | null): string {
  if (!iso) return "ainda não atualizado";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "Atualizado agora mesmo";
  if (mins < 60) return `Atualizado há ${mins} ${mins === 1 ? "minuto" : "minutos"}`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `Atualizado há ${hours}h`;
  return `Atualizado há ${Math.round(hours / 24)}d`;
}
