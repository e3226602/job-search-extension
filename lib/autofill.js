// Filling in application forms, and sending them when the user turned that on.
// `autofill` only fills. Buttons pressed: one that opens a form (openForm), only when it is
// outside every form, and the form's send button (pressSend), which the panel presses only with
// automatic sending on and nothing required left empty.
// These functions run inside the open page through chrome.scripting, so each must stay
// self-contained: no imports and no references to outer variables.

/**
 * Finds the application form in this frame (the one with a resume upload and the most
 * personal-detail fields) and, when `apply` is true, fills it in.
 *   details: { fullName, firstName, lastName, email, phone, city, cityEn, link, years, note, noteEn, nameHe, nameEn, workIsrael, jobName?, heard? }
 *            (nameHe/nameEn: { fullName, firstName, lastName } in that language, chosen by the form's language)
 *            (jobName and heard only from the background apply, lib/auto-apply.js)
 *   file:    { name, type, base64 } or null
 * Without `apply` it changes nothing and returns { score, url }: how much this frame looks like
 * an application form, so the panel fills only the frame that holds it.
 * With `apply` it returns { filled, attached, attachNote, kept, toCheck, empty, open, language, nameFallback, send, steps, captcha }:
 * open: the questions left empty that may be answered later (fillAnswers), language "he"/"en" of the form,
 * nameFallback that the form's language had no name in the settings, so the other one went in.
 * send is the text of the form's send button, which is marked for pressSend ("" if none was found),
 * steps that the form goes on in another step ("Next"), captcha that it asks to prove one isn't a robot.
 */
