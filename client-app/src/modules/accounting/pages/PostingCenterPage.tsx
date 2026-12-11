import { useState } from "react";
import PostingRunTab from "./PostingRunTab";
import PostingUnpostTab from "./PostingUnpostTab";
import PostingRulesTab from "./PostingRulesTab";
import PostingAccountsTab from "./PostingAccountsTab";
import PostingLogTab from "./PostingLogTab";

/**
 * Posting center: the posting engine's screen (server: services/postingPipeline.ts).
 *   run   — post the documents of a period and follow the results
 *   unpost — unpost back to a document
 *   rules — how each document type posts, book exceptions, closed period
 *   accounts — the accounts each book posts to
 *   log   — every post / unpost attempt
 */
type Tab = "run" | "unpost" | "rules" | "accounts" | "log";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "run", label: "الترحيل" },
  { id: "unpost", label: "إلغاء الترحيل" },
  { id: "rules", label: "القواعد" },
  { id: "accounts", label: "الحسابات" },
  { id: "log", label: "السجل" },
];

export default function PostingCenterPage({ initialTab = "run" }: { initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  return (
    <div className="p-3" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif", fontSize: 12, direction: "rtl" }}>
      <div role="tablist" className="flex items-center gap-1 mb-3 border-b" style={{ borderColor: "var(--tone-CFC8BA)" }}>
        <h2 className="text-[15px] font-bold text-slate-800 ml-4">مركز ترحيل المستندات</h2>
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className="px-4 py-1.5 font-semibold rounded-t"
            style={tab === t.id ? { background: "#406B93", color: "#fff" } : { color: "#475569" }}>
            {t.label}
          </button>
        ))}
      </div>
      {/* These stay mounted, so looking at the log does not lose a run. */}
      <div style={{ display: tab === "run" ? undefined : "none" }}><PostingRunTab /></div>
      <div style={{ display: tab === "unpost" ? undefined : "none" }}><PostingUnpostTab /></div>
      {tab === "rules" && <PostingRulesTab />}
      {tab === "accounts" && <PostingAccountsTab />}
      {tab === "log" && <PostingLogTab />}
    </div>
  );
}

export function PostingRulesPage() {
  return <PostingCenterPage initialTab="rules" />;
}
