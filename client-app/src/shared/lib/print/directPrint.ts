import { useEffect, useRef } from "react";
import { toast } from "sonner";
import type { trpc, RouterInputs, RouterOutputs } from "@/shared/lib/trpc";
import { PdfExporter } from "./PdfExporter";
import { fitRollPaper } from "./rollPaper";

/** Printing straight to the printer that the print center chose, without the print dialog. */

export type PrintKind = RouterInputs["printCenter"]["route"]["kind"];
export type PrintRoute = NonNullable<RouterOutputs["printCenter"]["route"]>;
export type Job = { html: string; kind: PrintKind; name: string; branchId?: number | null };

type Desktop = { printKey: () => string; printers: () => Promise<{ computer: string; printers: string[]; /** Windows' default printer; a desktop older than it says nothing. */ standard?: string }>; printHtml: (job: { html: string; printer: string; copies: number; name: string }) => Promise<{ error: string }> };
/** Printing by the desktop program. Absent in a browser, and in a desktop older than it. */
export const desktop: Desktop | null = (window as any).erpAPI?.printHtml ? (window as any).erpAPI : null;

const stored = (name: string) => { try { return localStorage.getItem(name) ?? ""; } catch { return ""; } };
const DEVICE = "onesoft_print_device";
const key = desktop?.printKey();
export const desktopKey = () => key;
/** Which computer this browser is on, as the user said in the print center. */
export const browserDevice = { get: () => Number(stored(DEVICE)) || undefined, set: (id: number | null) => { if (id) localStorage.setItem(DEVICE, String(id)); else localStorage.removeItem(DEVICE); } };
export const whereIAm = () => (desktop ? { key: desktopKey() } : { deviceId: browserDevice.get() });

const SCREEN = "onesoft_print_screen";
/** "Print to the screen", of this computer: the Windows print window opens each time. Off, paper goes straight to its printer. */
export const printScreen = { get: () => stored(SCREEN) === "1", set: (on: boolean) => { if (on) localStorage.setItem(SCREEN, "1"); else localStorage.removeItem(SCREEN); } };

type Client = ReturnType<typeof trpc.useUtils>["client"];
let client: Client | null = null;
export const connectPrinting = (value: Client) => { client = value; };

// crypto.randomUUID is only there on https and localhost; the program also opens by the server's address.
const newId = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; const hex = [...b].map(x => x.toString(16).padStart(2, "0")).join(""); return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"); };

