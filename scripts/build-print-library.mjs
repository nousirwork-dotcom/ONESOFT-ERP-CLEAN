/**
 * Turns the OneSoft Document Templates module (Odoo, QWeb + Python expressions)
 * into data the server draws by itself: server-app/src/print/library.generated.ts,
 * the fonts and the pictures.
 *
 *   node scripts/build-print-library.mjs <folder of onesoft_invoice_templates>
 *
 * Expressions are parsed here into small trees; nothing is ever evaluated as code.
 */
import fs from 'node:fs';
import path from 'node:path';

const src = process.argv[2];
if (!src || !fs.existsSync(path.join(src, '__manifest__.py'))) { console.error('Usage: node scripts/build-print-library.mjs <onesoft_invoice_templates>'); process.exit(1); }
// OneSoft 5's badge covers the end of "فاتورة ضريبية مبسطة" unless that title may wrap.
const read = (...parts) => fs.readFileSync(path.join(src, ...parts), 'utf8').replace(/\r\n/g, '\n').replace(/(.os5 .dark .t1 {[^}]*?) white-space: nowrap;/, '$1');
const root = path.resolve(import.meta.dirname, '..');

// ── XML ───────────────────────────────────────────────────────────────────────

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text) => text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, name) => (name[0] === '#' ? String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))) : ENTITIES[name] ?? all));
function parseXml(text) {
  const top = { tag: '', attrs: {}, children: [] }; const stack = [top];
  const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of text.matchAll(token)) {
    const at = stack[stack.length - 1];
    if (m[1] !== undefined) at.children.push(m[1]);
    else if (m[2]) { if (at.tag !== m[2]) throw new Error(`</${m[2]}> closes <${at.tag}>`); stack.pop(); }
    else if (m[3]) {
      const node = { tag: m[3], attrs: {}, children: [] };
      for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[a[1]] = decode(a[2] ?? a[3]);
      at.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6]) at.children.push(decode(m[6]));
  }
  if (stack.length !== 1) throw new Error(`<${stack.at(-1).tag}> is not closed`);
  return top;
}
const all = (node, tag) => node.children.flatMap((c) => (typeof c === 'string' ? [] : [...(c.tag === tag ? [c] : []), ...all(c, tag)]));

// ── Python expressions → trees ────────────────────────────────────────────────

