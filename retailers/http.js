// Shared by every retailer: one polite, retried page fetch and a few text helpers.
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Fetch a page without following redirects. Returns { status, text, location }.
 * A redirect is an answer ("we do not sell that sailing"), so it is returned, not followed.
 * Network errors, timeouts and 5xx are retried once before giving up.
 */
export async function getPage(url, { headers = {}, timeout = 60_000 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await sleep(3000);
    try {
      const res = await fetch(url, {
        redirect: "manual",
        headers: { "user-agent": UA, accept: "text/html,application/xml", ...headers },
        signal: AbortSignal.timeout(timeout),
      });
      if (res.status >= 500 || res.status === 429) { lastError = new Error(`answered ${res.status}`); continue; }
      return { status: res.status, text: await res.text(), location: res.headers.get("location") || "" };
    } catch (e) { lastError = e.name === "TimeoutError" ? new Error("did not answer in time") : e; }
  }
  throw lastError;
}

export const slug = (s) => String(s).toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const unescapeHtml = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&pound;/g, "£").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
export const titleOf = (html) => unescapeHtml(html.match(/<title[^>]*>([^<]*)/)?.[1] ?? "").trim();
export const gbp = (amount) => ({ amount: Number(amount), currency: "GBP" });

/** Names a retailer uses for a cabin type -> ours. Anything unrecognised is ignored, never guessed. */
export function cabinOf(label) {
  const l = label.toLowerCase();
  if (/inside|interior/.test(l)) return "INTERIOR";
  if (/ocean\s*view|outside/.test(l)) return "OUTSIDE";
  if (/balcony|veranda/.test(l)) return "BALCONY";
  if (/suite/.test(l)) return "DELUXE";
  return null;
}
