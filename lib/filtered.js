// A content filter on her network refusing an address. NetFree answers 418 with
// {"blockByNetFree":true,"blockUrl":"//netfree.link/block/#..."} (an address it has not checked yet, 15.12.2026);
// Etrog/Rimon sends the request on to its block page. Either way the source did not fail: the filter
// stopped it, and only she can ask the filter to open it. The scan lists such sources apart (scan.filtered).

const FILTER_HOSTS = /(?:^|\.)(?:etrog\.net\.il|netfree\.link)$/i;

/** The error for a filter's block of `url`, or null. Starts with "418 " so that retries (workdayTry) give up at once. */
export function filterBlock(response, url) {
  let host = "";
  try {
    host = new URL(response.url).hostname;
  } catch {}
  if (response.status !== 418 && !FILTER_HOSTS.test(host)) return null;
  const error = new Error(`418 חסום בסינון האינטרנט: ${url}`);
  error.filtered = true;
  error.url = String(url);
  return error;
}

/** Throws when the answer is a filter's block or not OK ("<status> <url>"). */
export function checkResponse(response, url) {
  const blocked = filterBlock(response, url);
  if (blocked) throw blocked;
  if (!response.ok) throw new Error(`${response.status} ${url}`);
}
