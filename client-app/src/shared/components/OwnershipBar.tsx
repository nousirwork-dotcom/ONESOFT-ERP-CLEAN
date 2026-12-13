import { toast } from "sonner";
import { trpc } from "@/shared/lib/trpc";

/**
 * Who owns the document on screen (docs/BRANCH_SITES_AND_OWNERSHIP_DESIGN.md §4.4):
 * on a branch, a document in review (with «تسليم الآن») or handed over (read only);
 * at the head office, a branch's document not handed over yet (read only, not
 * posted) or one received from a branch. Shows nothing on a single database.
 */
export type OwnedTable = "sale" | "purchase" | "entry" | "stock" | "receipt" | "payment" | "count";

const when = (value: string | null) => (value ? new Date(value).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "");

function untilText(dueAt: string, serverNow: string | null) {
  const minutes = Math.max(0, Math.round((new Date(dueAt).getTime() - new Date(serverNow ?? Date.now()).getTime()) / 60_000));
  if (minutes < 60) return `بعد ${minutes} دقيقة`;
  if (minutes < 48 * 60) return `بعد ${Math.round(minutes / 60)} ساعة`;
  return `في ${when(dueAt)}`;
}

const TONES = {
  info: { background: "#EAF2FB", border: "1px solid #BFD6EE", color: "#1F4E79" },
  lock: { background: "#FFF7E6", border: "1px solid #F3D9A4", color: "#7A5300" },
  done: { background: "#EAF6EE", border: "1px solid #BFE3CB", color: "#1A6B3C" },
} as const;

export default function OwnershipBar({ table, id, className = "" }: { table: OwnedTable; id: number | null | undefined; className?: string }) {
  const utils = trpc.useUtils();
  const { data } = trpc.sync.ownership.useQuery({ table, id: id ?? 0 }, { enabled: !!id, staleTime: 30_000, refetchInterval: 60_000 });
  const handOver = trpc.sync.transferToHeadOffice.useMutation({
    onSuccess: async (r) => {
      toast.success(r.transferred ? "سُلِّم المستند للمركز الرئيسي" : "المستند مسلَّم للمركز الرئيسي من قبل");
      await utils.sync.ownership.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  if (!id || !data || data.role === "standalone") return null;

  let tone: keyof typeof TONES;
  let message: string;
  let canHandOver = false;
  if (data.role === "branch") {
    if (data.here) {
      tone = "info";
      message = data.dueAt ? `في المراجعة — يُسلَّم للمركز الرئيسي تلقائيًا ${untilText(data.dueAt, data.serverNow)}.` : "ملك هذا الفرع — يُسلَّم للمركز الرئيسي يدويًا.";
      canHandOver = true;
    } else {
      tone = "lock";
      message = data.owner === 0
        ? `سُلِّم للمركز الرئيسي${data.transferredAt ? ` في ${when(data.transferredAt)}` : ""} — للعرض والطباعة فقط.`
        : "انتهى وقت المراجعة — يُسلَّم للمركز الرئيسي، وللعرض والطباعة فقط.";
    }
  } else if (data.owner !== 0) {
    tone = "lock";
    message = `ملك «${data.ownerName}» ولم يُسلَّم للمركز الرئيسي بعد${data.dueAt ? ` (موعده ${when(data.dueAt)})` : ""} — للعرض فقط، ولا يُرحَّل حتى يُسلَّم.`;
  } else if (data.transferredAt) {
    tone = "done";
    message = `استُلم من الفرع في ${when(data.transferredAt)} — يُراجَع ويُرحَّل هنا.`;
  } else {
    return null;
  }

  return (
    <div role="status" className={`flex items-center gap-2 rounded px-3 py-1.5 text-[12px] font-semibold ${className}`} style={TONES[tone]} dir="rtl">
      <span className="flex-1">{message}</span>
      {canHandOver && (
        <button type="button" className="rounded px-3 py-0.5 text-[11px] font-bold text-white disabled:opacity-50" style={{ background: "#406B93" }}
          disabled={handOver.isPending}
          onClick={() => window.confirm("تسليم المستند للمركز الرئيسي الآن؟ لن يُعدَّل بعدها من الفرع.") && handOver.mutate({ table, ids: [id] })}>
          تسليم الآن
        </button>
      )}
    </div>
  );
}

type OwnershipRow = { id: number; owner: number; ownerName: string; dueAt: string | null; transferredAt: string | null; here: boolean };

/** Ownership of the documents a list shows, by id (empty on a single database). */
export function useOwnershipOf(table: OwnedTable, ids: number[]) {
  const { data } = trpc.sync.ownershipOf.useQuery({ table, ids: ids.slice(0, 2000) }, { enabled: ids.length > 0, staleTime: 30_000 });
  return { role: data?.role ?? "standalone", byId: new Map((data?.rows ?? []).map((row) => [row.id, row as OwnershipRow])) };
}

/** A list row's ownership, beside its status: in review, handed over, or a branch's not handed over yet. */
export function OwnershipBadge({ role, row }: { role: string; row: OwnershipRow | undefined }) {
  if (!row || role === "standalone") return null;
  const [label, tone] = role === "branch"
    ? row.here ? ["في المراجعة", TONES.info] : ["مُسلَّم", TONES.lock]
    : row.owner !== 0 ? [`لدى ${row.ownerName || "الفرع"}`, TONES.lock] : row.transferredAt ? ["مستلَم", TONES.done] : [null, null];
  if (!label || !tone) return null;
  return <span className="mr-1 inline-block rounded-full px-2 py-0.5 text-[10.5px] font-semibold" style={tone}
    title={row.dueAt && row.here ? `يُسلَّم تلقائيًا ${when(row.dueAt)}` : row.transferredAt ? `سُلِّم ${when(row.transferredAt)}` : undefined}>{label}</span>;
}
