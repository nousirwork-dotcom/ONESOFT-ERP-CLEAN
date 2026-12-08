/**
 * Draws the designs that scripts/build-print-library.mjs converted: a small QWeb
 * over a tree of HTML, with Python's rules for expressions (an empty list or text
 * is false, "and"/"or" answer one of their sides).
 */

export type Html = { tag: string; attrs: Record<string, string>; children: Array<Html | string> };
type Expr = [string, ...any[]];
type Node = string | { g: string; a?: Record<string, string>; c?: Node[]; d?: { if?: Expr; elif?: Expr; else?: 1; foreach?: Expr; as?: string; set?: string; value?: Expr; out?: Expr; call?: string | Array<string | Expr>; att?: Record<string, Expr>; attf?: Record<string, Array<string | Expr>> } };
export type Templates = Record<string, Node[]>;
type Scope = Record<string, unknown>;

/** Ready HTML among the values, such as a part set by a design. */
class Markup { constructor(readonly nodes: Array<Html | string>) {} }

export const truthy = (value: any): boolean => !(value === undefined || value === null || value === false || value === 0 || value === '' || (Array.isArray(value) && !value.length) || (Object.getPrototypeOf(value) === Object.prototype && !Object.keys(value).length));
const text = (value: any): string => (value === null || value === undefined || value === false ? '' : value === true ? 'True' : String(value));
const own = (object: any, key: any) => (object && Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined);
const strip = (value: string, set: string | undefined, sides: string) => {
  const is = (c: string) => (set === undefined ? /\s/.test(c) : set.includes(c)); let a = 0; let b = value.length;
  if (sides !== 'r') while (a < b && is(value[a])) a++;
  if (sides !== 'l') while (b > a && is(value[b - 1])) b--;
  return value.slice(a, b);
};

/** The methods the designs call; anything else is refused. */
function method(on: any, name: string, args: any[]): unknown {
  if (typeof on === 'string') switch (name) {
    case 'strip': return strip(on, args[0], 'b');
    case 'lstrip': return strip(on, args[0], 'l');
    case 'rstrip': return strip(on, args[0], 'r');
    case 'startswith': return on.startsWith(args[0]);
    case 'endswith': return on.endsWith(args[0]);
    case 'replace': return on.split(args[0]).join(args[1]);
    case 'split': return args.length ? on.split(args[0]) : on.split(/\s+/).filter(Boolean);
    case 'upper': return on.toUpperCase();
    case 'lower': return on.toLowerCase();
    case 'title': return on.toLowerCase().replace(/(^|[^a-z])([a-z])/g, (_all, before, letter) => before + letter.toUpperCase());
    case 'join': return args[0].map(text).join(on);
  }
  if (on && typeof on === 'object') switch (name) {
    case 'get': return own(on, args[0]) ?? args[1] ?? null;
    case 'items': return Object.entries(on);
    case 'keys': return Object.keys(on);
    case 'values': return Object.values(on);
  }
  if (on === null || on === undefined) return null;
  throw new Error(`The design calls .${name}()`);
}
const FUNCTIONS: Record<string, (...args: any[]) => unknown> = {
  len: (value) => (Array.isArray(value) || typeof value === 'string' ? value.length : Object.keys(value ?? {}).length), str: text, int: (value) => Math.trunc(Number(value) || 0), float: (value) => Number(value) || 0, round: (value, n = 0) => Number(Number(value).toFixed(n)),
  range: (a, b) => Array.from({ length: Math.max(0, b === undefined ? a : b - a) }, (_x, i) => (b === undefined ? i : a + i)), enumerate: (list, from = 0) => list.map((item: unknown, i: number) => [i + from, item]), zip: (a, b) => a.slice(0, b.length).map((item: unknown, i: number) => [item, b[i]]),
  max: (...list) => Math.max(...(Array.isArray(list[0]) ? list[0] : list)), min: (...list) => Math.min(...(Array.isArray(list[0]) ? list[0] : list)), sum: (list) => list.reduce((a: number, b: number) => a + b, 0), any: (list) => list.some(truthy), all: (list) => list.every(truthy),
  bool: truthy, list: (value) => [...value], image_data_uri: (value) => value,
};

