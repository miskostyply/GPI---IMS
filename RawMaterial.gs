/**
 * GPI RAW MATERIAL STOCK — second page of the same web app  ·  v1, 22 Nov 2026
 * Opens with the same web app link + ?view=rm  (the Finished goods page has a switch to it).
 *
 * Reads the live RM IMS workbook "RM IMS_MAIN DATA_2026":
 *   RM LIST + GRADE  -> every item line (green core / fali split into Grade A, B, C)
 *   OPENING STOCK    -> opening qty per item + grade
 *   FMS DATA         -> every FMS entry counted in stock (Peeling, Fali, Dryer, Film Face)
 *   SETTINGS!B2      -> IMS start date
 * So it always shows the same numbers as the RM IMS month tabs and the STOCK NOW tab.
 */
const RMDASH = {
  IMS_ID: '1_kO2J4WLuzlZh8w5lBr-XG2OLE9kOY0C2Y09MPtCFOQ', // RM IMS_MAIN DATA_2026
  CACHE_KEY: 'rmDash_v1',
  CACHE_SECONDS: 300 // 5 minutes; "Update now" skips the cache
};

/** Called by doGet() when the link has ?view=rm */
function rawMaterialPage_() {
  return HtmlService.createHtmlOutputFromFile('RawMaterialPage')
    .setTitle('GPI Raw Material Stock')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** Everything the raw material page needs, as one JSON text. */
function getRawMaterialData() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(RMDASH.CACHE_KEY);
  if (hit) return hit;
  const out = buildRawMaterialData_();
  try {
    cache.put(RMDASH.CACHE_KEY, out, RMDASH.CACHE_SECONDS);
  } catch (err) {
    // Too big for the cache: no problem, the next visit reads the sheet again.
  }
  return out;
}

/** "Update now" button on the raw material page. */
function refreshRawMaterialAndGet() {
  CacheService.getScriptCache().remove(RMDASH.CACHE_KEY);
  return getRawMaterialData();
}

function buildRawMaterialData_() {
  const ss = SpreadsheetApp.openById(RMDASH.IMS_ID);
  const tz = ss.getSpreadsheetTimeZone() || 'Asia/Kolkata';
  const txt = (v) => String(v == null ? '' : v).trim();
  const num = (v) => {
    const x = Number(v);
    return isFinite(x) ? x : 0;
  };
  const day = (v) => (v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : '');
  const rows = (name, cols) => {
    const sh = ss.getSheetByName(name);
    if (!sh) throw new Error('Tab "' + name + '" is missing in RM IMS_MAIN DATA_2026');
    const n = sh.getLastRow();
    return n > 1 ? sh.getRange(2, 1, n - 1, cols).getValues() : [];
  };

  const settings = ss.getSheetByName('SETTINGS');
  const startDate = settings ? day(settings.getRange('B2').getValue()) : '';

  // SKU | CATEGORY | ITEM | SIZE | GREEN/DRY | GRADE | UNIT | ITEM NAME
  const lines = rows('RM LIST + GRADE', 8)
    .filter((r) => txt(r[0]))
    .map((r) => [txt(r[0]), txt(r[1]), txt(r[2]), txt(r[3]), txt(r[4]), txt(r[5]) || '-', txt(r[6]), txt(r[7])]);

  // SKU | GRADE | ITEM NAME | UNIT | OPENING QTY
  const opening = {};
  rows('OPENING STOCK', 5).forEach((r) => {
    const sku = txt(r[0]);
    if (!sku) return;
    const k = sku + '|' + (txt(r[1]) || '-');
    opening[k] = (opening[k] || 0) + num(r[4]);
  });

  // DATE | ENTRY TIME | PROCESS | FMS CODE | RM CODE | GRADE | ITEM NAME | UNIT | PRO | CON | NOTE | COUNTED? | PROBLEM
  const mv = [];
  const issues = [];
  rows('FMS DATA', 13).forEach((r) => {
    if (!txt(r[2]) || txt(r[11]) !== 'YES') return; // only entries counted in stock
    const d = day(r[0]);
    const t = r[1] instanceof Date ? Utilities.formatDate(r[1], tz, 'HH:mm') : '';
    const key = txt(r[4]) + '|' + (txt(r[5]) || '-');
    const pro = num(r[8]);
    const con = num(r[9]);
    if (d) mv.push([d, t, txt(r[2]), txt(r[3]), key, pro, con, txt(r[10])]);
    if (txt(r[12]) || !d) issues.push([d, t, txt(r[2]), txt(r[3]), key, txt(r[6]), pro, con, txt(r[12]) || 'Date not valid']);
  });

  return JSON.stringify({
    updated: Utilities.formatDate(new Date(), tz, 'dd-MM-yyyy HH:mm'),
    today: Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'),
    startDate: startDate,
    lines: lines,
    opening: opening,
    mv: mv,
    issues: issues,
    sheetUrl: ss.getUrl()
  });
}
