// Her request (16.12.2026): an Indeed search page she had followed ("full stack" around Modiin) was read as a
// careers site in every scan. Indeed blocks that reading (the scan's only failure), and what it had stored were
// 43 salary pages ("... משכורות"), not jobs. Indeed is read by its own daily search (lib/indeed-scan.js), so a
// followed Indeed page is removed once, like the settings' "הסרה" button: the page, and its jobs that are not
// in tracking. The follow offer already skips job boards (looksLikeCareersPage in background.js).
const MARK = "indeedFollowRemoved1";
const INDEED = /(?:^|\.)indeed\.com$/i;

const onIndeed = (id) => {
  try {
    return INDEED.test(new URL(id).hostname);
  } catch {
    return false;
  }
};

let removing = null;

/** Once per page or worker; then never again (the mark). */
export function removeIndeedFollow() {
  removing ??= (async () => {
    const storage = chrome.storage.local;
    if ((await storage.get(MARK))[MARK]) return;
    const all = await storage.get(null);
    const added = all.companies ?? [];
    const keys = new Set(added.filter(({ system, id }) => system === "site" && onIndeed(id)).map(({ key }) => key));
    const tracked = (id) => Boolean(all[`track:${id}`]);
    const jobs = Object.entries(all)
      .filter(([key, job]) => key.startsWith("job:") && keys.has(job?.companyKey) && !tracked(job.id))
      .map(([key]) => key);
    if (keys.size) await storage.set({ companies: added.filter(({ key }) => !keys.has(key)) });
    if (jobs.length) await storage.remove(jobs);
    await storage.set({ [MARK]: { at: Date.now(), pages: keys.size, jobs: jobs.length } });
  })();
  return removing;
}
