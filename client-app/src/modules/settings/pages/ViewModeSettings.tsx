import * as React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/core/ui/card';
import { Check, LayoutPanelLeft, PanelTop, Volume2 } from 'lucide-react';
import { setTopBarLook, topBarLook, type TopBarLook } from '@/shared/lib/topBar';
import { UI_STYLES, type UiStyle } from '@/shared/lib/uiStyle';
import { Switch } from '@/core/ui/switch';
import { useAuth } from '@/core/hooks/useAuth';
import { ModuleLayoutToggle } from '@/shared/components/ModuleShell';
import { useUiPrefs, type LayoutMode } from '@/core/contexts/UiPrefsContext';

// ─── إعداد "طريقة عرض واجهة النظام" ──────────────────────────────────────────
// اختيار شخصي لكل مستخدم + افتراضي المنشأة (للمسؤول فقط)

const MODES: Array<{ value: LayoutMode; label: string; desc: string }> = [
  { value: 'vertical',   label: 'رأسية',   desc: 'القائمة الرئيسية بشكل رأسي على جانب الشاشة' },
  { value: 'horizontal', label: 'أفقية',   desc: 'القائمة الرئيسية بشكل أفقي أعلى الشاشة' },
  { value: 'apps',       label: 'مركزية',  desc: 'وحدات النظام في منتصف الصفحة على شكل أيقونات' },
];

