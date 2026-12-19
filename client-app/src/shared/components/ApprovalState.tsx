import { BadgeCheck } from "lucide-react";
import { trpc } from "@/shared/lib/trpc";

export type Approval = "pending" | "rejected" | null | undefined;

/** A document's state in a list: posted, waiting for approval, or sent back and why. */
export function PostedState({ posted, approval, reason }: { posted: boolean; approval?: Approval; reason?: string | null }) {
  const [label, color] = posted ? ["مرحّل", "text-emerald-700"] : approval === "pending" ? ["بانتظار الاعتماد", "text-sky-700"]
    : approval === "rejected" ? [`مرفوض: ${reason ?? ""}`, "text-destructive"] : ["غير مرحّل", "text-amber-700"];
  return <span className={`text-xs font-semibold ${color}`}>{label}</span>;
}

/** In the top bar, only when something waits for this user or came back to them. */
export function ApprovalsButton({ onOpen }: { onOpen: () => void }) {
  const { data } = trpc.approvals.count.useQuery(undefined, { refetchInterval: 60_000, staleTime: 20_000, retry: false });
  const { data: transfers } = trpc.stockVouchers.incomingCount.useQuery(undefined, { refetchInterval: 60_000, staleTime: 20_000, retry: false });
  const total = (data?.waiting ?? 0) + (data?.returned ?? 0) + (data?.discounts ?? 0) + (data?.ready ?? 0) + (transfers?.waiting ?? 0);
  if (!total) return null;
  const label = [data?.waiting && `${data.waiting} بانتظار اعتمادك`, transfers?.waiting && `${transfers.waiting} سند تحويل بانتظار موافقتك`, data?.discounts && `${data.discounts} طلب خصم`, data?.ready && `${data.ready} موافقة خصم جاهزة`, data?.returned && `${data.returned} مرفوض راجع لك`].filter(Boolean).join("، ");
  return (
    <button type="button" onClick={onOpen} title={label} aria-label={`الاعتمادات: ${label}`} className="relative rounded-lg p-1.5 transition-colors hover:bg-accent">
      <BadgeCheck className="h-5 w-5" />
      <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-4 text-white">{total > 99 ? "99+" : total}</span>
    </button>
  );
}
