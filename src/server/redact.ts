export function redactSecrets(message: string, secrets: Array<string | undefined | null>): string {
  let out = message;
  for (const secret of secrets) {
    if (secret && secret.length >= 6) out = out.split(secret).join("[redacted]");
  }
  out = out.replace(/([?&]key=)[^&\s"']+/gi, "$1[redacted]");
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, "$1[redacted]");
  out = out.replace(/\bsk-[A-Za-z0-9_\-]{8,}\b/g, "[redacted]");
  return out;
}
