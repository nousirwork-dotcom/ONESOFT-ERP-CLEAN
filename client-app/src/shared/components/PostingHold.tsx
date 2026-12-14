import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/core/ui/alert-dialog";
import { trpc, type RouterInputs } from "@/shared/lib/trpc";

/** «تعليق الترحيل»: a document that posting passes over until it is released. */
export type HoldDoc = Pick<RouterInputs["dailyPosting"]["postHold"], "table" | "id"> & { number: string };

/** Puts a document on hold, saying why, or releases it. */
export function HoldDialog({ doc, held, onDone, onClose }: { doc: HoldDoc; /** Whether it is on hold now. */ held: boolean; onDone?: () => void; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [reason, setReason] = useState("");
  const save = trpc.dailyPosting.postHold.useMutation({
    onSuccess: async result => {
      toast.success(result.held ? `عُلّق ترحيل المستند ${doc.number}` : `فُك تعليق المستند ${doc.number}، ويُرحَّل مع غيره`);
      await utils.dailyPosting.holdOf.invalidate();
      onDone?.(); onClose();
    },
    onError: e => toast.error(e.message),
  });
  return (
    <AlertDialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
      <AlertDialogContent dir="rtl">
        <form className="grid gap-4" onSubmit={e => { e.preventDefault(); save.mutate({ table: doc.table, id: doc.id, held: !held, reason: reason || undefined }); }}>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-right">{held ? "فك تعليق الترحيل" : "تعليق الترحيل"} <span className="font-mono" dir="ltr">{doc.number}</span></AlertDialogTitle>
            <AlertDialogDescription className="text-right leading-7">{held ? "يعود المستند إلى قائمة الترحيل، ويُرحَّل مع غيره أو من زر الترحيل." : "يتخطى الترحيل هذا المستند ويُكمل باقي المستندات، ولا يُرحَّل بأي طريقة حتى تفك تعليقه."}</AlertDialogDescription>
          </AlertDialogHeader>
          {!held && <label className="grid gap-1 text-sm">السبب (اختياري)<Input autoFocus maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder="يظهر في شاشة الترحيل" /></label>}
          <AlertDialogFooter className="gap-2 sm:justify-start">
            <Button type="submit" disabled={save.isPending}>{save.isPending ? "جارٍ الحفظ..." : held ? "فك التعليق" : "تعليق الترحيل"}</Button>
            <AlertDialogCancel disabled={save.isPending}>رجوع</AlertDialogCancel>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** For a document's tools menu: whether it is on hold, the menu's line for it, and the window it opens. */
export function usePostingHold(doc: HoldDoc | null, isPosted: boolean) {
  const [asking, setAsking] = useState(false);
  const { data } = trpc.dailyPosting.holdOf.useQuery({ table: doc?.table ?? "sale", id: doc?.id ?? 0 }, { enabled: !!doc && !isPosted, staleTime: 0 });
  const held = !!doc && !isPosted && !!data;
  return {
    held,
    label: held ? "فك تعليق الترحيل" : "تعليق ترحيل المستند",
    ask: () => setAsking(true),
    dialog: asking && doc ? <HoldDialog doc={doc} held={held} onClose={() => setAsking(false)} /> : null,
  };
}
