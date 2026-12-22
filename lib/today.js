// How many applications were sent on a given day, from the tracks' `appliedAt` (see saveTrack in store.js).
import { APPLIED_STATUSES } from "./store.js";

const dayStart = (time) => new Date(time).setHours(0, 0, 0, 0);

/** Applications per day: { today, yesterday } by the computer's own clock. */
export function appliedCounts(tracks, now = Date.now()) {
  const today = dayStart(now);
  const yesterday = dayStart(today - 12 * 3600 * 1000);
  const counts = { today: 0, yesterday: 0 };
  for (const track of Object.values(tracks)) {
    if (!track?.appliedAt || !APPLIED_STATUSES.includes(track.status)) continue;
    const day = dayStart(track.appliedAt);
    if (day === today) counts.today++;
    else if (day === yesterday) counts.yesterday++;
  }
  return counts;
}

const DAY_NAMES = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];

/** This week, Sunday to Saturday: one entry a day with its count; days after today are `future`. */
export function weekCounts(tracks, now = Date.now()) {
  const today = new Date(dayStart(now));
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - today.getDay() + index);
    return {
      start: date.getTime(), name: DAY_NAMES[index], date: `${date.getDate()}.${date.getMonth() + 1}`,
      count: 0, today: date.getTime() === today.getTime(), future: date > today,
    };
  });
  for (const track of Object.values(tracks)) {
    if (!track?.appliedAt || !APPLIED_STATUSES.includes(track.status)) continue;
    const day = days.find((entry) => entry.start === dayStart(track.appliedAt));
    if (day) day.count++;
  }
  return days;
}

export function todayText({ today, yesterday }) {
  const main = today === 0 ? "היום עוד לא נשלחו קורות חיים" : today === 1 ? "היום נשלחו קורות חיים למשרה אחת" : `היום נשלחו קורות חיים ל-${today} משרות`;
  return yesterday ? `${main} · אתמול: ${yesterday}` : main;
}
