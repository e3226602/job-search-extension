import { tidy } from "./text.js";

async function pdfText(buffer) {
  const pdfjs = await import("../vendor/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdf.worker.min.mjs");
  // verbosity 0: errors only. The warnings are mostly about drawing the fonts; text read wrong is caught by garbled().
  const pdf = await pdfjs.getDocument({ data: buffer, verbosity: 0 }).promise;
  const pages = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    const { items } = await (await pdf.getPage(number)).getTextContent();
    pages.push(items.map((item) => item.str + (item.hasEOL ? "\n" : "")).join(""));
  }
  return pages.join("\n\n");
}

/** Text that came out as signs instead of words (a font whose letters can't be read): over 3% broken characters, or hardly any letters. */
export function garbled(text) {
  const signs = text.replace(/\s/g, "");
  const broken = (signs.match(/[\uFFFD\uE000-\uF8FF\u0000-\u001F\u007F-\u009F]/g) ?? []).length;
  const letters = (signs.match(/[א-תa-z]/gi) ?? []).length;
  return broken > signs.length * 0.03 || letters < signs.length * 0.5;
}

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Reads a resume on this computer. The original file is kept too, for attaching to applications. */
export async function readResume(file) {
  const type = file.name.split(".").pop().toLowerCase();
  let text;
  if (type === "pdf") text = await pdfText(await file.arrayBuffer());
  else if (type === "docx") text = (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
  else if (type === "txt") text = await file.text();
  else throw new Error("אפשר לטעון קובץ PDF, docx או txt בלבד.");

  text = tidy(text);
  if (text.length < 100) throw new Error("לא נמצא טקסט בקובץ. ייתכן שזו תמונה סרוקה; אפשר לטעון במקומה קובץ Word.");
  if (garbled(text)) throw new Error("הטקסט בקובץ יצא משובש, ולכן הוא לא נטען. אפשר לטעון במקומו קובץ Word.");
  return {
    name: file.name.replace(/\.\w+$/, ""),
    text,
    // modified: when the file itself was last changed; loadedAt: when it was loaded here.
    // Both compare it with the resumes kept on job boards (drushim-panel.js).
    file: { name: file.name, type: file.type, base64: await toBase64(file), modified: file.lastModified || null },
    loadedAt: Date.now(),
  };
}
