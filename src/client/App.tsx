import { useEffect, useState } from "react";
import { api, setUnauthorizedHandler } from "./api.js";
import { Dashboard } from "./Dashboard.js";
import { JobPage } from "./JobPage.js";
import { Login } from "./Login.js";

export function App() {
  const [auth, setAuth] = useState<"loading" | "in" | "out">("loading");
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => {
    setUnauthorizedHandler(() => setAuth("out"));
    api.me().then(() => setAuth("in")).catch(() => setAuth("out"));
    const onHash = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  if (auth === "loading") return <div className="boot">Loading…</div>;
  if (auth === "out") return <Login onSuccess={() => setAuth("in")} />;

  const match = hash.match(/^#\/jobs\/([0-9a-f-]{36})$/i);
  return (
    <>
      <header className="topbar">
        <button className="brand" type="button" onClick={() => { window.location.hash = ""; }}>
          <span className="mark">DR</span>
          <span className="brand-text">
            <strong>Distress Rank</strong>
            <span className="subline">Renton · Moses Lake</span>
          </span>
        </button>
        <button
          className="ghost"
          type="button"
          onClick={() => {
            void api.logout().finally(() => {
              window.location.hash = "";
              setAuth("out");
            });
          }}
        >
          Sign out
        </button>
      </header>
      {match ? <JobPage id={match[1] ?? ""} /> : <Dashboard />}
    </>
  );
}
