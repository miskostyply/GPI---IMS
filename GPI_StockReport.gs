/**
 * GPI STOCK REPORT (for Tally)  ·  v6, 7 Dec 2026
 *
 * Every stock number in this file is copied from IMS_MAIN DATA_2026 (its month tabs: 0S, PRO, DIS, BS).
 * This script no longer works the stock out by itself, so this file always shows the same numbers as
 * IMS MAIN DATA and the stock dashboard. The stock rule lives in one place only, the Stock Ledger script
 * of IMS MAIN DATA: opening + PRO - DIS, never below 0 (a real 0, not a minus number shown as 0),
 * counted from the IMS start date.
 *
 * Before anything is written, IMS MAIN DATA is checked against itself:
 *  - every product's opening is the balance of the day before (or a physical count), also across months,
 *  - every balance follows the rule (the cut to 0, the count and the correction are read from its note),
 *  - the products add up to the TOTAL row of every day.
 * If IMS MAIN DATA is being rewritten at that moment it is read again a little later. If it still does not
 * check out, nothing in this file is changed and the About tab says why.
 *
 * INSTALL (replaces the old code completely)
 *  1. Extensions > Apps Script. Open the file GPI_StockReport, select everything (Ctrl+A), delete it,
 *     paste this whole file and press Save.
 *  2. At the top choose the function setup and press Run once. It refreshes now and then every hour.
 *  In the sheet: menu GPI Stock > Refresh now.
 * Other files of this Apps Script project (for example the manager's web page) are not touched. Every name
 * in this file starts with GSR or gsr so it cannot clash with them. onOpen, setup and refreshStockReport keep
 * their old names, so the hourly timer and the web page's "Update now" button keep working.
 */

const GSR = {
  REPORT_ID: '1keDVcInN0170-4_DQM5kOUtCofOSpbLk6_Y1axIp7l0',   // this file, GPI Stock Report (for Tally)
  IMS_ID: '1cY6rUFtSIYLh7E1KVSGZyoqUT_3Sl3jp9PHOpNLpiWs',      // IMS_MAIN DATA_2026: every stock number comes from here
  NEW_SKU_ID: '1kaEncrPmLT_hzzTc7lu9iIxLUbYyVxH5KNcsMDc1liM',  // New SKU: product names and SKU codes only
  NEW_SKU_TAB: 'FINISH GOODS',
  INPUTS_ID: '1LSRzYeVEdXXhlb1rqpJp4nWvZxfJuPUN0LdwRH2pdLo',   // GPI IMS Inputs: Review list and Same Names
  DISPATCH_ID: '1s7iCW87CdKvKxrlXUXN0FuFG3uAGbflWhO4KWvM7dxg', // Dispatch System Database: only for the 6X4 Size Dispatch list
  DISPATCH_TAB: 'Dispatch Log',
  TRIES: 3,                // readings of IMS MAIN DATA before this refresh gives up
  WAIT_MS: 20000,          // wait before the 2nd reading; 40 seconds before the 3rd
  READ_BUDGET_MS: 150000,  // no new reading is started after this time, so the writing still fits in the run
  MONTHS: ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'],
  NAMES: ['Category', 'type', 'Weight', 'face', 'thickness', 'size'],   // columns A:F of an IMS month tab
  NICE: { DOOR: 'Door', BLOCKBOARD: 'Blockboard', PLYWOOD: 'Plywood', SHUTTERING: 'Shuttering' },
  BANDS: [   // stock level colours, same limits as the dashboard
    { label: '800 and above', min: 800, color: '#E4D7FF' },
    { label: '500 to 799', min: 500, color: '#D3F2DC' },
    { label: '200 to 499', min: 200, color: '#FFF1B8' },
    { label: 'Below 200', min: -Infinity, color: '#FFD4D4' }
  ],
  // Shuttering 12MM 25KG ANCHOR: only 6X4 is made. 6X1 to 6X3 are cut from it at dispatch, so IMS MAIN DATA takes them from the 6X4 stock.
  CUT_BASE_CODE: 'SH-12-25K-PF-ANC-6X4',
  CUT_SIZES: { 'SH-12-25K-PF-ANC-6X1': '6X1', 'SH-12-25K-PF-ANC-6X1.5': '6X1.5', 'SH-12-25K-PF-ANC-6X2': '6X2', 'SH-12-25K-PF-ANC-6X2.5': '6X2.5', 'SH-12-25K-PF-ANC-6X3': '6X3' },
  HEAD_BG: '#eeeeee',
  NUM: '#,##0',            // plain numbers: what is shown is what is in the cell
  DATE: 'dd-mm-yyyy'
};

/************ MENU, TIMER, REFRESH ************/
function onOpen() {
  SpreadsheetApp.getUi().createMenu('GPI Stock').addItem('Refresh now', 'refreshStockReport').addToUi();
}

/** Run once after pasting: refreshes now and then every hour. */
function setup() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'refreshStockReport')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('refreshStockReport').timeBased().everyHours(1).create();
  refreshStockReport();
}

/** Copies IMS MAIN DATA into this file. If IMS MAIN DATA does not check out, nothing is changed and the About tab says why. */
function refreshStockReport() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { console.log('Refresh skipped: another refresh is still running.'); return; }
  const ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(GSR.REPORT_ID);
  const tz = ss.getSpreadsheetTimeZone();
  const warn = (head, e, tail) => {
    const why = String((e && e.message) || e).trim().replace(/([^.!?])$/, '$1.');
    console.error(why + (e && e.stack ? '\n' + e.stack : ''));
    try {
      const about = ss.getSheetByName('About') || ss.insertSheet('About');
      about.getRange(4, 1).setValue('⚠ ' + head + ' at ' + Utilities.formatDate(new Date(), tz, 'dd-MM-yyyy HH:mm') + ': ' + why + ' ' + tail).setFontColor('#cc0000').setFontWeight('bold');
    } catch (e2) { console.error('The About tab could not be written: ' + e2); }
    gsrToast_(ss, head + ': ' + why);
  };
  try {
    let rep;
    try { rep = gsrBuild_(tz); }
    catch (e) { warn('NOT UPDATED', e, 'Everything in this file is still from the last good update (line 2).'); return; }
    try { gsrWrite_(ss, rep); }
    catch (e) { warn('STOPPED WHILE WRITING', e, 'Some tabs may already have the new numbers and some not. Press GPI Stock > Refresh now.'); return; }
    gsrToast_(ss, 'Same as IMS MAIN DATA. Stock as on ' + gsrShow_(rep.end) + ': ' + gsrFmt_(rep.closingTotal) + ' pcs.');
  } finally {
    lock.releaseLock();
  }
}

