import { useEffect, useId, useState } from "react";

type Listed = { key: string; label: string; ready: boolean; reason?: string };

/**
 * The databases of this program — one per business, like Aswaq's list — to sign in to one of them.
 * Shown only when there is more than one. The choice is kept on this device; changing it reloads the sign-in screen
 * so its name, colours and users are the chosen database's.
 */
export function DatabasePicker() {
  const id = useId();
  const [list, setList] = useState<Listed[]>([]);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    fetch("/api/public/databases", { credentials: "include" })
      .then((r) => r.json())
      .then((data: { databases: Listed[]; chosen: string }) => { if (live) { setList(data.databases ?? []); setChosen(data.chosen ?? ""); } })
      .catch(() => { /* one database, or the server is starting: nothing to choose */ });
    return () => { live = false; };
  }, []);

  if (list.length < 2) return null;
  const current = list.find((d) => d.key === chosen);

  const choose = async (key: string) => {
    if (key === chosen) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/public/database", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || "تعذر اختيار قاعدة البيانات");
      window.location.reload();
    } catch (e) {
      setError((e as Error).message); setBusy(false);
    }
  };

  return (
    <div style={{ marginBottom: 14 }}>
      <label htmlFor={id} style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--muted-foreground)", marginBottom: 5 }}>قاعدة البيانات</label>
      <select
        id={id}
        value={chosen}
        disabled={busy}
        onChange={(e) => void choose(e.target.value)}
        style={{ width: "100%", height: 38, padding: "0 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--background)", color: "var(--foreground)", fontFamily: "inherit", fontSize: 14, fontWeight: 600, cursor: busy ? "wait" : "pointer" }}
      >
        {list.map((d) => <option key={d.key} value={d.key}>{d.label}{d.ready ? "" : " (غير جاهزة)"}</option>)}
      </select>
      {current && !current.ready && <div role="alert" style={{ marginTop: 6, fontSize: 12, color: "var(--destructive)" }}>{current.reason || "قاعدة البيانات غير جاهزة"}</div>}
      {error && <div role="alert" style={{ marginTop: 6, fontSize: 12, color: "var(--destructive)" }}>{error}</div>}
    </div>
  );
}
