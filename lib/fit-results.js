// "How the fit works out": for her applications, how many she sent in each band of fit to the requirements
// and how many answered. It only checks that a higher fit really does better; it never changes the fit, and
// nothing is learnt from it (her plan, 16.12: "אם חוזרים לאחד ממאה, זה לא אומר שההתאמה היא 1%").
// Silence is weak evidence, so only answers count: a call logged in "חזרו אליי", an interview or an offer.
import { evaluate, extractFacts } from "./matcher.js";
import { LOW_FROM, REWRITE_FROM, YES_FROM } from "./recruiter.js";

export const BANDS = [
  { key: "high", label: `${YES_FROM}% ומעלה`, from: YES_FROM },
  { key: "mid", label: `${REWRITE_FROM}–${YES_FROM - 5}%`, from: REWRITE_FROM },
  { key: "low", label: `${LOW_FROM}–${REWRITE_FROM - 5}%`, from: LOW_FROM },
  { key: "under", label: `מתחת ל-${LOW_FROM}%`, from: -Infinity },
];
/** A band is shown from this many applications: fewer say nothing. */
export const ENOUGH = 5;

const ANSWERED = ["interview", "offer"];
export const answered = (track) => Boolean(track.calls?.length) || ANSWERED.includes(track.status);

/** The posting to judge: the stored job, or else the copy kept in the track, read again from its requirements. */
export function jobOfTrack(track, live) {
  if (live?.facts) return live;
  const copy = track.job;
  if (!copy?.title) return null;
  const { must = [], bonus = [] } = copy.requirements ?? {};
  const text = [must.length && "דרישות:", ...must, bonus.length && "יתרון:", ...bonus].filter(Boolean).join("\n");
  return { ...copy, text, facts: extractFacts({ ...copy, text }) };
}

/**
 * applications: [{ track, live }] for every application (status applied or later).
 * Returns { bands: [{ key, label, applied, answered }] only of bands with ENOUGH, unknown: count, total, answered }.
 */
export function fitResults(applications, profile) {
  const counts = new Map(BANDS.map((band) => [band.key, { ...band, applied: 0, answered: 0 }]));
  let unknown = 0;
  let total = 0;
  let replies = 0;
  for (const { track, live } of applications) {
    total++;
    if (answered(track)) replies++;
    const job = jobOfTrack(track, live);
    const fit = job ? evaluate(job, profile).fit : null;
    if (fit === null || fit === undefined) { unknown++; continue; }
    const band = counts.get(BANDS.find(({ from }) => fit >= from).key);
    band.applied++;
    if (answered(track)) band.answered++;
  }
  return { bands: [...counts.values()].filter(({ applied }) => applied >= ENOUGH), unknown, total, answered: replies };
}

/** The line in words, or "" when no band has enough applications yet. */
export function resultsText({ bands }) {
  return bands.map(({ label, applied, answered: count }) => `${label}: הגשת ל-${applied}, ${count === 0 ? "עוד לא חזרו" : count === 1 ? "חזרו מאחת" : `חזרו מ-${count}`}`).join(" · ");
}