function gsrToast_(ss, msg) { try { ss.toast(msg, 'GPI Stock', 10); } catch (e) { /* no one has the file open */ } }

/** A problem that stops the copy. retry = it may pass on a new reading (IMS MAIN DATA may be in the middle of a rewrite). */
function gsrProblem_(message, retry) { const e = new Error(message); e.gsrRetry = !!retry; return e; }

/************ BUILD: read IMS MAIN DATA, check it, arrange it for the tabs. No sheet of this file is touched here. ************/
function gsrBuild_(tz) {
  const began = Date.now();
  const ims = gsrReadImsSteady_(began);
  const skuV = gsrValues_(GSR.NEW_SKU_ID, GSR.NEW_SKU_TAB, 'New SKU', true);
  const sku = gsrSkuProducts_(skuV);
  const inputs = SpreadsheetApp.openById(GSR.INPUTS_ID);
  const reviewSh = inputs.getSheetByName('Review'), namesSh = inputs.getSheetByName('Same Names');
  const review = reviewSh ? reviewSh.getDataRange().getValues() : [];
  const sameNames = namesSh ? namesSh.getDataRange().getDisplayValues() : [];
  const disp = gsrValues_(GSR.DISPATCH_ID, GSR.DISPATCH_TAB, 'Dispatch System Database', true);

  const days = ims.days, n = days.length, dayAt = {};
  days.forEach((d, i) => { dayAt[d] = i; });
  const dateOf = {};
  days.forEach((d) => { dateOf[d] = Utilities.parseDate(d, tz, 'yyyy-MM-dd'); });

  // The products of this file: every product with stock, a movement or a note on any day. All others are 0 on every day.
  const lines = [];
  Object.keys(ims.book).forEach((key) => {
    const book = ims.book[key];
    if (!book.some((x) => x.open || x.pro || x.dis || x.bs || x.note)) return;
    const cells = ims.cells[key], p = sku.byKey[key];
    lines.push({
      key, book,
      code: ims.code[key] || (p ? p.codes.join(' / ') : ''),
      name: p ? p.name : gsrNameFromCells_(cells),
      cat: GSR.NICE[String(cells[0]).toUpperCase()] || cells[0]
    });
  });
  gsrUnique_(lines, (p) => p.name + ' (' + p.code + ')');   // only a product that is missing in New SKU can still clash here
  lines.sort((a, b) => gsrCmp_(a.cat, b.cat) || gsrCmp_(a.name, b.name) || gsrCmp_(a.key, b.key));

  // Daily Stock and Movements (Tally)
  const daily = [], moves = [];
  for (let i = 0; i < n; i++) {
    const date = dateOf[days[i]];
    lines.forEach((p) => {
      const x = p.book[i];
      daily.push([date, p.code, p.name, p.cat, x.open, x.pro, x.dis, x.adj, x.bs, x.note]);
      const row = (type, qin, qout, counted) => moves.push([date, type, p.code, p.name, p.cat, qin, qout, counted, 'Pcs']);
      // one product on one day, in this order: Physical Count, Production, Cut to 0, Dispatch, Stock Correction
      if (x.count !== null) row('Physical Count', '', '', x.count);
      if (x.pro) row('Production', x.pro, '', '');
      if (x.cut) row('Cut to 0', x.cut, '', '');
      if (x.dis) row('Dispatch', '', x.dis, '');
      if (x.corr) row('Stock Correction', x.corr > 0 ? x.corr : '', x.corr < 0 ? -x.corr : '', '');
    });
  }
  // Closing Stock and Stock by Date
  const end = days[n - 1], band = (q) => GSR.BANDS.filter((b) => q >= b.min)[0];
  const closing = lines.map((p) => { const q = p.book[n - 1].bs; return [p.code, p.name, p.cat, 'Pcs', q, band(q).label, dateOf[end]]; });
  const closingColors = lines.map((p) => { const c = band(p.book[n - 1].bs).color; return [c, c]; });
  const byDate = lines.map((p) => [p.code, p.name, p.cat].concat(p.book.map((x) => x.bs)));
  const byDateColors = lines.map((p) => p.book.map((x) => band(x.bs).color));

  // Proof: the products of this file add up to the TOTAL row of IMS MAIN DATA on every day
  for (let i = 0; i < n; i++) {
    const s = [0, 0, 0];
    lines.forEach((p) => { s[0] += p.book[i].pro; s[1] += p.book[i].dis; s[2] += p.book[i].bs; });
    const t = ims.totals[i];
    if (!gsrSame_(s[0], t.pro) || !gsrSame_(s[1], t.dis) || !gsrSame_(s[2], t.bs)) throw gsrProblem_('On ' + gsrShow_(days[i]) + ' this file would add up to ' + s.join(' / ') + ' (produced / dispatched / closing) but the TOTAL row of IMS MAIN DATA says ' + [t.pro, t.dis, t.bs].join(' / ') + '.', false);
  }

  // 6X4 Size Dispatch: the cut-size lines of the Dispatch Log, checked day by day against the 6X4 dispatch in IMS MAIN DATA
  const cut = gsrCutLines_(sku, disp, sameNames, days[0], end);
  const base = cut.baseKey ? ims.book[cut.baseKey] : null;
  const six = cut.lines.map((c) => {
    const i = dayAt[c.day], fromLog = (cut.own[c.day] || 0) + (cut.cut[c.day] || 0), inIms = base ? base[i].dis : 0;
    const check = base && gsrSame_(inIms, fromLog) ? '✓ same as IMS MAIN DATA'
      : '⚠ IMS MAIN DATA has ' + inIms + ' pcs out of the 6X4 stock on this day, the Dispatch Log now has ' + fromLog + '. Refresh IMS MAIN DATA (Stock Ledger > Refresh Everything).';
    return [dateOf[c.day], c.size, c.code, c.qty, GSR.CUT_BASE_CODE, c.id, /^\d+$/.test(c.bill) ? Number(c.bill) : c.bill, c.customer, c.place, c.vehicle, c.by, check];
  });

  // Needs Fixing: the entries that are not in the stock yet. They wait in GPI IMS Inputs > Review.
  const fix = gsrNeedsFixing_(review);

  const closingTotal = ims.totals[n - 1].bs;
  return { tz, days, end, start: days[0], lines, daily, moves, closing, closingColors, byDate, byDateColors, dateOf, six, fix, closingTotal, waitLine: ims.waitLine, products: ims.productCount };
}

