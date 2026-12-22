// The applications the user sent through דרושים, from the history in her account ("getCvHistory"
// in the site's code: GET webapi.drushim.co.il/api/seeker/cvHistory?page=N&pageSize=48).
// Read from inside a drushim.co.il tab where she is logged in, with the site's own access token
// (localStorage "drushim_access_token", sent as a Bearer header, as the site sends it). Only GET:
// when the token has expired, the extension does not renew it (that is a POST); the page renews it
// when it loads, so the panel reloads the tab and asks again.
import { APPLIED_STATUSES, getJobsAndTracks, jobCopy, saveTrack } from "./store.js";

/**
 * Runs inside the drushim.co.il tab. Returns { status: "ok", items, count } or
 * { status: "login" } (no valid token) or { status: "error", message }.
 */
export async function readDrushimHistory() {
  const token = (() => {
    try {
      return localStorage.getItem("drushim_access_token");
    } catch {
      return null;
    }
  })();
  const expired = (jwt) => {
    try {
      const { exp } = JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      return typeof exp === "number" && exp * 1000 <= Date.now() + 5000;
    } catch {
      return false;
    }
  };
  if (!token || expired(token)) return { status: "login" };
  const items = [];
  let count = 0;
  for (let page = 1; page <= 25; page++) {
    let data;
    try {
      const response = await fetch(`https://webapi.drushim.co.il/api/seeker/cvHistory?page=${page}&pageSize=48`, {
        method: "GET",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      });
      if (response.status === 401 || response.status === 403) return { status: "login" };
      if (!response.ok) return { status: "error", message: `דרושים ענה ${response.status}` };
      data = await response.json();
    } catch (error) {
      return { status: "error", message: String(error?.message ?? error) };
    }
    if (data.IsError) {
      const keys = Object.keys(data.Errors ?? {});
      if (keys.some((key) => /Token|Unauthenticated|Authorization/i.test(key))) return { status: "login" };
      return { status: "error", message: keys.join(", ") || "שגיאה" };
    }
    const list = data.ResultList ?? [];
    count = data.Count ?? count;
    for (const raw of list) {
      items.push({
        code: String(raw.JobCode ?? ""),
        title: raw.JobName ?? "",
        company: raw.CompanyName ?? "",
        sent: raw.SentDateString ?? "",
        url: raw.JobURL ?? "",
        cvFile: raw.CVFileName ?? "",
      });
    }
    if (!list.length || items.length >= count) break;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return { status: "ok", items, count };
}

/** The day Drushim gives ("15/12/2026", "15/12/2026 10:30" or an ISO time) as a time, or null. */
export function sentTime(text) {
  const match = (text ?? "").match(/(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})(?:\D+(\d{1,2}):(\d{2}))?/);
  if (match) {
    const [, day, month, year, hour = 12, minute = 0] = match;
    const date = new Date(Number(year) < 100 ? 2000 + Number(year) : Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
    return Number.isNaN(date.getTime()) ? null : date.getTime();
  }
  const iso = Date.parse(text ?? "");
  return Number.isNaN(iso) ? null : iso;
}

const absolute = (url, code) => {
  if (!url) return code ? `https://www.drushim.co.il/job/${code}/` : "";
  try {
    return new URL(url, "https://www.drushim.co.il/").href;
  } catch {
    return "";
  }
};

/**
 * Saves the history as tracks: one per job (track:drushim:<code>, the id the scan gives Drushim jobs),
 * with the day of the first sending. A job tracked as applied already stays as it is; one only
 * saved or skipped becomes "applied". Returns { added, upgraded, already, undated }.
 */
export async function saveDrushimHistory(items) {
  const byCode = new Map();
  for (const item of items) {
    if (!item.code) continue;
    const time = sentTime(item.sent);
    const old = byCode.get(item.code);
    if (!old || (time && (!old.time || time < old.time))) byCode.set(item.code, { ...item, time });
  }
  const { jobs, tracks } = await getJobsAndTracks();
  const result = { added: 0, upgraded: 0, already: 0, undated: 0 };
  for (const item of byCode.values()) {
    const id = `drushim:${item.code}`;
    const old = tracks.get(id);
    if (old && APPLIED_STATUSES.includes(old.status)) {
      result.already++;
      continue;
    }
    if (!item.time) result.undated++;
    const time = item.time ?? Date.now();
    const note = [old?.note, `יובא מהיסטוריית ההגשות בדרושים${item.cvFile ? ` (נשלח: ${item.cvFile})` : ""}${item.time ? "" : ", בלי תאריך"}`].filter(Boolean).join(" · ");
    await saveTrack(id, {
      ...(old ?? {}),
      status: "applied",
      time,
      appliedAt: time,
      note,
      // A job the scan never saved keeps the history's details, so it shows in the dashboard.
      ...(jobs.has(id) || old?.job ? {} : {
        outsideScan: true, // the dashboard doesn't call it "taken down" for not being stored
        job: jobCopy({ id, title: item.title, company: item.company, companyKey: "board:drushim", url: absolute(item.url, item.code), facts: { board: "דרושים", cities: [] } }),
      }),
    });
    if (old) result.upgraded++;
    else result.added++;
  }
  return result;
}
