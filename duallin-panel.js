// Under the scan's line in the panel: the daily duallin reading (lib/duallin-scan.js) when it didn't go well.
// Kept apart from panel.js, which other work edits at the same time.
import { DUALLIN_KEY, DUALLIN_ORIGINS } from "./lib/duallin.js";
import { DUALLIN_READ_KEY, DUALLIN_STATUS_KEY } from "./lib/duallin-scan.js";
import { FACTS_VERSION, extractFacts } from "./lib/matcher.js";
import { getJobsAndTracks, saveJobs } from "./lib/store.js";

const button = (text, onclick) => {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "quiet";
  element.textContent = text;
  element.onclick = onclick;
  return element;
};

// After she signs in or allows access, the next scan reads duallin again instead of waiting a day.
const tryAgainSoon = () => chrome.storage.local.remove([DUALLIN_READ_KEY, DUALLIN_STATUS_KEY]);

async function showDuallinStatus() {
  const status = (await chrome.storage.local.get(DUALLIN_STATUS_KEY))[DUALLIN_STATUS_KEY];
  let line = document.getElementById("duallin-daily");
  if (!status || status.state === "ok") return line?.remove();
  if (!line) {
    line = document.createElement("p");
    line.id = "duallin-daily";
    line.className = "hint error";
    line.dir = "rtl";
    const scanLine = document.getElementById("scan-status");
    (scanLine?.closest(".row") ?? scanLine)?.after(line);
  }
  const when = new Date(status.time).toLocaleString("he-IL", { weekday: "long", hour: "2-digit", minute: "2-digit" });
  if (status.state === "permission") {
    line.replaceChildren(
      "כדי לקרוא את המשרות של duallin פעם ביום, התוסף צריך גישה לאתר (רק לקריאה). ",
      button("אישור גישה ל-duallin", async () => {
        if (await chrome.permissions.request({ origins: DUALLIN_ORIGINS })) await tryAgainSoon();
      }),
    );
    return;
  }
  if (status.state === "login") {
    line.replaceChildren(
      `בקריאה היומית של duallin (${when}) לא היית מחוברת לאתר, ולכן לא נקראו משרות. `,
      button("לכניסה ל-duallin", async () => {
        await tryAgainSoon();
        chrome.tabs.create({ url: "https://www.duallin.com/login" });
      }),
      " אחרי הכניסה, הסריקה הבאה תקרא שוב.",
    );
    return;
  }
  const done = status.found ? ` נקראו ${status.found} משרות.` : "";
  line.textContent = status.state === "filtered"
    ? `הסינון חסם את duallin בקריאה היומית (${when}).${done} רק את יכולה לבקש מהסינון לפתוח את האתר.`
    : `הקריאה היומית של duallin (${when}) לא הצליחה: הדף לא נטען או שהלשונית נסגרה.${done} אנסה שוב מחר.`;
}
chrome.storage.onChanged.addListener((change) => change[DUALLIN_STATUS_KEY] && showDuallinStatus());
showDuallinStatus();

// The scan reads duallin only once a day, so after an update of the matching rules its jobs get new facts here.
(async () => {
  const { jobs } = await getJobsAndTracks();
  const stale = [...jobs.values()].filter((job) => job.companyKey === DUALLIN_KEY && job.facts?.version !== FACTS_VERSION);
  if (!stale.length) return;
  await saveJobs(stale.map((job) => ({ ...job, facts: extractFacts(job) })));
  window.dispatchEvent(new Event("jobs-changed"));
})();