function parsePython(source) {
  const tokens = []; const re = /\s*(?:(\d+\.\d+|\d+)|'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|([A-Za-z_]\w*)|(==|!=|<=|>=|\/\/|[-+*/%()[\]{},:.<>]))/gy;
  const text = source.trim(); re.lastIndex = 0;
  while (re.lastIndex < text.length) {
    const at = re.lastIndex; const m = re.exec(text);
    if (!m) throw new Error(`cannot read "${text.slice(at)}" in: ${source}`);
    const string = m[2] ?? m[3];
    tokens.push(m[1] ? { t: 'n', v: Number(m[1]) } : string !== undefined ? { t: 's', v: string.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1') } : m[4] ? { t: 'w', v: m[4] } : { t: 'o', v: m[5] });
  }
  let i = 0;
  const is = (v, t) => tokens[i] && tokens[i].v === v && (t ? tokens[i].t === t : tokens[i].t === 'o' || tokens[i].t === 'w');
  const take = (v) => { if (!is(v)) throw new Error(`expected ${v} at ${i} in: ${source}`); i++; };
  const maybe = (v) => (is(v) ? (i++, true) : false);
  const expr = () => { const value = or(); if (!maybe('if')) return value; const test = or(); take('else'); return ['if', test, value, expr()]; };
  const or = () => { let left = and(); while (maybe('or')) left = ['or', left, and()]; return left; };
  const and = () => { let left = not(); while (maybe('and')) left = ['and', left, not()]; return left; };
  const not = () => (maybe('not') ? ['not', not()] : compare());
  const compare = () => {
    const left = sum();
    for (const op of ['==', '!=', '<=', '>=', '<', '>', 'in', 'is']) if (is(op)) { i++; const no = op === 'is' && maybe('not'); const right = sum(); return no ? ['not', ['==', left, right]] : [op === 'is' ? '==' : op, left, right]; }
    if (is('not') && tokens[i + 1]?.v === 'in') { i += 2; return ['not', ['in', left, sum()]]; }
    return left;
  };
  const sum = () => { let left = product(); while (is('+') || is('-')) left = [tokens[i++].v, left, product()]; return left; };
  const product = () => { let left = unary(); while (is('*') || is('/') || is('//') || is('%')) left = [tokens[i++].v, left, unary()]; return left; };
  const unary = () => (maybe('-') ? ['-', ['v', 0], unary()] : postfix());
  const list = (end) => { const items = []; while (!is(end)) { items.push(expr()); if (!maybe(',')) break; } take(end); return items; };
  const names = () => { const open = maybe('('); const out = [tokens[i++].v]; while (maybe(',')) out.push(tokens[i++].v); if (open) take(')'); return out; };
  const comprehension = (item, end) => { const vars = names(); take('in'); const from = or(); const test = maybe('if') ? or() : null; take(end); return ['for', item, vars, from, test]; };
  const postfix = () => {
    let value = atom();
    for (;;) {
      if (maybe('.')) value = ['.', value, tokens[i++].v];
      else if (maybe('(')) {
        if (!is(')')) { const first = expr(); if (maybe('for')) { value = ['call', value, [comprehension(first, ')')]]; continue; } value = ['call', value, maybe(',') ? [first, ...list(')')] : (take(')'), [first])]; } else { i++; value = ['call', value, []]; }
      } else if (maybe('[')) {
        const from = is(':') ? null : expr();
        if (maybe(':')) { const to = is(']') ? null : expr(); take(']'); value = ['slice', value, from, to]; } else { take(']'); value = ['[]', value, from]; }
      } else return value;
    }
  };
  const atom = () => {
    const token = tokens[i++]; if (!token) throw new Error(`ends early: ${source}`);
    if (token.t === 'n' || token.t === 's') return ['v', token.v];
    if (token.t === 'w') return token.v === 'None' ? ['v', null] : token.v === 'True' ? ['v', true] : token.v === 'False' ? ['v', false] : ['n', token.v];
    if (token.v === '(') { if (maybe(')')) return ['list', []]; const first = expr(); if (maybe('for')) return comprehension(first, ')'); if (maybe(',')) return ['list', [first, ...list(')')]]; take(')'); return first; }
    if (token.v === '[') { if (maybe(']')) return ['list', []]; const first = expr(); if (maybe('for')) return comprehension(first, ']'); return ['list', maybe(',') ? [first, ...list(']')] : (take(']'), [first])]; }
    if (token.v === '{') { const items = []; while (!is('}')) { const key = expr(); take(':'); items.push([key, expr()]); if (!maybe(',')) break; } take('}'); return ['dict', items]; }
    throw new Error(`unexpected ${token.v} in: ${source}`);
  };
  const tree = expr();
  if (i !== tokens.length) throw new Error(`left over "${tokens[i].v}" in: ${source}`);
  return tree;
}
/** "a {{ x }} b" → a list of texts and expressions. */
const parseFormat = (text) => text.split(/(\{\{[\s\S]*?\}\}|#\{[\s\S]*?\})/).filter(Boolean).map((part) => (part.startsWith('{{') ? parsePython(part.slice(2, -2)) : part.startsWith('#{') ? parsePython(part.slice(2, -1)) : part));

// ── QWeb → nodes: text, or { g: tag, a: attributes, d: directives, c: children } ──

const short = (id) => id.replace(/^onesoft_invoice_templates\./, '');
function convert(node) {
  if (typeof node === 'string') return node;
  const out = { g: node.tag, a: {}, d: {}, c: [] };
  for (const [name, value] of Object.entries(node.attrs)) {
    if (!name.startsWith('t-')) { out.a[name] = value; continue; }
    const key = name.slice(2);
    if (['if', 'elif', 'foreach', 'value', 'out', 'esc'].includes(key)) out.d[key === 'esc' ? 'out' : key] = parsePython(value);
    else if (['as', 'set'].includes(key)) out.d[key] = value;
    else if (key === 'else') out.d.else = 1;
    else if (key === 'call') out.d.call = value.includes('{{') ? parseFormat(value) : short(value);
    else if (key.startsWith('att-data-oe') || key === 'lang') { /* Odoo's own editor */ }
    else if (key.startsWith('att-')) (out.d.att ??= {})[key.slice(4)] = parsePython(value);
    else if (key.startsWith('attf-')) (out.d.attf ??= {})[key.slice(5)] = parseFormat(value);
    else throw new Error(`t-${key} is not known`);
  }
  // Space between tags that breaks lines is not content, except inside a line of text.
  out.c = node.children.filter((c) => typeof c !== 'string' || c.trim() || !c.includes('\n')).map((c) => (typeof c === 'string' ? c.replace(/[ \t]*\n\s*/g, node.tag === 'style' ? '\n' : ' ') : convert(c)));
  if (!Object.keys(out.a).length) delete out.a;
  if (!Object.keys(out.d).length) delete out.d;
  if (!out.c.length) delete out.c;
  return out;
}

const templates = {}; const papers = {}; const skipped = [];
for (const file of fs.readdirSync(path.join(src, 'report')).filter((name) => name.endsWith('.xml')).sort()) {
  const xml = parseXml(read('report', file));
  for (const t of all(xml, 'template')) {
    if (t.attrs.inherit_id) continue;
    try { templates[t.attrs.id] = t.children.filter((c) => typeof c !== 'string' || c.trim()).map(convert); } catch (error) { skipped.push([t.attrs.id, error.message]); }
  }
  for (const r of all(xml, 'record').filter((one) => one.attrs.model === 'report.paperformat')) papers[r.attrs.id] = Object.fromEntries(all(r, 'field').map((f) => [f.attrs.name, f.children.join('') || f.attrs.eval]));
}

// ── Catalogue ─────────────────────────────────────────────────────────────────

const catalogue = [];
for (const file of ['document_templates.xml', 'stock_designs.xml', 'pos_receipts.xml']) for (const r of all(parseXml(read('data', file)), 'record')) {
  if (r.attrs.model !== 'onesoft.document.template') continue;
  const field = Object.fromEntries(all(r, 'field').map((f) => [f.attrs.name, f.children.join('') || f.attrs.ref || f.attrs.eval || '']));
  const paper = papers[short(field.paperformat_id ?? '')] ?? {};
  catalogue.push({
    code: field.code, number: Number(field.number) || 0, sequence: Number(field.sequence) || 0, category: field.category, body: short(field.body_template ?? ''), picture: path.basename((field.image_url ?? '').split('?')[0]),
    types: [...(field.document_type_ids ?? '').matchAll(/doc_type_(\w+)/g)].map((m) => m[1]),
    paper: { size: paper.format ?? 'A4', landscape: paper.orientation === 'Landscape', margins: ['top', 'right', 'bottom', 'left'].map((side) => Number(paper[`margin_${side}`] ?? 7)) },
  });
}
// Only what the catalogue draws.
const used = new Set(); const walk = (name) => {
  if (used.has(name) || !templates[name]) return; used.add(name);
  for (const m of JSON.stringify(templates[name]).matchAll(/"call":"([^"]+)"|onesoft_invoice_templates\.(\w+)/g)) walk(m[1] ?? m[2]);
};
for (const one of catalogue) walk(one.body); for (const name of Object.keys(templates)) if (/^confirmation_/.test(name)) walk(name);
for (const [name, why] of skipped) if (JSON.stringify(Object.values(templates)).includes(name) || catalogue.some((one) => one.body === name)) throw new Error(`${name}: ${why}`);
const missing = catalogue.filter((one) => one.category !== 'pos' && !templates[one.body]).map((one) => one.code);
if (missing.length) console.warn('no body for', missing.join(', '));

// The receipts are options of one layout, kept in Python as _D(name=value, ...).
const receipts = Object.fromEntries([...read('models', 'pos_receipt.py').matchAll(/'(pos\d+)': _D\(([^)]*)\)/g)].map((m) => [m[1], Object.fromEntries([...m[2].matchAll(/(\w+)=('([^']*)'|True|False)/g)].map((o) => [o[1], o[3] ?? (o[2] === 'True')]))]));

const receiptCss = read('static', 'src', 'pos', 'onesoft_pos_receipt.scss').split('\n').map((line) => line.replace(/\s*\/\/.*$/, '')).filter((line) => line.trim()).join('\n');
const data = { receiptCss, templates: Object.fromEntries([...used].sort().map((name) => [name, templates[name]])), catalogue, receipts };
const target = path.join(root, 'server-app', 'src', 'print'); fs.mkdirSync(target, { recursive: true });
const note = '// Made by scripts/build-print-library.mjs from the OneSoft Document Templates module. Do not edit.';
fs.writeFileSync(path.join(target, 'library.generated.ts'), `${note}\nexport const LIBRARY_JSON = ${JSON.stringify(JSON.stringify(data))};\n`);

const assets = path.join(root, 'client-app', 'public', 'print-library');
for (const folder of [assets, path.join(assets, 'fonts')]) if (!fs.existsSync(folder)) fs.mkdirSync(folder);
for (const name of fs.readdirSync(path.join(src, 'static', 'fonts'))) fs.copyFileSync(path.join(src, 'static', 'fonts', name), path.join(assets, 'fonts', name));
for (const one of catalogue) if (one.picture) fs.copyFileSync(path.join(src, 'static', 'description', 'templates', one.picture), path.join(assets, one.picture));
console.log(`${catalogue.length} designs, ${used.size} templates, ${Object.keys(receipts).length} receipts`);