export async function autofill(details, file, apply) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const clean = (text) => (text ?? "").replace(/[*✱]/g, " ").replace(/\s+/g, " ").trim().replace(/\s*:$/, "");
  const hebrew = (text) => /[א-ת]/.test(text);

  // ---------- Finding the fields, also inside open shadow roots (SmartRecruiters) ----------

  const controls = [];
  const collect = (root) => {
    controls.push(...root.querySelectorAll("input, textarea, select"));
    for (const node of root.querySelectorAll("*")) if (node.shadowRoot) collect(node.shadowRoot);
  };
  collect(document);

  const visible = (el) => {
    if (!el?.isConnected) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    // Off-screen fields are traps for robots.
    return rect.width > 2 && rect.height > 2 && rect.right > 0 && style.visibility !== "hidden" && style.display !== "none" &&
      (el.checkVisibility?.() ?? el.offsetParent !== null);
  };

  /** The nearest text before `anchor` inside its close containers: a label that isn't tied to the field. */
  const textBefore = (anchor, skip = anchor) => {
    for (let node = anchor.parentElement, depth = 0; node && depth < 3; node = node.parentElement, depth++) {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let found = "";
      for (let text; (text = walker.nextNode()); ) {
        if (skip.contains(text)) continue;
        if (!(text.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
        if (/^(?:SCRIPT|STYLE|OPTION|NOSCRIPT|BUTTON)$/.test(text.parentElement?.tagName) || !visible(text.parentElement)) continue;
        const value = text.nodeValue.trim();
        if (/[\p{L}\p{N}]/u.test(value)) found = value;
      }
      if (found) return found;
    }
    return "";
  };

  /** The label of a field as a person sees it, before cleaning (a "*" marks a required field). */
  // A label that wraps its field (a list of options, say) is read without the field's own text.
  // Text that only shows up later (suggestions, "Loading") is left out too.
  const labelText = (label) => {
    if (!label.querySelector("select, input, textarea")) return label.innerText;
    let text = "";
    const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode()); ) {
      const parent = node.parentElement;
      if (!parent.closest("select, textarea, button, [role=listbox], [role=option]") && visible(parent)) text += ` ${node.nodeValue}`;
    }
    return text;
  };
  const rawLabel = (el) => {
    const root = el.getRootNode();
    const byId = (ids) => ids.split(/\s+/).map((id) => root.getElementById?.(id)?.innerText ?? "").join(" ");
    const parts = [];
    // Sites often tie the same text to a field twice (a <label> and aria-labelledby).
    for (const text of [...[...(el.labels ?? [])].map(labelText), el.getAttribute("aria-labelledby") && byId(el.getAttribute("aria-labelledby")), el.getAttribute("aria-label")]) {
      if (clean(text) && !parts.some((part) => clean(part).includes(clean(text)))) parts.push(text);
    }
    if (parts.length) return parts.join(" ");
    // A field inside a web component: the component carries the label.
    const host = root instanceof ShadowRoot ? root.host : null;
    const hostLabel = host && (host.getAttribute("label") || host.getAttribute("aria-label") || [...(host.labels ?? [])].map((label) => label.innerText).join(" "));
    if (clean(hostLabel)) return hostLabel;
    return textBefore(el) || el.placeholder || el.title || "";
  };

  /** The question of a group of radio buttons or check boxes, not the label of one option. */
  const questionOf = (el) => {
    const legend = el.closest("fieldset")?.querySelector("legend")?.innerText;
    if (clean(legend)) return legend;
    const group = el.closest("[role=radiogroup], [role=group]");
    if (group) {
      const root = el.getRootNode();
      const named = group.getAttribute("aria-label") || root.getElementById?.(group.getAttribute("aria-labelledby") ?? "")?.innerText;
      if (clean(named)) return named;
    }
    // The smallest container that holds every option of the group.
    // Only in the same form: one1.co.il has four forms, each with its own box named "terms_agreement".
    const options = el.name ? controls.filter((other) => other.name === el.name && other.type === el.type && other.form === el.form) : [el];
    // A box of its own ("I agree to the terms") is named by its own label.
    if (options.length === 1) return rawLabel(el);
    let container = el.parentElement;
    while (container && !options.every((option) => container.contains(option))) container = container.parentElement;
    return (container && textBefore(container, container)) || "";
  };

  // Contact Form 7's acceptance box is required unless marked "optional", with nothing on the box saying so
  // (one1.co.il, 16.12: the site refused the form twice because the policy box was left unchecked).
  const required = (el, label) => el.required || el.getAttribute("aria-required") === "true" || /[*✱]|\(חובה\)|required/i.test(label) ||
    (el.type === "checkbox" && !!el.closest(".wpcf7-acceptance:not(.optional)"));
  const words = (text) => (text ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-[\]]+/g, " ").toLowerCase();

  // ---------- What each field asks for ----------

  const NOT_PERSONAL = /captcha|search|חיפוש|password|סיסמ|coupon|קופון|promo/;
  const NOT_A_NAME = /company|user|employer|refer|school|university|college|file|middle|nick|preferred|manager|חברה|ממליץ|מוסד|קובץ|משתמש|מנהל|שם האב|שם האם|בן\/בת זוג/;
  const KINDS = [
    ["emailAgain", (d) => /e-?mail|מייל|דוא/.test(d) && /confirm|repeat|re-?enter|again|verify|אימות|אמת|שוב|בשנית|חוזר/.test(d)],
    ["email", (d, el, ac) => el.type === "email" || ac === "email" || /e-?mail|אימייל|אי-מייל|אימי{0,2}ל|מייל|דוא["״'׳]?ל|דואר אלקטרוני/.test(d)],
    ["phone", (d, el, ac) => el.type === "tel" || /^tel/.test(ac) || /phone|mobile|cell|טלפון|נייד|פלאפון|סלולר|^טל['׳]?$/.test(d)],
    // Only with a value from the background apply (lib/auto-apply.js): the job's title, and how she came (her
    // answer 16.12.2026: "אתר החברה"). Typed in free text only, never chosen from a list. HMS asks both.
    ["jobName", (d, el) => el.tagName === "INPUT" && /שם או מספר (?:ה)?תפקיד|שם (?:ה)?(?:תפקיד|משרה)|מספר (?:ה)?(?:משרה|תפקיד)|position applied|job applied|applying for/.test(d) && !/נוכחי|אחרון|קודם|current|previous|last/.test(d)],
    ["heard", (d, el) => el.tagName === "INPUT" && el.getAttribute("role") !== "combobox" && !el.getAttribute("list") && /איך הגעת|כיצד הגעת|איך שמעת|כיצד שמעת|מאיפה שמעת|how did you hear|where did you hear|how did you find/.test(d)],
    // Not when its label or name says "full name" (Ness: id "mainFirstName", name "fullname", label "שם מלא").
    ["firstName", (d, el, ac) => ac === "given-name" || (/first ?name|given ?name|fname|שם פרטי/.test(d) && !/full ?name|שם מלא/.test(d) && !NOT_A_NAME.test(d))],
    ["lastName", (d, el, ac) => ac === "family-name" || (/last ?name|family ?name|surname|lname|שם משפחה/.test(d) && !/full ?name|שם מלא/.test(d) && !NOT_A_NAME.test(d))],
    ["fullName", (d, el, ac, parts) => ac === "name" || (!NOT_A_NAME.test(d) &&
      (/full ?name|your name|candidate name|שם מלא|שם ושם משפחה|שם המועמד|שם ומשפחה/.test(d) || parts.some((part) => /^(?:name|שם|שם:)$/.test(part.trim()))))],
    ["country", (d, el, ac) => ac === "country" || ac === "country-name" || (/country|מדינה|ארץ/.test(d) && !/code|קידומת|citizen|אזרחות|origin|לידה|birth/.test(d))],
    ["city", (d, el, ac) => ac === "address-level2" || (/city|town|location|address|residence|עיר|יישוב|ישוב|מקום מגורים|כתובת|מגורים|אזור מגורים/.test(d) &&
      !/preferred|desired|relocat|willing|office|e-?mail|מועדף|רילוקיישן|מייל/.test(d))],
    // Years of experience in all ("ותק", "כמה שנות נסיון יש לך?"), from the settings; not years with one tool.
    // `d` has "-" as a space already: "ב-C#" is "ב c#" (form-ai.js answers those from the years per skill).
    ["years", (d) => /ותק|שנות ני?סיון|years (?:of )?experience|experience \(years\)/.test(d) && !/\b(?:with|in)\b| עם |(?:^|\s)ב\s?[a-z.#]|ב[-־]/.test(d)],
    ["link", (d) => /linked ?in|לינקדאין|לינקדין|profile|פרופיל|portfolio|תיק עבודות|website|אתר אישי|github|גיטהאב|\burls?\b|קישור/.test(d) && !/twitter|facebook|instagram|טוויטר|פייסבוק/.test(d)],
  ];

  const NOTE = /הודעה|כמה מילים|מכתב מקדים|מכתב פני|cover ?letter|message/;
  const TEXT_TYPES = /^(?:text|email|tel|url|search|number|)$/;
  const fields = []; // { el, label, kind, required }
  const files = []; // file inputs
  for (const el of controls) {
    if (el.disabled || el.type === "hidden") continue;
    if (el.type === "file") {
      files.push(el);
      continue;
    }
    if (el.readOnly && el.tagName !== "SELECT" && el.getAttribute("role") !== "combobox") continue;
    if (!visible(el)) continue;
    // The hidden twin that list widgets keep for the browser's own checks (react-select).
    if (el.tagName === "INPUT" && TEXT_TYPES.test(el.type) && el.tabIndex < 0 && (el.getAttribute("aria-hidden") === "true" || getComputedStyle(el).opacity === "0")) continue;
    const label = el.type === "radio" || el.type === "checkbox" ? questionOf(el) : rawLabel(el);
    const field = { el, label: clean(label), required: required(el, label), kind: null };
    fields.push(field);
    // A short message to the employer, only from the words written in the settings.
    if (el.tagName === "TEXTAREA") {
      if (field.label.length <= 45 && NOTE.test(words(field.label))) field.kind = "note";
      continue;
    }
    const textLike = el.tagName === "SELECT" || (el.tagName === "INPUT" && TEXT_TYPES.test(el.type));
    if (!textLike) continue;
    // A long label is a question ("Tell us about your phone support experience"), not a detail.
    const parts = [field.label.length <= 45 ? field.label : "", el.name, el.id, (el.placeholder ?? "").length <= 45 ? el.placeholder ?? "" : "", el.getAttribute("aria-label") ?? ""];
    const described = words(parts.join(" | "));
    if (NOT_PERSONAL.test(described)) continue;
    const ac = (el.getAttribute("autocomplete") ?? "").toLowerCase();
    field.kind = KINDS.find(([, test]) => test(described, el, ac, parts.map(words)))?.[0] ?? null;
  }

  // ---------- Which form: the one with the resume upload and the most details ----------

  const formOf = (el) => {
    for (let node = el; node; node = node.parentElement ?? node.getRootNode().host) {
      if (node.tagName === "FORM") return node;
    }
    return document;
  };
  const NOT_RESUME = /cover|letter|מכתב|portfolio|תיק עבודות|photo|picture|image|תמונה|avatar|transcript|גיליון ציונים|תעוד|diploma|certificate/;
  const RESUME = /resume|résumé|\bcv\b|curriculum|קורות|קו["״]ח|קוח/;
  const fileLabel = (el) => words([rawLabel(el), el.name, el.id, el.accept, el.closest("[class*=upload i], [class*=file i]")?.innerText?.slice(0, 80)].join(" | "));
  // Drop areas that hide their file input (Dropzone, as on WordPress sites like Matrix).
  const dropAreas = [...document.querySelectorAll(".dropzone, .dz-clickable, [class*=dropzone i], [class*=drop-zone i]")].filter(visible);

  const forms = new Map();
  const formEntry = (form) => forms.get(form) ?? forms.set(form, { form, kinds: new Set(), fields: [], files: [], drops: [] }).get(form);
  for (const field of fields) {
    const entry = formEntry(formOf(field.el));
    entry.fields.push(field);
    if (field.kind) entry.kinds.add(field.kind);
  }
  // A file input is often hidden behind an "Attach" button, so its surroundings decide whether it is shown.
  const fileShown = (el) => visible(el) || visible(el.parentElement) || visible(el.parentElement?.parentElement);
  for (const el of files) if (fileShown(el) && !NOT_RESUME.test(fileLabel(el))) formEntry(formOf(el)).files.push(el);
  for (const area of dropAreas) formEntry(formOf(area)).drops.push(area);
  const scoreOf = (entry) => entry.kinds.size + (entry.files.length || entry.drops.length ? 3 : 0);
  const best = [...forms.values()].sort((a, b) => scoreOf(b) - scoreOf(a))[0];
  // A lone e-mail field (a newsletter) is not an application form.
  const score = best && scoreOf(best) >= 2 ? scoreOf(best) : 0;
  // `files`: the form has a place for the resume. A form without one may be the site's contact form.
  if (!apply) return { score, url: location.href, files: Boolean(score && (best.files.length || best.drops.length)) };
  if (!score) return null;

  // ---------- Filling ----------

  const report = { filled: [], attached: null, attachNote: "", kept: [], toCheck: [], empty: [], open: [], agreed: [], language: "", nameFallback: false, send: "", steps: false, captcha: false };

  // The form's language, from all its questions together (her request 27.12.2026): a form in English gets the details
  // in English, a Hebrew one in Hebrew, even where one label is a word in the other language ("Email", "LinkedIn").
  // As many of each: the page's language decides.
  const hebrewLabels = best.fields.filter(({ label }) => hebrew(label)).length;
  const englishLabels = best.fields.filter(({ label }) => !hebrew(label) && /[A-Za-z]{2}/.test(label)).length;
  const english = hebrewLabels !== englishLabels ? englishLabels > hebrewLabels
    : !/^he/i.test(document.documentElement.lang) && getComputedStyle(document.body ?? document.documentElement).direction !== "rtl";
  report.language = english ? "en" : "he";
  const done = new Set(); // kinds already filled: each detail goes to one field
  const touched = new Set(); // fields filled here, or that already had a value

  const setValue = (el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    // The prototype's setter, so frameworks that watch the field (React) see a real change.
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  };
  // The click was in the extension's panel, so the page has no focus: tell the field it got it.
  const focusOn = (el) => {
    el.focus();
    el.dispatchEvent(new FocusEvent("focus", { composed: true }));
    el.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }));
  };
  const deepAll = (selector, root = document, found = []) => {
    found.push(...root.querySelectorAll(selector));
    for (const node of root.querySelectorAll("*")) if (node.shadowRoot) deepAll(selector, node.shadowRoot, found);
    return found;
  };
  // The text of an element, including what its web components keep in their shadow roots.
  const deepText = (node) => {
    let text = node.innerText ?? "";
    if (clean(text)) return text;
    const walk = (current) => {
      if (current.nodeType === Node.TEXT_NODE) text += ` ${current.nodeValue}`;
      // As shown on screen: a component's shadow root, and its own children only through slots.
      if (current.shadowRoot) return walk(current.shadowRoot);
      // A <slot> shows text that lives outside the shadow root (SmartRecruiters' suggestions).
      const assigned = current.tagName === "SLOT" ? current.assignedNodes({ flatten: true }) : [];
      for (const child of assigned.length ? assigned : current.childNodes) if (!/^(?:STYLE|SCRIPT)$/.test(child.tagName)) walk(child);
    };
    walk(node);
    return text;
  };
  const isCombobox = (el) => el.getAttribute("role") === "combobox" || el.getAttribute("aria-autocomplete") === "list";
  const chooseOption = (select, test) => [...select.options].find((option) => option.value && test(clean(option.text)));

  const valueFor = (field) => {
    switch (field.kind) {
      case "fullName":
      case "firstName":
      case "lastName": {
        const own = (english ? details.nameEn : details.nameHe)?.[field.kind];
        if (own) return own;
        const other = (english ? details.nameHe : details.nameEn)?.[field.kind] || details[field.kind];
        if (other) report.nameFallback = true;
        return other;
      }
      case "city":
        return english && details.cityEn ? details.cityEn : details.city;
      case "country":
        return english ? "Israel" : "ישראל";
      case "emailAgain":
        return details.email;
      case "heard":
        return details.heard ? (english ? "Company website" : details.heard) : "";
      case "note":
        // Only in the form's language: from either settings field, by the letters it is written in.
        return [details.note, details.noteEn].find((note) => note && hebrew(note) === !english) ?? "";
      default:
        return details[field.kind];
    }
  };

  // The profile link goes to the field for its site (LinkedIn, GitHub), or else to the first general one.
  const linkSite = /linkedin/i.test(details.link) ? "linked" : /github/i.test(details.link) ? "github" : "";
  const linkFields = best.fields.filter((field) => field.kind === "link");
  const siteOf = (field) => (/linked|לינקד/.test(words(field.label + field.el.name)) ? "linked" : /github|גיטהאב/.test(words(field.label + field.el.name)) ? "github" : "");
  const linkTarget = linkFields.find((field) => siteOf(field) === linkSite) ?? linkFields.find((field) => !siteOf(field));
  for (const field of linkFields) if (field !== linkTarget) field.kind = null;

  const comboboxes = [];
  for (const field of best.fields) {
    const { el, kind } = field;
    const value = kind && valueFor(field);
    if (!value || done.has(kind)) continue;
    done.add(kind);
    touched.add(el);
    if (el.tagName === "SELECT") {
      const option = kind === "country" ? chooseOption(el, (text) => /israel|ישראל/i.test(text))
        : kind === "city" ? chooseOption(el, (text) => text === details.city || text.toLowerCase() === details.cityEn?.toLowerCase()) : null;
      if (el.value && el.selectedIndex > 0) report.kept.push({ label: field.label });
      else if (option) {
        setValue(el, option.value);
        report.filled.push({ label: field.label, value: clean(option.text) });
      } else {
        done.delete(kind);
        touched.delete(el);
      }
      continue;
    }
    if (el.value.trim()) {
      report.kept.push({ label: field.label });
      continue;
    }
    if (isCombobox(el)) {
      comboboxes.push({ field, value });
      continue;
    }
    setValue(el, value);
    el.dispatchEvent(new Event("blur"));
    report.filled.push({ label: field.label, value });
  }

  // Fields that suggest values as you type (country, city): pick the matching suggestion.
  for (const { field, value } of comboboxes) {
    const { el } = field;
    // Typed letter by letter with key presses: some lists (react-select) open only on a key.
    focusOn(el);
    for (const char of value) {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: char, bubbles: true, cancelable: true, composed: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, el.value + char);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: char }));
      el.dispatchEvent(new KeyboardEvent("keyup", { key: char, bubbles: true, composed: true }));
    }
    // Compared without spaces and marks, so "Modi'in Illit, Israel" fits "Modiin Illit".
    const bare = (text) => clean(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const wanted = field.kind === "country" ? ["israel", "ישראל"] : [bare(value)];
    let option = null;
    for (let wait = 0; wait < 10 && !option; wait++) {
      await sleep(250);
      const root = el.getRootNode();
      const list = root.getElementById?.(el.getAttribute("aria-controls") || el.getAttribute("aria-owns") || "-");
      const options = (list ? [...list.querySelectorAll("[role=option]")] : deepAll("[role=option]")).filter(visible);
      option = options.find((candidate) => wanted.some((text) => bare(deepText(candidate)).startsWith(text)) && !candidate.closest("button, [type=submit]"));
    }
    if (option) {
      // Some lists repeat the text for screen readers: "Jerusalem, Israel Jerusalem, Israel".
      const chosen = clean(deepText(option)).replace(/^(.+?) \1$/, "$1");
      option.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true, button: 0 }));
      option.click();
      report.filled.push({ label: field.label, value: chosen });
    } else report.toCheck.push({ label: field.label, value, note: "הוקלד. צריך לבחור מהרשימה שנפתחת, ואם העיר לא מופיעה בה, עיר קרובה" });
    el.blur();
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
  }

  // ---------- Consent boxes, only with automatic sending on, and only REQUIRED ones (her decisions, 15.12 and 29.12) ----------
  // A box that agrees to a policy (or names only the policy: "Privacy Policy"). Since 29.12 the other required ones too:
  // "ידוע לי ש...", newsletters, sharing the details, a declaration; each is listed in report.agreed. Never a box that
  // states a fact about her ("I have a driving licence", "I am over 18"), refuses, or agrees to pay: those wait for her.
  if (details.consent) {
    const POLICY = /privacy|cookie|פרטיות|עוגיות|תנאי (?:ה)?שימוש|terms (?:of use|of service|and conditions|& conditions)/i;
    const AGREE = /agree|accept|consent|acknowledge|have read|הסכמ|מסכימ|מאשר|קראתי/i;
    const NOT = /ידוע לי|newsletter|ניוזלטר|דיוור|marketing|שיווק|other (?:jobs|positions|roles|employers|opportunities)|משרות נוספות|משרות אחרות|future|עתידי|share|לשתף|העבר|third.part|צד שלישי|sms|whatsapp/i;
    const OTHER = /ידוע לי|מודע|מבינ|מצהיר|מתחייב|understand|aware|certify|confirm|declare|opt.?in|subscribe|receive|לקבל|קבלת/i;
    const CLAIM = /\bi (?:have|hold|possess|own|meet|live|reside)\b(?! (?:carefully |fully )?(?:read|reviewed|understood))|\bi(?:['’]m| am) (?:(?:at least|over|above) \d|an? |authori|eligible|legally|currently|able)|over 18|18 years|ברשותי|אני (?:בעל|עומד|גר|מתגורר|אזרח|מחזיק|בן |בת )|יש לי (?!זכות ל)|עומד\S* ב\S*דרישות|מעל גיל|גיל 18|\bpay\b|payment|לשלם|תשלום|חיוב/i;
    const REFUSES = /do not|don['’]?t|disagree|(?:איני|אינני|לא) (?:מסכימ|מסכים|מאשר|מעוני)/i;
    for (const field of best.fields) {
      const { el } = field;
      let text = clean(field.label);
      if (el.type === "checkbox" && field.required && !el.checked && !touched.has(el) && !(POLICY.test(text) && !NOT.test(text))) {
        if (text.length > 1000 || !(AGREE.test(text) || NOT.test(text) || OTHER.test(text)) || CLAIM.test(text) || REFUSES.test(text)) continue;
        el.click();
        if (!el.checked) continue;
        touched.add(el);
        const label = text.length > 120 ? `${text.slice(0, 120)}…` : text;
        report.agreed.push(label);
        report.filled.push({ label, value: "סומן, כי זו תיבת חובה (שליחה אוטומטית)" });
        continue;
      }
      // A radio with one option is named by that option ("I agree"): the question is the text before its list.
      if (el.type === "radio" && !POLICY.test(text)) text = clean(`${textBefore(el.closest("ul, ol, [role=radiogroup]") ?? el.parentElement)} ${text}`);
      if (!field.required || el.checked || touched.has(el) || !POLICY.test(text) || NOT.test(text) || text.length > 400) continue;
      if (el.type === "radio") {
        // A required question "Privacy Policy" whose option is "I agree" (Comeet): that option, if none is picked yet.
        const own = clean(rawLabel(el));
        const picked = best.fields.some((other) => other.el.type === "radio" && other.el.name === el.name && other.el.checked);
        if (picked || !/^(?:i agree|i accept|i consent|agree|accept|yes|כן|מסכימ|מסכים|מאשר|קראתי)/i.test(own) || /not|don['’]?t|disagree|לא /i.test(own)) continue;
      } else if (el.type !== "checkbox" || !(AGREE.test(text) || text.length <= 40)) continue;
      el.click();
      if (!el.checked) continue;
      touched.add(el);
      report.filled.push({ label: text.length > 80 ? `${text.slice(0, 80)}…` : text, value: "סומנה הסכמה (שליחה אוטומטית)" });
    }
  }

  // ---------- The right to work in Israel (her request 16.12.2026), only with that box ticked in the settings ----------
  // A question about the legal right to work, a work permit or visa sponsorship, for Israel or for "the country
  // where this role is based". Answered: allowed to work, no sponsorship needed. A question that names another
  // country is left alone, and so is a Yes/No question that asks both things at once (Yes would be wrong for one).
  if (details.workIsrael) {
    const NEEDS = /sponsor|(?:require|need)\w*[^?.]{0,30}(?:visa|permit)|(?:צריך|צריכה|זקוק|זקוקה|תצטרך|תצטרכי|נדרש|נדרשת|דורש|דורשת)[^?.]{0,30}(?:אשר[הת]|ויזה|היתר|חסות)|חסות|אשרת עבודה|היתר עבודה/i;
    const RIGHT = /legal(?:ly)?\b|right to work|authori[sz]|eligib|entitled to work|permitted to work|allowed to work|רשאי|זכאי|זכאות|זכות|מורשה|חוקי/i;
    const WORK = /work|employ|לעבוד|עבודה|תעסוקה/i;
    const ABROAD = /united states|america|canada|united kingdom|britain|england|europe|germany|france|ireland|netherlands|poland|india|australia|ארה["״]ב|ארצות הברית|אמריקה|קנדה|בריטניה|אנגליה|אירופה|גרמניה/i;
    const ABROAD_SHORT = /\bU\.?S\.?A?\b|\bUK\b|\bEU\b/; // capital letters only: "us" is a word
    // An option that says she may work and needs nothing, and one that says the opposite.
    const GOOD = /authori[sz]ed|eligible|no sponsorship|without (?:visa )?sponsorship|(?:not|n['’]t) (?:require|need)|i have (?:the )?(?:legal )?right|citizen|יש לי (?:זכות|אישור|היתר)|רשאי|זכאי|ללא (?:צורך|אשרה|ויזה|חסות)|לא (?:צריך|צריכה|זקוק|זקוקה|נדרש|נדרשת|דורש|דורשת)|אזרח/i;
    const BAD = /requires? (?:a |visa |work )*(?:sponsorship|visa|permit)|(?:will|would|do|i) (?:need|require)|need (?:a )?(?:visa|sponsor)|not (?:authori[sz]ed|eligible|a citizen)|(?:don['’]t|do not) have|לא רשאי|לא זכאי|אין לי|(?<!לא )(?:צריך|צריכה|זקוק|זקוקה|נדרש|נדרשת) (?:ל)?(?:אשר[הת]|ויזה|היתר|חסות)/i;
    const YES = /^(?:yes|כן)(?![\p{L}])/iu;
    const NO = /^(?:no|לא)(?![\p{L}])/iu;
    /** Which of the option texts to choose, or -1. */
    const pick = (question, texts) => {
      const good = texts.map((text, index) => (GOOD.test(text) && !BAD.test(text) ? index : -1)).filter((index) => index >= 0);
      if (good.length === 1) return good[0];
      if (good.length > 1) return -1;
      const asksRight = RIGHT.test(question);
      const asksNeed = NEEDS.test(question);
      const want = asksRight && !asksNeed ? YES : asksNeed && !asksRight ? NO : null;
      const matching = want ? texts.map((text, index) => (want.test(text) ? index : -1)).filter((index) => index >= 0) : [];
      return matching.length === 1 ? matching[0] : -1;
    };
    const asked = (question) => (NEEDS.test(question) || (RIGHT.test(question) && WORK.test(question))) &&
      (/israel|ישראל/i.test(question) || !(ABROAD.test(question) || ABROAD_SHORT.test(question)));
    const answered = (field, value) => report.filled.push({ label: field.label.length > 80 ? `${field.label.slice(0, 80)}…` : field.label, value: `${value} (זכות לעבוד בישראל)` });
    const groupsDone = new Set();
    for (const field of best.fields) {
      const { el, label } = field;
      if (touched.has(el) || !label || label.length > 400 || !asked(label)) continue;
      if (el.tagName === "SELECT") {
        if (el.value && el.selectedIndex > 0) continue;
        const options = [...el.options].filter((option) => option.value && !option.disabled);
        const index = pick(label, options.map((option) => clean(option.text)));
        if (index < 0) continue;
        setValue(el, options[index].value);
        touched.add(el);
        answered(field, clean(options[index].text));
      } else if (el.type === "radio") {
        const key = el.name || el;
        if (groupsDone.has(key)) continue;
        groupsDone.add(key);
        const group = el.name ? best.fields.filter((other) => other.el.type === "radio" && other.el.name === el.name).map((other) => other.el) : [el];
        if (group.some((option) => option.checked)) continue;
        const index = pick(label, group.map((option) => clean(rawLabel(option))));
        if (index < 0) continue;
        group[index].click();
        if (!group[index].checked) continue;
        for (const option of group) touched.add(option);
        answered(field, clean(rawLabel(group[index])));
      } else if (el.tagName === "INPUT" && isCombobox(el) && !el.value.trim()) {
        // A list that opens on a key (react-select, as Greenhouse asks it): read its options and click one.
        const control = el.closest("[class*=control i], [class*=container i]");
        if (control && control.querySelector("[class*=single-value i], [class*=singleValue i]")) continue;
        focusOn(el);
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", keyCode: 40, bubbles: true, cancelable: true, composed: true }));
        let options = [];
        for (let wait = 0; wait < 8 && !options.length; wait++) {
          await sleep(250);
          const root = el.getRootNode();
          const list = root.getElementById?.(el.getAttribute("aria-controls") || el.getAttribute("aria-owns") || "-");
          options = (list ? [...list.querySelectorAll("[role=option]")] : deepAll("[role=option]")).filter(visible);
        }
        const index = pick(label, options.map((option) => clean(deepText(option))));
        if (index < 0) {
          el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true, composed: true }));
          el.blur();
          continue;
        }
        const chosen = clean(deepText(options[index]));
        options[index].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true, button: 0 }));
        options[index].click();
        el.blur();
        el.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
        touched.add(el);
        answered(field, chosen);
      }
    }
  }

  // ---------- Log-On ticks newsletters and WhatsApp in advance: unticked (her decision, 16.12.2026) ----------
  if (/(?:^|\.)log-on\.com$/.test(location.hostname)) {
    for (const field of best.fields) {
      const { el } = field;
      const text = clean(field.label);
      if (el.type !== "checkbox" || !el.checked || field.required || touched.has(el) || !/דיוור|whats ?app|וואטסאפ|ווטסאפ/i.test(text)) continue;
      el.click();
      if (el.checked) continue;
      touched.add(el);
      report.filled.push({ label: text.length > 80 ? `${text.slice(0, 80)}…` : text, value: "הוסר הסימון" });
    }
  }

  // ---------- The resume file ----------

  if (file) {
    const bytes = Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0));
    const attachment = new File([bytes], file.name, { type: file.type || "application/octet-stream", lastModified: Date.now() });
    const transfer = new DataTransfer();
    transfer.items.add(attachment);
    const input = best.files.find((el) => RESUME.test(fileLabel(el))) ?? best.files[0];
    const area = best.drops[0];
    if (input?.files?.length || area?.querySelector(".dz-preview, .dz-file-preview")) report.attachNote = "כבר היה מצורף קובץ, ולא הוחלף";
    else if (area && (!input || area.contains(input) || !visible(input.parentElement))) {
      // A drop area: hand it the file the way a dragged file arrives.
      for (const type of ["dragenter", "dragover", "drop"]) area.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
      report.attached = file.name;
    } else if (input) {
      input.files = transfer.files;
      input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      report.attached = file.name;
    } else report.attachNote = "לא נמצא בטופס מקום לצרף קובץ";
  }

  // ---------- What is left for the user ----------

  await sleep(300);
  for (const old of deepAll("[data-my-jobs-q]")) old.removeAttribute("data-my-jobs-q");
  const shown = new Set();
  const mark = (el) => {
    el.style.outline = "2px dashed #d97706";
    el.style.outlineOffset = "2px";
    el.addEventListener("input", () => (el.style.outline = ""), { once: true });
    el.addEventListener("change", () => (el.style.outline = ""), { once: true });
  };
  for (const field of best.fields) {
    const { el, label } = field;
    // "Select..." is the placeholder of a list whose question is listed already.
    if (!label || shown.has(label) || touched.has(el) || /^(?:select|choose|בחר|בחירה)\S*\W*$/i.test(label)) continue;
    let empty;
    if (el.type === "radio") empty = !best.fields.some((other) => other.el.type === "radio" && other.el.name === el.name && other.el.checked);
    else if (el.type === "checkbox") empty = field.required && !el.checked; // optional boxes (newsletters, consent to keep data) stay as they are
    else if (el.tagName === "SELECT") empty = !el.value || el.selectedIndex <= 0;
    else empty = !el.value.trim();
    if (!empty) continue;
    shown.add(label);
    report.empty.push({ label, required: field.required, choice: el.type === "checkbox" });
    // A question that may be answered after this (form-ai.js, fillAnswers): a short text or number, a list, or a choice
    // of a few. Never a box to tick, a long text, a list that opens as you type, or a contact detail.
    const id = report.open.length;
    const ask = (type, options, marked) => {
      for (const node of marked) node.setAttribute("data-my-jobs-q", String(id));
      report.open.push({ id, label: label.slice(0, 300), required: field.required, type, options: options.slice(0, 40) });
    };
    if (el.type === "radio") {
      const group = el.name ? best.fields.filter((other) => other.el.type === "radio" && other.el.name === el.name).map((other) => other.el) : [el];
      if (group.length > 1) ask("radio", group.map((option) => clean(rawLabel(option))), group);
    } else if (el.tagName === "SELECT") ask("select", [...el.options].filter((option) => option.value && !option.disabled).map((option) => clean(option.text)), [el]);
    else if (el.tagName === "INPUT" && /^(?:text|number|)$/.test(el.type) && !isCombobox(el) && !el.getAttribute("list")) ask(el.type === "number" ? "number" : "text", [], [el]);
    if (el.type !== "radio") mark(el);
    else {
      // The whole question: the smallest container that holds all its options.
      const options = best.fields.filter((other) => other.el.type === "radio" && other.el.name === el.name).map((other) => other.el);
      let box = el.parentElement;
      while (box && !options.every((option) => box.contains(option))) box = box.parentElement;
      mark(box ?? el);
    }
  }

  // ---------- The send button, for automatic sending ----------

  for (const old of deepAll("[data-my-jobs-send]")) old.removeAttribute("data-my-jobs-send");
  const SEND = /submit|send|apply|שליח|שלח|הגש|להגשה/i;
  const NEXT = /^(?:next|continue|proceed|המשך|הבא|לשלב הבא|שלב הבא)(?:\s|$|[^\p{L}])/iu;
  const NOT_SEND = /cancel|back|save|draft|clear|reset|delete|remove|upload|attach|linked ?in|indeed|google|facebook|ביטול|חזרה|שמיר|ניקוי|טיוטה|מחיק|הסר|העלא|צירוף|צרף/i;
  const buttonText = (button) => clean(button.tagName === "INPUT" ? button.value : deepText(button) || button.getAttribute("aria-label") || button.title || "");
  const inForm = best.form === document ? null : best.form;
  const buttons = deepAll("button, input[type=submit], input[type=image], input[type=button], [role=button]", inForm ?? document)
    .filter((button) => visible(button) && !button.disabled && buttonText(button).length <= 40);
  const sends = (button) => button.type === "submit" || button.type === "image";
  const candidates = buttons.filter((button) => !NOT_SEND.test(buttonText(button)) && !NEXT.test(buttonText(button)));
  // Only a button that says it sends ("Submit application", "שליחת מועמדות"); without a <form>, a real button.
  // A send button with other words is left alone: in SmartRecruiters "Country code" is one.
  const send = candidates.find((button) => SEND.test(buttonText(button)) && (inForm || sends(button) || button.tagName === "BUTTON"));
  if (send) {
    send.setAttribute("data-my-jobs-send", "");
    report.send = buttonText(send);
  } else report.steps = buttons.some((button) => NEXT.test(buttonText(button)));

  // A box or puzzle to prove one isn't a robot. The invisible kind (the reCAPTCHA badge) asks nothing.
  const robotCheck = /recaptcha\/(?:api2|enterprise)\/(?:anchor|bframe)|hcaptcha\.com|challenges\.cloudflare\.com/;
  report.captcha = [...document.querySelectorAll("iframe")].some((frame) => robotCheck.test(frame.src) && visible(frame) && !frame.closest(".grecaptcha-badge")) ||
    [...document.querySelectorAll(".g-recaptcha, .h-captcha, .cf-turnstile")].some((box) => visible(box) && box.dataset.size !== "invisible" && !box.closest(".grecaptcha-badge"));
  return report;
}

/**
 * Puts in answers to the questions autofill left open (report.open; form-ai.js finds the answers):
 * [{ id, value }] for a text or number, [{ id, option }] for a list or a choice (the option's place in `open.options`).
 * A field that got a value meanwhile is left as it is. Returns the ids put in. Each answered field gets a purple frame.
 */
export function fillAnswers(answers) {
  const all = (root, found = []) => {
    found.push(...root.querySelectorAll("[data-my-jobs-q]"));
    for (const node of root.querySelectorAll("*")) if (node.shadowRoot) all(node.shadowRoot, found);
    return found;
  };
  const marked = all(document);
  const done = [];
  const setValue = (el, value) => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  };
  const frame = (el) => {
    el.style.outline = "2px dashed #7c3aed";
    el.style.outlineOffset = "2px";
  };
  for (const answer of answers) {
    const els = marked.filter((el) => el.getAttribute("data-my-jobs-q") === String(answer.id));
    const [el] = els;
    if (!el?.isConnected) continue;
    if (el.type === "radio") {
      if (els.some((option) => option.checked) || !els[answer.option]) continue;
      els[answer.option].click();
      if (!els[answer.option].checked) continue;
      let box = el.parentElement;
      while (box && !els.every((option) => box.contains(option))) box = box.parentElement;
      frame(box ?? el);
    } else if (el.tagName === "SELECT") {
      const options = [...el.options].filter((option) => option.value && !option.disabled);
      if ((el.value && el.selectedIndex > 0) || !options[answer.option]) continue;
      setValue(el, options[answer.option].value);
      frame(el);
    } else {
      if (el.value.trim() || typeof answer.value !== "string" || !answer.value) continue;
      el.focus();
      setValue(el, answer.value);
      el.dispatchEvent(new Event("blur"));
      if (!el.value) continue; // a number field that refused the text
      frame(el);
    }
    done.push(answer.id);
  }
  return done;
}

