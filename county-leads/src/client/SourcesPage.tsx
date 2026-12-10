import { useEffect, useState } from "react";
import { api, type SourcesResponse } from "./api";

const SOURCE_IDS = ["all", "renton_code", "king_tax", "grant_eagleweb", "grant_herald", "grant_sheriff", "grant_tax_title"];

function when(value: string | null | undefined): string {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function statusLabel(status: string | null | undefined): { text: string; className: string } {
  if (status === "success") return { text: "Success", className: "bg-pine text-paper" };
  if (status === "success_zero") return { text: "Completed, 0 rows", className: "bg-mustard text-paper" };
  if (status === "failed") return { text: "Failed", className: "bg-rust text-paper" };
  return { text: "Never run", className: "bg-ink/20 text-ink" };
}

export function SourcesPage() {
  const [data, setData] = useState<SourcesResponse | null>(null);
  const [error, setError] = useState("");
  const [source, setSource] = useState("all");
  const [message, setMessage] = useState("");

  async function load() {
    const next = await api<SourcesResponse>("/api/sources");
    setData(next);
    return next;
  }

  useEffect(() => {
    load().catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load sources."));
  }, []);

  useEffect(() => {
    if (!data?.running.running) return;
    const timer = setInterval(() => {
      load().catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [data?.running.running]);

  async function runNow() {
    setMessage("");
    setError("");
    try {
      await api("/api/run", { method: "POST", body: JSON.stringify({ source }) });
      setMessage("Run started. This page refreshes until it finishes.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the run.");
    }
  }

  return (
    <main className="max-w-6xl mx-auto px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div>
          <h2 className="font-serif text-3xl">Sources</h2>
          <p className="text-sm text-ink/70 mt-1">Daily at 6:00 AM Pacific. Weekly and monthly sources run when they are due. A real zero is not a failure.</p>
        </div>
        <div className="flex gap-2 items-center">
          <select value={source} onChange={(event) => setSource(event.target.value)} className="rounded-lg border border-pine/20 bg-white px-2 py-2 text-sm">
            {SOURCE_IDS.map((id) => <option key={id} value={id}>{id === "all" ? "All sources" : id}</option>)}
          </select>
          <button type="button" onClick={() => void runNow()} disabled={data?.running.running} className="rounded-lg bg-pine text-paper px-3 py-2 text-sm disabled:opacity-60">
            {data?.running.running ? "Running…" : "Run now"}
          </button>
        </div>
      </div>
      {message ? <p className="text-sm mb-3">{message}</p> : null}
      {error ? <p className="text-sm text-rust mb-3">{error}</p> : null}
      {data?.running.results ? (
        <ul className="mb-4 text-sm bg-card border border-pine/10 rounded-xl p-3">
          {data.running.results.map((result) => (
            <li key={result.source}>{result.label}: {result.status}, {result.rows_found} found, {result.rows_new} new{result.error ? ` — ${result.error}` : ""}</li>
          ))}
        </ul>
      ) : null}

      <div className="overflow-x-auto border border-pine/10 rounded-2xl bg-card">
        <table className="min-w-[860px] w-full text-sm">
          <thead className="bg-pine/5 text-left">
            <tr>
              {["Source", "Cadence", "Last run", "Last success", "Rows", "New", "Last error", "Parse failures, 7d"].map((heading) => (
                <th key={heading} className="px-3 py-2 font-medium">{heading}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data?.sources.map((sourceRow) => {
              const badge = statusLabel(sourceRow.last_run?.status);
              return (
                <tr key={sourceRow.id} className="border-t border-pine/10 align-top">
                  <td className="px-3 py-2">
                    <div className="font-medium">{sourceRow.label}</div>
                    <div className="text-ink/60">{sourceRow.county} · {sourceRow.lead_type}</div>
                  </td>
                  <td className="px-3 py-2 capitalize">{sourceRow.cadence}</td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${badge.className}`}>{badge.text}</span>
                    <div className="text-ink/60 mt-1 whitespace-nowrap">{when(sourceRow.last_run?.finished_at)}</div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{when(sourceRow.last_success?.finished_at)}</td>
                  <td className="px-3 py-2">{sourceRow.last_run?.rows_found ?? "—"}</td>
                  <td className="px-3 py-2">{sourceRow.last_run?.rows_new ?? "—"}</td>
                  <td className="px-3 py-2 max-w-[240px]">{sourceRow.last_error?.error || "—"}</td>
                  <td className="px-3 py-2">{sourceRow.raw_failures_7d}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section className="mt-6">
        <h3 className="font-serif text-2xl">Not covered</h3>
        <p className="text-sm text-ink/70 mt-1 mb-3">These are listed so a missing feed is not mistaken for a zero-row run. None of them are scraped, and none of them are relabeled as another lead type.</p>
        <ul className="space-y-2">
          {data?.not_covered.map((item) => (
            <li key={item.id} className="bg-card border border-pine/10 rounded-xl p-3">
              <p className="font-medium">{item.label}</p>
              <p className="text-sm text-ink/80 mt-1">{item.reason}</p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
