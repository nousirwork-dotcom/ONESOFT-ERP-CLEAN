import { Wallet, ClipboardList } from "lucide-react";
import HsPageShell from "./HsPageShell";
import RemindersPage from "@/modules/settings/pages/RemindersPage";
import { FollowupsPage, InternalChatPage, NotesPage, RentalsPage } from "./HsWorkPages";

// ─── صفحات وحدة «المساعدة والخدمات» ──────────────────────────────────────────

export const HsRentalsPage = RentalsPage;
export const HsCustomersPage = FollowupsPage;
export const HsNotesPage = NotesPage;
export const HsInternalCommPage = InternalChatPage;
/** The tasks and promises to pay kept by the reminders screen, which the bell already shows. */
export const HsTasksPage = RemindersPage;

export function HsCustodyPage() {
  return (
    <HsPageShell
      perm="hs_custody"
      icon={Wallet}
      titleAr="العهد والمصروفات"
      titleEn="Custody & Expenses"
      descAr="تسجيل ومتابعة العهد والمصروفات (الوارد والمنصرف والرصيد)."
      descEn="Record and track custody and expenses (received, spent, balance)."
      color="text-emerald-600 dark:text-emerald-400"
      bg="bg-emerald-500/10"
      subOptions={[
        {
          id: "custody-tracking",
          icon: ClipboardList,
          labelAr: "متابعة العهد",
          labelEn: "Custody Tracking",
          descAr: "سجل تفصيلي لعمليات العهدة وأرصدتها. يرى كل مستخدم عهده، ويرى المدير الجميع.",
          descEn: "Detailed log of custody transactions and balances.",
          route: "/hs/custody-tracking",
        },
      ]}
    />
  );
}