/**
 * Scrolls to the "I'm not a robot" box and frames it, for her to tick. It is only shown to her: the extension never
 * ticks it (29.12.2026). Runs in the form's frame. Returns whether one was found.
 */
export function showRobotCheck() {
  const box = [...document.querySelectorAll(".g-recaptcha, .h-captcha, .cf-turnstile, iframe")].find((el) => {
    if (el.tagName === "IFRAME" && !/recaptcha\/(?:api2|enterprise)\/anchor|hcaptcha\.com|challenges\.cloudflare\.com/.test(el.src)) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== "hidden" && el.dataset.size !== "invisible" && !el.closest(".grecaptcha-badge");
  });
  if (!box) return false;
  box.style.outline = "3px solid #f59e0b";
  box.style.outlineOffset = "4px";
  box.scrollIntoView({ block: "center" });
  return true;
}

/**
 * Whether she has ticked the robot check: the widget then puts its answer in a hidden field of the form. Only reads
 * whether that field is empty. Runs in the form's frame. Returns { there: the send button is still there, ticked }.
 */
export function robotState() {
  const send = document.querySelector("[data-my-jobs-send]");
  const answers = [...(send?.closest("form") ?? document).querySelectorAll("[name^=g-recaptcha-response], [name^=h-captcha-response], [name^=cf-turnstile-response]")];
  return { there: Boolean(send), ticked: answers.some((field) => field.value && !field.closest(".grecaptcha-badge")) };
}

