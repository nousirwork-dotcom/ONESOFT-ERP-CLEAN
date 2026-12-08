import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { trpc } from "@/shared/lib/trpc";
import { Box, FIELD } from "./parts";

/** Another employee signs in at this till. The open order stays on the device and waits for them. */
export function SwitchCashier({ sessionId, onClose }: { sessionId: number; onClose: () => void }) {
  const { data: users } = trpc.users.listBasic.useQuery(); const { data: company } = trpc.orgs.currentOrg.useQuery(); const { data: me } = trpc.auth.me.useQuery();
  const [username, setUsername] = useState(""); const [password, setPassword] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const enter = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setError("");
    try {
      const answer = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ username, password, orgCode: company?.code || undefined }) }); const result = await answer.json();
      if (!answer.ok) { setError(result.error || "تعذر تسجيل الدخول"); setPassword(""); setBusy(false); return; }
      // Only this screen goes on: the others were opened by someone else.
      sessionStorage.setItem(`onesoft_pos_lock_${sessionId}`, "open"); sessionStorage.setItem("onesoft_session_tabs", JSON.stringify([{ id: "pos", path: "/pos", label: "نقطة البيع" }])); location.reload();
    } catch { setError("تعذر الاتصال بالخادم"); setBusy(false); }
  };
  return <Box title="تبديل الكاشير" onClose={onClose}><form className="space-y-4" onSubmit={enter}>
    <label className="block space-y-1 text-sm"><span>الموظف</span><select required autoFocus className={FIELD} value={username} onChange={e => setUsername(e.target.value)}><option value="">اختر الموظف</option>{users?.filter(u => u.id !== me?.id).map(u => <option key={u.id} value={u.username}>{u.name || u.username}</option>)}</select></label>
    <label className="block space-y-1 text-sm"><span>كلمة المرور</span><Input required type="password" autoComplete="off" maxLength={200} className="h-12 text-lg" value={password} onChange={e => setPassword(e.target.value)} /></label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}<p className="text-xs text-muted-foreground">يبقى الطلب الحالي كما هو، وتُغلق الشاشات الأخرى المفتوحة في البرنامج.</p>
    <Button type="submit" disabled={!username || !password || busy}>{busy ? "جاري الدخول..." : "دخول"}</Button></form></Box>;
}

/** The last minute before a session closes by itself, with the way to put it off. */
export function ClosingSoon({ sessionId }: { sessionId: number }) {
  const utils = trpc.useUtils(); const { data, dataUpdatedAt } = trpc.pos.closing.useQuery({ sessionId }, { staleTime: 0, refetchInterval: 20_000, refetchIntervalInBackground: true, retry: false }); const [now, setNow] = useState(() => Date.now());
  const put = trpc.pos.postpone.useMutation({ onSuccess: async (_, { minutes }) => { await utils.pos.closing.invalidate(); toast.success(minutes ? "تم تأجيل إغلاق الكاشير" : "أُلغي الإغلاق التلقائي لهذا اليوم"); }, onError: e => toast.error(e.message) });
  const left = data ? Math.max(0, Math.round((dataUpdatedAt + data.seconds * 1000 - now) / 1000)) : null; const soon = left !== null && left <= 90;
  useEffect(() => { if (!soon && left === null) return; const timer = setInterval(() => setNow(Date.now()), 1_000); return () => clearInterval(timer); }, [soon, left === null]);
  // It closed: the till says so by itself.
  useEffect(() => { if (left !== 0) return; const timer = setInterval(() => { void utils.pos.till.invalidate(); void utils.pos.closing.invalidate(); }, 5_000); return () => clearInterval(timer); }, [left === 0]);
  if (left === null || left > 60) return null;
  return <div role="alertdialog" aria-modal="true" aria-label="الإغلاق التلقائي للكاشير" dir="rtl" className="fixed inset-x-0 bottom-0 top-[var(--titlebar-h)] z-[9500] flex items-center justify-center bg-black/50 p-4"><div className="w-full max-w-lg space-y-5 rounded-2xl bg-card p-6 text-center shadow-2xl">
    <h2 className="text-lg font-semibold">{left ? "يُغلق الكاشير تلقائيًا بعد" : "جاري إغلاق الكاشير..."}</h2>{left > 0 && <p className="text-6xl font-bold text-primary" dir="ltr">{left}</p>}<p className="text-sm text-muted-foreground">لإكمال الطلب الحالي أجّل الإغلاق.</p>
    <div className="grid grid-cols-3 gap-2"><Button type="button" autoFocus disabled={put.isPending} onClick={() => put.mutate({ sessionId, minutes: 60 })}>تأجيل ساعة</Button><Button type="button" variant="outline" disabled={put.isPending} onClick={() => put.mutate({ sessionId, minutes: 120 })}>تأجيل ساعتين</Button><Button type="button" variant="outline" disabled={put.isPending} onClick={() => put.mutate({ sessionId, minutes: null })}>إلغاء اليوم</Button></div></div></div>;
}
