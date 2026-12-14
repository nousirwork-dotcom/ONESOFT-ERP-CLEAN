import { FormSection, FormTab, FormWindow, ListPicker, ListTable, type FormRecords } from "@/shared/components/FormWindow";
import VoucherSheet from "@/shared/components/VoucherSheet";
import { RelatedDocuments } from "@/shared/components/RelatedDocuments";
import { OwnershipBadge, useOwnershipOf } from "@/shared/components/OwnershipBar";
import OwnershipBar from "@/shared/components/OwnershipBar";
import { toArabicWords } from "@/shared/lib/buildInvoiceHtml";
import { printReport } from "@/modules/assets/pages/parts";
import { buildVoucherHtml, escapeHtml } from "@/modules/accounting/lib/voucherHtml";
import { menuSections } from "./AccountingMenu";
import { ColumnChooser, ColumnResizer, columnDrag, columnWidth, useColumnLayout, type ColumnDef } from "@/shared/components/ColumnChooser";
import { lineTax, splitGross } from "@/shared/lib/lineTax";
import { UnifiedBottomToolbar } from "@/components/unified-toolbar/UnifiedBottomToolbar";
import type { ToolbarActionMap } from "@/components/unified-toolbar/toolbar.types";
import { PeriodPresets } from "@/shared/components/PeriodPresets";
import { printOut, usePrintStraight } from "@/shared/lib/print/directPrint";
import ModuleShell from "@/shared/components/ModuleShell";
import { Fragment, useState, useMemo, useRef, useCallback, useEffect, useLayoutEffect, createContext, useContext } from "react";
import { createPortal } from "react-dom";
import { DateSegmentInput } from "@/shared/components/DateSegmentInput";
import { fmtDate } from "@/shared/utils/dateUtils";
import type { CSSProperties } from "react";
import { useTabManager } from "@/core/contexts/TabManagerContext";
import type { KeyboardEvent } from "react";
import { useAuth } from "@/core/hooks/useAuth";
import {
  buildTreeFlat, exportToExcel, exportToWord, openPrintPreview,
  exportTBToExcel, exportTBToWord, openTBPrintPreview,
  type AccountForExport, type TBExportRow, type TBExportTotals,
} from "@/shared/utils/chartOfAccountsExport";
import {
  ChevronDown, ChevronRight, BookOpen, FileText, 
  ClipboardList, Plus, Search, DollarSign, ArrowRight,
  TrendingUp, TrendingDown, Scale, Wallet, Building,
  Printer, Download, X, Check, RefreshCw, Edit2, Trash2, BookText, Tags, BarChart3, Factory,
  ArrowUpCircle, ArrowDownCircle, Upload, AlertCircle,
  Folder, FolderOpen, LayoutList, Network,
  FileDown, FileSpreadsheet, ChevronDown as ChevronDownIcon,
  Eye, Copy, PowerOff, PlusCircle, MoreVertical, AlertTriangle, Save,
  ExternalLink, Zap,  
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/core/ui/card";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import { Badge } from "@/core/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/core/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/core/ui/command";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { UnsavedChangesDialog } from "@/shared/components/UnsavedChangesDialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/core/ui/tabs";
import { Textarea } from "@/core/ui/textarea";
import { toast } from "sonner";
import { trpc } from "@/shared/lib/trpc";
import PostingCenterPage from "./PostingCenterPage";
import ApprovalsPage from "./ApprovalsPage";
import { PostedState } from "@/shared/components/ApprovalState";
import ClosingEntryPage from "./ClosingEntryPage";
import { fiscalYearOf, useFiscalYears, type FiscalYear } from "@/shared/hooks/useFiscalYear";
import FinancialStatementsPage, { type OpenAccount } from "./FinancialStatementsPage";
import { PrintEngine } from "@/shared/lib/print";
import DocumentPrintWindow, { PrintSaved } from "@/shared/components/DocumentPrintWindow";
import { usePrintStamp } from "@/shared/components/usePrintStamp";
import { footHtml, type PrintStamp } from "@/shared/lib/signatures";
import { useCentralRecordNavigation } from "@/shared/hooks/useCentralRecordNavigation";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, BarChart, Bar,
} from "recharts";

type MenuId = string;



// ─── Overview ─────────────────────────────────────────────────────────────────
function AccountingOverview({ onSelect }: { onSelect: (id: MenuId) => void }) {
  const stats = [
    { label: "إجمالي الإيرادات",  value: "328,000", color: "text-emerald-500", icon: TrendingUp },
    { label: "إجمالي المصروفات",  value: "215,000", color: "text-destructive",  icon: TrendingDown },
    { label: "صافي الربح",         value: "113,000", color: "text-primary",      icon: DollarSign },
    { label: "رصيد الخزينة",       value: "87,500",  color: "text-amber-500",    icon: Wallet },
  ];
  const monthlyData = [
    { month: "يناير",  revenue: 45000, expenses: 32000 },
    { month: "فبراير", revenue: 52000, expenses: 35000 },
    { month: "مارس",   revenue: 48000, expenses: 33000 },
    { month: "أبريل",  revenue: 61000, expenses: 40000 },
    { month: "مايو",   revenue: 55000, expenses: 38000 },
    { month: "يونيو",  revenue: 67000, expenses: 37000 },
  ];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map(s => (
          <Card key={s.label} className="border-border/50">
            <CardContent className="p-4">
              <s.icon className={`w-5 h-5 ${s.color} mb-2`} />
              <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
              <p className="text-xs text-muted-foreground mt-1">{s.label}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card className="border-border/50">
        <CardHeader className="pb-2"><CardTitle className="text-sm">الإيرادات والمصروفات الشهرية</CardTitle></CardHeader>
        <CardContent>
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={monthlyData}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="month" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
              <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
              <Tooltip contentStyle={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", color: "var(--foreground)" }} />
              <Line type="monotone" dataKey="revenue"  stroke="#10b981" name="الإيرادات"  strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="expenses" stroke="#ef4444" name="المصروفات" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        {menuSections.map(group => (
          <Card key={group.id} className="border-border/50 hover:border-primary/30 transition-colors">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs text-muted-foreground flex items-center gap-2">
                <group.icon className="w-3.5 h-3.5 text-primary" />
                {group.label}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 pt-0">
              {group.children.map(item => (
                <button key={item.id} onClick={() => onSelect(item.id)}
                  className="w-full flex items-center gap-1.5 px-2 py-1 rounded text-xs text-muted-foreground hover:text-foreground hover:bg-accent/30 transition-colors">
                  <ArrowRight className="w-2.5 h-2.5 shrink-0" />
                  {item.label}
                </button>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

// ─── Smart Account Search ─────────────────────────────────────────────────────
type TJAcc = {
  id: number; code: string; name: string;
  nature: string | null; allowPosting: boolean | null;
  isParent: boolean | null; level: number | null;
  accountType: string | null;
  parentId?: number | null;
};

const RECENT_KEY = "onesoft_recent_accs";
const getRecentIds = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); } catch { return []; } };
const addRecentId  = (id: string) => { const ids = [id, ...getRecentIds().filter(x => x !== id)].slice(0, 10); localStorage.setItem(RECENT_KEY, JSON.stringify(ids)); };

const natBadge = (n: string | null) =>
  n === "debit"
    ? <span className="text-[9px] px-1 py-0.5 rounded bg-blue-50 text-blue-600 font-medium shrink-0">مدين</span>
    : <span className="text-[9px] px-1 py-0.5 rounded bg-red-50 text-red-600 font-medium shrink-0">دائن</span>;

const normalizeAr = (s: string) =>
  s.replace(/[أإآا]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").toLowerCase();

/** A code as typed: 1103-0001, 11030001 and 1103 0001 are the same. */
const codeKey = (s: string) => normalizeAr(s).replace(/[-\s]/g, "");
type Owner = { accountId: number; partyId: number; kind: "customer" | "supplier" | "employee" | "asset"; label: string; code: string; name: string; phone: string; tax: string };
/** Who owns each account: a customer, a supplier or an employee, by the account's id. */
function useOwners() {
  const { data } = trpc.ownAccounts.owners.useQuery(undefined, { staleTime: 30_000 });
  return useMemo(() => new Map((data ?? []).map(o => [o.accountId, o as Owner])), [data]);
}
/** The accounts that match what was typed: codes first, then names and owners. */
function matchAccounts(list: TJAcc[], q: string, owners: Map<number, Owner>, limit: number) {
  const sq = normalizeAr(q.trim()); const ck = codeKey(q);
  const byCode = ck ? list.filter(a => { const o = owners.get(Number(a.id)); return codeKey(a.code).startsWith(ck) || (!!o?.code && codeKey(o.code).startsWith(ck)); }) : [];
  const rest = list.filter(a => !byCode.includes(a)).filter(a => {
    const o = owners.get(Number(a.id));
    return (ck && codeKey(a.code).includes(ck)) || normalizeAr(a.name).includes(sq) || (!!o && [o.name, o.code, o.phone, o.tax].some(v => v && normalizeAr(v).includes(sq)));
  });
  return [...byCode, ...rest].slice(0, limit);
}
const OWNER_TONE: Record<Owner["kind"], string> = { customer: "bg-sky-50 text-sky-700", supplier: "bg-amber-50 text-amber-800", employee: "bg-emerald-50 text-emerald-700", asset: "bg-violet-50 text-violet-700" };
type SearchScope = "all" | "accounts" | Owner["kind"];
/** The search list's filters: everything (recent first, grouped), the chart's own sub-accounts in its order, or one kind of party. */
const SEARCH_SCOPES: Array<[SearchScope, string]> = [["all", "الكل"], ["accounts", "الدليل"], ["customer", "عميل"], ["supplier", "مورد"], ["asset", "أصل"], ["employee", "ذمم"]];
/** Search results are grouped in this order, each under its heading. */
const KIND_ORDER = ["account", "customer", "supplier", "employee", "asset"] as const;
const KIND_HEADS: Record<string, string> = { account: "الحسابات", customer: "العملاء", supplier: "الموردون", employee: "الموظفون", asset: "الأصول" };
const OwnerBadge = ({ owner }: { owner?: Owner }) => owner ? <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${OWNER_TONE[owner.kind]}`}>{owner.label}</span> : null;

const typeLabel = (t: string | null) =>
  ({ assets:"أصول", liabilities:"خصوم", equity:"حقوق ملكية", revenue:"إيرادات", expenses:"مصروفات" }[t ?? ""] ?? "");

// ── Full-screen Account Picker Dialog (F2 / Ctrl+K) ──────────────────────────
function AccountPickerDialog({
  open, onClose, accounts, recentIds, onSelect,
}: {
  open: boolean; onClose: () => void;
  accounts: TJAcc[];
  recentIds: string[];
  onSelect: (id: string, name: string, nature: string) => void;
}) {
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [scope, setScope] = useState<"all" | "accounts" | Owner["kind"]>("all");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef  = useRef<HTMLDivElement>(null);
  const owners = useOwners();

  const postable = useMemo(() => accounts.filter(a => a.allowPosting === true && !a.isParent)
    .filter(a => { const o = owners.get(Number(a.id)); return scope === "all" || (scope === "accounts" ? !o : o?.kind === scope); }), [accounts, owners, scope]);

  const filtered = useMemo(() => {
    if (!q.trim()) {
      const recent = recentIds.map(id => postable.find(a => a.id.toString() === id)).filter(Boolean) as TJAcc[];
      const rest   = postable.filter(a => !recentIds.includes(a.id.toString())).slice(0, scope === "all" ? 40 : 300);
      return [...recent, ...rest];
    }
    return matchAccounts(postable, q, owners, 100);
  }, [q, postable, recentIds, owners, scope]);

  useEffect(() => { if (open) { setQ(""); setHi(0); setScope("all"); setTimeout(() => inputRef.current?.focus(), 50); } }, [open]);
  useEffect(() => { setHi(0); }, [filtered]);
  useEffect(() => {
    const el = listRef.current?.children[hi] as HTMLElement;
    el?.scrollIntoView({ block: "nearest" });
  }, [hi]);

  const pick = (a: TJAcc) => {
    if (a.isParent) { toast.warning("لا يمكن التقييد على حساب رئيسي"); return; }
    addRecentId(a.id.toString());
    onSelect(a.id.toString(), a.name, a.nature ?? "debit");
    onClose();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setHi(h => Math.min(h + 1, filtered.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); }
    else if (e.key === "Enter" && filtered[hi]) pick(filtered[hi]);
    else if (e.key === "Escape") onClose();
  };

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[9998] flex items-start justify-center pt-20 bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-popover border border-border rounded-xl shadow-2xl w-[560px] max-h-[70vh] flex flex-col overflow-hidden" dir="rtl" onClick={e => e.stopPropagation()}>
        {/* header */}
        <div className="px-4 py-3 border-b border-border bg-muted/30 flex items-center gap-3">
          <Search className="w-4 h-4 text-muted-foreground shrink-0" />
          <input
            ref={inputRef} value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey}
            placeholder="ابحث بالكود أو الاسم أو الجوال أو الرقم الضريبي..." dir="rtl"
            className="flex-1 text-sm bg-transparent border-none outline-none placeholder:text-muted-foreground"
          />
          <select aria-label="بحث في" value={scope} onChange={e => { setScope(e.target.value as typeof scope); inputRef.current?.focus(); }} className="h-7 rounded-md border border-input bg-background px-2 text-xs">
            <option value="all">بحث في: كل الحسابات</option><option value="customer">ملف العملاء</option><option value="supplier">ملف الموردين</option><option value="employee">ملف الموظفين</option><option value="asset">ملف الأصول الثابتة</option><option value="accounts">دليل الحسابات فقط</option>
          </select>
          <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-muted border border-border text-muted-foreground">Esc</kbd>
        </div>
        {/* section label */}
        {!q.trim() && (
          <div className="px-4 py-1.5 text-[10px] text-muted-foreground bg-muted/20 border-b border-border flex items-center gap-1.5">
            <RefreshCw className="w-2.5 h-2.5" /> آخر الحسابات المستخدمة تظهر أولاً
          </div>
        )}
        {/* list */}
        <div ref={listRef} className="overflow-y-auto flex-1">
          {filtered.length === 0 && (
            <div className="text-xs text-center text-muted-foreground py-8">لا توجد نتائج مطابقة</div>
          )}
          {filtered.map((a, idx) => (
            <button key={a.id} onClick={() => pick(a)}
              className={`w-full flex items-center gap-3 px-4 py-2.5 text-xs transition-colors border-b border-border/30
                ${idx === hi ? "bg-primary/10 text-primary" : "hover:bg-accent/50"}`}
            >
              <span dir="ltr" className="font-mono w-24 shrink-0 text-right text-[11px] text-muted-foreground">{a.code}</span>
              <span className="flex-1 text-right truncate font-medium">{a.name}{owners.get(Number(a.id))?.phone ? <span className="mr-2 text-[10px] text-muted-foreground" dir="ltr">{owners.get(Number(a.id))!.phone}</span> : null}</span>
              <OwnerBadge owner={owners.get(Number(a.id))} />
              {recentIds.includes(a.id.toString()) && !q && <RefreshCw className="w-2.5 h-2.5 text-muted-foreground/50 shrink-0" />}
            </button>
          ))}
        </div>
        {/* footer */}
        <div className="px-4 py-2 border-t border-border bg-muted/20 flex items-center gap-4 text-[10px] text-muted-foreground">
          <span>↑↓ تنقل</span><span>Enter اختيار</span><span>Esc إغلاق</span>
          <span className="mr-auto">{filtered.length} حساب</span>
        </div>
      </div>
    </div>
  );
}

// ── Inline Smart Account Input ────────────────────────────────────────────────
function SmartAccountInput({
  accounts, selectedId, onSelect, recentIds, onOpenPicker,
  externalKeyDown, onFocusCb,
  inputRef: externalInputRef,
}: {
  accounts: TJAcc[];
  selectedId: string;
  onSelect: (id: string, name: string, nature: string) => void;
  recentIds: string[];
  onOpenPicker?: () => void;
  externalKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onFocusCb?: () => void;
  inputRef?: (el: HTMLInputElement | null) => void;
}) {
  const selected = useMemo(() => accounts.find(a => a.id.toString() === selectedId), [accounts, selectedId]);
  const [q, setQ]     = useState(selected?.code ?? "");
  const [open, setOpen] = useState(false);
  const [hi, setHi]   = useState(0);
  const wrapRef  = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef  = useRef<HTMLDivElement>(null);
  /**
   * Where the list shows: over the window it is in (or the page), not inside the table that scrolls,
   * so no table cuts it. Below the box, or above it when there is no room below.
   */
  const [place, setPlace] = useState<{ host: HTMLElement; style: CSSProperties } | null>(null);
  useLayoutEffect(() => {
    if (!open) { setPlace(null); return; }
    const measure = () => {
      const box = inputRef.current; if (!box) return;
      const dialog = box.closest<HTMLElement>('[role="dialog"]');
      const host = dialog ?? document.body;
      const base = dialog ? dialog.getBoundingClientRect() : { top: -window.scrollY, left: -window.scrollX, bottom: window.innerHeight - window.scrollY, width: document.documentElement.clientWidth };
      const r = box.getBoundingClientRect(); const width = 380; const tall = 300;
      const left = Math.max(4, Math.min(r.right - base.left - width, base.width - width - 4));
      const below = base.bottom - r.bottom;
      const style: CSSProperties = below >= tall || below >= r.top - base.top
        ? { position: "absolute", left, top: r.bottom - base.top + 2, width }
        : { position: "absolute", left, bottom: base.bottom - r.top + 2, width };
      setPlace({ host, style });
    };
    measure();
    window.addEventListener("scroll", measure, true); window.addEventListener("resize", measure);
    return () => { window.removeEventListener("scroll", measure, true); window.removeEventListener("resize", measure); };
  }, [open]);

  useEffect(() => { setQ(selected?.code ?? ""); }, [selected?.code]);

  const owners = useOwners();
  /** What the list shows: everything, the chart's own accounts, or one kind of party. */
  const [scope, setScope] = useState<SearchScope>("all");
  const postable = useMemo(() => accounts.filter(a => a.allowPosting === true && !a.isParent)
    .filter(a => { if (scope === "all") return true; const o = owners.get(Number(a.id)); return scope === "accounts" ? !o : o?.kind === scope; })
    // «الدليل»: the chart's own sub-accounts (cash, banks... to the last expense), without any party's or asset's own account, in the chart's order.
    // The chart's own order: code by code, character by character (110101 before 1103-0001).
    .sort((x, y) => scope === "accounts" ? (x.code < y.code ? -1 : x.code > y.code ? 1 : 0) : 0), [accounts, owners, scope]);

  const filtered = useMemo(() => {
    if (!q.trim()) {
      if (scope === "accounts") return postable;
      const recent = recentIds.map(id => postable.find(a => a.id.toString() === id)).filter(Boolean) as TJAcc[];
      // Every account, the recent ones first: the wheel goes through the whole chart.
      const rest   = postable.filter(a => !recentIds.includes(a.id.toString()));
      return [...recent, ...rest];
    }
    const found = matchAccounts(postable, q, owners, 60);
    const rank = (a: TJAcc) => KIND_ORDER.indexOf(owners.get(Number(a.id))?.kind ?? "account");
    // A party's accounts side by side, by its own code; plain accounts as they matched.
    const partyCode = (a: TJAcc) => owners.get(Number(a.id))?.code ?? "";
    return found.map((a, i) => [a, i] as const).sort((x, y) => rank(x[0]) - rank(y[0])
      || (rank(x[0]) > 0 ? partyCode(x[0]).localeCompare(partyCode(y[0]), "en", { numeric: true }) || x[0].code.localeCompare(y[0].code, "en", { numeric: true }) : 0)
      || x[1] - y[1]).map(([a]) => a);
  }, [q, postable, recentIds, owners, scope]);
  const byId = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts]);

  useEffect(() => { setHi(0); }, [filtered]);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => { const t = e.target as Node; if (wrapRef.current && !wrapRef.current.contains(t) && !listRef.current?.contains(t)) setOpen(false); };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const pick = (a: TJAcc) => {
    if (a.isParent || !a.allowPosting) { toast.warning("لا يمكن التقييد على حساب رئيسي أو عام"); return; }
    addRecentId(a.id.toString());
    onSelect(a.id.toString(), a.name ?? "", a.nature ?? "debit");
    setQ(a.code ?? "");
    setOpen(false);
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setHi(h => Math.min(h + 1, filtered.length - 1)); setOpen(true); return; }
    if (e.key === "ArrowUp")   { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); return; }
    if (e.key === "Escape")    { setOpen(false); setQ(selected?.code ?? ""); return; }
    if (e.key === "F2")        { e.preventDefault(); onOpenPicker?.(); return; }
    const exact = q.trim() && postable.find(a => codeKey(a.code) === codeKey(q));
    if ((e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) && exact && (hi === 0 || !open)) { e.preventDefault(); pick(exact); return; }
    if ((e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) && open && filtered[hi]) {
      e.preventDefault();
      pick(filtered[hi]);
      return;
    }
    externalKeyDown?.(e);
  };

  const owner = selected ? owners.get(Number(selected.id)) : undefined;
  const displayText = open || !selected ? q : `${selected.code} — ${selected.name}${owner ? ` (${owner.label})` : ""}`;

  return (
    <div ref={wrapRef} className="relative w-full">
      <input
        ref={el => { (inputRef as any).current = el; externalInputRef?.(el); }}
        value={displayText}
        dir="rtl"
        onChange={e => { setQ(e.target.value); setOpen(true); setHi(0); }}
        onFocus={() => { setOpen(true); onFocusCb?.(); if (selected) setQ(""); }}
        onBlur={() => { setTimeout(() => { if (!wrapRef.current?.contains(document.activeElement)) { setOpen(false); setQ(selected?.code ?? ""); } }, 120); }}
        onKeyDown={onKey}
        data-no-desktop-field
        placeholder="كود أو اسم الحساب..."
        className={`h-7 w-full text-xs px-2 py-1 border border-input rounded-md bg-background
          focus:outline-none focus:ring-1 focus:ring-primary/40 focus:border-primary/60
          ${selected ? `font-medium ${ENTRY_TEXT}` : "text-muted-foreground"}`}
      />
      {/* dropdown */}
      {open && place && createPortal(
        <div ref={listRef} style={place.style} className="z-[10060] bg-popover border border-border rounded-lg shadow-xl overflow-hidden pointer-events-auto" dir="rtl">
          {/* Narrow the list to one kind; the cursor stays in the box. */}
          <div role="radiogroup" aria-label="نطاق البحث" className="flex flex-wrap gap-1 border-b border-border bg-muted/20 px-2 py-1.5">
            {SEARCH_SCOPES.map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={scope === id}
                onMouseDown={e => { e.preventDefault(); setScope(id); setHi(0); }}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${scope === id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-white text-muted-foreground hover:bg-muted"}`}>{label}</button>
            ))}
          </div>
          {!q.trim() && recentIds.length > 0 && (
            <div className="px-3 py-1 text-[10px] text-muted-foreground bg-muted/30 border-b border-border flex items-center gap-1">
              <RefreshCw className="w-2.5 h-2.5" /> آخر المستخدمة
            </div>
          )}
          <div className="overflow-y-auto max-h-52">
            {filtered.length === 0 && <div className="text-xs text-center text-muted-foreground py-4">لا توجد نتائج</div>}
            {filtered.map((a, idx) => {
              const o = owners.get(Number(a.id));
              const kind = o?.kind ?? "account";
              const prev = idx > 0 ? owners.get(Number(filtered[idx - 1].id))?.kind ?? "account" : null;
              const parent = a.parentId ? byId.get(a.parentId) : undefined;
              return (
                <Fragment key={a.id}>
                  {/* While searching, each kind under its heading. */}
                  {q.trim() && kind !== prev && <div className="sticky top-0 z-10 border-y border-border bg-muted/60 px-3 py-0.5 text-[10px] font-semibold text-muted-foreground">{KIND_HEADS[kind]}</div>}
                  <button onMouseDown={() => pick(a)}
                    className={`w-full flex items-center gap-2 px-3 py-1.5 text-xs transition-colors ${idx === hi ? "bg-primary/10" : "hover:bg-accent/50"}`}>
                    <span dir="ltr" className="w-20 shrink-0 text-right font-mono text-[11px] text-muted-foreground">{o?.code || a.code}</span>
                    <span className="min-w-0 flex-1 text-right">
                      <span className="block truncate">{o?.name || a.name}</span>
                      {/* A party's account: the account it sits under. */}
                      {o && parent && <span className="block truncate text-[10px] text-muted-foreground">← {parent.name} · <bdi dir="ltr">{a.code}</bdi></span>}
                    </span>
                    <OwnerBadge owner={o} />
                  </button>
                </Fragment>
              );
            })}
          </div>
          <div className="px-3 py-1.5 border-t border-border bg-muted/20 flex items-center justify-between">
            <span className="text-[10px] text-muted-foreground">↑↓ تنقل · Enter اختيار</span>
            {onOpenPicker && (
              <button onMouseDown={e => { e.preventDefault(); onOpenPicker(); }}
                className="text-[10px] text-primary hover:underline flex items-center gap-1">
                <Search className="w-2.5 h-2.5" /> F2 بحث موسّع
              </button>
            )}
          </div>
        </div>, place.host
      )}
    </div>
  );
}

// ─── Journal Entry (سند قيد) ──────────────────────────────────────────────────
// ─── Print styles (injected once) ────────────────────────────────────────────
const PRINT_STYLE_ID = "je-print-style";
if (!document.getElementById(PRINT_STYLE_ID)) {
  const s = document.createElement("style");
  s.id = PRINT_STYLE_ID;
  s.textContent = `@media print{body>*:not(#je-print-root){display:none!important}#je-print-root{display:block!important;position:fixed;inset:0;z-index:99999;background:#fff;padding:24px;font-family:Arial,sans-serif;direction:rtl}#je-print-root table{width:100%;border-collapse:collapse}#je-print-root th,#je-print-root td{border:1px solid #ccc;padding:4px 8px;font-size:11px}#je-print-root th{background:#f5f5f5}@page{margin:15mm}}`;
  document.head.appendChild(s);
}

const JE_DRAFT_PREFIX = "onesoft_je_draft_";

// ─── Source document metadata ─────────────────────────────────────────────────
const SOURCE_DOC_LABELS: Record<string, string> = {
  receipt_voucher:       "سند قبض",
  payment_voucher:       "سند صرف",
  purchase_invoice:      "فاتورة مشتريات",
  sales_invoice:         "فاتورة مبيعات",
  inventory_adjustment:  "تسوية مخزون",
  manufacturing:         "تصنيع",
  payroll:               "مرتبات",
};
const SOURCE_DOC_PAGE: Record<string, MenuId> = {
  receipt_voucher:  "receipt-voucher",
  payment_voucher:  "payment-voucher",
};

/** Entries made by posting an invoice or a stock voucher: their related documents are the invoice's. */
const FROM_INVOICE = ["sales_invoice", "sales_return", "credit_note", "debit_note", "purchase_invoice", "purchase_return", "sales_cogs", "sales_return_cogs", "stock_receipt", "stock_issue", "stock_voucher"];

/** What is typed in an entry's lines: dark brown, apart from the labels and the computed amounts. */
const ENTRY_TEXT = "text-[#5c3a1e]";

/** An amount as it reads: thousands marked, two decimals (three when it has them). */
const fmtAmount = (v: string | number) => { const n = typeof v === "number" ? v : parseFloat(v); return (typeof v === "string" && v.trim() === "") || isNaN(n) ? "" : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 }); };
/** What may be typed in an amount: digits and one point; the thousands marks go. */
const cleanAmount = (v: string) => { const t = v.replace(/[^\d.]/g, ""); const at = t.indexOf("."); return at < 0 ? t : t.slice(0, at + 1) + t.slice(at + 1).replace(/\./g, ""); };
/** An amount box: plain while it is typed in, with thousands and decimals otherwise. */
function AmountInput({ value, onChange, inputRef, readOnly, className, ariaLabel, placeholder, onFocus, onKeyDown }: {
  value: string; onChange: (v: string) => void; inputRef?: (el: HTMLInputElement | null) => void; readOnly?: boolean; className?: string; ariaLabel?: string; placeholder?: string;
  onFocus?: () => void; onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  // While typed in it shows what is typed: a line with tax keeps the amount before tax, shown when the box is left.
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input ref={inputRef} type="text" inputMode="decimal" dir="ltr" aria-label={ariaLabel} placeholder={placeholder} readOnly={readOnly}
      value={draft ?? fmtAmount(value)}
      onFocus={e => { setDraft(value); onFocus?.(); const el = e.target; requestAnimationFrame(() => el.select()); }}
      onBlur={() => setDraft(null)}
      onChange={e => { if (readOnly) return; const v = cleanAmount(e.target.value); setDraft(v); onChange(v); }}
      onKeyDown={onKeyDown} className={className} />
  );
}

/** The columns of a journal entry's lines: the user shows, hides and reorders them. */
type JCol = "account" | "description" | "debit" | "credit" | "tax" | "currency" | "costCenter" | "analytic" | "transferRelation" | "supplierTaxNumber" | "supplierInvoiceNumber" | "supplierInvoiceDate";
const JOURNAL_COLUMNS: ColumnDef<JCol>[] = [
  { key: "account", label: "الحساب", required: true },
  { key: "description", label: "شرح" },
  { key: "debit", label: "مدين", required: true },
  { key: "credit", label: "دائن", required: true },
  { key: "tax", label: "VAT" },
  { key: "currency", label: "عملة" },
  { key: "costCenter", label: "مركز التكلفة" },
  { key: "analytic", label: "الكود التحليلي" },
  { key: "transferRelation", label: "علاقة التحويل" },
  { key: "supplierTaxNumber", label: "الرقم الضريبي للمورد", hidden: true },
  { key: "supplierInvoiceNumber", label: "رقم فاتورة المورد", hidden: true },
  { key: "supplierInvoiceDate", label: "تاريخ فاتورة المورد", hidden: true },
];
/** The columns typed into: Tab and Enter go through them in the order they show. */
const JOURNAL_TYPED: JCol[] = ["description", "debit", "credit", "transferRelation", "supplierTaxNumber", "supplierInvoiceNumber"];
const JCOL_CLASS: Record<JCol, string> = {
  account: "min-w-[220px]", description: "min-w-[300px]", debit: "min-w-[110px] text-center text-sky-700", credit: "min-w-[110px] text-center text-rose-700", tax: "w-24",
  currency: "w-24", costCenter: "w-28", analytic: "min-w-[150px]", transferRelation: "w-28", supplierTaxNumber: "w-36", supplierInvoiceNumber: "w-32", supplierInvoiceDate: "w-36",
};
let jLineSeq = 0;
/** A line's own name, that its tax line points to. */
const newLineKey = () => `n${Date.now().toString(36)}${(jLineSeq++).toString(36)}`;

const RELATION_NAMES: Record<string, string> = { source: "المستند الأصلي", generated: "ناتج عن هذا القيد", generated_by: "ولّد هذا القيد" };
/** Document kinds an entry may be linked to, by name. */
const RELATED_DOC_NAMES: Record<string, string> = { journal_entry: "سند قيد", fixed_asset: "مستند أصول ثابتة", stock_receipt: "سند توريد مخزني", stock_issue: "سند صرف مخزني", sales_cogs: "تكلفة مبيعات", payroll: "مسير رواتب" };
const ENTRY_STATUS_NAMES: Record<string, string> = { draft: "مسودة", unposted: "غير مرحّل", posted: "مرحّل", cancelled: "ملغي" };
type EntryRelation = { documentType: string; documentId: number | null; documentNumber: string | null; relationType: string; date: string | Date | null };

