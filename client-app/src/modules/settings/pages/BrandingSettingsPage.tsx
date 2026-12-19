import { useState, useEffect, useRef } from 'react';
import { trpc } from '@/shared/lib/trpc';
import { useBranding, applyCssVariables, textOn, DEFAULT_BRANDING, type BrandingSettings } from '@/core/contexts/BrandingContext';
import { toast } from 'sonner';
import { notifyNoChanges } from '@/shared/hooks/useSavedForm';
import { Card, CardContent, CardHeader, CardTitle } from '@/core/ui/card';
import { Button } from '@/core/ui/button';
import { Input } from '@/core/ui/input';
import { Label } from '@/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/core/ui/select';
import { Palette, RotateCcw, Save, Eye, Monitor, Upload, Image, Sliders, Layers } from 'lucide-react';
import { useAuth } from '@/core/hooks/useAuth';
import ViewModeSettings from './ViewModeSettings';

// ─── Toggle Switch ─────────────────────────────────────────────────────────────
function Toggle({ value, onChange, label, hint }: {
  value: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <div className="flex-1 min-w-0">
        <span className="text-[12px] font-medium text-foreground">{label}</span>
        {hint && <p className="text-[10px] text-muted-foreground mt-0.5 leading-tight">{hint}</p>}
      </div>
      <button
        type="button"
        onClick={() => onChange(!value)}
        className="relative shrink-0"
        style={{
          width: 36, height: 20,
          borderRadius: 10,
          background: value ? 'var(--primary)' : 'var(--border)',
          border: 'none',
          cursor: 'pointer',
          transition: 'background 0.2s',
          padding: 0,
        }}
        aria-checked={value}
        role="switch"
      >
        <span style={{
          display: 'block',
          width: 14, height: 14,
          borderRadius: '50%',
          background: '#fff',
          position: 'absolute',
          top: 3,
          left: value ? 19 : 3,
          transition: 'left 0.2s',
          boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
        }} />
      </button>
    </div>
  );
}

const isColor = (value: string) => /^#[0-9a-f]{6}$/i.test(value);
const COLOR_KEYS = ['primary_color', 'secondary_color', 'accent_color', 'background_color', 'card_background_color', 'text_color', 'button_text_color',
  'sidebar_color', 'sidebar_text_color', 'sidebar_active_color'] as const;

/** Ready-made looks: one click fills the colours, saving applies them for everyone. */
const look = (name: string, primary: string, secondary: string, accent: string, background: string, bar: string, login: string, tone: NonNullable<BrandingSettings['tone']> = 'cream') => ({
  name, colors: {
    primary_color: primary, secondary_color: secondary, accent_color: accent, background_color: background, card_background_color: '#FFFFFF',
    text_color: '#2F2F2F', button_text_color: '#FFFFFF', sidebar_color: bar, sidebar_text_color: '#E5E7EB', sidebar_active_color: primary,
    login_background_type: 'gradient' as const, login_background_value: login, tone,
  },
});
const { primary_color, secondary_color, accent_color, background_color, sidebar_color, login_background_value } = DEFAULT_BRANDING;
const LOOKS = [
  // The default: the light lilac grey the owner chose.
  look('ون سوفت ليلكي', primary_color, secondary_color, accent_color, background_color, sidebar_color, login_background_value, 'lilac'),
  look('ون سوفت', primary_color, '#E4DFDA', accent_color, '#ECE7DD', sidebar_color, 'linear-gradient(145deg, #E8E0D4 0%, #D4CCC0 40%, #C8C0B4 100%)'),
  // The same look on neutral grey: every cream shade of the screens turns to the grey of its lightness.
  look('ون سوفت رمادي', primary_color, '#E0E0E0', accent_color, '#F0F0F0', sidebar_color, 'linear-gradient(145deg, #E2E2E2 0%, #CFCFCF 40%, #C2C2C2 100%)', 'grey'),
  // The warm grey with a slight pink cast, as it shows on a laptop screen.
  look('ون سوفت وردي', primary_color, '#E6DEDB', accent_color, '#EDE5E2', sidebar_color, 'linear-gradient(145deg, #E9E0DD 0%, #D6CBC7 40%, #C9BDB9 100%)', 'rose'),
  // «رصاصي روز»: halfway between the grey and the rose, as the owner asked.
  look('ون سوفت رصاصي روز', primary_color, '#E3DFDE', accent_color, '#EFEBE9', sidebar_color, 'linear-gradient(145deg, #E6E1E0 0%, #D3CDCB 40%, #C6BFBD 100%)', 'rosegrey'),
  look('ون سوفت رصاصي مزرق', primary_color, '#DCE1E7', accent_color, '#E3E8EE', sidebar_color, 'linear-gradient(145deg, #DDE2E8 0%, #C9CED4 40%, #BDC2C8 100%)', 'bluegrey'),
  // The same cast at the darkness of the owner's photograph.
  look('ون سوفت رصاصي مزرق غامق', primary_color, '#B6C0CA', accent_color, '#BCC6D0', sidebar_color, 'linear-gradient(145deg, #B7C1CB 0%, #A7B1BB 40%, #9EA8B2 100%)', 'steel'),
  look('أخضر', '#2F7D5B', '#DCE8E1', '#ECF5F0', '#EEF3EF', '#17402F', 'linear-gradient(145deg, #E3EEE7 0%, #BFD8CA 100%)'),
  look('نبيتي', '#8C3B4A', '#EADCDD', '#F8EEF0', '#F4EEEC', '#4A1C26', 'linear-gradient(145deg, #F3E6E4 0%, #DDBFC2 100%)'),
  look('بنفسجي', '#6250A8', '#E2DEF0', '#F1EFF9', '#F0EFF5', '#2E2654', 'linear-gradient(145deg, #ECE9F6 0%, #C9C1E4 100%)'),
  look('رمادي', '#47525E', '#E1E4E8', '#EEF0F2', '#F1F2F4', '#262D36', 'linear-gradient(145deg, #EDEFF2 0%, #C9CED6 100%)'),
];

