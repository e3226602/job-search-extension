// The dashboard's "ייבוא ההגשות מדרושים" button: reads the history of applications in the user's
// Drushim account (lib/drushim-history.js) from a drushim.co.il tab where she is logged in, and
// saves each one as a track. The dashboard shows them by itself (it listens to storage changes).
// The extension never logs in, never keeps a password and sends nothing but GET requests.
import { readDrushimHistory, saveDrushimHistory } from "./lib/drushim-history.js";

const $ = (id) => document.getElementById(id);
const SITE = "https://www.drushim.co.il/";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loaded(tabId, timeout = 20000) {
  return new Promise((resolve) => {
    const done = () => {
      chrome.tabs.onUpdated.removeListener(listen);
      clearTimeout(timer);
      resolve();
    };
    const listen = (id, change) => id === tabId && change.status === "complete" && done();
    const timer = setTimeout(done, timeout);
    chrome.tabs.onUpdated.addListener(listen);
    chrome.tabs.get(tabId).then((tab) => tab.status === "complete" && done()).catch(done);
  });
}

async function readIn(tabId) {
  try {
    const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: readDrushimHistory });
    return result ?? { status: "error", message: "לא התקבלה תשובה מהדף" };
  } catch (error) {
    return { status: "error", message: String(error?.message ?? error) };
  }
}

/** A tab that the page loaded anew, so that Drushim renewed its access token by itself. */
async function freshTab() {
  const tab = await chrome.tabs.create({ url: SITE, active: false });
  await loaded(tab.id);
  await sleep(4000);
  return tab;
}

async function importHistory() {
  const status = $("import-status");
  const button = $("import-drushim");
  // Chrome lets an extension ask for access only right on the click.
  const asking = chrome.permissions.request({ origins: ["https://www.drushim.co.il/*"] }).catch(() => false);
  button.disabled = true;
  status.hidden = false;
  status.className = "hint";
  status.textContent = "קורא את היסטוריית ההגשות מדרושים…";
  let opened = null;
  try {
    if (!(await asking)) {
      status.textContent = "צריך לאשר לתוסף גישה ל-drushim.co.il כדי לקרוא את ההיסטוריה.";
      return;
    }
    const [open] = await chrome.tabs.query({ url: ["https://www.drushim.co.il/*", "https://drushim.co.il/*"] });
    let answer = open ? await readIn(open.id) : { status: "login" };
    // An expired token: a page loaded anew renews it (the extension itself never does: that is a POST).
    if (answer.status === "login") {
      opened = await freshTab();
      answer = await readIn(opened.id);
    }
    if (answer.status === "login") {
      status.className = "notice";
      status.textContent = "לא נמצא חיבור לחשבון בדרושים. צריך להתחבר ב-drushim.co.il, בלשונית רגילה, ולנסות שוב. התוסף לא שומר סיסמה.";
      return;
    }
    if (answer.status !== "ok") {
      status.className = "notice";
      status.textContent = `הקריאה מדרושים נכשלה (${answer.message}). אפשר לנסות שוב מאוחר יותר.`;
      return;
    }
    const saved = await saveDrushimHistory(answer.items);
    // Each part starts with its number and a word follows it, so that numbers don't run together right to left.
    const parts = [
      `${saved.added} חדשות`,
      saved.upgraded && `${saved.upgraded} היו שמורות או בדילוג וסומנו "הגשתי"`,
      saved.already && `${saved.already} כבר היו במעקב`,
      saved.undated && `${saved.undated} בלי תאריך בדרושים (נשמר היום)`,
    ].filter(Boolean);
    status.className = "notice";
    status.textContent = answer.items.length
      ? `בחשבון בדרושים נמצאו ${answer.items.length} הגשות: ${parts.join(", ")}.`
      : "בחשבון בדרושים אין עדיין הגשות.";
  } finally {
    if (opened) chrome.tabs.remove(opened.id).catch(() => {});
    button.disabled = false;
  }
}

$("import-drushim").onclick = importHistory;
