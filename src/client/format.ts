export function money(usd: number): string {
  const abs = Math.abs(usd);
  const digits = abs > 0 && abs < 0.01 ? 4 : 2;
  return usd.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function when(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function count(n: number): string {
  return n.toLocaleString("en-US");
}

export function sourceLabel(source: string | null): string {
  if (source === "streetview+satellite") return "Street + satellite";
  if (source === "satellite-only") return "Satellite only";
  if (source === "streetview-only") return "Street view only";
  if (source === "none") return "No imagery";
  return "—";
}

export function flagLabel(flag: string | null): string | null {
  if (flag === "not_single_family") return "Not a house";
  if (flag === "not_visible") return "Not visible";
  return null;
}

export function statusLabel(status: string, pauseReason: string | null): string {
  if (status === "paused" && pauseReason === "cap") return "Paused at cap";
  if (status === "paused") return "Paused";
  if (status === "running") return "Running";
  if (status === "completed") return "Completed";
  if (status === "failed") return "Failed";
  if (status === "cancelled") return "Cancelled";
  return status;
}
