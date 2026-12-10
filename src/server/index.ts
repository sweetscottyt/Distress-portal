import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db.js";
import { loadEnvFile } from "./envFile.js";
import { JobRunner } from "./runner.js";

loadEnvFile();

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(err instanceof Error ? err.message : "Invalid configuration.");
  process.exit(1);
}

if (config.sessionSecretWasGenerated) {
  console.warn("SESSION_SECRET is not set. Using an insecure development secret. Set SESSION_SECRET before deploying.");
}

const db = openDatabase(config.dataDir);
const runner = new JobRunner(db, config);
runner.recover();
const app = createApp({ config, db, runner });
const server = app.listen(config.port, "0.0.0.0", () => {
  console.log(`listening on ${config.port}`);
  console.log(`data directory ${config.dataDir}`);
  console.log(`google maps key ${config.googleKey ? "set" : "missing"}`);
  console.log(`openai key ${config.openaiKey ? "set" : "missing"}`);
});
server.requestTimeout = 0;
server.headersTimeout = 0;
server.timeout = 0;

function shutdown(signal: string): void {
  console.log(`received ${signal}, stopping new work`);
  runner.shutdown();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 8000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
