import { eagleDocumentsToLeads, parseEagleDetail, parseEagleResults, type EagleDocument } from "../../parsers/eagleweb.js";
import { toUsDate } from "../../shared/dates.js";
import { consolidateLeads } from "../../shared/merge.js";
import { SOURCE_URLS, type ParseFailure } from "../../shared/types.js";
import { CookieJar } from "../http.js";
import type { SourceModule } from "./types.js";
import { searchWindow } from "./window.js";

export const grantEagle: SourceModule = {
  id: "grant_eagleweb",
  label: "Grant County pre-foreclosure (NOTS and lis pendens)",
  cadence: "daily",
  county: "Grant",
  leadType: "pre_foreclosure",
  async run(ctx) {
    const window = await searchWindow(ctx.db, "grant_eagleweb", ctx.now, 30);
    const jar = new CookieJar();
    const base = SOURCE_URLS.eagleBase;
    await ctx.http.getText(`${base}/web/`, { jar, allowProxy: false });
    await ctx.http.postForm(
      `${base}/web/loginPOST.jsp`,
      new URLSearchParams({ submit: "Public Login", guest: "true" }),
      { jar, allowProxy: false },
    );
    const form = new URLSearchParams();
    form.set("RecDateIDStart", toUsDate(window.start));
    form.set("RecDateIDEnd", toUsDate(window.end));
    form.set("docTypeTotal", "350");
    form.append("__search_select", "NOTS");
    form.append("__search_select", "LIS");
    const posted = await ctx.http.postForm(`${base}/eagleweb/docSearchPOST.jsp`, form, { jar, allowProxy: false });
    const documents: EagleDocument[] = [];
    const failures: ParseFailure[] = [];
    let skipped = 0;
    let foundCount: number | null = null;
    let pageUrl: string | null = posted.url;
    const seen = new Set<string>();
    for (let page = 0; page < 20 && pageUrl; page += 1) {
      if (seen.has(pageUrl)) break;
      seen.add(pageUrl);
      const html = page === 0 ? posted.text : await ctx.http.getText(pageUrl, { jar, allowProxy: false });
      const parsed = parseEagleResults(html, pageUrl);
      if (!parsed.confirmedFilter) throw new Error("EagleWeb results did not confirm the document-type filter");
      foundCount = parsed.foundCount ?? foundCount;
      documents.push(...parsed.documents);
      failures.push(...parsed.failures);
      skipped += parsed.skipped;
      pageUrl = parsed.nextHref;
    }
    if (foundCount != null && documents.length + failures.length + skipped < foundCount) {
      throw new Error(`EagleWeb reported ${foundCount} documents but ${documents.length} were parsed`);
    }
    for (const document of documents) {
      if (!document.truncated) continue;
      const detailHtml = await ctx.http.getText(document.sourceUrl, { jar, allowProxy: false });
      const detail = parseEagleDetail(detailHtml);
      if (detail.parcels.length) document.parcels = detail.parcels;
      if (detail.ownerName) document.ownerName = detail.ownerName;
      if (detail.trustees) document.trustees = detail.trustees;
      if (detail.legal) document.legal = detail.legal;
      document.truncated = false;
    }
    const leads = eagleDocumentsToLeads(documents);
    return {
      kind: "leads",
      leads: consolidateLeads(leads.leads, "grant_eagleweb"),
      failures: [...failures, ...leads.failures],
      snapshot: false,
      rowsFound: leads.leads.length,
      watermark: window.end,
      detail: `${documents.length} documents from ${window.start} to ${window.end}`,
    };
  },
};
