import { useEffect, useRef, useState } from "react";
import { ShoppingBasket } from "lucide-react";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { isPicture } from "@/shared/lib/signatures";
import { trpc } from "@/shared/lib/trpc";

const key = (sessionId: number) => `onesoft_pos_lock_${sessionId}`;
/** The till left for the board: it starts locked or not as its settings say. */
export const forgetLock = (sessionId: number) => sessionStorage.removeItem(key(sessionId));

/** Locks after the computer slept, or after minutes without a touch. `busy` holds it until a sale is saved. A reload stays locked. */
export function useLock(sessionId: number, settings: { welcome?: boolean; lockSleep?: boolean; lockAfter?: number }, busy: () => boolean) {
  const { welcome, lockSleep, lockAfter = 0 } = settings; const [locked, setLocked] = useState<boolean>(() => { const was = sessionStorage.getItem(key(sessionId)); return was ? was === "locked" : !!welcome; });
  const set = (on: boolean) => { sessionStorage.setItem(key(sessionId), on ? "locked" : "open"); setLocked(on); }; const held = useRef(busy); held.current = busy;
  useEffect(() => {
    if (locked) return; let touched = Date.now(); let beat = Date.now(); let due = false; const touch = () => { touched = Date.now(); }; const events = ["pointerdown", "pointermove", "keydown", "wheel"] as const; events.forEach(name => window.addEventListener(name, touch, { passive: true, capture: true }));
    // Time jumps when the computer sleeps. A hidden window's timer may be a minute late by itself.
    const check = () => { const now = Date.now(); if (lockSleep && now - beat > 90_000) due = true; if (lockAfter && now - touched > lockAfter * 60_000) due = true; beat = now; if (due && !held.current()) set(true); }; const timer = setInterval(check, 5_000); document.addEventListener("visibilitychange", check);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", check); events.forEach(name => window.removeEventListener(name, touch, { capture: true })); };
  }, [locked, lockSleep, lockAfter]);
  return { locked, lock: () => { if (!busy()) set(true); }, unlock: () => set(false) };
}

/** The till's closed face: the logo, the time, and the way in. */
export function PosLock({ name, password, onUnlock, onBack, onSwitch }: { name: string; password: boolean; onUnlock: () => void; onBack: () => void; /** Absent when the register does not allow it. */ onSwitch?: () => void }) {
  const { data: images } = trpc.appSettings.get.useQuery({ key: "logo_stamp_settings" }); const { data: company } = trpc.orgs.currentOrg.useQuery(); const logo = isPicture(images?.companyLogo) ? images.companyLogo : null; const [now, setNow] = useState(() => new Date()); useEffect(() => { const timer = setInterval(() => setNow(new Date()), 1_000); return () => clearInterval(timer); }, []);
  const [asking, setAsking] = useState<"in" | "back" | null>(null); const [typed, setTyped] = useState(""); const then = (to: "in" | "back") => (to === "in" ? onUnlock() : onBack()); const check = trpc.pos.unlock.useMutation({ onSuccess: () => { if (asking) then(asking); }, onError: () => setTyped("") }); const press = (to: "in" | "back") => { if (password) { check.reset(); setAsking(to); } else then(to); };
  return <div dir="rtl" className="absolute inset-0 flex flex-col overflow-hidden" style={{ background: "linear-gradient(135deg,#dfe7f1 0 30%,#e9eef5 30% 62%,var(--tone-F3F1EC) 62%)" }}>
    <header className="flex items-center justify-between gap-4 p-6"><div className="flex items-center gap-4 text-slate-700"><time className="text-3xl" dateTime={now.toISOString()}>{now.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time><span className="text-sm leading-6">{now.toLocaleDateString("ar-EG", { weekday: "long" })}<br />{now.toLocaleDateString("ar-EG", { day: "numeric", month: "long", year: "numeric" })}</span></div>{logo ? <img src={logo} alt={String(company?.name ?? "شعار الشركة")} className="max-h-20 max-w-56 object-contain" /> : <b className="text-2xl text-slate-700">{String(company?.name ?? "")}</b>}</header>
    <main className="flex flex-1 flex-col items-center justify-center gap-4"><p className="text-lg font-semibold text-slate-700">{name}</p>
      {asking ? <form className="w-80 space-y-3 rounded-2xl bg-white p-6 shadow-lg" onSubmit={e => { e.preventDefault(); if (typed && !check.isPending) check.mutate({ password: typed }); }}><label className="block space-y-2 text-sm"><span>كلمة المرور</span><Input autoFocus type="password" autoComplete="current-password" maxLength={200} className="h-12 text-lg" value={typed} onChange={e => setTyped(e.target.value)} /></label>{check.error && <p role="alert" className="text-sm text-destructive">{check.error.message}</p>}<div className="flex gap-2"><Button type="submit" className="flex-1" disabled={!typed || check.isPending}>إلغاء القفل</Button><Button type="button" variant="outline" onClick={() => { setAsking(null); setTyped(""); }}>رجوع</Button></div></form>
        : <button type="button" autoFocus className="flex h-44 w-52 flex-col items-center justify-center gap-4 rounded-2xl bg-white text-slate-700 shadow-lg transition hover:shadow-xl focus-visible:ring-4 focus-visible:ring-ring" onClick={() => press("in")}><ShoppingBasket className="h-14 w-14" /><span className="text-base font-semibold">إلغاء قفل الكاشير</span></button>}</main>
    <footer className="flex justify-center gap-3 p-8">{onSwitch && <Button type="button" variant="outline" onClick={onSwitch}>تبديل الكاشير</Button>}<Button type="button" className="!bg-slate-800 !text-white" onClick={() => press("back")}>الواجهة الخلفية</Button></footer></div>;
}