function evaluate(e: Expr, scope: Scope): any {
  const of = (one: Expr) => evaluate(one, scope);
  switch (e[0]) {
    case 'v': return e[1];
    case 'n': return own(scope, e[1]) ?? null;
    case 'list': return e[1].map(of);
    case 'dict': return Object.fromEntries(e[1].map(([key, value]: [Expr, Expr]) => [text(of(key)), of(value)]));
    case 'if': return truthy(of(e[1])) ? of(e[2]) : of(e[3]);
    case 'or': { const left = of(e[1]); return truthy(left) ? left : of(e[2]); }
    case 'and': { const left = of(e[1]); return truthy(left) ? of(e[2]) : left; }
    case 'not': return !truthy(of(e[1]));
    case '==': return (of(e[1]) ?? null) === (of(e[2]) ?? null);
    case '!=': return (of(e[1]) ?? null) !== (of(e[2]) ?? null);
    case '<': return of(e[1]) < of(e[2]);
    case '>': return of(e[1]) > of(e[2]);
    case '<=': return of(e[1]) <= of(e[2]);
    case '>=': return of(e[1]) >= of(e[2]);
    case 'in': { const item = of(e[1]); const inside = of(e[2]); return typeof inside === 'string' ? inside.includes(text(item)) : Array.isArray(inside) ? inside.includes(item) : own(inside, item) !== undefined; }
    case '+': { const left = of(e[1]); const right = of(e[2]); return Array.isArray(left) ? [...left, ...right] : typeof left === 'string' || typeof right === 'string' ? text(left) + text(right) : left + right; }
    case '-': return of(e[1]) - of(e[2]);
    case '*': { const left = of(e[1]); const right = of(e[2]); return typeof left === 'string' ? left.repeat(Math.max(0, right)) : Array.isArray(left) ? Array.from({ length: Math.max(0, right) }, () => left).flat() : left * right; }
    case '/': return of(e[1]) / of(e[2]);
    case '//': return Math.floor(of(e[1]) / of(e[2]));
    case '%': { const left = of(e[1]); const right = of(e[2]); if (typeof left !== 'string') return left % right; const list = Array.isArray(right) ? [...right] : [right]; return left.replace(/%(?:(s|d|g)|\.(\d)f|%)/g, (all, plain, digits) => (all === '%%' ? '%' : plain ? text(list.shift()) : Number(list.shift()).toFixed(Number(digits)))); }
    case '.': return own(of(e[1]), e[2]) ?? null;
    case '[]': { const on = of(e[1]); const key = of(e[2]); return (Array.isArray(on) || typeof on === 'string' ? on[key < 0 ? on.length + key : key] : own(on, key)) ?? null; }
    case 'slice': return (of(e[1]) ?? '').slice(e[2] ? of(e[2]) : 0, e[3] ? of(e[3]) : undefined);
    case 'for': {
      const [, item, vars, from, test] = e;
      return (of(from) ?? []).flatMap((value: any) => { const inner: Scope = { ...scope, ...(vars.length > 1 ? Object.fromEntries(vars.map((name: string, i: number) => [name, value[i]])) : { [vars[0]]: value }) }; return !test || truthy(evaluate(test, inner)) ? [evaluate(item, inner)] : []; });
    }
    case 'call': {
      const args = e[2].map(of);
      if (e[1][0] === '.') return method(of(e[1][1]), e[1][2], args);
      const called = e[1][0] === 'n' ? own(scope, e[1][1]) ?? own(FUNCTIONS, e[1][1]) : of(e[1]);
      if (typeof called !== 'function') throw new Error(`The design calls ${JSON.stringify(e[1])}`);
      return called(...args);
    }
  }
  throw new Error(`Unknown expression ${e[0]}`);
}
const format = (parts: Array<string | Expr>, scope: Scope) => parts.map((part) => (typeof part === 'string' ? part : text(evaluate(part, scope)))).join('');

