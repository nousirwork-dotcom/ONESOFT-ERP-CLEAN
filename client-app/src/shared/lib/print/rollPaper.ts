/**
 * Receipt paper is a roll: a page as long as what is on it. A receipt's page says its
 * length in advance (`@page{size:80mm 150mm}`), a guess that a logo, a QR code or long
 * item names outgrow, and the rest then comes out on a second piece of paper. Here the
 * page is drawn at its width, measured, and its length set to what it really takes.
 */

const MM = 96 / 25.4;
/** Wider than this is a sheet, not a roll. */
const ROLL_WIDTH = 120;
/** Room for the printer's own rounding, so the last line never spills over. */
const SLACK = 3;

type Roll = { width: number; margins: [number, number, number, number] };

/** The roll a page is printed on, from its `@page` rule; null for a sheet of paper. */
export function rollOf(html: string): Roll | null {
  const rule = /@page\s*\{([^}]*)\}/i.exec(html)?.[1]; if (!rule) return null;
  const size = /size\s*:\s*([^;]+)/i.exec(rule)?.[1] ?? "";
  const width = Number(/^\s*([\d.]+)mm/i.exec(size)?.[1]);
  if (!(width > 0 && width <= ROLL_WIDTH)) return null;
  const sides = (/margin\s*:\s*([^;]+)/i.exec(rule)?.[1] ?? "0").trim().split(/\s+/).map(v => Number(/^([\d.]+)mm$/i.exec(v)?.[1] ?? 0));
  const [top, right = top, bottom = top, left = right] = sides;
  return { width, margins: [top, right, bottom, left] };
}

/** How long the page is once drawn, in mm, with its margins. */
function measure(html: string, roll: Roll): Promise<number> {
  const [top, right, bottom, left] = roll.margins;
  return new Promise(done => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    // As wide as what the printer prints on: the page less its margins. One pixel high, or the frame's own height is measured.
    frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${roll.width - left - right}mm;height:1px;border:0`;
    let finished = false;
    const finish = (height: number) => { if (finished) return; finished = true; frame.remove(); done(height); };
    frame.onload = () => {
      const win = frame.contentWindow!; const doc = win.document;
      // The page's own on-screen frame (padding, a fixed width) is not printed.
      const style = doc.createElement("style");
      style.textContent = "html,body{margin:0!important;padding:0!important;width:auto!important;min-height:0!important;height:auto!important}";
      doc.head?.appendChild(style);
      // Its fonts and its pictures first: a QR code or a logo not yet drawn has no height.
      const pictures = Promise.all([...doc.images].map(img => (img.complete ? undefined : img.decode().catch(() => undefined))));
      const ready = Promise.race([Promise.all([doc.fonts.ready, pictures]), new Promise(wait => setTimeout(wait, 5000))]);
      void ready.then(() => new Promise(wait => setTimeout(wait, 50))).then(() => {
        const content = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0) / MM;
        finish(Math.ceil(content + top + bottom + SLACK));
      });
    };
    setTimeout(() => finish(0), 10000);
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

/** The page with its length set to what it takes; a sheet of paper, or one that could not be measured, as it was. */
export async function fitRollPaper(html: string): Promise<string> {
  const roll = rollOf(html); if (!roll) return html;
  const length = await measure(html, roll).catch(() => 0); if (!length) return html;
  // A later @page rule wins: the page's own stays as it was, its margins too.
  const rule = `<style>@page{size:${roll.width}mm ${length}mm}</style>`;
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${rule}</head>`) : `${rule}${html}`;
}
