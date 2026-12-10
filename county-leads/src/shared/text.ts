export function cleanText(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function clip(value: string | null | undefined, max: number): string | null {
  const text = cleanText(value);
  if (!text) return null;
  return text.length > max ? text.slice(0, max) : text;
}

export function unionParts(left: string | null, right: string | null, separator: string): string | null {
  const parts = new Set<string>();
  for (const source of [left, right]) {
    if (!source) continue;
    for (const part of source.split(separator)) {
      const trimmed = part.trim();
      if (trimmed) parts.add(trimmed);
    }
  }
  if (parts.size === 0) return null;
  return [...parts].sort().join(`${separator.trim()} `).replace(/\s{2,}/g, " ");
}

export function preferLonger(left: string | null, right: string | null): string | null {
  if (!left) return right;
  if (!right) return left;
  return right.trim().length > left.trim().length ? right.trim() : left.trim();
}
