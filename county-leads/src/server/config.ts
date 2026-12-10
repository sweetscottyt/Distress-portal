export interface AppConfig {
  databaseUrl: string;
  dashboardPassword: string;
  sessionSecret: string;
  scraperApiKey: string | null;
  brightDataApiKey: string | null;
  port: number;
  nodeEnv: string;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value || !value.trim()) throw new Error(`${name} is required`);
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const databaseUrl = required(env, "DATABASE_URL").trim();
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL must be a postgres URL");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must be a postgres URL");
  }
  const portRaw = env.PORT?.trim() ?? "";
  const port = Number(portRaw);
  if (!portRaw || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer from 1 to 65535");
  }
  const sessionSecret = required(env, "SESSION_SECRET");
  if (sessionSecret.length < 16) throw new Error("SESSION_SECRET must be at least 16 characters");
  const scraper = env.SCRAPERAPI_KEY?.trim() || null;
  const bright = env.BRIGHTDATA_API_KEY?.trim() || null;
  return {
    databaseUrl,
    dashboardPassword: required(env, "DASHBOARD_PASSWORD"),
    sessionSecret,
    scraperApiKey: scraper,
    brightDataApiKey: bright,
    port,
    nodeEnv: env.NODE_ENV?.trim() || "development",
  };
}