function ModeThumb({ mode }: { mode: LayoutMode }) {
  return (
    <div className="w-full h-16 rounded-md border border-border bg-muted/40 overflow-hidden flex" dir="rtl">
      {mode === 'vertical' && (
        <>
          <div className="w-1/4 h-full bg-primary/25" />
          <div className="flex-1 p-1.5 flex flex-col gap-1">
            <div className="h-1.5 w-3/4 rounded bg-foreground/15" />
            <div className="h-1.5 w-1/2 rounded bg-foreground/10" />
            <div className="flex-1 rounded bg-foreground/5" />
          </div>
        </>
      )}
      {mode === 'horizontal' && (
        <div className="flex-1 flex flex-col">
          <div className="h-3 bg-primary/25" />
          <div className="h-2 bg-primary/10" />
          <div className="flex-1 p-1.5">
            <div className="h-full rounded bg-foreground/5" />
          </div>
        </div>
      )}
      {mode === 'apps' && (
        <div className="flex-1 flex flex-col">
          <div className="h-2.5 bg-primary/25" />
          <div className="flex-1 p-1.5 flex flex-col items-center gap-1">
            <div className="h-1.5 w-1/2 rounded-full bg-foreground/15" />
            <div className="grid grid-cols-4 gap-1 w-full flex-1 mt-0.5">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="rounded bg-primary/20" />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ViewModeSettings() {
  const { user } = useAuth();
  const { layoutMode, setLayoutMode, orgDefaultLayoutMode, setOrgDefaultLayoutMode,
          modalAlertSound, setModalAlertSound } = useUiPrefs();
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin';

  return (
    <Card>
      <CardHeader className="pb-3 pt-4 px-4">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <LayoutPanelLeft className="w-4 h-4 text-primary" />
          طريقة عرض واجهة النظام
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-4 flex flex-col gap-4">
        <p className="text-[11px] text-muted-foreground -mt-1">
          اختيار شخصي — يُحفظ لحسابك ويُطبَّق على هذا الجهاز وأي جهاز آخر تسجّل الدخول منه
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {MODES.map(m => {
            const active = layoutMode === m.value;
            return (
              <button
                key={m.value}
                onClick={() => setLayoutMode(m.value)}
                className={`relative text-start rounded-lg border p-3 transition-all ${
                  active
                    ? 'border-primary ring-2 ring-primary/25 bg-primary/5'
                    : 'border-border hover:border-primary/40 hover:bg-accent/50'
                }`}
                data-testid={`viewmode-option-${m.value}`}
              >
                {active && (
                  <span className="absolute top-2 left-2 w-4 h-4 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                    <Check className="w-3 h-3" />
                  </span>
                )}
                <ModeThumb mode={m.value} />
                <p className="text-xs font-semibold mt-2">{m.label}</p>
                <p className="text-[10px] text-muted-foreground mt-0.5 leading-snug">{m.desc}</p>
              </button>
            );
          })}
        </div>

        {/* ── أفرع الوحدات ── */}
        <div className="border-t border-border pt-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold">طريقة عرض أفرع الوحدات</p>
            <p className="text-[11px] text-muted-foreground mt-0.5">بعد ما تفتح وحدة زي المشتريات: أفرعها تظهر رأسي على الجانب، أو أفقي فوق، أو مركزي كأيقونات</p>
          </div>
          <ModuleLayoutToggle />
        </div>

        {/* ── إعداد أصوات التنبيه ───────────────────────────────────────────── */}
        <div className="border-t border-border pt-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-primary shrink-0" />
              <div>
                <p className="text-xs font-semibold">تشغيل أصوات التنبيه في النوافذ المنبثقة</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  نغمة خفيفة عند الضغط خارج النافذة المفتوحة — الحركة والرسالة تعمل دائماً
                </p>
              </div>
            </div>
            <Switch
              checked={modalAlertSound}
              onCheckedChange={setModalAlertSound}
              aria-label="تفعيل أصوات التنبيه"
            />
          </div>
        </div>

        {/* ── النمط البصري للواجهات ─────────────────────────────────────────── */}
        <UiStyleChoice />

        {/* ── شكل الشريط العلوي ─────────────────────────────────────────────── */}
        <TopBarChoice />

        {isAdmin && (
          <div className="border-t border-border pt-3">
            <p className="text-xs font-semibold mb-1.5">الافتراضي للمنشأة (للمستخدمين الجدد)</p>
            <p className="text-[11px] text-muted-foreground mb-2">
              يُطبَّق على المستخدمين الذين لم يختاروا طريقة عرض بعد
            </p>
            <div className="flex flex-wrap gap-2">
              {MODES.map(m => {
                const active = orgDefaultLayoutMode === m.value;
                return (
                  <button
                    key={m.value}
                    onClick={() => setOrgDefaultLayoutMode(m.value)}
                    className={`px-3 py-1.5 rounded-lg border text-xs transition-colors ${
                      active
                        ? 'border-primary bg-primary/10 text-primary font-semibold'
                        : 'border-border text-muted-foreground hover:text-foreground hover:bg-accent'
                    }`}
                    data-testid={`org-default-${m.value}`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** The top bar's look on this device: each choice shows a small sample of itself. */
function TopBarChoice() {
  const [look, setLook] = React.useState<TopBarLook>(topBarLook);
  const choose = (next: TopBarLook) => { setLook(next); setTopBarLook(next); };
  const looks: Array<[TopBarLook, string, string, React.CSSProperties]> = [
    ["gradient", "متدرج", "من الكحلي إلى الأخضر، بألوان أيقونات الوحدات", { background: "linear-gradient(90deg,#0B4D66,#127A63)" }],
    ["white", "أبيض بخط ذهبي", "أبيض بظل خفيف وخط ذهبي أسفله", { background: "#fff", borderBottom: "3px solid #F2A11B", boxShadow: "0 1px 4px rgba(60,45,20,.15)" }],
  ];
  return (
    <div className="border-t border-border pt-3">
      <div className="mb-2 flex items-center gap-2"><PanelTop className="h-4 w-4 shrink-0 text-primary" /><div><p className="text-xs font-semibold">شكل الشريط العلوي</p><p className="mt-0.5 text-[11px] text-muted-foreground">يُحفظ على هذا الجهاز ويظهر فورًا</p></div></div>
      <div role="radiogroup" aria-label="شكل الشريط العلوي" className="grid max-w-xl grid-cols-2 gap-3">
        {looks.map(([id, label, hint, sample]) => (
          <button key={id} type="button" role="radio" aria-checked={look === id} onClick={() => choose(id)}
            className={`rounded-xl border p-2 text-right transition-colors ${look === id ? "border-primary ring-2 ring-primary/30" : "border-border hover:bg-muted"}`}>
            <div className="h-7 rounded-md" style={sample} />
            <p className="mt-2 text-xs font-semibold">{label}</p><p className="text-[11px] text-muted-foreground">{hint}</p>
          </button>
        ))}
      </div>
    </div>
  );
}

/** A small picture of each style: a header, a field, a button, a table head, a total. */
const STYLE_SAMPLE: Record<UiStyle, { page: string; card: React.CSSProperties; field: React.CSSProperties; button: React.CSSProperties; head: React.CSSProperties; total: React.CSSProperties }> = {
  current: { page: "var(--tone-ECE6DA)", card: { background: "#fff", borderRadius: 4 }, field: { background: "#fff", border: "1px solid #b0a89a", borderRadius: 3 }, button: { background: "#fff", border: "1px solid #b0a89a", borderRadius: 3 }, head: { background: "#DAD271" }, total: { background: "#D19C05", borderRadius: 4 } },
  flat: { page: "#f6f7f9", card: { background: "#fff", borderRadius: 6, border: "1px solid #e5e7eb" }, field: { background: "#f3f4f6", borderRadius: 6 }, button: { background: "#e8f1f5", borderRadius: 6 }, head: { background: "#fff", borderBottom: "1px solid #e5e7eb" }, total: { background: "#f3f4f6", borderRadius: 6 } },
  soft3d: { page: "var(--tone-ECE6DA)", card: { background: "linear-gradient(var(--tone-FFFDF9),var(--tone-F1EBDF))", borderRadius: 8, boxShadow: "0 2px 0 #cdbfa6, 0 4px 8px rgba(60,45,20,.2)" }, field: { background: "var(--tone-FDFBF7)", borderRadius: 6, boxShadow: "inset 0 2px 3px rgba(60,45,20,.2)" }, button: { background: "linear-gradient(var(--tone-FFFDF8),var(--tone-EFE7D8))", borderRadius: 6, boxShadow: "0 2px 0 #cdbfa6" }, head: { background: "linear-gradient(var(--tone-FBF4E4),var(--tone-E9DCC0))" }, total: { background: "linear-gradient(#e7b520,#b98a05)", borderRadius: 6, boxShadow: "0 2px 0 #94700a" } },
  cards: { page: "#eef1f6", card: { background: "#fff", borderRadius: 10, boxShadow: "0 4px 12px rgba(15,23,42,.1)" }, field: { background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 7 }, button: { background: "#e6f4ef", borderRadius: 7 }, head: { background: "#f6f8fb" }, total: { background: "linear-gradient(135deg,#0B4D66,#127A63)", borderRadius: 8 } },
  classic: { page: "var(--tone-D4D0C8)", card: { background: "var(--tone-ECE9D8)", boxShadow: "inset -1px -1px 0 #404040, inset 1px 1px 0 #fff" }, field: { background: "#fff", boxShadow: "inset 1px 1px 0 #808080, inset -1px -1px 0 #fff" }, button: { background: "var(--tone-ECE9D8)", boxShadow: "inset -1px -1px 0 #404040, inset 1px 1px 0 #fff" }, head: { background: "var(--tone-ECE9D8)", boxShadow: "inset -1px -1px 0 #808080, inset 1px 1px 0 #fff" }, total: { background: "#000080" } },
};

/** «النمط البصري للواجهات»: the user's own style, shown at once; and, for an administrator, the organization's. */
function UiStyleChoice() {
  const { uiStyle, setUiStyle, effectiveUiStyle, orgDefaultUiStyle, setOrgDefaultUiStyle } = useUiPrefs();
  const { user } = useAuth(); const admin = user?.role === 'admin' || user?.role === 'superadmin';
  return (
    <div className="border-t border-border pt-3">
      <div className="mb-2"><p className="text-xs font-semibold">النمط البصري للواجهات</p><p className="mt-0.5 text-[11px] text-muted-foreground">مستقل عن طريقة عرض القوائم، ويُحفظ لحسابك ويظهر فورًا دون إعادة تشغيل{uiStyle ? "" : " — تتبع الآن نمط المنشأة"}</p></div>
      <div role="radiogroup" aria-label="النمط البصري للواجهات" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {UI_STYLES.map(({ id, label, hint }) => { const k = STYLE_SAMPLE[id]; return (
          <button key={id} type="button" role="radio" aria-checked={effectiveUiStyle === id} onClick={() => setUiStyle(id)}
            className={`rounded-xl border p-2 text-right transition-colors ${effectiveUiStyle === id ? "border-primary ring-2 ring-primary/30" : "border-border hover:bg-muted"}`}>
            <div aria-hidden className="space-y-1.5 rounded-lg p-2" style={{ background: k.page }}>
              <div className="flex gap-1.5 p-1.5" style={k.card}><div className="h-3 flex-1" style={k.field} /><div className="h-3 w-6" style={k.button} /></div>
              <div className="overflow-hidden" style={{ ...k.card, padding: 0 }}><div className="h-2.5" style={k.head} /><div className="h-2 border-t border-black/5 bg-white/70" /><div className="h-2 border-t border-black/5 bg-white/70" /></div>
              <div className="h-3 w-2/3" style={k.total} />
            </div>
            <p className="mt-2 text-xs font-semibold">{label}{id === "current" ? " (الافتراضي)" : ""}</p><p className="text-[11px] text-muted-foreground">{hint}</p>
          </button>
        ); })}
      </div>
      {uiStyle && <button type="button" className="mt-2 text-[11px] text-primary hover:underline" onClick={() => setUiStyle(null)}>اتباع نمط المنشأة</button>}
      {admin && <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-[11px] text-muted-foreground">النمط الافتراضي للمنشأة (لمن لم يختر نمطًا):</span>
        {UI_STYLES.map(({ id, label }) => <button key={id} type="button" aria-pressed={(orgDefaultUiStyle ?? "current") === id} onClick={() => setOrgDefaultUiStyle(id)} className={`rounded-full border px-3 py-1 text-[11px] ${(orgDefaultUiStyle ?? "current") === id ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}>{label}</button>)}</div>}
    </div>
  );
}
