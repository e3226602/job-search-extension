// Page functions for an AllJobs job page while she is signed in (her request, 16.12.2026). Run in the
// tab's top frame by alljobs-panel.js; self-contained (chrome.scripting serializes them).
//
// What the signed-in page does (seen 16.12.2026 on JobID 8822511 with every send blocked, and in the site's
// own /Search/JS/JobController.js):
//   - "הגשת מועמדות" (a.send-cv-btn, ng-click="SendCV(id)") starts a progress bar that sends the account's
//     DEFAULT file by itself after ~7 seconds. Never clicked here.
//   - the pencil next to it (div.job-setting, ng-click="ShowSendCVWithEdit(id)") opens #job-sendcv-view:
//     "הגשת מועמדות למשרה:", the chosen file (the list opens with CvListToggle(), each file is an item with
//     ng-click="SelectCv(<CvID>)"), "הוספת קובץ חדש", her details, an optional cover letter, the box "אני
//     מאשר/ת שתעבירו את פרטיי ו/או קורות חיי למעסיקים או חברות השמה…" (left unchecked: never other
//     employers), and "הגש מועמדות" (never pressed here).
//   - after she sends: the window shows the success view and the job gets "הגשת מועמדות למשרה זו בתאריך …".
//   - a job open to VIP members only links to a payment page (CreditCard.aspx) instead.
// The user uploads the extension's resumes to her AllJobs account under the same names, so a file is chosen by name.

/**
 * Opens the pencil window of the job `jobId` (when not open yet), chooses the file named `cvName`, and
 * leaves the "other employers" box unchecked. Never presses a send button.
 * Returns { state, files, chosen, before, untickedShare }; state: filled | vip | applied | no-pencil |
 * no-window | no-file | not-chosen.
 */
