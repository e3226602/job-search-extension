// The card's line for an email address to apply by, as a Google Groups posting gives it
// (lib/groups.js). Kept out of panel.js, which other sessions edit in parallel.
// Opening the address only starts a new email in the user's own mail program: nothing is sent.
// Also the line under the scan's status when Google refused to show a group.
import { groupSources, statusKey } from "./lib/groups.js";
import { getSettings } from "./lib/store.js";

const node = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children.filter((child) => child !== null && child !== undefined && child !== ""));
  return element;
};

// Google shortens every address on the group's pages, even for members ("ga...@log-on.com").
// The group's emails to the user keep it whole, so the card searches Gmail on the group's account:
// the "/u/N/" of the job's address in the group.
const gmailSearch = (job, query) => `https://mail.google.com/mail/u/${job.url?.match(/\/u\/(\d+)\//)?.[1] ?? 0}/#search/${encodeURIComponent(query)}`;
const link = (href, textContent) => node("a", { href, target: "_blank", rel: "noreferrer", textContent });
// "שלחו קורות חיים במייל" with no address in the text that came from Google.
const BY_MAIL = /במייל|למייל|באימייל|קו"ח|קו״ח|קורות חיים/i;

/** "מייל להגשה: jobs@example.com [העתקה]", or null when the posting has no address. */
export function applyEmailLine(job) {
  const emails = job.applyEmails ?? [];
  const style = "margin: 8px 0; font-size: 13px; line-height: 1.8";
  if (!emails.length) {
    // A job of a group that says to send by mail, but the address didn't come through.
    if (!job.companyKey?.startsWith("group:") || job.jobLink || !BY_MAIL.test(job.text ?? "")) return null;
    return node("p", { className: "apply-email", dir: "rtl", style },
      node("b", { textContent: "מייל להגשה: " }),
      // No address: the posting means its writer. In a group, "Reply" posts to every member.
      node("span", { className: "hint" }, "לא כתובה כתובת, כלומר שולחים לכותב/ת ההודעה. ב",
        link(job.url, "הודעה בקבוצה"), " לבחור \"השב למחבר\" (Reply to author), ",
        node("b", { textContent: "לא \"השב\" או \"השב לכולם\"" }), ", שמפרסמים את התשובה לכל הקבוצה. או לענות רק לשולח/ת ",
        link(gmailSearch(job, `"${job.title}"`), "במייל שהקבוצה שלחה לך"), "."));
  }
  const full = emails.filter(({ short }) => !short);
  const parts = full.flatMap(({ address }, index) => {
    const copy = node("button", { type: "button", className: "quiet", textContent: "העתקה" });
    copy.onclick = async () => {
      await navigator.clipboard.writeText(address);
      copy.textContent = "הועתק";
      setTimeout(() => (copy.textContent = "העתקה"), 1500);
    };
    return [index ? ", " : "", node("a", { href: `mailto:${address}`, dir: "ltr", textContent: address }), " ", copy];
  });
  const shortened = emails.filter(({ short }) => short);
  // The domain stays whole ("...@log-on.com"), so the group's email that holds the full address has it too.
  const domain = shortened.map(({ address }) => address.split("@")[1]).find(Boolean);
  const hint = shortened.length
    ? node("span", { className: "hint" },
        `${full.length ? " " : ""}Google מקצר בקבוצה את הכתובת (`,
        node("span", { dir: "ltr", textContent: shortened.map(({ address }) => address).join(", ") }),
        "). הכתובת המלאה נמצאת ",
        link(gmailSearch(job, domain ? `"${domain}"` : `"${job.title}"`), "במייל שהקבוצה שלחה לך"),
        " (אם הקבוצה שולחת לך מיילים), או ",
        link(job.url, "בהודעה בקבוצה"), " אם הכותבת השאירה אותה בטקסט.")
    : null;
  return node("p", { className: "apply-email", dir: "rtl", style }, node("b", { textContent: "מייל להגשה: " }), ...parts, hint);
}

// ---------- Under the scan's line: a group that Google didn't let the extension read ----------

async function showGroupStatus() {
  const sources = groupSources((await getSettings()).groups);
  const status = await chrome.storage.local.get(sources.map(statusKey));
  const denied = sources.filter((source) => status[statusKey(source)]?.state === "denied").map(({ name }) => `"${name}"`);
  let line = document.getElementById("group-status");
  if (!denied.length) return line?.remove();
  if (!line) {
    line = node("p", { id: "group-status", className: "hint error", dir: "rtl" });
    // Below the row of the scan line and its button, not inside it.
    const scanLine = document.getElementById("scan-status");
    (scanLine?.closest(".row") ?? scanLine)?.after(line);
  }
  line.textContent = `לא הצלחתי לקרוא את ${denied.length === 1 ? "הקבוצה" : "הקבוצות"} ${denied.join(" ו-")}: Google לא נתן גישה. צריך להיות מחובר/ת ב-Chrome לחשבון Google שחבר בקבוצה. המספר שאחרי /u/ בכתובת הקבוצה (בהגדרות) הוא מספר החשבון ב-Chrome, כש-0 הוא הראשון. אחרי זה הסריקה הבאה תקרא ${denied.length === 1 ? "אותה" : "אותן"}.`;
}
chrome.storage.onChanged.addListener((change) => Object.keys(change).some((key) => key.startsWith("groupStatus:") || key === "settings") && showGroupStatus());
showGroupStatus();