/************ READING IMS MAIN DATA ************/
function gsrReadImsSteady_(began) {
  let last = null;
  for (let i = 0; i < GSR.TRIES; i++) {
    if (i) {
      if (Date.now() - began > GSR.READ_BUDGET_MS) break;
      Utilities.sleep(GSR.WAIT_MS * i);
    }
    try { return gsrReadIms_(); } catch (e) { last = e; if (!e.gsrRetry) throw e; }
  }
  throw gsrProblem_('IMS MAIN DATA did not check out (it may have been in the middle of a refresh): ' + last.message + '. The next hourly refresh tries again, or press GPI Stock > Refresh now in a few minutes. If this stays, run Stock Ledger > Refresh Everything in IMS MAIN DATA first.', false);
}

function gsrReadIms_() {
  let file;
  try { file = SpreadsheetApp.openById(GSR.IMS_ID); }
  catch (e) { throw gsrProblem_('IMS_MAIN DATA_2026 cannot be opened (' + e.message + '). The person who ran setup needs access to it.', false); }
  const tz = file.getSpreadsheetTimeZone();
  const tabs = {};
  file.getSheets().forEach((sh) => {
    const m = /^([A-Z]+)-(\d{2})$/.exec(String(sh.getName()).trim());
    if (!m || GSR.MONTHS.indexOf(m[1]) < 0 || sh.isSheetHidden()) return;
    tabs[(2000 + Number(m[2])) * 12 + GSR.MONTHS.indexOf(m[1])] = sh;
  });
  const yms = Object.keys(tabs).map(Number).sort((a, b) => a - b);
  if (!yms.length) throw gsrProblem_('IMS MAIN DATA has no month tab (like DECEMBER-26).', true);
  const newest = yms[yms.length - 1];
  const grids = {};
  const grid = (ym) => (grids[ym] = grids[ym] || gsrGrid_(tabs[ym], tz));

  // The IMS start date, as the Stock Ledger script writes it in cell A1 of each month tab: "Stock is counted from 01-10-2026."
  const top = grid(newest);
  const hit = /counted from (\d{2})-(\d{2})-(\d{4})/.exec(top.a1);
  if (!hit) throw gsrProblem_('cell A1 of tab ' + top.name + ' does not say from which date the stock is counted', true);
  const start = hit[3] + '-' + hit[2] + '-' + hit[1];
  const first = gsrYm_(start);
  if (first > newest) throw gsrProblem_('the stock is counted from ' + gsrShow_(start) + ' but the newest month tab is ' + top.name, true);

  // Every month tab from the start month to the newest one, in order
  const months = [];
  for (let ym = first; ym <= newest; ym++) {
    if (!tabs[ym]) throw gsrProblem_('there is no tab ' + gsrTabName_(ym), true);
    months.push(gsrParseTab_(grid(ym), ym, ym === first ? start : gsrIso_(Math.floor(ym / 12), ym % 12 + 1, 1), ym === newest));
  }

  // All products of all months, and the codes written as notes in column A (newest month first)
  const cells = {}, code = {};
  months.slice().reverse().forEach((mo) => mo.order.forEach((k) => {
    if (!cells[k]) cells[k] = mo.products[k].cells;
    if (!code[k] && mo.products[k].code) code[k] = mo.products[k].code;
  }));
  const days = [], totals = [];
  months.forEach((mo) => { mo.days.forEach((d) => days.push(d)); mo.totals.forEach((t) => totals.push(t)); });

  // Day by day for every product, checked against the stock rule
  const book = {};
  Object.keys(cells).forEach((k) => {
    let prev = 0;
    const out = [];
    months.forEach((mo) => {
      const pr = mo.products[k];
      mo.days.forEach((day, di) => {
        const none = 'tab ' + mo.tab + ' (it has no row for ' + cells[k].filter(Boolean).join(' ') + ')';
        const x = pr ? pr.days[di] : { open: di === 0 ? 0 : null, pro: 0, dis: 0, bs: 0, note: '', at: none, atOpen: none };
        const n = gsrNote_(x.note);
        if (n.unknown.length) throw gsrProblem_('the note on ' + x.at + ' is not understood: "' + n.unknown[0] + '"', true);
        let open;
        if (di === 0) {
          open = x.open;
          const should = n.count !== null ? n.count : prev;
          if (!gsrSame_(open, should)) throw gsrProblem_('the opening 0S on ' + x.atOpen + ' is ' + open + ' but ' + (n.count !== null ? 'the physical count is ' + n.count : 'the balance of the day before is ' + prev), true);
        } else open = n.count !== null ? n.count : prev;
        const net = open + x.pro - x.dis + n.corr, bs = net < 0 ? 0 : net, cutQty = net < 0 ? -net : 0;
        if (!gsrSame_(x.bs, bs) || !gsrSame_(n.cut, cutQty)) throw gsrProblem_('the balance on ' + x.at + ' is ' + x.bs + (n.cut ? ' (cut ' + n.cut + ')' : '') + ' but by the stock rule it is ' + bs + (cutQty ? ' (cut ' + cutQty + ')' : ''), true);
        out.push({ open, pro: x.pro, dis: x.dis, adj: x.bs - open - x.pro + x.dis, bs: x.bs, note: x.note, count: n.count, corr: n.corr, cut: n.cut });
        prev = x.bs;
      });
    });
    book[k] = out;
  });
  const waitHit = /(⏳[^\n]*)/.exec(top.a1);
  return { start, days, totals, cells, code, book, productCount: Object.keys(cells).length, waitLine: waitHit ? waitHit[1].trim() : '' };
}

