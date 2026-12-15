/**
 * «التصنيفات»: the categories of one type of book — added, renamed, removed.
 * A book then chooses one of them as its «تصنيف الدفتر».
 */
import { useState } from "react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { trpc } from "@/shared/lib/trpc";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  docType: string;
  typeLabel: string;
  /** How many of this type's books are on each category. */
  counts: Map<string, number>;
};

export function BookCategoriesDialog({ open, onOpenChange, docType, typeLabel, counts }: Props) {
  const utils = trpc.useUtils();
  const list = trpc.documentJournals.categories.useQuery(undefined, { enabled: open }).data?.[docType] ?? [];
  const [adding, setAdding] = useState("");
  const [editing, setEditing] = useState<{ from: string; to: string } | null>(null);
  const done = async () => { await Promise.all([utils.documentJournals.categories.invalidate(), utils.documentJournals.list.invalidate()]); };
  const onError = (e: { message: string }) => toast.error(e.message);
  const add = trpc.documentJournals.addCategory.useMutation({ onSuccess: async () => { setAdding(""); await done(); }, onError });
  const rename = trpc.documentJournals.renameCategory.useMutation({ onSuccess: async () => { setEditing(null); await done(); }, onError });
  const remove = trpc.documentJournals.removeCategory.useMutation({ onSuccess: done, onError });
  const busy = add.isPending || rename.isPending || remove.isPending;
  const submitAdd = () => { if (adding.trim()) add.mutate({ docType, name: adding }); };
  const submitRename = () => { if (editing?.to.trim()) rename.mutate({ docType, from: editing.from, to: editing.to }); };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" dir="rtl">
        <DialogHeader><DialogTitle className="text-[14px]">تصنيفات {typeLabel}</DialogTitle></DialogHeader>
        <p className="text-[11px] text-muted-foreground">يُختار التصنيف في كل دفتر. تغيير اسم التصنيف يغيّره في دفاتره، ولا يُحذف تصنيف عليه دفاتر.</p>
        <ul className="max-h-[320px] space-y-1 overflow-y-auto" aria-label={`تصنيفات ${typeLabel}`}>
          {!list.length && <li className="py-4 text-center text-[11px] text-muted-foreground">لا توجد تصنيفات بعد</li>}
          {list.map(name => {
            const count = counts.get(name) ?? 0;
            const isEditing = editing?.from === name;
            return (
              <li key={name} className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5">
                {isEditing ? (
                  <input autoFocus value={editing.to} maxLength={60} aria-label={`الاسم الجديد لـ${name}`}
                    onChange={e => setEditing({ from: name, to: e.target.value })}
                    onKeyDown={e => { if (e.key === "Enter") submitRename(); if (e.key === "Escape") setEditing(null); }}
                    className="h-7 flex-1 rounded border border-input bg-background px-2 text-[12px]" />
                ) : (
                  <span className="flex-1 text-[12px] font-semibold">{name}</span>
                )}
                <span className="text-[10px] text-muted-foreground">{count ? `${count} دفتر` : "بلا دفاتر"}</span>
                {isEditing ? (
                  <>
                    <IconButton label="حفظ الاسم" disabled={busy} onClick={submitRename}><Check className="h-3.5 w-3.5" /></IconButton>
                    <IconButton label="إلغاء" onClick={() => setEditing(null)}><X className="h-3.5 w-3.5" /></IconButton>
                  </>
                ) : (
                  <>
                    <IconButton label={`تغيير اسم ${name}`} disabled={busy} onClick={() => setEditing({ from: name, to: name })}><Pencil className="h-3.5 w-3.5" /></IconButton>
                    <IconButton label={`حذف ${name}`} disabled={busy || count > 0} danger
                      title={count ? "عليه دفاتر: غيّر تصنيفها أولًا" : undefined}
                      onClick={() => remove.mutate({ docType, name })}><Trash2 className="h-3.5 w-3.5" /></IconButton>
                  </>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-2 border-t border-border pt-3">
          <input value={adding} maxLength={60} placeholder="تصنيف جديد، مثل: توالف" aria-label="اسم التصنيف الجديد"
            onChange={e => setAdding(e.target.value)} onKeyDown={e => { if (e.key === "Enter") submitAdd(); }}
            className="h-8 flex-1 rounded border border-input bg-background px-2 text-[12px]" />
          <button type="button" onClick={submitAdd} disabled={busy || !adding.trim()}
            className="flex h-8 items-center gap-1 rounded-md bg-primary px-3 text-[11px] font-medium text-primary-foreground disabled:opacity-50">
            <Plus className="h-3.5 w-3.5" /> إضافة
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function IconButton({ label, title, onClick, disabled, danger, children }: { label: string; title?: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={title ?? label} onClick={onClick} disabled={disabled}
      className={`flex h-7 w-7 items-center justify-center rounded hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 ${danger ? "text-destructive" : "text-muted-foreground"}`}>
      {children}
    </button>
  );
}
