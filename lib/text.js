const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", bull: "•", hellip: "…" };

const decode = (text) =>
  text.replace(/&(#x?[\da-f]+|\w+);/gi, (whole, name) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

/** HTML to plain text, keeping one line per block. Service workers have no DOMParser. */
export function htmlToText(html) {
  // Greenhouse sends the markup itself entity-encoded.
  const markup = /<\w/.test(html) ? html : decode(html);
  return tidy(
    decode(
      markup
        .replace(/<(script|style)\b.*?<\/\1>/gis, "")
        .replace(/<br\s*\/?>|<\/?(p|div|li|ul|ol|h[1-6]|tr|section)\b[^>]*>/gi, "\n")
        .replace(/<[^>]+>/g, ""),
    ),
  );
}

export const tidy = (text) =>
  text
    .replace(/[ \t\r ]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Regex matching any of the given terms as whole words. Hebrew terms may carry
 * attached prefixes, as in "ובירושלים". Spaces also match hyphens and slashes.
 */
export function termsRegex(terms) {
  const parts = terms.map((term) => {
    const body = escapeRegex(term.trim().toLowerCase()).replace(/\\?[ -]+/g, "[\\s\\-־/]*");
    return /^[֐-׿]/.test(term.trim()) ? `[ובהלמשכ]{0,2}${body}` : body;
  });
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join("|")})(?![\\p{L}\\p{N}])`, "iu");
}

/**
 * "he" or "en": the language a posting or resume is written in. Hebrew texts in tech are full of
 * English terms (a Hebrew resume is about 60% Hebrew letters), and English ones may name a city in Hebrew.
 */
export function languageOf(text) {
  const hebrew = text.match(/[א-ת]/g)?.length ?? 0;
  const latin = text.match(/[a-z]/gi)?.length ?? 0;
  return hebrew > 0.25 * (hebrew + latin) ? "he" : "en";
}

export const splitList = (text) =>
  text
    .split(/[,\n;]/)
    .map((item) => item.trim())
    .filter(Boolean);