function gsrGrid_(sh, tz) {
  const rows = sh.getLastRow(), cols = sh.getLastColumn();
  if (rows < 4 || cols < 10) throw gsrProblem_('tab ' + sh.getName() + ' is empty', true);
  const range = sh.getRange(1, 1, rows, cols);
  const v = range.getValues();
  return { name: sh.getName(), v, notes: range.getNotes(), tz, a1: String(v[0][0] == null ? '' : v[0][0]) };
}

/** One month tab: where each day is, and every number of every product. Anything unexpected stops the copy. */
function gsrParseTab_(g, ym, firstDay, isNewest) {
  const tab = g.name, v = g.v, r1 = v[0], r2 = v[1], r3 = v[2];
  const txt = (x) => String(x == null ? '' : x).trim();
  const bad = (what) => { throw gsrProblem_('tab ' + tab + ': ' + what, true); };
  GSR.NAMES.forEach((name, i) => { if (txt(r2[i]) !== name) bad('cell ' + gsrCol_(i) + '2 should be ' + name); });
  if (txt(r3[0]).indexOf('TOTAL') !== 0) bad('row 3 should be the TOTAL row');
  const all = [];
  for (let c = 6; c < r2.length; c++) {
    if (txt(r2[c]) !== 'PRO') continue;
    const first = txt(r2[c - 1]) === '0S';
    const day = gsrDay_(r1[first ? c - 1 : c], g.tz);
    if (!day || txt(r2[c + 1]) !== 'DIS' || txt(r2[c + 2]) !== 'BS') bad('the day at column ' + gsrCol_(c) + ' is not PRO / DIS / BS under a date');
    if (first !== (all.length === 0)) bad('the opening column 0S is not where it should be');
    if (all.length && day !== gsrNextDay_(all[all.length - 1].day)) bad('the dates in row 1 do not follow one another');
    all.push({ day, open: first ? c - 1 : -1, pro: c, dis: c + 1, bs: c + 2, filled: r3[c + 2] !== '' && r3[c + 2] !== null });
  }
  if (!all.length) bad('no day columns were found');
  if (all[0].day !== firstDay) bad('the first date should be ' + gsrShow_(firstDay));
  if (gsrYm_(gsrNextDay_(all[all.length - 1].day)) === ym) bad('the dates stop before the end of the month');
  const filled = all.filter((d) => d.filled);
  if (filled.length && filled.length !== all.indexOf(filled[filled.length - 1]) + 1) bad('a day in the middle of the month is empty');
  if (!filled.length) bad('no day is filled');
  if (!isNewest && filled.length !== all.length) bad('the month is not filled to its last day');

  const num = (r, c) => {
    const x = v[r][c], at = gsrCol_(c) + (r + 1);
    if (x === '' || x === null) bad('cell ' + at + ' is empty');
    if (typeof x !== 'number' || !isFinite(x)) bad('cell ' + at + ' is not a number (' + x + ')');
    if (x < 0) bad('cell ' + at + ' is below zero (' + x + '); stock must never be below 0');
    return x;
  };
  const products = {}, order = [];
  const sums = filled.map(() => [0, 0, 0, 0]);
  for (let r = 3; r < v.length; r++) {
    const cells = GSR.NAMES.map((name, i) => txt(v[r][i]));
    if (!cells[0]) continue;
    const key = cells.join('|');
    if (products[key]) bad('the product ' + cells.filter(Boolean).join(' ') + ' is on two rows (' + products[key].row + ' and ' + (r + 1) + ')');
    const codeHit = /^SKU code:\s*(.+)$/.exec(txt(g.notes[r][0]));
    const days = filled.map((d, i) => {
      const x = { open: d.open > -1 ? num(r, d.open) : null, pro: num(r, d.pro), dis: num(r, d.dis), bs: num(r, d.bs), note: txt(g.notes[r][d.bs]),
        at: 'tab ' + tab + ' cell ' + gsrCol_(d.bs) + (r + 1), atOpen: 'tab ' + tab + ' cell ' + gsrCol_(Math.max(d.open, 0)) + (r + 1) };
      sums[i][0] += x.open || 0; sums[i][1] += x.pro; sums[i][2] += x.dis; sums[i][3] += x.bs;
      return x;
    });
    products[key] = { cells, row: r + 1, code: codeHit ? codeHit[1].trim() : '', days };
    order.push(key);
  }
  if (!order.length) bad('no product rows');
  const totals = filled.map((d, i) => {
    const t = (c) => { const x = r3[c]; if (typeof x !== 'number') bad('the TOTAL row cell ' + gsrCol_(c) + '3 is not a number'); return x; };
    const want = { open: d.open > -1 ? t(d.open) : null, pro: t(d.pro), dis: t(d.dis), bs: t(d.bs) };
    [[want.open, 0, 'opening'], [want.pro, 1, 'PRO'], [want.dis, 2, 'DIS'], [want.bs, 3, 'BS']].forEach((w) => {
      if (w[0] !== null && !gsrSame_(w[0], sums[i][w[1]])) bad('on ' + gsrShow_(d.day) + ' the products add up to ' + sums[i][w[1]] + ' ' + w[2] + ' but the TOTAL row says ' + w[0]);
    });
    return { day: d.day, pro: want.pro, dis: want.dis, bs: want.bs };
  });
  return { tab, days: filled.map((d) => d.day), totals, products, order };
}

