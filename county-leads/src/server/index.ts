import cron from "node-cron";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { Database } from "./db.js";
import { loadEnvFile } from "./envFile.js";
import { PoliteHttp } from "./http.js";
import { LeadRunner } from "./runner.js";
import { safeError } from "../shared/httpUrl.js";

loadEnvFile();

let config;
try {
  config = loadConfig(process.env);
} catch (err) {
  console.error(safeError(err));
  process.exit(1);
}

const db = await Database.connect(config.databaseUrl);
const http = new PoliteHttp(config.scraperApiKey);
const runner = new LeadRunner(db, http);
const app = createApp({ config, db, runner });

cron.schedule("0 6 * * *", () => {
  if (runner.getState().running) {
    console.error("[cron] skip, a run is already in progress");
    return;
  }
  void runner.run("due").catch((err) => {
    console.error(`[cron] ${safeError(err)}`);
  });
}, { timezone: "America/Los_Angeles" });

const server = app.listen(config.port, "0.0.0.0", () => {
  console.log(`listening on ${config.port}`);
  console.log("postgres configured");
  console.log(`scraperapi key ${config.scraperApiKey ? "set" : "not set"}`);
  console.log(`bright data key ${config.brightDataApiKey ? "set" : "not set"} (unused)`);
});

function shutdown(signal: string): void {
  console.log(`received ${signal}, stopping`);
  server.close(() => {
    void db.close().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 8000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
