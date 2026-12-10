import { useEffect, useMemo, useState } from "react";
import type { ColumnMapping } from "../shared/types.js";
import { GEOCODE_HINT } from "../shared/propertyType.js";
import { ACCURACY_NOTE } from "../shared/types.js";
import { api, type Estimate, type Job, type UploadSummary } from "./api.js";
import { count, money, statusLabel, when } from "./format.js";

const FIELDS: { key: keyof ColumnMapping; label: string; hint: string }[] = [
  { key: "fullAddress", label: "Full address", hint: "Single column with the whole address" },
  { key: "address", label: "Property address", hint: "Street line, matched by header name" },
  { key: "city", label: "City", hint: "Optional if the street line is complete" },
  { key: "state", label: "State", hint: "" },
  { key: "zip", label: "ZIP", hint: "" },
  { key: "latitude", label: "Latitude", hint: "Aims the photos at the house" },
  { key: "longitude", label: "Longitude", hint: "Pair with latitude" },
  { key: "apn", label: "APN / parcel", hint: "Shown in the table, not sent for imagery" },
  { key: "mailing", label: "Mailing address", hint: "Kept with the original columns" },
  { key: "rowId", label: "Row ID", hint: "Blank cells get a new stable ID" },
];

const emptyMapping = (): ColumnMapping => ({
  address: null,
  city: null,
  state: null,
  zip: null,
  latitude: null,
  longitude: null,
  apn: null,
  mailing: null,
  fullAddress: null,
  rowId: null,
});

