import { useEffect, useState } from "react";
import { api, AuthError } from "./api";
import { LeadsPage } from "./LeadsPage";
import { LoginPage } from "./LoginPage";
import { SourcesPage } from "./SourcesPage";

export function App() {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const path = window.location.pathname;

  useEffect(() => {
    api("/api/me")
      .then(() => setSignedIn(true))
      .catch((err: unknown) => {
        if (err instanceof AuthError) setSignedIn(false);
      })
      .finally(() => setReady(true));
  }, []);

  if (!ready) {
    return <main className="min-h-screen bg-paper text-ink grid place-items-center">Loading…</main>;
  }
  if (!signedIn) return <LoginPage onSuccess={() => setSignedIn(true)} />;

  return (
    <div className="min-h-screen bg-paper text-ink font-sans">
      <header className="bg-pine text-paper">
        <div className="max-w-6xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-3">
          <a href="/leads" className="no-underline text-paper">
            <p className="text-[11px] tracking-[0.22em] uppercase text-paper/70">Grant and King counties</p>
            <h1 className="font-serif text-2xl leading-none">County leads</h1>
          </a>
          <nav className="flex items-center gap-2 text-sm">
            <a className={`px-3 py-1.5 rounded-full ${path.startsWith("/sources") ? "text-paper/90" : "bg-paper text-pine"}`} href="/leads">Leads</a>
            <a className={`px-3 py-1.5 rounded-full ${path.startsWith("/sources") ? "bg-paper text-pine" : "text-paper/90"}`} href="/sources">Sources</a>
            <button
              type="button"
              className="px-3 py-1.5 rounded-full border border-paper/40"
              onClick={() => {
                void api("/api/logout", { method: "POST" }).finally(() => setSignedIn(false));
              }}
            >
              Log out
            </button>
          </nav>
        </div>
      </header>
      {path.startsWith("/sources") ? <SourcesPage /> : <LeadsPage />}
    </div>
  );
}