/** Presses the send button that autofill marked in this frame. Returns whether it was still there. */
export function pressSend() {
  const find = (root) => root.querySelector("[data-my-jobs-send]") ??
    [...root.querySelectorAll("*")].map((node) => node.shadowRoot && find(node.shadowRoot)).find(Boolean) ?? null;
  const button = find(document);
  if (!button?.isConnected) return false;
  button.scrollIntoView({ block: "center" });
  button.click();
  return true;
}

/**
 * What a frame shows around sending: how many times it thanks for applying, its error messages
 * and invalid fields. Read in every frame before pressing and again after, to compare.
 */
export function sendState() {
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== "hidden" && (el.checkVisibility?.() ?? true);
  };
  const THANKS = /thank(?:s| you)|application (?:was |has been )?(?:submitted|received|sent)|we(?:'ve| have) received|successfully (?:submitted|sent|applied)|you(?:'ve| have) (?:successfully )?applied|תודה|קיבלנו|התקבל(?:ה|ו)?(?=[\s.!,]|$)|הוגש(?:ה|ו)? בהצלחה|נשלח(?:ה|ו)? בהצלחה/gi;
  const thanks = ((document.body?.innerText ?? "").match(THANKS) ?? []).length;
  const errors = [];
  for (const box of document.querySelectorAll("[role=alert], [aria-live=assertive], [class*=error i], [class*=invalid i]")) {
    if (box.matches("input, select, textarea, form, body, html") || !visible(box)) continue;
    // Only the innermost message, not each box around it.
    if (box.querySelector("[role=alert], [class*=error i], [class*=invalid i]")) continue;
    const line = box.innerText.replace(/\s+/g, " ").trim();
    if (line && line.length <= 160 && !errors.includes(line)) errors.push(line);
  }
  const form = document.querySelector("[data-my-jobs-send]")?.closest("form");
  const invalid = [...document.querySelectorAll("[aria-invalid=true]"), ...(form ? form.querySelectorAll(":invalid") : [])]
    .filter((el) => !el.matches("form, fieldset") && el.type !== "hidden" && visible(el));
  return { url: location.href, thanks, errors: errors.slice(0, 6), invalid: new Set(invalid).size, sendThere: Boolean(document.querySelector("[data-my-jobs-send]")),
    sendLabel: ((el) => (el?.innerText || el?.value || "").replace(/\s+/g, " ").trim().slice(0, 40))(document.querySelector("[data-my-jobs-send]")) };
}

