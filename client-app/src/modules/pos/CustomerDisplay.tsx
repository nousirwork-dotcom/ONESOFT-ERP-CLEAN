import { useEffect, useRef, useState } from "react";
import { money } from "./parts";

/** What the customer sees on the second screen. The till sends it; this window asks the server for nothing but pictures. */
export type DisplayState = { company: string; logo: string | null; text: string; lines: Array<{ name: string; quantity: number; total: number; image: string | null }>; total: number; discount: number; /** After a payment, until the next product. */ paid: { total: number; change: number } | null };
const CHANNEL = "onesoft_customer_display";
const EMPTY: DisplayState = { company: "", logo: null, text: "", lines: [], total: 0, discount: 0, paid: null };
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
let last: DisplayState | null = null;
// A display that opens later asks for what there is now.
channel?.addEventListener("message", e => { if (e.data === "ask" && last) channel.postMessage(last); });
export const showCustomer = (state: DisplayState) => { last = state; channel?.postMessage(state); };
/** The till closed: the display goes back to its greeting. */
export const clearCustomer = () => { if (last) showCustomer({ ...last, lines: [], total: 0, discount: 0, paid: null }); };

const desk = (window as any).erpAPI as { openDisplay?: () => Promise<{ second: boolean }>; closeDisplay?: () => Promise<void> } | undefined;
/** On the second screen in the desktop program; a window of its own in a browser. Answers false when the browser refused it. */
export async function openCustomerDisplay(): Promise<"second" | "window" | false> {
  if (desk?.openDisplay) return (await desk.openDisplay()).second ? "second" : "window";
  return window.open("/customer-display", "onesoft_customer_display", "popup,width=900,height=600") ? "window" : false;
}
export const closeCustomerDisplay = () => { void desk?.closeDisplay?.(); };

export default function CustomerDisplay() {
  const [state, setState] = useState(EMPTY); const end = useRef<HTMLLIElement>(null);
  useEffect(() => { document.title = "شاشة العميل"; if (!channel) return; const hear = (e: MessageEvent) => { if (e.data && typeof e.data === "object") setState(e.data as DisplayState); }; channel.addEventListener("message", hear); channel.postMessage("ask"); return () => channel.removeEventListener("message", hear); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [state.lines]);
  const { lines, paid } = state;
  return (
    <div dir="rtl" className="fixed inset-0 flex flex-col text-slate-800" style={{ background: "linear-gradient(135deg,#dfe7f1 0 30%,#e9eef5 30% 62%,var(--tone-F3F1EC) 62%)" }}>
      <header className="flex items-center justify-between gap-6 px-10 py-6">{state.logo ? <img src={state.logo} alt={state.company} className="max-h-20 max-w-72 object-contain" /> : <b className="text-3xl">{state.company}</b>}{lines.length > 0 && <span className="text-xl text-slate-600">{state.text}</span>}</header>
      {paid && !lines.length ? <main className="flex flex-1 flex-col items-center justify-center gap-6 text-center"><p className="text-5xl font-bold">شكرًا لزيارتكم</p><p className="text-3xl">المدفوع <b>{money(paid.total)}</b></p>{paid.change > 0 && <p className="rounded-2xl bg-white px-10 py-5 text-4xl shadow-lg">الباقي <b>{money(paid.change)}</b></p>}</main>
        : !lines.length ? <main className="flex flex-1 items-center justify-center px-10 text-center text-5xl font-bold">{state.text || "أهلًا وسهلًا بكم"}</main>
        : <><main className="min-h-0 flex-1 px-10"><ul className="h-full overflow-auto rounded-2xl bg-white p-3 shadow-lg">{lines.map((l, i) => <li key={i} className="flex items-center gap-4 border-b px-3 py-3 text-2xl last:border-b-0">{l.image && <img src={l.image} alt="" className="h-14 w-14 object-contain" />}<span className="w-16 text-center font-semibold text-slate-500">{l.quantity}</span><span className="min-w-0 flex-1 truncate">{l.name}</span><b>{money(l.total)}</b></li>)}<li ref={end} /></ul></main>
          <footer className="flex items-end justify-between gap-6 px-10 py-6">{state.discount > 0 ? <p className="text-2xl text-emerald-800">الخصم {money(state.discount)}</p> : <span />}<p className="text-5xl font-bold">الإجمالي {money(state.total)}</p></footer></>}
    </div>);
}
