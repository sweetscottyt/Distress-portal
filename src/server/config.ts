import path from "node:path";

export type AppConfig = {
  nodeEnv: string;
  port: number;
  dataDir: string;
  googleKey: string;
  openaiKey: string;
  password: string;
  sessionSecret: string;
  sessionSecretWasGenerated: boolean;
  publicBaseUrl: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV || "development";
  const sessionSecret = env.SESSION_SECRET || "";
  if (nodeEnv === "production" && !sessionSecret) {
    throw new Error("SESSION_SECRET is required in production.");
  }
  if (!env.PORTAL_PASSWORD) {
    throw new Error("PORTAL_PASSWORD is required.");
  }
  const port = Number(env.PORT || 3000);
  if (!Number.isFinite(port) || port <= 0) {
    throw new Error("PORT must be a positive number.");
  }
  return {
    nodeEnv,
    port,
    dataDir: path.resolve(env.DATA_DIR || "./data"),
    googleKey: env.GOOGLE_MAPS_API_KEY || "",
    openaiKey: env.OPENAI_API_KEY || "",
    password: env.PORTAL_PASSWORD,
    sessionSecret: sessionSecret || "dev-insecure-session-secret",
    sessionSecretWasGenerated: !sessionSecret,
    publicBaseUrl: (env.PUBLIC_BASE_URL || "").replace(/\/$/, ""),
  };
}