const TAB_STYLES = [
  ['flat', 'مسطّح', 'الشكل الافتراضي'],
  ['raised', 'بارز', 'زر مجسّم ينضغط عند اختياره'],
  ['glossy', 'زجاجي', 'لامع بطابع ويندوز الكلاسيكي'],
] as const;

// ─── ColorField ────────────────────────────────────────────────────────────────
function ColorField({
  label, value, onChange, hint,
}: { label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <div className="flex items-center gap-2">
      <div className="relative w-8 h-8 shrink-0">
        <input
          type="color"
          value={isColor(value) ? value : '#000000'}
          aria-label={label}
          onChange={e => onChange(e.target.value)}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
        <div
          className="w-8 h-8 rounded-md border border-border cursor-pointer"
          style={{ background: value }}
        />
      </div>
      <div className="flex-1 min-w-0">
        <Label className="text-[11px] text-muted-foreground mb-0.5 block">{label}</Label>
        <Input
          value={value}
          onChange={e => onChange(e.target.value)}
          dir="ltr" aria-invalid={!isColor(value)}
          className={`h-7 text-[11px] font-mono ${isColor(value) ? '' : 'border-destructive'}`}
          placeholder="#000000"
        />
      </div>
      {hint && <span className="text-[10px] text-muted-foreground shrink-0">{hint}</span>}
    </div>
  );
}