export async function alljobsFill(jobId, cvName) {
  // Angular 1 keeps ng-click on the element; data-ng-click is the same thing written the other way.
  const SELECT = '[ng-click^="SelectCv("], [data-ng-click^="SelectCv("]';
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const norm = (text) => (text ?? "").replace(/\.(pdf|docx?|rtf)$/i, "").replace(/[\s‎‏]+/g, " ").trim().toLowerCase();
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const findWindow = () => {
    const view = document.getElementById("job-sendcv-view");
    return view && visible(view) && /הגשת מועמדות למשרה/.test(view.innerText) ? view : null;
  };
  const appliedMark = () => /הגשת מועמדות למשרה זו בתאריך/.test(document.getElementById(`job-content-top-scvs${jobId}`)?.innerText ?? "");

  let box = findWindow();
  if (!box) {
    if (appliedMark()) return { state: "applied" };
    const actionOf = (el) => el.getAttribute("ng-click") ?? el.getAttribute("data-ng-click") ?? "";
    const allPencils = () => [...new Set([...document.querySelectorAll('[ng-click^="ShowSendCVWithEdit"], [data-ng-click^="ShowSendCVWithEdit"], [aria-label="עדכון קורות החיים לפני שליחה"]')]
      .map((el) => el.closest("[ng-click], [data-ng-click]") ?? el))];
    // The job a pencil belongs to: the number in ShowSendCVWithEdit(…), or else the job box around it.
    const idOf = (el) => /\((\d+)/.exec(actionOf(el))?.[1] ??
      el.closest('[id^="job-content-bottom"]')?.id.replace("job-content-bottom", "") ?? "";
    const findPencil = () => {
      const pencils = allPencils();
      return pencils.find((el) => idOf(el) === String(jobId)) ??
        document.getElementById(`job-content-bottom${jobId}`)?.querySelector(".job-setting") ??
        (pencils.length === 1 ? pencils[0] : null);
    };
    const vipLink = () => [...document.querySelectorAll("a[href*='CreditCard.aspx']")]
      .some((link) => new RegExp(`JobID=${jobId}(?:\\D|$)`, "i").test(link.getAttribute("href") ?? ""));
    // AllJobs draws the job's buttons a moment after the page loads (a tab opened from a card is filled at once).
    let pencil = findPencil();
    for (let wait = 0; wait < 25 && !pencil && !vipLink(); wait++) {
      await sleep(400);
      pencil = findPencil();
    }
    if (!pencil && vipLink()) return { state: "vip" };
    if (!pencil) {
      return { state: "no-pencil", seen: { jobId: String(jobId), pencils: [...new Set(allPencils().map(idOf))].slice(0, 8),
        sendButtons: document.querySelectorAll(".send-cv-btn").length, guest: !!document.querySelector('[ng-click^="CallRegisterOrLogin"]'),
        path: location.pathname + location.search } };
    }
    pencil.click();
    for (let wait = 0; wait < 25 && !box; wait++) {
      await sleep(400);
      box = findWindow();
    }
    if (!box) return { state: "no-window" };
  }
  // The window draws its parts a moment after it opens.
  for (let wait = 0; wait < 10 && !box.querySelector(SELECT); wait++) await sleep(300);

  const wanted = norm(cvName);
  // Looked up each time: the site may draw the window again after a file is chosen.
  const toggle = () => box.querySelector('[ng-click*="CvListToggle"], [data-ng-click*="CvListToggle"]');
  const items = () => [...box.querySelectorAll(SELECT)];
  // Each piece of text in an element (its own text nodes), with letters in it, outside the list's items:
  // a list item may also hold a "view" link, and the chosen name may sit next to an arrow.
  const texts = (root) => {
    const inItem = (node) => !root.matches(SELECT) && !!node.closest(SELECT) && root.contains(node.closest(SELECT));
    return [root, ...root.querySelectorAll("*")].filter((node) => !inItem(node))
      .flatMap((node) => [...node.childNodes].filter((child) => child.nodeType === 3).map((child) => child.textContent.trim()))
      .filter((text) => /\p{L}/u.test(text));
  };
  const isFile = (el) => texts(el).some((text) => norm(text) === wanted) || norm(el.textContent) === wanted;
  // The chosen file's name is on the toggle, or (when the toggle is only the arrow) on the box around it.
  const shownName = () => {
    for (let el = toggle(), up = 0; el && el !== box && up < 4; el = el.parentElement, up++) {
      const text = texts(el).filter((piece) => !/הוספת קובץ|הגשת מועמדות|ליצירת קובץ/.test(piece))[0];
      if (text) return text;
    }
    return "";
  };
  const files = items().map((el) => texts(el)[0] ?? el.textContent.trim()).filter(Boolean);
  const before = shownName();

  if (norm(before) !== wanted) {
    const item = items().find(isFile);
    if (!item) return { state: "no-file", files, before };
    if (!visible(item)) {
      toggle()?.click();
      await sleep(400);
    }
    item.click();
    await sleep(500);
  }
  const chosen = shownName();

  // "אני מאשר/ת שתעבירו את פרטיי… למעסיקים או חברות השמה": never checked by the extension.
  let untickedShare = false;
  for (const input of box.querySelectorAll("input[type=checkbox]")) {
    const text = `${input.closest("label")?.innerText ?? ""} ${input.parentElement?.innerText ?? ""} ${input.parentElement?.parentElement?.innerText ?? ""}`;
    if (input.checked && /תעבירו|מעסיקים|חברות השמה/.test(text)) {
      input.click();
      untickedShare = !input.checked;
    }
  }
  return { state: norm(chosen) === wanted ? "filled" : "not-chosen", files, chosen, before, untickedShare };
}

/**
 * Presses "הגש מועמדות" in the window alljobsFill filled (only for "שליחה לכל המתאימות", her request, 29.12.2026).
 * Checks again that the window is open and the employers box unchecked. Returns whether it was pressed.
 */
export function alljobsSubmit() {
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const box = document.getElementById("job-sendcv-view");
  if (!box || !visible(box)) return false;
  for (const input of box.querySelectorAll("input[type=checkbox]:checked")) {
    const text = `${input.closest("label")?.innerText ?? ""} ${input.parentElement?.innerText ?? ""} ${input.parentElement?.parentElement?.innerText ?? ""}`;
    if (/תעבירו|מעסיקים|חברות השמה/.test(text)) return false;
  }
  const buttons = [...box.querySelectorAll('[ng-click^="SubmitForm"], [data-ng-click^="SubmitForm"]')].filter(visible);
  if (buttons.length !== 1) return false;
  buttons[0].click();
  return true;
}

/** Whether the page shows that the CV of job `jobId` went through. */
export function alljobsState(jobId) {
  const mark = document.getElementById(`job-content-top-scvs${jobId}`)?.innerText ?? "";
  const view = document.getElementById("job-sendcv-view");
  const success = !!view?.querySelector(".JobSendCvSuccess") || /קורות החיים הועברו בהצלחה/.test(view?.innerText ?? "");
  return { sent: success || /הגשת מועמדות למשרה זו בתאריך/.test(mark), open: !!view };
}
