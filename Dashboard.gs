/**
 * GPI FINISHED GOODS STOCK — WEB APP  ·  v1, 28 Oct 2026
 * Add this file (and the HTML file StockDashboardPage.html) to the Apps Script project of "GPI Stock Report (for Tally)",
 * next to GPI_StockReport.gs. Deploy > New deployment > Web app.
 *
 * It shows the same numbers as the Claude dashboard, read from the report sheet
 * (which GPI_StockReport.gs refreshes every hour with the same calculation).
 * Anyone you give the link to can open it in a normal browser — no Claude account needed.
 */
const DASH = {
  SKU_ID: '1kaEncrPmLT_hzzTc7lu9iIxLUbYyVxH5KNcsMDc1liM', SKU_TAB: 'FINISH GOODS', // product master (New SKU) for the step-by-step finder
  REPORT_ID: '1keDVcInN0170-4_DQM5kOUtCofOSpbLk6_Y1axIp7l0',   // GPI Stock Report (for Tally)
  INPUTS_ID: '1LSRzYeVEdXXhlb1rqpJp4nWvZxfJuPUN0LdwRH2pdLo'    // GPI IMS Inputs
};

function doGet(e) {
  if (e && e.parameter && e.parameter.view === 'rm') return rawMaterialPage_(); // Raw material page
  return HtmlService.createHtmlOutputFromFile('StockDashboardPage')
    .setTitle('GPI Finished Goods Stock')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** Everything the page needs, as one compact JSON text. */
function getDashboardData() {
  const tz = Session.getScriptTimeZone();
  const iso = (v) => (v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : String(v || '').trim());
  const rep = SpreadsheetApp.openById(DASH.REPORT_ID);
  const rows = (name, cols) => {
    const sh = rep.getSheetByName(name);
    return sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, cols).getValues() : [];
  };
  // Daily Stock: Date | SKU Code | Item Name | Category | Opening | Produced | Dispatched | Correction | Closing
  const stock = rows('Daily Stock', 9).filter((r) => r[0] && r[1])
    .map((r) => [iso(r[0]), String(r[1]), String(r[2]), String(r[3]), +r[4] || 0, +r[5] || 0, +r[6] || 0, +r[7] || 0, +r[8] || 0]);
  // Physical counts (from the Tally movements tab): Date | Type | SKU Code
  const counted = rows('Movements (Tally)', 3).filter((r) => String(r[1]) === 'Physical Count').map((r) => r[2] + '|' + iso(r[0]));
  const aboutSh = rep.getSheetByName('About');
  const updated = aboutSh ? String(aboutSh.getRange(2, 1).getValue()).replace('Last updated: ', '') : '';
  // Review list from GPI IMS Inputs (falls back to the report's Needs Fixing tab)
  let review = [];
  try {
    const rv = SpreadsheetApp.openById(DASH.INPUTS_ID).getSheetByName('Review');
    if (rv && rv.getLastRow() > 1) {
      const v = rv.getRange(1, 1, rv.getLastRow(), 16).getDisplayValues();
      const h = v[0].map(String);
      const at = (r, n) => r[h.indexOf(n)] || '';
      review = v.slice(1).filter((r) => at(r, 'ID')).map((r) => ({
        id: at(r, 'ID'), found: at(r, 'Found in'), entered: at(r, 'Entered as'), problem: at(r, 'Problem'), suggestion: at(r, 'Suggestion'),
        match: at(r, 'Match %'), qty: Number(at(r, 'Pieces')) || 0, decision: at(r, 'Manager decision'), status: at(r, 'Status')
      }));
    }
  } catch (e) { review = []; }
  const issues = rows('Needs Fixing', 8).map((r) => ({ source: String(r[0]), item: String(r[1]), why: String(r[2]), qty: +r[3] || 0, times: +r[4] || 0, last: iso(r[6]), next: String(r[7]) }));
  // Product master (New SKU → FINISH GOODS) for the step-by-step finder: CATEGORY | THICKNESS | VARIETY | GLUE | FACE | SIZE | SKU
  let skus = [];
  try {
    const inStock = {};
    stock.forEach((r) => { inStock[r[1]] = true; });
    const ms = SpreadsheetApp.openById(DASH.SKU_ID).getSheetByName(DASH.SKU_TAB);
    if (ms && ms.getLastRow() > 1) {
      skus = ms.getRange(2, 1, ms.getLastRow() - 1, 7).getDisplayValues()
        .map((r) => r.map((x) => String(x).trim()))
        .filter((r) => r[6] && inStock[r[6]]);
    }
  } catch (e) { skus = []; }
  // 6X4 Size Dispatch (Shuttering 12MM 25KG ANCHOR sizes cut from 6X4): Date | Size Sent | SKU Code | Qty | Taken From | Dispatch ID | Bill No | Customer | Location | Vehicle No | Dispatched By
  const cuts = rows('6X4 Size Dispatch', 11).filter((r) => r[0] && r[1])
    .map((r) => [iso(r[0]), String(r[1]), String(r[2]), +r[3] || 0, String(r[5]), String(r[6]), String(r[7]), String(r[8]), String(r[9]), String(r[10])]);
  return JSON.stringify({ updated, stock, counted, review, issues, skus, cuts });
}

/** "Update now" button: recalculates the report (same as menu GPI Stock > Refresh now), then returns fresh data. */
function refreshNowAndGet() {
  // refreshStockReport() lives in GPI_StockReport.gs. It is only available when this web app
  // is in the same Apps Script project as that file (the "GPI Stock Report (for Tally)" sheet).
  if (typeof refreshStockReport === 'function') {
    refreshStockReport();
    return getDashboardData();
  }
  const d = JSON.parse(getDashboardData());
  d.note = 'Showing the last hourly update (' + (d.updated || '-') + '). "Update now" can only recalculate when these web app files are in the ' +
    'Apps Script project of the "GPI Stock Report (for Tally)" sheet, next to GPI_StockReport.gs.';
  return JSON.stringify(d);
}