/** The note the Stock Ledger script puts on a BS cell: cut to 0, physical count, correction. */
function gsrNote_(text) {
  const out = { cut: 0, count: null, corr: 0, unknown: [] };
  String(text || '').split('\n').map((s) => s.trim()).filter(Boolean).forEach((line) => {
    let m;
    if ((m = /^Dispatch was (\d+(?:\.\d+)?) pcs more than the stock on this day/.exec(line))) out.cut += Number(m[1]);
    else if ((m = /^Physical count at the start of this day: (\d+(?:\.\d+)?) pcs/.exec(line))) out.count = Number(m[1]);
    else if ((m = /^Correction: ([+-]?\d+(?:\.\d+)?) pcs/.exec(line))) out.corr += Number(m[1]);
    else out.unknown.push(line);
  });
  return out;
}

/************ OTHER SOURCES: names, codes, Review, the 6X4 cut sizes ************/
function gsrValues_(id, tab, label, display) {
  let sh;
  try { sh = SpreadsheetApp.openById(id).getSheetByName(tab); }
  catch (e) { throw gsrProblem_(label + ' cannot be opened (' + e.message + ').', false); }
  if (!sh) throw gsrProblem_(label + ' has no tab ' + tab + '.', false);
  const r = sh.getDataRange();
  return display ? r.getDisplayValues() : r.getValues();
}

function gsrTable_(v, map) {
  const h = (v[0] || []).map((x) => String(x).trim());
  return v.slice(1).filter((r) => r.some((c) => String(c).trim())).map((r) => {
    const o = {};
    Object.keys(map).forEach((k) => { const i = h.indexOf(map[k]); o[k] = i > -1 && i < r.length ? String(r[i]).trim() : ''; });
    return o;
  });
}

const GSR_C = (s) => String(s == null ? '' : s).toUpperCase().replace(/\s+/g, ' ').trim();
const GSR_N = (s) => { const m = /(\d+(?:\.\d+)?)/.exec(String(s == null ? '' : s)); return m ? String(parseFloat(m[1])) : ''; };
const GSR_S = (s) => { const m = /(\d+(?:\.\d+)?)[^\d.]+?(\d+(?:\.\d+)?)/.exec(String(s == null ? '' : s)); return m ? parseFloat(m[1]) + 'X' + parseFloat(m[2]) : ''; };
const GSR_CATS = { DOOR: 'DOOR', DOORS: 'DOOR', BLOCKBOARD: 'BLOCKBOARD', 'BLOCK BOARD': 'BLOCKBOARD', BOARD: 'BLOCKBOARD', BOARDS: 'BLOCKBOARD', PLYWOOD: 'PLYWOOD', PLY: 'PLYWOOD', SHUTTERING: 'SHUTTERING' };

/**
 * New SKU products, made exactly as the Stock Ledger script makes its product rows: the same product identity,
 * the same six cells in columns A:F of the month tabs (the key that joins them), the old report name and the SKU codes.
 */
function gsrSkuProducts_(skuV) {
  const C = GSR_C, N = GSR_N, S = GSR_S;
  const byId = {}, byKey = {}, idsOfCode = {};
  gsrTable_(skuV, { cat: 'CATEGEORY', thk: 'THICKNESS', variety: 'VARIETY', glueType: 'GLUE Type', face: 'FACE', size: 'SIZE', sku: 'SKU' }).filter((r) => r.sku).forEach((r) => {
    const cat = GSR_CATS[C(r.cat)] || '', thk = N(r.thk), size = S(r.size), code = C(r.sku);
    if (!cat || !thk || !size || !code) return;
    let id, cols;
    if (cat === 'SHUTTERING') {
      const v = C(r.variety).replace(/ /g, ''), w = (/(\d+(?:\.\d+)?)KG/.exec(v) || [])[1];
      if (!w) return;
      const gt = C(r.glueType), glue = (gt === 'PF' || gt === 'MR') ? gt : ((/(PF|MR)$/.exec(v) || [])[1] || '*');
      id = ['SHUTTERING', thk, N(w), glue, C(r.face), size].join('|');
      cols = ['SHUTTERING', C(r.face), N(w) + 'KG' + (glue === '*' ? '' : ' ' + glue), '', thk + 'MM', size];
    } else {
      id = [cat, thk, C(r.variety), C(r.face), size].join('|');
      cols = [cat, C(r.variety), '', C(r.face), thk + 'MM', size];
    }
    if (!byId[id]) {
      const glue = cat === 'SHUTTERING' ? id.split('|')[3] : '';
      byId[id] = { id, cat, key: cols.join('|'), codes: [], glue, parts: [GSR.NICE[cat], C(r.thk), C(r.variety), C(r.face), C(r.size)] };
      byId[id].name = byId[id].parts.filter(Boolean).join(' ');
      byKey[byId[id].key] = byId[id];
    }
    if (byId[id].codes.indexOf(code) === -1) byId[id].codes.push(code);
    (idsOfCode[code] = idsOfCode[code] || {})[id] = true;
  });
  // Two products must never have the same name (Check Stock and Tally find a product by its name). The old name stays when it is unique.
  // A shuttering name that is used twice gets its glue after the weight (as in IMS MAIN DATA: 30KG PF); anything still used twice gets its SKU code.
  gsrUnique_(Object.keys(byId).map((id) => byId[id]), (p) => {
    if (!p.glue || p.glue === '*' || new RegExp('\\b' + p.glue + '$').test(p.parts[2])) return p.name;
    return [p.parts[0], p.parts[1], p.parts[2] + ' ' + p.glue, p.parts[3], p.parts[4]].filter(Boolean).join(' ');
  });
  gsrUnique_(Object.keys(byId).map((id) => byId[id]), (p) => p.name + ' (' + p.codes.join(' / ') + ')');
  return { byId, byKey, idsOfCode };
}

/** Gives a new name (made by rename) to every item whose name is used more than once. */
function gsrUnique_(items, rename) {
  const count = {};
  items.forEach((p) => { count[p.name] = (count[p.name] || 0) + 1; });
  items.forEach((p) => { if (count[p.name] > 1) p.renamed = rename(p); });
  items.forEach((p) => { if (p.renamed) { p.name = p.renamed; delete p.renamed; } });
}

