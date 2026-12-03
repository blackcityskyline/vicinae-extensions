import type { Blocklist } from "~/utils/blocklist.ts";

export interface HistoryRow {
  url: string;
  title: string | null;
  /** The id of a favicon in the Favicons database, when one was attached. */
  bitmap: string | null;
}

/** `%`, `_` and `\` are LIKE wildcards; the query uses `ESCAPE '\'`. */
function likeEscape(value: string): string {
  return value.replace(/'/g, "''").replace(/[\\%_]/g, "\\$&");
}

function quote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Firefox already computes a frecency per page from visits, typed visits and
 * recency, so it is the ranking; a page whose URL starts with the first word
 * goes first, which is what someone typing a site name expects.
 */
function orderBy(words: readonly string[]): string {
  const first = words[0];
  const prefix = first
    ? `CASE WHEN ${["https://", "http://", "https://www.", "http://www."]
        .map((scheme) => `url LIKE ${quote(`${scheme}${likeEscape(first)}%`)} ESCAPE '\\'`)
        .join(" OR ")} THEN 0 ELSE 1 END, `
    : "";
  return `ORDER BY ${prefix}frecency DESC, last_visit_date DESC LIMIT 50`;
}

function filterOf(words: readonly string[], blocklist: Blocklist): string {
  // `hidden` marks redirects and other entries Firefox keeps out of history.
  const parts = ["hidden = 0", "visit_count > 0"];
  for (const word of words) {
    const like = quote(`%${likeEscape(word)}%`);
    parts.push(`(url LIKE ${like} ESCAPE '\\' OR title LIKE ${like} ESCAPE '\\')`);
  }
  if (blocklist.urls.length > 0) {
    parts.push(`url NOT IN (${blocklist.urls.map(quote).join(",")})`);
  }
  for (const host of blocklist.hosts) {
    const escaped = likeEscape(host);
    parts.push(
      `NOT (url LIKE ${quote(`https://${escaped}/%`)} ESCAPE '\\' OR url LIKE ${quote(`http://${escaped}/%`)} ESCAPE '\\')`,
    );
  }
  return parts.join(" AND ");
}

/**
 * The suggestion query, run against a snapshot copy of the browser's
 * `places.sqlite`. With `withFavicons` the `favicons.sqlite` must be attached
 * as `f`.
 */
export function searchSql(words: readonly string[], blocklist: Blocklist, withFavicons: boolean): string {
  const columns = withFavicons
    ? `url, title, (SELECT CAST(i.id AS TEXT) FROM f.moz_pages_w_icons p
        JOIN f.moz_icons_to_pages m ON m.page_id = p.id
        JOIN f.moz_icons i ON i.id = m.icon_id
        WHERE p.page_url = moz_places.url AND i.data IS NOT NULL
        ORDER BY i.width DESC LIMIT 1) AS bitmap`
    : "url, title, NULL AS bitmap";
  return `SELECT ${columns} FROM moz_places WHERE ${filterOf(words, blocklist)} ${orderBy(words)}`;
}

export function faviconSql(ids: readonly number[]): string {
  return `SELECT CAST(id AS TEXT) AS key, hex(data) AS data FROM f.moz_icons WHERE id IN (${ids.join(",")})`;
}
