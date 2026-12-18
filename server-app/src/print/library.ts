import { footCells, pictureStyle, type FootPicture, type PlacedSign } from '../../../client-app/src/shared/lib/signatures.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { LIBRARY_JSON } from './library.generated.js';
import { receipt, type ReceiptDesign } from './receipt.js';
import { render, write, type Html, type Templates } from './qweb.js';

/**
 * The print library: 196 designs of the OneSoft Document Templates module, and
 * its print options, which apply on top of any design without editing it.
 */

export type Design = { code: string; number: number; sequence: number; category: 'commercial' | 'stock' | 'voucher' | 'confirmation' | 'journal' | 'pos'; body: string; picture: string; types: string[]; paper: { size: string; landscape: boolean; margins: [number, number, number, number] } };
const LIBRARY = JSON.parse(LIBRARY_JSON) as { templates: Templates; catalogue: Design[]; receipts: Record<string, ReceiptDesign>; receiptCss: string };
// «أودو»: the receipt of Odoo's own point of sale — the company in a box, dashed lines, the title
// underlined with the order number under it, one line an item, the totals in a box. First in the list.
LIBRARY.receipts.pos21 = { header: 'box', bilingual: false, title: 'underline', sep: 'dashed', lines: 'compact', totals: 'boxed', qr: 'bottom', order: 'title' };
LIBRARY.catalogue.push({ ...LIBRARY.catalogue.find((one) => one.code === 'pos5')!, code: 'pos21', number: 521, sequence: 500 });
// «أودو القياسي»: Odoo's standard till receipt (receipt.ts, odooReceipt). First of all.
LIBRARY.receipts.pos22 = { layout: 'odoo', header: 'center', bilingual: true, title: 'plain', sep: 'dashed', lines: 'two_line', totals: 'plain', qr: 'bottom' };
LIBRARY.catalogue.push({ ...LIBRARY.catalogue.find((one) => one.code === 'pos1')!, code: 'pos22', number: 522, sequence: 499 });
export const DESIGNS = LIBRARY.catalogue.map((one) => (one.category === 'confirmation' ? { ...one, types: ['confirmation'] } : one)).sort((a, b) => a.sequence - b.sequence);
export const designOf = (code: string) => DESIGNS.find((one) => one.code === code);
/** A till receipt's choice of parts (header, title, lines, totals…): what its text copy follows too. */
export const receiptStyleOf = (code: string): ReceiptDesign | undefined => LIBRARY.receipts[code];

// ── Options ───────────────────────────────────────────────────────────────────

/** Regular, bold, and what draws a letter they lack. Each weight is a family of its own. */
const FONTS = {
  tajawal: ["'OS Tajawal 500'", "'OS Tajawal 700'", "'OS DV R'"], plex: ["'OS1588 Arabic R'", "'OS1588 Arabic B'", "'OS DV R'"], naskh: ["'OS Naskh R'", "'OS Naskh B'", "'OS Sans R'"], dejavu: ["'OS DV R'", "'OS DV B'", 'sans-serif'],
  arial: ["'OS Sans R'", "'OS Sans B'", "'OS Naskh R'"], arial_narrow: ["'OS1588 Narrow R'", "'OS1588 Narrow B'", "'OS1588 Arabic R'"], times_arabic: ["'OS Serif R', 'OS SansAr R'", "'OS Serif B', 'OS SansAr B'", "'OS DV R'"],
  arial_arabic: ["'OS Sans R', 'OS SansAr R'", "'OS Sans B', 'OS SansAr B'", "'OS DV R'"], arial_narrow_arabic: ["'OS1588 Narrow R', 'OS SansAr R'", "'OS1588 Narrow B', 'OS SansAr B'", "'OS DV R'"],
  arial_naskh: ["'OS Sans R', 'OS Naskh R'", "'OS Sans B', 'OS Naskh B'", "'OS DV R'"], arial_black: ["'OS Black', 'OS SansAr B'", "'OS Black', 'OS SansAr B'", "'OS DV B'"], arial_rounded: ["'OS Rounded', 'OS SansAr R'", "'OS Rounded', 'OS SansAr B'", "'OS DV R'"],
} as const;
const FILES: Record<string, string> = {
  'OS1588 Narrow R': 'OS1588-Narrow-Regular', 'OS1588 Narrow B': 'OS1588-Narrow-Bold', 'OS1588 Arabic R': 'OS1588-Arabic-Regular', 'OS1588 Arabic B': 'OS1588-Arabic-SemiBold', 'OS Sans R': 'OS-Sans-Regular', 'OS Sans B': 'OS-Sans-Bold',
  'OS Serif B': 'OS-Serif-Bold', 'OS Serif R': 'OS-Serif-Regular', 'OS Naskh R': 'OS-Naskh-Regular', 'OS Naskh B': 'OS-Naskh-Bold', 'OS DV R': 'OS-DV-Regular', 'OS DV B': 'OS-DV-Bold', 'OS Tajawal 500': 'OS-Tajawal-500', 'OS Tajawal 700': 'OS-Tajawal-700',
  'OS Tajawal 800': 'OS-Tajawal-800', 'OS SansAr R': 'OS-SansAr-Regular', 'OS SansAr B': 'OS-SansAr-Bold', 'OS Black': 'OS-Black', 'OS Rounded': 'OS-Rounded',
};