export function Dashboard() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [upload, setUpload] = useState<UploadSummary | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>(emptyMapping());
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [estimateKey, setEstimateKey] = useState("");
  const [cap, setCap] = useState("");
  const [capTouched, setCapTouched] = useState(false);
  const [concurrency, setConcurrency] = useState(3);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [over, setOver] = useState(false);
  const [hideGeocodeHint, setHideGeocodeHint] = useState(
    () => window.localStorage.getItem("distress-geocode-hint") === "1",
  );

  const mappingKey = useMemo(() => JSON.stringify(mapping), [mapping]);
  const mappingReady = Boolean(mapping.address || mapping.fullAddress);

  useEffect(() => {
    let stop = false;
    async function load() {
      try {
        const data = await api.jobs();
        if (!stop) setJobs(data.jobs);
      } catch (err) {
        if (!stop) setError(err instanceof Error ? err.message : "Could not load runs.");
      }
    }
    void load();
    const timer = setInterval(() => void load(), 4000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!upload || !mappingReady) {
      setEstimate(null);
      return;
    }
    let stop = false;
    const timer = setTimeout(() => {
      api.estimate(upload.id, mapping)
        .then((next) => {
          if (stop) return;
          setEstimate(next);
          setEstimateKey(mappingKey);
          if (!capTouched) setCap(next.estimatedUsd.toFixed(2));
        })
        .catch((err) => {
          if (!stop) setError(err instanceof Error ? err.message : "Could not estimate cost.");
        });
    }, 250);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [upload, mapping, mappingKey, mappingReady, capTouched]);

  async function takeFile(file: File | undefined) {
    if (!file) return;
    setError("");
    setBusy("Reading the file…");
    setEstimate(null);
    setCapTouched(false);
    try {
      const summary = await api.upload(file);
      setUpload(summary);
      setMapping(summary.mapping);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy("");
    }
  }

  async function start() {
    if (!upload || !estimate) return;
    const maxSpendUsd = Number(cap);
    if (!Number.isFinite(maxSpendUsd) || maxSpendUsd < 0) {
      setError("Enter a max spend of zero or more.");
      return;
    }
    setBusy("Starting…");
    setError("");
    try {
      const { job } = await api.createJob({ uploadId: upload.id, mapping, maxSpendUsd, concurrency });
      window.location.hash = `#/jobs/${job.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start.");
    } finally {
      setBusy("");
    }
  }

  return (
    <main className="wrap stack">
      <section className="card panel">
        <h1>Rank a list</h1>
        <p className="lede">
          Drop a PropStream CSV or Excel export. Columns are matched by header name, every original column is kept, and a stable row ID is added so a ranked file can be matched back later.
        </p>
        <label
          className={`dropzone ${over ? "over" : ""}`}
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            void takeFile(event.dataTransfer.files[0]);
          }}
        >
          <input
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => {
              void takeFile(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <strong>{busy && !upload ? busy : "Drop the export here"}</strong>
          <span>CSV or XLSX, including large files</span>
        </label>
        {error ? <p className="form-error">{error}</p> : null}
      </section>

      {upload ? (
        <section className="card panel">
          <div className="title-row">
            <h2>{upload.filename}</h2>
            <span className="pill">{count(upload.rowCount)} rows</span>
          </div>
          {upload.rowIdWarning ? <p className="banner warn">{upload.rowIdWarning}</p> : null}
          <div className="map-grid">
            {FIELDS.map((field) => (
              <label key={field.key}>
                {field.label}
                <span className="hint">{field.hint || "\u00a0"}</span>
                <select
                  value={mapping[field.key] ?? ""}
                  onChange={(event) =>
                    setMapping((current) => ({ ...current, [field.key]: event.target.value || null }))
                  }
                >
                  <option value="">Not mapped</option>
                  {upload.headers.map((header) => (
                    <option key={header} value={header}>{header}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {!mappingReady ? <p className="banner warn">Map a property address column or a full-address column.</p> : null}
          {mappingReady && (!mapping.latitude || !mapping.longitude) && !hideGeocodeHint ? (
            <p className="banner warn">
              {GEOCODE_HINT}{" "}
              <button
                className="texty"
                type="button"
                onClick={() => {
                  window.localStorage.setItem("distress-geocode-hint", "1");
                  setHideGeocodeHint(true);
                }}
              >
                Dismiss
              </button>
            </p>
          ) : null}
          {upload.sample.length > 0 ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {Object.keys(upload.sample[0] ?? {}).slice(0, 6).map((header) => <th key={header}>{header}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {upload.sample.slice(0, 5).map((row, index) => (
                    <tr key={index}>
                      {Object.keys(upload.sample[0] ?? {}).slice(0, 6).map((header) => (
                        <td key={header}>{row[header]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {estimate && estimateKey === mappingKey ? (
            <>
              <div className="stats">
                <div className="stat"><span>To score</span><b>{count(estimate.billable)}</b></div>
                <div className="stat"><span>Cached</span><b>{count(estimate.cached)}</b></div>
                <div className="stat"><span>Missing address</span><b>{count(estimate.missingAddress)}</b></div>
                <div className="stat"><span>Estimated cost</span><b>{money(estimate.estimatedUsd)}</b></div>
              </div>
              <p className="lede">
                Street View {money(estimate.breakdown.streetViewUsd)} · satellite {money(estimate.breakdown.satelliteUsd)} · GPT-4o {money(estimate.breakdown.gptUsd)} · geocoding {money(estimate.breakdown.geocodeUsd)} · coverage checks {money(estimate.breakdown.metadataUsd)}. {estimate.reference}
              </p>
              <div className="row-actions">
                <label>
                  Max spend
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={cap}
                    onChange={(event) => {
                      setCapTouched(true);
                      setCap(event.target.value);
                    }}
                  />
                </label>
                <label>
                  Concurrency
                  <select value={concurrency} onChange={(event) => setConcurrency(Number(event.target.value))}>
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <button className="primary" type="button" disabled={Boolean(busy)} onClick={() => void start()}>
                  {busy || "Start ranking"}
                </button>
              </div>
              <p className="accuracy">{ACCURACY_NOTE}</p>
            </>
          ) : mappingReady ? <p className="lede">Calculating the estimate…</p> : null}
        </section>
      ) : null}

      <section className="stack">
        <h2>Past runs</h2>
        {jobs.length === 0 ? <p className="empty">No runs yet. Upload a PropStream export to start.</p> : (
          <div className="runs">
            {jobs.map((job) => (
              <a className="card run" key={job.id} href={`#/jobs/${job.id}`}>
                <div>
                  <strong>{job.filename}</strong>
                  <div className="sub">{when(job.createdAt)} · {count(job.doneCount + job.errorCount)} / {count(job.total)}</div>
                </div>
                <span className={`pill ${job.status}`}>{statusLabel(job.status, job.pauseReason)}</span>
                <span>{money(job.spendUsd)} / {money(job.maxSpendUsd)}</span>
                <span>Open</span>
              </a>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
