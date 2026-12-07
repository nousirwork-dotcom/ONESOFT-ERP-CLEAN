import { fmtDate } from "@/shared/utils/dateUtils";
import { Badge } from "@/core/ui/badge";
import { Button } from "@/core/ui/button";
import { Card, CardContent } from "@/core/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import { Switch } from "@/core/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { trpc } from "@/shared/lib/trpc";
import {
  Building2, CheckCircle2, Eye, EyeOff, KeyRound, LifeBuoy, Loader2,
  LogOut, Pencil, Plus, Send, Sparkles, Trash2, Users as UsersIcon, X, XCircle,
} from "lucide-react";
import { useState, useRef } from "react";
import { toast } from "sonner";
import { HS_MODULE_PERM } from "@/shared/lib/hsPermissions";
import { AI_MODULE_PERM, AI_PERM_DEFS } from "@/shared/lib/aiPermissions";
import { UserFormDialog, UserFormValue, UserLoginMethod } from "./UserFormDialog";
import { useModalAttention } from "./useModalAttention";
import { DesktopWorkWindow } from "@/components/work-window";
import styles from "@/components/responsive-layout/ResponsiveLayout.module.css";
import { useCentralRecordNavigation } from "@/shared/hooks/useCentralRecordNavigation";

// ── صلاحيات وحدة «المساعدة والخدمات» (extra_permissions) ─────────────────────
const HS_PERM_DEFS: Array<{ key: string; label: string; isModule?: boolean }> = [
  { key: HS_MODULE_PERM,       label: "عرض وحدة المساعدة والخدمات", isModule: true },
  { key: "hs_rentals",          label: "الإيجارات والعقود" },
  { key: "hs_custody",          label: "العهد والمصروفات" },
  { key: "hs_customers",        label: "متابعة العملاء" },
  { key: "hs_tasks",            label: "المهام والتذكيرات" },
  { key: "hs_gov_links",        label: "الروابط والخدمات الحكومية" },
  { key: "hs_notes",            label: "الملاحظات" },
  { key: "hs_internal_comm",    label: "التواصل الداخلي" },
  { key: "hs_support",          label: "طلب الدعم الفني" },
  { key: "hs_real_estate",      label: "المطور العقاري" },
  { key: "hs_re_purchases",     label: "المطور العقاري — البيان التفصيلي للمشتريات" },
  { key: "hs_re_documents",     label: "المطور العقاري — أوراق المشروع" },
  { key: "hs_re_trial_balance", label: "المطور العقاري — ميزان المراجعة المبسط" },
];

const WORK_PERM_DEFS: Array<{ key: string; label: string; desc: string }> = [
  { key: "can_work_cashier",    label: "السماح بالعمل ككاشير",  desc: "يستطيع إنشاء فواتير المبيعات ونقاط البيع" },
  { key: "can_work_accountant", label: "السماح بالعمل كمحاسب", desc: "يستطيع الوصول إلى القيود المحاسبية والتقارير المالية" },
];

const roleLabels: Record<string, string> = {
  admin: "مدير النظام", accountant: "محاسب", cashier: "كاشير",
  warehouse_manager: "مدير مخزن", viewer: "مشاهد", user: "مستخدم",
};
const roleColors: Record<string, string> = {
  admin: "bg-purple-100 text-purple-700 border-purple-200",
  accountant: "bg-green-100 text-green-700 border-green-200",
  cashier: "bg-blue-100 text-blue-700 border-blue-200",
  warehouse_manager: "bg-amber-100 text-amber-700 border-amber-200",
  viewer: "bg-gray-100 text-gray-600 border-gray-200",
  user: "bg-gray-100 text-gray-700 border-gray-200",
};

// ─── VerifyBadge ──────────────────────────────────────────────────────────────
function VerifyBadge({ verified, label }: { verified: boolean; label: string }) {
  return verified ? (
    <span className="flex items-center gap-1 text-xs text-green-600 font-medium">
      <CheckCircle2 className="w-3.5 h-3.5" />{label} محقق
    </span>
  ) : (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <XCircle className="w-3.5 h-3.5" />{label} غير محقق
    </span>
  );
}