function gsrNameFromCells_(c) {
  return [GSR.NICE[String(c[0]).toUpperCase()] || c[0], c[4], c[2], c[1], c[3], c[5]].filter(Boolean).join(' ');
}

/**
 * The cut-size lines of the Dispatch Log (Shuttering 12MM 25KG ANCHOR 6X1 to 6X3), found with the same rules as the
 * Stock Ledger script: the same product match, Same Names, and the same bill entered twice counted once.
 * own = the 6X4's own dispatch per day, cut = the cut sizes per day. Together they are the 6X4's DIS in IMS MAIN DATA.
 */
function gsrCutLines_(sku, dispV, namesV, start, end) {
  const C = GSR_C, N = GSR_N, S = GSR_S, CAT = (s) => GSR_CATS[C(s)] || '';
  const iso = (s) => {
    s = String(s || '').trim();
    let m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/.exec(s);
    if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    return m ? m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') : '';
  };
  const alias = {};
  gsrTable_(namesV, { category: 'Category', from: 'Name used in apps', to: 'Same as (New SKU name)', ok: 'Confirmed (YES/NO)' }).forEach((r) => {
    if (/^Y/i.test(r.ok) && C(r.from) && C(r.to)) alias[(CAT(r.category) || '*') + '|' + C(r.from)] = C(r.to);
  });
  const A = (cat, v) => alias[cat + '|' + v] || alias['*|' + v] || v;
  const byCode = (code) => { const ids = Object.keys(sku.idsOfCode[C(code)] || {}); return ids.length === 1 ? ids[0] : ''; };
  const baseId = byCode(GSR.CUT_BASE_CODE), cutOf = {};
  if (baseId) Object.keys(GSR.CUT_SIZES).forEach((code) => { const id = byCode(code); if (id && id !== baseId) cutOf[id] = code; });
  const matchId = (r) => {   // the shuttering part of the Stock Ledger's product match
    const cat = CAT(r.category), thk = N(r.thickness), size = S(r.size);
    if (cat !== 'SHUTTERING' || !thk || !size) return '';
    const w = N(r.weight), g = C(r.glue), b = A(cat, C(r.face));
    if (!w || !b) return '';
    const k = ['SHUTTERING', thk, w, g, b, size].join('|'), kw = ['SHUTTERING', thk, w, '*', b, size].join('|');
    return sku.byId[k] ? k : sku.byId[kw] ? kw : '';
  };
  const describe = (r) => {
    const cat = CAT(r.category);
    return [GSR.NICE[cat] || r.category, r.thickness, cat === 'SHUTTERING' ? r.weight : '', '', r.glue, '', r.face, r.size].map((x) => String(x == null ? '' : x).trim()).filter(Boolean).join(' · ');
  };
  const rows = gsrTable_(dispV, { ts: 'Timestamp', id: 'Dispatch ID', bill: 'Bill No', category: 'Category', thickness: 'Thickness', face: 'Face', glue: 'Glue', weight: 'Weight', size: 'Size', qty: 'Quantity', dd: 'Dispatch Date',
    customer: 'Customer Name', place: 'Location', vehicle: 'Vehicle No', by: 'Dispatched By' })
    .filter((r) => r.category)
    .map((r) => Object.assign(r, { day: iso(r.dd) || iso(r.ts), qty: Number(r.qty) || 0 }));
  // The same bill entered again under another Dispatch ID (same day, exactly the same lines, 2 lines or more) is counted once.
  const linesOf = {}, idOrder = [];
  rows.forEach((r) => { const id = C(r.id); if (!id) return; if (!linesOf[id]) { linesOf[id] = []; idOrder.push(id); } linesOf[id].push(r); });
  const firstWith = {}, repeat = {};
  idOrder.forEach((id) => {
    const g = linesOf[id].filter((r) => Number(r.qty) || 0), bill = C(g[0] && g[0].bill);
    if (g.length < 2 || !bill || !g[0].day || g.some((r) => r.day !== g[0].day || C(r.bill) !== bill)) return;
    const sig = bill + '#' + g[0].day + '#' + g.map((r) => C(describe(r)) + '=' + (Number(r.qty) || 0)).sort().join(';');
    if (firstWith[sig]) repeat[id] = true; else firstWith[sig] = id;
  });
  const lines = [], own = {}, cut = {};
  rows.forEach((r) => {
    if (!r.qty || !r.day || repeat[C(r.id)] || r.day < start || r.day > end) return;
    const id = matchId(r);
    if (id && cutOf[id]) {
      cut[r.day] = (cut[r.day] || 0) + r.qty;
      lines.push({ day: r.day, size: GSR.CUT_SIZES[cutOf[id]], code: cutOf[id], qty: r.qty, id: r.id, bill: r.bill, customer: r.customer, place: r.place, vehicle: r.vehicle, by: r.by });
    } else if (id && id === baseId) own[r.day] = (own[r.day] || 0) + r.qty;
  });
  lines.sort((a, b) => gsrCmp_(a.day, b.day));
  return { lines, own, cut, baseKey: baseId ? sku.byId[baseId].key : '' };
}

/** Needs Fixing = the Review rows of GPI IMS Inputs that are still open (not Done, Ignored or Resolved). Biggest first. */
function gsrNeedsFixing_(v) {
  const h = (v[0] || []).map((x) => String(x).trim());
  const at = (r, name) => { const i = h.indexOf(name); return i > -1 && i < r.length ? r[i] : ''; };
  const txt = (x) => String(x == null ? '' : x).trim();
  const out = [];
  v.slice(1).forEach((r) => {
    if (!txt(at(r, 'ID'))) return;
    const status = txt(at(r, 'Status'));
    if (/^(Done|Ignored|Resolved)/i.test(status)) return;
    const what = [txt(at(r, 'Suggested action')), status].filter(Boolean).join(' · ');
    out.push([txt(at(r, 'Found in')), txt(at(r, 'Entered as')), txt(at(r, 'Problem')), Number(at(r, 'Pieces')) || 0, Number(at(r, 'Entries')) || 0,
      at(r, 'First date') || '', at(r, 'Last date') || '', 'Decide in GPI IMS Inputs > Review' + (what ? ': ' + what : '')]);
  });
  return out.map((r, i) => [r, i]).sort((a, b) => b[0][3] - a[0][3] || b[0][4] - a[0][4] || a[1] - b[1]).map((x) => x[0]);
}

