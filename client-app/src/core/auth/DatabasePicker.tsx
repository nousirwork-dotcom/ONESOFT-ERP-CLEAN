import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

type Listed = { key: string; label: string; ready: boolean; reason?: string };

/** The databases this device shows at sign-in (one per business, like Aswaq's list) and the one chosen. */
export function useDatabases() {
  const [list, setList] = useState<Listed[]>([]);
  const [chosen, setChosen] = useState("");
  useEffect(() => {
    let live = true;
    fetch("/api/public/databases", { credentials: "include" })
      .then((r) => r.json())
      .then((data: { databases: Listed[]; chosen: string }) => { if (live) { setList(data.databases ?? []); setChosen(data.chosen ?? ""); } })
      .catch(() => { /* one database, or the server is starting: nothing to choose */ });
    return () => { live = false; };
  }, []);
  return { list, chosen, current: list.find((d) => d.key === chosen), several: list.length > 1 };
}

/**
 * Right-click on what it wraps (the organisation card) lists the databases; choosing one reloads the sign-in screen
 * so its name, colours and users are the chosen database's. With one database it is only its contents.
 */
export function DatabaseMenuArea({ children }: { children: (db: ReturnType<typeof useDatabases>) => ReactNode }) {
  const db = useDatabases();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => { if (!menu.current?.contains(e.target as Node)) setAt(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setAt(null); };
    document.addEventListener("mousedown", close, true);
    document.addEventListener("keydown", key);
    menu.current?.querySelector<HTMLButtonElement>("button[aria-checked='true'], button")?.focus();
    return () => { document.removeEventListener("mousedown", close, true); document.removeEventListener("keydown", key); };
  }, [at]);

  const choose = async (key: string) => {
    if (key === db.chosen) { setAt(null); return; }
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/public/database", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || "تعذر اختيار قاعدة البيانات");
      window.location.reload();
    } catch (e) { setError((e as Error).message); setBusy(false); setAt(null); }
  };

  const open = (e: ReactMouseEvent) => {
    if (!db.several) return;
    e.preventDefault();
    setAt({ x: Math.min(e.clientX, window.innerWidth - 230), y: Math.min(e.clientY, window.innerHeight - 40 - db.list.length * 34) });
  };
  // Shift+F10 / the menu key opens it from the keyboard, under the card.
  const openByKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!db.several || !((e.shiftKey && e.key === "F10") || e.key === "ContextMenu")) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    setAt({ x: box.left + 12, y: box.top + 40 });
  };

  return (
    <>
      <div onContextMenu={open} onKeyDown={openByKey} tabIndex={db.several ? 0 : undefined}
        aria-haspopup={db.several ? "menu" : undefined}
        title={db.several ? "انقر بزر الفأرة الأيمن لاختيار قاعدة بيانات أخرى" : undefined}>
        {children(db)}
      </div>
      {error && <div role="alert" style={{ marginTop: -8, marginBottom: 8, fontSize: 12, color: "var(--destructive)", textAlign: "center" }}>{error}</div>}
      {at && createPortal(
        <div ref={menu} role="menu" aria-label="قواعد البيانات" dir="rtl"
          style={{ position: "fixed", left: at.x, top: at.y, zIndex: 1000, minWidth: 220, background: "var(--card, #fff)", border: "1px solid var(--border)", borderRadius: 8, boxShadow: "0 8px 24px rgba(0,0,0,.15)", padding: 4 }}>
          {db.list.map((d) => (
            <button key={d.key} type="button" role="menuitemradio" aria-checked={d.key === db.chosen} disabled={busy}
              onClick={() => void choose(d.key)}
              style={{ display: "flex", width: "100%", alignItems: "center", gap: 8, padding: "7px 10px", border: 0, borderRadius: 6, background: d.key === db.chosen ? "rgba(var(--brand-primary-rgb)/0.10)" : "transparent", color: "var(--foreground)", fontFamily: "inherit", fontSize: 13, fontWeight: d.key === db.chosen ? 700 : 500, cursor: busy ? "wait" : "pointer", textAlign: "right" }}
              onMouseEnter={(e) => { if (d.key !== db.chosen) e.currentTarget.style.background = "rgba(var(--brand-primary-rgb)/0.06)"; }}
              onMouseLeave={(e) => { if (d.key !== db.chosen) e.currentTarget.style.background = "transparent"; }}>
              <span style={{ width: 14, textAlign: "center" }}>{d.key === db.chosen ? "✓" : ""}</span>
              <span style={{ flex: 1 }}>{d.label}</span>
              {!d.ready && <span style={{ fontSize: 11, color: "var(--destructive)" }}>غير جاهزة</span>}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
