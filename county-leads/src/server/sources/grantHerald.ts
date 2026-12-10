import { heraldHasNextPage, parseHeraldArticle, parseHeraldIndex } from "../../parsers/herald.js";
import { enrichLead } from "../../parsers/heraldMatch.js";
import { SOURCE_URLS, type ParseFailure } from "../../shared/types.js";
import type { SourceModule } from "./types.js";
import { searchWindow } from "./window.js";

export const grantHerald: SourceModule = {
  id: "grant_herald",
  label: "Columbia Basin Herald legals (rows found = notices, new rows = addresses added)",
  cadence: "daily",
  county: "Grant",
  leadType: "pre_foreclosure",
  async run(ctx) {
    const window = await searchWindow(ctx.db, "grant_herald", ctx.now, 30);
    const articles = [];
    const failures: ParseFailure[] = [];
    for (let page = 1; page <= 8; page += 1) {
      const url = page === 1 ? SOURCE_URLS.heraldIndex : `${SOURCE_URLS.heraldIndex}?page=${page}`;
      const html = await ctx.http.getText(url, { allowProxy: true });
      const links = parseHeraldIndex(html, url).filter((link) => link.date >= window.start && link.date <= window.end);
      const oldest = parseHeraldIndex(html, url).map((link) => link.date).sort()[0];
      articles.push(...links);
      if (!heraldHasNextPage(html, page)) break;
      if (oldest && oldest < window.start) break;
    }
    const unique = [...new Map(articles.map((article) => [article.url, article])).values()];
    if (unique.length >= 40 && unique.every((article) => article.date > window.start)) {
      throw new Error("Herald article list stopped before the start of the search window");
    }
    const notices = [];
    for (const article of unique.slice(0, 40)) {
      try {
        const html = await ctx.http.getText(article.url, { allowProxy: true });
        notices.push(...parseHeraldArticle(html, article.url));
      } catch (err) {
        failures.push({
          error: err instanceof Error ? err.message : "herald page failed",
          raw: { url: article.url },
          source_url: article.url,
        });
      }
    }
    const leads = await ctx.db.listGrantPreforeclosure();
    let filled = 0;
    for (const lead of leads) {
      const enriched = enrichLead(lead, notices);
      if (!enriched) continue;
      if (enriched.filledAddress) filled += 1;
      await ctx.db.writeLead(enriched.fields);
    }
    return {
      kind: "stats",
      rowsFound: notices.length,
      rowsNew: filled,
      failures,
      watermark: window.end,
      detail: `${unique.length} issues, ${notices.length} trustee-sale notices, ${filled} addresses added`,
    };
  },
};
