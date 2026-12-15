/**
 * DateSegmentInput — إدخال التاريخ بالشرائح YYYY-MM-DD
 *
 * ترتيب الإدخال:  DD → MM → YYYY
 * ترتيب العرض:   YYYY - MM - DD  (CSS order على flex)
 *
 * Tab / Shift+Tab   : ينتقل DD↔MM↔YYYY ثم يخرج طبيعياً
 * Enter             : ينتقل للأمام (DD→MM→YYYY ثم يخرج)
 * Shift+Enter       : ينتقل للخلف (يرجع داخل الحقل أو يخرج للحقل السابق)
 * ← →              : ينتقل بصرياً بين الأجزاء (اتجاه LTR)
 * Backspace فارغ   : يرجع للجزء السابق في ترتيب الإدخال
 * Auto-advance      : بعد 2 رقم في DD→MM وبعد اكتمال YYYY
 * onFocus           : يحدد المحتوى تلقائياً
 * Validation        : يتحقق من عدد أيام الشهر والسنة الكبيسة
 *
 * Props:
 *   standalone   — true: حدود كاملة (بدون زر تقويم)
 *                  false (افتراضي): بدون حد يمين (للاقتران بزر التقويم)
 */
import { useRef, useState, useEffect } from "react";
import type { KeyboardEvent, CSSProperties, MouseEvent, Ref, RefObject } from "react";

export interface DateSegmentInputProps {
  value: string;
  onChange: (v: string) => void;
  onNavigate?: (direction: "next" | "previous") => void;
  style?: CSSProperties;
  className?: string;
  standalone?: boolean;
  tabIndex?: number;
  disabled?: boolean;
  readOnly?: boolean;
  /** A line of a document shows no DD MM YYYY: an empty line is empty. */
  hideHints?: boolean;
  selectOnFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onMouseDown?: (event: MouseEvent<HTMLDivElement>) => void;
  onFocus?: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
}

function daysInMonth(mo: number, y: number): number {
  return new Date(y, mo, 0).getDate();
}

function parse(iso: string): [string, string, string] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  return m ? [m[3], m[2], m[1]] : ["", "", ""];
}

function build(dd: string, mm: string, yyyy: string): string {
  if (dd.length === 2 && mm.length === 2 && yyyy.length === 4) {
    const d = +dd, mo = +mm, y = +yyyy;
    if (d >= 1 && mo >= 1 && mo <= 12 && y >= 1000 && d <= daysInMonth(mo, y))
      return `${yyyy}-${mm}-${dd}`;
  }
  return "";
}

const FOCUSABLE_SEL = [
  'input:not([disabled]):not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="reset"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[data-enter-nav="true"]:not([disabled])',
].join(", ");

function getFocusable(doc: Document): HTMLElement[] {
  return Array.from(doc.querySelectorAll<HTMLElement>(FOCUSABLE_SEL)).filter(el =>
    el.offsetParent !== null &&
    !el.getAttribute("data-global-keyboard") &&
    !el.hasAttribute("data-no-desktop-field") &&
    !(el.closest('[tabindex="-1"]') && !el.closest('[role="dialog"]') && !el.hasAttribute("data-enter-nav"))
  );
}

function focusNext(from: HTMLElement | null) {
  if (!from) return;
  const all = getFocusable(from.ownerDocument ?? document);
  const i = all.indexOf(from);
  if (i >= 0 && i + 1 < all.length) all[i + 1].focus();
}

function focusPrev(from: HTMLElement | null) {
  if (!from) return;
  const all = getFocusable(from.ownerDocument ?? document);
  const i = all.indexOf(from);
  if (i > 0) all[i - 1].focus();
}