// ─── VerifyOtpDialog ──────────────────────────────────────────────────────────
function VerifyOtpDialog({
  open, onClose, userId, channel, devOtp, onSuccess,
}: {
  open: boolean; onClose: () => void; userId: number;
  channel: "phone" | "email"; devOtp?: string; onSuccess: () => void;
}) {
  const [otp, setOtp] = useState("");
  const utils = trpc.useUtils();
  const confirm = trpc.recovery.confirmVerification.useMutation({
    onSuccess: () => {
      utils.users.list.invalidate();
      toast.success(`تم تأكيد ${channel === "phone" ? "رقم الجوال" : "البريد الإلكتروني"} بنجاح`);
      setOtp("");
      onSuccess();
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>تأكيد {channel === "phone" ? "رقم الجوال" : "البريد الإلكتروني"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-1">
          {devOtp && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
              <span className="font-semibold">كود التجربة (dev):</span>
              <span className="font-mono ms-2 text-lg font-bold">{devOtp}</span>
            </div>
          )}
          <div>
            <Label>كود التحقق (6 أرقام)</Label>
            <Input
              className="mt-1 text-center font-mono text-xl tracking-widest"
              placeholder="000000"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              dir="ltr"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>إلغاء</Button>
          <Button onClick={() => confirm.mutate({ userId, channel, otp })} disabled={otp.length < 6 || confirm.isPending}>
            {confirm.isPending ? <><Loader2 className="w-3.5 h-3.5 animate-spin me-1" />جاري التحقق...</> : "تأكيد"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── ChangeUserPasswordDialog ─────────────────────────────────────────────────
function ChangeUserPasswordDialog({
  user, onClose, allowPasswordless,
}: {
  user: any; onClose: () => void; allowPasswordless?: boolean;
}) {
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [noPassword, setNoPassword] = useState(false);
  const [error, setError] = useState("");
  const utils = trpc.useUtils();
  const { contentRef, attractAttention, attentionMessage } = useModalAttention();

  const updateUser = trpc.users.update.useMutation({
    onSuccess: () => {
      utils.users.list.invalidate();
      toast.success(noPassword ? "تمت إزالة كلمة المرور — يمكن للمستخدم الدخول بدونها" : "تم تغيير كلمة المرور بنجاح");
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  const handleSubmit = () => {
    setError("");
    if (noPassword) { updateUser.mutate({ id: user.id, clearPassword: true }); return; }
    if (next !== confirm) { setError("كلمتا المرور غير متطابقتين"); return; }
    updateUser.mutate({ id: user.id, newPassword: next });
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent
        className="max-w-sm"
        dir="rtl"
        onPointerDownOutside={(e) => { e.preventDefault(); attractAttention(); }}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <div
          ref={contentRef}
          data-attention="false"
          className="data-[attention=true]:animate-[modal-attention_320ms_ease-in-out] data-[attention=true]:ring-2 data-[attention=true]:ring-primary/50 rounded-[inherit]"
        >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="w-4 h-4" />
            تغيير كلمة مرور: {user.name}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-1">
          {user.role !== "admin" && user.role !== "superadmin" && allowPasswordless && (
            <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
              <div>
                <p className="text-sm font-medium">بدون كلمة مرور</p>
                <p className="text-xs text-muted-foreground">يدخل المستخدم باسم المستخدم فقط (من جهاز السيرفر)</p>
              </div>
              <Switch checked={noPassword} onCheckedChange={setNoPassword} />
            </div>
          )}
          {!noPassword && (
            <>
              <div>
                <Label>كلمة المرور الجديدة <span className="text-red-500">*</span></Label>
                <Input
                  className="mt-1" type="password" dir="ltr"
                  placeholder="كلمة المرور الجديدة"
                  value={next} onChange={(e) => setNext(e.target.value)}
                  autoFocus
                />
              </div>
              <div>
                <Label>تأكيد كلمة المرور <span className="text-red-500">*</span></Label>
                <Input
                  className="mt-1" type="password" dir="ltr"
                  placeholder="أعد كتابتها"
                  value={confirm} onChange={(e) => setConfirm(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !updateUser.isPending && handleSubmit()}
                />
              </div>
            </>
          )}
          {error && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-md px-3 py-2">{error}</p>
          )}
        </div>
        {attentionMessage && (
          <p className="text-xs text-center text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-1.5 animate-in fade-in duration-150">
            {attentionMessage}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={updateUser.isPending}>إلغاء</Button>
          <Button onClick={handleSubmit} disabled={updateUser.isPending || (!noPassword && (!next || !confirm))}>
            {updateUser.isPending ? <><Loader2 className="w-3.5 h-3.5 animate-spin me-1" />جاري الحفظ...</> : "حفظ"}
          </Button>
        </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── لوحة إسناد المخازن/الفروع للمستخدم ─────────────────────────────────────
function UserWarehouseAssignmentsPanel({ userId, orgId }: { userId: number; orgId: number }) {
  const utils = trpc.useUtils();
  const [addOpen, setAddOpen] = useState(false);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<number | "">("");

  const assignmentsQ  = trpc.users.listUserWarehouseAssignments.useQuery({ userId });
  const warehousesQ   = trpc.warehouses.list.useQuery();
  const addMut        = trpc.users.addUserWarehouseAssignment.useMutation({
    onSuccess: () => {
      void utils.users.listUserWarehouseAssignments.invalidate({ userId });
      setAddOpen(false);
      setSelectedWarehouseId("");
      toast.success("تم إسناد الفرع/المخزن بنجاح");
    },
    onError: (e) => toast.error(e.message),
  });
  const removeMut = trpc.users.removeUserWarehouseAssignment.useMutation({
    onSuccess: () => {
      void utils.users.listUserWarehouseAssignments.invalidate({ userId });
      toast.success("تم إلغاء إسناد الفرع/المخزن");
    },
    onError: (e) => toast.error(e.message),
  });

  const assignments = assignmentsQ.data ?? [];
  const assignedWarehouseIds = new Set(assignments.map(a => a.warehouseId));
  const availableWarehouses = (warehousesQ.data ?? []).filter((w: any) => !assignedWarehouseIds.has(w.id));

  return (
    <div className="rounded-2xl border bg-muted/20 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-primary" />
          <p className="font-medium">الفروع / المخازن المُسندة</p>
        </div>
        <Button size="sm" variant="outline" className="gap-1 h-7 text-xs"
          onClick={() => setAddOpen(o => !o)} disabled={availableWarehouses.length === 0}>
          <Plus className="w-3 h-3" /> إسناد فرع/مخزن
        </Button>
      </div>

      {addOpen && (
        <div className="flex gap-2 items-center">
          <select
            className="flex-1 border rounded-md px-2 py-1 text-sm bg-background"
            value={selectedWarehouseId}
            onChange={e => setSelectedWarehouseId(e.target.value ? Number(e.target.value) : "")}
          >
            <option value="">اختر مخزناً/فرعاً…</option>
            {availableWarehouses.map((w: any) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>
          <Button size="sm" disabled={!selectedWarehouseId || addMut.isPending}
            onClick={() => selectedWarehouseId && addMut.mutate({ userId, warehouseId: Number(selectedWarehouseId) })}>
            {addMut.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : "إسناد"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => { setAddOpen(false); setSelectedWarehouseId(""); }}>
            <X className="w-3 h-3" />
          </Button>
        </div>
      )}

      {assignmentsQ.isLoading ? (
        <p className="text-xs text-muted-foreground flex gap-1 items-center"><Loader2 className="w-3 h-3 animate-spin" /> جاري التحميل…</p>
      ) : assignments.length === 0 ? (
        <p className="text-xs text-muted-foreground">لا توجد فروع/مخازن مُسندة — البائع سيظهر في جميع الفروع إذا كان مؤهلاً.</p>
      ) : (
        <div className="space-y-1.5">
          {assignments.map(a => (
            <div key={a.id} className="flex items-center justify-between bg-background border rounded-lg px-3 py-1.5">
              <div className="flex items-center gap-2">
                <Building2 className="w-3 h-3 text-muted-foreground" />
                <span className="text-sm font-medium">{a.warehouseName}</span>
              </div>
              <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-destructive hover:text-destructive"
                disabled={removeMut.isPending}
                onClick={() => removeMut.mutate({ assignmentId: a.id })}>
                <X className="w-3 h-3" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── UserDeleteDialog ─────────────────────────────────────────────────────────
function UserDeleteDialog({
  user,
  onClose,
  onDeleted,
  onDeactivated,
}: {
  user: { id: number; name: string; code?: string; username: string; role: string } | null;
  onClose: () => void;
  onDeleted: () => void;
  onDeactivated: () => void;
}) {
  const eligibilityQuery = trpc.users.checkDeleteEligibility.useQuery(
    { id: user?.id ?? 0 },
    { enabled: !!user, retry: false },
  );

  const deleteMut = trpc.users.deleteUser.useMutation({
    onSuccess: () => { toast.success("تم حذف المستخدم نهائياً"); onDeleted(); },
    onError: (e) => toast.error(e.message),
  });
  const deactivateMut = trpc.users.deactivateUser.useMutation({
    onSuccess: () => { toast.success("تم إيقاف المستخدم"); onDeactivated(); },
    onError: (e) => toast.error(e.message),
  });

  const e = eligibilityQuery.data;
  const busy = deleteMut.isPending || deactivateMut.isPending;
  const { contentRef, attractAttention, attentionMessage } = useModalAttention();

  return (
    <Dialog open={!!user} onOpenChange={(v) => { if (!v && !busy) onClose(); }}>
      <DialogContent
        className="max-w-md"
        dir="rtl"
        onPointerDownOutside={(ev) => { ev.preventDefault(); attractAttention(); }}
        onInteractOutside={(ev) => ev.preventDefault()}
      >
        <div
          ref={contentRef}
          data-attention="false"
          className="data-[attention=true]:animate-[modal-attention_320ms_ease-in-out] data-[attention=true]:ring-2 data-[attention=true]:ring-primary/50 rounded-[inherit]"
        >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <Trash2 className="w-4 h-4" />
            حذف المستخدم
          </DialogTitle>
        </DialogHeader>

        {user && (
          <div className="space-y-3 py-1">
            {/* بيانات المستخدم */}
            <div className="rounded-lg border bg-muted/30 p-3 space-y-1.5 text-sm">
              <div className="flex gap-2">
                <span className="text-muted-foreground w-20">الاسم:</span>
                <span className="font-medium">{user.name}</span>
              </div>
              {user.code && (
                <div className="flex gap-2">
                  <span className="text-muted-foreground w-20">الكود:</span>
                  <span className="font-mono">{user.code}</span>
                </div>
              )}
              <div className="flex gap-2">
                <span className="text-muted-foreground w-20">اسم الدخول:</span>
                <span className="font-mono" dir="ltr">{user.username}</span>
              </div>
            </div>

            {/* جاري الفحص */}
            {eligibilityQuery.isLoading && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />
                جاري فحص إمكانية الحذف…
              </div>
            )}

            {/* خطأ في الفحص */}
            {eligibilityQuery.isError && (
              <div className="rounded-lg bg-destructive/10 border border-destructive/30 p-3 text-sm text-destructive">
                تعذّر فحص الإمكانية: {eligibilityQuery.error.message}
              </div>
            )}

            {/* لا يمكن الحذف ولا الإيقاف */}
            {e && !e.canDelete && !e.canDeactivate && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800">
                🚫 {e.reason}
              </div>
            )}

            {/* مرتبط بحركات — يمكن الإيقاف */}
            {e && !e.canDelete && e.canDeactivate && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800 space-y-1">
                <p className="font-medium">لا يمكن الحذف النهائي</p>
                <p>{e.reason}</p>
                {e.linkedCount > 0 && (
                  <p className="text-xs text-amber-600">
                    عدد الحركات المرتبطة: {e.linkedCount}
                  </p>
                )}
              </div>
            )}

            {/* يمكن الحذف النهائي */}
            {e?.canDelete && (
              <div className="rounded-lg bg-destructive/10 border border-destructive/30 p-3 text-sm text-destructive">
                ⚠ تحذير: هذا الإجراء لا يمكن التراجع عنه. سيتم حذف المستخدم وجميع بياناته المرتبطة نهائياً.
              </div>
            )}
          </div>
        )}

        {attentionMessage && (
          <p className="text-xs text-center text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-1.5 animate-in fade-in duration-150">
            {attentionMessage}
          </p>
        )}
        <DialogFooter className="gap-2 flex-wrap">
          <Button variant="outline" onClick={onClose} disabled={busy}>إلغاء</Button>
          {e && !e.canDelete && e.canDeactivate && (
            <Button
              variant="outline"
              className="border-amber-400 text-amber-700 hover:bg-amber-50"
              onClick={() => deactivateMut.mutate({ id: user!.id })}
              disabled={busy}
            >
              {deactivateMut.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin ms-1" />}
              إيقاف المستخدم
            </Button>
          )}
          {e?.canDelete && (
            <Button
              variant="destructive"
              onClick={() => deleteMut.mutate({ id: user!.id })}
              disabled={busy}
            >
              {deleteMut.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin ms-1" />}
              حذف نهائي
            </Button>
          )}
        </DialogFooter>
        </div>{/* /attention-wrapper */}
      </DialogContent>
    </Dialog>
  );
}

// ─── Users ────────────────────────────────────────────────────────────────────
export default function Users() {
  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<"create" | "edit">("create");
  const [selectedUser, setSelectedUser] = useState<any>(null);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  /** مرجع لـ requestClose الداخلي في UserFormDialog — لتشغيل فحص dirty من زر × نافذة العمل */
  const formCloseRef = useRef<(() => void) | null>(null);
  const [initialValue, setInitialValue] = useState<UserFormValue>({ fullName: "", loginName: "", userType: "cashier", allowLogin: true, loginMethod: 'username' });
  const [workDefaultWarehouseId, setWorkDefaultWarehouseId] = useState<number | null>(null);
  const [workDefaultLanguage, setWorkDefaultLanguage] = useState<string | null>(null);

  const [deleteTargetUser, setDeleteTargetUser] = useState<any>(null);
  const [passwordUser, setPasswordUser] = useState<any>(null);
  const [verifyDialog, setVerifyDialog] = useState<{ open: boolean; channel: "phone" | "email"; devOtp?: string } | null>(null);

  // ── إعدادات الأمان والعمل والصلاحيات (وضع التعديل فقط) ──────────────────
  const [recoveryEnabledPhone, setRecoveryEnabledPhone] = useState(false);
  const [recoveryEnabledEmail, setRecoveryEnabledEmail] = useState(false);
  const [forcePasswordChange, setForcePasswordChange] = useState(false);
  const [recoveryDirty, setRecoveryDirty] = useState(false);
  const [extraPerms, setExtraPerms] = useState<Record<string, boolean>>({});
  const [permsDirty, setPermsDirty] = useState(false);

  const utils = trpc.useUtils();

  const { data: currentUser } = trpc.auth.me.useQuery();
  const canManageUsers = currentUser?.role === "admin" || currentUser?.role === "superadmin";
  const { data: usersList, isLoading, isError: usersLoadFailed, error: usersLoadError } =
    trpc.users.list.useQuery(undefined, { enabled: canManageUsers });
  const { data: countInfo } = trpc.users.getUserCountInfo.useQuery(undefined, { enabled: canManageUsers });
  const { data: userGroups = [] } = trpc.users.listUserGroups.useQuery(undefined, { enabled: canManageUsers });
  const { data: warehousesList = [] } = trpc.warehouses.list.useQuery(undefined, { enabled: canManageUsers });
  const { data: categoriesList = [] } = trpc.userCategories.list.useQuery(undefined, { enabled: canManageUsers });

  const PASSWORDLESS_KEY = "security.allow_passwordless_users";
  const { data: passwordlessPolicy } = trpc.appSettings.get.useQuery({ key: PASSWORDLESS_KEY });
  const { data: loginMethodSetting } = trpc.appSettings.get.useQuery({ key: 'security.login_method' });
  const orgLoginMethod: string = (loginMethodSetting as string | undefined) ?? 'username';
  const allowPasswordless = passwordlessPolicy === true;
  const setPolicy = trpc.appSettings.set.useMutation({
    onSuccess: () => {
      utils.appSettings.get.invalidate({ key: PASSWORDLESS_KEY });
      toast.success("تم تحديث سياسة كلمات المرور");
    },
    onError: (e) => toast.error(e.message),
  });

  const createUser = trpc.users.create.useMutation({
    onSuccess: () => { utils.users.list.invalidate(); utils.users.getUserCountInfo.invalidate(); },
    onError: (e) => toast.error(e.message),
  });
  const updateUser = trpc.users.update.useMutation({
    onSuccess: (_data, { newPassword: _password, clearPassword: _clear, ...changes }) => {
      utils.users.list.invalidate();
      toast.success("تم الحفظ");
      // The window stays open, so the record behind it has to follow the change.
      const changed = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
      setSelectedUser((current: any) => (current?.id === changes.id ? { ...current, ...changed } : current));
    },
    onError: (e) => toast.error(e.message),
  });
  const toggleActive = trpc.users.update.useMutation({
    onSuccess: (_d, vars) => {
      utils.users.list.invalidate();
      utils.users.getUserCountInfo.invalidate();
      toast.success(vars.isActive ? "تم تفعيل المستخدم" : "تم إيقاف المستخدم");
    },
    onError: (e) => toast.error(e.message),
  });
  const logoutAllSessions = trpc.users.logoutAllSessions.useMutation({
    onSuccess: () => toast.success("تم تسجيل خروج المستخدم من جميع الأجهزة"),
    onError: (e) => toast.error(e.message),
  });
  const sendVerification = trpc.recovery.sendVerification.useMutation({
    onSuccess: (data, vars) => {
      toast.success(`تم إرسال كود التحقق للـ${vars.channel === "phone" ? "جوال" : "بريد"}`);
      setVerifyDialog({ open: true, channel: vars.channel, devOtp: data.devOtp });
    },
    onError: (e) => toast.error(e.message),
  });
  const setRecoveryOptions = trpc.recovery.setRecoveryOptions.useMutation({
    onSuccess: () => {
      utils.users.list.invalidate();
      toast.success("تم حفظ إعدادات الأمان");
      setRecoveryDirty(false);
    },
    onError: (e) => toast.error(e.message),
  });
  const setExtraPermissions = trpc.users.setExtraPermissions.useMutation({
    onSuccess: () => {
      utils.users.list.invalidate();
      utils.auth.me.invalidate();
      toast.success("تم حفظ الصلاحيات");
      setPermsDirty(false);
    },
    onError: (e) => toast.error(e.message),
  });

  // ── متغيرات المستخدم الحالي للشريط ────────────────────────────────────────
  const users: any[] = usersList ?? [];
  const selectedUserForNavigation = selectedUser?.id === selectedUserId ? selectedUser : users.find((u: any) => u.id === selectedUserId) ?? selectedUser ?? null;

  // Security options and extra permissions are stored apart from the main form.
  const saveSideSettings = async (): Promise<boolean> => {
    if (!selectedUser) return false;
    if (recoveryDirty) {
      try {
        await setRecoveryOptions.mutateAsync({
          userId: selectedUser.id,
          recoveryEnabledPhone,
          recoveryEnabledEmail,
          forcePasswordChange,
        });
      } catch {
        return false;
      }
    }
    if (permsDirty) {
      const permissions: Record<string, boolean> = {};
      for (const d of HS_PERM_DEFS) permissions[d.key] = extraPerms[d.key] === true;
      for (const d of AI_PERM_DEFS) permissions[d.key] = extraPerms[d.key] === true;
      for (const d of WORK_PERM_DEFS) permissions[d.key] = extraPerms[d.key] === true;
      try {
        await setExtraPermissions.mutateAsync({ userId: selectedUser.id, permissions: permissions as any });
      } catch {
        return false;
      }
    }
    return true;
  };

  const centralNavigation = useCentralRecordNavigation<any, number, string>({
    records: users,
    currentRecordId: selectedUserForNavigation?.id ?? selectedUserId,
    setCurrentRecordId: setSelectedUserId,
    getRecordId: (record) => record.id,
    loadRecord: async (id) => users.find((u: any) => u.id === id) ?? null,
    onRecordLoaded: (user) => {
      setMode("edit");
      setSelectedUserId(user.id);
      setSelectedUser(user);
      setInitialValue({
        code: user.code ?? undefined,
        fullName: user.name ?? "",
        loginName: user.username ?? "",
        userType: user.role ?? "cashier",
        categoryId: user.categoryId ? String(user.categoryId) : undefined,
        mobile: user.phone ?? undefined,
        email: user.email ?? undefined,
        allowLogin: user.allowLogin !== false,
        loginMethod: (user.loginMethod as UserLoginMethod) ?? 'username',
      });
      setWorkDefaultWarehouseId(user.defaultWarehouseId ?? null);
      setWorkDefaultLanguage(user.defaultLanguage ?? null);
      setRecoveryEnabledPhone(user.recoveryEnabledPhone ?? false);
      setRecoveryEnabledEmail(user.recoveryEnabledEmail ?? false);
      setForcePasswordChange(user.forcePasswordChange ?? false);
      setRecoveryDirty(false);
      setExtraPerms({ ...(user.extraPermissions ?? {}) });
      setPermsDirty(false);
      setIsOpen(true);
    },
    activeTab: "basic",
    isDirty: isOpen && (recoveryDirty || permsDirty),
    saveCurrentRecord: saveSideSettings,
    discardCurrentRecord: () => {
      if (!selectedUser) return;
      setRecoveryEnabledPhone(selectedUser.recoveryEnabledPhone ?? false);
      setRecoveryEnabledEmail(selectedUser.recoveryEnabledEmail ?? false);
      setForcePasswordChange(selectedUser.forcePasswordChange ?? false);
      setRecoveryDirty(false);
      setExtraPerms({ ...(selectedUser.extraPermissions ?? {}) });
      setPermsDirty(false);
    },
  });

  const handleCopy = () => {
    if (!selectedUser) return;
    centralNavigation.requestTransition(() => {
      setMode("create");
      setSelectedUser(null);
      setSelectedUserId(null);
      setInitialValue({
        fullName: selectedUser.name ? `نسخة - ${selectedUser.name}` : "",
        loginName: "",
        userType: selectedUser.role ?? "cashier",
        categoryId: selectedUser.categoryId ? String(selectedUser.categoryId) : undefined,
        allowLogin: selectedUser.allowLogin !== false,
        loginMethod: (selectedUser.loginMethod as UserLoginMethod) ?? 'username',
      });
      setWorkDefaultWarehouseId(null);
      setWorkDefaultLanguage(null);
      setIsOpen(true);
    });
  };

  // ── فتح النافذة ──────────────────────────────────────────────────────────
  const openCreate = () => {
    centralNavigation.requestTransition(() => {
      setMode("create");
      setSelectedUser(null);
      setSelectedUserId(null);
      setInitialValue({ fullName: "", loginName: "", userType: "cashier", allowLogin: true, loginMethod: (orgLoginMethod as UserLoginMethod) ?? 'username' });
      setWorkDefaultWarehouseId(null);
      setWorkDefaultLanguage(null);
      setIsOpen(true);
    });
  };

  const openEdit = (u: any) => {
    setMode("edit");
    setSelectedUser(u);
    setSelectedUserId(u.id);
    setInitialValue({
      code: u.code ?? undefined,
      fullName: u.name ?? "",
      loginName: u.username ?? "",
      userType: u.role ?? "cashier",
      categoryId: u.categoryId ? String(u.categoryId) : undefined,
      mobile: u.phone ?? undefined,
      email: u.email ?? undefined,
      allowLogin: u.allowLogin !== false,
      loginMethod: (u.loginMethod as UserLoginMethod) ?? 'username',
    });
    setWorkDefaultWarehouseId(u.defaultWarehouseId ?? null);
    setWorkDefaultLanguage(u.defaultLanguage ?? null);
    setRecoveryEnabledPhone(u.recoveryEnabledPhone ?? false);
    setRecoveryEnabledEmail(u.recoveryEnabledEmail ?? false);
    setForcePasswordChange(u.forcePasswordChange ?? false);
    setRecoveryDirty(false);
    setExtraPerms({ ...(u.extraPermissions ?? {}) });
    setPermsDirty(false);
    setIsOpen(true);
  };

  const togglePerm = (key: string, v: boolean) => {
    setExtraPerms((p) => ({ ...p, [key]: v }));
    setPermsDirty(true);
  };

  const handleSavePerms = () => {
    const permissions: Record<string, boolean> = {};
    for (const d of HS_PERM_DEFS) permissions[d.key] = extraPerms[d.key] === true;
    for (const d of AI_PERM_DEFS) permissions[d.key] = extraPerms[d.key] === true;
    for (const d of WORK_PERM_DEFS) permissions[d.key] = extraPerms[d.key] === true;
    setExtraPermissions.mutate({ userId: selectedUser.id, permissions: permissions as any });
  };

  const handleSaveRecovery = () => {
    setRecoveryOptions.mutate({
      userId: selectedUser.id,
      recoveryEnabledPhone, recoveryEnabledEmail, forcePasswordChange,
    });
  };

  // ── handleDialogSubmit ────────────────────────────────────────────────────
  const handleDialogSubmit = async (value: UserFormValue): Promise<void> => {
    if (mode === "create") {
      if (!value.password && (!allowPasswordless || value.userType === "admin")) {
        toast.error(
          value.userType === "admin"
            ? "حسابات مدير النظام يجب أن تكون محمية بكلمة مرور"
            : "كلمة المرور مطلوبة",
        );
        const err = Object.assign(new Error("validation"), { switchTab: "login" as const });
        throw err;
      }
      const newUser = await createUser.mutateAsync({
        code: value.code || undefined,
        name: value.fullName,
        phone: value.mobile || undefined,
        email: value.email || undefined,
        username: value.loginName,
        password: value.password,
        role: value.userType as any,
        categoryId: value.categoryId ? Number(value.categoryId) : undefined,
        allowLogin: value.allowLogin,
        loginMethod: value.loginMethod,
      });
      toast.success("تم إنشاء المستخدم بنجاح — يمكنك الآن تعديل إعدادات العمل والصلاحيات");
      const fullUser = {
        id: newUser.id, code: newUser.code,
        name: value.fullName,
        phone: value.mobile || null,
        email: value.email || null,
        username: value.loginName,
        role: value.userType,
        categoryId: value.categoryId ? Number(value.categoryId) : null,
        defaultWarehouseId: null,
        defaultLanguage: null,
        allowLogin: value.allowLogin,
        loginMethod: value.loginMethod,
        isActive: true, forcePasswordChange: false,
        phoneVerifiedAt: null, emailVerifiedAt: null,
        recoveryEnabledPhone: false, recoveryEnabledEmail: false,
        extraPermissions: {}, lastLoginAt: null,
      };
      setMode("edit");
      setSelectedUser(fullUser);
      setWorkDefaultWarehouseId(null);
      setWorkDefaultLanguage(null);
      setInitialValue({
        code: newUser.code ?? undefined,
        fullName: value.fullName,
        loginName: value.loginName,
        userType: value.userType,
        categoryId: value.categoryId,
        mobile: value.mobile,
        email: value.email,
        allowLogin: value.allowLogin,
        loginMethod: value.loginMethod,
      });
      setForcePasswordChange(false);
      setRecoveryEnabledPhone(false);
      setRecoveryEnabledEmail(false);
      setExtraPerms({});
      setPermsDirty(false);
      setRecoveryDirty(false);
    } else {
      await updateUser.mutateAsync({
        id: selectedUser.id,
        name: value.fullName || undefined,
        phone: value.mobile || undefined,
        email: value.email || undefined,
        role: value.userType as any,
        newPassword: value.password || undefined,
        allowLogin: value.allowLogin,
        loginMethod: value.loginMethod,
        forcePasswordChange,
      });
      setInitialValue({ ...value, password: undefined });
    }
  };

  // ── محتوى تبويب الدخول (الامتداد) ────────────────────────────────────────
  const loginTabExtension = mode === "edit" && selectedUser ? (
    <>
      {/* إجبار تغيير كلمة المرور */}
      <div className="rounded-2xl border bg-muted/20 p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-medium">إجبار تغيير كلمة المرور</p>
            <p className="text-xs text-muted-foreground">يُجبر المستخدم على تغيير كلمته عند أول دخول</p>
          </div>
          <Switch
            checked={forcePasswordChange}
            onCheckedChange={(v) => { setForcePasswordChange(v); setRecoveryDirty(true); }}
          />
        </div>
        {recoveryDirty && (
          <Button size="sm" variant="outline" onClick={handleSaveRecovery}
            disabled={setRecoveryOptions.isPending} className="gap-1 mt-3">
            {setRecoveryOptions.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
            حفظ إعدادات الأمان
          </Button>
        )}
      </div>
      {/* جلسات الدخول */}
      <div className="rounded-2xl border bg-muted/20 p-4">
        <p className="font-semibold mb-3">جلسات الدخول</p>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium">آخر تسجيل دخول</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {selectedUser?.lastLoginAt ? fmtDate(selectedUser.lastLoginAt) : "لم يُسجَّل دخول بعد"}
            </p>
          </div>
          <Button variant="outline" size="sm" className="gap-1.5 shrink-0"
            disabled={logoutAllSessions.isPending}
            onClick={() => logoutAllSessions.mutate({ userId: selectedUser.id })}>
            {logoutAllSessions.isPending
              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
              : <LogOut className="w-3.5 h-3.5" />}
            إخراج من الأجهزة
          </Button>
        </div>
      </div>
    </>
  ) : null;

  // ── محتوى تبويب إعدادات العمل ────────────────────────────────────────────
  const workTabContent = mode === "edit" && selectedUser ? (
    <>
      {/* يظهر كبائع في فواتير المبيعات */}
      <div className="rounded-2xl border bg-muted/20 p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-medium">يظهر كبائع في فواتير المبيعات</p>
            <p className="text-xs text-muted-foreground">يسمح لهذا المستخدم بالظهور كبائع في شاشة إنشاء فاتورة المبيعات</p>
          </div>
          <Switch
            checked={!!(selectedUser?.canBeSalesperson)}
            onCheckedChange={(v) => {
              updateUser.mutate({ id: selectedUser.id, canBeSalesperson: v });
            }}
            disabled={updateUser.isPending}
          />
        </div>
      </div>

      {/* الفروع المُسندة */}
      <UserWarehouseAssignmentsPanel userId={selectedUser.id} orgId={selectedUser.orgId} />

      {/* المخزن/الفرع الافتراضي واللغة الافتراضية */}
      <div className="rounded-2xl border bg-muted/20 p-4 space-y-4">
        <p className="font-semibold">الإعدادات الافتراضية</p>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-sm font-medium">المخزن/الفرع الافتراضي</label>
            <select
              className="w-full border rounded-md px-3 py-2 text-sm bg-background"
              value={workDefaultWarehouseId ?? ""}
              onChange={(e) => {
                const val = e.target.value ? Number(e.target.value) : null;
                setWorkDefaultWarehouseId(val);
                updateUser.mutate({ id: selectedUser.id, defaultWarehouseId: val });
              }}
              disabled={updateUser.isPending}
            >
              <option value="">— بدون تحديد —</option>
              {(warehousesList as any[]).map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium">اللغة الافتراضية</label>
            <select
              className="w-full border rounded-md px-3 py-2 text-sm bg-background"
              value={workDefaultLanguage ?? ""}
              onChange={(e) => {
                const val = e.target.value || null;
                setWorkDefaultLanguage(val);
                updateUser.mutate({ id: selectedUser.id, defaultLanguage: val });
              }}
              disabled={updateUser.isPending}
            >
              <option value="">— حسب إعداد النظام —</option>
              <option value="ar">العربية</option>
              <option value="en">الإنجليزية</option>
            </select>
          </div>
        </div>
      </div>

      {/* صلاحيات العمل */}
      {(selectedUser?.role === "admin" || selectedUser?.role === "superadmin") ? (
        <p className="text-xs text-muted-foreground bg-muted/40 border rounded-xl px-3 py-2.5">
          مدير النظام يملك جميع صلاحيات العمل دائماً — لا حاجة لتفعيل صلاحيات إضافية.
        </p>
      ) : (
        <div className="rounded-2xl border bg-muted/20 p-4 space-y-3">
          <p className="font-semibold">صلاحيات العمل</p>
          {WORK_PERM_DEFS.map((d, i) => (
            <div key={d.key} className={`flex items-center justify-between ${i > 0 ? "border-t pt-3" : ""}`}>
              <div>
                <p className="text-sm font-medium">{d.label}</p>
                <p className="text-xs text-muted-foreground">{d.desc}</p>
              </div>
              <Switch
                checked={extraPerms[d.key] === true}
                onCheckedChange={(v) => togglePerm(d.key, v)}
              />
            </div>
          ))}
          {permsDirty && (
            <Button size="sm" variant="outline" onClick={handleSavePerms}
              disabled={setExtraPermissions.isPending} className="gap-1 mt-2">
              {setExtraPermissions.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              حفظ إعدادات العمل
            </Button>
          )}
        </div>
      )}

      {/* إعدادات استعادة كلمة المرور */}
      <div className="rounded-2xl border bg-muted/20 p-4 space-y-3">
        <p className="font-semibold">إعدادات استعادة كلمة المرور</p>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium">استعادة عبر الجوال</p>
            <p className="text-xs text-muted-foreground">
              {selectedUser?.phoneVerifiedAt ? "الجوال محقق ✓" : "يتطلب تحقق الجوال أولاً"}
            </p>
          </div>
          <Switch
            checked={recoveryEnabledPhone}
            disabled={!selectedUser?.phoneVerifiedAt}
            onCheckedChange={(v) => { setRecoveryEnabledPhone(v); setRecoveryDirty(true); }}
          />
        </div>
        <div className="border-t pt-3 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium">استعادة عبر البريد</p>
            <p className="text-xs text-muted-foreground">
              {selectedUser?.emailVerifiedAt ? "البريد محقق ✓" : "يتطلب تحقق البريد أولاً"}
            </p>
          </div>
          <Switch
            checked={recoveryEnabledEmail}
            disabled={!selectedUser?.emailVerifiedAt}
            onCheckedChange={(v) => { setRecoveryEnabledEmail(v); setRecoveryDirty(true); }}
          />
        </div>
        {/* التحقق من الجوال والبريد */}
        <div className="border-t pt-3 space-y-2">
          <p className="text-xs font-medium text-muted-foreground">إرسال رمز التحقق</p>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <VerifyBadge verified={!!selectedUser?.phoneVerifiedAt} label="الجوال" />
            </div>
            {selectedUser?.phone && (
              <Button variant="ghost" size="sm" className="h-6 text-xs gap-1 px-2"
                disabled={sendVerification.isPending}
                onClick={() => sendVerification.mutate({ userId: selectedUser.id, channel: "phone" })}>
                {sendVerification.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                إرسال رمز
              </Button>
            )}
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <VerifyBadge verified={!!selectedUser?.emailVerifiedAt} label="البريد" />
            </div>
            {selectedUser?.email && (
              <Button variant="ghost" size="sm" className="h-6 text-xs gap-1 px-2"
                disabled={sendVerification.isPending}
                onClick={() => sendVerification.mutate({ userId: selectedUser.id, channel: "email" })}>
                {sendVerification.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                إرسال رمز
              </Button>
            )}
          </div>
        </div>
        {recoveryDirty && (
          <Button size="sm" variant="outline" onClick={handleSaveRecovery}
            disabled={setRecoveryOptions.isPending} className="gap-1">
            {setRecoveryOptions.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
            حفظ إعدادات الاستعادة
          </Button>
        )}
      </div>
    </>
  ) : null;

  // ── محتوى تبويب الصلاحيات ────────────────────────────────────────────────
  const permissionsTabContent = mode === "edit" && selectedUser ? (
    <>
      {/* صلاحيات المساعدة والخدمات */}
      <section className="rounded-2xl border bg-muted/20 p-4 space-y-3">
        <p className="font-semibold flex items-center gap-1.5">
          <LifeBuoy className="w-4 h-4 text-muted-foreground" />
          صلاحيات وحدة المساعدة والخدمات
        </p>
        {(selectedUser?.role === "admin" || selectedUser?.role === "superadmin") ? (
          <p className="text-xs text-muted-foreground bg-background border rounded-lg px-3 py-2.5">
            مدير النظام يرى وحدة المساعدة والخدمات وجميع شاشاتها دائمًا.
          </p>
        ) : (
          <>
            {HS_PERM_DEFS.map((d, i) => (
              <div key={d.key} className={`flex items-center justify-between ${i > 0 ? "border-t pt-3" : ""}`}>
                <div>
                  <p className={`text-sm ${d.isModule ? "font-semibold" : "font-medium"}`}>{d.label}</p>
                  {d.isModule && (
                    <p className="text-xs text-muted-foreground">بدونها لا تظهر الوحدة إطلاقًا</p>
                  )}
                </div>
                <Switch
                  checked={extraPerms[d.key] === true}
                  disabled={!d.isModule && extraPerms[HS_MODULE_PERM] !== true}
                  onCheckedChange={(v) => togglePerm(d.key, v)}
                  data-testid={`switch-perm-${d.key}`}
                />
              </div>
            ))}
            {extraPerms[HS_MODULE_PERM] !== true && (
              <p className="text-xs text-amber-600 border-t pt-2">
                ⚠ فعّل صلاحية الوحدة أولًا لتتمكن من تفعيل صلاحيات الشاشات.
              </p>
            )}
          </>
        )}
      </section>

      {/* صلاحيات المساعد الذكي */}
      <section className="rounded-2xl border bg-muted/20 p-4 space-y-3">
        <p className="font-semibold flex items-center gap-1.5">
          <Sparkles className="w-4 h-4 text-muted-foreground" />
          صلاحيات المساعد الذكي
        </p>
        {(selectedUser?.role === "admin" || selectedUser?.role === "superadmin") ? (
          <p className="text-xs text-muted-foreground bg-background border rounded-lg px-3 py-2.5">
            مدير النظام يملك جميع صلاحيات المساعد الذكي دائمًا.
          </p>
        ) : (
          <>
            {AI_PERM_DEFS.map((d, i) => (
              <div key={d.key} className={`flex items-center justify-between ${i > 0 ? "border-t pt-3" : ""}`}>
                <div>
                  <p className={`text-sm ${d.isModule ? "font-semibold" : "font-medium"}`}>{d.label}</p>
                  {d.isModule && (
                    <p className="text-xs text-muted-foreground">بدونها لا يستطيع المستخدم فتح المساعد الذكي</p>
                  )}
                </div>
                <Switch
                  checked={extraPerms[d.key] === true}
                  disabled={!d.isModule && extraPerms[AI_MODULE_PERM] !== true}
                  onCheckedChange={(v) => togglePerm(d.key, v)}
                  data-testid={`switch-perm-${d.key}`}
                />
              </div>
            ))}
            {extraPerms[AI_MODULE_PERM] !== true && (
              <p className="text-xs text-amber-600 border-t pt-2">
                ⚠ فعّل صلاحية «استخدام المساعد الذكي» أولًا لتتمكن من تفعيل بقية الصلاحيات.
              </p>
            )}
          </>
        )}
      </section>

      {permsDirty && (
        <Button size="sm" variant="outline" onClick={handleSavePerms}
          disabled={setExtraPermissions.isPending} className="gap-1"
          data-testid="button-save-perms">
          {setExtraPermissions.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
          حفظ الصلاحيات
        </Button>
      )}
    </>
  ) : null;

  return (
    <div className={`${styles.screenContainer} space-y-5`}>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">إدارة المستخدمين</h1>
          <p className="text-muted-foreground text-sm mt-0.5">إدارة المستخدمين وصلاحياتهم وخيارات الأمان</p>
        </div>
        <Button
          onClick={openCreate}
          disabled={!canManageUsers || countInfo?.atLimit === true}
          className="gap-1.5"
          data-testid="button-add-user"
        >
          <Plus className="w-4 h-4" />
          إضافة مستخدم
        </Button>
      </div>

      {currentUser && !canManageUsers && (
        <div className="flex items-start gap-2 text-sm text-muted-foreground bg-muted/50 border rounded-lg px-4 py-3">
          <Eye className="w-4 h-4 mt-0.5 shrink-0" />
          <p>هذا الحساب للعرض فقط؛ لا تملك صلاحية إدارة المستخدمين.</p>
        </div>
      )}

      {/* ── سياسة كلمات المرور ── */}
      <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-amber-500/10 flex items-center justify-center shrink-0">
            <KeyRound className="w-4 h-4 text-amber-600" />
          </div>
          <div>
            <p className="text-sm font-medium">السماح بمستخدمين بدون كلمة مرور</p>
            <p className="text-xs text-muted-foreground">
              ينطبق على المستخدمين غير الإداريين فقط — حسابات مدير النظام تبقى محمية بكلمة مرور دائماً
            </p>
          </div>
        </div>
        <Switch
          checked={allowPasswordless}
          disabled={setPolicy.isPending}
          onCheckedChange={(v) => setPolicy.mutate({ key: PASSWORDLESS_KEY, value: v })}
        />
      </div>

      {/* ── كارت عدد المستخدمين ── */}
      {countInfo && (
        <div className="grid grid-cols-3 gap-4">
          <Card className="shadow-none border">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                <UsersIcon className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">المستخدمون الحاليون</p>
                <p className="text-xl font-bold leading-tight">
                  {countInfo.current} <span className="text-sm font-normal text-muted-foreground">/ {countInfo.max}</span>
                </p>
              </div>
            </CardContent>
          </Card>
          <Card className={`shadow-none border ${countInfo.remaining === 0 ? "border-destructive/40 bg-destructive/5" : ""}`}>
            <CardContent className="p-4 flex items-center gap-3">
              <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${countInfo.remaining === 0 ? "bg-destructive/10" : "bg-green-500/10"}`}>
                <Plus className={`w-5 h-5 ${countInfo.remaining === 0 ? "text-destructive" : "text-green-600"}`} />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">المقاعد المتبقية</p>
                <p className={`text-xl font-bold leading-tight ${countInfo.remaining === 0 ? "text-destructive" : ""}`}>{countInfo.remaining}</p>
                {countInfo.remaining === 0 && <p className="text-[10px] text-destructive leading-tight">تجاوز الحد المسموح</p>}
              </div>
            </CardContent>
          </Card>
          <Card className="shadow-none border">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-muted flex items-center justify-center shrink-0">
                <span className="text-base">🪪</span>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">الحد الأقصى بالترخيص</p>
                <p className="text-xl font-bold leading-tight">{countInfo.max}</p>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {countInfo?.atLimit && (
        <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-lg px-4 py-2.5">
          <span>⚠</span>
          <span>وصلت إلى الحد الأقصى لعدد المستخدمين ({countInfo.max}). لإضافة مستخدمين جدد يرجى ترقية الترخيص.</span>
        </div>
      )}

      {usersLoadFailed && (
        <div className="flex items-start gap-2 text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-lg px-4 py-3">
          <XCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <div>
            <p className="font-medium">تعذّر تحميل قائمة المستخدمين</p>
            <p className="text-xs mt-1">{usersLoadError?.message ?? "تحقق من الجلسة والصلاحيات ثم أعد المحاولة."}</p>
          </div>
        </div>
      )}

      {/* ── جدول المستخدمين ── */}
      <Card className="border-0 shadow-sm">
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="text-right w-20">الكود</TableHead>
                <TableHead className="text-right">الاسم</TableHead>
                <TableHead className="text-right">اسم المستخدم</TableHead>
                <TableHead className="text-right">رقم الجوال</TableHead>
                <TableHead className="text-right">البريد الإلكتروني</TableHead>
                <TableHead className="text-right">الدور</TableHead>
                <TableHead className="text-right">المجموعة</TableHead>
                <TableHead className="text-right">الحالة</TableHead>
                <TableHead className="text-right w-20">إجراءات</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!canManageUsers ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center py-12 text-muted-foreground">
                    <Eye className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    <p>لا تملك صلاحية عرض قائمة المستخدمين</p>
                  </TableCell>
                </TableRow>
              ) : isLoading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 9 }).map((_, j) => (
                      <TableCell key={j}><div className="h-4 bg-muted rounded animate-pulse" /></TableCell>
                    ))}
                  </TableRow>
                ))
              ) : usersLoadFailed ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center py-12 text-destructive">
                    <XCircle className="w-8 h-8 mx-auto mb-2 opacity-60" />
                    <p>لم تُحمّل البيانات — لا يمكن اعتبار الجدول فارغًا</p>
                  </TableCell>
                </TableRow>
              ) : usersList?.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center py-12 text-muted-foreground">
                    <UsersIcon className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    <p>لا يوجد مستخدمون</p>
                    <Button variant="outline" size="sm" className="mt-3" onClick={openCreate} disabled={!canManageUsers}>
                      <Plus className="w-3.5 h-3.5 me-1" />إضافة أول مستخدم
                    </Button>
                  </TableCell>
                </TableRow>
              ) : (
                usersList?.map((u: any) => (
                  <TableRow key={u.id} className="hover:bg-muted/30">
                    <TableCell className="text-xs text-muted-foreground font-mono">{u.code ?? "—"}</TableCell>
                    <TableCell>
                      <div className="font-medium">{u.name}</div>
                      {u.forcePasswordChange && <div className="text-xs text-amber-600">يجب تغيير كلمة المرور</div>}
                      {u.allowLogin === false && <div className="text-xs text-red-500">مقيّد الدخول</div>}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-sm">{u.username}</TableCell>
                    <TableCell>
                      {u.phone ? (
                        <div>
                          <div className="text-sm" dir="ltr">{u.phone}</div>
                          <VerifyBadge verified={!!u.phoneVerifiedAt} label="الجوال" />
                        </div>
                      ) : <span className="text-muted-foreground/40 text-xs">—</span>}
                    </TableCell>
                    <TableCell>
                      {u.email ? (
                        <div>
                          <div className="text-xs text-muted-foreground">{u.email}</div>
                          <VerifyBadge verified={!!u.emailVerifiedAt} label="البريد" />
                          {u.loginMethod === 'email' && (
                            <div className="text-xs text-blue-600 mt-0.5">بريد إلكتروني فقط</div>
                          )}
                          {u.loginMethod === 'username_or_email' && (
                            <div className="text-xs text-emerald-600 mt-0.5">اسم مستخدم أو بريد</div>
                          )}
                        </div>
                      ) : <span className="text-muted-foreground/40 text-xs">—</span>}
                    </TableCell>
                    <TableCell>
                      <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${roleColors[u.role] ?? roleColors.user}`}>
                        {roleLabels[u.role] ?? u.role}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {u.userGroupId
                        ? ((userGroups as any[]).find((g) => g.id === u.userGroupId)?.name ?? <span className="text-xs opacity-40">—</span>)
                        : <span className="text-xs opacity-40">—</span>}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={u.isActive}
                          disabled={toggleActive.isPending}
                          onCheckedChange={(v) => toggleActive.mutate({ id: u.id, isActive: v })}
                          title={u.isActive ? "إيقاف المستخدم" : "تفعيل المستخدم"}
                        />
                        <Badge variant={u.isActive ? "default" : "secondary"} className="text-xs">
                          {u.isActive ? "نشط" : "موقوف"}
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-0.5">
                        <Button variant="ghost" size="icon" className="h-7 w-7" title="تعديل" onClick={() => openEdit(u)}>
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7" title="تغيير كلمة المرور" onClick={() => setPasswordUser(u)}>
                          <KeyRound className="w-3.5 h-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10" title="حذف المستخدم" onClick={() => setDeleteTargetUser(u)}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* ─── نافذة العمل: إضافة / تعديل مستخدم ─────────────────────────────── */}
      {isOpen && (
        <DesktopWorkWindow
          title={mode === "create" ? "مستخدم جديد" : `تعديل: ${selectedUser?.name ?? ""}`}
          preset="standard"
          onClose={() => {
            // شغّل requestClose الداخلي ليفحص dirty-state أولاً
            if (formCloseRef.current) {
              formCloseRef.current();
            } else {
              setIsOpen(false);
            }
          }}
        >
          <UserFormDialog
            open={isOpen}
            renderMode="embedded"
            requestCloseRef={formCloseRef}
            mode={mode}
            initialValue={initialValue}
            onOpenChange={setIsOpen}
            onSubmit={handleDialogSubmit}
            hasSideChanges={mode === "edit" && (recoveryDirty || permsDirty)}
            onSaveSideChanges={saveSideSettings}
            categories={(categoriesList as any[]).map(c => ({
              id: c.id,
              name: c.name,
              autoNumbering: c.autoNumbering ?? false,
            }))}
            loginTabExtension={loginTabExtension}
            workTabContent={workTabContent}
            permissionsTabContent={permissionsTabContent}
            onToolbarNew={!canManageUsers || countInfo?.atLimit ? undefined : () => centralNavigation.requestTransition(openCreate)}
            onToolbarCopy={selectedUser ? () => centralNavigation.requestTransition(handleCopy) : undefined}
            onToolbarDelete={selectedUser ? () => centralNavigation.requestTransition(() => setDeleteTargetUser(selectedUser)) : undefined}
            onToolbarFirst={centralNavigation.handlers.first}
            onToolbarPrev={centralNavigation.handlers.previous}
            onToolbarNext={centralNavigation.handlers.next}
            onToolbarLast={centralNavigation.handlers.last}
            toolbarRecord={centralNavigation.currentIndex >= 0 ? centralNavigation.currentIndex + 1 : undefined}
            toolbarTotal={users.length > 0 ? users.length : undefined}
          />
        </DesktopWorkWindow>
      )}

      {/* ─── نافذة حذف المستخدم الآمنة ──────────────────────────────────── */}
      <UserDeleteDialog
        user={deleteTargetUser}
        onClose={() => setDeleteTargetUser(null)}
        onDeleted={() => {
          setDeleteTargetUser(null);
          utils.users.list.invalidate();
          utils.users.getUserCountInfo.invalidate();
        }}
        onDeactivated={() => {
          setDeleteTargetUser(null);
          utils.users.list.invalidate();
          utils.users.getUserCountInfo.invalidate();
        }}
      />

      {/* ─── نافذة تغيير كلمة المرور ────────────────────────────────────── */}
      {passwordUser && (
        <ChangeUserPasswordDialog user={passwordUser} onClose={() => setPasswordUser(null)} allowPasswordless={allowPasswordless} />
      )}

      {/* ─── نافذة تأكيد OTP ─────────────────────────────────────────────── */}
      {verifyDialog && selectedUser && (
        <VerifyOtpDialog
          open={verifyDialog.open}
          onClose={() => setVerifyDialog(null)}
          userId={selectedUser.id}
          channel={verifyDialog.channel}
          devOtp={verifyDialog.devOtp}
          onSuccess={() => { utils.users.list.invalidate(); }}
        />
      )}

    </div>
  );
}
