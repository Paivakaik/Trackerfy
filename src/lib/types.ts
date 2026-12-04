export type Product = {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
};

export type PeriodKey = "today" | "yesterday" | "7d" | "30d" | "month" | "lastMonth" | "max" | "custom";

export type FunnelStage = {
  key: string;
  label: string;
  count: number;
  pct: number;
};

export type FunnelResponse = {
  stages: FunnelStage[];
  source?: "meta" | "script";
  revenue: number;
  spend: number;
  costPerSale: number | null;
  range: { start: string; end: string };
};

export type PaymentMethod = "pix" | "card" | "boleto" | "other";

export type PaymentBreakdown = {
  method: PaymentMethod;
  count: number;
  pct: number;
};

export type CampaignLevel = "account" | "campaign" | "adset" | "ad";

export type CampaignRow = {
  key: string;
  name: string;
  // Só nos níveis de conjunto/anúncio: a campanha (e o conjunto) de origem.
  parent?: string | null;
  status: string | null;
  budget: number | null;
  budgetType: "daily" | "lifetime" | null;
  spend: number;
  impressions: number;
  clicks: number;
  pageViews: number;
  ics: number;
  salesInit: number;
  salesApproved: number;
  revenue: number;
  profit: number;
  roas: number | null;
  roi: number | null;
  margin: number | null;
  cpa: number | null;
  cpi: number | null;
  convRate: number;
  cpc: number | null;
  cpm: number | null;
  ctr: number | null;
  hookRate: number | null;
  holdRate: number | null;
};

export type CampaignsResponse = {
  campaigns: CampaignRow[];
  level: CampaignLevel;
  tracking: { paid: number; untracked: number };
};

export type NamedCount = { name: string; count: number; pct: number };

export type SummaryResponse = {
  netRevenue: number;
  grossRevenue: number;
  spend: number;
  roas: number | null;
  profit: number;
  roi: number | null;
  profitMargin: number | null;
  pendingRevenue: number;
  refundedRevenue: number;
  refundRate: number;
  chargebackRate: number;
  arpu: number;
  tax: number;
  fees: number;
  paidCount: number;
  totalSalesCount: number;
  paymentBreakdown: PaymentBreakdown[];
  approval: { method: PaymentMethod; rate: number | null }[];
  byProduct: NamedCount[];
  bySource: NamedCount[];
  byHour: { hour: number; count: number; pct: number }[];
};

export type Order = {
  id: string;
  createdAt: string;
  item: string;
  bumps: string[];
  value: number;
  netValue: number;
  status: "paid" | "pending" | "refunded" | "chargeback";
  paymentMethod: PaymentMethod;
  source: string;
  campaign: string | null;
  adset: string | null;
  ad: string | null;
};
