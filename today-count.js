// The line under the panel's tabs: how many CVs were sent today; a click opens this week's chart.
// Kept out of panel.js (other sessions edit it).
import { appliedCounts, todayText, weekCounts } from "./lib/today.js";
import { weekChart } from "./week-chart.js";

const storage = chrome.storage.local;
const box = document.getElementById("today-box");
const line = document.getElementById("today-count");
const chart = document.getElementById("week-chart");
let tracks = {};

async function readTracks() {
  // Only the track keys: the whole storage also holds the jobs and the resume files.
  const keys = storage.getKeys ? (await storage.getKeys()).filter((key) => key.startsWith("track:")) : null;
  tracks = keys ? (keys.length ? await storage.get(keys) : {}) : Object.fromEntries(Object.entries(await storage.get(null)).filter(([key]) => key.startsWith("track:")));
  show();
}

// The note lib/auto-apply.js gives a job it sent by itself in the background.
const BACKGROUND_NOTE = "נשלח אוטומטית ברקע";

function show() {
  const counts = appliedCounts(tracks);
  // Of today's, those the extension sent by itself (counted in the total already).
  const midnight = new Date().setHours(0, 0, 0, 0);
  const alone = Object.values(tracks).filter((track) => track?.note === BACKGROUND_NOTE && track.appliedAt >= midnight).length;
  const [main, ...rest] = todayText(counts).split(" · ");
  line.textContent = [main, alone && `מהן לבד ברקע: ${alone}`, ...rest].filter(Boolean).join(" · ");
  box.dataset.zero = String(counts.today === 0);
  if (box.open) chart.replaceChildren(weekChart(weekCounts(tracks)));
}

// The chart stays open or closed as it was left, also the next time the panel opens.
box.open = localStorage.getItem("weekChartOpen") === "1";
box.addEventListener("toggle", () => {
  localStorage.setItem("weekChartOpen", box.open ? "1" : "0");
  show();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.keys(changes).some((key) => key.startsWith("track:"))) readTracks();
});
// After midnight "today" starts again from zero.
setInterval(show, 60 * 1000);
readTracks();