export function render(templates: Templates, name: string, values: Scope): Array<Html | string> {
  let depth = 0;
  const call = (template: string, scope: Scope): Array<Html | string> => {
    const nodes = own(templates, template) as Node[] | undefined;
    if (!nodes || ++depth > 30) throw new Error(`The design part ${template} is missing`);
    try { return draw(nodes, { ...scope }); } finally { depth--; }
  };
  const draw = (nodes: Node[], scope: Scope): Array<Html | string> => {
    const out: Array<Html | string> = []; let chosen = true;
    for (const node of nodes) {
      if (typeof node === 'string') { out.push(node); continue; }
      const d = node.d ?? {};
      if (d.if) chosen = truthy(evaluate(d.if, scope));
      else if (d.elif) { if (chosen) continue; chosen = truthy(evaluate(d.elif, scope)); } else if (d.else) { if (chosen) continue; chosen = true; }
      if ((d.if || d.elif) && !chosen) continue;
      const after: boolean = chosen;
      if (d.foreach) {
        const list = evaluate(d.foreach, scope) ?? []; const as = d.as!;
        (Array.isArray(list) ? list : Object.entries(list)).forEach((item, i, whole) => { Object.assign(scope, { [as]: item, [`${as}_value`]: item, [`${as}_index`]: i, [`${as}_first`]: i === 0, [`${as}_last`]: i === whole.length - 1, [`${as}_size`]: whole.length, [`${as}_odd`]: i % 2 === 1, [`${as}_even`]: i % 2 === 0 }); out.push(...one(node, scope)); });
      } else out.push(...one(node, scope));
      chosen = after;
    }
    return out;
  };
  const one = (node: Exclude<Node, string>, scope: Scope): Array<Html | string> => {
    const d = node.d ?? {};
    if (d.set) { scope[d.set] = d.value ? evaluate(d.value, scope) : new Markup(draw(node.c ?? [], scope)); return []; }
    let children: Array<Html | string>;
    if (d.call) {
      // What is set between the tags is for the called part only.
      const inner = { ...scope }; if (node.c) draw(node.c, inner);
      children = call(typeof d.call === 'string' ? d.call : format(d.call, scope).replace(/^onesoft_invoice_templates\./, ''), inner);
    } else if (d.out) {
      const value = evaluate(d.out, scope);
      children = value instanceof Markup ? value.nodes : value === null || value === false || value === undefined ? draw(node.c ?? [], scope) : [text(value)];
    } else children = draw(node.c ?? [], scope);
    if (node.g === 't') return children;
    const attrs: Record<string, string> = { ...node.a };
    for (const [name, parts] of Object.entries(d.attf ?? {})) attrs[name] = [attrs[name], format(parts, scope)].filter(Boolean).join(' ');
    for (const [name, value] of Object.entries(d.att ?? {})) { const got = evaluate(value, scope); if (got !== null && got !== false && got !== undefined) attrs[name] = name === 'class' || name === 'style' ? [attrs[name], text(got)].filter(Boolean).join(name === 'class' ? ' ' : ';') : text(got); }
    return [{ tag: node.g, attrs, children }];
  };
  return call(name, values);
}

const VOID = new Set(['br', 'img', 'col', 'hr', 'input', 'meta', 'link', 'wbr']);
const escape = (value: string) => value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const write = (nodes: Array<Html | string>): string => nodes.map((node) => {
  if (typeof node === 'string') return escape(node);
  const open = `<${node.tag}${Object.entries(node.attrs).map(([name, value]) => ` ${name}="${escape(value)}"`).join('')}>`;
  // A style's text is the design's own or checked numbers and colours.
  return VOID.has(node.tag) ? open : `${open}${node.tag === 'style' ? node.children.join('').replace(/<\//g, '') : write(node.children)}</${node.tag}>`;
}).join('');