/** The page prints elsewhere, where the program's own pictures cannot be reached. */
async function withPictures(html: string): Promise<string> {
  const own = [...new Set([...html.matchAll(/(?:src=["']|url\(["']?)((?:https?:\/\/[^/"')\s]+)?\/[^"')\s]+)/g)].map(m => m[1]))].filter(url => !url.includes("/print-library/fonts/") && new URL(url.replace(/&amp;/g, "&"), location.origin).origin === location.origin);
  for (const url of own) {
    const answer = await fetch(url.replace(/&amp;/g, "&")).catch(() => null); if (!answer?.ok) continue;
    const blob = await answer.blob(); if (!blob.type.startsWith("image/")) continue;
    const data = await new Promise<string>((done, failed) => { const reader = new FileReader(); reader.onload = () => done(String(reader.result)); reader.onerror = failed; reader.readAsDataURL(blob); });
    html = html.split(url).join(data);
  }
  return html;
}

export const printHere = async (job: { uuid: string; html: string; printer: string; copies: number; name: string }) => {
  const { error } = await desktop!.printHtml(job).catch((e: Error) => ({ error: e.message || "تعذرت الطباعة" }));
  await client!.printCenter.report.mutate({ key: desktopKey()!, uuid: job.uuid, error: error.slice(0, 500) }).catch(() => undefined);
  return error;
};

/** Sends to one printer and says how it went. */
export async function sendTo(printer: Pick<PrintRoute, "printerId" | "copies" | "online">, job: Pick<Job, "html" | "name">, { quiet = false } = {}): Promise<boolean> {
  try {
    const uuid = newId(); const html = await fitRollPaper(await withPictures(job.html));
    const sent = await client!.printCenter.submit.mutate({ uuid, printerId: printer.printerId, html, name: job.name, copies: printer.copies, key: desktopKey() });
    const error = sent.html ? await printHere({ uuid, html: sent.html, printer: sent.printer, copies: printer.copies, name: job.name }) : "";
    if (error) { toast.error(`تعذرت الطباعة على ${sent.printer}`, { description: error }); return false; }
    if (quiet) return true;
    if (sent.html || printer.online) toast.success(`تم الإرسال إلى الطابعة ${sent.printer}`);
    else toast.warning(`الجهاز المتصل بالطابعة ${sent.printer} غير متاح`, { description: "سيُطبع المستند عند اتصال الجهاز خلال 15 دقيقة، ثم يُلغى." });
    return true;
  } catch (e) { toast.error("تعذرت الطباعة", { description: (e as Error).message }); return false; }
}

/** To a printer named in the settings of a register. */
export async function sendToPrinterOf(printer: { onDevice: number; windowsName: string }, job: Pick<Job, "html" | "name">): Promise<boolean> {
  try { return await sendTo({ copies: 1, ...(await client!.printCenter.addPrinter.mutate({ deviceId: printer.onDevice, windowsName: printer.windowsName })) }, job); } catch (e) { toast.error(`تعذرت الطباعة على ${printer.windowsName}`, { description: (e as Error).message }); return false; }
}

const ROUTES = "onesoft_print_routes"; const routes = (): Record<string, { printer: string; copies: number } | null> => { try { return JSON.parse(stored(ROUTES)) ?? {}; } catch { return {}; } };
/** Where each kind went last, a few minutes back: a receipt goes there at once, without asking the server first. */
const recent = new Map<string, { route: PrintRoute | null; at: number }>();
const FRESH = 10 * 60_000;
/** Forget where things print, once a rule changed. */
export const forgetRoutes = () => recent.clear();
async function askRoute(job: Omit<Job, "html" | "name">, key: string): Promise<PrintRoute | null> {
  try {
    const route = await client!.printCenter.route.query({ kind: job.kind, branchId: job.branchId ?? null, ...whereIAm() });
    recent.set(key, { route, at: Date.now() });
    // Remembered for printing while the server does not answer.
    localStorage.setItem(ROUTES, JSON.stringify({ ...routes(), [key]: route && { printer: route.printer, copies: route.copies } })); return route;
  } catch { return null; }
}
export async function routeFor(job: Omit<Job, "html" | "name">): Promise<PrintRoute | null> {
  const key = `${job.kind}/${job.branchId ?? ""}`; const known = recent.get(key);
  // Known lately: used now, and asked again behind it for the next one.
  if (known && Date.now() - known.at < FRESH) { void askRoute(job, key); return known.route; }
  return askRoute(job, key);
}
/** Without the server: this computer's own printer, when that is where it goes. Answers whether it printed. */
export async function printWithoutServer(job: Job, printer?: string): Promise<boolean> {
  const route = printer ? { printer, copies: 1 } : routes()[`${job.kind}/${job.branchId ?? ""}`]; if (!desktop || !route) return false;
  const here = route.printer.startsWith("IP ") || (await desktop.printers()).printers.includes(route.printer); if (!here) return false;
  const { error } = await desktop.printHtml({ html: await fitRollPaper(await withPictures(job.html)), printer: route.printer, copies: route.copies, name: job.name }).catch((e: Error) => ({ error: e.message })); if (error) toast.error(`تعذرت الطباعة على ${route.printer}`, { description: error }); return !error;
}

/** A receipt printed while the server does not answer. Answers whether it printed. */
export async function printPaperHere(job: Job): Promise<boolean> {
  if (!desktop || printScreen.get()) return false;
  return printWithoutServer(job, routes()[`${job.kind}/${job.branchId ?? ""}`] ? undefined : (await desktop.printers()).standard);
}

/** Windows' printers on this computer, asked once in a while: Windows is slow to list them. */
let mine: { at: number; list: Awaited<ReturnType<Desktop["printers"]>> } | null = null;
const myPrinters = async () => { if (!desktop) return null; if (!mine || Date.now() - mine.at > FRESH) mine = { at: Date.now(), list: await desktop.printers() }; return mine.list; };
/** The print center's number for a printer of this computer, once found. */
const known = new Map<string, number>();
/**
 * A receipt to this computer's own printer at once, the print center told after: no question to the
 * server stands between the sale and the paper. Paper meant for another computer goes the usual way.
 */
export async function printReceiptNow(job: Job): Promise<boolean> {
  if (!desktop || printScreen.get()) return printOut(job);
  const route = await routeFor(job); if (route?.preview) return printOut(job);
  const list = await myPrinters().catch(() => null); const printer = route ? route.printer : list?.standard ?? "";
  if (!printer || !(printer.startsWith("IP ") || list?.printers.includes(printer))) return printOut(job);
  const uuid = newId(); const copies = route?.copies ?? 1;
  const html = job.html.startsWith("<!--onesoft:text") ? job.html : await fitRollPaper(await withPictures(job.html));
  const { error } = await desktop.printHtml({ html, printer, copies, name: job.name }).catch((e: Error) => ({ error: e.message || "تعذرت الطباعة" }));
  if (error) toast.error(`تعذرت الطباعة على ${printer}`, { description: error }); else toast.success(`تم الإرسال إلى الطابعة ${printer}`);
  void (async () => {
    try {
      let printerId = route?.printerId ?? known.get(printer);
      if (!printerId && list) { const { deviceId } = await client!.printCenter.hello.mutate({ key: desktopKey()!, name: list.computer, printers: list.printers }); printerId = (await client!.printCenter.addPrinter.mutate({ deviceId, windowsName: printer })).printerId; known.set(printer, printerId); }
      if (printerId) await client!.printCenter.submit.mutate({ uuid, printerId, html: job.html, name: job.name, copies, key: desktopKey(), done: { error: error.slice(0, 500) } });
    } catch { /* the paper is out; only its line in the print center is missing */ }
  })();
  return !error;
}

/** This computer's default printer, for paper that no rule sends anywhere. */
async function standardPrinter() {
  if (!desktop) return null;
  try { const { computer, printers, standard } = await desktop.printers(); if (!standard) return null; const { deviceId } = await client!.printCenter.hello.mutate({ key: desktopKey()!, name: computer, printers }); return { onDevice: deviceId, windowsName: standard }; } catch { return null; }
}

/** For a page the user has already seen, or has no preview: the chosen printer, then this computer's default one, or else the usual dialog. `shown: false` respects "preview first" and opens `dialog` then. Answers whether it went to a printer. */
export async function printOut(job: Job, { shown = true, dialog = () => { PdfExporter.print(job.html); } }: { shown?: boolean; dialog?: () => void } = {}): Promise<boolean> {
  if (printScreen.get()) { dialog(); return false; }
  const route = await routeFor(job);
  if (route && (shown || !route.preview)) return sendTo(route, job);
  const standard = shown && !route ? await standardPrinter() : null; if (standard) return sendToPrinterOf(standard, job);
  dialog(); return false;
}

/** For a print window: where "preview first" is off, its page goes to the printer once it is `ready`, and the window closes. */
export function usePrintStraight(job: Job, ready: boolean, onClose: () => void) {
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    // The page may still be drawn again with its last piece.
    const wait = setTimeout(() => { done.current = true; void printOut(job, { shown: false, dialog: () => undefined }).then(sent => { if (sent) onClose(); }); }, 400);
    return () => clearTimeout(wait);
  }, [ready, job.html]);
}
