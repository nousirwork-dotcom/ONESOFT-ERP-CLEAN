import { useState } from "react";
import { BadgePercent } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";

/** The server ends a refused discount with this when someone may approve it. */
export const asksForApproval = (error: unknown) => error instanceof Error && error.message.includes("اطلب موافقة");

/** Sends the refused sale's discount to whoever may approve it. */
export function DiscountRequestDialog({ sale, onClose }: { sale: object; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [reason, setReason] = useState("");
  const request = trpc.salesInvoices.requestDiscount.useMutation({
    onSuccess: () => { toast.success("اتبعت طلب الخصم. لما يتوافق عليه احفظ الفاتورة تاني", { duration: 8000 }); void utils.approvals.invalidate(); onClose(); },
    onError: e => toast.error(e.message),
  });
  return (
    <FormWindow icon={BadgePercent} title="طلب موافقة على خصم" hint="الموافقة لفاتورة واحدة لنفس العميل، وصالحة 24 ساعة." saving={request.isPending} submitLabel="إرسال الطلب" onClose={onClose}
      onSubmit={() => request.mutate({ ...(sale as Parameters<typeof request.mutate>[0]), reason })}>
      <FormSection title="الخصم أعلى من حدك">
        <label className="col-span-2 block space-y-1.5 text-sm"><span>السبب<span className="text-destructive"> *</span></span>
          <Input autoFocus required maxLength={500} placeholder="مثال: عميل كبير وطلب سعر خاص" value={reason} onChange={e => setReason(e.target.value)} />
        </label>
      </FormSection>
    </FormWindow>
  );
}