/************ WRITING THIS FILE ************/
function gsrWrite_(ss, rep) {
  const n = rep.lines.length, d = rep.days.length, now = Utilities.formatDate(new Date(), rep.tz, 'dd-MM-yyyy HH:mm');

  // Daily Stock: every product of this file, every day
  const daily = gsrPut_(ss, 'Daily Stock', ['Date', 'SKU Code', 'Item Name', 'Category', 'Opening', 'Produced', 'Dispatched', 'Correction / cut to 0', 'Closing', 'Note in IMS MAIN DATA'], rep.daily);
  gsrFormats_(daily, rep.daily.length, [[1, GSR.DATE], [5, GSR.NUM], [6, GSR.NUM], [7, GSR.NUM], [8, GSR.NUM], [9, GSR.NUM]]);
  gsrTrimColumns_(daily, 10);

  // Movements (Tally)
  const moves = gsrPut_(ss, 'Movements (Tally)', ['Date', 'Type', 'SKU Code', 'Item Name', 'Category', 'Qty In', 'Qty Out', 'Counted Qty', 'Unit'], rep.moves);
  gsrFormats_(moves, rep.moves.length, [[1, GSR.DATE], [6, GSR.NUM], [7, GSR.NUM], [8, GSR.NUM]]);

  // Closing Stock
  const closing = gsrPut_(ss, 'Closing Stock', ['SKU Code', 'Item Name', 'Category', 'Unit', 'Closing Qty', 'Stock Level', 'As On'], rep.closing);
  gsrFormats_(closing, n, [[5, GSR.NUM], [7, GSR.DATE]]);
  if (n) closing.getRange(2, 5, n, 2).setBackgrounds(rep.closingColors);

  // Stock by Date: closing stock of each product at the end of each day
  const byDate = gsrPut_(ss, 'Stock by Date', ['SKU Code', 'Item Name', 'Category'].concat(rep.days.map((x) => rep.dateOf[x])), rep.byDate);
  byDate.getRange(1, 4, 1, d).setNumberFormat('dd-mmm');
  if (n) { byDate.getRange(2, 4, n, d).setNumberFormat(GSR.NUM).setBackgrounds(rep.byDateColors); }

  // 6X4 Size Dispatch
  const six = gsrPut_(ss, '6X4 Size Dispatch', ['Date', 'Size Sent', 'SKU Code (size sent)', 'Qty', 'Taken From (stock)', 'Dispatch ID', 'Bill No', 'Customer', 'Location', 'Vehicle No', 'Dispatched By', 'Check with IMS MAIN DATA'], rep.six);
  gsrFormats_(six, rep.six.length, [[1, GSR.DATE], [4, GSR.NUM]]);

  // Needs Fixing
  const fix = gsrPut_(ss, 'Needs Fixing', ['Where', 'Item', 'Problem', 'Pieces', 'Times', 'First Date', 'Last Date', 'What to do'], rep.fix);
  gsrFormats_(fix, rep.fix.length, [[4, GSR.NUM], [5, GSR.NUM], [6, GSR.DATE], [7, GSR.DATE]]);

  gsrCheckStockTab_(ss, n);

  // About. Line 2 keeps its old form: the manager's web page reads the time from it.
  const lines = [
    'GPI Stock Report (for Tally)',
    'Last updated: ' + now,
    'Stock as on: ' + gsrShow_(rep.end) + '   (stock is counted from ' + gsrShow_(rep.start) + ' · every stock number is copied from IMS_MAIN DATA_2026)',
    '✓ Same as IMS MAIN DATA: every product on every day from ' + gsrShow_(rep.start) + ' to ' + gsrShow_(rep.end) + ' was checked against it before this file was written. Closing stock on ' + gsrShow_(rep.end) + ': ' + gsrFmt_(rep.closingTotal) + ' pcs (' + n + ' products with stock or movement; the other ' + (rep.products - n) + ' products are 0 on every day).',
    rep.waitLine ? 'From IMS MAIN DATA: ' + rep.waitLine + ' They are listed in the Needs Fixing tab.' : 'From IMS MAIN DATA: no entry is waiting to be counted.',
    'Refreshes by itself every hour. Use the menu GPI Stock > Refresh now to refresh at once. Do not type in this file; it is rewritten every time.',
    'Stock is never below 0. When dispatch was more than the stock, the closing is a real 0 (the red 0 in IMS MAIN DATA). Production and dispatch quantities are never changed.',
    'Check Stock: pick a date, a product, or both, and the stock appears below. Your choices stay when the file refreshes.',
    'Stock by Date: one row per product, one column per date, showing the closing stock of that day.',
    'Closing Stock: one row per product with its stock at the end of the latest day, coloured like the dashboard (purple 800+, green 500-799, yellow 200-499, red below 200).',
    'Movements (Tally): one row per product per day per type. Production (in), Dispatch (out), Physical Count (counted pieces), Stock Correction (in or out) and Cut to 0 (in: the pieces by which dispatch was more than the stock; with this line Tally also reaches the same 0). Use this tab for the Tally import.',
    'Daily Stock: every product with stock or movement, every day: opening, produced, dispatched, correction / cut to 0, closing, and the note IMS MAIN DATA has on that day. Opening + Produced - Dispatched + Correction / cut to 0 = Closing on every row.',
    'Needs Fixing: entries that are not in the stock yet. They wait in GPI IMS Inputs > Review; after a decision they are counted at the next refresh of IMS MAIN DATA.',
    '6X4 Size Dispatch: we make only Shuttering 12MM 25KG ANCHOR 6X4. Its 6X1, 6X1.5, 6X2, 6X2.5 and 6X3 dispatches are taken from the 6X4 stock. This tab lists each of them (from the Dispatch Log) with the size actually sent, and checks each day against IMS MAIN DATA.',
    'Data comes from: IMS_MAIN DATA_2026 (every stock number). Names and SKU codes: New SKU (FINISH GOODS). Needs Fixing: GPI IMS Inputs > Review. 6X4 list: Dispatch System Database (Dispatch Log).'
  ];
  const about = ss.getSheetByName('About') || ss.insertSheet('About');
  const old = about.getLastRow();
  about.getRange(1, 1, lines.length, 1).setValues(lines.map((x) => [x])).setFontWeight('normal').setFontColor(null);
  if (old > lines.length) about.getRange(lines.length + 1, 1, old - lines.length, 1).clearContent();
  about.getRange(1, 1).setFontWeight('bold');
  about.getRange(4, 1).setFontColor('#1e7d32');
}