// ─── Section ───────────────────────────────────────────────────────────────────
function Section({ title, icon: Icon, children }: { title: string; icon: React.ElementType; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="pb-3 pt-4 px-4">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Icon className="w-4 h-4 text-primary" />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        <div className="grid grid-cols-2 gap-3">
          {children}
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Previews ─────────────────────────────────────────────────────────────────
function LoginPreview({ s }: { s: BrandingSettings }) {
  const bg =
    s.login_background_type === 'solid'  ? s.login_background_value :
    s.login_background_type === 'image'  ? `url(${s.login_background_value}) center/cover no-repeat` :
    s.login_background_value;
  const r = `${s.border_radius}px`;
  const title = bg === DEFAULT_BRANDING.login_background_value ? undefined : s.login_background_type === 'image' ? '#FFFFFF' : textOn(bg);
  return (
    <div style={{
      background: bg, borderRadius: 12, padding: 20, minHeight: 340,
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      gap: 12, fontFamily: "'Cairo', Tahoma, sans-serif",
    }}>
      <img src={s.logo_url || '/logo.png'} alt="" style={{ width: 52, height: 52, borderRadius: r, objectFit: s.logo_url ? 'contain' : 'cover', background: s.logo_url ? '#FFFFFF' : undefined }} />
      <div style={{ textAlign: 'center' }}>
        <div style={{ color: title ?? s.text_color, fontWeight: 800, fontSize: s.font_size + 4 }}>
          One<span style={{ color: title ?? s.primary_color }}>Soft</span> ERP
        </div>
        <div style={{ color: title ?? s.text_color, opacity: 0.7, fontSize: s.font_size - 1, marginTop: 2 }}>
          نظام إدارة الأعمال المتكامل
        </div>
      </div>
      <div style={{
        background: s.card_background_color, borderRadius: r,
        padding: '14px 16px', width: '100%', display: 'flex', flexDirection: 'column', gap: 8,
      }}>
        <input readOnly placeholder="اسم المستخدم" style={{
          background: s.background_color, border: `1px solid #D4CDC1`, borderRadius: r,
          padding: '6px 10px', fontSize: s.font_size - 1, color: s.text_color,
          outline: 'none', width: '100%', boxSizing: 'border-box',
        }} />
        <input readOnly type="password" placeholder="كلمة المرور" style={{
          background: s.background_color, border: `1px solid #D4CDC1`, borderRadius: r,
          padding: '6px 10px', fontSize: s.font_size - 1, color: s.text_color,
          outline: 'none', width: '100%', boxSizing: 'border-box',
        }} />
        <button style={{
          background: s.primary_color, color: s.button_text_color, border: 'none',
          borderRadius: r, padding: '8px', fontWeight: 700,
          fontSize: s.font_size - 1, cursor: 'default', width: '100%',
        }}>تسجيل الدخول</button>
      </div>
    </div>
  );
}

function SidebarPreview({ s }: { s: BrandingSettings }) {
  const items = ['لوحة التحكم', 'المبيعات', 'المشتريات', 'المحاسبة', 'الإعدادات'];
  return (
    <div style={{
      background: s.sidebar_color, borderRadius: 10, padding: '12px 0',
      width: '100%', fontFamily: "'Cairo', Tahoma, sans-serif",
    }}>
      <div style={{ padding: '4px 12px 8px', borderBottom: `1px solid rgba(255,255,255,0.06)`, marginBottom: 4 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <img src="/logo.png" style={{ width: 28, height: 28, borderRadius: 6 }} />
          <span style={{ color: s.sidebar_text_color, fontWeight: 700, fontSize: 12 }}>OneSoft ERP</span>
        </div>
      </div>
      {items.map((item, i) => (
        <div key={item} style={{
          padding: '8px 12px', margin: '1px 8px', borderRadius: 4, cursor: 'default',
          background: i === 0 ? s.sidebar_active_color : 'transparent',
          color: i === 0 ? s.button_text_color : s.sidebar_text_color,
          fontSize: 12, fontWeight: i === 0 ? 700 : 500,
        }}>{item}</div>
      ))}
    </div>
  );
}

// ─── Transition mini-preview ──────────────────────────────────────────────────
const TRANSITION_LABELS: Record<string, string> = {
  none:         'بدون حركة — الدخول الفوري',
  fade:         'تلاشي هادئ (Fade)',
  slide:        'انزلاق للأعلى (Slide)',
  zoom:         'تكبير وتلاشي (Zoom)',
  split_center: 'انقسام من المنتصف ✦',
};

const STARTUP_PAGE_LABELS: Record<string, string> = {
  dashboard:    'لوحة التحكم',
  sales:        'المبيعات',
  pos:          'نقطة البيع',
  accounting:   'المحاسبة',
  last_opened:  'آخر الشاشات اللي كانت مفتوحة',
};

const VIEW_MODE_LABELS: Record<string, string> = {
  normal:   'عادي',
  compact:  'مضغوط (Compact)',
  wide:     'موسّع (Wide)',
};

// ─── BrandingSettingsPage ──────────────────────────────────────────────────────
export default function BrandingSettingsPage() {
  const { settings, reload } = useBranding();
  const { user } = useAuth();
  const [form, setForm] = useState<BrandingSettings>({ ...settings });
  const [previewMode, setPreviewMode] = useState<'login' | 'sidebar'>('login');
  const [uploading, setUploading] = useState<'logo' | 'login' | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const loginInputRef = useRef<HTMLInputElement>(null);
  const saved = useRef(settings);
  saved.current = settings;

  useEffect(() => { setForm({ ...settings }); }, [settings]);
  // Shown while choosing; leaving without saving puts the saved look back.
  useEffect(() => { if (COLOR_KEYS.every(key => isColor(form[key]))) applyCssVariables(form); }, [form]);
  useEffect(() => () => applyCssVariables(saved.current), []);

  const set = <K extends keyof BrandingSettings>(k: K, v: BrandingSettings[K]) =>
    setForm(p => ({ ...p, [k]: v }));

  const saveMutation = trpc.branding.saveSettings.useMutation({
    onSuccess: () => { toast.success('تم حفظ إعدادات الهوية بنجاح'); reload(); },
    onError: (e) => toast.error(e.message),
  });

  const resetMutation = trpc.branding.resetSettings.useMutation({
    onSuccess: () => {
      toast.success('تم استعادة الإعدادات الافتراضية');
      reload();
      setForm({ ...DEFAULT_BRANDING });
    },
    onError: (e) => toast.error(e.message),
  });

  const canManageBranding =
    user?.role === 'admin' ||
    user?.role === 'superadmin' ||
    user?.extraPermissions?.manage_branding === true;

  const upload = (kind: 'logo' | 'login') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(kind);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await fetch('/api/upload/logo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: reader.result, mimeType: file.type, kind }),
          credentials: 'include',
        });
        const result = await res.json().catch(() => ({})) as { url?: string; error?: string };
        if (!res.ok || !result.url) throw new Error(result.error ?? 'الصورة أكبر من المسموح (5 ميجا)');
        set(kind === 'logo' ? 'logo_url' : 'login_background_value', result.url);
        toast.success('الصورة اترفعت. اضغط «حفظ التغييرات» لتثبيتها');
      } catch (error) {
        toast.error((error as Error).message);
      } finally {
        setUploading(null);
      }
    };
    reader.readAsDataURL(file);
  };

  if (!canManageBranding) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground text-sm">
        <div className="text-center">
          <Palette className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p>هذه الصفحة تتطلب صلاحية "إدارة هوية النظام"</p>
          <p className="text-[11px] mt-1 opacity-60">تواصل مع المسؤول لمنحك هذه الصلاحية</p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 h-full overflow-auto" dir="rtl">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <Palette className="w-5 h-5 text-primary" />
          <h1 className="text-base font-bold">هوية النظام والألوان</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => { if (window.confirm('استعادة الألوان والشعار وكل إعدادات الشاشة دي للافتراضي؟')) resetMutation.mutate(); }} disabled={resetMutation.isPending}>
            <RotateCcw className="w-3.5 h-3.5 ml-1" />
            استعادة الافتراضيات
          </Button>
          <Button size="sm" onClick={() => {
            if (!COLOR_KEYS.every(key => isColor(form[key]))) toast.error('فيه كود لون غلط. الصيغة الصحيحة زي #406B93');
            else if (form.login_background_type === 'image' && !form.login_background_value) toast.error('ارفع صورة لخلفية شاشة الدخول');
            else if (JSON.stringify(form) === JSON.stringify(settings)) notifyNoChanges();
            else saveMutation.mutate(form as Parameters<typeof saveMutation.mutate>[0]);
          }} disabled={saveMutation.isPending}>
            <Save className="w-3.5 h-3.5 ml-1" />
            {saveMutation.isPending ? 'جارٍ الحفظ...' : 'حفظ التغييرات'}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-[1fr_320px] gap-4">
        {/* ── Settings Panel ── */}
        <div className="flex flex-col gap-4 overflow-auto">

          {/* طريقة عرض واجهة النظام */}
          <ViewModeSettings />

          {/* الشعار */}
          <Card>
            <CardHeader className="pb-3 pt-4 px-4">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Image className="w-4 h-4 text-primary" />
                شعار المؤسسة
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 flex items-center gap-4">
              <div className="w-20 h-20 rounded-lg border-2 border-dashed border-border bg-white flex items-center justify-center overflow-hidden shrink-0">
                <img src={form.logo_url || '/logo.png'} alt="الشعار" className="w-full h-full object-contain" />
              </div>
              <div className="flex-1 space-y-2">
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => logoInputRef.current?.click()} disabled={uploading !== null}>
                    <Upload className="w-3.5 h-3.5 ml-1" />{uploading === 'logo' ? 'جارٍ الرفع...' : 'اختر صورة'}
                  </Button>
                  {form.logo_url && <Button variant="outline" size="sm" onClick={() => set('logo_url', null)}>إزالة الشعار</Button>}
                </div>
                <p className="text-[11px] text-muted-foreground">يظهر في شاشة الدخول وفي قالب فاتورة المبيعات. أيقونة البرنامج على سطح المكتب ثابتة. PNG أو JPG أو WEBP حتى 5 ميجا.</p>
                <input ref={logoInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={upload('logo')} />
              </div>
            </CardContent>
          </Card>

          {/* ألوان جاهزة */}
          <Card>
            <CardHeader className="pb-3 pt-4 px-4">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Palette className="w-4 h-4 text-primary" />
                ألوان جاهزة
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 flex flex-wrap gap-2">
              {LOOKS.map(({ name, colors }) => {
                const active = form.primary_color === colors.primary_color && form.sidebar_color === colors.sidebar_color && form.background_color === colors.background_color && (form.tone ?? 'cream') === colors.tone;
                return (
                  <button key={name} type="button" aria-pressed={active} onClick={() => setForm(f => ({ ...f, ...colors }))}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${active ? 'border-primary ring-2 ring-primary/25 font-semibold' : 'border-border hover:border-primary/40'}`}>
                    <span className="flex overflow-hidden rounded border border-border">
                      {[colors.sidebar_color, colors.primary_color, colors.background_color].map(c => <span key={c} className="h-5 w-4" style={{ background: c }} />)}
                    </span>
                    {name}
                  </button>
                );
              })}
            </CardContent>
          </Card>

          {/* شكل تبويبات الأقسام */}
          <Card>
            <CardHeader className="pb-3 pt-4 px-4">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Palette className="w-4 h-4 text-primary" />
                شكل تبويبات الأقسام
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 space-y-2">
              <div role="group" aria-label="شكل تبويبات الأقسام" className="flex flex-wrap gap-2">
                {TAB_STYLES.map(([value, name, hint]) => {
                  const active = (form.tab_style ?? 'flat') === value;
                  return (
                    <button key={value} type="button" aria-pressed={active} title={hint} onClick={() => set('tab_style', value)}
                      className={`rounded-lg border px-3 py-2 text-xs text-start ${active ? 'border-primary ring-2 ring-primary/25 font-semibold' : 'border-border hover:border-primary/40'}`}>
                      {name}<span className="block text-[11px] font-normal text-muted-foreground">{hint}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-muted-foreground">أزرار الأقسام في كل طرق العرض: الشريط العلوي في الأفقية، والقائمة الجانبية في الرأسية، والأيقونات في المركزية. تأخذ ألوانها من اللون الأساسي ولون الخلفية والقائمة الجانبية.</p>
            </CardContent>
          </Card>

          {/* الألوان الأساسية */}
          <Section title="الألوان الأساسية" icon={Palette}>
            <ColorField label="اللون الأساسي"  value={form.primary_color}       onChange={v => set('primary_color', v)}       hint="الأزرار، الروابط" />
            <ColorField label="اللون الثانوي"  value={form.secondary_color}     onChange={v => set('secondary_color', v)} />
            <ColorField label="لون التمييز"    value={form.accent_color}        onChange={v => set('accent_color', v)} />
            <ColorField label="لون الخلفية"    value={form.background_color}    onChange={v => set('background_color', v)} />
            <ColorField label="خلفية الكارت"   value={form.card_background_color} onChange={v => set('card_background_color', v)} />
            <ColorField label="نص الزر"        value={form.button_text_color}   onChange={v => set('button_text_color', v)} />
            <ColorField label="لون النصوص"     value={form.text_color}          onChange={v => set('text_color', v)} />
          </Section>

          {/* الشريط الجانبي */}
          <Section title="شريط القوائم (الجانبي والأفقي والسفلي)" icon={Monitor}>
            <ColorField label="خلفية الشريط"  value={form.sidebar_color}        onChange={v => set('sidebar_color', v)} />
            <ColorField label="نصوص الشريط الجانبي"  value={form.sidebar_text_color}   onChange={v => set('sidebar_text_color', v)} />
            <ColorField label="العنصر النشط في الجانبي"  value={form.sidebar_active_color} onChange={v => set('sidebar_active_color', v)} />
          </Section>

          {/* شاشة تسجيل الدخول */}
          <Card>
            <CardHeader className="pb-3 pt-4 px-4">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Eye className="w-4 h-4 text-primary" />
                خلفية شاشة تسجيل الدخول
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 flex flex-col gap-3">
              <div>
                <Label className="text-[11px] text-muted-foreground mb-1.5 block">نوع الخلفية</Label>
                <Select
                  value={form.login_background_type}
                  onValueChange={v => setForm(f => ({
                    // Each kind has its own sort of value.
                    ...f, login_background_type: v as BrandingSettings['login_background_type'],
                    login_background_value: v === settings.login_background_type ? settings.login_background_value
                      : v === 'solid' ? f.primary_color : v === 'image' ? '' : DEFAULT_BRANDING.login_background_value,
                  }))}
                >
                  <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="gradient">تدرج لوني (Gradient)</SelectItem>
                    <SelectItem value="solid">لون ثابت (Solid)</SelectItem>
                    <SelectItem value="image">صورة (Image)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-[11px] text-muted-foreground mb-1 block">
                  {form.login_background_type === 'gradient' ? 'CSS Gradient' :
                   form.login_background_type === 'solid'    ? 'كود اللون' : 'الصورة'}
                </Label>
                {form.login_background_type === 'solid' ? (
                  <div className="flex gap-2">
                    <div className="relative w-8 h-8 shrink-0">
                      <input type="color" value={form.login_background_value}
                        onChange={e => set('login_background_value', e.target.value)}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" />
                      <div className="w-8 h-8 rounded-md border border-border cursor-pointer"
                        style={{ background: form.login_background_value }} />
                    </div>
                    <Input value={form.login_background_value}
                      onChange={e => set('login_background_value', e.target.value)}
                      className="h-8 text-[11px] font-mono flex-1" />
                  </div>
                ) : form.login_background_type === 'image' ? (
                  <div className="flex items-center gap-3">
                    {form.login_background_value && <img src={form.login_background_value} alt="خلفية الدخول" className="h-14 w-24 rounded border border-border object-cover" />}
                    <Button variant="outline" size="sm" onClick={() => loginInputRef.current?.click()} disabled={uploading !== null}>
                      <Upload className="w-3.5 h-3.5 ml-1" />{uploading === 'login' ? 'جارٍ الرفع...' : 'اختر صورة'}
                    </Button>
                    <input ref={loginInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={upload('login')} />
                  </div>
                ) : (
                  <Input value={form.login_background_value} dir="ltr"
                    onChange={e => set('login_background_value', e.target.value)}
                    className="h-8 text-[11px] font-mono"
                    placeholder="linear-gradient(145deg, #E8E0D4, #C8C0B4)" />
                )}
              </div>
            </CardContent>
          </Card>

          {/* الأبعاد والخطوط */}
          <Card>
            <CardHeader className="pb-3 pt-4 px-4">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Sliders className="w-4 h-4 text-primary" />
                الأبعاد والخطوط
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 flex flex-col gap-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <Label className="text-[11px] text-muted-foreground">نسبة تدوير الزوايا</Label>
                  <span className="text-[11px] font-mono bg-muted px-1.5 py-0.5 rounded">{form.border_radius}px</span>
                </div>
                <input type="range" min={0} max={24} step={1}
                  value={form.border_radius}
                  onChange={e => set('border_radius', Number(e.target.value))}
                  className="w-full accent-primary" />
                <div className="flex justify-between text-[9px] text-muted-foreground mt-0.5">
                  <span>حاد (0px)</span><span>دائري (24px)</span>
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <Label className="text-[11px] text-muted-foreground">حجم الخط الأساسي</Label>
                  <span className="text-[11px] font-mono bg-muted px-1.5 py-0.5 rounded">{form.font_size}px</span>
                </div>
                <input type="range" min={12} max={16} step={1}
                  value={form.font_size}
                  onChange={e => set('font_size', Number(e.target.value))}
                  className="w-full accent-primary" />
                <div className="flex justify-between text-[9px] text-muted-foreground mt-0.5">
                  <span>صغير (12px)</span><span>كبير (16px)</span>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* ── طريقة الفتح والعرض ── */}
          <Card>
            <CardHeader className="pb-3 pt-4 px-4">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Layers className="w-4 h-4 text-primary" />
                طريقة الفتح والعرض
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 flex flex-col gap-4">

              {/* حركة الدخول */}
              <div>
                <Label className="text-[11px] text-muted-foreground mb-1.5 block">
                  حركة الدخول بعد تسجيل الدخول الناجح
                </Label>
                <Select
                  value={form.opening_transition}
                  onValueChange={v => set('opening_transition', v as BrandingSettings['opening_transition'])}
                >
                  <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(TRANSITION_LABELS).map(([val, lbl]) => (
                      <SelectItem key={val} value={val}>{lbl}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                  {form.opening_transition === 'split_center'
                    ? '✦ شاشة الدخول تنقسم من المنتصف — النصف الأيمن يتحرك يميناً والأيسر يساراً ثم يظهر Dashboard'
                    : form.opening_transition === 'none'
                    ? 'دخول فوري بدون أي حركة — الأسرع والأخف'
                    : 'الحركة تعمل فقط عند تسجيل الدخول الناجح — لا تعمل عند الخطأ'}
                </p>
              </div>

              {/* وضع العرض */}
              <div>
                <Label className="text-[11px] text-muted-foreground mb-1.5 block">وضع عرض الواجهة</Label>
                <Select
                  value={form.view_mode}
                  onValueChange={v => set('view_mode', v as BrandingSettings['view_mode'])}
                >
                  <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(VIEW_MODE_LABELS).map(([val, lbl]) => (
                      <SelectItem key={val} value={val}>{lbl}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* صفحة البداية */}
              <div>
                <Label className="text-[11px] text-muted-foreground mb-1.5 block">الصفحة الافتراضية بعد تسجيل الدخول</Label>
                <Select
                  value={form.startup_page}
                  onValueChange={v => set('startup_page', v as BrandingSettings['startup_page'])}
                >
                  <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(STARTUP_PAGE_LABELS).map(([val, lbl]) => (
                      <SelectItem key={val} value={val}>{lbl}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Toggles */}
              <div className="flex flex-col gap-3 pt-1 border-t border-border">
                <Toggle
                  value={form.fullscreen_on_start}
                  onChange={v => set('fullscreen_on_start', v)}
                  label="فتح البرنامج مكبّرًا عند التشغيل"
                  hint="يعمل في تطبيق Electron فقط"
                />
                <Toggle
                  value={form.remember_window_size}
                  onChange={v => set('remember_window_size', v)}
                  label="تذكر حجم النافذة"
                  hint="يحفظ أبعاد النافذة بين الجلسات"
                />
              </div>

            </CardContent>
          </Card>

        </div>

        {/* ── Live Preview Panel ── */}
        <div className="flex flex-col gap-3 sticky top-0 self-start">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-primary" />
            <span className="text-sm font-semibold">معاينة مباشرة</span>
            <div className="flex gap-1 mr-auto">
              <button
                onClick={() => setPreviewMode('login')}
                className={`text-[11px] px-2 py-0.5 rounded transition-colors ${
                  previewMode === 'login' ? 'bg-primary text-white' : 'bg-muted text-muted-foreground hover:bg-secondary'
                }`}
              >تسجيل الدخول</button>
              <button
                onClick={() => setPreviewMode('sidebar')}
                className={`text-[11px] px-2 py-0.5 rounded transition-colors ${
                  previewMode === 'sidebar' ? 'bg-primary text-white' : 'bg-muted text-muted-foreground hover:bg-secondary'
                }`}
              >الشريط الجانبي</button>
            </div>
          </div>

          <div className="rounded-xl overflow-hidden border border-border shadow-sm">
            {previewMode === 'login' ? <LoginPreview s={form} /> : <SidebarPreview s={form} />}
          </div>

          {/* Opening Transition badge */}
          {form.opening_transition !== 'none' && (
            <div className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2">
              <p className="text-[11px] font-semibold text-primary mb-0.5">حركة الدخول النشطة</p>
              <p className="text-[11px] text-muted-foreground">{TRANSITION_LABELS[form.opening_transition]}</p>
            </div>
          )}

          <p className="text-[10px] text-muted-foreground text-center">
            التغييرات تُطبَّق فوراً على الواجهة
          </p>
        </div>
      </div>
    </div>
  );
}