/** «مستندات مرتبطة» and «نشاط المستخدمين» of a saved entry, in a window over it. */
function EntryToolWindow({ kind, entryId, entryNumber, fromInvoice, onClose, onOpen }: { kind: "related" | "activity"; /** Made by posting an invoice or a stock voucher. */ fromInvoice: boolean; entryId: number; entryNumber: string; onClose: () => void; onOpen: (row: EntryRelation) => void }) {
  const related = trpc.documentTools.journalEntryRelations.useQuery({ documentId: entryId }, { enabled: kind === "related" && !fromInvoice });
  const activity = trpc.documentTools.journalEntryActivity.useQuery({ documentId: entryId }, { enabled: kind === "activity" });
  const day = (d: string | Date | null) => d ? String(typeof d === "string" ? d : d.toISOString()).slice(0, 10) : "-";
  const loading = kind === "related" ? related.isLoading : activity.isLoading;
  // A failed request says so; it is never shown as «nothing there».
  const failed = (kind === "related" ? related.error : activity.error)?.message;
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent dir="rtl" className="max-w-4xl rounded-2xl p-0 sm:max-w-4xl">
        <DialogHeader className="border-b px-4 py-2 text-right"><DialogTitle className="text-base">{kind === "related" ? "مستندات مرتبطة" : "نشاط المستخدمين"} — {entryNumber}</DialogTitle></DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto p-4">
          {kind === "related" && fromInvoice ? <RelatedDocuments doc={{ kind: "entry", id: entryId }} />
            : loading ? <p className="py-6 text-center text-sm text-muted-foreground">جارٍ التحميل...</p>
            : failed ? <p role="alert" className="py-6 text-center text-sm text-destructive">تعذّر جلب البيانات: {failed}</p>
            : kind === "related" ? (
            <ListTable heads={["نوع المستند", "رقم المستند", "التاريخ", "العلاقة", ""]} empty={!related.data?.rows.length && "لا توجد مستندات مرتبطة بهذا القيد."}>
              {(related.data?.rows ?? []).map((r, i) => (
                <tr key={i} className="border-t">
                  <td className="p-2">{RELATED_DOC_NAMES[r.documentType] ?? SOURCE_DOC_LABELS[r.documentType] ?? r.documentType}</td>
                  <td className="p-2 font-mono" dir="ltr">{r.documentNumber ?? r.documentId ?? "-"}</td>
                  <td className="p-2" dir="ltr">{day(r.date)}</td>
                  <td className="p-2">{RELATION_NAMES[r.relationType] ?? r.relationType}</td>
                  <td className="p-2"><Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onOpen(r)}>فتح</Button></td>
                </tr>
              ))}
            </ListTable>
          ) : (
            <ListTable heads={["المستخدم", "العملية", "التاريخ", "الوقت", "الحالة الآن"]} empty={!activity.data?.rows.length && "لا يوجد نشاط مسجل."}>
              {(activity.data?.rows ?? []).map((r, i) => { const at = r.at ? new Date(r.at) : null; return (
                <tr key={i} className="border-t">
                  <td className="p-2">{r.user ?? "-"}</td><td className="p-2">إنشاء القيد</td>
                  <td className="p-2" dir="ltr">{at ? at.toISOString().slice(0, 10) : "-"}</td>
                  <td className="p-2" dir="ltr">{at ? at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "-"}</td>
                  <td className="p-2">{ENTRY_STATUS_NAMES[r.status] ?? r.status}</td>
                </tr>
              ); })}
            </ListTable>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The journal entry, as a window over the screen: the entry's head, its lines, the totals, and the command bar below. */
function JournalEntryPage({ voucherType = "journal", onNavigateTo, openEntryId, onClose }: { voucherType?: string; onNavigateTo?: (id: MenuId) => void; /** An entry to show as the window opens. */ openEntryId?: number | null; onClose?: () => void }) {
  const DRAFT_KEY = JE_DRAFT_PREFIX + voucherType;
  const { setDirty, registerSave, registerDraftSave, confirmIfDirty } = useContext(DirtyCtx);
  const justLoadedRef  = useRef(true);
  const saveResolveRef = useRef<((ok: boolean) => void) | null>(null);
  const handleSaveRef      = useRef<() => void>(() => {});
  const handleSaveDraftRef = useRef<() => void>(() => {});

  const accountsQuery    = trpc.accounts.list.useQuery();
  const costCentersQuery = trpc.costCenters.list.useQuery();
  const taxesQuery       = trpc.taxDefinitions.list.useQuery({ activeOnly: true }, { staleTime: 60000 });
  const analyticQuery    = trpc.analyticCodes.list.useQuery(undefined, { staleTime: 60000 });
  /** The analytic codes a line may carry: those that may be used. */
  const usableCodes = useMemo(() => (analyticQuery.data ?? []).filter(c => c.usable).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true })), [analyticQuery.data]);
  /** The taxes a line may carry: percentages. */
  const lineTaxes = useMemo(() => (taxesQuery.data ?? []).filter(t => t.category === "tax" && t.valueType === "percentage"), [taxesQuery.data]);
  const journalListQuery = trpc.journal.list.useQuery();
  const nextNumberQuery  = trpc.journal.nextNumber.useQuery();
  const jeBooksQuery     = trpc.documentJournals.list.useQuery({ docTypes: ["journal_entry", "opening_entry"] });
  // Opening entries use their own books; the entry books until one is added.
  const openingBooks     = (jeBooksQuery.data ?? []).filter(b => b.docType === "opening_entry");
  const jeBooks          = voucherType === "opening" && openingBooks.length ? openingBooks : (jeBooksQuery.data ?? []).filter(b => b.docType === "journal_entry");

  const createMutation = trpc.journal.create.useMutation({
    onSuccess: (data) => {
      const postingError = "postingError" in data ? data.postingError : undefined;
      if (postingError) toast.warning(`القيد ${data.entryNumber} اتحفظ، لكن الترحيل لم يتم`, { description: postingError, duration: 10000 });
      else toast.success(data.status === "draft" ? "تم حفظ المسودة" : `تم حفظ القيد ${data.entryNumber}${data.isPosted ? " وترحيله" : ""}`);
      setIsDirty(false);
      setSavedEntryId(data.id);
      setSavedEntryNumber(data.entryNumber);
      setEntryStatus(data.status);
      localStorage.removeItem(DRAFT_KEY);
      journalListQuery.refetch();
      nextNumberQuery.refetch();
      setDirty(false);
      saveResolveRef.current?.(true);
      saveResolveRef.current = null;
    },
    onError: (e) => {
      toast.error(e.message);
      saveResolveRef.current?.(false);
      saveResolveRef.current = null;
    },
  });
  const deleteMutation = trpc.journal.delete.useMutation({
    onSuccess: () => {
      toast.success("تم إلغاء القيد");
      setEntryStatus("cancelled");
      journalListQuery.refetch();
    },
    onError: (e) => toast.error(e.message),
  });

  const postingOptions = (status: "posted" | "unposted", message: string) => ({
    onSuccess: () => { toast.success(message); setEntryStatus(status); },
    onError: (e: { message: string }) => { toast.error(e.message, { duration: 10000 }); },
    onSettled: () => { void journalListQuery.refetch(); },
  });
  const postMutation = trpc.journal.post.useMutation(postingOptions("posted", "تم ترحيل القيد"));
  const unpostMutation = trpc.journal.unpost.useMutation(postingOptions("unposted", "تم فك ترحيل القيد، ويمكن تعديله"));

  const titleMap: Record<string, string> = {
    journal: "سند قيد", opening: "سند قيد افتتاحي", receipt: "سند قبض", payment: "سند صرف",
  };

  const emptyLine = () => ({ key: newLineKey(), accountId: "", accountName: "", description: "", debit: "", credit: "", costCenterId: "", transferRelation: "", currency: "SAR", nature: "",
    /** The line's tax, and on a tax line the line it is the tax of. */ taxId: "", taxOf: "", /** The amount with tax as typed. */ gross: "",
    supplierTaxNumber: "", supplierInvoiceNumber: "", supplierInvoiceDate: "",
    /** What the movement is for (الكود التحليلي). */ analyticCodeId: "",
    /** On a tax line: its description written by hand, no longer its line's. */ descEdited: "" });
  type JLine = ReturnType<typeof emptyLine>;
  /** A new entry opens on one line; a line shows as it is added (Enter at the end of the last line, or «إضافة سطر»). */
  const freshLines = () => [emptyLine()];

  // ── Saved entry tracking ───────────────────────────────────────────────────
  const [savedEntryId,     setSavedEntryId]     = useState<number | null>(null);
  const [savedEntryNumber, setSavedEntryNumber] = useState<string>("");
  const [entryStatus,      setEntryStatus]      = useState<"new"|"draft"|"unposted"|"posted"|"cancelled">("new");

  // ── Form state ─────────────────────────────────────────────────────────────
  const [entryDate,     setEntryDate]     = useState(new Date().toISOString().split("T")[0]);
  const [description,   setDescription]   = useState("");
  const [analyticCode,  setAnalyticCode]  = useState(""); // kept for backward compat (not shown)
  const [basedOn,       setBasedOn]       = useState("");
  const [basedOnDocType, setBasedOnDocType] = useState("");
  const [jeJournalId,   setJeJournalId]   = useState<number | null>(null);
  const [sourceDocType,   setSourceDocType]   = useState("");
  const [sourceDocId,     setSourceDocId]     = useState<number | null>(null);
  const [sourceDocNumber, setSourceDocNumber] = useState("");
  const [entryType,       setEntryType]       = useState<"manual" | "auto">("manual");
  const [lines,         setLines]         = useState(freshLines);
  const [selectedLineIdx, setSelectedLineIdx] = useState(0);
  const [copiedLine,    setCopiedLine]    = useState<typeof lines[0] | null>(null);
  const cols = useColumnLayout("journal-lines", JOURNAL_COLUMNS);
  const navKeys = cols.visible.filter(k => JOURNAL_TYPED.includes(k));
  const navKeysRef = useRef(navKeys); navKeysRef.current = navKeys;
  const cellRefs    = useRef<Map<string, HTMLInputElement>>(new Map());
  const accountRefs = useRef<Map<number, HTMLInputElement>>(new Map());

  const [recentIds,    setRecentIds]    = useState<string[]>(() => getRecentIds());
  const [showPicker,   setShowPicker]   = useState(false);
  const [pickerTarget, setPickerTarget] = useState<number>(0);
  const [isDirty, setIsDirty] = useState(false);

  // ── Navigation ─────────────────────────────────────────────────────────────
  const navList = useMemo(
    () => (journalListQuery.data ?? []).map(e => ({ id: e.id, entryNumber: e.entryNumber })).reverse(),
    [journalListQuery.data],
  );
  const [currentEntryId, setCurrentEntryId] = useState<number | null>(null);
  const [loadEntryId, setLoadEntryId] = useState<number | null>(null);
  const loadedRef = useRef<number | null>(null);
  const entryQuery = trpc.journal.get.useQuery({ id: loadEntryId! }, { enabled: !!loadEntryId });

  const applyLoadedEntry = useCallback((e: NonNullable<typeof entryQuery.data>) => {
    justLoadedRef.current = true;
    loadedRef.current = e.id;
    setIsDirty(false);
    setEntryDate(new Date(e.entryDate).toISOString().split("T")[0]);
    setDescription(e.description ?? "");
    setBasedOn(e.reference ?? "");
    setSourceDocType(e.sourceDocType ?? "");
    setSourceDocId(e.sourceDocId ?? null);
    setSourceDocNumber(e.sourceDocNumber ?? "");
    setEntryType((e.entryType as "manual" | "auto") ?? "manual");
    setSavedEntryId(e.id);
    setSavedEntryNumber(e.entryNumber);
    setEntryStatus(e.status);
    setJeJournalId(e.journalId ?? null);
    setLines(e.lines.length > 0
      ? e.lines.map((l, i) => ({
          key: `l${l.sortOrder ?? i + 1}`,
          taxId: l.taxId ? String(l.taxId) : "",
          taxOf: l.taxOf != null ? `l${l.taxOf}` : "",
          gross: "",
          supplierTaxNumber: l.supplierTaxNumber ?? "",
          supplierInvoiceNumber: l.supplierInvoiceNumber ?? "",
          supplierInvoiceDate: l.supplierInvoiceDate ?? "",
          analyticCodeId: l.analyticCodeId ? String(l.analyticCodeId) : "",
          descEdited: l.taxOf != null ? "1" : "",
          accountId: l.accountId?.toString() ?? "",
          accountName: l.accountName ?? "",
          description: l.description ?? "",
          debit: parseFloat(l.debit ?? "0") > 0 ? parseFloat(l.debit ?? "0").toFixed(3) : "",
          credit: parseFloat(l.credit ?? "0") > 0 ? parseFloat(l.credit ?? "0").toFixed(3) : "",
          costCenterId: l.costCenter ?? "",
          transferRelation: "",
          currency: "SAR",
          nature: "",
        }))
      : freshLines());
  }, []);

  useEffect(() => {
    if (!entryQuery.data || loadedRef.current === loadEntryId) return;
    applyLoadedEntry(entryQuery.data);
  }, [entryQuery.data, loadEntryId, applyLoadedEntry]);

  const navigateTo = useCallback((idx: number) => {
    if (idx < 0 || idx >= navList.length) return;
    setCurrentEntryId(navList[idx].id);
    loadedRef.current = null;
    setLoadEntryId(navList[idx].id);
  }, [navList]);

  // ── Auto-draft ─────────────────────────────────────────────────────────────
  // A new entry opens empty: no unsaved entry of an earlier visit comes back (closing asks before it is lost).
  // Drafts kept by earlier versions are cleared.
  useEffect(() => { try { localStorage.removeItem(DRAFT_KEY); } catch { /* none */ } }, [DRAFT_KEY]);

  // ── Totals ─────────────────────────────────────────────────────────────────
  const totalDebit  = lines.reduce((s, l) => s + (parseFloat(l.debit)  || 0), 0);
  const totalCredit = lines.reduce((s, l) => s + (parseFloat(l.credit) || 0), 0);
  const diff     = Math.abs(totalDebit - totalCredit);
  const balanced = diff < 0.001 && totalDebit > 0;

  // ── Mutations helpers ──────────────────────────────────────────────────────
  /**
   * Each taxed line followed by its tax line: the tax on the line's amount, on its side, with the supplier's invoice.
   * A tax line is never taxed; one whose line has no tax any more goes.
   */
  /**
   * The account a tax goes to. A credit line (sales) takes the output account. A debit line takes input tax:
   * on an expense account outside the purchases group, the expenses one; on purchases, stock or assets, the
   * purchases one. Either missing, the other; none set, the chart's «ضريبة مدخلات» / «ضريبة مخرجات».
   */
  const taxAccountOf = useCallback((tax: { accountId: number | null; outputAccountId: number | null; expenseAccountId?: number | null }, onDebit: boolean, lineAccountId?: string) => {
    const all = (accountsQuery.data ?? []) as Array<TJAcc & { parentId?: number | null; accountType?: string }>;
    const posting = all.filter(a => !a.isParent);
    const line = lineAccountId ? all.find(a => String(a.id) === lineAccountId) : undefined;
    // An expense is a purchase when it, or a group above it, is named for purchases.
    const isPurchase = (() => { for (let at = line; at; at = at.parentId ? all.find(x => x.id === at!.parentId) : undefined) if (/مشتريات/.test(at.name ?? "")) return true; return false; })();
    const isExpense = !!line && /expense/i.test(line.accountType ?? "") && !isPurchase;
    const id = !onDebit ? tax.outputAccountId ?? tax.accountId : isExpense ? tax.expenseAccountId ?? tax.accountId : tax.accountId ?? tax.expenseAccountId;
    return (id ? posting.find(a => a.id === id) : undefined)
      ?? posting.find(a => /ضريب/.test(a.name ?? "") && (onDebit ? /مدخلات/ : /مخرجات/).test(a.name ?? ""));
  }, [accountsQuery.data]);

  const withTaxes = useCallback((ls: JLine[]): JLine[] => {
    const out: JLine[] = [];
    for (const l of ls) {
      if (l.taxOf) continue;
      out.push(l);
      if (!l.taxId) continue;
      const old = ls.find(t => t.taxOf === l.key);
      const tax = lineTaxes.find(t => String(t.id) === l.taxId);
      if (!tax) { if (old) out.push(old); continue; }
      const debit = parseFloat(l.debit) || 0;
      const net = debit || parseFloat(l.credit) || 0;
      let amount = lineTax(net, Number(tax.value));
      // An amount with tax typed: the tax is what is left of it. A saved tax a cent from it stays as saved.
      const typed = parseFloat(l.gross);
      if (typed > 0) amount = Math.round((typed - net) * 100) / 100;
      else if (old) { const was = parseFloat(old.debit) || parseFloat(old.credit) || 0; if (Math.abs(was - amount) <= 0.011) amount = was; }
      if (!amount) continue;
      const acc = taxAccountOf(tax, debit > 0, l.accountId);
      const base = old ?? { ...emptyLine(), taxOf: l.key, currency: l.currency, costCenterId: l.costCenterId };
      // Its line's description, until one is written for it by hand.
      const description = old?.descEdited ? old.description : l.description.trim() ? `ضريبة — ${l.description.trim()}` : (tax.name.startsWith("ضريبة") ? tax.name : `ضريبة ${tax.name}`);
      // The tax's account, whichever side the line is on; one picked by hand only when the tax has none.
      out.push({ ...base, description, ...(acc ? { accountId: String(acc.id), accountName: acc.name ?? "", nature: acc.nature ?? "" } : {}), debit: debit > 0 ? amount.toFixed(2) : "", credit: debit > 0 ? "" : amount.toFixed(2),
        supplierTaxNumber: l.supplierTaxNumber, supplierInvoiceNumber: l.supplierInvoiceNumber, supplierInvoiceDate: l.supplierInvoiceDate, analyticCodeId: l.analyticCodeId });
    }
    return out;
  }, [lineTaxes, taxAccountOf]);

  const updateLine = useCallback((i: number, field: string, value: string) =>
    setLines(prev => withTaxes(prev.map((l, idx) => idx !== i ? l : { ...l, [field]: value, ...(field === "debit" || field === "credit" ? { gross: "" } : {}), ...(field === "description" && l.taxOf ? { descEdited: "1" } : {}) }))), [withTaxes]);