/**
 * Opens an application form that waits behind a button, such as "Apply for this job" (Comeet)
 * or "העלאת קובץ קורות חיים" (Matrix). Only a button outside every form is pressed, so it can
 * never be one that sends. Returns whether one was pressed. Runs inside the page, like autofill.
 */
export function openForm() {
  const OPEN = /הגש(?:ת|ה|ו)?\s*מועמדות|הגישו|הגישי|שליחת\s*(?:קורות|קו["״]ח)|^שלח(?:\/?י|ו)?\s*(?:קורות|קו["״]ח)|עלא?ת\s*(?:קובץ\s*)?(?:קורות|קו["״]ח)|^apply(?:\s+(?:now|here|for this (?:job|position|role)))?$|i'?m interested|submit (?:your )?(?:cv|resume)/i;
  const OTHER_SITE = /linked ?in|indeed|google|facebook|easy apply/i;
  // Log-On's "שלח/י קו"ח של חבר" sends a friend's CV: never that one.
  const FRIEND = /חבר|friend/i;
  // On a page that lists many jobs, only the button of the job that focusJob opened.
  const root = document.querySelector("[data-my-jobs-focus]") ?? document;
  const button = [...root.querySelectorAll("button, [role=button], a[href^='#'], input[type=button]")].find((el) => {
    // An <input type=button> shows its value (Kedem: "הגישי מועמדות").
    const text = (el.innerText || el.getAttribute("aria-label") || (el.type === "button" ? el.value : "") || "").replace(/\s+/g, " ").trim();
    const rect = el.getBoundingClientRect();
    // A button belongs to a form (el.form) only when it could send it; Comeet's "Apply" belongs to none.
    return text.length <= 40 && OPEN.test(text) && !OTHER_SITE.test(text) && !FRIEND.test(text) && !el.form && !el.closest("form") && rect.width > 0 && rect.height > 0;
  });
  button?.click();
  return Boolean(button);
}

/**
 * On a page that lists many jobs in one place (ONE's careers page), finds the job titled `title`,
 * opens it when it is folded (an accordion), scrolls to it and marks it, so openForm presses only
 * its button. Clicks only the job's own header, never a link to another page. Returns whether found.
 */
export async function focusJob(title) {
  const norm = (text) => (text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const wanted = norm(title);
  if (!wanted) return false;
  const all = [...document.querySelectorAll("body *")].filter((el) => !/^(?:SCRIPT|STYLE|NOSCRIPT|OPTION|TITLE)$/.test(el.tagName));
  const exact = all.filter((el) => norm(el.textContent) === wanted);
  // The innermost element whose text is the title.
  const heading = exact.find((el) => !exact.some((other) => other !== el && el.contains(other)));
  if (!heading) return false;
  document.querySelectorAll("[data-my-jobs-focus]").forEach((el) => el.removeAttribute("data-my-jobs-focus"));
  // The job's box: the largest container holding this title and no other job's title, which is an
  // element like this one (span.job_title on ONE).
  const like = heading.tagName.toLowerCase() + [...heading.classList].map((name) => `.${CSS.escape(name)}`).join("");
  let box = heading;
  for (let depth = 0; depth < 8 && box.parentElement && box.parentElement !== document.body; depth++) {
    if (box.parentElement.querySelectorAll(like).length > 1) break;
    box = box.parentElement;
  }
  // A folded job opens with a click on its header: a "#" link or a button, not a link that leaves the page.
  const toggle = heading.closest("[aria-expanded], a[href='#'], a[href^='#'], button, [role=button]");
  if (toggle && box.contains(toggle) && toggle.getAttribute("aria-expanded") !== "true") {
    const href = toggle.getAttribute("href");
    if (toggle.tagName !== "A" || !href || href.startsWith("#")) toggle.click();
  }
  box.setAttribute("data-my-jobs-focus", "");
  await new Promise((resolve) => setTimeout(resolve, 600));
  heading.scrollIntoView({ block: "center" });
  box.style.outline = "3px solid #f59e0b";
  box.style.outlineOffset = "4px";
  return true;
}

/**
 * Moves the focus into the frame that holds the form: inside a frame from another site, Chrome lets
 * a field take the focus only when the frame has it, and lists such as "Country" open only then.
 * Runs in the top page.
 */
export function focusFrame(url) {
  const same = (src) => {
    try {
      const a = new URL(src, location.href);
      const b = new URL(url);
      return a.origin === b.origin && (a.pathname === b.pathname || !document.querySelector(`iframe[src^="${b.origin}"]`));
    } catch {
      return false;
    }
  };
  const frame = [...document.querySelectorAll("iframe")].find((element) => same(element.src)) ??
    [...document.querySelectorAll("iframe")].find((element) => {
      try {
        return new URL(element.src, location.href).origin === new URL(url).origin;
      } catch {
        return false;
      }
    });
  frame?.focus();
  return Boolean(frame);
}
