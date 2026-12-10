import { Fragment, FormEvent, useEffect, useState, type ReactNode } from "react";
import { api, type LeadRow, type LeadsResponse } from "./api";

function money(cents: number | null): string {
  if (cents == null) return "—";
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100).toLocaleString("en-US")}.${String(abs % 100).padStart(2, "0")}`;
}

function labelType(value: string): string {
  if (value === "code_violation") return "Code violation";
  if (value === "tax_delinquent") return "Tax delinquent";
  if (value === "pre_foreclosure") return "Pre-foreclosure";
  return value;
}

function amountNote(row: LeadRow): string {
  if (row.origin_source === "king_tax") return "unpaid balance, derived";
  if (row.origin_source === "grant_tax_title") return "assessed value";
  return "";
}

export function LeadsPage() {
  const params = new URLSearchParams(window.location.search);
  const [data, setData] = useState<LeadsResponse | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const search = window.location.search;
    api<LeadsResponse>(`/api/leads${search}`)
      .then(setData)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load leads."));
  }, []);

  function onFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    for (const [key, value] of form.entries()) {
      if (typeof value === "string" && value && value !== "all") next.set(key, value);
    }
    if (form.get("hot") === "1") next.set("hot", "1");
    window.location.search = next.toString();
  }

  const exportHref = `/api/leads/export${window.location.search}`;
  const page = Number(params.get("offset") || "0");
  const limit = data?.limit ?? 50;

  return (
    <main className="max-w-6xl mx-auto px-4 py-6">
      <section className="bg-card border border-pine/10 rounded-2xl p-4 mb-4">
        <h2 className="font-serif text-xl">Score in Distress Portal</h2>
        <p className="text-sm text-ink/80 mt-1 max-w-3xl">
          Export this CSV and upload it to the Distress Portal. That app reads Address, City, State, ZIP, and APN, keeps every column including lead_id, and adds a distress score from street-level and satellite photos. Rows without a street address can be uploaded, and they cannot be scored until an address is filled in.
        </p>
      </section>

      <form onSubmit={onFilter} className="grid grid-cols-2 md:grid-cols-6 gap-2 mb-4 items-end">
        <Field label="County" name="county" defaultValue={params.get("county") || "all"}>
          <option value="all">All</option>
          <option value="King">King</option>
          <option value="Grant">Grant</option>
        </Field>
        <Field label="City" name="city" defaultValue={params.get("city") || "all"}>
          <option value="all">All</option>
          <option value="__blank__">No city</option>
          {(data?.facets.cities ?? []).map((city) => <option key={city} value={city}>{city}</option>)}
        </Field>
        <Field label="Lead type" name="lead_type" defaultValue={params.get("lead_type") || "all"}>
          <option value="all">All</option>
          <option value="code_violation">Code violation</option>
          <option value="tax_delinquent">Tax delinquent</option>
          <option value="pre_foreclosure">Pre-foreclosure</option>
        </Field>
        <label className="text-sm">From
          <input className="mt-1 w-full rounded-lg border border-pine/20 px-2 py-2 bg-white" type="date" name="from" defaultValue={params.get("from") || ""} />
        </label>
        <label className="text-sm">To
          <input className="mt-1 w-full rounded-lg border border-pine/20 px-2 py-2 bg-white" type="date" name="to" defaultValue={params.get("to") || ""} />
        </label>
        <div className="flex gap-2">
          <label className="text-sm flex items-center gap-2 px-2">
            <input type="checkbox" name="hot" value="1" defaultChecked={params.get("hot") === "1"} />
            Hot only
          </label>
          <button className="rounded-lg bg-pine text-paper px-3 py-2 text-sm" type="submit">Filter</button>
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-sm">
        <p>
          {data ? `${data.total.toLocaleString()} leads · ${data.hot.toLocaleString()} hot · ${data.new_today.toLocaleString()} new today` : "Loading leads…"}
          {data?.truncated ? " · list truncated at 20,000" : ""}
        </p>
        <a className="rounded-lg border border-pine/30 px-3 py-1.5" href={exportHref}>Export CSV</a>
      </div>
      {error ? <p className="text-rust text-sm mb-3">{error}</p> : null}

      <div className="overflow-x-auto border border-pine/10 rounded-2xl bg-card">
        <table className="min-w-[920px] w-full text-sm">
          <thead className="bg-pine/5 text-left">
            <tr>
              {["", "Place", "Type", "Address", "Parcel", "Case / doc", "Date", "Amount", "Score"].map((heading) => (
                <th key={heading} className="px-3 py-2 font-medium">{heading}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data?.rows.map((row) => (
              <Fragment key={row.stable_id}>
                <tr className="border-t border-pine/10 align-top cursor-pointer" onClick={() => setOpen(open === row.stable_id ? null : row.stable_id)}>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {row.new_today ? <span className="mr-1 rounded-full bg-pine text-paper px-2 py-0.5 text-xs">New</span> : null}
                    {row.hot ? <span className="rounded-full bg-rust text-paper px-2 py-0.5 text-xs">Hot</span> : null}
                  </td>
                  <td className="px-3 py-2">{row.county}<div className="text-ink/60">{row.city || "No city"}</div></td>
                  <td className="px-3 py-2">
                    {labelType(row.lead_type)}
                    {row.derived ? <div className="text-mustard text-xs">Derived</div> : null}
                  </td>
                  <td className="px-3 py-2">{row.property_address || <span className="italic text-ink/50">Address unknown</span>}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{row.parcel_number || "—"}</td>
                  <td className="px-3 py-2 max-w-[180px]">{row.case_or_doc_number || "—"}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{row.filing_or_sale_date || "—"}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{money(row.amount_cents)}<div className="text-xs text-ink/50">{amountNote(row)}</div></td>
                  <td className="px-3 py-2">{row.stacked_score}</td>
                </tr>
                {open === row.stable_id ? (
                  <tr className="bg-paper/60">
                    <td colSpan={9} className="px-3 py-3 text-sm">
                      <p><span className="font-medium">Owner.</span> {row.owner_name || "Not on the source"}</p>
                      <p className="mt-1"><span className="font-medium">Sources.</span> {row.source_names}</p>
                      <p className="mt-1"><span className="font-medium">Lead id.</span> {row.stable_id}</p>
                      {row.notes ? <p className="mt-1">{row.notes}</p> : null}
                      <p className="mt-1"><a className="underline" href={row.source_url} target="_blank" rel="noreferrer">Source record</a></p>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
            {data && data.rows.length === 0 ? (
              <tr><td colSpan={9} className="px-3 py-8 text-center text-ink/60">No leads match these filters.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {data && data.total > limit ? (
        <div className="flex gap-2 mt-3 text-sm">
          {page > 0 ? <a className="underline" href={pageHref(params, Math.max(0, page - limit))}>Previous</a> : null}
          {page + limit < data.total ? <a className="underline" href={pageHref(params, page + limit)}>Next</a> : null}
        </div>
      ) : null}
    </main>
  );
}

function pageHref(params: URLSearchParams, offset: number): string {
  const next = new URLSearchParams(params);
  if (offset) next.set("offset", String(offset));
  else next.delete("offset");
  return `/leads?${next.toString()}`;
}

function Field({ label, name, defaultValue, children }: { label: string; name: string; defaultValue: string; children: ReactNode }) {
  return (
    <label className="text-sm">{label}
      <select name={name} defaultValue={defaultValue} className="mt-1 w-full rounded-lg border border-pine/20 px-2 py-2 bg-white">
        {children}
      </select>
    </label>
  );
}
