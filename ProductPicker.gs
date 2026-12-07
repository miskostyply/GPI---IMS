/**
 * CHECK STOCK – pick a product step by step  ·  22 Nov 2026
 * Menu GPI Stock > Pick product step by step opens a sidebar with small cards:
 * Category → Thickness → Variety → Face → Size (from New SKU → FINISH GOODS, the same product master).
 * When one product is left it is written into Check Stock!B3, exactly like choosing it in the dropdown.
 * The dropdown in B3 still works as before.
 */
function openProductPicker() {
  const html = HtmlService.createHtmlOutputFromFile('ProductPickerSidebar').setTitle('Pick product');
  return html; // OFF until the one-time Google permission for sidebars is given (then this line opens the sidebar)
}

/** Products for the sidebar: only products that are in the report (Closing Stock), with their master attributes. */
function getPickerData() {
  const rep = SpreadsheetApp.openById(SRC.REPORT_ID);
  const cs = rep.getSheetByName('Closing Stock');
  const closing = cs && cs.getLastRow() > 1 ? cs.getRange(2, 1, cs.getLastRow() - 1, 5).getValues() : []; // SKU | Item Name | Category | Unit | Closing Qty
  const byCode = {};
  closing.forEach((r) => { const k = String(r[0]).trim(); if (k) byCode[k] = r; });
  const m = SpreadsheetApp.openById(SRC.SKU_ID).getSheetByName(SRC.SKU_TAB);
  const master = m && m.getLastRow() > 1 ? m.getRange(2, 1, m.getLastRow() - 1, 7).getDisplayValues() : []; // CATEGORY | THICKNESS | VARIETY | GLUE | FACE | SIZE | SKU
  const items = [];
  const seen = {};
  master.forEach((s) => {
    const code = String(s[6]).trim();
    const c = byCode[code];
    if (!code || !c || seen[code]) return;
    seen[code] = true;
    const qty = Math.max(0, Number(c[4]) || 0); // stock below zero is shown as 0
    items.push([code, String(c[1]), qty].concat(s.slice(0, 6).map((x) => String(x).trim())));
  });
  const ck = rep.getSheetByName('Check Stock');
  const asOn = cs && cs.getLastRow() > 1 ? cs.getRange(2, 7).getDisplayValue() : '';
  return JSON.stringify({ items: items, current: ck ? String(ck.getRange('B3').getDisplayValue()) : '', asOn: asOn });
}

/** Writes the chosen product into Check Stock!B3 (empty text = all products) and shows the Check Stock tab. */
function pickCheckStockProduct(name) {
  const ss = SpreadsheetApp.openById(SRC.REPORT_ID);
  const sh = ss.getSheetByName('Check Stock');
  if (!sh) throw new Error('The Check Stock tab is missing. Run GPI Stock > Refresh now once.');
  sh.getRange('B3').setValue(String(name || ''));
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active && active.getId() === ss.getId()) active.setActiveSheet(active.getSheetByName('Check Stock'));
  return String(name || '');
}
