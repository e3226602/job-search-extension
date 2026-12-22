import { splitList, termsRegex } from "./text.js";

// region -> city -> other spellings
const REGIONS = {
  "ירושלים והסביבה": {
    ירושלים: ["jerusalem", "har hotzvim"],
    "בית שמש": ["beit shemesh", "bet shemesh"],
    "מעלה אדומים": ["maale adumim", "ma'ale adumim"],
    "מבשרת ציון": ["mevaseret zion"],
    "גבעת זאב": ["givat zeev", "giv'at ze'ev", "givat ze'ev"],
    "ביתר עילית": ["ביתר", "beitar illit", "beitar ilit", "betar illit", "beitar"],
  },
  מרכז: {
    "תל אביב": ["tel aviv", "tel-aviv", "tlv", "תל-אביב"],
    "רמת גן": ["ramat gan"],
    "בני ברק": ["bnei brak", "bnei-brak", "bene beraq"],
    גבעתיים: ["givatayim", "giv'atayim"],
    "פתח תקווה": ["petah tikva", "petach tikva", "petah tiqwa", "petah tikvah", "petach tikvah", "פתח תקוה"],
    חולון: ["holon"],
    "בת ים": ["bat yam"],
    "ראש העין": ["rosh haayin", "rosh ha'ayin", "rosh haain"],
    "קריית אונו": ["kiryat ono", "קרית אונו"],
    "אור יהודה": ["or yehuda"],
    "גבעת שמואל": ["givat shmuel", "giv'at shmuel"],
    אלעד: ["elad"],
    לוד: ["lod"],
    "איירפורט סיטי": ["airport city", "קריית שדה התעופה", "קרית שדה התעופה"],
    יהוד: ["yehud", "yehud-monosson", "יהוד מונוסון"],
    "באר יעקב": ["be'er ya'akov", "beer yaakov", "be'er yaakov"],
    צריפין: ["tzrifin", "tzerifin", "sarafand", "מחנה צריפין"],
  },
  שרון: {
    הרצליה: ["herzliya", "herzliyya",
     "herzelia", "hertzliya", "herzlia", "herzeliya", "הרצלייה"],
    רעננה: ["raanana", "ra'anana", "ra’anana"],
    "כפר סבא": ["kfar saba", "kefar sava", "kfar sava"],
    "הוד השרון": ["hod hasharon", "hod-hasharon"],
    נתניה: ["netanya"],
    "רמת השרון": ["ramat hasharon"],
    קיסריה: ["caesarea"],
    חדרה: ["hadera"],
    "גן השומרון": ["gan hashomron", "gan shomron"],
  },
  שפלה: {
    רחובות: ["rehovot"],
    "ראשון לציון": ["rishon lezion", "rishon le zion", "rishon letzion", "rishon leziyyon", "ראשלצ"],
    "נס ציונה": ["ness ziona", "nes ziona"],
    מודיעין: ["modiin", "modi'in", "מודייען"],
    "מודיעין עילית": ["modiin illit", "modi'in illit", "modiin ilit", "modi'in ilit", "kiryat sefer", "קריית ספר", "קרית ספר"],
    יבנה: ["yavne", "yavneh"],
    גדרה: ["gedera"],
    רמלה: ["ramla"],
    אשדוד: ["ashdod"],
  },
  צפון: {
    חיפה: ["haifa"],
    יקנעם: ["yokneam", "yoqneam", "yokne'am", "יקנעם עילית"],
    "טירת כרמל": ["tirat carmel", "tirat hacarmel"],
    נשר: ["nesher"],
    כרמיאל: ["karmiel", "carmiel"],
    עפולה: ["afula"],
    נצרת: ["nazareth"],
    טבריה: ["tiberias"],
    צפת: ["safed", "tzfat"],
    "קריית שמונה": ["kiryat shmona"],
    "מגדל העמק": ["migdal haemek"],
    "קריית ביאליק": ["kiryat bialik"],
    "זכרון יעקב": ["zichron yaakov"],
    "נוף הגליל": ["nof hagalil", "nof ha'galil", "נצרת עילית"],
    שלומי: ["shlomi"],
    יפעת: ["yifat", "קיבוץ יפעת"],
  },
  דרום: {
    "באר שבע": ["beer sheva", "be'er sheva", "beersheba", "be’er sheva"],
    "קריית גת": ["kiryat gat", "qiryat gat"],
    אשקלון: ["ashkelon"],
    נתיבות: ["netivot"],
    אילת: ["eilat"],
    דימונה: ["dimona"],
    ירוחם: ["yeruham", "yerucham"],
  },
};

