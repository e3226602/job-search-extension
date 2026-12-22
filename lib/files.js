import { tidy } from "./text.js";

async function pdfText(buffer) {
  const pdfjs = await import("../vendor/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdf.worker.min.mjs");
  const pdf = await pdfjs.getDocument({ data: buffer }).promise;
  const pages = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    const { items } = await (await pdf.getPage(number)).getTextContent();
    pages.push(items.map((item) => item.str + (item.hasEOL ? "\n" : "")).join(""));
  }
  return pages.join("\n\n");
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
  return {
    name: file.name.replace(/\.\w+$/, ""),
    text,
    // modified: when the file itself was last changed; loadedAt: when it was loaded here.
    // Both compare it with the resumes kept on job boards (drushim-panel.js).
    file: { name: file.name, type: file.type, base64: await toBase64(file), modified: file.lastModified || null },
    loadedAt: Date.now(),
  };
}
