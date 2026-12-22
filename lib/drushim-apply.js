// The application window of דרושים (drushim.co.il), from inside the open page. Drushim applies
// only from an account: the window lists the resumes kept in the account ("הקו״ח שלי"), offers
// to upload another, has "כמה מילים למעסיק", the job's "דרישות חובה" ("ידוע לי ש...") and a box
// "מאשר/ת שליחת קורות חיים שלי ... למשרות מתאימות נוספות". Its parts carry fixed data-nagish names
// (read from the site's code, 15.12.2026), which are used here.
// What the extension does there: fills the words to the employer, keeps the "more jobs" box
// unchecked, and uploads its own resume only when the user presses for it. It never checks the
// "ידוע לי" sentences, never chooses a resume by itself and never presses "הגשת מועמדות".
// Each function runs in the page through chrome.scripting, so it must stay self-contained.

/** The state of the job page and its application window. */
export function drushimState() {
  const part = (name, root = document) => root.querySelector(`[data-nagish="${name}"]`);
  const parts = (name, root = document) => [...root.querySelectorAll(`[data-nagish="${name}"]`)];
  const shown = (el) => {
    if (!el?.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const text = (el) => (el?.innerText ?? el?.textContent ?? "").replace(/[⁦-⁩]/g, "").replace(/\s+/g, " ").trim();
  const inputOf = (el, type) => (el?.matches?.(`input[type=${type}]`) ? el : el?.querySelector(`input[type=${type}]`)) ?? null;
  const labelOf = (input, around) => text(input?.labels?.[0]) || text(around);

  const code = location.pathname.match(/\/job\/(\d+)/)?.[1] ?? "";
  const applyButton = [part("job-details-apply-button"), part("job-details-apply-drawer-button")].find(shown) ?? null;
  const state = {
    url: location.href,
    code,
    title: text(part("job-details-title")),
    // Not every job page names the company in the same part (seen on 15.12: only a link, or only in the window).
    company: ["job-details-company-name", "job-details-company-link", "apply-flow-job-chip-company"].map((name) => text(part(name))).find(Boolean) ?? "",
    applyButton: text(applyButton),
    open: false,
    login: [...document.querySelectorAll('[data-nagish^="auth-form-"]')].some(shown),
    loading: shown(part("apply-flow-loading-modal")),
    success: shown(part("apply-flow-success-modal")),
  };
  const modal = part("apply-flow-modal");
  if (!modal || !shown(modal)) return state;
  state.open = true;
  state.jobTitle = text(part("apply-flow-job-chip-title", modal));

  // The resumes in the account: name, "נוסף בתאריך ...", and whether it is the chosen one.
  const list = part("apply-flow-cv-list", modal);
  state.cvsBusy = list?.getAttribute("aria-busy") === "true";
  state.cvs = parts("apply-flow-cv-item", modal).map((item) => {
    const radio = inputOf(part("apply-flow-cv-select-input", item), "radio") ?? item.querySelector("input[type=radio]");
    const spans = [...item.querySelectorAll("label span")].map(text).filter(Boolean);
    const added = spans.find((line) => /נוסף|\d{1,2}\/\d{1,2}\/\d{2,4}/.test(line)) ?? "";
    return { title: spans.find((line) => line !== added) ?? text(item), added, selected: Boolean(radio?.checked) };
  });
  state.noCvApply = Boolean(part("apply-flow-no-cv-notice", modal));
  state.cvLimit = text(part("cv-limit-notice", modal));
  const upload = part("apply-flow-cv-upload-button", modal);
  state.canUpload = Boolean(part("apply-flow-cv-file-input", modal)) && !upload?.disabled && !state.cvLimit;
  const uploadError = part("apply-flow-upload-error-modal");
  state.uploadError = shown(uploadError) ? text(uploadError).slice(0, 200) : "";

  // "כמה מילים למעסיק": opens with a button.
  const letter = part("apply-flow-preliminary-letter-field", modal);
  const letterField = letter?.matches("textarea") ? letter : letter?.querySelector("textarea");
  state.letter = letterField ? letterField.value : null; // null while closed

  // "דרישות חובה": each sentence is a box the user checks.
  state.questions = parts("apply-flow-screening-question-checkbox", modal).map((box) => {
    const input = inputOf(box, "checkbox");
    return { text: labelOf(input, box.closest("li") ?? box), checked: Boolean(input?.checked) };
  });

  const consentBox = part("apply-flow-consent-checkbox", modal) ?? part("apply-flow-consent-checkbox");
  const consent = inputOf(consentBox, "checkbox");
  state.consent = consent ? { text: labelOf(consent, consentBox), checked: consent.checked } : null;

  const submit = part("apply-flow-submit-button", modal) ?? part("apply-flow-submit-button");
  state.submit = submit ? { text: text(submit), disabled: Boolean(submit.disabled) } : null;
  state.error = text(part("apply-flow-error", modal));
  return state;
}

/**
 * Opens the application window with the job page's "הגשה" button. Not the button that leads to the
 * company's own site ("שלח/י באתר החברה"), and not when the window is open already. Returns what it pressed.
 */
export function drushimOpen() {
  const shown = (el) => el?.isConnected && el.getBoundingClientRect().width > 0;
  if (shown(document.querySelector('[data-nagish="apply-flow-modal"]'))) return "open";
  const button = ['[data-nagish="job-details-apply-button"]', '[data-nagish="job-details-apply-drawer-button"]']
    .map((selector) => document.querySelector(selector)).find(shown);
  if (!button) return "";
  const label = (button.innerText ?? "").replace(/\s+/g, " ").trim();
  if (/באתר/.test(label)) return `external:${label}`;
  button.click();
  return label || "הגשה";
}

/**
 * Fills "כמה מילים למעסיק" (only when it is empty) and makes sure the box that lets Drushim send the
 * resume to more jobs is not checked. Returns { letter, consent }:
 *   letter  "filled" | "kept" (something was written there already) | "none" (no words in the settings) | "missing"
 *   consent "unchecked" (it was checked, and the extension removed the mark) | "off" | "missing"
 */
export async function drushimFill(note) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const modal = document.querySelector('[data-nagish="apply-flow-modal"]');
  if (!modal) return null;
  const part = (name) => modal.querySelector(`[data-nagish="${name}"]`) ?? document.querySelector(`[data-nagish="${name}"]`);
  const fieldOf = () => {
    const field = part("apply-flow-preliminary-letter-field");
    return field?.matches("textarea") ? field : field?.querySelector("textarea") ?? null;
  };
  const result = { letter: "missing", consent: "missing" };

  if (note) {
    let field = fieldOf();
    const toggle = part("apply-flow-preliminary-letter-toggle");
    if (!field && toggle && toggle.getAttribute("aria-expanded") !== "true") {
      toggle.click();
      for (let wait = 0; wait < 10 && !field; wait++) {
        await sleep(100);
        field = fieldOf();
      }
    }
    if (field && field.value.trim()) result.letter = "kept";
    else if (field) {
      field.focus();
      // The prototype's setter, so that React sees a real change.
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, note);
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
      field.blur();
      result.letter = "filled";
    }
  } else result.letter = "none";

  const box = part("apply-flow-consent-checkbox");
  const consent = box?.matches("input[type=checkbox]") ? box : box?.querySelector("input[type=checkbox]");
  if (consent) {
    if (consent.checked) {
      consent.click();
      await sleep(100);
      result.consent = consent.checked ? "checked" : "unchecked";
    } else result.consent = "off";
  }
  return result;
}

/**
 * Hands the window's file input the extension's resume, as a picked file arrives. Drushim then
 * uploads it to the account and chooses it. Only on the user's press in the panel.
 *   file: { name, type, base64 }
 */
export function drushimUpload(file) {
  const input = document.querySelector('[data-nagish="apply-flow-modal"] [data-nagish="apply-flow-cv-file-input"]') ??
    document.querySelector('[data-nagish="apply-flow-cv-file-input"]');
  if (!input) return false;
  const bytes = Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0));
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], file.name, { type: file.type || "application/octet-stream", lastModified: Date.now() }));
  input.files = transfer.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}