const REGION_ALIASES = {
  "ירושלים והסביבה": ["אזור ירושלים"],
  מרכז: ["גוש דן", "center", "central israel"],
  שרון: ["השרון", "sharon"],
  שפלה: ["השפלה"],
  צפון: ["הצפון", "north"],
  דרום: ["הדרום", "south", "נגב"],
};

const CITIES = Object.entries(REGIONS).flatMap(([region, cities]) =>
  Object.entries(cities).map(([city, spellings]) => ({ city, region, regex: termsRegex([city, ...spellings]) })),
);

const ISRAEL = termsRegex(["israel", "ישראל"]);

export const findCities = (text) => {
  const found = CITIES.filter(({ regex }) => regex.test(text));
  // "מודיעין" is also part of "מודיעין עילית"; keep the more specific name.
  return found.filter((a) => !found.some((b) => b !== a && b.city.startsWith(`${a.city} `))).map(({ city }) => city);
};

export const regionOf = (city) => CITIES.find((c) => c.city === city)?.region;

/** The English name of a known city, for forms in English: "מודיעין עילית" -> "Modiin Illit". Empty when unknown. */
export function englishName(text) {
  const [city] = findCities(text);
  const spelling = city && Object.values(REGIONS).map((cities) => cities[city]).find(Boolean)?.find((s) => /^[a-z]/i.test(s));
  return spelling ? spelling.replace(/(^|[\s-])\p{L}/gu, (start) => start.toUpperCase()) : "";
}

export const isInIsrael = (location) => ISRAEL.test(location) || findCities(location).length > 0;

/** The regions of a list of places: "ירושלים והסביבה, מודיעין עילית" → { ירושלים והסביבה, שפלה }. */
export function regionsOf(text) {
  return new Set([...parsePlaces(text).cities].map(regionOf).filter(Boolean));
}

/**
 * A pattern for any place in these regions, or one of these cities, by any spelling, and the regions' own
 * names ("השפלה", "גוש דן"). "מודיעין" alone is left out: it is also intelligence ("מודיעין עסקי" = BI),
 * so Modiin counts only by its full name.
 */
export function placesPattern(regions, cities = [], { names = true } = {}) {
  const terms = [];
  const addCity = (city) => {
    const spellings = Object.values(REGIONS).map((list) => list[city]).find(Boolean) ?? [];
    terms.push(...(city === "מודיעין" ? ["מודיעין מכבים רעות", "מודיעין-מכבים-רעות"] : [city]), ...spellings.filter((s) => s !== "מודייען"));
  };
  for (const region of regions) {
    // In free text some region names say little ("מרכז נתונים"): `names` false, or a function that picks
    // the regions whose names count, keeps only the cities of the others.
    if (typeof names === "function" ? names(region) : names) terms.push(region, ...(REGION_ALIASES[region] ?? []));
    Object.keys(REGIONS[region] ?? {}).forEach(addCity);
  }
  cities.forEach(addCity);
  return terms.length ? termsRegex([...new Set(terms)]) : null;
}

/** Turns "ירושלים, מרכז" into known cities and regions, and lists what wasn't recognized. */
export function parsePlaces(text) {
  const cities = new Set();
  const named = new Set(); // cities written by name, not through a region
  const unknown = [];
  for (const item of splitList(text)) {
    const exactCity = findCities(item);
    const region = Object.keys(REGIONS).find((name) => name === item || REGION_ALIASES[name].includes(item.toLowerCase()));
    if (region) Object.keys(REGIONS[region]).forEach((city) => cities.add(city));
    else if (exactCity.length) exactCity.forEach((city) => cities.add(city) && named.add(city));
    else unknown.push(item);
  }
  return { cities, named, unknown };
}
