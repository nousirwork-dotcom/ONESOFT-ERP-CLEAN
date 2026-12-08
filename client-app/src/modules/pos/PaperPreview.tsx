import { Printer } from "lucide-react";
import { Button } from "@/core/ui/button";
import { PaperFrame } from "@/shared/components/DocumentPrintWindow";
import { trpc } from "@/shared/lib/trpc";
import { Box } from "./parts";

/** A sale's paper waiting to be looked at: a saved invoice's, or the `html` of one sold without a connection. */
export type Paper = { key: string; id: number; receipt: boolean; html?: string; print: () => void };

/** Over the till, after a sale. Printing closes it, and the new order is already there. */
export function PaperPreview({ paper, onClose }: { paper: Paper; onClose: () => void }) {
  const { data, error } = trpc.printLibrary.document.useQuery({ kind: "sale", id: paper.id, receipt: paper.receipt }, { enabled: !paper.html, staleTime: 0, retry: false }); const html = paper.html ?? data?.html;
  return (
    <Box title={paper.receipt ? "معاينة الإيصال قبل الطباعة" : "معاينة الفاتورة قبل الطباعة"} wide={!paper.receipt} onClose={onClose} foot={<><Button type="button" autoFocus onClick={() => { onClose(); paper.print(); }}><Printer className="ml-1 h-4 w-4" />طباعة</Button><Button type="button" variant="outline" onClick={onClose}>إلغاء</Button></>}>
      <div className="flex min-h-64 justify-center overflow-auto bg-muted p-3" style={{ maxHeight: "56vh" }}>{html ? <div className="h-fit" style={{ zoom: paper.receipt ? 1.35 : 1 }}><PaperFrame html={html} width={data?.paper.width ?? 80} title="معاينة الطباعة" /></div> : <p className="self-center text-sm">{error?.message ?? (data === null ? "اختر نموذجًا لهذا المستند من الإعدادات ← نماذج الطباعة." : "جاري التجهيز...")}</p>}</div>
    </Box>);
}