/**
   * A line's amount with its tax in it: what the accountant writes in debit or credit when a tax is chosen.
   * The line keeps the amount before tax and its tax line the tax (115 at 15%: 100 and 15).
   */
  const withTaxOn = (l: JLine, gross: string, taxId: string, side: "debit" | "credit") => {
    const g = parseFloat(gross) || 0;
    const tax = lineTaxes.find(t => String(t.id) === taxId);
    const amount = g ? (tax ? splitGross(g, Number(tax.value)).net : g).toFixed(2) : "";
    return { ...l, taxId, gross: tax && g ? gross : "", debit: side === "debit" ? amount : "", credit: side === "credit" ? amount : "" };
  };
  /** An amount typed in debit or credit: with tax in it when the line has a tax. */
  const setAmount = (i: number, side: "debit" | "credit", value: string) =>
    setLines(prev => withTaxes(prev.map((l, idx) => {
      if (idx !== i) return l;
      if (l.taxId) return withTaxOn(l, value, l.taxId, side);
      return { ...l, gross: "", debit: side === "debit" ? value : "", credit: side === "credit" ? value : "" };
    })));
  /**
   * A tax picked on a line: the amount it has counts as with tax, and is split. Another rate splits the
   * same amount again; no tax gives the line back its whole amount.
   */
  const setLineTax = (i: number, taxId: string) =>
    setLines(prev => withTaxes(prev.map((l, idx) => {
      if (idx !== i) return l;
      const onCredit = !(parseFloat(l.debit) > 0) && parseFloat(l.credit) > 0;
      const taxLine = prev.find(t => t.taxOf === l.key);
      const whole = l.gross || (l.taxId && taxLine ? ((parseFloat(l.debit) || parseFloat(l.credit) || 0) + (parseFloat(taxLine.debit) || parseFloat(taxLine.credit) || 0)).toFixed(2) : (l.debit || l.credit));
      return withTaxOn(l, whole, taxId, onCredit ? "credit" : "debit");
    })));
  /** A line's analytic code; the code's account and cost centre fill the line where it has none. */
  const setLineAnalytic = (i: number, id: string) => setLines(prev => withTaxes(prev.map((l, idx) => {
    if (idx !== i) return l;
    const code = usableCodes.find(c => String(c.id) === id);
    const acc = code?.accountId && !l.accountId ? ((accountsQuery.data ?? []) as TJAcc[]).find(a => a.id === code.accountId) : undefined;
    return { ...l, analyticCodeId: id, ...(acc ? { accountId: String(acc.id), accountName: acc.name ?? "", nature: acc.nature ?? "" } : {}), ...(code?.costCenterId && !l.costCenterId ? { costCenterId: String(code.costCenterId) } : {}) };
  })));
  /** An empty line above the one given, which then is marked and its account box takes the cursor. */
  /**
   * Lines of a posted or cancelled entry, or of one a document made (changed through its document),
   * are not added, inserted, pasted or removed.
   */
  const linesLocked = entryStatus === "posted" || entryStatus === "cancelled" || entryType === "auto";
  const lockedWhy = entryType === "auto" ? "قيد ناتج عن مستند: يُعدَّل من مستنده" : entryStatus === "posted" ? "القيد مرحّل: فك الترحيل أولًا" : "القيد ملغي";
  const insertAbove = useCallback((at: number) => {
    if (linesLocked) return;
    const idx = Math.max(0, Math.min(at, lines.length));
    setLines(prev => { const u = [...prev]; u.splice(idx, 0, emptyLine()); return u; });
    setSelectedLineIdx(idx);
    setTimeout(() => accountRefs.current.get(idx)?.focus(), 50);
  }, [lines.length, linesLocked]);
  /** A tax line taken away takes the tax off its line. */
  const removeLine = useCallback((i: number) => { if (!linesLocked) setLines(prev => {
    const gone = prev[i]; if (!gone) return prev;
    return withTaxes(prev.filter((_, idx) => idx !== i).map(l => gone.taxOf && l.key === gone.taxOf ? { ...l, taxId: "", gross: "" } : l));
  }); }, [withTaxes, linesLocked]);

  const addLine = useCallback(() => { if (!linesLocked) setLines(prev => [...prev, emptyLine()]); }, [linesLocked]);

  const handleNew = useCallback(() => {
    justLoadedRef.current = true;
    setIsDirty(false);
    setLines(freshLines());
    setDescription(""); setAnalyticCode(""); setBasedOn(""); setBasedOnDocType("");
    setJeJournalId(null);
    setSourceDocType(""); setSourceDocId(null); setSourceDocNumber(""); setEntryType("manual");
    setSelectedLineIdx(0);
    setSavedEntryId(null); setSavedEntryNumber(""); setEntryStatus("new");
    setCurrentEntryId(null); setLoadEntryId(null); loadedRef.current = null;
    localStorage.removeItem(DRAFT_KEY);
  }, [DRAFT_KEY]);

  const isJournalEmpty = useCallback(() => {
    const hasLine = lines.some(l => l.accountId || l.accountName.trim() || l.debit.trim() || l.credit.trim());
    return !hasLine && !description.trim() && !basedOn.trim();
  }, [lines, description, basedOn]);

  const handleSave = useCallback(() => {
    if (entryStatus === "posted" || entryStatus === "cancelled") return toast.error("لا يمكن حفظ قيد مرحّل أو ملغي — فك الترحيل أولاً");
    if (!balanced) return toast.error("القيد غير متوازن — المدين ≠ الدائن");
    const badLines = lines.filter(l => {
      const hasAmount = parseFloat(l.debit || "0") > 0 || parseFloat(l.credit || "0") > 0;
      const hasText   = l.accountName.trim() !== "";
      if (!hasAmount && !hasText) return false;
      return !l.accountId || l.accountId === "0";
    });
    const taxLineNoAccount = lines.find(l => l.taxOf && !l.accountId && (parseFloat(l.debit) > 0 || parseFloat(l.credit) > 0));
    if (taxLineNoAccount) return toast.error("سطر الضريبة بلا حساب: اختر حساب الضريبة، أو حدده في تعريف الضريبة ليُختار تلقائيًا");
    if (badLines.length > 0)
      return toast.error(`يوجد ${badLines.length > 1 ? badLines.length + " بنود" : "بند"} بحساب غير محدد — اختر من الدليل أو احذف البند`);
    createMutation.mutate({
      entryDate, description,
      reference: basedOn || undefined,
      totalDebit: totalDebit.toFixed(3),
      totalCredit: totalCredit.toFixed(3),
      id: savedEntryId ?? undefined,
      journalId: jeJournalId ?? undefined,
      lines: (() => {
        const kept = lines.filter(l => l.accountId && (parseFloat(l.debit) > 0 || parseFloat(l.credit) > 0));
        const order = new Map(kept.map((l, i) => [l.key, i + 1]));
        return kept.map((l, i) => ({
          sortOrder: i + 1,
          accountId: parseInt(l.accountId),
          accountName: l.accountName,
          description: l.description,
          debit: l.debit || "0",
          credit: l.credit || "0",
          costCenter: l.costCenterId || undefined,
          supplierTaxNumber: l.supplierTaxNumber.trim() || undefined,
          supplierInvoiceNumber: l.supplierInvoiceNumber.trim() || undefined,
          supplierInvoiceDate: l.supplierInvoiceDate || undefined,
          // A tax goes with its line only when its tax line goes too.
          taxId: l.taxId && kept.some(t => t.taxOf === l.key) ? Number(l.taxId) : undefined,
          taxOf: l.taxOf ? order.get(l.taxOf) : undefined,
          analyticCodeId: l.analyticCodeId ? Number(l.analyticCodeId) : undefined,
        }));
      })(),
    });
  }, [balanced, entryDate, description, basedOn, totalDebit, totalCredit, lines, createMutation, entryStatus, savedEntryId, jeJournalId]);

  const recordNavigation = useCentralRecordNavigation({
    records: navList,
    currentRecordId: currentEntryId,
    setCurrentRecordId: setCurrentEntryId,
    getRecordId: record => record.id,
    isDirty,
    isEmpty: isJournalEmpty,
    loadRecord: async (id) => navList.find(record => record.id === id) ?? null,
    onRecordLoaded: (record) => navigateTo(navList.findIndex(item => item.id === record.id)),
    discardCurrentRecord: () => {
      setCurrentEntryId(null);
      setLoadEntryId(null);
      loadedRef.current = null;
    },
    saveCurrentRecord: handleSaveRef.current ? async () => handleSaveRef.current() : undefined,
    onLoadError: () => toast.error("تعذر تحميل القيد المطلوب."),
  });
  const navIdx = recordNavigation.currentIndex;

  const handleSaveDraft = useCallback(() => {
    const validLines = lines.filter(l => l.accountId && (parseFloat(l.debit) > 0 || parseFloat(l.credit) > 0));
    if (validLines.length === 0) { toast.error("يجب إضافة بند واحد على الأقل"); return; }
    createMutation.mutate({
      entryDate, description,
      reference: basedOn || undefined,
      totalDebit: totalDebit.toFixed(3),
      totalCredit: totalCredit.toFixed(3),
      id: savedEntryId ?? undefined,
      journalId: jeJournalId ?? undefined,
      status: "draft",
      lines: validLines.map((l, i) => ({
        sortOrder: i + 1,
        accountId: parseInt(l.accountId),
        accountName: l.accountName,
        description: l.description,
        debit: l.debit || "0",
        credit: l.credit || "0",
      })),
    });
  }, [entryDate, description, basedOn, totalDebit, totalCredit, lines, createMutation, savedEntryId, jeJournalId]);

  const handleDuplicate = useCallback(() => {
    setSavedEntryId(null); setSavedEntryNumber(""); setEntryStatus("new");
    setCurrentEntryId(null); setLoadEntryId(null); loadedRef.current = null;
    setDescription(d => `نسخة من: ${d}`);
    setEntryDate(new Date().toISOString().split("T")[0]);
    toast.info("تم إنشاء نسخة — راجع البيانات ثم احفظ");
  }, []);

  const handleReverse = useCallback(() => {
    if (!savedEntryId) return toast.warning("احفظ القيد أولاً");
    setSavedEntryId(null); setSavedEntryNumber(""); setEntryStatus("new");
    setCurrentEntryId(null); setLoadEntryId(null); loadedRef.current = null;
    setLines(prev => prev.map(l => ({ ...l, debit: l.credit, credit: l.debit })));
    setDescription(d => `عكس القيد: ${savedEntryNumber} — ${d}`);
    setEntryDate(new Date().toISOString().split("T")[0]);
    toast.info("تم قلب المدين والدائن — راجع ثم احفظ");
  }, [savedEntryId, savedEntryNumber]);

  const handleDelete = useCallback(() => {
    if (!savedEntryId) return toast.warning("لا يوجد قيد محفوظ");
    if (!confirm(`هل تريد إلغاء القيد ${savedEntryNumber}؟`)) return;
    deleteMutation.mutate({ id: savedEntryId });
  }, [savedEntryId, savedEntryNumber, deleteMutation]);

  const [printing, setPrinting] = useState(false);
  const printPlain = useCallback(() => {
    const root = document.getElementById("je-print-root") ?? document.createElement("div");
    root.id = "je-print-root";
    root.innerHTML = `
      <div style="display:flex;justify-content:space-between;margin-bottom:12px">
        <div><strong style="font-size:14px">${titleMap[voucherType] ?? "سند قيد"}</strong></div>
        <div style="font-size:11px;color:#555">
          ${savedEntryNumber ? `رقم القيد: <strong>${savedEntryNumber}</strong> &nbsp;&nbsp;` : ""}
          التاريخ: <strong>${entryDate}</strong>
        </div>
      </div>
      ${description ? `<div style="margin-bottom:8px;font-size:11px">البيان: <strong>${description}</strong></div>` : ""}
      <table>
        <thead><tr><th>#</th><th>الحساب</th><th>البيان</th><th>مدين</th><th>دائن</th></tr></thead>
        <tbody>
          ${lines.filter(l => l.accountId).map((l, i) => `
            <tr>
              <td style="text-align:center">${i + 1}</td>
              <td>${l.accountName}</td>
              <td>${l.description}</td>
              <td style="text-align:center">${parseFloat(l.debit||"0")>0 ? fmtAmount(l.debit) : ""}</td>
              <td style="text-align:center">${parseFloat(l.credit||"0")>0 ? fmtAmount(l.credit) : ""}</td>
            </tr>`).join("")}
          <tr style="background:#f5f5f5;font-weight:bold">
            <td colspan="3" style="text-align:right">الإجمالي</td>
            <td style="text-align:center">${fmtAmount(totalDebit)}</td>
            <td style="text-align:center">${fmtAmount(totalCredit)}</td>
          </tr>
        </tbody>
      </table>`;
    if (!root.parentElement) document.body.appendChild(root);
    window.print();
    setTimeout(() => root.remove(), 500);
  }, [lines, description, entryDate, savedEntryNumber, totalDebit, totalCredit, voucherType, titleMap]);
  // A saved entry prints in the library's design, when one is chosen for entries.
  const handlePrint = useCallback(() => { if (savedEntryId) setPrinting(true); else printPlain(); }, [savedEntryId, printPlain]);

  // ── F2 / Ctrl+K / Ctrl+S / Ctrl+D / Ctrl+P / F3 ──────────────────────────
  useEffect(() => {
    const handler = (e: globalThis.KeyboardEvent) => {
      // F3, F10, Ctrl+D, Ctrl+K and Ctrl+P are the command bar's.
      if (e.key === "F2") { e.preventDefault(); setPickerTarget(selectedLineIdx); setShowPicker(true); }
      if (e.ctrlKey && e.code === "KeyS") { e.preventDefault(); handleSave(); }
      // A box of a line did it already; elsewhere it goes above the marked line.
      if (e.ctrlKey && e.key === "Insert" && !e.defaultPrevented) { e.preventDefault(); insertAbove(selectedLineIdx); }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [selectedLineIdx, handleSave, handleDuplicate, handlePrint, handleNew, confirmIfDirty, insertAbove]);

  // ── Account select ─────────────────────────────────────────────────────────
  const handleAccountSelect = useCallback((lineIdx: number, id: string, name: string, nature: string) => {
    // Its tax line follows: purchases and expenses take different input-tax accounts.
    setLines(prev => withTaxes(prev.map((l, i) => i === lineIdx ? { ...l, accountId: id, accountName: name, nature } : l)));
    setRecentIds(getRecentIds());
    setTimeout(() => (navKeysRef.current[0] ? cellRefs.current.get(`${lineIdx}-${navKeysRef.current[0]}`) : undefined)?.focus(), 50);
  }, [withTaxes]);

  // ── Cell keyboard navigation ───────────────────────────────────────────────
  const handleCellKeyDown = useCallback((e: KeyboardEvent<HTMLInputElement>, rowIdx: number, col: JCol) => {
    if (e.ctrlKey && e.code === "KeyC") {
      e.preventDefault(); setCopiedLine({ ...lines[rowIdx] }); toast.info(`نسخ السطر ${rowIdx + 1}`); return;
    }
    if (e.ctrlKey && e.code === "KeyV") {
      e.preventDefault();
      if (linesLocked) { toast.warning(lockedWhy); return; }
      if (!copiedLine) { toast.warning("لا يوجد سطر منسوخ"); return; }
      setLines(prev => { const u = [...prev]; u.splice(rowIdx + 1, 0, { ...copiedLine, key: newLineKey(), taxOf: "" }); return withTaxes(u); });
      setTimeout(() => accountRefs.current.get(rowIdx + 1)?.focus(), 50); return;
    }
    if (e.ctrlKey && e.key === "Insert") { e.preventDefault(); insertAbove(rowIdx); return; }
    if (e.ctrlKey && e.key === "Delete") {
      e.preventDefault();
      if (lines.length > 1) { removeLine(rowIdx); setSelectedLineIdx(Math.max(0, rowIdx - 1)); }
      return;
    }
    // ↑ and ↓: the same box in the line above or below (the account box keeps its arrows for its list).
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && col !== "account" && !e.ctrlKey && !e.altKey) {
      const to = rowIdx + (e.key === "ArrowUp" ? -1 : 1);
      const box = to >= 0 && to < lines.length ? cellRefs.current.get(`${to}-${col}`) : undefined;
      if (box) { e.preventDefault(); setSelectedLineIdx(to); box.focus(); box.select?.(); }
      return;
    }
    // Tab and Enter: the account, then the typed columns in the order they show.
    const at = col === "account" ? -1 : navKeys.indexOf(col);
    if ((e.key === "Tab" && !e.shiftKey) || e.key === "Enter") {
      e.preventDefault();
      const next = navKeys[at + 1];
      if (next) {
        cellRefs.current.get(`${rowIdx}-${next}`)?.focus();
      } else {
        const nextRow = rowIdx + 1;
        if (nextRow < lines.length) {
          setSelectedLineIdx(nextRow); accountRefs.current.get(nextRow)?.focus();
        } else {
          addLine(); setTimeout(() => { setSelectedLineIdx(nextRow); accountRefs.current.get(nextRow)?.focus(); }, 50);
        }
      }
      return;
    }
    if (e.key === "Tab" && e.shiftKey) {
      e.preventDefault();
      if (at > 0) cellRefs.current.get(`${rowIdx}-${navKeys[at - 1]}`)?.focus();
      else if (at === 0) accountRefs.current.get(rowIdx)?.focus();
      else if (rowIdx > 0) {
        setSelectedLineIdx(rowIdx - 1);
        const last = navKeys[navKeys.length - 1];
        (last ? cellRefs.current.get(`${rowIdx - 1}-${last}`) : accountRefs.current.get(rowIdx - 1))?.focus();
      }
    }
  }, [lines, copiedLine, addLine, navKeys, removeLine, withTaxes, insertAbove, linesLocked, lockedWhy]);

  // ── Status badge ───────────────────────────────────────────────────────────
  const statusBadge = useMemo(() => {
    const map: Record<string, { label: string; cls: string }> = {
      new:       { label: "جديد",      cls: "bg-sky-50 text-sky-600 border-sky-200" },
      draft:     { label: "مسودة",     cls: "bg-amber-50 text-amber-600 border-amber-200" },
      unposted:  { label: "غير مرحّل", cls: "bg-orange-50 text-orange-700 border-orange-200" },
      posted:    { label: "مرحّل",     cls: "bg-emerald-50 text-emerald-600 border-emerald-200" },
      cancelled: { label: "ملغي",      cls: "bg-rose-50 text-rose-600 border-rose-200" },
    };
    const s = map[entryStatus] ?? map.new;
    const row = journalListQuery.data?.find(e => e.id === savedEntryId);
    if (entryStatus === "unposted" && row?.approval) return <PostedState posted={false} approval={row.approval} reason={row.approvalReason} />;
    return <span className={`text-[10px] px-2 py-0.5 rounded-full border font-medium ${s.cls}`}>{s.label}</span>;
  }, [entryStatus, journalListQuery.data, savedEntryId]);

  // ── Dirty tracking + save registration ────────────────────────────────────
  handleSaveRef.current = handleSave;
  handleSaveDraftRef.current = handleSaveDraft;

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (justLoadedRef.current) { justLoadedRef.current = false; return; }
    setIsDirty(true);
  }, [lines, description, entryDate, basedOn]);

  useEffect(() => {
    registerSave(() =>
      new Promise<boolean>(resolve => {
        saveResolveRef.current = resolve;
        handleSaveRef.current();
        setTimeout(() => {
          if (saveResolveRef.current) { saveResolveRef.current(false); saveResolveRef.current = null; }
        }, 10000);
      })
    );
    registerDraftSave(() =>
      new Promise<boolean>(resolve => {
        saveResolveRef.current = resolve;
        handleSaveDraftRef.current();
        setTimeout(() => {
          if (saveResolveRef.current) { saveResolveRef.current(false); saveResolveRef.current = null; }
        }, 10000);
      })
    );
    return () => { registerSave(null); registerDraftSave(null); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerSave, registerDraftSave]);

  // ─────────────────────────────────────────────────────────────────────────
  // An entry asked for as the window opens, once the list is known.
  const openedRef = useRef(false);
  useEffect(() => { if (openedRef.current || !openEntryId || !navList.length) return; const at = navList.findIndex(e => e.id === openEntryId); if (at >= 0) { openedRef.current = true; navigateTo(at); } }, [openEntryId, navList, navigateTo]);
  const close = () => confirmIfDirty(() => (onClose ? onClose() : onNavigateTo?.("journal-list")));
  const navTo = (idx: number) => { if (isJournalEmpty()) navigateTo(idx); else recordNavigation.requestTransition(() => navigateTo(idx)); };
  const locked = entryStatus === "posted" || entryStatus === "cancelled";
  const [toolWindow, setToolWindow] = useState<"related" | "activity" | null>(null);
  const actions: ToolbarActionMap = {
    save: { stateEnabled: balanced && !locked && !createMutation.isPending, loading: createMutation.isPending, disabledReason: locked ? "القيد مرحّل: فك الترحيل أولًا" : "القيد غير متوازن", onClick: () => { handleSave(); } },
    draft: { stateEnabled: !locked, disabledReason: "القيد مرحّل", onClick: () => { handleSaveDraft(); } },
    new: { onClick: () => confirmIfDirty(handleNew) },
    duplicate: { stateEnabled: !!savedEntryId, disabledReason: "لم يُحفظ القيد بعد", onClick: () => { handleDuplicate(); } },
    delete: { stateEnabled: !!savedEntryId && !locked, disabledReason: entryStatus === "posted" ? "فك الترحيل أولًا" : "لم يُحفظ القيد بعد", onClick: () => { handleDelete(); } },
    first: { stateEnabled: navList.length > 0 && navIdx !== 0, disabledReason: "هذا أول قيد", onClick: () => navTo(0) },
    previous: { stateEnabled: navList.length > 0 && navIdx !== 0, disabledReason: "هذا أول قيد", onClick: () => navTo(navIdx <= 0 ? navList.length - 1 : navIdx - 1) },
    next: { stateEnabled: navList.length > 0 && navIdx !== navList.length - 1, disabledReason: "هذا آخر قيد", onClick: () => navTo(navIdx === -1 ? 0 : navIdx + 1) },
    last: { stateEnabled: navList.length > 0 && navIdx !== navList.length - 1, disabledReason: "هذا آخر قيد", onClick: () => navTo(navList.length - 1) },
    approve: { stateEnabled: entryStatus === "unposted" && !isDirty && !postMutation.isPending, disabledReason: isDirty ? "احفظ التعديلات أولًا" : "القيد ليس جاهزًا للترحيل", onClick: () => { if (savedEntryId) postMutation.mutate({ id: savedEntryId }); } },
    cancel: { stateEnabled: entryStatus === "posted" && entryType !== "auto" && !unpostMutation.isPending, disabledReason: entryType === "auto" ? "قيد مستند: يُفك ترحيله مع مستنده" : "القيد غير مرحّل", onClick: () => { if (savedEntryId && confirm(`فك ترحيل القيد ${savedEntryNumber}؟`)) unpostMutation.mutate({ id: savedEntryId }); } },
    preview: { onClick: () => { handlePrint(); } },
    print: { onClick: () => { handlePrint(); } },
    exit: { onClick: close },
  };
  // The bar's tools, as on every document.
  const unsaved = "لم يُحفظ القيد بعد";
  const tools = [
    { id: "reverse", label: "عكس القيد", enabled: !!savedEntryId, disabledReason: unsaved, onClick: () => { handleReverse(); } },
    { id: "post", label: "ترحيل القيد", enabled: !!actions.approve?.stateEnabled, disabledReason: actions.approve?.disabledReason, onClick: actions.approve?.onClick },
    { id: "unpost", label: "إلغاء ترحيل القيد", enabled: !!actions.cancel?.stateEnabled, disabledReason: actions.cancel?.disabledReason, onClick: actions.cancel?.onClick },
    { id: "suspend", label: "تعليق ترحيل القيد", enabled: false, disabledReason: "القيد يُرحَّل أو يُحفظ مسودة؛ لا تعليق له" },
    { id: "related", label: "مستندات مرتبطة", separatorBefore: true, enabled: !!savedEntryId, disabledReason: unsaved, onClick: () => setToolWindow("related") },
    { id: "activity", label: "نشاط المستخدمين", enabled: !!savedEntryId, disabledReason: unsaved, onClick: () => setToolWindow("activity") },
    { id: "attachments", label: "إرفاق المستندات", enabled: false, disabledReason: "المرفقات لم تُفعَّل بعد في البرنامج" },
  ];

  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent dir="rtl" showCloseButton={false} className="w-[75vw] min-w-[min(900px,calc(100vw-32px))] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border-border bg-card p-0 shadow-2xl sm:max-w-[calc(100vw-32px)]">
        <div className="flex h-[75vh] min-h-[min(520px,calc(100vh-40px))] flex-col">
          <DialogHeader className="shrink-0 border-b px-4 py-1.5 text-right">
            <div className="flex items-center justify-between gap-4">
              {/* A thin head: the icon, the entry and its number on one line. */}
              <div className="flex items-center gap-2">
                <BookText className="h-4 w-4 text-primary" aria-hidden />
                <DialogTitle className="text-base font-bold">{voucherType === "opening" ? "سند قيد افتتاحي" : "سند قيد"}{savedEntryNumber ? ` ${savedEntryNumber}` : ""}</DialogTitle>
                <span className="text-xs text-muted-foreground">{savedEntryId ? "تعديل القيد" : "قيد جديد"}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2">{statusBadge}<Button type="button" variant="ghost" size="icon" aria-label="إغلاق" className="h-7 w-7 text-muted-foreground hover:text-foreground" onClick={close}><X className="h-4 w-4" /></Button></div>
            </div>
          </DialogHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden px-5 py-4">
            <OwnershipBar table="entry" id={savedEntryId} />
      {toolWindow && savedEntryId && <EntryToolWindow kind={toolWindow} entryId={savedEntryId} entryNumber={savedEntryNumber} fromInvoice={FROM_INVOICE.includes(sourceDocType)}
        onClose={() => setToolWindow(null)}
        onOpen={row => {
          setToolWindow(null);
          if (row.documentType === "journal_entry" && row.documentId) { const at = navList.findIndex(e => e.id === row.documentId); if (at >= 0) navTo(at); return; }
          const page = SOURCE_DOC_PAGE[row.documentType]; if (page && onNavigateTo) onNavigateTo(page); else toast.info(`المستند: ${row.documentNumber ?? row.documentId ?? ""}`);
        }} />}
      {printing && savedEntryId && <DocumentPrintWindow doc={{ kind: "journal", id: savedEntryId }} onClose={() => setPrinting(false)} fallback={<PlainPrint print={printPlain} onDone={() => setPrinting(false)} />} />}

      {/* ── Header Fields ── */}
      <Card data-ui="card" className="shrink-0 gap-0 overflow-hidden rounded-2xl border border-border !bg-muted/20 py-0 shadow-none">
        <CardContent className="space-y-2 px-4 py-3">
          {/* Row 1: قيد #, تاريخ التحرير, بناء على and its number — one row */}
          <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
          {(() => {
            const selBook = jeBooks.find(j => j.id === jeJournalId);
            const nextSerial = savedEntryNumber || (selBook
              ? `${selBook.numberPrefix}${selBook.includeYear ? `${new Date().getFullYear()}-` : ""}${String((selBook.currentSeq ?? 0) + (selBook.increment ?? 1)).padStart(selBook.numDigits ?? 4, '0')}`
              : nextNumberQuery.data || "...");
            return (
              <div className="contents">
                <div className="flex items-center gap-2">
                  <Label className="w-14 shrink-0 text-xs text-muted-foreground">قيد #</Label>
                  <Select value={jeJournalId ? jeJournalId.toString() : "none"} onValueChange={v => setJeJournalId(v === "none" ? null : parseInt(v))} disabled={entryType === "auto" || (entryStatus !== "new" && entryStatus !== "draft")}>
                    <SelectTrigger className="h-7 w-48 text-xs font-mono" title={jeJournalId && selBook ? `${nextSerial} — ${selBook.code} ${selBook.name}` : undefined}>
                      {jeJournalId && selBook
                        ? <span className="truncate font-mono text-xs">{nextSerial} — {selBook.code} {selBook.name}</span>
                        : <span className="text-muted-foreground text-xs">اختر الدفتر...</span>
                      }
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">— اختر الدفتر —</SelectItem>
                      {jeBooks.map(j => (
                        <SelectItem key={j.id} value={j.id.toString()}>
                          <span className="font-mono text-xs text-muted-foreground ml-2">{j.code}</span> {j.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2">
                  <Label className="shrink-0 text-xs text-muted-foreground">تاريخ التحرير</Label>
                  <DateSegmentInput value={entryDate} onChange={setEntryDate} standalone className="h-7 text-xs" disabled={entryType === "auto"} />
                </div>
              </div>
            );
          })()}

          {/* Row 3: بناء على, its type and its number */}
          <div className="contents">
          <div className="flex min-w-[320px] flex-1 items-center gap-2">
            <Label className="shrink-0 text-xs text-muted-foreground">بناء على</Label>
            <div className="w-44 shrink-0">
              {entryType === "auto"
                ? <Input value={SOURCE_DOC_LABELS[sourceDocType] ?? RELATED_DOC_NAMES[sourceDocType] ?? sourceDocType} readOnly className="h-7 text-xs bg-amber-50/40 border-amber-200/60 text-amber-800" />
                : <Select value={basedOnDocType || "none"} onValueChange={v => setBasedOnDocType(v === "none" ? "" : v)}>
                    <SelectTrigger className="h-7 text-xs w-full">
                      <SelectValue placeholder="نوع المستند..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">— بدون —</SelectItem>
                      <SelectItem value="sales_invoice">فاتورة مبيعات</SelectItem>
                      <SelectItem value="purchase_invoice">فاتورة مشتريات</SelectItem>
                      <SelectItem value="receipt_voucher">سند قبض</SelectItem>
                      <SelectItem value="payment_voucher">سند صرف</SelectItem>
                      <SelectItem value="journal_entry">سند قيد</SelectItem>
                      <SelectItem value="other">أخرى</SelectItem>
                    </SelectContent>
                  </Select>
              }
            </div>
            <div className="min-w-0 flex-1">
              {entryType === "auto"
                ? <button
                    onClick={() => {
                      const page = SOURCE_DOC_PAGE[sourceDocType];
                      if (page && onNavigateTo) { onNavigateTo(page); }
                      else if (savedEntryId && FROM_INVOICE.includes(sourceDocType)) setToolWindow("related");
                      else toast.info(`المستند: ${sourceDocNumber}`);
                    }}
                    className="h-7 w-full flex items-center gap-1.5 text-xs px-2 bg-amber-50/40 border border-amber-200/60 rounded-md text-amber-700 hover:bg-amber-100 hover:text-amber-800 transition-colors font-mono"
                    title="انقر لفتح المستند الأصلي"
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    {sourceDocNumber || "—"}
                  </button>
                : <Input value={basedOn} onChange={e => setBasedOn(e.target.value)} className="h-7 text-xs font-mono" placeholder="رقم المستند..." aria-label="رقم المستند" />
              }
            </div>
          </div>
          </div>
          </div>
          {/* Row 2: شرح, its own row */}
          <div className="flex items-center gap-2">
              <Label className="w-14 shrink-0 text-xs text-muted-foreground">شرح</Label>
              {entryType === "auto"
                ? <Input value={description} readOnly className="h-7 text-xs bg-muted/20" />
                : <Input value={description} onChange={e => setDescription(e.target.value)} className="h-7 text-xs" placeholder="وصف القيد..." />
              }
          </div>
        </CardContent>
      </Card>

      {/* ── Lines Table ── */}
      <AccountPickerDialog
        open={showPicker}
        onClose={() => setShowPicker(false)}
        accounts={(accountsQuery.data ?? []) as TJAcc[]}
        recentIds={recentIds}
        onSelect={(id, name, nature) => { handleAccountSelect(pickerTarget, id, name, nature); setShowPicker(false); }}
      />

      <Card data-ui="card" className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden rounded-2xl border border-border !bg-muted/20 py-0 shadow-none">
        <div className="min-h-[180px] flex-1 overflow-auto bg-white">
          <table data-slot="table" className="h-full w-full caption-bottom border-collapse text-[13px]">
            <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-20 [&_th]:bg-[var(--tone-EBE7DF)]">
              <TableRow className="bg-muted/30">
                <TableHead className="text-xs w-8 text-center">#</TableHead>
                {cols.visible.map(k => (
                  <TableHead key={k} {...columnDrag(cols, k)} style={columnWidth(cols, k)} className={`relative cursor-grab select-none text-xs active:cursor-grabbing ${JCOL_CLASS[k]}`}>
                    {JOURNAL_COLUMNS.find(c => c.key === k)?.label}
                    <ColumnResizer layout={cols} column={k} label={JOURNAL_COLUMNS.find(c => c.key === k)?.label ?? k} />
                  </TableHead>
                ))}
                <TableHead className="sticky left-0 z-10 w-8 bg-muted text-center"><ColumnChooser layout={cols} /></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody data-nav-internal="true">
              {lines.map((line, i) => {
                const hasDebit  = parseFloat(line.debit  || "0") > 0;
                const hasCredit = parseFloat(line.credit || "0") > 0;
                const isTax     = !!line.taxOf;
                const rowColor  = selectedLineIdx === i
                  ? "bg-primary/5 ring-1 ring-inset ring-primary/20"
                  : isTax     ? "bg-amber-50/50"
                  : hasDebit  ? "bg-sky-50/40 hover:bg-sky-50/60"
                  : hasCredit ? "bg-rose-50/30 hover:bg-rose-50/50"
                  : "hover:bg-muted/10";
                const typed = (k: JCol, value: string, onChange: (v: string) => void, extra: { className?: string; placeholder?: string; readOnly?: boolean; numeric?: boolean; ltr?: boolean } = {}) => extra.numeric ? (
                  <AmountInput value={value} onChange={onChange} readOnly={extra.readOnly} placeholder={extra.placeholder}
                    inputRef={el => { if (el) cellRefs.current.set(`${i}-${k}`, el); else cellRefs.current.delete(`${i}-${k}`); }}
                    ariaLabel={`${JOURNAL_COLUMNS.find(c => c.key === k)?.label} — السطر ${i + 1}`}
                    onFocus={() => setSelectedLineIdx(i)} onKeyDown={e => handleCellKeyDown(e, i, k)}
                    className={`h-7 text-xs ${extra.readOnly ? "bg-muted/40 text-muted-foreground" : `font-medium ${ENTRY_TEXT}`} ${extra.className ?? ""}`} />
                ) : (
                  <Input
                    ref={el => { if (el) cellRefs.current.set(`${i}-${k}`, el); else cellRefs.current.delete(`${i}-${k}`); }}
                    value={value} readOnly={extra.readOnly} aria-label={`${JOURNAL_COLUMNS.find(c => c.key === k)?.label} — السطر ${i + 1}`}
                    type={extra.numeric ? "number" : "text"} min={extra.numeric ? 0 : undefined} dir={extra.ltr ? "ltr" : undefined}
                    onChange={e => { if (!extra.readOnly) onChange(e.target.value); }}
                    onFocus={e => { setSelectedLineIdx(i); if (extra.numeric) e.target.select(); }}
                    onKeyDown={e => handleCellKeyDown(e, i, k)}
                    className={`h-7 text-xs ${extra.readOnly ? "bg-muted/40 text-muted-foreground" : ENTRY_TEXT} ${extra.className ?? ""}`} placeholder={extra.placeholder}
                  />
                );
                const cell = (k: JCol) => {
                  switch (k) {
                    case "account": {
                      const lockedTo = isTax ? (() => { const base = lines.find(b => b.key === line.taxOf); const tax = base && lineTaxes.find(t => String(t.id) === base.taxId); return tax && base ? taxAccountOf(tax, parseFloat(base.debit) > 0, base.accountId) : undefined; })() : undefined;
                      if (lockedTo) return <div title="حساب الضريبة من تعريفها" className={`flex h-7 items-center truncate rounded-md border border-amber-200 bg-amber-50/60 px-2 text-xs font-medium ${ENTRY_TEXT}`}>{lockedTo.code} — {lockedTo.name}</div>;
                      return (
                      <SmartAccountInput
                        accounts={(accountsQuery.data ?? []) as TJAcc[]}
                        selectedId={line.accountId}
                        recentIds={recentIds}
                        onSelect={(id, name, nature) => handleAccountSelect(i, id, name, nature)}
                        onOpenPicker={() => { setPickerTarget(i); setShowPicker(true); }}
                        onFocusCb={() => setSelectedLineIdx(i)}
                        externalKeyDown={e => handleCellKeyDown(e as any, i, "account")}
                        inputRef={el => { if (el) accountRefs.current.set(i, el); else accountRefs.current.delete(i); }}
                      />
                    ); }
                    case "description": return typed(k, line.description, v => updateLine(i, "description", v), { placeholder: "البيان..." });
                    case "debit": return typed(k, line.debit, v => setAmount(i, "debit", v), { numeric: true, readOnly: isTax, className: "text-center bg-sky-50/30 focus:bg-white" });
                    case "credit": return typed(k, line.credit, v => setAmount(i, "credit", v), { numeric: true, readOnly: isTax, className: "text-center bg-rose-50/30 focus:bg-white" });
                    case "tax": return isTax
                      ? <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700">سطر ضريبة</span>
                      : (
                        <Select value={line.taxId || "none"} onValueChange={v => setLineTax(i, v === "none" ? "" : v)}>
                          <SelectTrigger className="h-7 text-xs" aria-label={`VAT — السطر ${i + 1}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">—</SelectItem>
                            {lineTaxes.map(t => <SelectItem key={t.id} value={String(t.id)} title={t.name}><bdi dir="ltr">{Number(t.value)}%</bdi></SelectItem>)}
                          </SelectContent>
                        </Select>
                      );
                    case "currency": return (
                      <Select value={line.currency} onValueChange={v => updateLine(i, "currency", v)}>
                        <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="SAR">SAR</SelectItem>
                          <SelectItem value="USD">USD</SelectItem>
                          <SelectItem value="EUR">EUR</SelectItem>
                          <SelectItem value="AED">AED</SelectItem>
                        </SelectContent>
                      </Select>
                    );
                    case "costCenter": return (
                      <Select value={line.costCenterId} onValueChange={v => updateLine(i, "costCenterId", v)}>
                        <SelectTrigger className="h-7 text-xs"><SelectValue placeholder="مركز..." /></SelectTrigger>
                        <SelectContent>
                          {/* Only branch centres are posted to; a root or general centre gathers others. */}
                          {costCentersQuery.data?.filter(c => c.centerType === "branch").map(c => (
                            <SelectItem key={c.id} value={c.id.toString()}>{c.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    );
                    case "analytic": return (
                      <Select value={line.analyticCodeId || "none"} onValueChange={v => setLineAnalytic(i, v === "none" ? "" : v)} disabled={isTax}>
                        <SelectTrigger className="h-7 text-xs" aria-label={`الكود التحليلي — السطر ${i + 1}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">—</SelectItem>
                          {usableCodes.map(c => <SelectItem key={c.id} value={String(c.id)}>{c.code} - {c.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    );
                    case "transferRelation": return typed(k, line.transferRelation, v => updateLine(i, "transferRelation", v), { placeholder: "علاقة..." });
                    case "supplierTaxNumber": return typed(k, line.supplierTaxNumber, v => updateLine(i, "supplierTaxNumber", v.replace(/\s/g, "").slice(0, 30)), { readOnly: isTax, ltr: true, placeholder: "الرقم الضريبي" });
                    case "supplierInvoiceNumber": return typed(k, line.supplierInvoiceNumber, v => updateLine(i, "supplierInvoiceNumber", v.slice(0, 100)), { readOnly: isTax, ltr: true, placeholder: "رقم الفاتورة" });
                    case "supplierInvoiceDate": return <DateSegmentInput value={line.supplierInvoiceDate} onChange={v => updateLine(i, "supplierInvoiceDate", v)} standalone className="h-7 text-xs" disabled={isTax} />;
                  }
                };
                return (
                  <TableRow key={line.key} className={rowColor} onClick={() => setSelectedLineIdx(i)}>
                    <TableCell
                      role="rowheader" tabIndex={0} aria-selected={selectedLineIdx === i} aria-label={`السطر ${i + 1}${selectedLineIdx === i ? "، محدد" : ""}`}
                      title="انقر لتحديد السطر، ثم Ctrl+Insert أو «إدراج سطر» لإضافة سطر فوقه"
                      onClick={e => { e.stopPropagation(); setSelectedLineIdx(i); (e.currentTarget as HTMLElement).focus(); }}
                      onKeyDown={e => { if (e.key === "Insert" || (e.ctrlKey && e.key === "Insert")) { e.preventDefault(); insertAbove(i); } else if (e.ctrlKey && e.key === "Delete" && lines.length > 1) { e.preventDefault(); removeLine(i); } }}
                      className={`cursor-pointer select-none text-center text-xs outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${selectedLineIdx === i ? "bg-primary/15 font-bold text-primary" : "bg-muted text-muted-foreground hover:bg-muted/70"}`}>
                      <span className="inline-flex items-center gap-0.5">{selectedLineIdx === i && <span aria-hidden>◀</span>}{i + 1}</span>
                    </TableCell>
                    {cols.visible.map(k => <TableCell key={k} className={k === "account" ? "min-w-[220px] py-1" : undefined}>{cell(k)}</TableCell>)}
                    <TableCell className="sticky left-0 z-10 bg-card">
                      {lines.length > 1 && !linesLocked && (
                        <button type="button" aria-label={`حذف السطر ${i + 1}`} onClick={() => removeLine(i)}
                          className="text-muted-foreground hover:text-destructive p-1"><X className="w-3 h-3" /></button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {/* The free height goes here: the sheet keeps room for about five lines; the totals are in the boxes under it. */}
              <TableRow aria-hidden className="h-full border-0 hover:bg-transparent"><TableCell className="bg-muted p-0" /><TableCell colSpan={cols.visible.length + 1} className="p-0" /></TableRow>
            </TableBody>
          </table>
        </div>

        {/* Footer */}
        {/* Under the lines: the line buttons, and the totals in their boxes, on one row. */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-border px-3 py-2">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={addLine} disabled={linesLocked} title={linesLocked ? lockedWhy : undefined}>
              <Plus className="w-3 h-3" /> إضافة سطر
            </Button>
            <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => insertAbove(selectedLineIdx)} disabled={linesLocked} title={linesLocked ? lockedWhy : "سطر فارغ فوق السطر المحدد (Ctrl+Insert)"}>
              <Plus className="w-3 h-3" /> إدراج سطر فوق {selectedLineIdx + 1}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2" role="group" aria-label="إجماليات القيد">
            {([
              ["إجمالي مدين", fmtAmount(totalDebit), "text-sky-700"],
              ["إجمالي دائن", fmtAmount(totalCredit), "text-rose-700"],
              ["الفرق", fmtAmount(diff), diff < 0.001 ? "text-emerald-600" : "text-rose-600"],
            ] as const).map(([label, value, tone]) => (
              <label key={label} className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">{label}</span>
                <output dir="ltr" className={`flex h-7 w-36 items-center justify-end rounded-md border border-input bg-white px-2 text-sm font-bold ${tone}`}>{value}</output>
              </label>
            ))}
          </div>
        </div>
      </Card>
          </div>
          <div className="shrink-0 overflow-x-auto border-t bg-muted/30 px-2 py-1.5"><UnifiedBottomToolbar compact actions={actions} tools={tools} activeAction={createMutation.isPending ? "save" : undefined} /></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}


function PlainPrint({ print, onDone }: { print: () => void; onDone: () => void }) {
  useEffect(() => { print(); onDone(); }, []);
  return null;
}

// ─── VoucherPrintModal ─────────────────────────────────────────────────────────
interface VoucherPrintData {
  id: number;
  voucherNumber: string;
  voucherDate: string | Date;
  party: string;
  amount: string | number;
  paymentMethod: string;
  description?: string;
  notes?: string;
  voucherType: "receipt" | "payment";
}
function VoucherPrintModal({ data, docType, onClose }: {
  data: VoucherPrintData;
  docType: "receipt_voucher" | "payment_voucher";
  onClose: () => void;
}) {
  const templateQuery = trpc.documentTemplates.getDefault.useQuery({ docType });
  const templateCfg = (() => {
    try {
      const raw = templateQuery.data?.layoutJson;
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed.type === "config_v1" ? parsed : null;
    } catch { return null; }
  })();
  const { data: org } = trpc.orgs.currentOrg.useQuery();
  const stamp = usePrintStamp(docType === "receipt_voucher" ? "payment_in" : "payment_out");
  const html = buildVoucherHtml(data, org?.name, templateCfg, stamp.chosen);
  usePrintStraight({ html, kind: "accounts", name: data.voucherNumber }, templateQuery.isFetched && !!org && stamp.ready, onClose);
  return (
    <div className="fixed inset-0 z-50 flex flex-col" dir="rtl">
      <div className="flex items-center gap-3 px-6 py-3 shrink-0 shadow-md"
        style={{ background: templateCfg?.primaryColor ?? (docType === "receipt_voucher" ? "#16A34A" : "#DC2626") }}>
        <Printer className="w-5 h-5 text-white/80" />
        <span className="text-white font-bold text-base flex-1">
          معاينة الطباعة — {docType === "receipt_voucher" ? "سند قبض" : "سند صرف"} {data.voucherNumber}
        </span>
        <div className="flex gap-4 text-sm text-white">{stamp.choices}</div>
        <Button size="sm"
          onClick={() => void printOut({ html, kind: "accounts", name: data.voucherNumber })}
          className="bg-white hover:bg-gray-100 h-8 px-4 text-sm font-bold gap-1"
          style={{ color: templateCfg?.primaryColor ?? "#16A34A" }}>
          <Printer className="w-4 h-4" />طباعة / PDF
        </Button>
        <button onClick={onClose} className="text-white/70 hover:text-white transition-colors">
          <X className="w-5 h-5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto bg-background flex items-start justify-center py-6">
        <iframe srcDoc={html} className="bg-white shadow-2xl"
          style={{ width: 900, minHeight: 700, border: "none", boxShadow: "0 4px 32px rgba(0,0,0,0.3)" }}
          title="معاينة السند" />
      </div>
    </div>
  );
}

// ─── Shared by receipt and payment vouchers ───────────────────────────────────
const PAYMENT_LABELS: Record<string, string> = { cash: "نقدي", check: "شيك", bank: "تحويل بنكي", credit: "آجل", other: "بطاقة / أخرى" };

function VoucherPostingButtons({ voucher, router, onChanged, onEdit }: {
  voucher: { id: number; voucherNumber: string; isPosted: boolean; approval?: string | null };
  router: typeof trpc.receiptVouchers | typeof trpc.paymentVouchers;
  onChanged: () => void;
  onEdit: () => void;
}) {
  const done = (message: string) => ({
    onSuccess: () => { toast.success(message); },
    onError: (e: { message: string }) => { toast.error(e.message, { duration: 10000 }); },
    onSettled: onChanged,
  });
  const post = router.post.useMutation(done("تم ترحيل السند"));
  const unpost = router.unpost.useMutation(done("تم فك ترحيل السند"));
  const remove = router.delete.useMutation(done("تم حذف السند"));
  const busy = post.isPending || unpost.isPending || remove.isPending;
  const button = (label: string, onClick: () => void) => (
    <Button variant="outline" size="sm" className="h-6 text-xs ml-1" disabled={busy} onClick={onClick}>{label}</Button>
  );
  if (voucher.isPosted) return button("فك الترحيل", () => { if (confirm(`فك ترحيل السند ${voucher.voucherNumber}؟`)) unpost.mutate({ id: voucher.id }); });
  return <>
    {!voucher.approval && button("ترحيل", () => post.mutate({ id: voucher.id }))}
    {button("تعديل", onEdit)}
    {button("حذف", () => { if (confirm(`حذف السند ${voucher.voucherNumber}؟`)) remove.mutate({ id: voucher.id }); })}
  </>;
}

/** A saved voucher back in its form. */
const voucherForm = (v: {
  voucherDate: string | Date; amount: string | null; paymentMethod: string | null; bankAccount: string | null; checkNumber: string | null; description: string | null;
  accountId: number | null; contraAccountId: number | null; notes: string | null; journalId: number | null; customerId: number | null; supplierId: number | null;
}) => ({
  voucherDate: new Date(v.voucherDate).toLocaleDateString("en-CA"), amount: String(Number(v.amount ?? 0)), paymentMethod: (v.paymentMethod ?? "cash") as "cash",
  bankAccount: v.bankAccount ?? "", checkNumber: v.checkNumber ?? "", description: v.description ?? "", notes: v.notes ?? "",
  accountId: String(v.accountId ?? ""), contraAccountId: String(v.contraAccountId ?? ""), journalId: String(v.journalId ?? ""),
  party: v.customerId ? `customer:${v.customerId}` : v.supplierId ? `supplier:${v.supplierId}` : "",
});

/** "customer:5" or "supplier:3"; empty when the name is only typed. */
const voucherParty = (party: string) => {
  const [kind, id] = party.split(":");
  return kind === "customer" ? { customerId: Number(id) } : kind === "supplier" ? { supplierId: Number(id) } : {};
};

type PartyKind = "" | "customer" | "supplier" | "employee" | "asset";
const PARTY_KINDS: Array<[PartyKind, string]> = [["customer", "عميل"], ["supplier", "مورد"], ["employee", "موظف"], ["asset", "أصل ثابت"], ["", "جهة أخرى"]];

/**
 * Paid to or received from: a customer, a supplier, an employee or a fixed asset, chosen from its
 * file, whose own account becomes the voucher's other side; or any other party, typed by name.
 */
function VoucherPartyInput({ name, party, placeholder, accountId, onChange }: { name: string; party: string; placeholder: string; accountId?: string; onChange: (party: string, name: string, accountId?: string) => void }) {
  const owners = useOwners();
  // A saved voucher to an employee names its account only: the account tells whose it is.
  const known = party || (() => { const o = accountId ? owners.get(Number(accountId)) : undefined; return o?.kind === "employee" ? "employee:" + o.partyId : ""; })();
  const [kindTyped, setKind] = useState<PartyKind | null>(null);
  const kind = kindTyped ?? ((known.split(":")[0] || (name ? "" : "customer")) as PartyKind);
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const { data: suppliers = [] } = trpc.suppliers.list.useQuery();
  const { data: staff = [] } = trpc.hr.employees.useQuery({}, { enabled: kind === "employee" });
  const { data: assets = [] } = trpc.fixedAssets.list.useQuery({}, { enabled: kind === "asset" });
  const { data: groups = [] } = trpc.fixedAssets.groups.useQuery(undefined, { enabled: kind === "asset" });
  const utils = trpc.useUtils();
  const files: Array<{ id: number; label: string }> = kind === "customer" ? customers.map(c => ({ id: c.id, label: `${c.code ? c.code + " - " : ""}${c.name}` }))
    : kind === "supplier" ? (suppliers as Array<{ id: number; code: string | null; name: string }>).map(x => ({ id: x.id, label: `${x.code ? x.code + " - " : ""}${x.name}` }))
    : kind === "employee" ? staff.filter(e => e.status === "active").map(e => ({ id: e.id, label: `${e.code} - ${e.name}` }))
    : kind === "asset" ? assets.filter(x => !x.disposedOn).map(x => ({ id: x.id, label: `${x.code} - ${x.name}` })) : [];
  const ownerOf = (k: PartyKind, id: number) => [...owners.values()].find(o => o.kind === k && o.partyId === id);
  const choose = async (value: string) => {
    if (!value) return onChange("", "", undefined);
    const id = Number(value); const label = files.find(x => x.id === id)?.label.replace(/^.*? - /, "") ?? "";
    if (kind === "asset") {
      // The asset's cost account: its own, or the nearest group's up the tree.
      const asset = await utils.fixedAssets.get.fetch({ id }); let account = asset.assetAccountId;
      for (let g = groups.find(x => x.id === asset.groupId); !account && g; g = groups.find(x => x.id === g!.parentId)) account = g.assetAccountId;
      return onChange(`asset:${id}`, label, account ? String(account) : undefined);
    }
    const own = ownerOf(kind, id);
    if (!own) toast.warning(`ليس لـ${label} حساب في الدليل: افتحه من ملفه أو من «حسابات الملفات»، أو اختر الحساب يدويًا`);
    onChange(`${kind}:${id}`, label, own ? String(own.accountId) : undefined);
  };
  const current = known.split(":")[0] === kind ? known.split(":")[1] ?? "" : "";
  return (
    <div className="flex gap-1.5">
      <select className="h-8 w-24 shrink-0 rounded-md border border-input bg-background px-1.5 text-xs" aria-label="نوع الجهة" value={kind} onChange={e => { setKind(e.target.value as PartyKind); onChange("", "", undefined); }}>
        {PARTY_KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      {kind ? (
        <select className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs" aria-label="الجهة" value={current} onChange={e => void choose(e.target.value)}>
          <option value="">اختر...</option>
          {files.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
      ) : <Input value={name} onChange={e => onChange("", e.target.value)} className="h-8 min-w-0 flex-1 text-xs" placeholder={placeholder} />}
    </div>
  );
}

/** The voucher's account: typed by code (with or without its dash) or name, F2 for the full search. */
function VoucherAccountInput({ accounts, value, onChange }: { accounts: TJAcc[]; value: string; onChange: (id: string) => void }) {
  const [picker, setPicker] = useState(false);
  return (
    <>
      <SmartAccountInput accounts={accounts} selectedId={value} onSelect={id => onChange(id)} recentIds={getRecentIds()} onOpenPicker={() => setPicker(true)} />
      <AccountPickerDialog open={picker} onClose={() => setPicker(false)} accounts={accounts} recentIds={getRecentIds()} onSelect={id => onChange(id)} />
    </>
  );
}

function VoucherBookSelect({ docType, value, onChange, bare }: { docType: "receipt_voucher" | "payment_voucher"; value: string; onChange: (value: string) => void; /** Just the list, without its label. */ bare?: boolean }) {
  const { data: books = [] } = trpc.documentJournals.list.useQuery({ docType });
  if (!books.length) return bare ? <span className="text-xs text-muted-foreground">يُرقَّم تلقائيًا</span> : null;
  if (bare) return (
    <select aria-label="الدفتر" className="h-8 w-full rounded-[3px] border border-[#cfcfcf] bg-white px-3 text-xs" value={value} onChange={e => onChange(e.target.value)}>
      <option value="">… اختر الدفتر (ترقيم عام)</option>
      {books.map(b => <option key={b.id} value={b.id}>{b.code} {b.name}</option>)}
    </select>
  );
  return (
    <label className="block text-xs">
      الدفتر
      <select className="mt-1 w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={value} onChange={e => onChange(e.target.value)}>
        <option value="">بدون دفتر (ترقيم عام)</option>
        {books.map(b => <option key={b.id} value={b.id}>{b.code} {b.name}</option>)}
      </select>
    </label>
  );
}

type VoucherMoney = { currency: string; exchangeRate: string };

/** The voucher's currency: its branch's, unless another is chosen. */
function VoucherCurrency({ docType, journalId, amount, value, onChange, keep }: {
  /** A saved voucher keeps its own currency and rate. */
  keep: boolean;
  docType: "receipt_voucher" | "payment_voucher"; journalId: string; amount: string; value: VoucherMoney; onChange: (value: VoucherMoney) => void;
}) {
  const { data: books = [] } = trpc.documentJournals.list.useQuery({ docType });
  const { data: currencies = [] } = trpc.currencies.list.useQuery();
  const base = currencies.find(c => c.isBase);
  const branch = books.find(b => String(b.id) === journalId)?.defaultCurrency ?? base?.code ?? "";
  const choose = (code: string) => {
    const currency = currencies.find(c => c.code === code);
    onChange({ currency: code, exchangeRate: currency && !currency.isBase ? String(Number(currency.exchangeRate)) : "" });
  };
  useEffect(() => { if (!keep && branch && currencies.length) choose(branch); }, [branch, currencies.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (currencies.length < 2) return null;
  const isForeign = value.currency !== "" && value.currency !== base?.code;
  return (
    <div className="grid grid-cols-3 gap-3 items-end">
      <label className="block text-xs">
        العملة
        <select className="mt-1 w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={value.currency} onChange={e => choose(e.target.value)}>
          {currencies.filter(c => c.isActive).map(c => <option key={c.id} value={c.code}>{c.nameAr}</option>)}
        </select>
      </label>
      {isForeign && <>
        <label className="block text-xs">
          سعر الصرف
          <Input type="number" min="0" step="0.000001" dir="ltr" className="mt-1 h-8 text-xs" value={value.exchangeRate} onChange={e => onChange({ ...value, exchangeRate: e.target.value })} />
        </label>
        <span className="text-xs text-muted-foreground pb-2">= {((Number(amount) || 0) * (Number(value.exchangeRate) || 0)).toLocaleString(undefined, { maximumFractionDigits: 2 })} {base?.nameAr}</span>
      </>}
    </div>
  );
}

// ─── Receipt Voucher (سند قبض) ────────────────────────────────────────────────
function ReceiptVoucherPage() {
  const { setDirty, registerSave } = useContext(DirtyCtx);
  const saveResolveRef = useRef<((ok: boolean) => void) | null>(null);
  const handleSaveRef  = useRef<() => void>(() => {});

  const accountsQuery = trpc.accounts.list.useQuery();
  const costCentersQuery = trpc.costCenters.list.useQuery();
  const listQuery = trpc.receiptVouchers.list.useQuery();
  const ownership = useOwnershipOf("receipt", (listQuery.data ?? []).map(r => r.id));
  const createMutation = trpc.receiptVouchers.create.useMutation({
    onSuccess: (data) => {
      if (data.postingError)
        toast.warning(`سند القبض ${data.voucherNumber} اتحفظ، لكن الترحيل لم يتم`, { description: data.postingError, duration: 10000 });
      else
        toast.success(`تم حفظ سند القبض ${data.voucherNumber}${data.isPosted ? ` وترحيله بالقيد ${data.autoPostedEntryNumber}` : ""}`);
      listQuery.refetch();
      setShowForm(false);
      setForm(p => ({ ...p, party: "", receivedFrom: "", amount: "", description: "", checkNumber: "", notes: "" }));
      setDirty(false);
      saveResolveRef.current?.(true);
      saveResolveRef.current = null;
    },
    onError: (e) => {
      toast.error(e.message);
      saveResolveRef.current?.(false);
      saveResolveRef.current = null;
    },
  });

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<{ id: number; number: string } | null>(null);
  const [printVoucher, setPrintVoucher] = useState<VoucherPrintData | null>(null);
  const [form, setForm] = useState({
    voucherDate: new Date().toISOString().split("T")[0],
    receivedFrom: "", amount: "", paymentMethod: "cash" as const,
    bankAccount: "", checkNumber: "", description: "",
    accountId: "", contraAccountId: "", costCenterId: "", notes: "", journalId: "", party: "",
  });
  const [money, setMoney] = useState<VoucherMoney>({ currency: "", exchangeRate: "" });

  const setF = (k: string, v: string) => setForm(p => ({ ...p, [k]: v }));

  type Voucher = NonNullable<typeof listQuery.data>[number];
  const openVoucher = (v: Voucher) => {
    setForm(p => ({ ...p, ...voucherForm(v), receivedFrom: v.receivedFrom ?? "", costCenterId: String(v.costCenterId ?? "") }));
    setMoney({ currency: v.currency ?? "", exchangeRate: Number(v.baseRate) === 1 ? "" : String(Number(v.baseRate)) });
    setEditing({ id: v.id, number: v.voucherNumber }); setShowForm(true);
  };
  const printOf = (v: Voucher) => setPrintVoucher({
    id: v.id, voucherNumber: v.voucherNumber, voucherDate: v.voucherDate, party: v.receivedFrom ?? "", amount: v.amount ?? "0",
    paymentMethod: String(v.paymentMethod ?? "cash"), description: v.description ?? undefined, notes: v.notes ?? undefined, voucherType: "receipt",
  });
  /** A new, empty voucher in the same window. */
  const newVoucher = () => {
    setEditing(null); setDirty(false);
    setForm(p => ({ ...p, voucherDate: new Date().toISOString().split("T")[0], party: "", receivedFrom: "", amount: "", paymentMethod: "cash" as const, bankAccount: "", checkNumber: "", description: "", contraAccountId: "", costCenterId: "", notes: "" }));
    setMoney({ currency: "", exchangeRate: "" });
  };

  const handleSave = () => {
    if (!form.amount || parseFloat(form.amount) <= 0) return toast.error("أدخل المبلغ");
    if (!form.accountId || !form.contraAccountId) return toast.error("اختر الحساب المدين والحساب الدائن");
    createMutation.mutate({
      replacedId: editing?.id,
      journalId: form.journalId ? parseInt(form.journalId) : undefined,
      currency: money.currency || undefined,
      exchangeRate: money.exchangeRate || undefined,
      ...voucherParty(form.party),
      voucherDate: new Date(form.voucherDate),
      receivedFrom: form.receivedFrom,
      amount: form.amount,
      paymentMethod: form.paymentMethod,
      bankAccount: form.bankAccount || undefined,
      checkNumber: form.checkNumber || undefined,
      description: form.description,
      accountId: parseInt(form.accountId),
      contraAccountId: parseInt(form.contraAccountId),
      costCenterId: form.costCenterId ? parseInt(form.costCenterId) : undefined,
      notes: form.notes,
    });
  };

  handleSaveRef.current = handleSave;

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!showForm) { setDirty(false); return; }
    const changed = form.receivedFrom.trim() !== "" || form.amount !== "" ||
      form.description.trim() !== "" || form.accountId !== "" || form.contraAccountId !== "";
    setDirty(changed);
  }, [showForm, form.receivedFrom, form.amount, form.description, form.accountId, form.contraAccountId]);

  useEffect(() => {
    if (!showForm) { registerSave(null); return; }
    registerSave(() =>
      new Promise<boolean>(resolve => {
        saveResolveRef.current = resolve;
        handleSaveRef.current();
        setTimeout(() => { if (saveResolveRef.current) { saveResolveRef.current(false); saveResolveRef.current = null; } }, 10000);
      })
    );
    return () => registerSave(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showForm, registerSave]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-sm flex items-center gap-2">
          <ArrowDownCircle className="w-4 h-4 text-emerald-500" /> سند قبض
        </h3>
        <Button size="sm" className="h-7 text-xs gap-1" onClick={() => {
          // After editing one, the form starts clean.
          if (editing) setForm(p => ({ ...p, party: "", receivedFrom: "", amount: "", description: "", checkNumber: "", bankAccount: "", notes: "", journalId: "" }));
          setEditing(null); setShowForm(true);
        }}>
          <Plus className="w-3 h-3" /> سند قبض جديد
        </Button>
      </div>

      {/* List */}
      <Card className="border-border/60">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/30">
              <TableHead className="text-xs">رقم السند</TableHead>
              <TableHead className="text-xs">التاريخ</TableHead>
              <TableHead className="text-xs">المستلم من</TableHead>
              <TableHead className="text-xs">طريقة الدفع</TableHead>
              <TableHead className="text-xs text-center">المبلغ</TableHead>
              <TableHead className="text-xs">البيان</TableHead>
              <TableHead className="text-xs">الحالة</TableHead>
              <TableHead className="text-xs">إجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.data?.length === 0 && (
              <TableRow><TableCell colSpan={8} className="text-center text-xs text-muted-foreground py-8">لا توجد سندات قبض</TableCell></TableRow>
            )}
            {listQuery.data?.map(v => (
              <TableRow key={v.id} className="hover:bg-muted/10">
                <TableCell className="text-xs font-mono">{v.voucherNumber}</TableCell>
                <TableCell className="text-xs">{fmtDate(v.voucherDate)}</TableCell>
                <TableCell className="text-xs">{v.receivedFrom ?? "-"}</TableCell>
                <TableCell className="text-xs">
                  <Badge variant="outline" className="text-xs">{PAYMENT_LABELS[v.paymentMethod ?? "cash"]}</Badge>
                </TableCell>
                <TableCell className="text-center text-sm font-bold text-emerald-600">{parseFloat(v.amount ?? "0").toLocaleString()} <small className="font-normal">{v.currency}</small></TableCell>
                <TableCell className="text-xs">{v.description ?? "-"}</TableCell>
                <TableCell><PostedState posted={v.isPosted} approval={v.approval} reason={v.approvalReason} /><OwnershipBadge role={ownership.role} row={ownership.byId.get(v.id)} /></TableCell>
                <TableCell className="whitespace-nowrap">
                  <VoucherPostingButtons voucher={v} router={trpc.receiptVouchers} onChanged={() => listQuery.refetch()} onEdit={() => openVoucher(v)} />
                  <Button variant="ghost" size="sm" className="h-6 text-xs gap-1" onClick={() => printOf(v)}><Printer className="w-3 h-3" /></Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      {printVoucher && (
        <PrintSaved kind="receipt" id={printVoucher.id} onClose={() => setPrintVoucher(null)}><VoucherPrintModal
          data={printVoucher}
          docType="receipt_voucher"
          onClose={() => setPrintVoucher(null)}
        /></PrintSaved>
      )}

      {/* The voucher's window: the program's form window, its command bar walking the vouchers */}
      {showForm && (() => {
        const list = listQuery.data ?? [];
        const current = editing ? list.find(v => v.id === editing.id) ?? null : null;
        return (
          <FormWindow wide icon={ArrowDownCircle} title={editing ? `سند قبض ${editing.number}` : "إضافة سند قبض"} hint="المبلغ المقبوض وطريقة قبضه، والحساب الدائن الذي يُقيَّد عليه."
            saving={createMutation.isPending}
            records={{ ids: list.map(v => v.id), current: editing?.id ?? null, onOpen: id => { const v = list.find(x => x.id === id); if (v) openVoucher(v); } }}
            onNew={newVoucher}
            onPrint={current ? () => printOf(current) : undefined}
            onClose={() => { setDirty(false); setShowForm(false); }}
            onSubmit={() => { handleSave(); }}>
              <OwnershipBar table="receipt" id={editing?.id} className="mb-2" />
              {(() => {
                const amount = parseFloat(form.amount) || 0;
                const shown = amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                return (
                  <VoucherSheet
                    number={editing ? <div className="h-8 w-full rounded-[3px] border border-[#cfcfcf] bg-white px-3 text-xs flex items-center bg-[#f5f5f5]">{editing.number}</div> : <VoucherBookSelect docType="receipt_voucher" value={form.journalId} onChange={v => setF("journalId", v)} bare />}
                    date={<DateSegmentInput value={form.voucherDate} onChange={v => setF("voucherDate", v)} standalone className="h-8 text-xs" />}
                    party={<VoucherPartyInput name={form.receivedFrom} party={form.party} accountId={form.contraAccountId} placeholder="اسم الجهة..." onChange={(party, name, account) => setForm(p => ({ ...p, party, receivedFrom: name, contraAccountId: account ?? (party ? "" : p.contraAccountId) }))} />}
                    amount={<Input type="number" inputMode="decimal" aria-label="المبلغ" value={form.amount} onChange={e => setF("amount", e.target.value)} placeholder="0.00" className="h-9 rounded-[4px] border-2 border-primary bg-[#f4f9fd] text-left text-lg font-bold text-[#1f4f7c]" dir="ltr" />}
                    methods={[{ value: "cash", label: "نقدًا" }, { value: "bank", label: "تحويل بنكي" }, { value: "check", label: "شيك" }, { value: "other", label: "شبكة / أخرى" }]}
                    method={form.paymentMethod}
                    onMethod={v => setF("paymentMethod", v)}
                    to={<VoucherAccountInput accounts={(accountsQuery.data ?? []) as TJAcc[]} value={form.accountId} onChange={v => setF("accountId", v)} />}
                    cheque={(form.paymentMethod as string) === "check" ? {
                      number: <Input aria-label="رقم الشيك" value={form.checkNumber} onChange={e => setF("checkNumber", e.target.value)} className="h-8 w-full rounded-[3px] border border-[#cfcfcf] bg-white px-3 text-xs" />,
                      bank: <Input aria-label="البنك المسحوب عليه" value={form.bankAccount} onChange={e => setF("bankAccount", e.target.value)} className="h-8 w-full rounded-[3px] border border-[#cfcfcf] bg-white px-3 text-xs" />,
                    } : undefined}
                    line={{
                      account: <VoucherAccountInput accounts={(accountsQuery.data ?? []) as TJAcc[]} value={form.contraAccountId} onChange={v => setF("contraAccountId", v)} />,
                      description: <Input aria-label="البيان" value={form.description} onChange={e => setF("description", e.target.value)} placeholder="وصف السند..." className="h-8 border-0 bg-transparent text-xs shadow-none" />,
                      amount: shown,
                    }}
                    words={amount > 0 ? toArabicWords(amount, "ريال سعودي") : "—"}
                    total={shown}
                  >
                    <VoucherCurrency docType="receipt_voucher" journalId={form.journalId} amount={form.amount} value={money} onChange={setMoney} keep={!!editing} />
                  </VoucherSheet>
                );
              })()}
          </FormWindow>
        );
      })()}
    </div>
  );
}

// ─── Payment Voucher (سند صرف) ────────────────────────────────────────────────
function PaymentVoucherPage() {
  const { setDirty, registerSave } = useContext(DirtyCtx);
  const saveResolveRef = useRef<((ok: boolean) => void) | null>(null);
  const handleSaveRef  = useRef<() => void>(() => {});

  const accountsQuery = trpc.accounts.list.useQuery();
  const listQuery = trpc.paymentVouchers.list.useQuery();
  const ownership = useOwnershipOf("payment", (listQuery.data ?? []).map(r => r.id));
  const createMutation = trpc.paymentVouchers.create.useMutation({
    onSuccess: (data) => {
      if (data.postingError)
        toast.warning(`سند الصرف ${data.voucherNumber} اتحفظ، لكن الترحيل لم يتم`, { description: data.postingError, duration: 10000 });
      else
        toast.success(`تم حفظ سند الصرف ${data.voucherNumber}${data.isPosted ? ` وترحيله بالقيد ${data.autoPostedEntryNumber}` : ""}`);
      listQuery.refetch();
      setShowForm(false);
      setForm(p => ({ ...p, party: "", paidTo: "", amount: "", description: "", checkNumber: "", notes: "" }));
      setDirty(false);
      saveResolveRef.current?.(true);
      saveResolveRef.current = null;
    },
    onError: (e) => {
      toast.error(e.message);
      saveResolveRef.current?.(false);
      saveResolveRef.current = null;
    },
  });

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<{ id: number; number: string } | null>(null);
  const [printVoucher, setPrintVoucher] = useState<VoucherPrintData | null>(null);
  const [form, setForm] = useState({
    voucherDate: new Date().toISOString().split("T")[0],
    paidTo: "", amount: "", paymentMethod: "cash" as const,
    bankAccount: "", checkNumber: "", description: "",
    accountId: "", contraAccountId: "", notes: "", journalId: "", party: "",
  });
  const [money, setMoney] = useState<VoucherMoney>({ currency: "", exchangeRate: "" });
  const setF = (k: string, v: string) => setForm(p => ({ ...p, [k]: v }));

  const handleSave = () => {
    if (!form.amount || parseFloat(form.amount) <= 0) return toast.error("أدخل المبلغ");
    if (!form.accountId || !form.contraAccountId) return toast.error("اختر الحساب المدين والحساب الدائن");
    createMutation.mutate({
      replacedId: editing?.id,
      journalId: form.journalId ? parseInt(form.journalId) : undefined,
      currency: money.currency || undefined,
      exchangeRate: money.exchangeRate || undefined,
      ...voucherParty(form.party),
      voucherDate: new Date(form.voucherDate),
      paidTo: form.paidTo,
      amount: form.amount,
      paymentMethod: form.paymentMethod,
      bankAccount: form.bankAccount || undefined,
      checkNumber: form.checkNumber || undefined,
      description: form.description,
      accountId: parseInt(form.accountId),
      contraAccountId: parseInt(form.contraAccountId),
      notes: form.notes,
    });
  };

  handleSaveRef.current = handleSave;

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!showForm) { setDirty(false); return; }
    const changed = form.paidTo.trim() !== "" || form.amount !== "" ||
      form.description.trim() !== "" || form.accountId !== "" || form.contraAccountId !== "";
    setDirty(changed);
  }, [showForm, form.paidTo, form.amount, form.description, form.accountId, form.contraAccountId]);

  useEffect(() => {
    if (!showForm) { registerSave(null); return; }
    registerSave(() =>
      new Promise<boolean>(resolve => {
        saveResolveRef.current = resolve;
        handleSaveRef.current();
        setTimeout(() => { if (saveResolveRef.current) { saveResolveRef.current(false); saveResolveRef.current = null; } }, 10000);
      })
    );
    return () => registerSave(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showForm, registerSave]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-sm flex items-center gap-2">
          <ArrowUpCircle className="w-4 h-4 text-destructive" /> سند صرف
        </h3>
        <Button size="sm" className="h-7 text-xs gap-1" onClick={() => {
          // After editing one, the form starts clean.
          if (editing) setForm(p => ({ ...p, party: "", paidTo: "", amount: "", description: "", checkNumber: "", bankAccount: "", notes: "", journalId: "" }));
          setEditing(null); setShowForm(true);
        }}>
          <Plus className="w-3 h-3" /> سند صرف جديد
        </Button>
      </div>

      <Card className="border-border/60">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/30">
              <TableHead className="text-xs">رقم السند</TableHead>
              <TableHead className="text-xs">التاريخ</TableHead>
              <TableHead className="text-xs">المدفوع لـ</TableHead>
              <TableHead className="text-xs">طريقة الدفع</TableHead>
              <TableHead className="text-xs text-center">المبلغ</TableHead>
              <TableHead className="text-xs">البيان</TableHead>
              <TableHead className="text-xs">الحالة</TableHead>
              <TableHead className="text-xs">إجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.data?.length === 0 && (
              <TableRow><TableCell colSpan={8} className="text-center text-xs text-muted-foreground py-8">لا توجد سندات صرف</TableCell></TableRow>
            )}
            {listQuery.data?.map(v => (
              <TableRow key={v.id} className="hover:bg-muted/10">
                <TableCell className="text-xs font-mono">{v.voucherNumber}</TableCell>
                <TableCell className="text-xs">{fmtDate(v.voucherDate)}</TableCell>
                <TableCell className="text-xs">{v.paidTo ?? "-"}</TableCell>
                <TableCell className="text-xs">
                  <Badge variant="outline" className="text-xs">{PAYMENT_LABELS[v.paymentMethod ?? "cash"]}</Badge>
                </TableCell>
                <TableCell className="text-center text-sm font-bold text-destructive">{parseFloat(v.amount ?? "0").toLocaleString()} <small className="font-normal">{v.currency}</small></TableCell>
                <TableCell className="text-xs">{v.description ?? "-"}</TableCell>
                <TableCell><PostedState posted={v.isPosted} approval={v.approval} reason={v.approvalReason} /><OwnershipBadge role={ownership.role} row={ownership.byId.get(v.id)} /></TableCell>
                <TableCell className="whitespace-nowrap">
                  <VoucherPostingButtons voucher={v} router={trpc.paymentVouchers} onChanged={() => listQuery.refetch()} onEdit={() => {
                    setForm(p => ({ ...p, ...voucherForm(v), paidTo: v.paidTo ?? "" }));
                    setMoney({ currency: v.currency ?? "", exchangeRate: Number(v.baseRate) === 1 ? "" : String(Number(v.baseRate)) });
                    setEditing({ id: v.id, number: v.voucherNumber }); setShowForm(true);
                  }} />
                  <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => {
                    setPrintVoucher({
                      id: v.id,
                      voucherNumber: v.voucherNumber,
                      voucherDate: v.voucherDate,
                      party: v.paidTo ?? "",
                      amount: v.amount ?? "0",
                      paymentMethod: String(v.paymentMethod ?? "cash"),
                      description: v.description ?? undefined,
                      notes: v.notes ?? undefined,
                      voucherType: "payment",
                    });
                  }}><Printer className="w-3 h-3" /></Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      {printVoucher && (
        <PrintSaved kind="payment" id={printVoucher.id} onClose={() => setPrintVoucher(null)}><VoucherPrintModal
          data={printVoucher}
          docType="payment_voucher"
          onClose={() => setPrintVoucher(null)}
        /></PrintSaved>
      )}

      <Dialog open={showForm} onOpenChange={v => { if (!v) setDirty(false); setShowForm(v); }}>
        <DialogContent className="w-[880px] max-w-[calc(100vw-32px)] sm:max-w-[880px] grid gap-4 rounded-2xl p-6" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-sm flex items-center gap-2">
              <ArrowUpCircle className="w-4 h-4 text-destructive" /> {editing ? `تعديل سند صرف ${editing.number}` : "إضافة سند صرف"}
            </DialogTitle>
          </DialogHeader>
          <OwnershipBar table="payment" id={editing?.id} />
          <div className="space-y-3">
            <div className="grid grid-cols-[1fr_2fr_1fr] gap-3">
              <div>
                <Label className="text-xs">التاريخ</Label>
                <DateSegmentInput value={form.voucherDate} onChange={v => setF("voucherDate", v)} standalone className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-xs">المدفوع لـ</Label>
                <VoucherPartyInput name={form.paidTo} party={form.party} accountId={form.contraAccountId} placeholder="اسم الجهة..." onChange={(party, name, account) => setForm(p => ({ ...p, party, paidTo: name, contraAccountId: account ?? (party ? "" : p.contraAccountId) }))} />
              </div>
              <div>
                <Label className="text-xs">المبلغ</Label>
                <Input type="number" value={form.amount} onChange={e => setF("amount", e.target.value)} className="h-8 text-xs" placeholder="0.000" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label className="text-xs">طريقة الدفع</Label>
                <Select value={form.paymentMethod} onValueChange={v => setF("paymentMethod", v)}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">نقدي</SelectItem>
                    <SelectItem value="check">شيك</SelectItem>
                    <SelectItem value="bank">تحويل بنكي</SelectItem>
                    <SelectItem value="other">بطاقة / أخرى</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0">
                <Label className="text-xs">الحساب الدائن (الخزينة)</Label>
                <VoucherAccountInput accounts={(accountsQuery.data ?? []) as TJAcc[]} value={form.accountId} onChange={v => setF("accountId", v)} />
              </div>
              <div className="min-w-0">
                <Label className="text-xs">الحساب المدين (المقابل)</Label>
                <VoucherAccountInput accounts={(accountsQuery.data ?? []) as TJAcc[]} value={form.contraAccountId} onChange={v => setF("contraAccountId", v)} />
              </div>
            </div>
            <div>
              <Label className="text-xs">البيان</Label>
              <Input value={form.description} onChange={e => setF("description", e.target.value)} className="h-8 text-xs" placeholder="وصف السند..." />
            </div>
            {!editing && <VoucherBookSelect docType="payment_voucher" value={form.journalId} onChange={v => setF("journalId", v)} />}
            <VoucherCurrency docType="payment_voucher" journalId={form.journalId} amount={form.amount} value={money} onChange={setMoney} keep={!!editing} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowForm(false)}>إلغاء</Button>
              <Button size="sm" onClick={handleSave} disabled={createMutation.isPending}>
                <Check className="w-3 h-3 ml-1" /> حفظ
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Journal List (دفتر اليومية) ──────────────────────────────────────────────
function JournalListPage({ onOpenEntry, onNew }: { onOpenEntry?: (id: number) => void; /** «إضافة قيد»: the entry window, empty. */ onNew?: () => void }) {
  const listQuery = trpc.journal.list.useQuery(undefined);
  const [search, setSearch] = useState("");
  const filtered = listQuery.data?.filter(e =>
    !search || e.entryNumber?.includes(search) || e.description?.includes(search)
  ) ?? [];
  const ownership = useOwnershipOf("entry", filtered.map(e => e.id));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-sm flex items-center gap-2">
          <ClipboardList className="w-4 h-4 text-primary" /> القيود اليومية
        </h3>
        <div className="flex gap-2">
          <div className="relative">
            <Search className="absolute right-2 top-1.5 w-3 h-3 text-muted-foreground" />
            <Input value={search} onChange={e => setSearch(e.target.value)} className="h-7 text-xs pr-7 w-48" placeholder="بحث..." />
          </div>
          <Button variant="outline" size="sm" className="h-7 text-xs" aria-label="تحديث" onClick={() => listQuery.refetch()}>
            <RefreshCw className="w-3 h-3" />
          </Button>
          {onNew && <Button size="sm" className="h-7 gap-1 text-xs" onClick={onNew}><Plus className="h-3 w-3" /> إضافة قيد</Button>}
        </div>
      </div>
      <Card className="border-border/60">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/30">
              <TableHead className="text-xs">رقم القيد</TableHead>
              <TableHead className="text-xs">التاريخ</TableHead>
              <TableHead className="text-xs">نوع السند</TableHead>
              <TableHead className="text-xs">البيان</TableHead>
              <TableHead className="text-xs text-center">إجمالي مدين</TableHead>
              <TableHead className="text-xs text-center">إجمالي دائن</TableHead>
              <TableHead className="text-xs">إجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 && (
              <TableRow><TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-8">لا توجد قيود</TableCell></TableRow>
            )}
            {filtered.map(e => (
              <TableRow key={e.id} className="hover:bg-muted/10 cursor-pointer" onClick={() => onOpenEntry?.(e.id)}>
                <TableCell className="text-xs font-mono text-primary">{e.entryNumber}</TableCell>
                <TableCell className="text-xs">{fmtDate(e.entryDate)}</TableCell>
                <TableCell className="text-xs">
                  <Badge variant="outline" className="text-xs">
                    {e.entryType === "journal" ? "قيد يومي" : e.entryType === "receipt" ? "سند قبض" : e.entryType === "payment" ? "سند صرف" : e.entryType === "opening" ? "قيد افتتاحي" : e.entryType}
                  </Badge>
                  <OwnershipBadge role={ownership.role} row={ownership.byId.get(e.id)} />
                </TableCell>
                <TableCell className="text-xs">{e.description ?? "-"}</TableCell>
                <TableCell className="text-center text-xs font-semibold">{parseFloat(e.totalDebit ?? "0").toLocaleString()}</TableCell>
                <TableCell className="text-center text-xs font-semibold">{parseFloat(e.totalCredit ?? "0").toLocaleString()}</TableCell>
                <TableCell>
                  <Button variant="ghost" size="sm" className="h-6 text-xs gap-1"><Printer className="w-3 h-3" /></Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

// ─── Tree View Types & Components ────────────────────────────────────────────
type TAccount = {
  id: number;
  code: string | null;
  name: string | null;
  accountType: string | null;
  nature: string | null;
  level: number | null;
  isParent: boolean | null;
  allowPosting: boolean | null;
  parentId: number | null;
  recordType?: string | null;
  systemKey?: string | null;
};

/** هل السجل محمي من الحذف تماماً؟ */
const isDeleteProtected = (rt: string | null | undefined) =>
  rt === 'system_protected' || rt === 'system_editable';

/** هل السجل محمي من التعديل تماماً؟ */
const isEditProtected = (rt: string | null | undefined) =>
  rt === 'system_protected';

/** شارة نوع السجل النظامي */
const RecordTypeBadge = ({ rt }: { rt: string | null | undefined }) => {
  if (!rt || rt === 'user') return null;
  const cfg: Record<string, { label: string; cls: string }> = {
    system_protected: { label: '🔒 محمي',         cls: 'bg-red-100 text-red-700 border-red-200' },
    system_editable:  { label: '🔐 نظامي',        cls: 'bg-amber-100 text-amber-700 border-amber-200' },
    system_flexible:  { label: '⚙ مرن',           cls: 'bg-blue-100 text-blue-600 border-blue-200' },
  };
  const c = cfg[rt];
  if (!c) return null;
  return (
    <span className={`text-[9px] px-1 py-0 rounded border font-medium shrink-0 ${c.cls}`}>
      {c.label}
    </span>
  );
};

const TREE_INDENT = 18;

const lvlBg = (l: number) => [
  "", "bg-blue-50/70 border-b border-blue-100", "bg-slate-50/50 border-b border-slate-100",
  "border-b border-slate-100/70", "border-b border-slate-100/50", "border-b border-slate-100/30"
][Math.min(l, 5)] ?? "";

const lvlText = (l: number) => [
  "", "text-blue-900 font-black text-sm", "text-blue-700 font-bold text-xs",
  "text-slate-700 font-semibold text-xs", "text-slate-600 text-xs", "text-slate-500 text-[11px]"
][Math.min(l, 5)] ?? "text-xs";

const treeTypeLabel = (t: string | null) =>
  ({ assets:"أصول", liabilities:"خصوم", equity:"حقوق ملكية", revenue:"إيرادات", expenses:"مصروفات" }[t ?? ""] ?? (t ?? ""));

// ─── Tree Context Menu ────────────────────────────────────────────────────────
type CtxMenuState = { account: TAccount; x: number; y: number } | null;

function TreeContextMenu({
  state, onClose, onAddChild, onView, onCopy, onDelete,
}: {
  state: CtxMenuState;
  onClose: () => void;
  onAddChild: (a: TAccount) => void;
  onView: (a: TAccount) => void;
  onCopy: (a: TAccount) => void;
  onDelete: (id: number, name: string, rt?: string | null) => void;
}) {
  useEffect(() => {
    if (!state) return;
    const handleClick = () => onClose();
    const handleKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    setTimeout(() => document.addEventListener("click", handleClick, { once: true }), 0);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("click", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [state, onClose]);

  if (!state) return null;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const menuW = 210;
  const menuH = state.account.isParent ? 280 : 230;
  const x = state.x + menuW > vw ? state.x - menuW : state.x;
  const y = state.y + menuH > vh ? state.y - menuH : state.y;

  const sep = <div className="my-1 border-t border-border/60" />;

  const item = (
    icon: React.ReactNode,
    label: string,
    onClick: () => void,
    colorCls = "text-foreground hover:bg-accent",
  ) => (
    <button
      className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-xs rounded transition-colors ${colorCls}`}
      onClick={e => { e.stopPropagation(); onClick(); onClose(); }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div
      dir="rtl"
      className="fixed z-[9999] bg-popover border border-border rounded-lg shadow-lg p-1.5 min-w-[210px]"
      style={{ left: x, top: y }}
      onClick={e => e.stopPropagation()}
      onContextMenu={e => e.preventDefault()}
    >
      {/* header */}
      <div className="px-3 py-1.5 mb-1 border-b border-border/60">
        <p className="text-[10px] text-muted-foreground">حساب</p>
        <p className="text-xs font-semibold truncate max-w-[180px]">{state.account.code} — {state.account.name}</p>
      </div>

      {/* إضافة حساب فرعي — only if parent */}
      {state.account.isParent && item(
        <PlusCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />,
        "إضافة حساب فرعي",
        () => onAddChild(state.account),
        "text-emerald-700 hover:bg-emerald-50",
      )}

      {item(<Eye className="w-3.5 h-3.5 shrink-0" />, "عرض الحساب", () => onView(state.account))}
      {item(<Edit2 className="w-3.5 h-3.5 shrink-0" />, "تعديل الحساب", () => {
        toast.info("قريباً — تعديل الحساب");
      })}
      {item(<Copy className="w-3.5 h-3.5 shrink-0" />, "نسخ الحساب", () => onCopy(state.account))}

      {sep}

      {item(
        <PowerOff className="w-3.5 h-3.5 shrink-0" />,
        "تعطيل الحساب",
        () => toast.info("قريباً — تعطيل الحساب"),
        "text-amber-700 hover:bg-amber-50",
      )}

      {sep}

      {item(
        <Trash2 className="w-3.5 h-3.5 shrink-0" />,
        "حذف الحساب",
        () => onDelete(state.account.id, state.account.name ?? "", state.account.recordType),
        "text-red-600 hover:bg-red-50",
      )}
    </div>
  );
}

// ─── Tree Node ────────────────────────────────────────────────────────────────
function AccountTreeNode({ account, depth, selectedId, onSelect, onDelete, onContextMenu }: {
  account: TAccount;
  depth: number;
  selectedId: number | null;
  onSelect: (a: TAccount) => void;
  onDelete: (id: number, name: string, rt?: string | null) => void;
  onContextMenu: (a: TAccount, e: React.MouseEvent) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const lvl = account.level ?? 1;

  const childrenQ = trpc.accounts.children.useQuery(
    { parentId: account.id },
    { enabled: expanded && !!account.isParent, staleTime: 30_000 }
  );

  const isSelected = selectedId === account.id;

  return (
    <>
      <div
        className={`flex items-center gap-1 py-1.5 cursor-pointer group transition-colors
          ${lvlBg(lvl)} ${isSelected ? "!bg-blue-100 ring-1 ring-inset ring-blue-400" : "hover:!bg-blue-50/60"}`}
        style={{ paddingRight: `${8 + depth * TREE_INDENT}px`, paddingLeft: "8px" }}
        onClick={() => onSelect(account)}
        onContextMenu={e => { e.preventDefault(); onContextMenu(account, e); }}
      >
        {/* toggle */}
        <span className="w-4 h-4 shrink-0 flex items-center justify-center">
          {account.isParent ? (
            <button
              className="w-4 h-4 flex items-center justify-center rounded hover:bg-blue-200/70 text-blue-500"
              onClick={e => { e.stopPropagation(); setExpanded(v => !v); }}
            >
              {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          ) : <span className="w-3.5" />}
        </span>

        {/* icon */}
        {account.isParent
          ? (expanded
              ? <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              : <Folder     className="w-3.5 h-3.5 text-amber-400 shrink-0" />)
          : <FileText className="w-3 h-3 text-slate-300 shrink-0" />}

        {/* code */}
        <span className={`font-mono shrink-0 w-24 ${lvlText(lvl)}`}>{account.code}</span>

        {/* name */}
        <span className={`flex-1 truncate ${lvlText(lvl)}`}>{account.name}</span>

        {/* شارة نوع السجل النظامي */}
        <RecordTypeBadge rt={account.recordType} />

        {/* meta — visible on hover */}
        <span className="hidden group-hover:flex items-center gap-1.5 shrink-0">
          <span className="text-[10px] text-slate-400">{treeTypeLabel(account.accountType)}</span>
          <span className={`text-[10px] px-1 rounded font-medium ${account.nature === "debit" ? "text-blue-600 bg-blue-50" : "text-red-600 bg-red-50"}`}>
            {account.nature === "debit" ? "مدين" : "دائن"}
          </span>
        </span>

        {/* level pill */}
        <span className="text-[10px] text-slate-300 w-4 text-center shrink-0">{account.level}</span>

        {/* context menu trigger (hover) */}
        <span className="opacity-0 group-hover:opacity-100 shrink-0 flex items-center gap-0.5">
          <button
            className="w-5 h-5 flex items-center justify-center rounded hover:bg-slate-200/80 text-slate-400 hover:text-slate-600"
            onClick={e => { e.stopPropagation(); onContextMenu(account, e); }}
            title="خيارات"
          >
            <MoreVertical className="w-3 h-3" />
          </button>
          {!account.isParent && !isDeleteProtected(account.recordType) && (
            <button
              className="text-red-300 hover:text-red-500"
              onClick={e => { e.stopPropagation(); onDelete(account.id, account.name ?? ""); }}
              title="حذف"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </span>
      </div>

      {/* children */}
      {expanded && (
        childrenQ.isLoading
          ? <div className="text-[10px] text-slate-400 py-1.5 border-b border-slate-100"
              style={{ paddingRight: `${8 + (depth + 1) * TREE_INDENT + 22}px` }}>
              جاري التحميل...
            </div>
          : childrenQ.data?.map(child => (
              <AccountTreeNode key={child.id} account={child} depth={depth + 1}
                selectedId={selectedId} onSelect={onSelect} onDelete={onDelete}
                onContextMenu={onContextMenu} />
            ))
      )}
    </>
  );
}

function AccountTreeRootView({ selectedId, onSelect, onDelete, onContextMenu }: {
  selectedId: number | null;
  onSelect: (a: TAccount) => void;
  onDelete: (id: number, name: string, rt?: string | null) => void;
  onContextMenu: (a: TAccount, e: React.MouseEvent) => void;
}) {
  const rootQ = trpc.accounts.children.useQuery({ parentId: null }, { staleTime: 30_000 });

  if (rootQ.isLoading) return (
    <div className="flex items-center justify-center py-16 text-xs text-muted-foreground gap-2">
      <RefreshCw className="w-3 h-3 animate-spin" /> جاري تحميل الشجرة...
    </div>
  );

  return (
    <div>
      {rootQ.data?.map(account => (
        <AccountTreeNode key={account.id} account={account} depth={0}
          selectedId={selectedId} onSelect={onSelect} onDelete={onDelete}
          onContextMenu={onContextMenu} />
      ))}
    </div>
  );
}

// ─── Export Options Dialog ────────────────────────────────────────────────────
type ExportFormat = "print" | "pdf" | "excel" | "word";

function ExportOptionsDialog({
  open, onClose, accounts, companyName, userName,
}: {
  open: boolean;
  onClose: () => void;
  accounts: AccountForExport[];
  companyName: string;
  userName: string;
}) {
  const [activeOnly, setActiveOnly] = useState(true);
  const [maxLevel, setMaxLevel] = useState(0);

  const rows = useMemo(
    () => buildTreeFlat(accounts, { activeOnly, maxLevel }),
    [accounts, activeOnly, maxLevel],
  );

  const doExport = (fmt: ExportFormat) => {
    if (fmt === "print") openPrintPreview(rows, companyName, userName, false);
    else if (fmt === "pdf")   openPrintPreview(rows, companyName, userName, true);
    else if (fmt === "excel") exportToExcel(rows, companyName, userName);
    else if (fmt === "word")  exportToWord(rows, companyName, userName);
  };

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent className="max-w-md" dir="rtl">
        <DialogHeader>
          <DialogTitle className="text-sm flex items-center gap-2">
            <Download className="w-4 h-4 text-primary" /> خيارات التصدير والطباعة
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* ── Options ── */}
          <div className="bg-muted/30 rounded-lg p-4 space-y-3 border border-border/50">
            <p className="text-xs font-semibold text-foreground/70 mb-1">نطاق التصدير</p>

            {/* active only */}
            <label className="flex items-center gap-2.5 text-xs cursor-pointer select-none">
              <input
                type="checkbox"
                checked={activeOnly}
                onChange={e => setActiveOnly(e.target.checked)}
                className="w-3.5 h-3.5 accent-primary"
              />
              <span>الحسابات النشطة فقط</span>
            </label>

            {/* max level */}
            <div className="flex items-center gap-2">
              <span className="text-xs shrink-0 w-32">الحد الأقصى للمستوى</span>
              <Select value={String(maxLevel)} onValueChange={v => setMaxLevel(Number(v))}>
                <SelectTrigger className="h-7 text-xs flex-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">جميع المستويات (1–5)</SelectItem>
                  <SelectItem value="1">المستوى 1 فقط (الجذور)</SelectItem>
                  <SelectItem value="2">حتى المستوى 2</SelectItem>
                  <SelectItem value="3">حتى المستوى 3</SelectItem>
                  <SelectItem value="4">حتى المستوى 4</SelectItem>
                  <SelectItem value="5">حتى المستوى 5</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* count */}
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground bg-background rounded-md px-2.5 py-1.5 border border-border/50">
              <Check className="w-3 h-3 text-emerald-500" />
              عدد الحسابات المؤهلة للتصدير:
              <strong className="text-foreground">{rows.length}</strong> حساب
            </div>
          </div>

          {/* ── Format buttons ── */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-foreground/70">صيغة التصدير</p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline" size="sm"
                className="h-10 text-xs gap-2 justify-start border-slate-200 hover:bg-slate-50"
                onClick={() => doExport("print")}
              >
                <Printer className="w-4 h-4 text-slate-500" />
                <div className="text-right">
                  <div className="font-semibold">طباعة</div>
                  <div className="text-[9px] text-muted-foreground">معاينة قبل الطباعة</div>
                </div>
              </Button>

              <Button
                variant="outline" size="sm"
                className="h-10 text-xs gap-2 justify-start border-red-200 hover:bg-red-50 text-red-700"
                onClick={() => doExport("pdf")}
              >
                <FileDown className="w-4 h-4 text-red-500" />
                <div className="text-right">
                  <div className="font-semibold">PDF</div>
                  <div className="text-[9px] text-muted-foreground">احفظ كـ PDF من الطابعة</div>
                </div>
              </Button>

              <Button
                variant="outline" size="sm"
                className="h-10 text-xs gap-2 justify-start border-green-200 hover:bg-green-50 text-green-700"
                onClick={() => doExport("excel")}
              >
                <FileSpreadsheet className="w-4 h-4 text-green-600" />
                <div className="text-right">
                  <div className="font-semibold">Excel</div>
                  <div className="text-[9px] text-muted-foreground">مع تجميع هرمي للمستويات</div>
                </div>
              </Button>

              <Button
                variant="outline" size="sm"
                className="h-10 text-xs gap-2 justify-start border-blue-200 hover:bg-blue-50 text-blue-700"
                onClick={() => doExport("word")}
              >
                <FileText className="w-4 h-4 text-blue-600" />
                <div className="text-right">
                  <div className="font-semibold">Word</div>
                  <div className="text-[9px] text-muted-foreground">جاهز للطباعة المباشرة</div>
                </div>
              </Button>
            </div>

            <p className="text-[10px] text-muted-foreground flex items-start gap-1 bg-amber-50/60 rounded p-2 border border-amber-100">
              <AlertCircle className="w-3 h-3 text-amber-500 shrink-0 mt-0.5" />
              جميع الصيغ تدعم العربية RTL والتسلسل الهرمي الكامل للشجرة.
              يدعم Excel فتح وإغلاق المستويات (Grouping) بعد الفتح.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Chart of Accounts (شجرة الحسابات) ───────────────────────────────────────
function ChartOfAccountsPage() {
  const listQuery = trpc.accounts.list.useQuery();
  const createMutation = trpc.accounts.create.useMutation({
    onSuccess: () => { toast.success("تم إضافة الحساب"); listQuery.refetch(); setShowForm(false); },
    onError: (e) => toast.error(e.message),
  });
  const deleteMutation = trpc.accounts.delete.useMutation({
    onSuccess: () => { toast.success("تم حذف الحساب"); listQuery.refetch(); },
    onError: (e) => toast.error(e.message),
  });
  const importMutation = trpc.accounts.import.useMutation({
    onSuccess: (r) => {
      toast.success(`تم استيراد ${r.inserted} حساب${r.skipped > 0 ? ` (تم تجاهل ${r.skipped} مكرر)` : ""}`);
      listQuery.refetch();
      setShowImport(false);
      setImportRows([]);
      setImportError(null);
    },
    onError: (e) => toast.error(e.message),
  });

  const { user } = useAuth();
  const orgQuery = trpc.orgs.currentOrg.useQuery();
  const companyName = orgQuery.data?.name ?? "OneSoft ERP";
  const userName = user?.name ?? user?.username ?? "—";

  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importRows, setImportRows] = useState<any[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"tree" | "table">("tree");
  const [selectedAccount, setSelectedAccount] = useState<TAccount | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<CtxMenuState>(null);

  const handleTreeContextMenu = useCallback((account: TAccount, e: React.MouseEvent) => {
    e.preventDefault();
    setCtxMenu({ account, x: e.clientX, y: e.clientY });
  }, []);

  const handleCtxAddChild = useCallback((parent: TAccount) => {
    setCtxMenu(null);
    setForm({
      ...initForm(),
      parentId: String(parent.id),
      accountLevelType: "sub",
      accountType: (parent.accountType as any) ?? "assets",
      nature: (parent.nature as any) ?? "debit",
    });
    setFormErrors({});
    setShowForm(true);
  }, []);

  const handleCtxView = useCallback((account: TAccount) => {
    setCtxMenu(null);
    setSelectedAccount(account);
  }, []);

  const handleCtxCopy = useCallback((account: TAccount) => {
    setCtxMenu(null);
    const text = `${account.code} - ${account.name}`;
    navigator.clipboard.writeText(text).then(
      () => toast.success(`تم نسخ: ${text}`),
      () => toast.error("فشل النسخ"),
    );
  }, []);

  const typeMap: Record<string, string> = {
    أصول: "assets", assets: "assets",
    خصوم: "liabilities", liabilities: "liabilities",
    "حقوق ملكية": "equity", equity: "equity",
    إيرادات: "revenue", revenue: "revenue",
    مصروفات: "expenses", expenses: "expenses",
  };
  const natureMap: Record<string, string> = { مدين: "debit", debit: "debit", دائن: "credit", credit: "credit" };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const text = ev.target?.result as string;
        const lines = text.split(/\r?\n/).filter(l => l.trim());
        if (lines.length < 2) { setImportError("الملف فارغ أو لا يحتوي على بيانات"); return; }
        const headers = lines[0].split(",").map(h => h.trim().replace(/^"|"$/g, "").toLowerCase());
        const rows = lines.slice(1).map(line => {
          const cols = line.split(",").map(c => c.trim().replace(/^"|"$/g, ""));
          const row: Record<string, string> = {};
          headers.forEach((h, i) => { row[h] = cols[i] ?? ""; });
          return row;
        }).filter(r => r["code"] || r["كود"] || r["كود الحساب"]);
        const parsed = rows.map(r => ({
          code: (r["code"] || r["كود"] || r["كود الحساب"] || "").trim(),
          name: (r["name"] || r["اسم"] || r["اسم الحساب"] || "").trim(),
          nameEn: (r["name_en"] || r["الاسم بالانجليزية"] || "").trim() || undefined,
          accountType: typeMap[(r["account_type"] || r["نوع الحساب"] || r["النوع"] || "").trim()] ?? "assets",
          nature: natureMap[(r["nature"] || r["الطبيعة"] || "").trim()] ?? "debit",
          level: parseInt(r["level"] || r["المستوى"] || "1") || 1,
          isParent: ["true", "1", "نعم", "yes"].includes((r["is_parent"] || r["حساب رئيسي"] || "false").toLowerCase()),
          allowPosting: !["false", "0", "لا", "no"].includes((r["allow_posting"] || r["يقبل الترحيل"] || "true").toLowerCase()),
          openingBalance: (r["opening_balance"] || r["رصيد افتتاحي"] || "").trim() || undefined,
          openingBalanceType: natureMap[(r["opening_balance_type"] || r["نوع الرصيد"] || "").trim()] ?? "debit",
        })).filter(r => r.code && r.name);
        if (parsed.length === 0) { setImportError("لم يتم العثور على بيانات صالحة — تأكد من وجود أعمدة code و name"); return; }
        setImportRows(parsed);
      } catch {
        setImportError("خطأ في قراءة الملف");
      }
    };
    reader.readAsText(file, "UTF-8");
    e.target.value = "";
  };

  const downloadTemplate = () => {
    const csv = "code,name,name_en,account_type,nature,level,is_parent,allow_posting,opening_balance,opening_balance_type\n1,الأصول,,assets,debit,1,true,false,,debit\n11,الأصول المتداولة,,assets,debit,2,true,false,,debit\n1101,الصندوق,Cash,assets,debit,3,false,true,,debit";
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "chart_of_accounts_template.csv"; a.click();
  };
  type AccountLevelType = "root" | "general" | "sub";
  type AccountFinType = "assets" | "liabilities" | "equity" | "revenue" | "expenses";
  type NatureType = "debit" | "credit";
  type CostCenterType = "not_allowed" | "optional" | "mandatory";

  const initForm = () => ({
    code: "", name: "", nameEn: "",
    parentId: "",
    accountLevelType: "sub" as AccountLevelType,
    accountType: "assets" as AccountFinType,
    nature: "debit" as NatureType,
    costCenterType: "optional" as CostCenterType,
    allowPosting: true,
    status: "active" as "active" | "suspended",
    openingDebit: "", openingCredit: "", openingDate: "", openingCostCenter: "",
    notes: "",
  });

  const [form, setForm] = useState(initForm());
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const setF = (k: string, v: any) => {
    setForm(p => {
      const next = { ...p, [k]: v };
      // Business rules
      if (k === "accountLevelType") {
        if (v === "root") { next.parentId = ""; next.allowPosting = false; }
        if (v === "general") { next.allowPosting = false; }
        if (v === "sub") { next.allowPosting = true; }
      }
      if (k === "parentId" && v !== "" && v !== "none") {
        const parent = listQuery.data?.find(a => String(a.id) === v);
        if (parent) {
          const pLevel = parent.level ?? 1;
          (next as any).computedLevel = pLevel + 1;
        }
      }
      return next;
    });
    if (formErrors[k]) setFormErrors(p => { const n = { ...p }; delete n[k]; return n; });
  };

  const computedLevel = (() => {
    if (form.parentId && form.parentId !== "none") {
      const p = listQuery.data?.find(a => String(a.id) === form.parentId);
      return (p?.level ?? 1) + 1;
    }
    return 1;
  })();

  const validateForm = () => {
    const errs: Record<string, string> = {};
    if (!form.code.trim()) errs.code = "كود الحساب مطلوب";
    if (!form.name.trim()) errs.name = "اسم الحساب مطلوب";
    if (form.accountLevelType !== "root" && (!form.parentId || form.parentId === "none"))
      errs.parentId = "الحساب الأب مطلوب للحسابات غير الجذرية";
    if (listQuery.data?.some(a => a.code === form.code.trim()))
      errs.code = "كود الحساب مكرر — يرجى اختيار كود مختلف";
    setFormErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const filtered = listQuery.data?.filter(a =>
    !search || a.code?.includes(search) || a.name?.includes(search)
  ) ?? [];

  const typeLabel = (t: string) => ({ assets: "أصول", liabilities: "خصوم", equity: "حقوق ملكية", revenue: "إيرادات", expenses: "مصروفات" }[t] ?? t);

  const handleTreeDelete = (id: number, name: string, rt?: string | null) => {
    if (isDeleteProtected(rt)) {
      toast.error(`لا يمكن حذف هذا الحساب — ${rt === 'system_protected' ? 'سجل نظامي محمي' : 'سجل نظامي أساسي'}`);
      return;
    }
    if (confirm(`هل تريد حذف الحساب "${name}"؟`)) {
      deleteMutation.mutate({ id });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-sm flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-primary" /> شجرة الحسابات
          <Badge variant="secondary" className="text-[10px] font-normal">
            {listQuery.data?.length ?? 0} حساب
          </Badge>
        </h3>
        <div className="flex gap-2 items-center">
          {/* view toggle */}
          <div className="flex rounded-md border border-border overflow-hidden">
            <button
              onClick={() => setViewMode("tree")}
              className={`flex items-center gap-1 px-2.5 py-1 text-xs transition-colors ${viewMode === "tree" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-muted"}`}
            >
              <Network className="w-3 h-3" /> شجري
            </button>
            <button
              onClick={() => setViewMode("table")}
              className={`flex items-center gap-1 px-2.5 py-1 text-xs transition-colors border-r border-border ${viewMode === "table" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-muted"}`}
            >
              <LayoutList className="w-3 h-3" /> جدول
            </button>
          </div>
          {viewMode === "table" && (
            <div className="relative">
              <Search className="absolute right-2 top-1.5 w-3 h-3 text-muted-foreground" />
              <Input value={search} onChange={e => setSearch(e.target.value)} className="h-7 text-xs pr-7 w-44" placeholder="بحث بالكود أو الاسم..." />
            </div>
          )}
          {/* ── طباعة مباشرة ── */}
          <Button
            size="sm" variant="outline"
            className="h-7 text-xs gap-1 border-slate-200 hover:bg-slate-50"
            onClick={() => {
              const rows = buildTreeFlat((listQuery.data ?? []) as AccountForExport[], { activeOnly: true, maxLevel: 0 });
              openPrintPreview(rows, companyName, userName, false);
            }}
          >
            <Printer className="w-3 h-3" /> طباعة
          </Button>

          {/* ── تصدير Dropdown ── */}
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline" className="h-7 text-xs gap-1 border-primary/30 hover:bg-primary/5 text-primary hover:text-primary">
                <Download className="w-3 h-3" />
                تصدير
                <ChevronDownIcon className="w-3 h-3 opacity-60" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-52 p-1.5" dir="rtl">
              {/* PDF */}
              <button
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs rounded-md hover:bg-red-50 text-red-700 transition-colors"
                onClick={() => {
                  const rows = buildTreeFlat((listQuery.data ?? []) as AccountForExport[], { activeOnly: true, maxLevel: 0 });
                  openPrintPreview(rows, companyName, userName, true);
                }}
              >
                <FileDown className="w-3.5 h-3.5 shrink-0" />
                <div className="text-right">
                  <div className="font-semibold">تصدير PDF</div>
                  <div className="text-[10px] text-muted-foreground">احفظ كـ PDF من الطابعة</div>
                </div>
              </button>

              {/* Excel */}
              <button
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs rounded-md hover:bg-green-50 text-green-700 transition-colors"
                onClick={() => {
                  const rows = buildTreeFlat((listQuery.data ?? []) as AccountForExport[], { activeOnly: true, maxLevel: 0 });
                  exportToExcel(rows, companyName, userName);
                }}
              >
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <div className="text-right">
                  <div className="font-semibold">تصدير Excel</div>
                  <div className="text-[10px] text-muted-foreground">مع تجميع هرمي للمستويات</div>
                </div>
              </button>

              {/* Word */}
              <button
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs rounded-md hover:bg-blue-50 text-blue-700 transition-colors"
                onClick={() => {
                  const rows = buildTreeFlat((listQuery.data ?? []) as AccountForExport[], { activeOnly: true, maxLevel: 0 });
                  exportToWord(rows, companyName, userName);
                }}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <div className="text-right">
                  <div className="font-semibold">تصدير Word</div>
                  <div className="text-[10px] text-muted-foreground">جاهز للطباعة المباشرة</div>
                </div>
              </button>

              <div className="border-t border-border/60 my-1" />

              {/* معاينة */}
              <button
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs rounded-md hover:bg-slate-50 text-slate-700 transition-colors"
                onClick={() => {
                  const rows = buildTreeFlat((listQuery.data ?? []) as AccountForExport[], { activeOnly: true, maxLevel: 0 });
                  openPrintPreview(rows, companyName, userName, false);
                }}
              >
                <Printer className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                <div className="text-right">
                  <div className="font-semibold">معاينة قبل الطباعة</div>
                  <div className="text-[10px] text-muted-foreground">نافذة معاينة كاملة</div>
                </div>
              </button>

              <div className="border-t border-border/60 my-1" />

              {/* خيارات متقدمة */}
              <button
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs rounded-md hover:bg-muted/60 text-muted-foreground transition-colors"
                onClick={() => setShowExport(true)}
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>خيارات تصدير متقدمة...</span>
              </button>
            </PopoverContent>
          </Popover>
          <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => setShowImport(true)}>
            <Upload className="w-3 h-3" /> استيراد
          </Button>
          <Button size="sm" className="h-7 text-xs gap-1" onClick={() => setShowForm(true)}>
            <Plus className="w-3 h-3" /> إضافة حساب
          </Button>
        </div>
      </div>

      {/* ── Tree View ── */}
      {viewMode === "tree" && (
        <div className="flex gap-3">
          {/* tree panel */}
          <Card className="border-border/60 flex-1 overflow-hidden">
            <div className="bg-muted/30 px-3 py-1.5 border-b flex items-center gap-2 text-[11px] text-muted-foreground">
              <Network className="w-3 h-3" />
              <span>اضغط على ▶ لفتح الحساب | اضغط على الاسم لعرض التفاصيل</span>
            </div>
            <div className="overflow-y-auto max-h-[65vh]">
              <AccountTreeRootView
                selectedId={selectedAccount?.id ?? null}
                onSelect={setSelectedAccount}
                onDelete={handleTreeDelete}
                onContextMenu={handleTreeContextMenu}
              />
            </div>
          </Card>

          {/* ── Context Menu ── */}
          <TreeContextMenu
            state={ctxMenu}
            onClose={() => setCtxMenu(null)}
            onAddChild={handleCtxAddChild}
            onView={handleCtxView}
            onCopy={handleCtxCopy}
            onDelete={(id, name, rt) => { setCtxMenu(null); handleTreeDelete(id, name, rt); }}
          />

          {/* detail panel */}
          {selectedAccount && (
            <Card className="border-border/60 w-64 shrink-0 self-start sticky top-3">
              <div className="bg-blue-600 text-white px-3 py-2 flex items-center justify-between rounded-t-lg">
                <span className="text-xs font-bold">تفاصيل الحساب</span>
                <button onClick={() => setSelectedAccount(null)} className="text-white/70 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="p-3 space-y-2 text-xs" dir="rtl">
                <div className="text-center">
                  <span className="font-mono text-2xl font-black text-blue-700">{selectedAccount.code}</span>
                  <p className="font-bold text-slate-800 mt-0.5">{selectedAccount.name}</p>
                </div>
                <div className="border-t pt-2 space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-slate-500">النوع</span>
                    <Badge variant="outline" className="text-[10px]">{treeTypeLabel(selectedAccount.accountType)}</Badge>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">الطبيعة</span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${selectedAccount.nature === "debit" ? "bg-blue-50 text-blue-700" : "bg-red-50 text-red-700"}`}>
                      {selectedAccount.nature === "debit" ? "مدين" : "دائن"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">المستوى</span>
                    <span className="font-bold text-slate-700">{selectedAccount.level}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">نوع الحساب</span>
                    <span className={`text-[10px] font-medium ${selectedAccount.isParent ? "text-amber-600" : "text-emerald-600"}`}>
                      {selectedAccount.isParent ? "🗂 مجمّع" : "📄 فرعي نهائي"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">يقبل ترحيل</span>
                    <span className={selectedAccount.allowPosting ? "text-emerald-600" : "text-slate-400"}>
                      {selectedAccount.allowPosting ? "نعم" : "لا"}
                    </span>
                  </div>
                </div>
                {/* نوع السجل */}
                {selectedAccount.recordType && selectedAccount.recordType !== 'user' && (
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">نوع السجل</span>
                    <RecordTypeBadge rt={selectedAccount.recordType} />
                  </div>
                )}

                {!selectedAccount.isParent && !isDeleteProtected(selectedAccount.recordType) && (
                  <Button
                    variant="destructive" size="sm"
                    className="w-full h-7 text-xs mt-2"
                    disabled={deleteMutation.isPending}
                    onClick={() => handleTreeDelete(selectedAccount.id, selectedAccount.name ?? "", selectedAccount.recordType)}
                  >
                    <Trash2 className="w-3 h-3 ml-1" /> حذف الحساب
                  </Button>
                )}
                {selectedAccount.isParent && (
                  <p className="text-[10px] text-amber-600 flex items-center gap-1 bg-amber-50 rounded p-1.5 border border-amber-100">
                    <AlertCircle className="w-3 h-3 shrink-0" /> لا يمكن حذف هذا الحساب لأنه يحتوي على حسابات فرعية
                  </p>
                )}
                {!selectedAccount.isParent && isDeleteProtected(selectedAccount.recordType) && (
                  <p className="text-[10px] text-slate-500 flex items-center gap-1 bg-slate-50 rounded p-1.5 border border-slate-200">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    {selectedAccount.recordType === 'system_protected' ? 'سجل نظامي محمي — لا يمكن حذفه أو تعديله' : 'سجل نظامي أساسي — لا يمكن حذفه'}
                  </p>
                )}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ── Table View ── */}
      {viewMode === "table" && (
      <Card className="border-border/60">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/30">
              <TableHead className="text-xs w-24">كود الحساب</TableHead>
              <TableHead className="text-xs">اسم الحساب</TableHead>
              <TableHead className="text-xs text-center">النوع</TableHead>
              <TableHead className="text-xs text-center">الطبيعة</TableHead>
              <TableHead className="text-xs text-center">المستوى</TableHead>
              <TableHead className="text-xs text-center">رصيد افتتاحي</TableHead>
              <TableHead className="text-xs text-center">ترحيل</TableHead>
              <TableHead className="text-xs">إجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 && (
              <TableRow><TableCell colSpan={8} className="text-center text-xs text-muted-foreground py-8">لا توجد حسابات - أضف حسابات جديدة</TableCell></TableRow>
            )}
            {filtered.map(a => (
              <TableRow key={a.id} className={`hover:bg-muted/10 ${a.isParent ? "bg-muted/20 font-semibold" : ""}`}>
                <TableCell className="text-xs font-mono text-primary">{a.code}</TableCell>
                <TableCell>
                  <span className="text-xs" style={{ paddingRight: `${((a.level ?? 1) - 1) * 16}px` }}>
                    {(a.level ?? 1) > 1 && "└ "}{a.name}
                  </span>
                </TableCell>
                <TableCell className="text-center">
                  <Badge variant="outline" className="text-xs">{typeLabel(a.accountType ?? "")}</Badge>
                </TableCell>
                <TableCell className="text-center text-xs">{a.nature === "debit" ? "مدين" : "دائن"}</TableCell>
                <TableCell className="text-center text-xs">{a.level}</TableCell>
                <TableCell className="text-center text-xs font-semibold">
                  {a.openingBalance && parseFloat(a.openingBalance) !== 0
                    ? `${parseFloat(a.openingBalance).toLocaleString()} ${a.openingBalanceType === "debit" ? "م" : "د"}`
                    : "-"}
                </TableCell>
                <TableCell className="text-center">
                  <Badge variant={a.allowPosting ? "default" : "secondary"} className="text-xs">
                    {a.allowPosting ? "نعم" : "لا"}
                  </Badge>
                </TableCell>
                <TableCell>
                  {a.isParent ? (
                    <div title="لا يمكن الحذف — يحتوي على حسابات فرعية"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] text-amber-600 bg-amber-50 border border-amber-200 cursor-not-allowed select-none">
                      <AlertCircle className="w-3 h-3" /> له أبناء
                    </div>
                  ) : (
                    <Button variant="ghost" size="sm" className="h-6 text-xs text-destructive hover:text-destructive hover:bg-red-50"
                      disabled={deleteMutation.isPending}
                      onClick={() => {
                        if (confirm(`هل تريد حذف الحساب "${a.name}" (${a.code})؟`)) {
                          deleteMutation.mutate({ id: a.id });
                        }
                      }}>
                      <Trash2 className="w-3 h-3" />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      )}

      {/* ── dialog الاستيراد ── */}
      <input ref={fileInputRef} type="file" accept=".csv" className="hidden" onChange={handleFileUpload} />
      <Dialog open={showImport} onOpenChange={v => { setShowImport(v); if (!v) { setImportRows([]); setImportError(null); } }}>
        <DialogContent className="max-w-3xl" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-sm flex items-center gap-2">
              <Upload className="w-4 h-4 text-primary" /> استيراد شجرة الحسابات من CSV
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="bg-muted/30 rounded-md p-3 text-xs text-muted-foreground space-y-1 border border-border/50">
              <p className="font-medium text-foreground">تنسيق الملف المطلوب (CSV):</p>
              <p>الأعمدة المطلوبة: <span className="font-mono text-primary">code, name</span></p>
              <p>الأعمدة الاختيارية: <span className="font-mono">name_en, account_type, nature, level, is_parent, allow_posting, opening_balance, opening_balance_type</span></p>
              <p>قيم account_type: assets / liabilities / equity / revenue / expenses</p>
              <p>قيم nature و opening_balance_type: debit / credit</p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={downloadTemplate}>
                <Download className="w-3 h-3" /> تحميل نموذج CSV
              </Button>
              <Button size="sm" className="h-7 text-xs gap-1" onClick={() => fileInputRef.current?.click()}>
                <Upload className="w-3 h-3" /> اختر ملف CSV
              </Button>
            </div>
            {importError && (
              <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/5 rounded p-2 border border-destructive/20">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {importError}
              </div>
            )}
            {importRows.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">معاينة — {importRows.length} حساب جاهز للاستيراد:</p>
                <div className="border border-border/50 rounded overflow-auto max-h-52">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/30">
                        {["الكود","الاسم","النوع","الطبيعة","المستوى","رئيسي","ترحيل"].map(h => (
                          <TableHead key={h} className="text-xs py-1 px-2">{h}</TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {importRows.slice(0, 50).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell className="text-xs font-mono py-1 px-2">{r.code}</TableCell>
                          <TableCell className="text-xs py-1 px-2">{r.name}</TableCell>
                          <TableCell className="text-xs py-1 px-2">{typeLabel(r.accountType)}</TableCell>
                          <TableCell className="text-xs py-1 px-2">{r.nature === "debit" ? "مدين" : "دائن"}</TableCell>
                          <TableCell className="text-xs py-1 px-2 text-center">{r.level}</TableCell>
                          <TableCell className="text-xs py-1 px-2 text-center">{r.isParent ? "نعم" : "لا"}</TableCell>
                          <TableCell className="text-xs py-1 px-2 text-center">{r.allowPosting ? "نعم" : "لا"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {importRows.length > 50 && <p className="text-xs text-muted-foreground">... و {importRows.length - 50} حساب آخر</p>}
                <div className="flex justify-end gap-2 pt-1">
                  <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => { setImportRows([]); setImportError(null); }}>مسح</Button>
                  <Button size="sm" className="h-7 text-xs gap-1" disabled={importMutation.isPending}
                    onClick={() => importMutation.mutate({ accounts: importRows, skipDuplicates: true })}>
                    <Check className="w-3 h-3" /> {importMutation.isPending ? "جارٍ الاستيراد..." : `استيراد ${importRows.length} حساب`}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showForm} onOpenChange={v => { setShowForm(v); if (!v) { setForm(initForm()); setFormErrors({}); } }}>
        <DialogContent className="max-w-2xl p-0 gap-0 rounded-xl shadow-2xl flex flex-col max-h-[90vh]" dir="rtl">

          {/* ══ Header ══ */}
          <div className="bg-gradient-to-l from-blue-800 to-blue-600 px-5 py-3 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-white/20 flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4 text-white" />
            </div>
            <div>
              <h2 className="text-white text-sm font-bold leading-none">إضافة حساب جديد</h2>
              <p className="text-blue-200 text-[10px] mt-0.5">شجرة الحسابات — دليل الحسابات</p>
            </div>
          </div>

          {/* ══ Tabs ══ */}
          <Tabs defaultValue="main" className="w-full flex flex-col flex-1 min-h-0">
            <TabsList className="w-full justify-start rounded-none border-b bg-slate-50 h-9 px-4 gap-1 shrink-0">
              <TabsTrigger value="main" className="text-xs h-7 rounded px-4 gap-1.5 data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-sm">
                <FileText className="w-3 h-3" /> البيانات الرئيسية
              </TabsTrigger>
            </TabsList>

            {/* ══ Tab 1: البيانات الرئيسية ══ */}
            <TabsContent value="main" className="mt-0 overflow-y-auto flex-1" dir="rtl">
              <div className="p-4 space-y-4">

              {/* ── قسم: بيانات الحساب الأساسية ── */}
              <div className="rounded-xl border border-blue-100 bg-blue-50/30 overflow-hidden">
                <div className="flex items-center gap-2 px-4 py-2 bg-blue-600/10 border-b border-blue-100">
                  <div className="w-2 h-2 rounded-full bg-blue-600" />
                  <span className="text-[11px] font-bold text-blue-800 tracking-wide">بيانات الحساب الأساسية</span>
                </div>
                <div className="p-4 grid grid-cols-2 gap-3" dir="rtl">
                  {/* كود الحساب — يمين أولاً */}
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-slate-700">كود الحساب <span className="text-red-500">*</span></Label>
                    <Input
                      value={form.code} onChange={e => setF("code", e.target.value)}
                      className={`h-9 text-base font-mono font-bold tracking-widest border-2 text-blue-700 ${formErrors.code ? "border-red-400 bg-red-50" : "border-blue-200 bg-white focus:border-blue-500"}`}
                      placeholder="1101" dir="ltr" />
                    {formErrors.code && <p className="text-[10px] text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3" />{formErrors.code}</p>}
                  </div>
                  {/* نوع الحساب */}
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-slate-700">نوع الحساب <span className="text-red-500">*</span></Label>
                    <select value={form.accountLevelType} onChange={e => setF("accountLevelType", e.target.value)}
                      style={{ height: 36, width: "100%", border: "2px solid #cbd5e1", borderRadius: 8, padding: "0 8px", fontSize: 12, background: "#fff", fontFamily: "'Cairo',Tahoma,sans-serif", color: "#1e293b" }}>
                      <option value="root">🔷 جذري — حساب رئيسي بلا أب</option>
                      <option value="general">🔶 عام — حساب تجميعي</option>
                      <option value="sub">🟢 فرعي — يقبل الحركات</option>
                    </select>
                  </div>
                  {/* اسم الحساب العربي — عرض كامل */}
                  <div className="col-span-2 space-y-1">
                    <Label className="text-[11px] font-bold text-slate-700">اسم الحساب (عربي) <span className="text-red-500">*</span></Label>
                    <Input
                      value={form.name} onChange={e => setF("name", e.target.value)}
                      className={`h-9 text-sm border-2 ${formErrors.name ? "border-red-400 bg-red-50" : "border-slate-200 bg-white focus:border-blue-400"}`}
                      placeholder="اسم الحساب بالعربية" />
                    {formErrors.name && <p className="text-[10px] text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3" />{formErrors.name}</p>}
                  </div>
                  {/* اسم الحساب الإنجليزي — عرض كامل */}
                  <div className="col-span-2 space-y-1">
                    <Label className="text-[11px] font-bold text-slate-700">اسم الحساب (إنجليزي)</Label>
                    <Input
                      value={form.nameEn} onChange={e => setF("nameEn", e.target.value)}
                      className="h-9 text-sm border-2 border-slate-200 bg-white focus:border-blue-400"
                      placeholder="Account name in English" dir="ltr" />
                  </div>
                  {/* الحساب الأب */}
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-slate-700">
                      يصبّ في (الحساب الأب) {form.accountLevelType !== "root" && <span className="text-red-500">*</span>}
                    </Label>
                    <select
                      value={form.parentId || "none"}
                      onChange={e => setF("parentId", e.target.value === "none" ? "" : e.target.value)}
                      disabled={form.accountLevelType === "root"}
                      style={{ height: 36, width: "100%", border: `2px solid ${formErrors.parentId ? "#f87171" : "#cbd5e1"}`, borderRadius: 8, padding: "0 8px", fontSize: 12, background: form.accountLevelType === "root" ? "#f8fafc" : formErrors.parentId ? "#fef2f2" : "#fff", fontFamily: "'Cairo',Tahoma,sans-serif", color: "#1e293b", opacity: form.accountLevelType === "root" ? 0.4 : 1 }}>
                      <option value="none">— بدون حساب أب —</option>
                      {listQuery.data?.filter(a => a.isParent === true).map(a => (
                        <option key={a.id} value={String(a.id)}>{a.code} — {a.name}</option>
                      ))}
                    </select>
                    {form.accountLevelType === "root" && <p className="text-[10px] text-blue-500">الجذري لا يحتاج حساباً أباً</p>}
                    {formErrors.parentId && <p className="text-[10px] text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3" />{formErrors.parentId}</p>}
                  </div>
                  {/* المستوى (auto) */}
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-slate-700">المستوى (تلقائي)</Label>
                    <div className="h-9 rounded-lg border-2 border-slate-200 bg-slate-50 px-3 flex items-center gap-2">
                      <span className="text-xl font-black text-blue-600">{computedLevel}</span>
                      <span className="text-[10px] text-slate-400 font-medium">
                        {["","الأول","الثاني","الثالث","الرابع","الخامس"][computedLevel] ?? `المستوى ${computedLevel}`}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* ── قسم: الخصائص والإعدادات ── */}
              <div className="rounded-xl border border-emerald-100 bg-emerald-50/20 overflow-hidden">
                <div className="flex items-center gap-2 px-4 py-2 bg-emerald-600/10 border-b border-emerald-100">
                  <div className="w-2 h-2 rounded-full bg-emerald-600" />
                  <span className="text-[11px] font-bold text-emerald-800 tracking-wide">الخصائص والإعدادات</span>
                </div>
                <div className="p-4 grid grid-cols-2 gap-3" dir="rtl">
                  {/* طبيعة الحساب */}
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-slate-700">طبيعة الحساب</Label>
                    <select value={form.nature} onChange={e => setF("nature", e.target.value)}
                      style={{ height: 36, width: "100%", border: "2px solid #cbd5e1", borderRadius: 8, padding: "0 8px", fontSize: 12, background: "#fff", fontFamily: "'Cairo',Tahoma,sans-serif", color: "#1e293b" }}>
                      <option value="debit">🔵 مدين</option>
                      <option value="credit">🔴 دائن</option>
                    </select>
                  </div>
                  {/* التصنيف المالي */}
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-slate-700">التصنيف المالي</Label>
                    <select value={form.accountType} onChange={e => setF("accountType", e.target.value)}
                      style={{ height: 36, width: "100%", border: "2px solid #cbd5e1", borderRadius: 8, padding: "0 8px", fontSize: 12, background: "#fff", fontFamily: "'Cairo',Tahoma,sans-serif", color: "#1e293b" }}>
                      <option value="assets">أصول</option>
                      <option value="liabilities">خصوم</option>
                      <option value="equity">حقوق ملكية</option>
                      <option value="revenue">إيرادات</option>
                      <option value="expenses">مصروفات</option>
                    </select>
                  </div>
                  {/* مركز التكلفة */}
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-slate-700">مركز التكلفة</Label>
                    <select value={form.costCenterType} onChange={e => setF("costCenterType", e.target.value)}
                      style={{ height: 36, width: "100%", border: "2px solid #cbd5e1", borderRadius: 8, padding: "0 8px", fontSize: 12, background: "#fff", fontFamily: "'Cairo',Tahoma,sans-serif", color: "#1e293b" }}>
                      <option value="not_allowed">غير مسموح</option>
                      <option value="optional">اختياري</option>
                      <option value="mandatory">إجباري ⚠️</option>
                    </select>
                    {form.costCenterType === "mandatory" && (
                      <p className="text-[10px] text-amber-600 flex items-center gap-1"><AlertCircle className="w-3 h-3" />يجب تحديد مركز تكلفة عند الترحيل</p>
                    )}
                  </div>
                  {/* حالة الحساب */}
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-slate-700">حالة الحساب</Label>
                    <select value={form.status} onChange={e => setF("status", e.target.value)}
                      style={{ height: 36, width: "100%", border: `2px solid ${form.status === "active" ? "#6ee7b7" : "#fca5a5"}`, borderRadius: 8, padding: "0 8px", fontSize: 12, background: "#fff", fontFamily: "'Cairo',Tahoma,sans-serif", color: form.status === "active" ? "#059669" : "#dc2626" }}>
                      <option value="active">✅ نشط</option>
                      <option value="suspended">🔴 موقوف</option>
                    </select>
                  </div>
                </div>

                {/* يقبل الحركات اليومية */}
                <div className={`mx-4 mb-4 rounded-lg border-2 p-3 flex items-start gap-3 transition-all ${form.accountLevelType === "sub" ? "border-emerald-300 bg-emerald-50" : "border-slate-100 bg-slate-50/60 opacity-50"}`}>
                  <input
                    id="allowPosting"
                    type="checkbox"
                    checked={form.allowPosting}
                    disabled={form.accountLevelType !== "sub"}
                    onChange={e => setF("allowPosting", e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-emerald-600 cursor-pointer shrink-0" />
                  <div>
                    <label htmlFor="allowPosting" className={`text-xs font-bold cursor-pointer ${form.accountLevelType !== "sub" ? "text-slate-400" : "text-slate-700"}`}>
                      يقبل الحركات اليومية (القيود المحاسبية)
                    </label>
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      {form.accountLevelType === "root" ? "الجذري لا يقبل حركات مباشرة" : form.accountLevelType === "general" ? "العام للتجميع فقط — لا يقبل حركات مباشرة" : "الفرعي يقبل تسجيل القيود اليومية مباشرةً"}
                    </p>
                  </div>
                </div>
              </div>

              {/* ── قسم: ملاحظات ── */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/40 overflow-hidden">
                <div className="flex items-center gap-2 px-4 py-2 bg-slate-100 border-b border-slate-200">
                  <div className="w-2 h-2 rounded-full bg-slate-400" />
                  <span className="text-[11px] font-bold text-slate-600 tracking-wide">ملاحظات</span>
                </div>
                <div className="p-3">
                  <Textarea
                    value={form.notes}
                    onChange={e => setF("notes", e.target.value)}
                    className="w-full h-14 text-xs rounded-lg border-2 border-slate-200 px-3 py-2 resize-none bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300"
                    placeholder="ملاحظات إضافية على الحساب (اختياري)..." dir="rtl" />
                </div>
              </div>

              </div>
            </TabsContent>

          </Tabs>

          {/* ══ Footer ══ */}
          <div className="border-t bg-slate-50 px-5 py-3 flex items-center justify-between gap-3">
            <Button variant="outline" size="sm" className="h-8 text-xs px-4"
              onClick={() => { setShowForm(false); setForm(initForm()); setFormErrors({}); }}>
              <X className="w-3 h-3 ml-1" /> إغلاق
            </Button>
            <div className="flex items-center gap-2">
              {Object.keys(formErrors).length > 0 && (
                <span className="text-[10px] text-red-500 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> {Object.keys(formErrors).length} خطأ في البيانات
                </span>
              )}
              <Button
                size="sm"
                className="h-8 text-xs px-6 gap-2 bg-blue-600 hover:bg-blue-700 shadow-sm"
                disabled={createMutation.isPending}
                onClick={() => {
                  if (!validateForm()) return;
                  createMutation.mutate({
                    code: form.code.trim(),
                    name: form.name.trim(),
                    nameEn: form.nameEn.trim() || undefined,
                    accountType: form.accountType,
                    nature: form.nature,
                    level: computedLevel,
                    parentId: form.parentId && form.parentId !== "none" ? parseInt(form.parentId) : undefined,
                    isParent: form.accountLevelType !== "sub",
                    allowPosting: form.accountLevelType === "sub" ? form.allowPosting : false,
                    costCenterType: form.costCenterType,
                    isActive: form.status === "active",
                    notes: form.notes.trim() || undefined,
                  });
                }}>
                {createMutation.isPending
                  ? <><RefreshCw className="w-3 h-3 animate-spin" /> جارٍ الحفظ...</>
                  : <><Check className="w-3 h-3" /> حفظ الحساب</>}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Export Dialog ── */}
      <ExportOptionsDialog
        open={showExport}
        onClose={() => setShowExport(false)}
        accounts={(listQuery.data ?? []) as AccountForExport[]}
        companyName={companyName}
        userName={userName}
      />
    </div>
  );
}
// ─── Account Statement (كشف حساب أستاذ) ───────────────────────────────────────
function AccountLedgerPage({
  initialAccountId, initialFromDate, initialToDate,
}: {
  initialAccountId?: number | null;
  initialFromDate?: string;
  initialToDate?: string;
} = {}) {
  const accountsQuery = trpc.accounts.list.useQuery();
  const leafAccounts  = accountsQuery.data?.filter(a => a.allowPosting) ?? [];

  // Filter state
  const [fromAccountId, setFromAccountId] = useState<number | null>(initialAccountId ?? null);
  const [toAccountId,   setToAccountId]   = useState<number | null>(null);
  const [fromDate,      setFromDate]      = useState(initialFromDate ?? "");
  const [toDate,        setToDate]        = useState(initialToDate   ?? "");
  const [subTitle,      setSubTitle]      = useState("");
  const [currency,      setCurrency]      = useState("SAR");
  const [showColors,    setShowColors]    = useState(true);
  const [fontSize,      setFontSize]      = useState<"sm"|"md"|"lg">("md");

  // View mode: "filters" | "results"
  const [view, setView] = useState<"filters"|"results">(
    initialAccountId ? "results" : "filters"
  );

  // Queried snapshot (what was actually run)
  const [queried, setQueried] = useState<{accountId:number;fromDate:string;toDate:string}|null>(
    initialAccountId ? { accountId: initialAccountId, fromDate: initialFromDate ?? "", toDate: initialToDate ?? "" } : null
  );

  const stmtQuery = trpc.accounting.accountStatement.useQuery(
    { accountId: queried?.accountId ?? 0, fromDate: queried?.fromDate ? new Date(queried.fromDate) : undefined, toDate: queried?.toDate ? new Date(queried.toDate) : undefined },
    { enabled: !!queried }
  );

  const queriedAccount = leafAccounts.find(a => a.id === queried?.accountId);

  let runningBalance = 0;
  const rows = (stmtQuery.data ?? []).map(l => {
    runningBalance += (parseFloat(l.debit ?? "0") - parseFloat(l.credit ?? "0"));
    return { ...l, runningBalance };
  });

  const handleRun = () => {
    if (!fromAccountId) return;
    setQueried({ accountId: fromAccountId, fromDate, toDate });
    setView("results");
  };

  const handleReset = () => {
    setFromAccountId(null);
    setToAccountId(null);
    setFromDate("");
    setToDate("");
    setSubTitle("");
    setQueried(null);
    setView("filters");
  };

  const D  = showColors ? "#C0392B" : "#374151";
  const C  = showColors ? "#1A7A4A" : "#374151";
  const fs = fontSize === "sm" ? 11 : fontSize === "lg" ? 14 : 12;

  const CURRENCIES = [
    { code: "SAR", name: "ريال سعودي" },
    { code: "USD", name: "دولار أمريكي" },
    { code: "EUR", name: "يورو" },
    { code: "GBP", name: "جنيه إسترليني" },
    { code: "AED", name: "درهم إماراتي" },
    { code: "KWD", name: "دينار كويتي" },
    { code: "BHD", name: "دينار بحريني" },
    { code: "OMR", name: "ريال عُماني" },
    { code: "QAR", name: "ريال قطري" },
    { code: "EGP", name: "جنيه مصري" },
    { code: "JOD", name: "دينار أردني" },
    { code: "TRY", name: "ليرة تركية" },
  ];

  const fieldRow:   CSSProperties = { display: "flex", alignItems: "center", marginBottom: 6 };
  const fieldLabel: CSSProperties = { width: 130, textAlign: "right", fontSize: 12, fontWeight: 600, color: "#374151", paddingLeft: 10, flexShrink: 0 };
  const fieldInput: CSSProperties = { flex: 1, height: 26, fontSize: 12, border: "1px solid #9CA3AF", borderRadius: 2, padding: "0 6px", background: "#fff", fontFamily: "'Cairo',Tahoma,sans-serif", direction: "rtl" };
  const panelStyle: CSSProperties = { background: "#F9FAFB", border: "1px solid #D1D5DB", borderRadius: 4, padding: "14px 16px", marginBottom: 12 };
  const sTitle:     CSSProperties = { fontSize: 11, fontWeight: 700, color: "#6B7280", marginBottom: 10, borderBottom: "1px solid #E5E7EB", paddingBottom: 5 };
  const selStyle:   CSSProperties = { height: 26, fontSize: 12, direction: "rtl" as const };

  return (
    <div style={{ fontFamily: "'Cairo',Tahoma,sans-serif", direction: "rtl", padding: 8 }}>

      {/* ── Header ── */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, borderBottom: "2px solid #2563EB", paddingBottom: 8 }}>
        <FileText style={{ width: 18, height: 18, color: "#2563EB" }} />
        <span style={{ fontSize: 15, fontWeight: 700, color: "#1E3A5F" }}>كشف حساب أستاذ</span>
        <span style={{ marginRight: "auto", fontSize: 11, color: "#9CA3AF" }}>accstat.sysrep</span>
        {view === "results" && (
          <button onClick={() => setView("filters")}
            style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, padding: "4px 12px", border: "1px solid #D1D5DB", borderRadius: 4, background: "#fff", cursor: "pointer", color: "#374151", fontFamily: "'Cairo',Tahoma,sans-serif" }}>
            <Search style={{ width: 12, height: 12 }} /> تعديل الضوابط
          </button>
        )}
      </div>

      {/* ══ FILTER PANEL ══ */}
      {view === "filters" && (
        <>
          <div style={panelStyle}>
            <p style={sTitle}>ضوابط التقرير</p>

            {/* dates */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 32px", marginBottom: 6 }}>
              <div style={fieldRow}>
                <span style={fieldLabel}>تاريخ أول الفترة</span>
                <div style={{ flex: 1 }}><DateSegmentInput value={fromDate} onChange={setFromDate} standalone className="h-6 text-xs" /></div>
              </div>
              <div style={fieldRow}>
                <span style={fieldLabel}>تاريخ نهاية الفترة</span>
                <div style={{ flex: 1 }}><DateSegmentInput value={toDate} onChange={setToDate} standalone className="h-6 text-xs" /></div>
              </div>
              <PeriodPresets className="mt-1" from={fromDate} to={toDate} onPick={(from, to) => { setFromDate(from); setToDate(to); }} />
            </div>

            {/* account range */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 32px", marginBottom: 6 }}>
              <div style={fieldRow}>
                <span style={fieldLabel}>من حساب</span>
                <div style={{ flex: 1 }}>
                  <Select value={fromAccountId?.toString() ?? ""} onValueChange={v => setFromAccountId(v ? parseInt(v) : null)}>
                    <SelectTrigger style={selStyle}><SelectValue placeholder="من..." /></SelectTrigger>
                    <SelectContent>
                      {leafAccounts.map(a => <SelectItem key={a.id} value={a.id.toString()}>{a.code} - {a.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div style={fieldRow}>
                <span style={fieldLabel}>إلى حساب</span>
                <div style={{ flex: 1 }}>
                  <Select value={toAccountId?.toString() ?? ""} onValueChange={v => setToAccountId(v ? parseInt(v) : null)}>
                    <SelectTrigger style={selStyle}><SelectValue placeholder="إلى..." /></SelectTrigger>
                    <SelectContent>
                      {leafAccounts.map(a => <SelectItem key={a.id} value={a.id.toString()}>{a.code} - {a.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            {/* cost center + currency */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 32px", marginBottom: 6 }}>
              <div style={fieldRow}>
                <span style={fieldLabel}>مركز التكلفة</span>
                <input style={fieldInput} disabled placeholder="الكل" />
              </div>
              <div style={fieldRow}>
                <span style={fieldLabel}>العملة</span>
                <div style={{ flex: 1 }}>
                  <Select value={currency} onValueChange={setCurrency}>
                    <SelectTrigger style={selStyle}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CURRENCIES.map(c => (
                        <SelectItem key={c.code} value={c.code}>{c.code} — {c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            {/* subtitle */}
            <div style={fieldRow}>
              <span style={fieldLabel}>عنوان فرعي</span>
              <input style={fieldInput} value={subTitle} onChange={e => setSubTitle(e.target.value)} placeholder="اختياري..." />
            </div>

            {/* style options */}
            <div style={{ display: "flex", alignItems: "center", gap: 24, marginTop: 10, paddingTop: 8, borderTop: "1px solid #E5E7EB" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#374151" }}>حجم الخط</span>
                <select value={fontSize} onChange={e => setFontSize(e.target.value as any)}
                  style={{ height: 24, fontSize: 11, border: "1px solid #9CA3AF", borderRadius: 2, padding: "0 4px", background: "#fff" }}>
                  <option value="sm">صغير</option>
                  <option value="md">طبيعي</option>
                  <option value="lg">كبير</option>
                </select>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, cursor: "pointer" }}>
                <input type="checkbox" checked={showColors} onChange={e => setShowColors(e.target.checked)} />
                <span style={{ color: "#374151", fontWeight: 600 }}>إظهار الألوان</span>
              </label>
            </div>
          </div>

          {/* action buttons */}
          <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
            <button onClick={handleRun} disabled={!fromAccountId}
              style={{ padding: "7px 32px", background: fromAccountId ? "#2563EB" : "#9CA3AF", color: "#fff", border: "none", borderRadius: 4, fontSize: 13, fontWeight: 700, cursor: fromAccountId ? "pointer" : "not-allowed", fontFamily: "'Cairo',Tahoma,sans-serif", display: "flex", alignItems: "center", gap: 6 }}>
              <Search style={{ width: 13, height: 13 }} /> تشغيل (F5)
            </button>
            <button onClick={handleReset}
              style={{ padding: "7px 20px", background: "#fff", color: "#374151", border: "1px solid #D1D5DB", borderRadius: 4, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "'Cairo',Tahoma,sans-serif" }}>
              إلغاء الأمر
            </button>
          </div>
        </>
      )}

      {/* ══ RESULTS ══ */}
      {view === "results" && queried && queriedAccount && (
        <div style={{ border: "1px solid #D1D5DB", borderRadius: 4, overflow: "hidden" }}>
          {/* report header */}
          <div style={{ background: "#1E3A5F", color: "#fff", textAlign: "center", padding: "10px 16px" }}>
            <p style={{ fontSize: fs + 2, fontWeight: 700, margin: 0 }}>كشف حساب أستاذ</p>
            {subTitle && <p style={{ fontSize: fs, margin: "2px 0 0", opacity: 0.85 }}>{subTitle}</p>}
            <p style={{ fontSize: fs + 1, margin: "4px 0 0", opacity: 0.9 }}>{queriedAccount.code} — {queriedAccount.name}</p>
            {queried.fromDate && queried.toDate && (
              <p style={{ fontSize: fs - 1, margin: "2px 0 0", opacity: 0.7 }}>الفترة: من {queried.fromDate} إلى {queried.toDate}</p>
            )}
          </div>

          {/* table */}
          {stmtQuery.isLoading ? (
            <div style={{ textAlign: "center", padding: 40, color: "#9CA3AF", fontSize: 12 }}>جاري تحميل البيانات...</div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: fs, direction: "rtl" }}>
                <thead>
                  <tr style={{ background: "#4B5563", color: "#fff" }}>
                    {["التاريخ","بناءً على","نوع المستند","الشرح","مدين","دائن","الرصيد"].map((h, i) => (
                      <th key={i} style={{ padding: "7px 10px", textAlign: i >= 4 ? "center" : "right", fontWeight: 600, whiteSpace: "nowrap",
                        color: showColors && i === 4 ? "#FCA5A5" : showColors && i === 5 ? "#6EE7B7" : "#fff" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr><td colSpan={7} style={{ textAlign: "center", padding: "40px 0", color: "#9CA3AF", fontSize: 12 }}>لا توجد حركات في هذه الفترة</td></tr>
                  ) : rows.map((r, i) => {
                    const d = parseFloat(r.debit ?? "0"), c = parseFloat(r.credit ?? "0");
                    const fmt = (n: number) => n > 0 ? n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—";
                    return (
                      <tr key={i} style={{ background: i % 2 === 0 ? "#fff" : "#F3F8FE", borderBottom: "1px solid #F3F4F6" }}>
                        <td style={{ padding: "5px 10px", whiteSpace: "nowrap" }}>{fmtDate(r.entryDate)}</td>
                        <td style={{ padding: "5px 10px", fontFamily: "monospace", color: "#2563EB", whiteSpace: "nowrap" }}>{(r as any).reference ?? r.entryNumber}</td>
                        <td style={{ padding: "5px 10px" }}>{r.voucherType}</td>
                        <td style={{ padding: "5px 10px", color: "#374151", maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.description ?? "—"}</td>
                        <td style={{ padding: "5px 10px", textAlign: "center", color: D, fontWeight: d > 0 ? 700 : 400 }}>{fmt(d)}</td>
                        <td style={{ padding: "5px 10px", textAlign: "center", color: C, fontWeight: c > 0 ? 700 : 400 }}>{fmt(c)}</td>
                        <td style={{ padding: "5px 10px", textAlign: "center", fontWeight: 700,
                          color: r.runningBalance === 0 ? "#9CA3AF" : r.runningBalance < 0 ? C : D }}>
                          {r.runningBalance === 0 ? "—"
                            : r.runningBalance < 0
                              ? `(${Math.abs(r.runningBalance).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})})`
                              : r.runningBalance.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {rows.length > 0 && (() => {
                  const totD = rows.reduce((s,r) => s + parseFloat(r.debit ?? "0"), 0);
                  const totC = rows.reduce((s,r) => s + parseFloat(r.credit ?? "0"), 0);
                  const fmt2 = (n:number) => n.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
                  return (
                    <tfoot>
                      <tr style={{ background: "#374151", color: "#fff", fontWeight: 700 }}>
                        <td colSpan={4} style={{ padding: "6px 10px", textAlign: "right" }}>الإجمالي</td>
                        <td style={{ padding: "6px 10px", textAlign: "center", color: showColors ? "#FCA5A5" : "#fff" }}>{fmt2(totD)}</td>
                        <td style={{ padding: "6px 10px", textAlign: "center", color: showColors ? "#6EE7B7" : "#fff" }}>{fmt2(totC)}</td>
                        <td style={{ padding: "6px 10px" }}></td>
                      </tr>
                    </tfoot>
                  );
                })()}
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Cost Centers (مراكز التكلفة) ─────────────────────────────────────────────
type CostCenterRow = { id: number; code: string; name: string; name2: string | null; centerType: string; parentId: number | null; level: number; notes: string | null; category1: string | null; category2: string | null; category3: string | null };
type CostCenterForm = { id?: number; code: string; name: string; name2: string; centerType: "root" | "general" | "branch"; parentId: number | null; notes: string; category1: string; category2: string; category3: string };
const CENTER_TYPES = { root: "جذري", general: "عام", branch: "فرعي" } as const;
const NEW_CENTER = (parent?: CostCenterRow): CostCenterForm => ({ code: "", name: "", name2: "", centerType: parent ? "branch" : "root", parentId: parent?.id ?? null, notes: "", category1: "", category2: "", category3: "" });
const centerForm = (c: CostCenterRow): CostCenterForm => ({ id: c.id, code: c.code, name: c.name, name2: c.name2 ?? "", centerType: (c.centerType in CENTER_TYPES ? c.centerType : "branch") as CostCenterForm["centerType"], parentId: c.parentId, notes: c.notes ?? "", category1: c.category1 ?? "", category2: c.category2 ?? "", category3: c.category3 ?? "" });
/** The centres in tree order: each under the one it sits in; any whose parent is gone at the end. */
const centerTree = (all: CostCenterRow[]) => { const out: CostCenterRow[] = []; const walk = (parent: number | null) => all.filter(c => c.parentId === parent).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true })).forEach(c => { out.push(c); walk(c.id); }); walk(null); return out.concat(all.filter(c => !out.includes(c))); };

/** «أرصدة»: what was posted to the centre and those under it, by account. */
function CostCenterBalances({ id }: { id: number }) {
  const { data, isLoading } = trpc.costCenters.balances.useQuery({ id });
  if (isLoading) return <p className="py-6 text-center text-sm text-muted-foreground">جارٍ التحميل...</p>;
  if (!data?.rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">لا توجد حركات مرحّلة على هذا المركز{data && data.centres > 1 ? " ولا على المراكز التي تصب فيه" : ""}.</p>;
  const debit = data.rows.reduce((s, r) => s + r.debit, 0), credit = data.rows.reduce((s, r) => s + r.credit, 0);
  const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <ListTable heads={["الحساب", "مدين", "دائن", "الرصيد", "عدد الحركات"]}>
      {data.rows.map(r => <tr key={r.code ?? "-"} className="border-t"><td className="p-2"><span className="font-mono">{r.code}</span> {r.name}</td><td className="p-2 text-left" dir="ltr">{fmt(r.debit)}</td><td className="p-2 text-left" dir="ltr">{fmt(r.credit)}</td><td className="p-2 text-left font-semibold" dir="ltr">{fmt(r.debit - r.credit)}</td><td className="p-2">{r.lines}</td></tr>)}
      <tr className="border-t-2 bg-muted/60 font-bold"><td className="p-2">الإجمالي{data.centres > 1 ? ` (${data.centres} مراكز)` : ""}</td><td className="p-2 text-left" dir="ltr">{fmt(debit)}</td><td className="p-2 text-left" dir="ltr">{fmt(credit)}</td><td className="p-2 text-left" dir="ltr">{fmt(debit - credit)}</td><td className="p-2" /></tr>
    </ListTable>
  );
}

/** The cost centre's card, as Aswaq's: its description, type and place, categories; notes; balances. */
function CostCenterWindow({ start, all, onClose, onPrint }: { start: CostCenterForm; all: CostCenterRow[]; onClose: () => void; onPrint: () => void }) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState(start); const set = (values: Partial<CostCenterForm>) => setForm(now => ({ ...now, ...values }));
  const save = trpc.costCenters.save.useMutation({
    onSuccess: async row => { toast.success(form.id ? "تم حفظ مركز التكلفة" : "تمت إضافة مركز التكلفة"); await utils.costCenters.list.invalidate(); setForm(centerForm(row as CostCenterRow)); },
    onError: e => toast.error(e.message),
  });
  const remove = trpc.costCenters.delete.useMutation({
    onSuccess: async () => { toast.success("تم حذف مركز التكلفة"); await utils.costCenters.list.invalidate(); onClose(); },
    onError: e => toast.error(e.message),
  });
  const tree = centerTree(all);
  // Under itself or one of its own it cannot go; nor under a branch centre.
  const own = new Set<number>(); if (form.id) { own.add(form.id); for (const c of tree) if (c.parentId && own.has(c.parentId)) own.add(c.id); }
  const parents = tree.filter(c => c.centerType !== "branch" && !own.has(c.id));
  const parent = all.find(c => c.id === form.parentId);
  const level = form.centerType === "root" || !parent ? 1 : parent.level + 1;
  const records: FormRecords = { ids: tree.map(c => c.id), current: form.id ?? null, onOpen: id => { const c = all.find(x => x.id === id); if (c) setForm(centerForm(c)); } };
  const submit = () => {
    if (form.centerType !== "root" && !form.parentId && parents.length && !confirm("المركز لا يصب في مركز أعلى، فسيكون في أعلى الشجرة. متابعة؟")) return;
    save.mutate({ ...form, parentId: form.centerType === "root" ? null : form.parentId });
  };
  return (
    <FormWindow wide icon={Building} title={form.id ? `مركز التكلفة ${form.code}` : "إضافة مركز تكلفة"} hint="جذري في أعلى الشجرة، عام تصب فيه مراكز أخرى، فرعي يُرحَّل عليه."
      saving={save.isPending} records={records} onNew={() => setForm(NEW_CENTER())} onDuplicate={form.id ? () => setForm({ ...form, id: undefined, code: "" }) : undefined}
      onDelete={form.id ? () => { if (confirm(`حذف مركز التكلفة ${form.code} - ${form.name}؟`)) remove.mutate({ id: form.id! }); } : undefined}
      onPrint={onPrint} onClose={onClose} onSubmit={submit}>
      <FormTab id="main" label="نافذة رئيسية">
        <FormSection title="مواصفات">
          <CenterField label="رقم"><Input required maxLength={30} dir="ltr" value={form.code} onChange={e => set({ code: e.target.value })} /></CenterField>
          <CenterField label="إسم 1"><Input required maxLength={255} value={form.name} onChange={e => set({ name: e.target.value })} /></CenterField>
          <CenterField label="إسم 2" wide><Input maxLength={255} value={form.name2} onChange={e => set({ name2: e.target.value })} /></CenterField>
        </FormSection>
        <FormSection title="النوع والمكان">
          <div role="radiogroup" aria-label="النوع" className="flex items-center gap-5">
            {(Object.keys(CENTER_TYPES) as CostCenterForm["centerType"][]).map(t => (
              <label key={t} className="flex cursor-pointer items-center gap-1.5 text-sm"><input type="radio" name="centerType" checked={form.centerType === t} onChange={() => set({ centerType: t, parentId: t === "root" ? null : form.parentId })} />{CENTER_TYPES[t]}</label>
            ))}
          </div>
          <CenterField label="يصب في">
            <select aria-label="يصب في" className={CENTER_FIELD} disabled={form.centerType === "root"} value={form.parentId ?? ""} onChange={e => set({ parentId: Number(e.target.value) || null })}>
              <option value="">لا شيء (أعلى الشجرة)</option>
              {parents.map(c => <option key={c.id} value={c.id}>{" ".repeat((c.level - 1) * 3)}{c.code} - {c.name}</option>)}
            </select>
          </CenterField>
          <CenterField label="المستوى"><b className="h-9 leading-9">{level}</b></CenterField>
        </FormSection>
      </FormTab>
      <FormTab id="extra" label="وصف إضافي">
        <FormSection title="فئات" hint="اختيارية، لتجميع المراكز في التقارير.">
          <CenterField label="فئة 1"><Input maxLength={100} value={form.category1} onChange={e => set({ category1: e.target.value })} /></CenterField>
          <CenterField label="فئة 2"><Input maxLength={100} value={form.category2} onChange={e => set({ category2: e.target.value })} /></CenterField>
          <CenterField label="فئة 3"><Input maxLength={100} value={form.category3} onChange={e => set({ category3: e.target.value })} /></CenterField>
        </FormSection>
        <FormSection title="ملاحظات"><CenterField label="ملاحظات" wide><Textarea rows={6} maxLength={2000} value={form.notes} onChange={e => set({ notes: e.target.value })} /></CenterField></FormSection>
      </FormTab>
      <FormTab id="balances" label="أرصدة">
        {form.id ? <CostCenterBalances id={form.id} /> : <p className="py-6 text-center text-sm text-muted-foreground">تظهر الأرصدة بعد حفظ المركز.</p>}
      </FormTab>
    </FormWindow>
  );
}
const CENTER_FIELD = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
function CenterField({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return <label className={`grid gap-1 text-sm ${wide ? "md:col-span-2" : ""}`}><span className="text-xs text-muted-foreground">{label}</span>{children}</label>;
}

function CostCentersPage() {
  const listQuery = trpc.costCenters.list.useQuery();
  const { data: org } = trpc.orgs.currentOrg.useQuery();
  const utils = trpc.useUtils();
  const [editing, setEditing] = useState<CostCenterForm | null>(null);
  const [search, setSearch] = useState("");
  const remove = trpc.costCenters.delete.useMutation({
    onSuccess: async () => { toast.success("تم حذف مركز التكلفة"); await utils.costCenters.list.invalidate(); },
    onError: e => toast.error(e.message),
  });
  const all = (listQuery.data ?? []) as CostCenterRow[];
  const tree = centerTree(all);
  const byId = new Map(all.map(c => [c.id, c]));
  const q = search.trim().toLowerCase();
  const shown = q ? tree.filter(c => [c.code, c.name, c.name2, c.category1, c.category2, c.category3].some(v => v?.toLowerCase().includes(q))) : tree;
  // «دليل مراكز التكلفة», as Aswaq prints it.
  const print = () => printReport({ title: "دليل مراكز التكلفة", period: `${all.length} مركز`, company: String(org?.name ?? ""), heads: ["الكود", "الاسم", "يصب في", "المستوى", "النوع"],
    rows: tree.map(c => [c.code, `${" ".repeat((c.level - 1) * 4)}${c.name}`, c.parentId ? byId.get(c.parentId)?.code ?? "" : "", String(c.level), CENTER_TYPES[c.centerType as keyof typeof CENTER_TYPES] ?? c.centerType]) });
  return (
    <div className="space-y-3" dir="rtl">
      {editing && <CostCenterWindow start={editing} all={all} onClose={() => setEditing(null)} onPrint={print} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold"><Building className="h-4 w-4 text-primary" /> مراكز التكلفة</h3>
        <div className="flex items-center gap-2">
          <div className="relative"><Search className="pointer-events-none absolute right-2 top-2 h-4 w-4 text-muted-foreground" /><Input aria-label="بحث في مراكز التكلفة" value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث بالرقم أو الاسم أو الفئة..." className="h-8 w-64 pr-8 text-xs" /></div>
          <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={print} disabled={!all.length}><Printer className="h-3.5 w-3.5" /> طباعة الدليل</Button>
          <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setEditing(NEW_CENTER())}><Plus className="h-3.5 w-3.5" /> إضافة مركز تكلفة</Button>
        </div>
      </div>
      <ListTable heads={["رقم", "إسم 1", "إسم 2", "النوع", "يصب في", "المستوى", "الفئات", ""]}
        empty={listQuery.isLoading ? "جارٍ التحميل..." : !shown.length && (q ? "لا توجد مراكز مطابقة للبحث" : "لا توجد مراكز تكلفة. ابدأ بمركز جذري، ثم مراكز عامة وفرعية تصب فيه.")}>
        {shown.map(c => (
          <tr key={c.id} className="cursor-pointer border-t hover:bg-primary/5" onClick={() => setEditing(centerForm(c))}>
            <td className="p-2 font-mono text-primary" dir="ltr">{c.code}</td>
            <td className="p-2 font-semibold" style={{ paddingRight: `${0.5 + (c.level - 1) * 1.25}rem` }}>{c.level > 1 && <span className="text-muted-foreground">↳ </span>}{c.name}</td>
            <td className="p-2 text-muted-foreground">{c.name2 || "-"}</td>
            <td className="p-2"><Badge variant={c.centerType === "root" ? "default" : c.centerType === "general" ? "secondary" : "outline"} className="text-xs">{CENTER_TYPES[c.centerType as keyof typeof CENTER_TYPES] ?? c.centerType}</Badge></td>
            <td className="p-2 font-mono" dir="ltr">{c.parentId ? byId.get(c.parentId)?.code ?? "-" : "-"}</td>
            <td className="p-2">{c.level}</td>
            <td className="p-2 text-xs text-muted-foreground">{[c.category1, c.category2, c.category3].filter(Boolean).join("، ") || "-"}</td>
            <td className="p-2" onClick={e => e.stopPropagation()}>
              <div className="flex gap-1">
                {c.centerType !== "branch" && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`مركز تحت ${c.name}`} title="إضافة مركز يصب فيه" onClick={() => setEditing(NEW_CENTER(c))}><Plus className="h-3.5 w-3.5" /></Button>}
                <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" aria-label={`حذف ${c.name}`} title="حذف" disabled={remove.isPending} onClick={() => { if (confirm(`حذف مركز التكلفة ${c.code} - ${c.name}؟`)) remove.mutate({ id: c.id }); }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            </td>
          </tr>
        ))}
      </ListTable>
    </div>
  );
}

// ─── Analytic codes (الأكواد التحليلية) ─────────────────────────────────────────
type AnalyticRow = { id: number; code: string; name: string; name2: string | null; parentId: number | null; level: number; usable: boolean; accountId: number | null; costCenterId: number | null; notes: string | null };
type AnalyticForm = { id?: number; code: string; name: string; name2: string; parentId: number | null; usable: boolean; accountId: number | null; costCenterId: number | null; notes: string };
const NEW_ANALYTIC = (parent?: AnalyticRow): AnalyticForm => ({ code: "", name: "", name2: "", parentId: parent?.id ?? null, usable: true, accountId: parent?.accountId ?? null, costCenterId: parent?.costCenterId ?? null, notes: "" });
const analyticForm = (c: AnalyticRow): AnalyticForm => ({ id: c.id, code: c.code, name: c.name, name2: c.name2 ?? "", parentId: c.parentId, usable: c.usable, accountId: c.accountId, costCenterId: c.costCenterId, notes: c.notes ?? "" });
const analyticTree = (all: AnalyticRow[]) => { const out: AnalyticRow[] = []; const walk = (parent: number | null) => all.filter(c => c.parentId === parent).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true })).forEach(c => { out.push(c); walk(c.id); }); walk(null); return out.concat(all.filter(c => !out.includes(c))); };
const SOURCE_NAMES: Record<string, string> = { sales_invoice: "فاتورة مبيعات", purchase_invoice: "فاتورة مشتريات", receipt_voucher: "سند قبض", payment_voucher: "سند صرف", sales_return: "مردود مبيعات", purchase_return: "مردود مشتريات", fixed_asset: "مستند أصول" };

/** The documents a code and those under it were used on, as Aswaq's card lists them. */
function AnalyticMovement({ id }: { id: number }) {
  const { data, isLoading } = trpc.analyticCodes.movement.useQuery({ id });
  const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (isLoading) return <p className="py-4 text-center text-sm text-muted-foreground">جارٍ التحميل...</p>;
  if (!data?.rows.length) return <p className="py-4 text-center text-sm text-muted-foreground">لم يُستخدم هذا الكود في أي مستند بعد.</p>;
  const debit = data.rows.reduce((s, r) => s + r.debit, 0), credit = data.rows.reduce((s, r) => s + r.credit, 0);
  return (
    <ListTable heads={["نوع المستند", "رقم المستند", "تاريخ التحرير", "المصدر", "مرحّل", "مدين", "دائن"]}>
      {data.rows.map(r => (
        <tr key={r.id} className="border-t">
          <td className="p-2">{r.kind === "auto" ? "قيد آلي" : "سند قيد"}</td>
          <td className="p-2 font-mono" dir="ltr">{r.number}</td>
          <td className="p-2" dir="ltr">{String(r.date).slice(0, 10)}</td>
          <td className="p-2">{r.source ? `${SOURCE_NAMES[r.source] ?? r.source}${r.sourceNumber ? ` ${r.sourceNumber}` : ""}` : "-"}</td>
          <td className="p-2">{r.status === "posted" ? "نعم" : "لا"}</td>
          <td className="p-2 text-left" dir="ltr">{fmt(r.debit)}</td>
          <td className="p-2 text-left" dir="ltr">{fmt(r.credit)}</td>
        </tr>
      ))}
      <tr className="border-t-2 bg-muted/60 font-bold"><td className="p-2" colSpan={5}>الإجمالي{data.codes > 1 ? ` (${data.codes} أكواد)` : ""}، الصافي {fmt(debit - credit)}</td><td className="p-2 text-left" dir="ltr">{fmt(debit)}</td><td className="p-2 text-left" dir="ltr">{fmt(credit)}</td></tr>
    </ListTable>
  );
}

/** The analytic code's card, as Aswaq's: its description; where it sits and whether lines may carry it; its account and cost centre; the documents it is on. */
function AnalyticWindow({ start, all, onClose }: { start: AnalyticForm; all: AnalyticRow[]; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState(start); const set = (values: Partial<AnalyticForm>) => setForm(now => ({ ...now, ...values }));
  const { data: accounts } = trpc.accounts.list.useQuery(undefined, { staleTime: 60_000 });
  const { data: centres } = trpc.costCenters.list.useQuery(undefined, { staleTime: 60_000 });
  const save = trpc.analyticCodes.save.useMutation({
    onSuccess: async row => { toast.success(form.id ? "تم حفظ الكود التحليلي" : "تمت إضافة الكود التحليلي"); await utils.analyticCodes.list.invalidate(); setForm(analyticForm(row as AnalyticRow)); },
    onError: e => toast.error(e.message),
  });
  const remove = trpc.analyticCodes.delete.useMutation({
    onSuccess: async () => { toast.success("تم حذف الكود التحليلي"); await utils.analyticCodes.list.invalidate(); onClose(); },
    onError: e => toast.error(e.message),
  });
  const tree = analyticTree(all);
  const own = new Set<number>(); if (form.id) { own.add(form.id); for (const c of tree) if (c.parentId && own.has(c.parentId)) own.add(c.id); }
  const parent = all.find(c => c.id === form.parentId);
  const postable = (accounts ?? []).filter(a => !a.isParent).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
  const records: FormRecords = { ids: tree.map(c => c.id), current: form.id ?? null, onOpen: id => { const c = all.find(x => x.id === id); if (c) setForm(analyticForm(c)); } };
  return (
    <FormWindow wide icon={Tags} title={form.id ? `الكود التحليلي ${form.code}` : "إضافة كود تحليلي"} hint="لتجميع حركة مشروع أو عقد أو أصل عبر كل الحسابات ومراكز التكلفة."
      saving={save.isPending} records={records} onNew={() => setForm(NEW_ANALYTIC())} onDuplicate={form.id ? () => setForm({ ...form, id: undefined, code: "" }) : undefined}
      onDelete={form.id ? () => { if (confirm(`حذف الكود التحليلي ${form.code} - ${form.name}؟`)) remove.mutate({ id: form.id! }); } : undefined}
      onClose={onClose} onSubmit={() => save.mutate(form)}>
      <FormSection title="مواصفات">
        <CenterField label="مسلسل"><Input required maxLength={30} dir="ltr" value={form.code} onChange={e => set({ code: e.target.value })} /></CenterField>
        <CenterField label="إسم 1"><Input required maxLength={255} value={form.name} onChange={e => set({ name: e.target.value })} /></CenterField>
        <CenterField label="إسم 2" wide><Input maxLength={255} value={form.name2} onChange={e => set({ name2: e.target.value })} /></CenterField>
      </FormSection>
      <FormSection title="متغيرات">
        <CenterField label="يصب في">
          <select aria-label="يصب في" className={CENTER_FIELD} value={form.parentId ?? ""} onChange={e => set({ parentId: Number(e.target.value) || null })}>
            <option value="">لا شيء (أعلى الشجرة)</option>
            {tree.filter(c => !own.has(c.id)).map(c => <option key={c.id} value={c.id}>{" ".repeat((c.level - 1) * 3)}{c.code} - {c.name}</option>)}
          </select>
        </CenterField>
        <CenterField label="مستوى"><b className="h-9 leading-9">{parent ? parent.level + 1 : 1}</b></CenterField>
        <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={form.usable} onChange={e => set({ usable: e.target.checked })} />يمكن استخدامه على سطور القيود</label>
      </FormSection>
      <FormSection title="حساب" hint="اختياريان: يملآن سطر القيد عند اختيار الكود إن كانا فارغين.">
        <CenterField label="كود الحساب">
          <select aria-label="كود الحساب" className={CENTER_FIELD} value={form.accountId ?? ""} onChange={e => set({ accountId: Number(e.target.value) || null })}>
            <option value="">بدون</option>{postable.map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}
          </select>
        </CenterField>
        <CenterField label="كود مركز التكلفة">
          <select aria-label="كود مركز التكلفة" className={CENTER_FIELD} value={form.costCenterId ?? ""} onChange={e => set({ costCenterId: Number(e.target.value) || null })}>
            <option value="">بدون</option>{(centres ?? []).filter(c => c.centerType === "branch").map(c => <option key={c.id} value={c.id}>{c.code} - {c.name}</option>)}
          </select>
        </CenterField>
      </FormSection>
      <FormSection title="المستندات">
        <div className="md:col-span-2">{form.id ? <AnalyticMovement id={form.id} /> : <p className="py-4 text-center text-sm text-muted-foreground">تظهر المستندات بعد حفظ الكود.</p>}</div>
      </FormSection>
    </FormWindow>
  );
}

function AnalyticCodesPage() {
  const listQuery = trpc.analyticCodes.list.useQuery();
  const utils = trpc.useUtils();
  const [editing, setEditing] = useState<AnalyticForm | null>(null);
  const [search, setSearch] = useState("");
  const remove = trpc.analyticCodes.delete.useMutation({
    onSuccess: async () => { toast.success("تم حذف الكود التحليلي"); await utils.analyticCodes.list.invalidate(); },
    onError: e => toast.error(e.message),
  });
  const all = (listQuery.data ?? []) as AnalyticRow[];
  const tree = analyticTree(all);
  const byId = new Map(all.map(c => [c.id, c]));
  const q = search.trim().toLowerCase();
  const shown = q ? tree.filter(c => [c.code, c.name, c.name2].some(v => v?.toLowerCase().includes(q))) : tree;
  return (
    <div className="space-y-3" dir="rtl">
      {editing && <AnalyticWindow start={editing} all={all} onClose={() => setEditing(null)} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold"><Tags className="h-4 w-4 text-primary" /> الأكواد التحليلية</h3>
        <div className="flex items-center gap-2">
          <div className="relative"><Search className="pointer-events-none absolute right-2 top-2 h-4 w-4 text-muted-foreground" /><Input aria-label="بحث في الأكواد التحليلية" value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث بالمسلسل أو الاسم..." className="h-8 w-64 pr-8 text-xs" /></div>
          <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setEditing(NEW_ANALYTIC())}><Plus className="h-3.5 w-3.5" /> إضافة كود تحليلي</Button>
        </div>
      </div>
      <ListTable heads={["مسلسل", "إسم 1", "إسم 2", "يصب في", "المستوى", "يُستخدم", ""]}
        empty={listQuery.isLoading ? "جارٍ التحميل..." : !shown.length && (q ? "لا توجد أكواد مطابقة للبحث" : "لا توجد أكواد تحليلية. أضف كودًا لكل مشروع أو عقد تريد متابعة حركته وربحيته.")}>
        {shown.map(c => (
          <tr key={c.id} className="cursor-pointer border-t hover:bg-primary/5" onClick={() => setEditing(analyticForm(c))}>
            <td className="p-2 font-mono text-primary" dir="ltr">{c.code}</td>
            <td className="p-2 font-semibold" style={{ paddingRight: `${0.5 + (c.level - 1) * 1.25}rem` }}>{c.level > 1 && <span className="text-muted-foreground">↳ </span>}{c.name}</td>
            <td className="p-2 text-muted-foreground">{c.name2 || "-"}</td>
            <td className="p-2 font-mono" dir="ltr">{c.parentId ? byId.get(c.parentId)?.code ?? "-" : "-"}</td>
            <td className="p-2">{c.level}</td>
            <td className="p-2">{c.usable ? "نعم" : <span className="text-muted-foreground">للتجميع</span>}</td>
            <td className="p-2" onClick={e => e.stopPropagation()}>
              <div className="flex gap-1">
                <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`كود تحت ${c.name}`} title="إضافة كود يصب فيه" onClick={() => setEditing(NEW_ANALYTIC(c))}><Plus className="h-3.5 w-3.5" /></Button>
                <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" aria-label={`حذف ${c.name}`} title="حذف" disabled={remove.isPending} onClick={() => { if (confirm(`حذف الكود التحليلي ${c.code} - ${c.name}؟`)) remove.mutate({ id: c.id }); }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            </td>
          </tr>
        ))}
      </ListTable>
    </div>
  );
}

// ─── Cost allocation for reports (توزيع التكاليف) ───────────────────────────────
/** How a rule weighs the centres it spreads over. */
const BASES: Array<[string, string, string]> = [
  ["equal", "بالتساوي", "على عدد المراكز"],
  ["sales", "حسب المبيعات", "إيرادات كل مركز في الفترة"],
  ["gross_profit", "حسب مجمل الربح", "إيرادات كل مركز ناقص تكلفة مبيعاته"],
  ["direct_expenses", "حسب المصروفات المباشرة", "مصروفات كل مركز نفسه في الفترة"],
  ["labour_hours", "حسب ساعات العمل", "عدد تكتبه لكل مركز"],
  ["machine_hours", "حسب ساعات تشغيل الماكينات", "عدد تكتبه لكل مركز"],
  ["area", "حسب المساحة بالمتر", "عدد تكتبه لكل مركز"],
  ["employees", "حسب عدد الموظفين", "عدد تكتبه لكل مركز"],
  ["fixed", "نسب ثابتة", "نسبة تكتبها لكل مركز، مجموعها 100%"],
];
type RuleBasis = "equal" | "sales" | "gross_profit" | "direct_expenses" | "labour_hours" | "machine_hours" | "area" | "employees" | "fixed";
const DRIVEN_BASES = ["labour_hours", "machine_hours", "area", "employees", "fixed"];
const round2 = (n: number) => Math.round(n * 100) / 100;
const basisName = (b: string) => BASES.find(x => x[0] === b)?.[1] ?? b;
type RuleForm = { id?: number; name: string; sourceCenterId: number | null; accountIds: number[]; targetCenterIds: number[]; basis: string; driverValues: Record<string, number>; step: number; effectiveFrom: string; effectiveTo: string; isActive: boolean; notes: string };
const firstOfYear = () => `${new Date().getFullYear()}-01-01`;
/** Today as the user's clock has it (an ISO date from UTC is yesterday just after midnight here). */
const localToday = () => new Date().toLocaleDateString("en-CA");
const NEW_RULE = (): RuleForm => ({ name: "", sourceCenterId: null, accountIds: [], targetCenterIds: [], basis: "equal", driverValues: {}, step: 1, effectiveFrom: firstOfYear(), effectiveTo: "", isActive: true, notes: "" });

/** A rule's card: what it spreads (a centre's amounts on chosen accounts), over which centres, by what, from when. */
function RuleWindow({ start, onClose }: { start: RuleForm; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data: centres = [] } = trpc.costCenters.list.useQuery(undefined, { staleTime: 60_000 });
  const { data: accounts = [] } = trpc.accounts.list.useQuery(undefined, { staleTime: 60_000 });
  const [form, setForm] = useState(start); const set = (v: Partial<RuleForm>) => setForm(f => ({ ...f, ...v }));
  const save = trpc.costAllocation.saveRule.useMutation({ onSuccess: async () => { toast.success("تم حفظ قاعدة التوزيع"); await utils.costAllocation.invalidate(); onClose(); }, onError: e => toast.error(e.message) });
  const remove = trpc.costAllocation.deleteRule.useMutation({ onSuccess: async () => { toast.success("تم حذف القاعدة"); await utils.costAllocation.invalidate(); onClose(); }, onError: e => toast.error(e.message) });
  // Expense accounts, and the groups above them (a group stands for its accounts).
  const expenseAccounts = accounts.filter(a => /expense/i.test(String(a.accountType ?? ""))).sort((a, b) => a.code < b.code ? -1 : 1).map(a => ({ id: a.id, name: `${a.code} - ${a.name}${a.isParent ? " (مجموعة)" : ""}` }));
  // Amounts sit on branch centres only, so a rule moves from one and to others.
  const postingCentres = centres.filter(c => c.centerType === "branch");
  const centreOptions = postingCentres.filter(c => c.id !== form.sourceCenterId).map(c => ({ id: c.id, name: `${c.code} - ${c.name}` }));
  const targets = form.targetCenterIds.length ? postingCentres.filter(c => form.targetCenterIds.includes(c.id)) : postingCentres.filter(c => c.id !== form.sourceCenterId);
  const driven = DRIVEN_BASES.includes(form.basis);
  const driverSum = targets.reduce((s, c) => s + (form.driverValues[String(c.id)] ?? 0), 0);
  const submit = () => {
    if (!form.sourceCenterId) return toast.error("اختر مركز التكلفة الذي يُوزَّع");
    save.mutate({ ...form, basis: form.basis as RuleBasis, sourceCenterId: form.sourceCenterId, effectiveTo: form.effectiveTo || null, notes: form.notes || undefined });
  };
  return (
    <FormWindow wide icon={Scale} title={form.id ? `قاعدة توزيع: ${form.name}` : "قاعدة توزيع جديدة"} hint="للتقارير فقط: لا يُعمل قيد، والدفاتر كما هي." saving={save.isPending} onClose={onClose} onSubmit={submit}
      onDelete={form.id ? () => { if (confirm(`حذف القاعدة «${form.name}»؟ لا يتأثر أي قيد.`)) remove.mutate({ id: form.id! }); } : undefined}>
      <FormSection title="القاعدة">
        <CenterField label="الاسم"><Input required maxLength={255} value={form.name} onChange={e => set({ name: e.target.value })} placeholder="مثلًا: رواتب التسويق العامة على الفروع" /></CenterField>
        <CenterField label="ترتيب التنفيذ"><Input type="number" min={1} max={99} dir="ltr" value={form.step} onChange={e => set({ step: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })} /></CenterField>
        <CenterField label="سارية من"><DateSegmentInput value={form.effectiveFrom} onChange={v => set({ effectiveFrom: v })} standalone className="h-9" /></CenterField>
        <CenterField label="حتى (اختياري)"><DateSegmentInput value={form.effectiveTo} onChange={v => set({ effectiveTo: v })} standalone className="h-9" /></CenterField>
        <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={e => set({ isActive: e.target.checked })} />قاعدة فعّالة</label>
      </FormSection>
      <FormSection title="ما يُوزَّع" hint="مبالغ المركز على الحسابات المختارة في فترة التقرير. بدون حسابات: كل مصروفاته (غير تكلفة المبيعات).">
        <CenterField label="المركز الذي يُوزَّع">
          <select aria-label="المركز الذي يُوزَّع" className={CENTER_FIELD} value={form.sourceCenterId ?? ""} onChange={e => set({ sourceCenterId: Number(e.target.value) || null, targetCenterIds: form.targetCenterIds.filter(id => id !== Number(e.target.value)) })}>
            <option value="">اختر المركز...</option>{postingCentres.map(c => <option key={c.id} value={c.id}>{c.code} - {c.name}</option>)}
          </select>
        </CenterField>
        <ListPicker label="الحسابات" empty="كل المصروفات" options={expenseAccounts} value={form.accountIds} onChange={accountIds => set({ accountIds })} />
      </FormSection>
      <FormSection title="على من وبأي أساس">
        <ListPicker label="المراكز المستقبِلة" empty="كل المراكز الفرعية" options={centreOptions} value={form.targetCenterIds} onChange={targetCenterIds => set({ targetCenterIds })} />
        <CenterField label="أساس التوزيع">
          <select aria-label="أساس التوزيع" className={CENTER_FIELD} value={form.basis} onChange={e => set({ basis: e.target.value })}>
            {BASES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <span className="text-xs text-muted-foreground">{BASES.find(b => b[0] === form.basis)?.[2]}</span>
        </CenterField>
        {driven && (
          <div className="col-span-2">
            <ListTable heads={["المركز", form.basis === "fixed" ? "النسبة %" : "القيمة", "نصيبه"]}>
              {targets.map(c => { const v = form.driverValues[String(c.id)] ?? 0; return (
                <tr key={c.id} className="border-t">
                  <td className="p-2">{c.code} - {c.name}</td>
                  <td className="w-40 p-1.5"><AmountInput value={v ? String(v) : ""} onChange={x => set({ driverValues: { ...form.driverValues, [String(c.id)]: parseFloat(x) || 0 } })} ariaLabel={`قيمة ${c.name}`} className={`h-8 text-center ${ENTRY_TEXT}`} /></td>
                  <td className="p-2 text-muted-foreground" dir="ltr">{driverSum > 0 ? `${round2(v / driverSum * 100)}%` : "-"}</td>
                </tr>
              ); })}
              <tr className="border-t-2 bg-muted/60 font-bold"><td className="p-2">الإجمالي</td><td className={`p-2 text-center ${form.basis === "fixed" && Math.abs(driverSum - 100) > 0.01 ? "text-rose-600" : ""}`} dir="ltr">{fmtAmount(driverSum)}{form.basis === "fixed" ? "%" : ""}</td><td className="p-2" /></tr>
            </ListTable>
          </div>
        )}
        <CenterField label="ملاحظات" wide><Input maxLength={2000} value={form.notes} onChange={e => set({ notes: e.target.value })} /></CenterField>
      </FormSection>
    </FormWindow>
  );
}

/** «توزيع التكاليف»: the rules spreading a centre's amounts over others, for reports only. */
function CostAllocationPage() {
  const { data: rules, isLoading } = trpc.costAllocation.rules.useQuery();
  const { data: centres = [] } = trpc.costCenters.list.useQuery(undefined, { staleTime: 60_000 });
  const [editing, setEditing] = useState<RuleForm | null>(null);
  const centreName = (id: number) => { const c = centres.find(x => x.id === id); return c ? `${c.code} - ${c.name}` : `#${id}`; };
  return (
    <div className="space-y-3" dir="rtl">
      {editing && <RuleWindow start={editing} onClose={() => setEditing(null)} />}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold"><Scale className="h-4 w-4 text-primary" /> قواعد توزيع التكاليف</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">للتقارير فقط: تُطبَّق في «قائمة الدخل حسب مراكز التكلفة» بعد التوزيع، ولا يُعمل بها أي قيد.</p>
        </div>
        <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setEditing(NEW_RULE())}><Plus className="h-3.5 w-3.5" /> قاعدة جديدة</Button>
      </div>
      <ListTable heads={["الترتيب", "القاعدة", "المركز الموزَّع", "الحسابات", "على", "الأساس", "سارية", "الحالة"]}
        empty={isLoading ? "جارٍ التحميل..." : !rules?.length && "لا توجد قواعد. مثال: «رواتب التسويق العامة» من مركز عام على الفروع حسب المبيعات."}>
        {(rules ?? []).map(r => (
          <tr key={r.id} className="cursor-pointer border-t hover:bg-primary/5" onClick={() => setEditing({ id: r.id, name: r.name, sourceCenterId: r.sourceCenterId, accountIds: r.accountIds, targetCenterIds: r.targetCenterIds, basis: r.basis, driverValues: r.driverValues, step: r.step, effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo ?? "", isActive: r.isActive, notes: r.notes ?? "" })}>
            <td className="p-2 text-center">{r.step}</td>
            <td className="p-2 font-semibold">{r.name}</td>
            <td className="p-2">{centreName(r.sourceCenterId)}</td>
            <td className="p-2">{r.accountIds.length ? `${r.accountIds.length} حساب` : "كل المصروفات"}</td>
            <td className="p-2">{r.targetCenterIds.length ? `${r.targetCenterIds.length} مركز` : "كل المراكز الفرعية"}</td>
            <td className="p-2">{basisName(r.basis)}</td>
            <td className="p-2" dir="ltr">{r.effectiveFrom}{r.effectiveTo ? ` → ${r.effectiveTo}` : " →"}</td>
            <td className="p-2">{r.isActive ? "فعّالة" : <span className="text-muted-foreground">موقوفة</span>}</td>
          </tr>
        ))}
      </ListTable>
    </div>
  );
}

/**
 * «قائمة الدخل حسب مراكز التكلفة»: revenue, cost of sales, gross profit, expenses and net per centre, from posted
 * entries; «بعد التوزيع» applies the allocation rules in force for the period (no entry is made).
 */
function IncomeByCentrePage({ viewSwitch }: { viewSwitch?: React.ReactNode }) {
  const today = localToday();
  const [from, setFrom] = useState(firstOfYear()); const [to, setTo] = useState(today); const [allocate, setAllocate] = useState(false);
  const { data, isLoading, error } = trpc.costAllocation.incomeByCentre.useQuery({ from, to, allocate });
  const { data: org } = trpc.orgs.currentOrg.useQuery();
  const cols = data?.columns ?? []; const lines = data?.lines ?? [];
  const sumOf = (kind: string, i: number) => lines.filter(l => l.kind === kind).reduce((s, l) => s + l.cells[i].amount, 0);
  const rowTotal = (cells: { amount: number }[]) => cells.reduce((s, c) => s + c.amount, 0);
  const totals = (fn: (i: number) => number) => cols.map((_, i) => fn(i));
  const sections: Array<{ title: string; kind?: string; calc?: (i: number) => number; strong?: boolean }> = [
    { title: "الإيرادات", kind: "revenue" }, { title: "إجمالي الإيرادات", calc: i => sumOf("revenue", i) },
    { title: "تكلفة المبيعات", kind: "cogs" }, { title: "مجمل الربح", calc: i => sumOf("revenue", i) - sumOf("cogs", i), strong: true },
    { title: "المصروفات", kind: "expense" }, { title: "إجمالي المصروفات", calc: i => sumOf("expense", i) },
    { title: "صافي الربح", calc: i => sumOf("revenue", i) - sumOf("cogs", i) - sumOf("expense", i), strong: true },
  ];
  const print = () => printReport({ title: `قائمة الدخل حسب مراكز التكلفة${allocate ? " — بعد التوزيع" : ""}`, period: `من ${from} إلى ${to}`, company: String(org?.name ?? ""),
    heads: ["البيان", ...cols.map(c => c.name), "الإجمالي"],
    rows: sections.flatMap(sec => sec.kind
      ? [[`▪ ${sec.title}`, ...cols.map(() => ""), ""], ...lines.filter(l => l.kind === sec.kind).map(l => [`${l.code} ${l.name}`, ...l.cells.map(c => c.amount), rowTotal(l.cells)])]
      : [[`إجمالي ${sec.title.replace(/^إجمالي /, "")}`, ...totals(sec.calc!), totals(sec.calc!).reduce((s, v) => s + v, 0)]]) });
  return (
    <div className="space-y-3" dir="rtl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3"><h3 className="flex items-center gap-2 text-sm font-bold"><BarChart3 className="h-4 w-4 text-primary" /> قائمة الدخل</h3>{viewSwitch}</div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs"><span className="text-muted-foreground">من</span><DateSegmentInput value={from} onChange={setFrom} standalone className="h-8" /></label>
          <label className="grid gap-1 text-xs"><span className="text-muted-foreground">إلى</span><DateSegmentInput value={to} onChange={setTo} standalone className="h-8" /></label>
          <div role="radiogroup" aria-label="العرض" className="flex overflow-hidden rounded-md border">
            {([[false, "قبل التوزيع"], [true, "بعد التوزيع"]] as const).map(([v, label]) => (
              <button key={label} type="button" role="radio" aria-checked={allocate === v} onClick={() => setAllocate(v)} className={`px-3 py-1.5 text-xs ${allocate === v ? "bg-primary text-primary-foreground" : "bg-white hover:bg-muted"}`}>{label}</button>
            ))}
          </div>
          <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={print} disabled={!lines.length}><Printer className="h-3.5 w-3.5" /> طباعة</Button>
        </div>
      </div>
      {allocate && <p className="text-xs text-muted-foreground">بعد التوزيع: تُطبَّق قواعد التوزيع السارية في الفترة للتقرير فقط، والدفاتر كما هي. الرقم الصغير تحت المبلغ هو ما جاء للمركز (أو خرج منه) بالتوزيع.</p>}
      {data?.notes.map(n => <p key={n} role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">{n}</p>)}
      {error ? <p role="alert" className="text-sm text-destructive">تعذّر إعداد التقرير: {error.message}</p> : (
        <div className="overflow-x-auto rounded-2xl border bg-white">
          <table className="w-full border-collapse text-[13px]">
            <thead className="bg-[var(--tone-EBE7DF)]"><tr>
              <th className="sticky right-0 bg-[var(--tone-EBE7DF)] p-2 text-right">البيان</th>
              {cols.map(c => <th key={String(c.id)} className="min-w-[120px] p-2 text-center">{c.name}</th>)}
              <th className="min-w-[120px] p-2 text-center">الإجمالي</th>
            </tr></thead>
            <tbody>
              {isLoading && <tr><td colSpan={cols.length + 2} className="p-6 text-center text-muted-foreground">جارٍ الإعداد...</td></tr>}
              {!isLoading && !lines.length && <tr><td colSpan={cols.length + 2} className="p-6 text-center text-muted-foreground">لا توجد حركات مرحّلة على الإيرادات والمصروفات في الفترة.</td></tr>}
              {!isLoading && lines.length > 0 && sections.map(sec => sec.kind ? (
                <Fragment key={sec.title}>
                  <tr className="bg-muted/40"><td colSpan={cols.length + 2} className="p-2 font-bold">{sec.title}</td></tr>
                  {lines.filter(l => l.kind === sec.kind).map(l => (
                    <tr key={l.accountId} className="border-t">
                      <td className="sticky right-0 bg-white p-2"><span className="font-mono text-xs text-muted-foreground">{l.code}</span> {l.name}</td>
                      {l.cells.map((c, i) => (
                        <td key={i} className="p-2 text-left" dir="ltr">
                          {Math.abs(c.amount) >= 0.005 ? fmtAmount(c.amount) : "-"}
                          {allocate && Math.abs(c.allocated) >= 0.005 && <span className={`block text-[10px] ${c.allocated > 0 ? "text-sky-700" : "text-amber-700"}`}>{c.allocated > 0 ? "+" : ""}{fmtAmount(c.allocated)} توزيع</span>}
                        </td>
                      ))}
                      <td className="p-2 text-left font-semibold" dir="ltr">{fmtAmount(rowTotal(l.cells))}</td>
                    </tr>
                  ))}
                </Fragment>
              ) : (
                <tr key={sec.title} className={`border-t-2 ${sec.strong ? "bg-[var(--tone-EBE7DF)] font-bold" : "bg-muted/30 font-semibold"}`}>
                  <td className="sticky right-0 bg-inherit p-2">{sec.title}</td>
                  {totals(sec.calc!).map((v, i) => <td key={i} className={`p-2 text-left ${v < 0 ? "text-rose-600" : ""}`} dir="ltr">{fmtAmount(v)}</td>)}
                  <td className="p-2 text-left" dir="ltr">{fmtAmount(totals(sec.calc!).reduce((s, v) => s + v, 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Trial Balance (ميزان مراجعة الأستاذ العام) ───────────────────────────────
type TBRow = {
  accountId: number; code: string; name: string; nature: string;
  isParent: boolean; level: number; parentId: number | null; accountType: string;
  openingBalance: number; openingBalanceType: string;
  movementDebit: number; movementCredit: number;
  closingBalance: number; closingBalanceType: string;
};

type TBNode = TBRow & {
  children: TBNode[];
  aggOpenD: number; aggOpenC: number;
  aggMoveD: number; aggMoveC: number;
  aggCloseD: number; aggCloseC: number;
};

function tbPeriodPreset(p: string, years: FiscalYear[]): { from: string; to: string } {
  const now = new Date();
  const iso = (d: Date) => d.toLocaleDateString("en-CA"); // local day: UTC would start the year on 31/12
  if (p === "today")  return { from: iso(now), to: iso(now) };
  if (p === "week")   { const d = new Date(now); d.setDate(d.getDate() - 6); return { from: iso(d), to: iso(now) }; }
  if (p === "month")  return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) };
  if (p === "year")   return { from: fiscalYearOf(iso(now), years).from, to: iso(now) };
  return { from: "", to: iso(now) };
}

function buildTBTree(rows: TBRow[]): TBNode[] {
  const map = new Map<number, TBNode>();
  for (const r of rows) {
    map.set(r.accountId, { ...r, children: [], aggOpenD: 0, aggOpenC: 0, aggMoveD: 0, aggMoveC: 0, aggCloseD: 0, aggCloseC: 0 });
  }
  const roots: TBNode[] = [];
  for (const [, n] of map) {
    const par = n.parentId !== null ? map.get(n.parentId) : null;
    if (par) par.children.push(n); else roots.push(n);
  }
  const sortAll = (ns: TBNode[]) => { ns.sort((a, b) => a.code.localeCompare(b.code)); ns.forEach(n => sortAll(n.children)); };
  sortAll(roots);
  const computeAgg = (n: TBNode) => {
    n.aggOpenD = n.openingBalanceType === "debit"  ? n.openingBalance : 0;
    n.aggOpenC = n.openingBalanceType === "credit" ? n.openingBalance : 0;
    n.aggMoveD = n.movementDebit;
    n.aggMoveC = n.movementCredit;
    for (const c of n.children) {
      computeAgg(c);
      n.aggOpenD += c.aggOpenD; n.aggOpenC += c.aggOpenC;
      n.aggMoveD += c.aggMoveD; n.aggMoveC += c.aggMoveC;
    }
    const netC = (n.aggOpenD + n.aggMoveD) - (n.aggOpenC + n.aggMoveC);
    n.aggCloseD = netC > 0 ? netC : 0;
    n.aggCloseC = netC < 0 ? -netC : 0;
  };
  for (const r of roots) computeAgg(r);
  return roots;
}

type FlatTBRow = { node: TBNode; depth: number; hasChildren: boolean };

function flattenTBTree(roots: TBNode[], expanded: Set<number>, search: string, showZero: boolean): FlatTBRow[] {
  const q = search.trim().toLowerCase();
  const selfMatch = (n: TBNode) => !q || n.code.toLowerCase().includes(q) || n.name.toLowerCase().includes(q);
  const anyMatch  = (n: TBNode): boolean => selfMatch(n) || n.children.some(c => anyMatch(c));

  // حساب له رصيد آخر مدة ≠ صفر
  const hasClose = (n: TBNode): boolean =>
    n.aggCloseD > 0 || n.aggCloseC > 0 || n.children.some(c => hasClose(c));

  // حساب عليه حركة فقط ورصيد آخر مدته = صفر
  const hasMoveWithZeroClose = (n: TBNode): boolean =>
    ((n.aggMoveD > 0 || n.aggMoveC > 0) && n.aggCloseD === 0 && n.aggCloseC === 0) ||
    n.children.some(c => hasMoveWithZeroClose(c));

  const shouldInclude = (n: TBNode) => hasClose(n) || (showZero && hasMoveWithZeroClose(n));

  const result: FlatTBRow[] = [];
  const go = (nodes: TBNode[], depth: number) => {
    for (const n of nodes) {
      if (!anyMatch(n)) continue;
      if (!shouldInclude(n)) continue;
      result.push({ node: n, depth, hasChildren: n.children.length > 0 });
      if ((expanded.has(n.accountId) || !!q) && n.children.length > 0) go(n.children, depth + 1);
    }
  };
  go(roots, 0);
  return result;
}

function LedgerDialogBody({
  accountId: initAccountId, accountCode, accountName, fromDate: initFrom, toDate: initTo,
}: {
  accountId: number; accountCode: string; accountName: string;
  fromDate: string; toDate: string;
}) {
  const accountsQuery = trpc.accounts.list.useQuery();
  const [accountId, setAccountId] = useState<number>(initAccountId);
  const [fromDate, setFromDate] = useState(initFrom);
  const [toDate, setToDate] = useState(initTo);
  const [queried, setQueried] = useState({ accountId: initAccountId, fromDate: initFrom, toDate: initTo });

  const stmtQuery = trpc.accounting.accountStatement.useQuery(
    { accountId: queried.accountId, fromDate: queried.fromDate ? new Date(queried.fromDate) : undefined, toDate: queried.toDate ? new Date(queried.toDate) : undefined },
    { enabled: true }
  );

  const queriedAccount = accountsQuery.data?.find(a => a.id === queried.accountId);

  let runningBalance = 0;
  const rows = (stmtQuery.data ?? []).map(l => {
    runningBalance += parseFloat(l.debit ?? "0") - parseFloat(l.credit ?? "0");
    return { ...l, runningBalance };
  });

  return (
    <div className="space-y-3">
      <Card className="border-border/60">
        <CardContent className="p-3">
          <div className="grid grid-cols-4 gap-3">
            <div>
              <Label className="text-xs">الحساب</Label>
              <Select value={accountId.toString()} onValueChange={v => setAccountId(parseInt(v))}>
                <SelectTrigger className="h-8 text-xs w-full min-w-0 overflow-hidden [&>span]:truncate"><SelectValue placeholder="اختر حساب..." /></SelectTrigger>
                <SelectContent>
                  {accountsQuery.data?.filter(a => a.allowPosting).map(a => (
                    <SelectItem key={a.id} value={a.id.toString()}>{a.code} - {a.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">من تاريخ</Label>
              <DateSegmentInput value={fromDate} onChange={setFromDate} standalone className="h-8 text-xs" />
            </div>
            <div>
              <Label className="text-xs">إلى تاريخ</Label>
              <DateSegmentInput value={toDate} onChange={setToDate} standalone className="h-8 text-xs" />
            </div>
            <div className="flex items-end"><PeriodPresets from={fromDate} to={toDate} onPick={(from, to) => { setFromDate(from); setToDate(to); }} /></div>
            <div className="flex items-end">
              <Button size="sm" className="h-8 text-xs w-full gap-1"
                onClick={() => setQueried({ accountId, fromDate, toDate })}>
                <Search className="w-3 h-3" /> عرض الكشف
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {queriedAccount && (
        <Card className="border-border/60">
          <CardHeader className="pb-2 border-b border-border">
            <div className="text-center">
              <p className="font-bold text-sm">كشف حساب: {queriedAccount.code} - {queriedAccount.name}</p>
              {queried.fromDate && queried.toDate && <p className="text-xs text-muted-foreground">من {queried.fromDate} إلى {queried.toDate}</p>}
            </div>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <TableHead className="text-xs">التاريخ</TableHead>
                <TableHead className="text-xs">رقم القيد</TableHead>
                <TableHead className="text-xs">نوع السند</TableHead>
                <TableHead className="text-xs">البيان</TableHead>
                <TableHead className="text-xs text-center">مدين</TableHead>
                <TableHead className="text-xs text-center">دائن</TableHead>
                <TableHead className="text-xs text-center">الرصيد</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stmtQuery.isLoading && (
                <TableRow><TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-8">جاري تحميل البيانات...</TableCell></TableRow>
              )}
              {!stmtQuery.isLoading && rows.length === 0 && (
                <TableRow><TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-8">لا توجد حركات في هذه الفترة</TableCell></TableRow>
              )}
              {rows.map((r, i) => (
                <TableRow key={i} className="hover:bg-muted/10">
                  <TableCell className="text-xs">{fmtDate(r.entryDate)}</TableCell>
                  <TableCell className="text-xs font-mono text-primary">{(r as any).reference ?? r.entryNumber}</TableCell>
                  <TableCell className="text-xs">{r.voucherType}</TableCell>
                  <TableCell className="text-xs">{r.description ?? "-"}</TableCell>
                  <TableCell className="text-center text-xs">{parseFloat(r.debit ?? "0") > 0 ? parseFloat(r.debit ?? "0").toLocaleString() : "-"}</TableCell>
                  <TableCell className="text-center text-xs">{parseFloat(r.credit ?? "0") > 0 ? parseFloat(r.credit ?? "0").toLocaleString() : "-"}</TableCell>
                  <TableCell className={`text-center text-xs font-bold ${r.runningBalance < 0 ? "text-destructive" : "text-emerald-600"}`}>
                    {r.runningBalance < 0 ? `(${Math.abs(r.runningBalance).toLocaleString()})` : r.runningBalance.toLocaleString()}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

function TrialBalancePage({
  onDrillDown,
}: {
  onDrillDown?: (accountId: number, fromDate: string, toDate: string) => void;
}) {
  const fiscalYears = useFiscalYears();
  const initP = tbPeriodPreset("year", fiscalYears);
  const [fromDate, setFromDate] = useState(initP.from);
  const [toDate,   setToDate]   = useState(initP.to);
  const [period,   setPeriod]   = useState("year");
  const [costCenterId, setCostCenterId] = useState<number | undefined>(undefined);
  const [search,   setSearch]   = useState("");
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [tbMode,   setTbMode]   = useState<"full" | "simple">("full");
  const [showZero, setShowZero] = useState(false);
  const [fontSize, setFontSize] = useState<"s" | "m" | "l">("m");
  const [acctCard, setAcctCard] = useState<TBNode | null>(null);
  const [ledgerDlg, setLedgerDlg] = useState<{ accountId: number; code: string; name: string } | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const initDone = useRef(false);
  const { user } = useAuth();
  const tbOrgQuery = trpc.orgs.currentOrg.useQuery();
  const tbCompanyName = tbOrgQuery.data?.name ?? "OneSoft ERP";
  const tbUserName = user?.name ?? "";
  const costCentersQuery = trpc.costCenters.list.useQuery();
  const { data: tbBranches = [] } = trpc.warehouses.list.useQuery();
  const { data: tbCurrencies = [] } = trpc.currencies.list.useQuery();
  const [branchId, setBranchId] = useState<number | undefined>(undefined);
  const [shownCurrency, setShownCurrency] = useState("");

  const tbQuery = trpc.accounting.trialBalance.useQuery(
    { fromDate: fromDate ? new Date(fromDate) : undefined, toDate: toDate ? new Date(toDate) : undefined, costCenterId, warehouseId: branchId, currency: shownCurrency || undefined },
    { enabled: true }
  );

  const tree = useMemo(() => buildTBTree((tbQuery.data ?? []) as TBRow[]), [tbQuery.data]);

  useEffect(() => {
    if (!initDone.current && tree.length > 0) {
      initDone.current = true;
      setExpanded(new Set(tree.map(n => n.accountId)));
    }
  }, [tree]);

  const flatRows = useMemo(() => flattenTBTree(tree, expanded, search, showZero), [tree, expanded, search, showZero]);

  const totals = useMemo(() =>
    tree.reduce((acc, n) => ({
      openD:  acc.openD  + n.aggOpenD,  openC:  acc.openC  + n.aggOpenC,
      moveD:  acc.moveD  + n.aggMoveD,  moveC:  acc.moveC  + n.aggMoveC,
      closeD: acc.closeD + n.aggCloseD, closeC: acc.closeC + n.aggCloseC,
    }), { openD: 0, openC: 0, moveD: 0, moveC: 0, closeD: 0, closeC: 0 }),
  [tree]);

  const applyPeriod = (p: string) => { setPeriod(p); const { from, to } = tbPeriodPreset(p, fiscalYears); setFromDate(from); setToDate(to); };
  useEffect(() => { if (period === "year") applyPeriod("year"); }, [fiscalYears]); // known only once loaded
  const toggle = (id: number) => setExpanded(prev => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });
  const expandAll   = () => { const s = new Set<number>(); const go = (ns: TBNode[]) => { for (const n of ns) { s.add(n.accountId); go(n.children); } }; go(tree); setExpanded(s); };
  const collapseAll = () => setExpanded(new Set());
  const drill = (n: TBNode) => onDrillDown?.(n.accountId, fromDate, toDate);

  const fmtN = (n: number) => n === 0 ? "—" : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fsBase = fontSize === "s" ? 11.5 : fontSize === "m" ? 13 : 15;

  const getTBExportRows = (): TBExportRow[] =>
    flatRows.map(({ node: n, depth }) => ({
      code: n.code, name: n.name, depth,
      aggOpenD: n.aggOpenD, aggOpenC: n.aggOpenC,
      aggMoveD: n.aggMoveD, aggMoveC: n.aggMoveC,
      aggCloseD: n.aggCloseD, aggCloseC: n.aggCloseC,
    }));

  const doTBExport = (fmt: "excel" | "word" | "pdf") => {
    setShowExportMenu(false);
    const rows = getTBExportRows();
    const tot: TBExportTotals = {
      openD: totals.openD, openC: totals.openC,
      moveD: totals.moveD, moveC: totals.moveC,
      closeD: totals.closeD, closeC: totals.closeC,
    };
    if (fmt === "excel") exportTBToExcel(rows, tot, tbMode, tbCompanyName, tbUserName, fromDate, toDate);
    else if (fmt === "word") exportTBToWord(rows, tot, tbMode, tbCompanyName, tbUserName, fromDate, toDate);
    else openTBPrintPreview(rows, tot, tbMode, tbCompanyName, tbUserName, fromDate, toDate, true);
  };
  const D = "#C0392B";
  const C = "#1A7A4A";
  const PERIODS = [
    { id: "today", l: "اليوم" }, { id: "week",  l: "الأسبوع" },
    { id: "month", l: "الشهر" }, { id: "year",  l: "السنة"   },
  ];
  const NCOLS = tbMode === "full" ? 9 : 7;

  return (
    <div dir="rtl" style={{ display: "flex", flexDirection: "column", height: "100%", fontFamily: "'Cairo', Tahoma, sans-serif", background: "#F9FAFB" }}>

      {/* ══ شريط العنوان ══ */}
      <div style={{ padding: "8px 14px", borderBottom: "1px solid #E5E7EB", background: "#fff", display: "flex", alignItems: "center", gap: 8, flexShrink: 0, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: "auto" }}>
          <div style={{ width: 32, height: 32, borderRadius: 8, background: "rgba(64,107,147,0.12)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Scale style={{ width: 16, height: 16, color: "#406B93" }} />
          </div>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: "#111827" }}>ميزان مراجعة الأستاذ العام</div>
            <div style={{ fontSize: 10.5, color: "#9CA3AF" }}>
              {tbQuery.isLoading ? "جاري التحميل..." : `${flatRows.length} حساب`}
              {fromDate ? ` · ${fromDate}` : ""}
              {toDate   ? ` — ${toDate}` : ""}
            </div>
          </div>
        </div>
        {/* اختيار الفرع يعرضه بعملته؛ ويمكن تغيير عملة العرض بعدها */}
        <select aria-label="الفرع" value={branchId ?? ""} style={{ height: 28, fontSize: 12, border: "1px solid #D1D5DB", borderRadius: 6, padding: "0 6px", background: "#fff" }}
          onChange={e => {
            const id = Number(e.target.value) || undefined;
            setBranchId(id);
            setShownCurrency(tbBranches.find(b => b.id === id)?.currency ?? "");
          }}>
          <option value="">كل الفروع (الميزان العام)</option>
          {tbBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <select aria-label="عملة العرض" value={shownCurrency} style={{ height: 28, fontSize: 12, border: "1px solid #D1D5DB", borderRadius: 6, padding: "0 6px", background: "#fff" }}
          onChange={e => setShownCurrency(e.target.value)}>
          <option value="">{tbCurrencies.find(c => c.isBase)?.nameAr ?? "العملة الأساسية"} (الأساسية)</option>
          {tbCurrencies.filter(c => !c.isBase && c.isActive).map(c => <option key={c.id} value={c.code}>{c.nameAr}</option>)}
        </select>
        <div style={{ display: "flex", borderRadius: 6, overflow: "hidden", border: "1px solid #D1D5DB" }}>
          {(["full","simple"] as const).map(m => (
            <button key={m} onClick={() => setTbMode(m)} style={{ padding: "3px 14px", fontSize: 13, cursor: "pointer", border: "none", background: tbMode === m ? "#406B93" : "#fff", color: tbMode === m ? "#fff" : "#6B7280", fontFamily: "'Cairo',Tahoma,sans-serif" }}>
              {m === "full" ? "تفصيلي" : "مبسّط"}
            </button>
          ))}
        </div>
        <button onClick={() => openTBPrintPreview(getTBExportRows(), { openD: totals.openD, openC: totals.openC, moveD: totals.moveD, moveC: totals.moveC, closeD: totals.closeD, closeC: totals.closeC }, tbMode, tbCompanyName, tbUserName, fromDate, toDate, false)} style={{ display: "flex", alignItems: "center", gap: 4, padding: "4px 12px", border: "1px solid #D1D5DB", borderRadius: 6, background: "#fff", cursor: "pointer", fontSize: 13, color: "#374151", fontFamily: "'Cairo',Tahoma,sans-serif" }}>
          <Printer style={{ width: 13, height: 13 }} /> طباعة
        </button>
        <div style={{ position: "relative" }}>
          <button onClick={() => setShowExportMenu(v => !v)} style={{ display: "flex", alignItems: "center", gap: 4, padding: "4px 12px", border: "1px solid #D1D5DB", borderRadius: 6, background: "#fff", cursor: "pointer", fontSize: 13, color: "#374151", fontFamily: "'Cairo',Tahoma,sans-serif" }}>
            <Download style={{ width: 13, height: 13 }} /> تصدير <ChevronDown style={{ width: 11, height: 11, marginRight: 2 }} />
          </button>
          {showExportMenu && (
            <>
              <div style={{ position: "fixed", inset: 0, zIndex: 49 }} onClick={() => setShowExportMenu(false)} />
              <div style={{ position: "absolute", top: "110%", right: 0, zIndex: 50, background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, boxShadow: "0 4px 16px rgba(0,0,0,.12)", minWidth: 160, padding: "4px 0", fontFamily: "'Cairo',Tahoma,sans-serif" }}>
                <button onClick={() => doTBExport("excel")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", border: "none", background: "none", cursor: "pointer", fontSize: 12, color: "#1A7A4A", textAlign: "right" }}>
                  <span style={{ fontSize: 15 }}>📊</span> تصدير Excel
                </button>
                <button onClick={() => doTBExport("pdf")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", border: "none", background: "none", cursor: "pointer", fontSize: 12, color: "#C0392B", textAlign: "right" }}>
                  <span style={{ fontSize: 15 }}>📄</span> تصدير PDF
                </button>
                <button onClick={() => doTBExport("word")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", border: "none", background: "none", cursor: "pointer", fontSize: 12, color: "#2563EB", textAlign: "right" }}>
                  <span style={{ fontSize: 15 }}>📝</span> تصدير Word
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ══ شريط الفلاتر ══ */}
      <div style={{ padding: "8px 14px", borderBottom: "1px solid #E5E7EB", background: "#F3F7FB", flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, color: "#6B7280" }}>الفترة:</span>
          {PERIODS.map(p => (
            <button key={p.id} onClick={() => applyPeriod(p.id)} style={{ padding: "3px 10px", fontSize: 13, borderRadius: 6, cursor: "pointer", border: `1px solid ${period === p.id ? "#406B93" : "#D1D5DB"}`, background: period === p.id ? "#E8F0F8" : "#fff", color: period === p.id ? "#406B93" : "#6B7280", fontFamily: "'Cairo',Tahoma,sans-serif", fontWeight: 600 }}>
              {p.l}
            </button>
          ))}
          <span style={{ fontSize: 13, color: "#9CA3AF" }}>أو مخصص:</span>
          <span style={{ fontSize: 13, color: "#6B7280" }}>من</span>
          <DateSegmentInput value={fromDate} onChange={v => { setFromDate(v); setPeriod("custom"); }} standalone style={{ padding: "3px 7px", border: `1px solid ${period === "custom" ? "#406B93" : "#D1D5DB"}`, borderRadius: 6, fontSize: 13 }} />
          <span style={{ fontSize: 13, color: "#6B7280" }}>إلى</span>
          <DateSegmentInput value={toDate} onChange={v => { setToDate(v); setPeriod("custom"); }} standalone style={{ padding: "3px 7px", border: `1px solid ${period === "custom" ? "#406B93" : "#D1D5DB"}`, borderRadius: 6, fontSize: 13 }} />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: 1, minWidth: 180, maxWidth: 300 }}>
            <Search style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", width: 13, height: 13, color: "#9CA3AF", pointerEvents: "none" }} />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث بالاسم أو الكود..." style={{ width: "100%", paddingRight: 28, paddingLeft: 8, paddingTop: 4, paddingBottom: 4, border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 13, background: "#fff" }} />
          </div>
          <select value={costCenterId?.toString() ?? ""} onChange={e => setCostCenterId(e.target.value ? parseInt(e.target.value) : undefined)} style={{ padding: "4px 8px", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 13, background: "#fff", color: "#374151", fontFamily: "'Cairo',Tahoma,sans-serif" }}>
            <option value="">كل مراكز التكلفة</option>
            {costCentersQuery.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div style={{ display: "flex", gap: 4 }}>
            <button onClick={expandAll}   style={{ padding: "3px 9px", border: "1px solid #D1D5DB", borderRadius: 6, background: "#fff", cursor: "pointer", fontSize: 13, color: "#374151", fontFamily: "'Cairo',Tahoma,sans-serif" }}>+ فتح الكل</button>
            <button onClick={collapseAll} style={{ padding: "3px 9px", border: "1px solid #D1D5DB", borderRadius: 6, background: "#fff", cursor: "pointer", fontSize: 13, color: "#374151", fontFamily: "'Cairo',Tahoma,sans-serif" }}>− طي الكل</button>
            <button
              onClick={() => setShowZero(v => !v)}
              style={{ padding: "3px 9px", border: `1px solid ${showZero ? "#406B93" : "#D1D5DB"}`, borderRadius: 6, background: showZero ? "#E8F0F8" : "#fff", cursor: "pointer", fontSize: 13, color: showZero ? "#406B93" : "#6B7280", fontFamily: "'Cairo',Tahoma,sans-serif", fontWeight: showZero ? 600 : 400 }}
              title={showZero ? "يظهر الآن: الحسابات التي عليها حركة ورصيدها آخر المدة = صفر — اضغط للإخفاء" : "اضغط لإظهار الحسابات التي عليها حركة ورصيدها آخر المدة صفر"}
            >
              {showZero ? "✓ ذات الرصيد الصفري" : "ذات الرصيد الصفري"}
            </button>
          </div>
          <div style={{ display: "flex", borderRadius: 6, overflow: "hidden", border: "1px solid #D1D5DB" }} title="حجم الخط">
            {(["s","m","l"] as const).map(sz => (
              <button key={sz} onClick={() => setFontSize(sz)} style={{ padding: "3px 9px", fontSize: sz === "s" ? 12 : sz === "m" ? 14 : 16, cursor: "pointer", border: "none", background: fontSize === sz ? "#406B93" : "#fff", color: fontSize === sz ? "#fff" : "#6B7280", fontFamily: "'Cairo',Tahoma,sans-serif", fontWeight: 600, lineHeight: 1 }}>
                {sz === "s" ? "ص" : sz === "m" ? "م" : "ك"}
              </button>
            ))}
          </div>
          <button onClick={() => tbQuery.refetch()} style={{ width: 28, height: 28, border: "1px solid #D1D5DB", borderRadius: 6, background: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "#6B7280" }} title="تحديث">
            <RefreshCw style={{ width: 12, height: 12 }} />
          </button>
        </div>
      </div>

      {/* ══ الجدول ══ */}
      <div style={{ flex: 1, overflowY: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: fsBase }}>
          <thead>
            <tr style={{ background: "var(--tone-E8E4DA)", color: "#1E2A1A", position: "sticky", top: 0, zIndex: 3, borderBottom: "1px solid var(--tone-C8C3B8)" }}>
              <th style={{ width: 28, padding: "7px 4px" }}></th>
              <th style={{ padding: "7px 10px", textAlign: "right", fontWeight: 600, width: 90, whiteSpace: "nowrap" }}>كود</th>
              <th style={{ padding: "7px 10px", textAlign: "right", fontWeight: 600 }}>اسم الحساب</th>
              {tbMode === "full" ? (
                <>
                  <th colSpan={2} style={{ padding: "7px 10px", textAlign: "center", fontSize: 15, borderRight: "1px solid #6B7280", borderLeft: "1px solid #6B7280" }}>رصيد أول المدة</th>
                  <th colSpan={2} style={{ padding: "7px 10px", textAlign: "center", fontSize: 15, borderLeft: "1px solid #6B7280" }}>الحركة</th>
                  <th colSpan={2} style={{ padding: "7px 10px", textAlign: "center", fontSize: 15 }}>رصيد آخر المدة</th>
                </>
              ) : (
                <>
                  <th style={{ padding: "7px 10px", textAlign: "center", fontSize: 15, whiteSpace: "nowrap" }}>رصيد أول المدة</th>
                  <th style={{ padding: "7px 10px", textAlign: "center", fontSize: 15, whiteSpace: "nowrap" }}>حركة مدين</th>
                  <th style={{ padding: "7px 10px", textAlign: "center", fontSize: 15, whiteSpace: "nowrap" }}>حركة دائن</th>
                  <th style={{ padding: "7px 10px", textAlign: "center", fontSize: 15, whiteSpace: "nowrap" }}>رصيد آخر المدة</th>
                </>
              )}
            </tr>
            {tbMode === "full" && (
              <tr style={{ background: "var(--tone-F0EDE6)", color: "#3A3228", position: "sticky", top: 38, zIndex: 3, borderBottom: "1px solid var(--tone-C8C3B8)" }}>
                <th colSpan={3}></th>
                <th style={{ padding: "3px 10px", textAlign: "center", fontSize: 15 }}>مدين</th>
                <th style={{ padding: "3px 10px", textAlign: "center", fontSize: 15, borderLeft: "1px solid #9CA3AF" }}>دائن</th>
                <th style={{ padding: "3px 10px", textAlign: "center", fontSize: 15 }}>مدين</th>
                <th style={{ padding: "3px 10px", textAlign: "center", fontSize: 15, borderLeft: "1px solid #9CA3AF" }}>دائن</th>
                <th style={{ padding: "3px 10px", textAlign: "center", fontSize: 15 }}>مدين</th>
                <th style={{ padding: "3px 10px", textAlign: "center", fontSize: 15 }}>دائن</th>
              </tr>
            )}
          </thead>
          <tbody>
            {tbQuery.isLoading ? (
              <tr><td colSpan={NCOLS} style={{ textAlign: "center", padding: 48, color: "#9CA3AF", fontSize: 12 }}>جاري تحميل البيانات...</td></tr>
            ) : flatRows.length === 0 ? (
              <tr><td colSpan={NCOLS} style={{ textAlign: "center", padding: 48, color: "#9CA3AF", fontSize: 12 }}>
                {search ? "لا توجد حسابات تطابق البحث" : "لا توجد بيانات للفترة المحددة — أضف قيوداً مرحّلة"}
              </td></tr>
            ) : flatRows.map(({ node: n, depth, hasChildren }, rowIdx) => {
              const bg    = depth === 0 ? "var(--tone-E8E4DA)" : depth === 1 ? "var(--tone-F0EDE6)" : rowIdx % 2 === 0 ? "#fff" : "var(--tone-E8E4DA)";
              const fw    = depth === 0 ? 700 : depth === 1 ? 700 : 600;
              const fs    = depth === 0 ? fsBase + 1 : fsBase;
              const indent = depth * 18;
              const hasData     = n.aggMoveD > 0 || n.aggMoveC > 0 || n.aggOpenD > 0 || n.aggOpenC > 0;
              const hasClose    = n.aggCloseD > 0 || n.aggCloseC > 0;
              const isLeaf      = !hasChildren;
              const canDrill    = isLeaf && hasData;
              const canDrillCl  = isLeaf && hasClose;
              const openDlg     = () => { if (isLeaf) setLedgerDlg({ accountId: n.accountId, code: n.code, name: n.name }); };
              const numCellStyle = (active: boolean, extra?: CSSProperties): CSSProperties => ({
                padding: "5px 10px", textAlign: "center",
                cursor: active ? "pointer" : "default",
                transition: "background 0.1s",
                ...extra,
              });
              const numSpan = (value: number, color: string, active: boolean, bold = false) =>
                value === 0 ? <span style={{ color: "#9CA3AF" }}>—</span> : (
                  <span style={{
                    color,
                    fontWeight: bold ? 700 : fw,
                    fontSize: fs,
                    textDecoration: active ? "underline dotted" : "none",
                    transition: "color 0.15s",
                  }}
                    onMouseEnter={e => { if (active) (e.currentTarget as HTMLElement).style.color = "#406B93"; }}
                    onMouseLeave={e => { if (active) (e.currentTarget as HTMLElement).style.color = color; }}
                  >{fmtN(value)}</span>
                );
              return (
                <tr key={n.accountId}
                  style={{ background: bg, borderBottom: `1px solid ${depth === 0 ? "#D1D5DB" : "#F3F4F6"}` }}
                  onMouseEnter={e => (e.currentTarget.style.background = "var(--tone-D8D4CA)")}
                  onMouseLeave={e => (e.currentTarget.style.background = bg)}
                >
                  <td style={{ padding: "5px 4px", textAlign: "center" }}>
                    {hasChildren && (
                      <button onClick={() => toggle(n.accountId)} style={{ background: "none", border: "none", cursor: "pointer", color: "#6B7280", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto", padding: 2 }}>
                        {expanded.has(n.accountId) ? <ChevronDown style={{ width: 13, height: 13 }} /> : <ChevronRight style={{ width: 13, height: 13 }} />}
                      </button>
                    )}
                  </td>
                  <td style={{ padding: "5px 8px", fontFamily: "monospace", fontWeight: fw, fontSize: fs, paddingRight: 8 + indent }}>
                    <span onClick={() => setAcctCard(n)} style={{ color: "#406B93", cursor: "pointer" }} title="كارت الحساب">{n.code}</span>
                  </td>
                  <td style={{ padding: "5px 8px", fontWeight: fw, fontSize: fs, color: depth === 0 ? "#1E3A5F" : "#374151" }}>
                    <span onClick={() => setAcctCard(n)} style={{ cursor: "pointer" }} title="كارت الحساب">{n.name}</span>
                  </td>
                  {tbMode === "full" ? (
                    <>
                      <td onClick={canDrill ? openDlg : undefined} style={numCellStyle(canDrill)} title={canDrill ? "انقر لفتح كشف الحساب" : !isLeaf ? "حساب تجميعي" : ""}>{numSpan(n.aggOpenD, D, canDrill)}</td>
                      <td onClick={canDrill ? openDlg : undefined} style={numCellStyle(canDrill, { borderLeft: "1px solid #E5E7EB" })} title={canDrill ? "انقر لفتح كشف الحساب" : !isLeaf ? "حساب تجميعي" : ""}>{numSpan(n.aggOpenC, C, canDrill)}</td>
                      <td onClick={canDrill ? openDlg : undefined} style={numCellStyle(canDrill)} title={canDrill ? "انقر لفتح كشف الحساب" : !isLeaf ? "حساب تجميعي" : ""}>{numSpan(n.aggMoveD, D, canDrill)}</td>
                      <td onClick={canDrill ? openDlg : undefined} style={numCellStyle(canDrill, { borderLeft: "1px solid #E5E7EB" })} title={canDrill ? "انقر لفتح كشف الحساب" : !isLeaf ? "حساب تجميعي" : ""}>{numSpan(n.aggMoveC, C, canDrill)}</td>
                      <td onClick={canDrillCl ? openDlg : undefined} style={numCellStyle(canDrillCl)} title={canDrillCl ? "انقر لفتح كشف الحساب" : !isLeaf ? "حساب تجميعي" : ""}>{numSpan(n.aggCloseD, D, canDrillCl, true)}</td>
                      <td onClick={canDrillCl ? openDlg : undefined} style={numCellStyle(canDrillCl)} title={canDrillCl ? "انقر لفتح كشف الحساب" : !isLeaf ? "حساب تجميعي" : ""}>{numSpan(n.aggCloseC, C, canDrillCl, true)}</td>
                    </>
                  ) : (
                    <>
                      <td onClick={canDrill ? openDlg : undefined} style={numCellStyle(canDrill)} title={canDrill ? "انقر لفتح كشف الحساب" : !isLeaf ? "حساب تجميعي" : ""}>
                        {n.aggOpenD > n.aggOpenC
                          ? <span style={{ color: D, fontWeight: fw, fontSize: fs, textDecoration: canDrill ? "underline dotted" : "none" }}>{fmtN(n.aggOpenD - n.aggOpenC)}</span>
                          : n.aggOpenC > n.aggOpenD
                            ? <span style={{ color: C, fontWeight: fw, fontSize: fs, textDecoration: canDrill ? "underline dotted" : "none" }}>({fmtN(n.aggOpenC - n.aggOpenD)})</span>
                            : <span style={{ color: "#9CA3AF" }}>—</span>}
                      </td>
                      <td onClick={canDrill ? openDlg : undefined} style={numCellStyle(canDrill)} title={canDrill ? "انقر لفتح كشف الحساب" : !isLeaf ? "حساب تجميعي" : ""}>{numSpan(n.aggMoveD, D, canDrill)}</td>
                      <td onClick={canDrill ? openDlg : undefined} style={numCellStyle(canDrill)} title={canDrill ? "انقر لفتح كشف الحساب" : !isLeaf ? "حساب تجميعي" : ""}>{numSpan(n.aggMoveC, C, canDrill)}</td>
                      <td onClick={canDrillCl ? openDlg : undefined} style={numCellStyle(canDrillCl)} title={canDrillCl ? "انقر لفتح كشف الحساب" : !isLeaf ? "حساب تجميعي" : ""}>
                        {n.aggCloseD > 0
                          ? <span style={{ color: D, fontWeight: 700, fontSize: fs, textDecoration: canDrillCl ? "underline dotted" : "none" }}>{fmtN(n.aggCloseD)}</span>
                          : n.aggCloseC > 0
                            ? <span style={{ color: C, fontWeight: 700, fontSize: fs, textDecoration: canDrillCl ? "underline dotted" : "none" }}>({fmtN(n.aggCloseC)})</span>
                            : <span style={{ color: "#9CA3AF" }}>—</span>}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr style={{ background: "var(--tone-E8E4DA)", color: "#1E2A1A", position: "sticky", bottom: 0, zIndex: 2, borderTop: "1px solid var(--tone-C8C3B8)", fontWeight: 700 }}>
              <td colSpan={3} style={{ padding: "7px 12px", fontWeight: 700, fontSize: 12 }}>الإجمالي الكلي</td>
              {tbMode === "full" ? (
                <>
                  <td style={{ padding: "7px 10px", textAlign: "center", color: "#C0392B", fontWeight: 700, fontSize: 12 }}>{fmtN(totals.openD)}</td>
                  <td style={{ padding: "7px 10px", textAlign: "center", color: "#1A7A4A", fontWeight: 700, fontSize: 12 }}>{fmtN(totals.openC)}</td>
                  <td style={{ padding: "7px 10px", textAlign: "center", color: "#C0392B", fontWeight: 700, fontSize: 12 }}>{fmtN(totals.moveD)}</td>
                  <td style={{ padding: "7px 10px", textAlign: "center", color: "#1A7A4A", fontWeight: 700, fontSize: 12 }}>{fmtN(totals.moveC)}</td>
                  <td style={{ padding: "7px 10px", textAlign: "center", color: "#C0392B", fontWeight: 700, fontSize: 12 }}>{fmtN(totals.closeD)}</td>
                  <td style={{ padding: "7px 10px", textAlign: "center", color: "#1A7A4A", fontWeight: 700, fontSize: 12 }}>{fmtN(totals.closeC)}</td>
                </>
              ) : (
                <>
                  <td style={{ padding: "7px 10px", textAlign: "center", color: "#9CA3AF" }}>—</td>
                  <td style={{ padding: "7px 10px", textAlign: "center", color: "#C0392B", fontWeight: 700, fontSize: 12 }}>{fmtN(totals.moveD)}</td>
                  <td style={{ padding: "7px 10px", textAlign: "center", color: "#1A7A4A", fontWeight: 700, fontSize: 12 }}>{fmtN(totals.moveC)}</td>
                  <td style={{ padding: "7px 10px", textAlign: "center", color: "#9CA3AF" }}>—</td>
                </>
              )}
            </tr>
          </tfoot>
        </table>
      </div>

      {/* ══ كارت الحساب ══ */}
      <Dialog open={!!acctCard} onOpenChange={() => setAcctCard(null)}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 8 }}>
              <BookOpen style={{ width: 14, height: 14, color: "#406B93" }} />
              كارت الحساب — {acctCard?.code}
            </DialogTitle>
          </DialogHeader>
          {acctCard && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12, fontSize: 12 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div><div style={{ fontSize: 10.5, color: "#9CA3AF", marginBottom: 2 }}>كود الحساب</div><div style={{ fontFamily: "monospace", fontWeight: 700, color: "#406B93" }}>{acctCard.code}</div></div>
                <div><div style={{ fontSize: 10.5, color: "#9CA3AF", marginBottom: 2 }}>اسم الحساب</div><div style={{ fontWeight: 600 }}>{acctCard.name}</div></div>
                <div><div style={{ fontSize: 10.5, color: "#9CA3AF", marginBottom: 2 }}>النوع</div><div>{acctCard.isParent ? "حساب رئيسي" : "حساب تفصيلي"}</div></div>
                <div><div style={{ fontSize: 10.5, color: "#9CA3AF", marginBottom: 2 }}>طبيعة الحساب</div><div style={{ color: acctCard.nature === "debit" ? D : C, fontWeight: 600 }}>{acctCard.nature === "debit" ? "مدينة" : "دائنة"}</div></div>
                <div><div style={{ fontSize: 10.5, color: "#9CA3AF", marginBottom: 2 }}>التصنيف</div><div style={{ fontSize: 11 }}>{acctCard.accountType}</div></div>
                <div><div style={{ fontSize: 10.5, color: "#9CA3AF", marginBottom: 2 }}>المستوى</div><div style={{ fontSize: 11 }}>مستوى {acctCard.level}</div></div>
              </div>
              <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, overflow: "hidden" }}>
                <table style={{ width: "100%", fontSize: 11.5, borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ background: "#1E3A5F", color: "#fff" }}>
                      <th style={{ padding: "6px 10px", textAlign: "right", fontWeight: 600 }}>البيان</th>
                      <th style={{ padding: "6px 10px", textAlign: "center", color: "#93C5FD", fontWeight: 600 }}>مدين</th>
                      <th style={{ padding: "6px 10px", textAlign: "center", color: "#FCD34D", fontWeight: 600 }}>دائن</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: "1px solid #F3F4F6" }}>
                      <td style={{ padding: "6px 10px", color: "#6B7280" }}>رصيد أول المدة</td>
                      <td style={{ padding: "6px 10px", textAlign: "center", color: D, fontWeight: 600 }}>{fmtN(acctCard.aggOpenD)}</td>
                      <td style={{ padding: "6px 10px", textAlign: "center", color: C, fontWeight: 600 }}>{fmtN(acctCard.aggOpenC)}</td>
                    </tr>
                    <tr style={{ borderBottom: "1px solid #F3F4F6" }}>
                      <td style={{ padding: "6px 10px", color: "#6B7280" }}>الحركة خلال الفترة</td>
                      <td style={{ padding: "6px 10px", textAlign: "center", color: D, fontWeight: 600 }}>{fmtN(acctCard.aggMoveD)}</td>
                      <td style={{ padding: "6px 10px", textAlign: "center", color: C, fontWeight: 600 }}>{fmtN(acctCard.aggMoveC)}</td>
                    </tr>
                    <tr style={{ background: "#EFF6FF" }}>
                      <td style={{ padding: "6px 10px", fontWeight: 700 }}>رصيد آخر المدة</td>
                      <td style={{ padding: "6px 10px", textAlign: "center", color: D, fontWeight: 700 }}>{fmtN(acctCard.aggCloseD)}</td>
                      <td style={{ padding: "6px 10px", textAlign: "center", color: C, fontWeight: 700 }}>{fmtN(acctCard.aggCloseC)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => { drill(acctCard); setAcctCard(null); }} style={{ flex: 1, padding: "6px 0", borderRadius: 6, border: "none", background: "#2563EB", color: "#fff", cursor: "pointer", fontSize: 12, fontWeight: 600, fontFamily: "'Cairo',Tahoma,sans-serif", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                  <FileText style={{ width: 12, height: 12 }} /> كشف الحساب
                </button>
                <button onClick={() => setAcctCard(null)} style={{ padding: "6px 14px", borderRadius: 6, border: "1px solid #D1D5DB", background: "#fff", cursor: "pointer", fontSize: 12, fontFamily: "'Cairo',Tahoma,sans-serif" }}>
                  إغلاق
                </button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── كشف حساب popup ── */}
      <Dialog open={!!ledgerDlg} onOpenChange={() => setLedgerDlg(null)}>
        <DialogContent className="!fixed !inset-0 !translate-x-0 !translate-y-0 !max-w-none !rounded-none !w-screen !h-screen !m-0 !p-0" dir="rtl" style={{ display: "flex", flexDirection: "column" }}>
          <DialogHeader style={{ borderBottom: "1px solid #E5E7EB", padding: "10px 16px", flexShrink: 0 }}>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <div style={{ width: 28, height: 28, borderRadius: 6, background: "rgba(64,107,147,0.12)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <FileText style={{ width: 14, height: 14, color: "#406B93" }} />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13, color: "#111827" }}>كشف حساب الأستاذ</div>
                {ledgerDlg && (
                  <div style={{ fontSize: 11, color: "#406B93", fontWeight: 600 }}>
                    {ledgerDlg.code} — {ledgerDlg.name}
                    <span style={{ color: "#9CA3AF", fontWeight: 400, marginRight: 8 }}>
                      {fromDate} : {toDate}
                    </span>
                  </div>
                )}
              </div>
            </DialogTitle>
          </DialogHeader>
          {ledgerDlg && (
            <div style={{ flex: 1, overflowY: "auto", paddingTop: 8 }}>
              <LedgerDialogBody
                accountId={ledgerDlg.accountId}
                accountCode={ledgerDlg.code}
                accountName={ledgerDlg.name}
                fromDate={fromDate}
                toDate={toDate}
              />
            </div>
          )}
          <div className="flex gap-2" style={{ borderTop: "1px solid #E5E7EB", flexShrink: 0, padding: "10px 16px" }}>
            {onDrillDown && (
              <Button size="sm" variant="outline" className="gap-1 text-xs h-8"
                onClick={() => { if (ledgerDlg) { onDrillDown(ledgerDlg.accountId, fromDate, toDate); setLedgerDlg(null); } }}
              >
                <FileText className="w-3 h-3" /> فتح في صفحة كشف الحساب
              </Button>
            )}
            <Button size="sm" variant="outline" className="text-xs h-8" onClick={() => setLedgerDlg(null)}>
              إغلاق
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Income Statement ──────────────────────────────────────────────────────────
/** The statements, with an account's statement opened over them. */
// ─── Cost of production (قائمة تكاليف الإنتاج) ─────────────────────────────────
type SetupForm = { id?: number; name: string; costCenterId: number | null; materialAccountIds: number[]; purchaseAccountIds: number[]; labourAccountIds: number[]; overheadAccountIds: number[]; wipAccountIds: number[]; unitName: string; finishedGoodsAccountId: number | null; absorptionAccountId: number | null; notes: string };
const NEW_SETUP = (): SetupForm => ({ name: "", costCenterId: null, materialAccountIds: [], purchaseAccountIds: [], labourAccountIds: [], overheadAccountIds: [], wipAccountIds: [], unitName: "وحدة", finishedGoodsAccountId: null, absorptionAccountId: null, notes: "" });

/** A factory's setup: which accounts are its materials, purchases, wages, overheads and work in progress. */
function ProductionSetupWindow({ start, onClose, onSaved }: { start: SetupForm; onClose: () => void; onSaved: (id: number) => void }) {
  const utils = trpc.useUtils();
  const { data: accounts = [] } = trpc.accounts.list.useQuery(undefined, { staleTime: 60_000 });
  const { data: centres = [] } = trpc.costCenters.list.useQuery(undefined, { staleTime: 60_000 });
  const [form, setForm] = useState(start); const set = (v: Partial<SetupForm>) => setForm(f => ({ ...f, ...v }));
  const save = trpc.productionCost.saveSetup.useMutation({ onSuccess: async row => { toast.success("تم حفظ إعداد المصنع"); await utils.productionCost.setups.invalidate(); onSaved(row.id); }, onError: e => toast.error(e.message) });
  const remove = trpc.productionCost.deleteSetup.useMutation({ onSuccess: async () => { toast.success("تم حذف الإعداد"); await utils.productionCost.setups.invalidate(); onClose(); }, onError: e => toast.error(e.message) });
  const opts = (kind: RegExp) => accounts.filter(a => kind.test(String(a.accountType ?? ""))).sort((a, b) => a.code < b.code ? -1 : 1).map(a => ({ id: a.id, name: `${a.code} - ${a.name}${a.isParent ? " (مجموعة)" : ""}` }));
  const assets = opts(/asset/i), expenses = opts(/expense/i);
  return (
    <FormWindow wide icon={Factory} title={form.id ? `إعداد ${form.name}` : "إعداد مصنع جديد"} hint="حسابات المصنع في قائمة تكاليف الإنتاج؛ المجموعة تشمل الحسابات التي تحتها." saving={save.isPending} onClose={onClose}
      onSubmit={() => save.mutate({ ...form, notes: form.notes || undefined })}

      onDelete={form.id ? () => { if (confirm(`حذف إعداد «${form.name}»؟ لا يتأثر أي قيد.`)) remove.mutate({ id: form.id! }); } : undefined}>
      <FormSection title="المصنع">
        <CenterField label="اسم المصنع أو الخط"><Input required maxLength={255} value={form.name} onChange={e => set({ name: e.target.value })} placeholder="مثلًا: مصنع البلوك" /></CenterField>
        <CenterField label="وحدة الإنتاج"><Input maxLength={50} value={form.unitName} onChange={e => set({ unitName: e.target.value })} placeholder="بلوكة، طن، م³..." /></CenterField>
        <CenterField label="مركز تكلفة المصنع" wide>
          <select aria-label="مركز تكلفة المصنع" className={CENTER_FIELD} value={form.costCenterId ?? ""} onChange={e => set({ costCenterId: Number(e.target.value) || null })}>
            <option value="">بدون (الأجور والتكاليف كلها)</option>{centres.map(c => <option key={c.id} value={c.id}>{c.code} - {c.name}{c.centerType !== "branch" ? " (ومراكزه)" : ""}</option>)}
          </select>
          <span className="text-xs text-muted-foreground">الأجور والتكاليف الصناعية تُحسب على هذا المركز والمراكز التي تحته فقط.</span>
        </CenterField>
      </FormSection>
      <FormSection title="الخامات">
        <ListPicker label="حسابات مخزون الخامات" empty="بدون" options={assets} value={form.materialAccountIds} onChange={materialAccountIds => set({ materialAccountIds })} />
        <ListPicker label="حسابات مشتريات الخامات (إن كانت تُسجَّل مصروفًا)" empty="بدون" options={expenses} value={form.purchaseAccountIds} onChange={purchaseAccountIds => set({ purchaseAccountIds })} />
      </FormSection>
      <FormSection title="الأجور والتكاليف">
        <ListPicker label="الأجور المباشرة" empty="بدون" options={expenses} value={form.labourAccountIds} onChange={labourAccountIds => set({ labourAccountIds })} />
        <ListPicker label="التكاليف الصناعية غير المباشرة" empty="بدون" options={expenses} value={form.overheadAccountIds} onChange={overheadAccountIds => set({ overheadAccountIds })} />
        <ListPicker label="حسابات الإنتاج تحت التشغيل (اختياري)" empty="بدون" options={assets} value={form.wipAccountIds} onChange={wipAccountIds => set({ wipAccountIds })} />
      </FormSection>
      <FormSection title="التحميل على مخزون آخر المدة (اختياري)" hint="يُحمَّل نصيب الوحدات غير المباعة من الأجور والتكاليف على المخزون بقيد في آخر الفترة يُعكس أول يوم بعدها.">
        <CenterField label="حساب مخزون الإنتاج التام">
          <select aria-label="حساب مخزون الإنتاج التام" className={CENTER_FIELD} value={form.finishedGoodsAccountId ?? ""} onChange={e => set({ finishedGoodsAccountId: Number(e.target.value) || null })}>
            <option value="">بدون</option>{accounts.filter(a => !a.isParent && /asset/i.test(String(a.accountType ?? ""))).sort((a, b) => a.code < b.code ? -1 : 1).map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}
          </select>
        </CenterField>
        <CenterField label="حساب التكاليف الصناعية المحمّلة">
          <select aria-label="حساب التكاليف الصناعية المحمّلة" className={CENTER_FIELD} value={form.absorptionAccountId ?? ""} onChange={e => set({ absorptionAccountId: Number(e.target.value) || null })}>
            <option value="">بدون</option>{accounts.filter(a => !a.isParent && /expense/i.test(String(a.accountType ?? ""))).sort((a, b) => a.code < b.code ? -1 : 1).map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}
          </select>
        </CenterField>
      </FormSection>
    </FormWindow>
  );
}

/** «قائمة تكاليف الإنتاج»: a factory's cost for a period, from posted entries; with the quantity made, the unit's cost. */
function ProductionCostPage() {
  const { data: setups = [] } = trpc.productionCost.setups.useQuery();
  const { data: org } = trpc.orgs.currentOrg.useQuery();
  const [setupId, setSetupId] = useState<number | null>(null);
  const [from, setFrom] = useState(firstOfYear()); const [to, setTo] = useState(localToday());
  const [qty, setQty] = useState("");
  const [editing, setEditing] = useState<SetupForm | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const chosen = setupId ?? setups[0]?.id ?? null;
  const setup = setups.find(s => s.id === chosen);
  const quantity = parseFloat(qty) || 0;
  const { data, isLoading, error } = trpc.productionCost.statement.useQuery({ setupId: chosen ?? 0, from, to, quantity: quantity || undefined }, { enabled: !!chosen });
  const base = data?.totals?.manufacturing || 0;
  const unit = setup?.unitName || "وحدة";
  const print = () => data && printReport({ title: `قائمة تكاليف الإنتاج — ${setup?.name ?? ""}`, period: `من ${from} إلى ${to}${quantity ? ` · الكمية ${fmtAmount(quantity)} ${unit}` : ""}`, company: String(org?.name ?? ""),
    heads: ["البيان", "المبلغ", ...(quantity ? [`لكل ${unit}`] : []), "% من التكلفة"],
    rows: data.lines.flatMap(l => [
      ...(l.strong ? [] : l.items.map(it => [`   ${it.code} ${it.name}`, it.amount, ...(quantity ? [""] : []), ""])),
      [l.strong ? `إجمالي ${l.title}` : `▪ ${l.title}`, l.total, ...(quantity ? [round2(l.total / quantity * 100) / 100] : []), base ? `${round2(l.total / base * 100)}%` : ""],
    ]) });
  const utils = trpc.useUtils();
  const [closingQty, setClosingQty] = useState("");
  const closing = parseFloat(closingQty) || 0;
  const conversion = data?.totals?.conversion ?? 0;
  const absorbAmount = quantity > 0 && closing > 0 ? round2(conversion * closing / quantity) : 0;
  const absorb = trpc.productionCost.absorb.useMutation({
    onSuccess: async r => { toast.success(`حُمّل ${fmtAmount(r.amount)} على المخزون في القيد ${r.entryNumber}، وعكسه ${r.reversalNumber}`); setClosingQty(""); await Promise.all([utils.productionCost.statement.invalidate(), utils.journal.list.invalidate()]); },
    onError: e => toast.error(e.message),
  });
  const toSetupForm = (s: typeof setups[number]): SetupForm => ({ id: s.id, name: s.name, costCenterId: s.costCenterId, materialAccountIds: s.materialAccountIds, purchaseAccountIds: s.purchaseAccountIds, labourAccountIds: s.labourAccountIds, overheadAccountIds: s.overheadAccountIds, wipAccountIds: s.wipAccountIds, unitName: s.unitName, finishedGoodsAccountId: s.finishedGoodsAccountId, absorptionAccountId: s.absorptionAccountId, notes: s.notes ?? "" });
  return (
    <div className="space-y-3" dir="rtl">
      {editing && <ProductionSetupWindow start={editing} onClose={() => setEditing(null)} onSaved={id => { setEditing(null); setSetupId(id); }} />}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-bold"><Factory className="h-4 w-4 text-primary" /> قائمة تكاليف الإنتاج</h3>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs"><span className="text-muted-foreground">المصنع</span>
            <select aria-label="المصنع" className={`${CENTER_FIELD} h-8 w-48`} value={chosen ?? ""} onChange={e => setSetupId(Number(e.target.value) || null)}>
              {!setups.length && <option value="">لا يوجد إعداد</option>}{setups.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          {setup && <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setEditing(toSetupForm(setup))}>تعديل الإعداد</Button>}
          <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => setEditing(NEW_SETUP())}><Plus className="h-3.5 w-3.5" /> إعداد مصنع</Button>
          <label className="grid gap-1 text-xs"><span className="text-muted-foreground">من</span><DateSegmentInput value={from} onChange={setFrom} standalone className="h-8" /></label>
          <label className="grid gap-1 text-xs"><span className="text-muted-foreground">إلى</span><DateSegmentInput value={to} onChange={setTo} standalone className="h-8" /></label>
          <label className="grid gap-1 text-xs"><span className="text-muted-foreground">الكمية المنتجة ({unit})</span><AmountInput value={qty} onChange={setQty} ariaLabel="الكمية المنتجة" className={`h-8 w-32 text-center ${ENTRY_TEXT}`} /></label>
          <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={print} disabled={!data?.lines.length}><Printer className="h-3.5 w-3.5" /> طباعة</Button>
        </div>
      </div>
      {!setups.length ? (
        <div className="rounded-2xl border bg-white p-6 text-center text-sm text-muted-foreground">أضف «إعداد مصنع» أولًا: اختر حسابات الخامات والأجور المباشرة والتكاليف الصناعية ومركز تكلفة المصنع.</div>
      ) : error ? <p role="alert" className="text-sm text-destructive">تعذّر إعداد القائمة: {error.message}</p> : (
        <div className="overflow-x-auto rounded-2xl border bg-white">
          <table className="w-full border-collapse text-[13px]">
            <thead className="bg-[var(--tone-EBE7DF)]"><tr>
              <th className="p-2 text-right">البيان</th><th className="w-40 p-2 text-center">المبلغ</th>
              {quantity > 0 && <th className="w-32 p-2 text-center">لكل {unit}</th>}<th className="w-28 p-2 text-center">% من التكلفة</th>
            </tr></thead>
            <tbody>
              {isLoading && <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">جارٍ الإعداد...</td></tr>}
              {(data?.lines ?? []).map(l => (
                <Fragment key={l.key}>
                  <tr className={`border-t ${l.strong ? "bg-[var(--tone-EBE7DF)] font-bold" : ""}`}>
                    <td className="p-2">
                      {!l.strong && l.items.length > 0
                        ? <button type="button" className="flex items-center gap-1 hover:text-primary" aria-expanded={!!open[l.key]} onClick={() => setOpen(o => ({ ...o, [l.key]: !o[l.key] }))}>{open[l.key] ? "▾" : "◂"} {l.title}</button>
                        : l.title}
                    </td>
                    <td className={`p-2 text-left ${l.total < 0 ? "text-rose-600" : ""}`} dir="ltr">{fmtAmount(l.total)}</td>
                    {quantity > 0 && <td className="p-2 text-left" dir="ltr">{(l.total / quantity).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</td>}
                    <td className="p-2 text-left text-muted-foreground" dir="ltr">{base ? `${round2(l.total / base * 100)}%` : "-"}</td>
                  </tr>
                  {open[l.key] && l.items.map(it => (
                    <tr key={`${l.key}-${it.accountId}`} className="text-xs text-muted-foreground">
                      <td className="p-1.5 pr-8"><span className="font-mono">{it.code}</span> {it.name}</td>
                      <td className="p-1.5 text-left" dir="ltr">{fmtAmount(it.amount)}</td>{quantity > 0 && <td />}<td />
                    </tr>
                  ))}
                </Fragment>
              ))}
              {data?.totals && (
                <tr className="border-t-2 bg-primary/10 font-bold">
                  <td className="p-2">تكلفة الوحدة ({unit})</td>
                  <td className="p-2 text-left" dir="ltr" colSpan={quantity > 0 ? 3 : 2}>{data.totals.unitCost != null ? data.totals.unitCost.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : "اكتب الكمية المنتجة"}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {setup && data?.totals && (
        <section className="rounded-2xl border bg-muted/20 p-4" aria-label="التحميل على مخزون آخر المدة">
          <h4 className="text-sm font-semibold">التحميل على مخزون آخر المدة</h4>
          {data.absorbed ? (
            <p className="mt-2 text-sm text-emerald-700">حُمّل على مخزون {to}: {fmtAmount(data.absorbed.amount)} في القيد {data.absorbed.entryNumber}، ويُعكس أول يوم بعدها.</p>
          ) : !setup.finishedGoodsAccountId || !setup.absorptionAccountId ? (
            <p className="mt-2 text-sm text-muted-foreground">لتحميل الأجور والتكاليف على المخزون: حدد في «تعديل الإعداد» حساب مخزون الإنتاج التام وحساب التكاليف المحمّلة.</p>
          ) : (
            <div className="mt-2 flex flex-wrap items-end gap-4 text-sm">
              <label className="grid gap-1 text-xs"><span className="text-muted-foreground">الكمية في مخزون آخر المدة ({unit})</span><AmountInput value={closingQty} onChange={setClosingQty} ariaLabel="الكمية في مخزون آخر المدة" className={`h-8 w-36 text-center ${ENTRY_TEXT}`} /></label>
              <div className="text-xs text-muted-foreground">
                الأجور والتكاليف {fmtAmount(conversion)}{quantity > 0 ? ` ÷ ${fmtAmount(quantity)} ${unit} = ${(conversion / quantity).toLocaleString("en-US", { maximumFractionDigits: 4 })} للوحدة` : " — اكتب الكمية المنتجة"}
                {absorbAmount > 0 && <span className="block text-sm font-bold text-foreground">يُحمَّل على المخزون: {fmtAmount(absorbAmount)}</span>}
              </div>
              <Button size="sm" className="h-8 text-xs" disabled={!absorbAmount || absorb.isPending}
                onClick={() => { if (confirm(`تحميل ${fmtAmount(absorbAmount)} على مخزون ${to}؟ يُعمل قيد في ${to} وقيد عكسه في اليوم التالي.`)) absorb.mutate({ setupId: setup.id, from, to, quantity, closingQuantity: closing }); }}>
                {absorb.isPending ? "جارٍ التحميل..." : "تحميل على المخزون"}
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/**
 * «قائمة الدخل»: in total (the statement with its comparison, branches and currencies), or by cost centre,
 * before or after the allocation rules.
 */
function IncomeStatementPage() {
  const [view, setView] = useState<"total" | "centres">("total");
  const viewSwitch = (
    <div role="radiogroup" aria-label="عرض قائمة الدخل" className="flex overflow-hidden rounded-md border text-xs">
      {([["total", "إجمالي"], ["centres", "حسب مراكز التكلفة"]] as const).map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => setView(v)} className={`px-3 py-1.5 ${view === v ? "bg-primary text-primary-foreground" : "bg-white hover:bg-muted"}`}>{label}</button>
      ))}
    </div>
  );
  return view === "centres" ? <IncomeByCentrePage viewSwitch={viewSwitch} /> : <div className="space-y-2"><div className="flex justify-start">{viewSwitch}</div><StatementsPage kind="income" /></div>;
}

function StatementsPage({ kind }: { kind: "income" | "balance" | "cash" }) {
  const [ledger, setLedger] = useState<Parameters<OpenAccount>[0] | null>(null);
  return (
    <>
      <FinancialStatementsPage kind={kind} onOpenAccount={setLedger} />
      <Dialog open={!!ledger} onOpenChange={open => { if (!open) setLedger(null); }}>
        <DialogContent dir="rtl" className="flex max-h-[85vh] w-[960px] max-w-[calc(100vw-32px)] flex-col">
          <DialogHeader className="px-4 pt-4"><DialogTitle className="text-right text-sm">كشف حساب: {ledger?.code} - {ledger?.name}</DialogTitle></DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {ledger && <LedgerDialogBody accountId={ledger.accountId} accountCode={ledger.code} accountName={ledger.name} fromDate={ledger.fromDate} toDate={ledger.toDate} />}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ─── Dirty State Context ───────────────────────────────────────────────────────
const DirtyCtx = createContext<{
  isDirty: boolean;
  setDirty: (v: boolean) => void;
  registerSave: (fn: (() => Promise<boolean>) | null) => void;
  registerDraftSave: (fn: (() => Promise<boolean>) | null) => void;
  confirmIfDirty: (action: () => void) => void;
}>({ isDirty: false, setDirty: () => {}, registerSave: () => {}, registerDraftSave: () => {}, confirmIfDirty: a => a() });

// ─── Content Router ────────────────────────────────────────────────────────────
function AccountingContent({ activeId, onSelect }: { activeId: MenuId; onSelect: (id: MenuId) => void }) {
  /** The entry a row of the list asked for, for the window that opens next. */
  const openedEntry = useRef<number | null>(null);
  const [ledgerCtx, setLedgerCtx] = useState<{ accountId: number; fromDate: string; toDate: string } | null>(null);
  const { setDirty, registerSave, registerDraftSave } = useContext(DirtyCtx);

  useEffect(() => {
    setDirty(false);
    registerSave(null);
    registerDraftSave(null);
  }, [activeId]);

  switch (activeId) {
    case "overview":           return <AccountingOverview onSelect={onSelect} />;
    case "journal-list":       return <JournalListPage onOpenEntry={id => { openedEntry.current = id; onSelect("new-journal"); }} onNew={() => { openedEntry.current = null; onSelect("new-journal"); }} />;
    case "receipt-voucher":    return <ReceiptVoucherPage />;
    case "payment-voucher":    return <PaymentVoucherPage />;
    case "new-journal":        return <><JournalListPage onOpenEntry={() => undefined} /><JournalEntryPage voucherType="journal" onNavigateTo={onSelect} openEntryId={openedEntry.current} onClose={() => { openedEntry.current = null; onSelect("journal-list"); }} /></>;
    case "opening-entry":      return <><JournalListPage onOpenEntry={() => undefined} /><JournalEntryPage voucherType="opening" onNavigateTo={onSelect} onClose={() => onSelect("journal-list")} /></>;
    case "closing-entry":      return <ClosingEntryPage />;
    case "accounts-tree":      return <ChartOfAccountsPage />;
    case "account-ledger":     return (
      <AccountLedgerPage
        initialAccountId={ledgerCtx?.accountId}
        initialFromDate={ledgerCtx?.fromDate}
        initialToDate={ledgerCtx?.toDate}
      />
    );
    case "cost-centers-list":  return <CostCentersPage />;
    case "analytic-codes":     return <AnalyticCodesPage />;
    case "cost-allocation":    return <CostAllocationPage />;
    case "trial-balance":      return (
      <TrialBalancePage
        onDrillDown={(id, fd, td) => {
          setLedgerCtx({ accountId: id, fromDate: fd, toDate: td });
          onSelect("account-ledger");
        }}
      />
    );
    case "income-statement":   return <IncomeStatementPage />;
    case "production-cost":    return <ProductionCostPage />;
    case "balance-sheet":      return <StatementsPage kind="balance" />;
    case "cash-flow":          return <StatementsPage kind="cash" />;
    case "posting-center":     return <PostingCenterPage />;
    case "approvals":          return <ApprovalsPage />;
    default:                   return <AccountingOverview onSelect={onSelect} />;
  }
}

// ─── Root ──────────────────────────────────────────────────────────────────────
export default function AccountingModule() {
  const [activeId, setActiveId] = useState<MenuId>("overview");

  // ── Dirty guard state ──────────────────────────────────────────────────────
  const [isDirty,      setIsDirtyState] = useState(false);
  const [showDirtyDlg, setShowDirtyDlg] = useState(false);
  const isDirtyRef       = useRef(false);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const saveFnRef        = useRef<(() => Promise<boolean>) | null>(null);
  const draftSaveFnRef   = useRef<(() => Promise<boolean>) | null>(null);

  const setDirty = useCallback((v: boolean) => {
    isDirtyRef.current = v;
    setIsDirtyState(v);
  }, []);

  const registerSave = useCallback((fn: (() => Promise<boolean>) | null) => {
    saveFnRef.current = fn;
  }, []);

  const registerDraftSave = useCallback((fn: (() => Promise<boolean>) | null) => {
    draftSaveFnRef.current = fn;
  }, []);

  const confirmIfDirty = useCallback((action: () => void) => {
    if (!isDirtyRef.current) { action(); return; }
    pendingActionRef.current = action;
    setShowDirtyDlg(true);
  }, []);

  const navigate = useCallback((id: MenuId) => confirmIfDirty(() => setActiveId(id)), [confirmIfDirty]);

  const ctxVal = useMemo(() => ({ isDirty, setDirty, registerSave, registerDraftSave, confirmIfDirty }), [isDirty, setDirty, registerSave, registerDraftSave, confirmIfDirty]);

  const executePending = () => {
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    setDirty(false);
    setShowDirtyDlg(false);
    action?.();
  };

  return (
    <DirtyCtx.Provider value={ctxVal}>
      <ModuleShell title="الحسابات العامة" icon={BookOpen} sections={menuSections} activeId={activeId} onSelect={navigate} homeId="overview" openSections={menuSections.map(s => s.id)}>
        <AccountingContent activeId={activeId} onSelect={navigate} />
      </ModuleShell>

      {/* ── Unsaved Changes Dialog ── */}
      <UnsavedChangesDialog
        open={showDirtyDlg}
        onSave={async () => {
          if (saveFnRef.current) {
            const ok = await saveFnRef.current();
            if (!ok) throw new Error("save failed");
          }
          executePending();
        }}
        onSaveAsDraft={draftSaveFnRef.current ? async () => {
          if (draftSaveFnRef.current) {
            const ok = await draftSaveFnRef.current();
            if (!ok) throw new Error("draft save failed");
          }
          executePending();
        } : undefined}
        onDiscard={executePending}
        onCancel={() => { setShowDirtyDlg(false); pendingActionRef.current = null; }}
      />
    </DirtyCtx.Provider>
  );
}

// ─── Tab Sub-Pages ─────────────────────────────────────────────────────────────
function AccSubPage({ activeId }: { activeId: string }) {
  // A tab of its own still moves between its list and its window (an entry opened from the list, and back).
  const [shown, setShown] = useState(activeId as MenuId);
  return <div className="h-full overflow-auto p-5" dir="rtl"><AccountingContent activeId={shown} onSelect={setShown} /></div>;
}
export function AccJournalTab()         { return <AccSubPage activeId="journal-list" />; }
export function AccReceiptTab()         { return <AccSubPage activeId="receipt-voucher" />; }
export function AccPaymentTab()         { return <AccSubPage activeId="payment-voucher" />; }
export function AccNewJournalTab()      { return <AccSubPage activeId="new-journal" />; }
export function AccOpeningTab()         { return <AccSubPage activeId="opening-entry" />; }
export function AccClosingTab()         { return <AccSubPage activeId="closing-entry" />; }
export function AccAccountsTab()        { return <AccSubPage activeId="accounts-tree" />; }
export function AccLedgerTab()          { return <AccSubPage activeId="account-ledger" />; }
export function AccCostCentersTab()     { return <AccSubPage activeId="cost-centers-list" />; }
export function AccAnalyticCodesTab()   { return <AccSubPage activeId="analytic-codes" />; }
export function AccProductionCostTab()  { return <AccSubPage activeId="production-cost" />; }
export function AccCostAllocationTab()  { return <AccSubPage activeId="cost-allocation" />; }
export function AccTrialBalanceTab()    { return <AccSubPage activeId="trial-balance" />; }
export function AccIncomeTab()          { return <AccSubPage activeId="income-statement" />; }
export function AccBalanceSheetTab()    { return <AccSubPage activeId="balance-sheet" />; }
export function AccCashFlowTab()        { return <AccSubPage activeId="cash-flow" />; }
