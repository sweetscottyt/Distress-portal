import { useEffect, useState } from "react";
import { ACCURACY_NOTE } from "../shared/types.js";
import { api, type Job, type ResultRow, type RowQuery } from "./api.js";
import { count, flagLabel, money, sourceLabel, statusLabel } from "./format.js";

type SortKey = NonNullable<RowQuery["sort"]>;

export function JobPage({ id }: { id: string }) {
  const [job, setJob] = useState<Job | null>(null);
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortKey>("score");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [minScore, setMinScore] = useState("");
  const [maxScore, setMaxScore] = useState("");
  const [confidence, setConfidence] = useState("");
  const [imageSource, setImageSource] = useState("");
  const [q, setQ] = useState("");
  const [sfr, setSfr] = useState<NonNullable<RowQuery["sfr"]>>("single_family");
  const [hideGeocodeNotice, setHideGeocodeNotice] = useState(
    () => window.localStorage.getItem("distress-geocode-denied") === "1",
  );
  const [error, setError] = useState("");
  const [cap, setCap] = useState("");
  const [active, setActive] = useState<ResultRow | null>(null);
  const [rev, setRev] = useState(0);
  const pageSize = 25;

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function tick() {
      try {
        const next = await api.job(id);
        if (stop) return;
        setJob(next.job);
        setCap((current) => (current === "" ? String(next.job.maxSpendUsd) : current));
        const listed = await api.rows(id, { page, pageSize, sort, dir, minScore, maxScore, confidence, imageSource, q, sfr });
        if (stop) return;
        setRows(listed.rows);
        setTotal(listed.total);
        if (next.job.status === "running") timer = setTimeout(() => void tick(), 1500);
      } catch (err) {
        if (!stop) setError(err instanceof Error ? err.message : "Could not load this run.");
      }
    }
    void tick();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [id, page, sort, dir, minScore, maxScore, confidence, imageSource, q, sfr, rev]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setActive(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function toggleSort(key: SortKey) {
    setPage(1);
    if (sort === key) setDir((current) => (current === "asc" ? "desc" : "asc"));
    else {
      setSort(key);
      setDir(key === "address" || key === "row" ? "asc" : "desc");
    }
  }

  if (!job) {
    return <main className="wrap">{error ? <p className="form-error">{error}</p> : <p className="boot">Loading run…</p>}</main>;
  }

  const processed = job.doneCount + job.errorCount;
  const pct = job.total ? Math.min(100, Math.round((processed / job.total) * 100)) : 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <main className="wrap stack">
      <section className="card panel">
        <div className="title-row">
          <h1>{job.filename}</h1>
          <span className={`pill ${job.status}`}>{statusLabel(job.status, job.pauseReason)}</span>
        </div>
        <div className="progress" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} role="progressbar">
          <i style={{ width: `${pct}%` }} />
        </div>
        <p aria-live="polite">{count(processed)} of {count(job.total)} processed · {money(job.spendUsd)} spent of {money(job.maxSpendUsd)} cap</p>
        <div className="stats">
          <div className="stat"><span>Scored</span><b>{count(job.doneCount)}</b></div>
          <div className="stat"><span>From cache</span><b>{count(job.cacheCount)}</b></div>
          <div className="stat"><span>Errors</span><b>{count(job.errorCount)}</b></div>
          <div className="stat"><span>Spend</span><b>{money(job.spendUsd)}</b></div>
        </div>
        {job.error ? <p className="banner bad">{job.error}</p> : null}
        {job.geocodeNotice && !hideGeocodeNotice ? (
          <p className="banner warn">
            {job.geocodeNotice}{" "}
            <button
              className="texty"
              type="button"
              onClick={() => {
                window.localStorage.setItem("distress-geocode-denied", "1");
                setHideGeocodeNotice(true);
              }}
            >
              Dismiss
            </button>
          </p>
        ) : null}
        {job.pauseReason === "cap" ? (
          <p className="banner warn">Spend cap reached. Rows already scored are saved. Raise the cap and resume to continue.</p>
        ) : null}
        <p className="accuracy">{ACCURACY_NOTE}</p>
        <div className="row-actions">
          <a className="ghost" href={`/api/jobs/${job.id}/export.csv`}>Download CSV</a>
          <a className="ghost" href={`/api/jobs/${job.id}/export.xlsx`}>Download XLSX</a>
          {job.status === "running" ? (
            <button className="ghost" type="button" onClick={() => void api.pause(id).then(() => setRev((n) => n + 1))}>Pause</button>
          ) : null}
          {job.status === "paused" || job.status === "failed" ? (
            <>
              <label>
                Max spend
                <input type="number" min="0" step="0.01" value={cap} onChange={(event) => setCap(event.target.value)} />
              </label>
              <button
                className="primary"
                type="button"
                onClick={() => void api.resume(id, Number(cap)).then(() => setRev((n) => n + 1))}
              >
                Resume
              </button>
            </>
          ) : null}
          {job.status === "running" || job.status === "paused" ? (
            <button className="texty" type="button" onClick={() => void api.cancel(id).then(() => setRev((n) => n + 1))}>Cancel</button>
          ) : null}
        </div>
      </section>

      <section className="card panel">
        <div className="filters">
          <label>Min score<input type="number" min="1" max="10" step="0.1" value={minScore} onChange={(event) => { setPage(1); setMinScore(event.target.value); }} /></label>
          <label>Max score<input type="number" min="1" max="10" step="0.1" value={maxScore} onChange={(event) => { setPage(1); setMaxScore(event.target.value); }} /></label>
          <label>
            Confidence
            <select value={confidence} onChange={(event) => { setPage(1); setConfidence(event.target.value); }}>
              <option value="">Any</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
          <label>
            Property
            <select value={sfr} onChange={(event) => { setPage(1); setSfr(event.target.value as NonNullable<RowQuery["sfr"]>); }}>
              <option value="single_family">Single-family only</option>
              <option value="all">All properties</option>
              <option value="not_single_family">Not single-family</option>
              <option value="not_visible">Not visible</option>
            </select>
          </label>
          <label>
            Imagery
            <select value={imageSource} onChange={(event) => { setPage(1); setImageSource(event.target.value); }}>
              <option value="">Any</option>
              <option value="streetview+satellite">Street + satellite</option>
              <option value="satellite-only">Satellite only</option>
              <option value="streetview-only">Street view only</option>
              <option value="none">None</option>
            </select>
          </label>
          <label>Search<input value={q} placeholder="Address, APN, or row ID" onChange={(event) => { setPage(1); setQ(event.target.value); }} /></label>
        </div>
        {sfr === "single_family" ? (
          <p className="sub">Not single-family and not-visible rows are hidden here. They stay in the download, flagged in distress_sfr_flag.</p>
        ) : null}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th><button type="button" onClick={() => toggleSort("score")}>Score</button></th>
                <th><button type="button" onClick={() => toggleSort("address")}>Address</button></th>
                <th><button type="button" onClick={() => toggleSort("confidence")}>Confidence</button></th>
                <th>Imagery</th>
                <th>Photos</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={6}>No rows match these filters.</td></tr>
              ) : rows.map((row) => (
                <tr key={row.id}>
                  <td><Score score={row.score} /></td>
                  <td>
                    <div className="addr">{row.displayAddress || "—"}</div>
                    <div className="sub">{row.apn ? `APN ${row.apn} · ` : ""}{row.distressRowId}</div>
                    {row.error ? <div className="sub">{row.error}</div> : null}
                  </td>
                  <td>
                    {row.confidence || "—"}
                    {row.vacantSigns ? <div className="tag">Vacant signs</div> : null}
                    {flagLabel(row.sfrFlag) ? <div className="tag">{flagLabel(row.sfrFlag)}</div> : null}
                  </td>
                  <td>{sourceLabel(row.imageSource)}{row.fromCache ? <div className="sub">Cached</div> : null}</td>
                  <td>
                    <div className="thumbs">
                      <Thumb row={row} kind="street" onOpen={() => setActive(row)} />
                      <Thumb row={row} kind="sat" onOpen={() => setActive(row)} />
                    </div>
                  </td>
                  <td>{row.reasons[0] || row.roof || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="pager">
          <button className="ghost" type="button" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>Previous</button>
          <span>Page {page} of {pages}</span>
          <button className="ghost" type="button" disabled={page >= pages} onClick={() => setPage((n) => n + 1)}>Next</button>
        </div>
      </section>

      {active ? (
        <div className="lightbox" onClick={() => setActive(null)}>
          <div className="lightbox-card" role="dialog" aria-modal="true" aria-label="Property photos" onClick={(event) => event.stopPropagation()}>
            <div className="title-row">
              <h2>{active.displayAddress || "Property"}</h2>
              <button className="ghost" type="button" onClick={() => setActive(null)}>Close</button>
            </div>
            <Score score={active.score} />
            <div className="shots">
              <figure>
                {active.streetviewUrl ? <img src={active.streetviewUrl} alt="Street view of the property" /> : <div className="ph">No street view</div>}
                <figcaption>Street view</figcaption>
              </figure>
              <figure>
                {active.satelliteUrl ? <img src={active.satelliteUrl} alt="Satellite view of the property" /> : <div className="ph">No satellite image</div>}
                <figcaption>Satellite</figcaption>
              </figure>
            </div>
            <div className="notes">
              <div><span>Confidence. </span>{active.confidence || "—"}</div>
              <div><span>Roof. </span>{active.roof || "—"}</div>
              <div><span>Exterior. </span>{active.exterior || "—"}</div>
              <div><span>Yard. </span>{active.yard || "—"}</div>
              <div><span>Vacant signs. </span>{active.vacantSigns == null ? "—" : active.vacantSigns ? "Yes" : "No"}</div>
              {active.reasons.length > 0 ? <ul>{active.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul> : null}
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

function Score({ score }: { score: number | null }) {
  if (score == null) return <span className="score none">—</span>;
  const tone = score >= 8 ? "hot" : score >= 6 ? "warm" : score >= 4 ? "mid" : "cool";
  return (
    <span className={`score ${tone}`}>
      <b>{score.toFixed(1)}</b>
      <i style={{ width: `${score * 10}%` }} />
    </span>
  );
}

function Thumb({ row, kind, onOpen }: { row: ResultRow; kind: "street" | "sat"; onOpen: () => void }) {
  const url = kind === "street" ? row.streetviewUrl : row.satelliteUrl;
  if (!url) return <span className="ph">{kind === "street" ? "No SV" : "No sat"}</span>;
  return (
    <button type="button" onClick={onOpen} aria-label={kind === "street" ? "Enlarge street view" : "Enlarge satellite"}>
      <img src={url} alt="" />
    </button>
  );
}