export function DateSegmentInput({
  value, onChange, onNavigate, style, className, standalone = false, tabIndex, disabled,
  readOnly = false, hideHints = false, selectOnFocus = true, inputRef, onMouseDown, onFocus, onKeyDown,
}: DateSegmentInputProps) {
  const [dd,   setDd]   = useState("");
  const [mm,   setMm]   = useState("");
  const [yyyy, setYyyy] = useState("");

  const ddRef   = useRef<HTMLInputElement>(null);
  const mmRef   = useRef<HTMLInputElement>(null);
  const yyyyRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const [d, m, y] = parse(value);
    setDd(d); setMm(m); setYyyy(y);
  }, [value]);

  const allFilled = dd.length === 2 && mm.length === 2 && yyyy.length === 4;
  const isError   = allFilled && !build(dd, mm, yyyy);

  const focusSegment = (ref: RefObject<HTMLInputElement | null>) => {
    ref.current?.focus();
    if (selectOnFocus && !readOnly) ref.current?.select();
  };

  const emit = (d: string, m: string, y: string) => {
    if (!d && !m && !y) { onChange(""); return; }
    const iso = build(d, m, y);
    if (iso) onChange(iso);
  };

  // ── DD ──────────────────────────────────────────────────────────────────────
  const onDdChange = (raw: string) => {
    const v = raw.replace(/\D/g, "").slice(0, 2);
    setDd(v);
    if (v.length === 2) focusSegment(mmRef);
    emit(v, mm, yyyy);
  };

  const onDdKey = (e: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault(); focusSegment(mmRef);
    } else if (e.key === "Enter" && e.shiftKey) {
      e.preventDefault(); focusPrev(ddRef.current);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault(); focusSegment(mmRef);
    }
  };

  // ── MM ──────────────────────────────────────────────────────────────────────
  const onMmChange = (raw: string) => {
    const v = raw.replace(/\D/g, "").slice(0, 2);
    setMm(v);
    if (v.length === 2 && +v >= 1 && +v <= 12) {
      focusSegment(yyyyRef);
    }
    emit(dd, v, yyyy);
  };

  const onMmKey = (e: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault(); focusSegment(yyyyRef);
    } else if (e.key === "Enter" && e.shiftKey) {
      e.preventDefault(); focusSegment(ddRef);
    } else if (e.key === "ArrowRight") {
      e.preventDefault(); focusSegment(ddRef);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault(); focusSegment(yyyyRef);
    } else if (e.key === "Backspace" && mm === "") {
      e.preventDefault(); focusSegment(ddRef);
    }
  };

  // ── YYYY ─────────────────────────────────────────────────────────────────────
  const onYyyyChange = (raw: string) => {
    const v = raw.replace(/\D/g, "").slice(0, 4);
    setYyyy(v);
    if (v.length === 4) focusNext(yyyyRef.current);
    emit(dd, mm, v);
  };

  const onYyyyKey = (e: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault(); onNavigate ? onNavigate("next") : focusNext(yyyyRef.current);
    } else if (e.key === "Enter" && e.shiftKey) {
      e.preventDefault(); onNavigate ? onNavigate("previous") : focusSegment(mmRef);
    } else if (e.key === "ArrowRight") {
      e.preventDefault(); focusSegment(mmRef);
    } else if (e.key === "Backspace" && yyyy === "") {
      e.preventDefault(); focusSegment(mmRef);
    }
  };

  const borderColor = isError ? "#ef4444" : "#d1d5db";

  const seg: CSSProperties = {
    border: "none", outline: "none", background: "transparent",
    textAlign: "center", fontFamily: "inherit", fontSize: "inherit",
    color: disabled ? "#9ca3af" : "inherit",
    padding: "0 1px", lineHeight: 1,
  };

  return (
    <div
      dir="ltr"
      className={className}
      onMouseDown={onMouseDown}
      data-ui="date-field"
      data-nav-internal="true"
      data-no-desktop-field
      title={isError ? "تاريخ غير صحيح" : undefined}
      style={{
        display: "flex", alignItems: "center",
        border: `1px solid ${borderColor}`,
        borderRadius: standalone ? 4 : "4px 0 0 4px",
        borderRight: standalone ? `1px solid ${borderColor}` : "none",
        background: isError ? "#fff5f5" : (disabled ? "#f9fafb" : "white"),
        paddingInline: 5,
        cursor: disabled ? "not-allowed" : undefined,
        ...style,
      }}
    >
      {/*
        DOM order  : DD(1st) → MM(2nd) → YYYY(3rd)   ← ترتيب Tab الطبيعي
        CSS order  : YYYY(1) - sep(2) - MM(3) - sep(4) - DD(5)  ← العرض البصري
      */}
      <input
         ref={element => {
           ddRef.current = element;
           if (typeof inputRef === "function") inputRef(element);
           else if (inputRef && "current" in inputRef) inputRef.current = element;
         }}
        value={dd}
        onChange={e => onDdChange(e.target.value)}
         onKeyDown={onDdKey}
         onFocus={e => { if (selectOnFocus && !readOnly) e.currentTarget.select(); onFocus?.(); }}
        placeholder={hideHints ? "" : "DD"}
        maxLength={2}
        inputMode="numeric"
        disabled={disabled}
         readOnly={readOnly}
        tabIndex={tabIndex}
        style={{ ...seg, width: 20, order: 5 }}
      />
      <input
        ref={mmRef}
        value={mm}
        onChange={e => onMmChange(e.target.value)}
         onKeyDown={onMmKey}
         onFocus={e => { if (selectOnFocus && !readOnly) e.currentTarget.select(); onFocus?.(); }}
        placeholder={hideHints ? "" : "MM"}
        maxLength={2}
        inputMode="numeric"
        disabled={disabled}
         readOnly={readOnly}
        tabIndex={tabIndex !== undefined ? -1 : undefined}
        style={{ ...seg, width: 20, order: 3 }}
      />
      <input
        ref={yyyyRef}
        value={yyyy}
        onChange={e => onYyyyChange(e.target.value)}
         onKeyDown={onYyyyKey}
         onFocus={e => { if (selectOnFocus && !readOnly) e.currentTarget.select(); onFocus?.(); }}
        placeholder={hideHints ? "" : "YYYY"}
        maxLength={4}
        inputMode="numeric"
        disabled={disabled}
         readOnly={readOnly}
        tabIndex={tabIndex !== undefined ? -1 : undefined}
        style={{ ...seg, width: 34, order: 1 }}
      />
      <span style={{ color: isError ? "#ef4444" : "inherit", userSelect: "none", fontSize: 11, margin: "0 1px", order: 2 }}>-</span>
      <span style={{ color: isError ? "#ef4444" : "inherit", userSelect: "none", fontSize: 11, margin: "0 1px", order: 4 }}>-</span>
    </div>
  );
}

export default DateSegmentInput;
