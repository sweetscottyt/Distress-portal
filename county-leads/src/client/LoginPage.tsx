import { FormEvent, useState } from "react";
import { api } from "./api";

export function LoginPage({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/login", { method: "POST", body: JSON.stringify({ password }) });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-paper text-ink grid place-items-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-card border border-pine/15 rounded-2xl p-6 shadow-sm">
        <p className="text-[11px] tracking-[0.22em] uppercase text-pine2">Private dashboard</p>
        <h1 className="font-serif text-3xl mt-1">County leads</h1>
        <p className="text-sm text-ink/70 mt-2">Renton, King County, and Grant County public-record leads.</p>
        <label className="block mt-5 text-sm font-medium" htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-1 w-full rounded-lg border border-pine/20 bg-white px-3 py-2"
          required
        />
        {error ? <p className="mt-3 text-sm text-rust">{error}</p> : null}
        <button type="submit" disabled={busy} className="mt-4 w-full rounded-lg bg-pine text-paper py-2 font-medium disabled:opacity-60">
          {busy ? "Checking…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