const color = z.union([z.literal(''), z.string().regex(/^#(?:[\da-f]{3}|[\da-f]{6})$/i, 'يجب أن يكون اللون بصيغة #000000')]).default('');
const thickness = z.enum(['', 'none', '0.3', '0.6', '1', '1.6', '2.4']).default('');
const picture = z.union([z.literal(''), z.string().max(3_000_000, 'الصورة كبيرة. الحد الأقصى 2 ميجابايت').regex(/^data:image\/(png|jpe?g|webp|svg\+xml);base64,[A-Za-z\d+/=]+$/, 'الصورة غير صالحة')]).default('');
const align = z.enum(['', 'right', 'center', 'left']).default('');
const move = z.number().min(-40, 'أقصى تحريك 40 مم').max(40, 'أقصى تحريك 40 مم').default(0);
const size = (most: number) => z.number().min(0).max(most).default(0);
const letters = z.union([z.literal(0), z.number().min(5, 'حجم الخط من 5 إلى 40').max(40, 'حجم الخط من 5 إلى 40')]).default(0);
/** Empty: every design. */
const design = z.string().max(20).default('');
const margin = z.number().min(-20, 'الهامش من -20 إلى 40').max(40, 'الهامش من -20 إلى 40').default(0);
export const printOptions = z.object({
  nameAr: z.string().trim().max(200).default(''), nameEn: z.string().trim().max(200).default(''), taglineAr: z.string().trim().max(200).default(''), taglineEn: z.string().trim().max(200).default(''),
  /** Terms, bank accounts...: printed where the design puts the company's footer. */
  footer: z.string().trim().max(2000).default(''), hideLogo: z.boolean().default(false), showPrintInfo: z.boolean().default(true),
  font: z.enum(['', ...Object.keys(FONTS)] as ['', ...Array<keyof typeof FONTS>]).default(''), digits: z.enum(['', 'arabic', 'latin']).default(''),
  outerWidth: thickness, outerColor: color, innerWidth: thickness, innerColor: color, innerMode: z.enum(['', 'grid', 'rows', 'none']).default(''), tableFrame: z.boolean().default(false), pageFrame: z.boolean().default(false),
  noFill: z.boolean().default(false), blackText: z.boolean().default(false), qrSize: z.union([z.literal(0), z.number().min(15, 'حجم QR من 15 إلى 60 مم').max(60, 'حجم QR من 15 إلى 60 مم')]).default(0),
  margins: z.object({ top: margin, right: margin, bottom: margin, left: margin }).default({ top: 0, right: 0, bottom: 0, left: 0 }),
  draftWord: z.boolean().default(true), /** The till receipt shows each line's price with its tax, as the customer pays it. */ receiptPricesWithTax: z.boolean().default(false), watermark: z.string().trim().max(40).default(''), stamp: z.boolean().default(false), signSize: z.number().min(10).max(80).default(35),
  background: picture, backgroundDesign: design, backgroundArea: z.enum(['page', 'custom']).default('page'), backgroundTop: size(400), backgroundRight: size(400), backgroundWidth: z.number().min(1).max(200).default(100), backgroundHeight: size(400), backgroundLevel: z.number().int().min(1).max(20).default(3),
  positions: z.array(z.object({ design: z.string().min(1).max(20), element: z.enum(['name', 'logo', 'address', 'ids', 'title', 'qr', 'stamp']), left: move, down: move, width: size(200), align, size: letters })).max(100).default([]),
  texts: z.array(z.object({ source: z.string().trim().min(1, 'أدخل الكلمة المطلوب تغييرها').max(200), replacement: z.string().trim().max(200), match: z.enum(['exact', 'contains']).default('exact'), scope: z.enum(['all', 'commercial', 'voucher', 'stock', 'journal']).default('all') })).max(100).default([]),
  extras: z.array(z.object({
    design, text: z.string().trim().min(1, 'أدخل النص').max(1000), place: z.enum(['top', 'after_name', 'after_address', 'after_title', 'bottom']).default('bottom'), size: z.number().min(5).max(40).default(10), bold: z.boolean().default(false), align: z.enum(['right', 'center', 'left']).default('center'),
    left: move, down: move, width: size(200), frame: z.enum(['', 'solid', 'dashed', 'dotted', 'double']).default(''), frameColor: color, rounded: z.boolean().default(false), fill: color,
  })).max(50).default([]),
});
export type PrintOptions = z.infer<typeof printOptions>;

// ── The options on a drawn design ─────────────────────────────────────────────

const elements = (node: Html): Html[] => node.children.flatMap((c) => (typeof c === 'string' ? [] : [c, ...elements(c)]));
const inside = (node: Html): string => node.children.map((c) => (typeof c === 'string' ? c : inside(c))).join('');
const has = (node: Html, name: string) => (node.attrs.class ?? '').split(/\s+/).includes(name);
const restyle = (node: Html, css: string) => { node.attrs.style = [node.attrs.style?.trim().replace(/;$/, ''), css].filter(Boolean).join(';'); };
const parentOf = (root: Html, child: Html): Html => [root, ...elements(root)].find((node) => node.children.includes(child))!;

const BOLD_NAME = /( B| 700| 800|Bold|SemiBold|Black)$/;
/** The design's own fonts replaced, bold kept bold. */
function refont(css: string, regular: string, bold: string): string {
  if (css.includes('src:')) return css;
  const heavy = /font-weight\s*:\s*(?:bold|bolder|[6-9]00)/i.test(css);
  const family = /font-family\s*:\s*([^;{}]+)/i.exec(css);
  if (!family) return heavy ? `${css.trim().replace(/;$/, '')}; font-family: ${bold}` : css;
  const isBold = heavy || family[1].replace('!important', '').split(',').some((name) => BOLD_NAME.test(name.trim().replace(/^['"]|['"]$/g, '').trim()));
  return css.replace(family[1], () => (isBold ? bold : regular) + (family[1].includes('!important') ? ' !important' : ''));
}

function stylesheet(o: PrintOptions): string {
  const rules: string[] = []; const strong = '.os-styled'.repeat(6); const scoped = (tags: string[]) => tags.map((tag) => `${strong} ${tag}`).join(', ');
  if (o.font) { const [regular, bold, spare] = FONTS[o.font]; rules.push(`.os-styled { font-family: ${regular}, ${spare}; }`, `${scoped(['b', 'strong', 'th', 'h1', 'h2', 'h3', 'h4'])} { font-family: ${bold}, ${spare}; }`); }
  for (const [tags, width, colour] of [[['div', 'table', 'section', 'header', 'footer', 'p', 'span', 'hr', 'img'], o.outerWidth, o.outerColor], [['td', 'th', 'tr', 'thead', 'tbody', 'tfoot'], o.innerWidth, o.innerColor]] as const) {
    const css = [width === 'none' ? 'border-style: none !important;' : width ? `border-width: ${Number(width)}pt !important;` : '', colour && width !== 'none' ? `border-color: ${colour} !important;` : ''].join('');
    if (css) rules.push(`${scoped([...tags])} { ${css} }`);
  }
  const line = (width: string, colour: string, standard: string) => `${Number(!width || width === 'none' ? standard : width)}pt solid ${colour || '#000000'}`;
  const inner = line(o.innerWidth, o.innerColor, '0.6'); const outer = line(o.outerWidth, o.outerColor, '1');
  const cells = ['', 'thead > ', 'tbody > ', 'tfoot > '].flatMap((part) => ['td', 'th'].map((cell) => `${strong} table.os-grid > ${part}tr > ${cell}`)).join(', ');
  if (o.innerMode === 'grid') rules.push(`${cells} { border: ${inner} !important; }`);
  if (o.innerMode === 'rows') rules.push(`${cells} { border-left: none !important; border-right: none !important; border-top: ${inner} !important; border-bottom: ${inner} !important; }`);
  if (o.innerMode === 'none') rules.push(`${cells} { border: none !important; }`);
  if (o.tableFrame) rules.push(`${strong} table.os-grid { border: ${outer} !important; border-collapse: collapse !important; }`);
  if (o.pageFrame) rules.push(`div.os-root { outline: ${outer} !important; outline-offset: 4pt; }`);
  if (o.qrSize) rules.push(`${strong} img[alt="ZATCA QR"], ${strong} img[alt="QR"] { width: ${o.qrSize}mm !important; height: ${o.qrSize}mm !important; max-width: none !important; max-height: none !important; }`);
  if (o.noFill) rules.push(`${strong}, ${strong} * { background-color: transparent !important; background-image: none !important; }`);
  if (o.blackText) rules.push(`${strong}, ${strong} * { color: #000 !important; }`);
  return rules.join('\n');
}

const ALIGN = { right: 'text-align:right;margin-left:auto;margin-right:0', center: 'text-align:center;margin-left:auto;margin-right:auto', left: 'text-align:left;margin-left:0;margin-right:auto' };
const marked = (root: Html, element: string) => {
  const nodes = elements(root).filter((node) => node.attrs['data-os'] === element);
  return nodes.length ? nodes : elements(root).filter((node) => node.tag === 'img' && ((element === 'logo' && node.attrs.alt === 'Logo') || (element === 'qr' && /^(ZATCA )?QR$/.test(node.attrs.alt ?? ''))));
};
/** Only the element moves; the rest of the design keeps its place. */
function shift(root: Html, p: PrintOptions['positions'][number]) {
  for (let node of marked(root, p.element)) {
    if (['td', 'th'].includes(node.tag)) { const box: Html = { tag: 'div', attrs: {}, children: node.children }; node.children = [box]; node = box; } else if ((p.width || p.align) && ['span', 'img'].includes(node.tag)) { const box: Html = { tag: 'div', attrs: {}, children: [node] }; const parent = parentOf(root, node); parent.children[parent.children.indexOf(node)] = box; node = box; }
    restyle(node, ['position:relative', p.left && `left:${-p.left}mm`, p.down && `top:${p.down}mm`, p.width && `width:${p.width}mm;white-space:normal;overflow-wrap:break-word`, p.align && ALIGN[p.align], p.size && `font-size:${p.size}pt`].filter(Boolean).join(';'));
    if (p.size) for (const child of elements(node)) if (!['br', 'img'].includes(child.tag)) restyle(child, `font-size:${p.size}pt`);
  }
}
function addText(root: Html, e: PrintOptions['extras'][number]) {
  const border = e.frame ? `border:${e.frame === 'double' ? 1.6 : 0.6}pt ${e.frame} ${e.frameColor || '#000000'};padding:3pt 6pt${e.rounded ? ';border-radius:6pt' : ''}` : e.fill ? 'padding:3pt 6pt' : '';
  const box: Html = { tag: 'div', attrs: { class: 'os-extra', style: ['position:relative;white-space:pre-line;overflow-wrap:break-word', `font-size:${e.size}pt`, ALIGN[e.align], e.bold && 'font-weight:bold', e.width && `width:${e.width}mm`, e.left && `left:${-e.left}mm`, e.down && `top:${e.down}mm`, border, e.fill && `background-color:${e.fill}`].filter(Boolean).join(';') }, children: [e.text] };
  const anchor = e.place.startsWith('after_') ? marked(root, e.place.slice(6))[0] : undefined;
  if (e.place === 'bottom') root.children.push(box); else if (!anchor) root.children.unshift(box); else if (['td', 'th'].includes(anchor.tag)) anchor.children.push(box); else { const parent = parentOf(root, anchor); parent.children.splice(parent.children.indexOf(anchor) + 1, 0, box); }
}

const ARABIC = '٠١٢٣٤٥٦٧٨٩';
/** Arabic: a word with Latin letters (an invoice number, a code, an email) keeps its digits. */
const inDigits = (value: string, mode: PrintOptions['digits']) => (mode === 'latin' ? value.replace(/[٠-٩]/g, (c) => String(ARABIC.indexOf(c)))
  : value.split(/(\s+)/).map((word) => (/[A-Za-z]/.test(word) ? word : word.replace(/(?<=\d)[.,](?=\d)/g, (c) => (c === '.' ? '٫' : '٬')).replace(/\d/g, (c) => ARABIC[Number(c)]))).join(''));
function reword(node: Html, changes: PrintOptions['texts'], digits: PrintOptions['digits']) {
  // A title drawn in pieces ("بيانات " and "العميل") is one text to whoever changes it.
  const joined: Html['children'] = [];
  for (const child of node.children) { const before = joined.at(-1); if (typeof child === 'string' && typeof before === 'string') joined[joined.length - 1] = before + child; else joined.push(child); }
  node.children = joined.map((child) => {
    if (typeof child !== 'string') { if (child.tag !== 'style') reword(child, changes, digits); return child; }
    let value = child;
    if (value.trim()) for (const change of changes) {
      if (change.match === 'contains') value = value.split(change.source).join(change.replacement);
      else if (value.trim().replace(/\s+/g, ' ') === change.source.replace(/\s+/g, ' ')) { value = value.replace(value.trim(), () => change.replacement); break; }
    }
    return digits ? inDigits(value, digits) : value;
  });
}

type Extra = { draft?: boolean; stamp?: string; /** Those linked to this document, each with its place. */ signs?: PlacedSign[] };
function customize(root: Html, o: PrintOptions, one: Design, extra: Extra) {
  if (o.font) {
    const [regular, bold, spare] = FONTS[o.font]; const change = (css: string) => refont(css, `${regular}, ${spare}`, `${bold}, ${spare}`);
    for (const node of elements(root)) { if (node.tag === 'style') node.children = [node.children.join('').replace(/\{([^{}]*)\}/g, (_all, css) => `{${change(css)}}`)]; if (node.attrs.style) node.attrs.style = change(node.attrs.style); }
  }
  const cells = footCells({ stamp: o.stamp ? extra.stamp : '', stampSize: o.signSize, signs: extra.signs });
  if (cells) {
    const box = (p: FootPicture): Html => ({ tag: 'div', attrs: { ...(p.kind === 'stamp' ? { 'data-os': 'stamp' } : {}), style: `display:inline-block;margin:0 2mm;text-align:center;${p.style}` }, children: [{ tag: 'img', attrs: { src: p.image, alt: '', style: pictureStyle(p) }, children: [] }, ...p.lines.map((line): Html => ({ tag: 'div', attrs: { style: 'font-size:9pt' }, children: [line] }))] });
    root.children.push({ tag: 'table', attrs: { style: 'width:100%;direction:rtl;border:0 none;margin-top:6mm;page-break-inside:avoid' }, children: [{ tag: 'tr', attrs: {}, children: cells.map(({ side, pictures }): Html => ({ tag: 'td', attrs: { style: `width:33.3%;text-align:${side};vertical-align:bottom;border:0 none` }, children: pictures.map(box) })) }] });
  }
  const word = o.draftWord && extra.draft ? 'مسودة / DRAFT' : o.watermark;
  if (word) root.children.unshift({ tag: 'div', attrs: { class: 'os-watermark', style: 'position:absolute;left:0;right:0;top:95mm;z-index:-1;text-align:center;font-size:64pt;font-weight:bold;color:#e6e6e6;white-space:nowrap' }, children: [word] });
  if (o.background && (!o.backgroundDesign || o.backgroundDesign === one.code)) {
    const area = o.backgroundArea === 'page' ? 'top:0;right:0;width:100%;height:auto' : `top:${o.backgroundTop}mm;right:${o.backgroundRight}mm;width:${o.backgroundWidth}mm;height:${o.backgroundHeight ? `${o.backgroundHeight}mm` : 'auto'}`;
    root.children.unshift({ tag: 'img', attrs: { src: o.background, alt: '', style: `position:absolute;z-index:-1;opacity:${((o.backgroundLevel / 20) ** 2).toFixed(4)};${area}` }, children: [] });
  }
  for (const position of o.positions) if (position.design === one.code) shift(root, position);
  for (const text of o.extras) if (!text.design || text.design === one.code) addText(root, text);
  // Without a logo its empty frame goes too, and its place stays.
  if (o.hideLogo) for (const node of elements(root)) if ((has(node, 'logo') || has(node, 'logo-card')) && !inside(node).trim() && !elements(node).some((child) => child.tag === 'img')) restyle(node, 'visibility:hidden');
  if (o.innerMode || o.tableFrame) for (const node of elements(root)) if (node.tag === 'table' && node.children.flatMap((c) => (typeof c === 'string' ? [] : c.tag === 'tr' ? [c] : c.children.filter((row) => typeof row !== 'string' && row.tag === 'tr'))).length >= 2) node.attrs.class = `${node.attrs.class ?? ''} os-grid`.trim();
  const changes = o.texts.filter((change) => change.scope === 'all' || change.scope === one.category);
  if (changes.length || o.digits) reword(root, changes, o.digits);
  const css = stylesheet(o);
  if (css) root.children.unshift({ tag: 'style', attrs: {}, children: [css] });
}

// ── The page ──────────────────────────────────────────────────────────────────

const PAPERS: Record<string, [number, number]> = { A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4] };
/** Under the design's own footer, for the page number. */
const STRIP = 4;
const RESET = `*,::before,::after{box-sizing:border-box}body{margin:0;background:#fff;color:#000;line-height:1.5;font-family:Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}table{border-collapse:collapse}th{text-align:inherit;font-weight:inherit}p{margin:0 0 1rem}img{vertical-align:middle}
.os-root{position:relative;z-index:0}.os-sheet{width:100%;border-collapse:collapse}.os-sheet>tbody>tr>td,.os-sheet>tfoot>tr>td{padding:0 1pt;border:0;vertical-align:top}.x-notes div,.f-html,.x-pre{white-space:pre-line}`;

export type Printed = { html: string; paper: { width: number; height: number } };
/** A till's order number: boxed, or under the title in bold as on Odoo's receipt. The paper is 72 mm, what an 80 mm roll printer prints on. */
const ORDER_CSS = '.osr-order{text-align:center;font:bold 22px Tahoma,sans-serif;border:2px solid #000;margin:4px 0 6px;padding:4px}.osr-order:empty{display:none}.osr-pos21 .osr-order{border:0;font-size:13px;margin:0 0 6px;padding:0}';
/**
 * «أودو» as Odoo prints it: rows read left to right (the label at the left, the amount at the
 * right), amounts with the currency before them ("SR 253.00"), small print under a large name.
 */
const odooCss = (values: Record<string, unknown>) => {
  const symbol = String(values.currency_symbol ?? ''); const unit = (symbol === 'ر.س' ? 'SR' : symbol).replace(/["\\<>]/g, '');
  return `.osr-pos21{font-size:11px}.osr-pos21 .osr-name{font-size:16px}.osr-pos21 .osr-co{font-size:9.5px;line-height:1.45}.osr-pos21 .osr-title{font-size:13px}`
    + `.osr-pos21 .osr-row{direction:ltr}.osr-pos21 .osr-row>.osr-grow{direction:rtl;text-align:left!important}`
    + `.osr-pos21 .osr-info{direction:ltr;width:100%}.osr-pos21 .osr-info td{direction:rtl}.osr-pos21 .osr-info .osr-k{text-align:left}.osr-pos21 .osr-info .osr-v{text-align:right}.osr-pos21 .osr-info .osr-num{direction:ltr}`
    + (unit ? `.osr-pos21 .osr-amt::before,.osr-pos21 .osr-totals .osr-num::before,.osr-pos21 .osr-payments .osr-num::before{content:"${unit} "}` : '');
};
/** «أودو القياسي», drawn as Odoo draws its till receipt. */
const ODOO_STANDARD_CSS = '.odr{font-size:12px;color:#000}.odr .osr-num{direction:ltr;unicode-bidi:embed;white-space:nowrap}'
  + '.odr-head{text-align:center;font-size:10.5px;line-height:1.5}.odr-logo img{max-width:60%;max-height:80px}.odr-name{font-size:15px;font-weight:bold;margin:2px 0}'
  + '.odr .osr-order{border:0;padding:0;margin:4px 0 22px;font:normal 26px Tahoma,sans-serif}'
  + '.odr-title{text-align:center;font-size:15px;line-height:1.6;margin-bottom:8px}'
  + '.odr-sep{border-top:1px dashed #000;margin:8px 0}.odr-sep.odr-short{margin:8px 15%}'
  + '.odr-row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:1px 0}.odr-label{min-width:0}'
  + '.odr-line{margin:4px 0 6px}.odr-item{font-weight:bold}.odr-sub{font-size:11px;margin-top:1px}.odr-qty{border:1px solid #000;padding:0 3px;font-weight:bold}'
  + '.odr-strong .odr-label{font-weight:bold}.odr-total{font-size:15px;margin-top:2px}.odr-gap{margin-top:12px}'
  + '.odr-qr{text-align:center;margin:12px 0 4px}.odr-qr img{width:30mm;height:30mm;image-rendering:pixelated}.odr-customer{text-align:left}.odr-served{margin-top:2px}.odr-footer{text-align:center;white-space:pre-line;margin-top:8px}'
  + '.odr-foot{text-align:center;font-size:10px;margin-top:14px;line-height:1.5}';
/** One document, ready for a browser to print. Fonts are addresses until withFonts() puts them in. */
export function printPage(code: string, values: Record<string, unknown>, options: PrintOptions, extra: Extra & { title: string }): Printed {
  const one = designOf(code); if (!one) throw new Error('النموذج غير موجود في المكتبة');
  const escape = (value: string) => write([value]);
  const page = (css: string, body: string, width: number, height: number) => {
    const faces = Object.entries(FILES).filter(([family]) => css.includes(family) || body.includes(family)).map(([family, file]) => `@font-face{font-family:'${family}';src:url('/print-library/fonts/${file}.ttf') format('truetype')}`).join('');
    return { html: `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escape(extra.title)}</title><style>${faces}${css}</style></head><body>${body}</body></html>`, paper: { width, height } };
  };
  if (one.category === 'pos' && options.receiptPricesWithTax && Array.isArray(values.lines)) values = { ...values, lines: (values.lines as Array<{ type: string; values: Record<string, unknown> }>).map((line) => (line.type === 'product' && line.values.unit_price_tax ? { ...line, values: { ...line.values, unit_price: line.values.unit_price_tax } } : line)) };
  if (one.category === 'pos') return page(`${RESET}@page{size:72mm ${110 + (Array.isArray(values.lines) ? values.lines.length : 0) * 11 + (values.company_logo ? 25 : 0) + (values.qr ? 35 : 0)}mm;margin:3mm 1mm}.osr{width:70mm;margin:0 auto}@media screen{body{padding:3mm 1mm;width:72mm;margin:0 auto}}${LIBRARY.receiptCss}${ORDER_CSS}${one.code === 'pos21' ? odooCss(values) : ''}${one.code === 'pos22' ? ODOO_STANDARD_CSS : ''}`, write([receipt(LIBRARY.receipts[one.code], one.code, values as any)]), 80, 200);
  const confirmation = one.category === 'confirmation';
  const drawn = render(LIBRARY.templates, one.body, { d: values, ...(confirmation ? { data: values.data, l: values.l } : {}) });
  const root: Html = { tag: 'div', attrs: { class: `os-styled os-root${confirmation ? ' osbc' : ''}` }, children: confirmation ? [...render(LIBRARY.templates, 'confirmation_css', {}), ...drawn] : drawn };
  customize(root, options, one, extra);
  // The page number is printed by the browser, in the margin; the design's own words for it go.
  for (const node of elements(root)) if (node.children.some((c) => typeof c !== 'string' && has(c, 'topage'))) node.children = [];
  const feet = root.children.filter((c): c is Html => typeof c !== 'string' && has(c, 'footer')); root.children = root.children.filter((c) => !feet.includes(c as Html));
  const styles = write([...elements(root), ...feet.flatMap(elements)].filter((node) => node.tag === 'style')).replace(/<\/?style[^>]*>/g, '\n');
  let [width, height] = PAPERS[one.paper.size] ?? PAPERS.A4; if (one.paper.landscape) [width, height] = [height, width];
  const [top, right, bottom, left] = (['top', 'right', 'bottom', 'left'] as const).map((side, i) => Math.max(0, one.paper.margins[i] + options.margins[side]));
  const strip = Math.min(STRIP, bottom); const foot = feet.length ? bottom - strip : 0;
  const css = `${RESET}@page{size:${width}mm ${height}mm;margin:${top}mm ${right}mm ${feet.length ? strip : bottom}mm ${left}mm;@bottom-left{content:"صفحة " counter(page) " من " counter(pages);font:6.5pt 'OS1588 Arabic R',Tahoma,sans-serif;color:#444;direction:rtl}}
.os-foot{position:fixed;bottom:0;left:0;right:0;padding:0 1pt}@media screen{body{width:${width}mm;min-height:${height}mm;margin:0 auto;padding:${top}mm ${right}mm ${strip}mm ${left}mm;display:flex;flex-direction:column}.os-foot{position:static;margin-top:auto}.os-space{display:none}}`;
  return page(css + styles, `<table class="os-sheet"><tbody><tr><td>${write([root])}</td></tr></tbody>${foot ? `<tfoot class="os-space"><tr><td><div style="height:${foot}mm"></div></td></tr></tfoot>` : ''}</table>${feet.length ? `<div class="os-foot os-styled">${write(feet)}</div>` : ''}`, width, height);
}

const fontFolder = (() => { for (let at = path.dirname(fileURLToPath(import.meta.url)); ; at = path.dirname(at)) { for (const kind of ['dist', 'public']) { const folder = path.join(at, 'client-app', kind, 'print-library', 'fonts'); if (fs.existsSync(folder)) return folder; } if (at === path.dirname(at)) return ''; } })();
/** The fonts inside the page, for where their address is not reached. */
export const withFonts = (html: string) => html.replace(/\/print-library\/fonts\/([\w-]+\.ttf)/g, (all, name) => { const file = path.join(fontFolder, name); return fontFolder && fs.existsSync(file) ? `data:font/ttf;base64,${fs.readFileSync(file).toString('base64')}` : all; });
