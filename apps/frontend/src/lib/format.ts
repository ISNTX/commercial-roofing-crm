const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export const money = (value: number | string | null | undefined) => usd.format(Number(value || 0));

export const day = (value: string | null | undefined) =>
  value ? new Date(value.length === 10 ? `${value}T12:00:00` : value).toLocaleDateString() : "—";

export const dayTime = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—";

export const label = (value: string | null | undefined) =>
  value ? value.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "—";
