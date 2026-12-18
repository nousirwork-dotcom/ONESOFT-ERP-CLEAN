'use strict';
/**
 * A receipt the printer prints in its own letters (ESC/POS text), as the
 * cashier programs before us did: a fraction of a second, where a receipt
 * drawn as a picture took seconds on a slow printer.
 *
 * Arabic goes in code page 864, which holds the joined forms of the letters,
 * not the letters themselves: each word is joined here, and written from
 * right to left, before it is sent.
 */

/** Unicode's presentation forms to code page 864. */
const CP864 = new Map(Object.entries({
  FE80: 0xc1, FE81: 0xc2, FE82: 0xa2, FE83: 0xc3, FE84: 0xa5, FE85: 0xc4, FE8B: 0xc6, FE8D: 0xc7, FE8E: 0xa8, FE8F: 0xa9, FE91: 0xc8, FE93: 0xc9, FE95: 0xaa, FE97: 0xca,
  FE99: 0xab, FE9B: 0xcb, FE9D: 0xad, FE9F: 0xcc, FEA1: 0xae, FEA3: 0xcd, FEA5: 0xaf, FEA7: 0xce, FEA9: 0xcf, FEAB: 0xd0, FEAD: 0xd1, FEAF: 0xd2, FEB1: 0xbc, FEB3: 0xd3,
  FEB5: 0xbd, FEB7: 0xd4, FEB9: 0xbe, FEBB: 0xd5, FEBD: 0xeb, FEBF: 0xd6, FEC1: 0xd7, FEC5: 0xd8, FEC9: 0xdf, FECA: 0xc5, FECB: 0xd9, FECC: 0xec, FECD: 0xee, FECE: 0xed,
  FECF: 0xda, FED0: 0xf7, FED1: 0xba, FED3: 0xe1, FED5: 0xf8, FED7: 0xe2, FED9: 0xfc, FEDB: 0xe3, FEDD: 0xfb, FEDF: 0xe4, FEE1: 0xef, FEE3: 0xe5, FEE5: 0xf2, FEE7: 0xe6,
  FEE9: 0xf3, FEEB: 0xe7, FEEC: 0xf4, FEED: 0xe8, FEEF: 0xe9, FEF0: 0xf5, FEF1: 0xfd, FEF2: 0xf6, FEF3: 0xea, FEF5: 0xf9, FEF6: 0xfa, FEF7: 0x99, FEF8: 0x9a, FEFB: 0x9d,
  FEFC: 0x9e, '0640': 0xe0, '060C': 0xac, '061B': 0xbb, '061F': 0xbf, '00D7': 0xde, '00F7': 0xdd, '00AB': 0x97, '00BB': 0x98, '00B0': 0x80,
  2500: 0x85, 2502: 0x86, '253C': 0x87, 2524: 0x88, '252C': 0x89, '251C': 0x8a, 2534: 0x8b, 2510: 0x8c, '250C': 0x8d, 2514: 0x8e, 2518: 0x8f,
}).map(([code, byte]) => [parseInt(code, 16), byte]));

/** Each letter's first presentation form, and whether it joins the letter after it. */
const LETTERS = new Map([
  ['ء', [0xfe80, false]], ['آ', [0xfe81, false]], ['أ', [0xfe83, false]], ['ؤ', [0xfe85, false]], ['إ', [0xfe87, false]], ['ئ', [0xfe89, true]], ['ا', [0xfe8d, false]],
  ['ب', [0xfe8f, true]], ['ة', [0xfe93, false]], ['ت', [0xfe95, true]], ['ث', [0xfe99, true]], ['ج', [0xfe9d, true]], ['ح', [0xfea1, true]], ['خ', [0xfea5, true]],
  ['د', [0xfea9, false]], ['ذ', [0xfeab, false]], ['ر', [0xfead, false]], ['ز', [0xfeaf, false]], ['س', [0xfeb1, true]], ['ش', [0xfeb5, true]], ['ص', [0xfeb9, true]],
  ['ض', [0xfebd, true]], ['ط', [0xfec1, true]], ['ظ', [0xfec5, true]], ['ع', [0xfec9, true]], ['غ', [0xfecd, true]], ['ف', [0xfed1, true]], ['ق', [0xfed5, true]],
  ['ك', [0xfed9, true]], ['ل', [0xfedd, true]], ['م', [0xfee1, true]], ['ن', [0xfee5, true]], ['ه', [0xfee9, true]], ['و', [0xfeed, false]], ['ى', [0xfeef, false]],
  ['ي', [0xfef1, true]], ['ـ', [0x0640, true]],
]);
/** Lam with an alef: one sign, isolated or joined to the letter before. */
const LAM_ALEF = new Map([['ا', 0xfefb], ['أ', 0xfef7], ['إ', 0xfefb], ['آ', 0xfef5]]);
/** Code page 864 has no letter for these: the nearest one it has. */
const NEAREST = new Map([['إ', 'ا'], ['ٱ', 'ا'], ['ی', 'ي'], ['ک', 'ك'], ['ە', 'ه']]);
const ARABIC = /[؀-ۿ]/;
const MARKS = /[ً-ٰٟۖ-ۭ]/g;

