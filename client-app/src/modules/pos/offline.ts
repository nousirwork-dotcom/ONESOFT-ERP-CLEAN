import { useEffect, useSyncExternalStore } from "react";
import { TRPCClientError } from "@trpc/client";
import { toast } from "sonner";
import { computeDiscounts } from "@/shared/lib/discountRules";
import { trpc, type RouterInputs, type RouterOutputs } from "@/shared/lib/trpc";

/**
 * The till without a connection. A sale is kept on this device first, and
 * saved on the server when it answers again. Each has its order's number, and
 * the server saves one invoice for it however often it is sent.
 */
type Payment = Omit<RouterInputs["pos"]["pay"], "late" | "sessionId">;
export type WaitingSale = { registerId: number; pay: Payment; at: string; receipt: string; cashier: string; total: number; /** Its receipt, to print again. */ html: string; /** What the server said against it. */ error?: string;
  /** The shift it was sold in: it goes to that shift only. */ sessionId?: number; /** Its shift was closed: the user chose to settle it on the shift open now. */ settle?: boolean; closedShift?: boolean };
const KEY = "onesoft_pos_waiting";
const read = (): WaitingSale[] => { try { const kept = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(kept) ? kept : []; } catch { return []; } };
let state = { online: true, waiting: read() }; const listeners = new Set<() => void>();
const set = (next: Partial<typeof state>) => { state = { ...state, ...next }; listeners.forEach(one => one()); };
/** Other windows of the till keep theirs in the same place: what is there now, not what was read before. */
const change = (how: (list: WaitingSale[]) => WaitingSale[]) => { const next = how(read()); localStorage.setItem(KEY, JSON.stringify(next)); set({ waiting: next }); };
if (typeof window !== "undefined") window.addEventListener("storage", e => { if (e.key === KEY) set({ waiting: read() }); });
export const useOffline = () => useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => state);

/** Throws when the device has no room: then it was not sold. */
export const keepSale = (sale: WaitingSale) => { change(list => [...list.filter(one => one.pay.uuid !== sale.pay.uuid), sale]); void navigator.storage?.persist?.(); };
export const dropSale = (uuid: string) => change(list => list.filter(one => one.pay.uuid !== uuid));
export const changeSale = (uuid: string, values: (sale: WaitingSale) => WaitingSale) => change(list => list.map(one => (one.pay.uuid === uuid ? values(one) : one)));
export const isOnline = () => state.online;
export const lostConnection = () => { if (state.online) set({ online: false }); };
/** No answer from the server, rather than an answer against it. */
export const isConnectionError = (error: unknown) => error instanceof TRPCClientError ? !error.data : error instanceof DOMException || error instanceof TypeError;

async function answers(): Promise<boolean> {
  try { const answer = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(5_000) }); return answer.ok && (await answer.json()).ready === true; } catch { return false; }
}

type Client = ReturnType<typeof trpc.useUtils>["client"];
let sending = false;
/** Sends what waits, oldest first. A refused one stays with its reason and does not hold the rest. */
export async function sendWaiting(client: Client): Promise<number> {
  if (sending || !read().length) return 0; sending = true; let sent = 0;
  try {
    const registers = await client.pos.registers.query();
    for (const sale of read()) {
      const open = registers.find(r => r.id === sale.registerId)?.last; if (!open?.open) continue;
      // A sale belongs to its shift's cash: never moved to another one by itself. Its shift closed, it waits for the user's settlement.
      if (sale.sessionId && open.id !== sale.sessionId && !sale.settle) { changeSale(sale.pay.uuid, one => ({ ...one, closedShift: true, error: "وردية البيع أُغلقت؛ لا يُرفع البيع على وردية أخرى إلا بتسوية تختارها" })); continue; }
      try { await client.pos.pay.mutate({ ...sale.pay, sessionId: open.id, late: { at: new Date(sale.at), receipt: sale.receipt, cashier: sale.cashier, sessionId: sale.sessionId } }, { signal: AbortSignal.timeout(30_000) }); dropSale(sale.pay.uuid); sent++; }
      catch (error) { if (isConnectionError(error)) { lostConnection(); break; } changeSale(sale.pay.uuid, one => ({ ...one, error: (error as Error).message })); }
    }
  } catch (error) { if (isConnectionError(error)) lostConnection(); } finally { sending = false; }
  return sent;
}

/** While the point of sale is open: watches the connection, and sends what waits once it is there. */
export function useConnection() {
  const utils = trpc.useUtils();
  useEffect(() => {
    let stopped = false; let timer: ReturnType<typeof setTimeout>; let wasOnline = true;
    const turn = async () => {
      clearTimeout(timer); const online = await answers(); if (stopped) return; if (online !== state.online) set({ online });
      if (online && (!wasOnline || read().some(one => !one.error))) { const sent = await sendWaiting(utils.client); if (sent) toast.success(sent === 1 ? "تم رفع فاتورة من البيع دون اتصال" : `تم رفع ${sent} فواتير من البيع دون اتصال`); if (sent || !wasOnline) void utils.pos.invalidate(); }
      wasOnline = online; if (!stopped) timer = setTimeout(turn, online ? 15_000 : 5_000);
    };
    const gone = () => { lostConnection(); wasOnline = false; }; const back = () => void turn();
    void turn(); window.addEventListener("offline", gone); window.addEventListener("online", back);
    return () => { stopped = true; clearTimeout(timer); window.removeEventListener("offline", gone); window.removeEventListener("online", back); };
  }, [utils]);
}

type Offers = RouterOutputs["pos"]["offers"];
/** The offers and discounts worked out here, by the server's own arithmetic. */
export function offersHere(offers: Offers, order: { date: string; warehouseId: number; customerId: number | null; lines: Array<{ productId: number; quantity: number; price: number }> }) {
  const customer = offers.customers.find(one => one.id === order.customerId); const products = new Map(offers.products.map(one => [one.productId, one])); const held = new Map(offers.tiers.filter(one => one.customerId === order.customerId).map(one => [one.ruleId, { amount: one.amount, kept: one.kept }]));
  const result = computeDiscounts(offers.rules, offers.settings, { date: order.date, warehouseId: order.warehouseId, customerId: order.customerId, customerGroupId: customer?.groupId, customerCap: customer?.cap, userId: offers.userId, userGroupIds: offers.userGroupIds, rate: 1 }, order.lines.map(line => ({ ...products.get(line.productId), ...line })), held);
  return { lines: result.lines.map(line => ({ percent: line.percent })), free: result.free.map(({ productId, quantity }) => ({ productId, quantity })) };
}