/** Writes a tab: header, then the rows over the old ones, then empties the old rows and columns that are left over. */
function gsrPut_(ss, name, header, rows) {
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  const w = header.length, n = rows.length;
  const oldRows = sh.getLastRow(), oldCols = sh.getLastColumn();
  if (sh.getMaxRows() < n + 1) sh.insertRowsAfter(sh.getMaxRows(), n + 1 - sh.getMaxRows());
  if (sh.getMaxColumns() < w) sh.insertColumnsAfter(sh.getMaxColumns(), w - sh.getMaxColumns());
  sh.getRange(1, 1, 1, w).setValues([header]).setFontWeight('bold').setBackground(GSR.HEAD_BG);
  if (n) sh.getRange(2, 1, n, w).setValues(rows).setBackground(null);
  if (oldRows > n + 1) sh.getRange(n + 2, 1, oldRows - n - 1, Math.max(w, oldCols)).clearContent().setBackground(null);
  if (oldCols > w) sh.getRange(1, w + 1, Math.max(oldRows, 1), oldCols - w).clearContent().setBackground(null);
  return sh;
}

function gsrFormats_(sh, n, list) {
  if (!n) return;
  list.forEach((f) => sh.getRange(2, f[0], n, 1).setNumberFormat(f[1]));
}

/** Deletes empty columns to the right of the data, so the big tab does not use up the file's cell limit. */
function gsrTrimColumns_(sh, w) {
  const max = sh.getMaxColumns();
  if (max > w && sh.getLastColumn() <= w) sh.deleteColumns(w + 1, max - w);
}

/** Check Stock keeps your choices (B2 date, B3 product). Its formulas show Daily Stock, with plain numbers. */
function gsrCheckStockTab_(ss, products) {
  let sh = ss.getSheetByName('Check Stock');
  if (!sh) {
    sh = ss.insertSheet('Check Stock', 0);
    sh.getRange('A1').setValue('Check stock').setFontWeight('bold');
    sh.getRange('A2:A3').setValues([['Date'], ['Product']]).setFontWeight('bold');
    sh.getRange('C2:C3').setValues([['Double-click to pick a date. Leave empty to see every day.'], ['Pick or type a product. Leave empty to see all products.']]);
    sh.getRange('B2').setNumberFormat(GSR.DATE).setBackground('#fff2cc').setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).setHelpText('Double-click to pick a date').build());
    sh.getRange('B3').setBackground('#fff2cc').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInRange(ss.getRange("'Closing Stock'!B2:B"), true).build());
    sh.setFrozenRows(7);
  }
  const need = 8 + products + 20;
  if (sh.getMaxRows() < need) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows());
  if (sh.getMaxColumns() < 10) sh.insertColumnsAfter(sh.getMaxColumns(), 10 - sh.getMaxColumns());
  sh.getRange('A5').setFormula('=IF(AND(B2="",B3=""),"",IF(B3="","Total closing on this date: "&TEXT(SUM(I8:I),"#,##0")&" pcs, "&COUNT(I8:I)&" products",IF(B2="","Latest closing: "&TEXT(I8,"#,##0")&" pcs","Closing: "&TEXT(I8,"#,##0")&" pcs")))').setFontWeight('bold');
  sh.getRange(7, 1, 1, 10).setValues([['Date', 'SKU Code', 'Product', 'Category', 'Opening', 'Produced', 'Dispatched', 'Correction / cut to 0', 'Closing', 'Note in IMS MAIN DATA']]).setFontWeight('bold').setBackground(GSR.HEAD_BG);
  sh.getRange('A8').setFormula('=IF(AND($B$2="",$B$3=""),"Choose a date, a product, or both.",IFERROR(SORT(FILTER(\'Daily Stock\'!A2:J,((\'Daily Stock\'!A2:A=$B$2)+($B$2=""))*((\'Daily Stock\'!C2:C=$B$3)+($B$3=""))*(\'Daily Stock\'!A2:A<>"")),1,FALSE,4,TRUE,3,TRUE),"Nothing found for this choice."))');
  const rows = sh.getMaxRows() - 7;
  sh.getRange(8, 1, rows, 1).setNumberFormat(GSR.DATE);
  sh.getRange(8, 5, rows, 5).setNumberFormat(GSR.NUM);
}

/************ SMALL HELPERS ************/
function gsrCmp_(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function gsrSame_(a, b) { return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-6; }
function gsrFmt_(x) { return String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function gsrIso_(y, m, d) { return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'); }
function gsrYm_(iso) { return Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1; }
function gsrTabName_(ym) { return GSR.MONTHS[ym % 12] + '-' + String(Math.floor(ym / 12)).slice(2); }
function gsrShow_(iso) { return iso ? iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4) : ''; }
function gsrNextDay_(iso) {
  const t = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + 1));
  return gsrIso_(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
function gsrCol_(i) { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; }   // 0 is A

/** A date cell of row 1 as yyyy-mm-dd (a real date, or text like 01/12/2026). */
function gsrDay_(x, tz) {
  if (x instanceof Date && !isNaN(x.getTime())) return Utilities.formatDate(x, tz, 'yyyy-MM-dd');
  const m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(String(x == null ? '' : x).trim());
  return m ? gsrIso_(m[3], m[2], m[1]) : '';
}