/** The forms a letter may take in a word, best first, as code page 864 holds them. */
function sign(base, form) {
  if (base === 0x0640) return [0x0640];
  const want = { isolated: [base, base + 1], final: [base + 1, base], initial: [base + 2, base], medial: [base + 3, base + 2, base] }[form];
  return want;
}

/** One word in Arabic letters, joined, in the order the eye reads it left to right. */
function shapeWord(word) {
  const letters = [...word.replace(MARKS, '')].map((one) => NEAREST.get(one) ?? one);
  const out = [];
  for (let i = 0; i < letters.length; i += 1) {
    const one = letters[i]; const known = LETTERS.get(one);
    if (!known) { out.push(one); continue; }
    const before = LETTERS.get(letters[i - 1]); const joinsBefore = !!before && before[1];
    if (one === 'ل' && LAM_ALEF.has(letters[i + 1])) { const lig = LAM_ALEF.get(letters[i + 1]); out.push(String.fromCharCode(joinsBefore ? lig + 1 : lig)); i += 1; continue; }
    const joinsAfter = known[1] && LETTERS.has(letters[i + 1]);
    const form = joinsBefore && joinsAfter ? 'medial' : joinsBefore ? 'final' : joinsAfter ? 'initial' : 'isolated';
    const found = sign(known[0], form).find((code) => CP864.has(code));
    out.push(String.fromCharCode(found ?? known[0]));
  }
  return out.reverse().join('');
}

const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '<': '>', '>': '<', '«': '»', '»': '«' };
/** A line as it is to be printed left to right: Arabic words joined and turned, numbers and Latin left as they are. */
function visual(text) {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!ARABIC.test(line)) return line;
  // Words in the order the eye meets them from the right; a run of Latin and numbers keeps its own order.
  const words = line.split(' ').map((word) => (ARABIC.test(word) ? [...shapeWord(word)].map((one) => MIRROR[one] ?? one).join('') : word));
  return words.reverse().join(' ');
}

/** The bytes for a printed line in code page 864. */
function encode(text) {
  const bytes = [];
  for (const one of text) {
    const code = one.codePointAt(0);
    if (code < 0x80) bytes.push(code === 0x25 ? 0x25 : code);
    else bytes.push(CP864.get(code) ?? 0x3f);
  }
  return Buffer.from(bytes);
}

