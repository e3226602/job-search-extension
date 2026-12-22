// Opened by background.js on a careers page: asks whether to follow the site.
import { companyFromLink, siteCompany } from "./lib/companies.js";
import { getOffered, saveOffered } from "./lib/store.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const url = new URL(params.get("url"));
const tabId = Number(params.get("tab")) || null;
const host = url.hostname.replace(/^www\./, "");
const board = companyFromLink(url.href);

// Page titles often end with the site's name: "מפתח/ת Java | מטריקס משרות".
const parts = (params.get("title") ?? "").split(/\s[|–-]\s/).map((part) => part.trim()).filter(Boolean);
const brand = parts.length > 1 ? parts.at(-1) : "";
$("name").value = board?.name ?? (brand && brand.length <= 40 ? brand : host);

$("question").textContent = `לעקוב אחרי המשרות ב-${host}?`;
$("explain").textContent = board
  ? "זה דף משרות במערכת שהתוסף מכיר. התוסף יבדוק אותו כל 3 שעות, יחשב התאמה לכל משרה חדשה ויקפיץ התראה."
  : "התוסף יבדוק את האתר כל 3 שעות, יחשב התאמה לכל משרה חדשה ויקפיץ התראה. Chrome ישאל אם לאשר גישה לאתר הזה בלבד, ואפשר לבטל את האישור בכל זמן.";

$("yes").onclick = async () => {
  const name = $("name").value.trim() || host;
  if (!board && !(await chrome.permissions.request({ origins: [`${url.origin}/*`] }))) {
    $("status").textContent = "בלי אישור של Chrome התוסף לא יכול לקרוא את האתר.";
    return;
  }
  $("yes").disabled = $("no").disabled = true;
  $("status").textContent = "בודק את האתר…";
  const company = board ? { ...board, name } : siteCompany(url.href, name);
  const result = await chrome.runtime.sendMessage({ type: "follow", company, tabId });
  $("status").textContent = describe(result);
  $("close").hidden = false;
};

function describe({ error, inBackground, inTab }) {
  if (error) return `לא הצלחתי לקרוא את האתר (${error}). האתר נשמר במעקב, ואנסה שוב בבדיקה הבאה.`;
  if (inBackground) return `עוקב. נמצאו ${inBackground} משרות, והן מופיעות בחלונית התוסף לפי אחוז ההתאמה.`;
  if (inTab)
    return `עוקב. נמצאו כאן ${inTab} משרות. האתר טוען את המשרות בדרך שאי אפשר לבדוק ברקע, ולכן הן נקראות בכל פעם שהדף הזה פתוח.`;
  return "עוקב, אבל לא נמצאו משרות בדף הזה. אם יש באתר דף עם רשימת משרות, כדאי לפתוח אותו ולבחור שם במעקב.";
}

$("no").onclick = async () => {
  await saveOffered({ ...(await getOffered()), [url.hostname]: 0 });
  window.close();
};
$("close").onclick = () => window.close();
