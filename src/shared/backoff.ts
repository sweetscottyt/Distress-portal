export const MAX_ROW_ATTEMPTS = 4;

export function backoffMs(attempt: number): number {
  const n = Math.max(1, attempt);
  return Math.min(30_000, 1000 * 2 ** (n - 1));
}

export function clampConcurrency(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 3;
  return Math.max(1, Math.min(8, Math.round(parsed)));
}