/** Text on the right and text on the left of one line, `width` letters wide. */
function both(right, left, width) {
  const r = visual(right); const l = visual(left); const room = width - r.length - l.length;
  if (room >= 1) return l + ' '.repeat(room) + r;
  // Too long together: the right side on its own line, the left under it.
  return `${' '.repeat(Math.max(0, width - r.length))}${r}\n${l}`;
}
/** Right-aligned, as Arabic is read; cut into lines that fit. */
function right(text, width) {
  const out = []; let line = '';
  for (const word of String(text ?? '').split(/\s+/).filter(Boolean)) {
    if (line && (`${line} ${word}`).length > width) { out.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out.map((one) => { const v = visual(one); return ' '.repeat(Math.max(0, width - v.length)) + v; }).join('\n');
}

const ESC = 0x1b; const GS = 0x1d;
const cmd = (...bytes) => Buffer.from(bytes);
const CENTER = cmd(ESC, 0x61, 1); const LEFT = cmd(ESC, 0x61, 0);
const BOLD = (on) => cmd(ESC, 0x45, on ? 1 : 0);
const SIZE = (big) => cmd(GS, 0x21, big ? 0x11 : 0x00);
/** Character size: 0 as is, TALL twice as tall, WIDE_TALL twice as wide and tall. */
const TALL = 0x01; const WIDE_TALL = 0x11;
const SIZE_OF = (size) => cmd(GS, 0x21, size);

/** The receipt's QR code by the printer's own command: drawn by the printer, sent as a few bytes. */
function qr(data) {
  const text = Buffer.from(String(data), 'utf8'); const length = text.length + 3;
  return Buffer.concat([
    cmd(GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0), cmd(GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, 7), cmd(GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31),
    cmd(GS, 0x28, 0x6b, length & 255, length >> 8, 0x31, 0x50, 0x30), text, cmd(GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30),
  ]);
}

/**
 * One copy of a receipt (`ReceiptText` of the server), as ESC/POS bytes.
 * `codePage` is the number the printer gives code page 864; `width` the letters on a line of Font A.
 */
function textReceipt(r, options = {}) {
  // The receipt chosen in the print centre: Odoo's standard one has a layout of its own, the others are a choice of parts.
  const style = r.style ?? { layout: 'odoo' };
  return style.layout === 'odoo' ? odooText(r, options) : styledText(r, style, options);
}

/** Odoo's standard till receipt («أودو القياسي», pos22), in the printer's letters. */
function odooText(r, { codePage = 22, width = 48 } = {}) {
  // Laid out as a till receipt usually is: who sold, what, the total in large, how it was paid, the tax, then the invoice's facts and its QR.
  // The body is printed twice as tall, so it reads at arm's length; the columns stay 48.
  const parts = [cmd(ESC, 0x40), cmd(ESC, 0x74, codePage & 255), cmd(ESC, 0x52, 0)];
  const line = (text = '') => parts.push(encode(text), cmd(0x0a));
  const rule = (mark = '-') => { parts.push(SIZE_OF(0)); line(mark.repeat(width)); };
  const say = (size, bold, write) => { parts.push(SIZE_OF(size), BOLD(bold)); write(); parts.push(SIZE_OF(0), BOLD(false)); };
  const centered = (text, size = 0, bold = false) => { parts.push(CENTER); say(size, bold, () => { for (const one of String(text ?? '').split('\n')) if (one.trim()) line(visual(one)); }); parts.push(LEFT); };
  const row = (label, value, size = TALL, bold = false) => say(size, bold, () => line(both(label, value, size & 0x10 ? width / 2 : width)));
  const money = (value) => `${value} ${r.currency ?? ''}`.trim();

  centered(r.name, WIDE_TALL, true);
  if (r.vat) centered(`الرقم الضريبي: ${r.vat}`);
  if (r.cr) centered(`السجل التجاري: ${r.cr}`);
  for (const one of r.address ?? []) centered(one);
  rule('=');
  centered(r.titleAr, TALL, true); if (r.titleEn) centered(r.titleEn);
  if (r.order) { centered('رقم الطلب'); centered(r.order, WIDE_TALL, true); }
  rule();
  for (const one of r.lines ?? []) {
    say(TALL, true, () => { for (const piece of right(bare(one.name), width).split('\n')) line(piece); });
    row(`  ${one.quantity}${one.unit ? ` ${one.unit}` : ''} × ${one.price}`, one.total);
  }
  rule();
  row('الإجمالي', money(r.total), WIDE_TALL, true);
  rule();
  for (const one of r.payments ?? []) row(one.name, one.amount);
  rule();
  row('المبلغ دون الضريبة', r.untaxed, 0);
  row('ضريبة القيمة المضافة', r.tax, 0);
  rule();
  row('رقم الفاتورة', r.number, 0);
  row('التاريخ', r.date, 0);
  if (r.customer) row('العميل', r.customer, 0);
  if (r.servedBy) row('الكاشير', r.servedBy, 0);
  if (r.qr) { parts.push(CENTER); line(); parts.push(qr(r.qr)); line(); parts.push(LEFT); }
  if (r.footer) for (const one of String(r.footer).split('\n')) centered(one, TALL);
  // Feed past the cutter, and cut.
  parts.push(cmd(ESC, 0x64, 4), cmd(GS, 0x56, 66, 0));
  return Buffer.concat(parts);
}

const INVERSE = (on) => cmd(GS, 0x42, on ? 1 : 0);
const UNDERLINE = (on) => cmd(ESC, 0x2d, on ? 2 : 0);
/** What each separator of the print centre is drawn with in letters. */
const MARKS_OF = { dashed: '-', solid: '─', double: '=', dotted: '.', stars: '* ' };
/** An item's name without the code the screens put before it ("[1026] شوب"): the receipt names the item. */
const bare = (name) => String(name ?? '').replace(/^\[[^\]]*\]\s*/, '');

/**
 * A receipt of the print centre (pos1…pos21) in the printer's letters: the same choice of parts as its
 * picture — the header, the title, the separators, how items are listed, the totals, and the QR —
 * drawn with the printer's own sizes, reversed and underlined letters, so it prints in a fraction of a second.
 */
function styledText(r, o, { codePage = 22, width = 48 } = {}) {
  const parts = [cmd(ESC, 0x40), cmd(ESC, 0x74, codePage & 255), cmd(ESC, 0x52, 0)];
  const line = (text = '') => parts.push(encode(text), cmd(0x0a));
  const en = (ar, english) => (o.bilingual && english ? `${ar} ${english}` : ar);
  const say = (size, bold, write, { inverse = false, underline = false } = {}) => {
    parts.push(SIZE_OF(size), BOLD(bold), INVERSE(inverse), UNDERLINE(underline)); write(); parts.push(SIZE_OF(0), BOLD(false), INVERSE(false), UNDERLINE(false));
  };
  const cols = (size) => (size & 0x10 ? width / 2 : width);
  const centered = (text, size = 0, bold = false, look = {}) => { parts.push(CENTER); say(size, bold, () => { for (const one of String(text ?? '').split('\n')) if (one.trim()) line(visual(one)); }, look); parts.push(LEFT); };
  const rightText = (text, size = 0, bold = false) => say(size, bold, () => { for (const piece of right(text, cols(size)).split('\n')) line(piece); });
  const row = (label, value, size = 0, bold = false, look = {}) => say(size, bold, () => line(both(label, value, cols(size))), look);
  const mark = MARKS_OF[o.sep] ?? '-';
  const rule = () => { parts.push(SIZE_OF(0)); line(mark.repeat(Math.ceil(width / mark.length)).slice(0, width)); };
  const boxed = (write) => { parts.push(SIZE_OF(0)); line('┌' + '─'.repeat(width - 2) + '┐'); write(); parts.push(SIZE_OF(0)); line('└' + '─'.repeat(width - 2) + '┘'); };
  const money = (value) => `${value} ${r.currency ?? ''}`.trim();
  const qrHere = () => { if (r.qr) { parts.push(CENTER); line(); parts.push(qr(r.qr)); line(); parts.push(LEFT); } };
  const order = () => { if (r.order) centered(r.order, WIDE_TALL, true); };

  // The company: in the middle, on the side, as a banner, in a box, or plainly.
  const names = () => { if (o.header === 'side') { rightText(r.name, WIDE_TALL, true); if (o.bilingual && r.nameEn) rightText(r.nameEn); } else { centered(r.name, o.header === 'minimal' ? TALL : WIDE_TALL, true, o.header === 'banner' ? { inverse: true } : {}); if (o.bilingual && r.nameEn) centered(r.nameEn); } };
  if (o.header === 'box') boxed(names); else names();
  const facts = [r.vat && en('الرقم الضريبي', 'VAT') + `: ${r.vat}`, r.cr && en('السجل التجاري', 'C.R.') + `: ${r.cr}`, ...(r.address ?? []), r.phone && `هاتف: ${r.phone}`].filter(Boolean);
  for (const one of facts) (o.header === 'side' ? rightText(one) : centered(one));
  if (o.order !== 'title') order();
  rule();
  // The title: plain, reversed, in a box, or underlined.
  const title = () => { centered(r.titleAr, TALL, true, { inverse: o.title === 'inverse', underline: o.title === 'underline' }); if (o.bilingual && r.titleEn) centered(r.titleEn); };
  if (o.title === 'boxed') boxed(title); else title();
  if (o.order === 'title') order();
  if (o.qr === 'top') qrHere();
  row(en('رقم الفاتورة', 'No.'), r.number); row(en('التاريخ', 'Date'), r.date);
  if (r.servedBy) row(en('البائع', 'Cashier'), r.servedBy);
  if (r.customer) row(en('العميل', 'Customer'), r.customer);
  rule();
  // The items: a table, one line each, numbered, or two lines each.
  const items = r.lines ?? [];
  // A table only while its columns hold every figure whole: amounts are never cut; else two lines an item.
  const longest = (key) => Math.max(0, ...(r.lines ?? []).map((one) => String(one[key] ?? '').length));
  const amountWidth = Math.max(9, longest('total') + 2, longest('price') + 2);
  const quantityWidth = Math.max(7, longest('quantity') + 2);
  const tableFits = width - quantityWidth - amountWidth * 2 - 5 >= 12;
  if (o.lines === 'table' && tableFits) {
    // A table with its borders, read from the right: the item, the quantity, the price, the amount.
    const q = quantityWidth; const a = amountWidth; const n = width - q - a * 2 - 5;
    const cell = (text, w) => { const v = visual(String(text ?? '')); return v.length > w ? v.slice(0, w) : ' '.repeat(Math.floor((w - v.length) / 2)) + v + ' '.repeat(Math.ceil((w - v.length) / 2)); };
    const edge = (l, m, r) => l + '─'.repeat(a) + m + '─'.repeat(a) + m + '─'.repeat(q) + m + '─'.repeat(n) + r;
    const cells = (amount, price, quantity, name) => '│' + cell(amount, a) + '│' + cell(price, a) + '│' + cell(quantity, q) + '│' + name + '│';
    line(edge('┌', '┬', '┐'));
    say(0, true, () => line(cells(en('الإجمالي', ''), 'السعر', 'الكمية', cell('الصنف', n))));
    line(edge('├', '┼', '┤'));
    for (const one of items) {
      const name = right(bare(one.name), n).split('\n');
      line(cells(one.total, one.price, one.quantity, name[0]));
      for (const more of name.slice(1)) line(cells('', '', '', more));
    }
    line(edge('└', '┴', '┘'));
  } else {
    items.forEach((one, i) => {
      if (o.lines === 'compact') return row(`${one.quantity} × ${bare(one.name)}`, one.total, TALL);
      rightText(`${o.lines === 'numbered' ? `${i + 1}. ` : ''}${bare(one.name)}`, TALL, true);
      row(`  ${one.quantity}${one.unit ? ` ${one.unit}` : ''} × ${one.price}`, one.total, TALL);
    });
  }
  if (o.lines !== 'table') rule(); // a table closes itself
  // The totals: plain, in a box, the total large, or the total reversed.
  const totals = () => {
    row(en('الإجمالي قبل الضريبة', 'Subtotal'), r.untaxed);
    if (r.discount) row(en('منه خصومات', 'Discounts'), r.discount);
    row(en('ضريبة القيمة المضافة', 'VAT'), r.tax);
    const big = o.totals === 'big' || o.totals === 'inverse' ? WIDE_TALL : TALL;
    row(en('الإجمالي', 'Total'), money(r.total), big, true, { inverse: o.totals === 'inverse' });
  };
  if (o.totals === 'boxed') boxed(totals); else totals();
  if ((r.payments ?? []).length) { rule(); for (const one of r.payments) row(one.name, one.amount); }
  if (o.qr !== 'top') qrHere();
  if (r.footer) for (const one of String(r.footer).split('\n')) centered(one);
  centered(en('شكرًا لزيارتكم', ''), TALL, true); if (o.bilingual) centered('Thank you for your visit');
  parts.push(cmd(ESC, 0x64, 4), cmd(GS, 0x56, 66, 0));
  return Buffer.concat(parts);
}

/** One page that prints an Arabic line in each of the code pages printers give to 864, to find this printer's. */
function codePageSample() {
  const parts = [cmd(ESC, 0x40)];
  for (const page of [22, 28, 32, 37, 50, 63, 92]) parts.push(cmd(ESC, 0x74, page), encode(`${page}: `), encode(visual('فاتورة ضريبية مبسطة لا إله')), cmd(0x0a));
  parts.push(cmd(ESC, 0x74, 0), encode('The number before the line that reads well.'), cmd(0x0a), cmd(ESC, 0x64, 4), cmd(GS, 0x56, 66, 0));
  return Buffer.concat(parts);
}

/**
 * The receipt as it will come out of the printer, drawn as a page: the very bytes textReceipt sends, read back —
 * the printer's letters, its sizes, bold, reversed and underlined words, the lines and the QR's place. The preview
 * shows what prints, not a summary of it.
 */
function textReceiptPreview(r, options = {}) {
  const bytes = textReceipt(r, options);
  const back = new Map();
  for (const [code, byte] of CP864) if (!back.has(byte)) back.set(byte, String.fromCharCode(code));
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const lines = []; let line = ''; let run = '';
  let size = 0, bold = 0, inv = 0, ul = 0, center = 0;
  const close = () => { if (run) { const cls = [size & 0x10 ? 'w' : '', size & 0x01 ? 't' : '', bold ? 'b' : '', inv ? 'i' : '', ul ? 'u' : ''].join(' ').trim(); line += cls ? `<span class="${cls}">${esc(run)}</span>` : esc(run); run = ''; } };
  const newLine = () => { close(); lines.push(`<div class="l${center ? ' c' : ''}">${line || '&nbsp;'}</div>`); line = ''; };
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b === 0x1b) { close(); const c = bytes[i + 1];
      if (c === 0x40) { i += 1; continue; } if (c === 0x74 || c === 0x52 || c === 0x64) { i += 2; continue; }
      if (c === 0x61) { center = bytes[i + 2]; i += 2; continue; } if (c === 0x45) { bold = bytes[i + 2]; i += 2; continue; } if (c === 0x2d) { ul = bytes[i + 2]; i += 2; continue; }
      i += 1; continue; }
    if (b === 0x1d) { close(); const c = bytes[i + 1];
      if (c === 0x21) { size = bytes[i + 2]; i += 2; continue; } if (c === 0x42) { inv = bytes[i + 2]; i += 2; continue; } if (c === 0x56) { i += 3; continue; }
      if (c === 0x28) { const len = bytes[i + 3] | (bytes[i + 4] << 8); if (bytes[i + 6] === 0x50) line += '<span class="qr">QR</span>'; i += 4 + len; continue; }
      i += 1; continue; }
    if (b === 0x0a) { newLine(); continue; }
    run += b < 0x80 ? String.fromCharCode(b) : (back.get(b) ?? '?');
  }
  close(); if (line) newLine();
  return `<!doctype html><html lang="ar"><head><meta charset="utf-8"><style>@page{size:72mm auto;margin:2mm}
body{margin:0;background:#fff}.paper{width:48ch;margin:0 auto;padding:6px;font:12px/1.3 "Courier New",monospace;color:#000;direction:ltr;unicode-bidi:bidi-override}
.paper *{direction:ltr;unicode-bidi:bidi-override}.l{white-space:pre;overflow:hidden}.c{text-align:center}.t{display:inline-block;transform:scaleY(1.8);transform-origin:bottom;margin-top:.45em}
.w{font-size:1.9em}.b{font-weight:bold}.i{background:#000;color:#fff}.u{text-decoration:underline}.qr{display:inline-block;border:2px solid #000;padding:16px 24px;margin:6px;font:bold 11px Tahoma}</style></head>
<body><div class="paper">${lines.join('')}</div></body></html>`;
}

module.exports = { textReceipt, textReceiptPreview, codePageSample, visual, shapeWord, encode };
