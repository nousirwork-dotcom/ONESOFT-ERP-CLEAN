import { toast } from "sonner";
import { trpc } from "@/shared/lib/trpc";
import { UNAUTHED_ERR_MSG } from '@/shared/constants/const';
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import ErrorReportWindow from "@/shared/components/ErrorReportWindow";
import { reportError, watchUncaughtErrors } from "@/shared/lib/errorReport";
import { startPosApp } from "@/shared/lib/posApp";
import { newUuid } from "@/modules/pos/parts";
import CustomerDisplay from "@/modules/pos/CustomerDisplay";
import "./index.css";
import { applyTopBar } from "@/shared/lib/topBar";
applyTopBar();
import { applyUiStyle, deviceUiStyle } from "@/shared/lib/uiStyle";
applyUiStyle(deviceUiStyle());

// A list (<select>) has no arrow and opens on a right click, anywhere in the program; a left click only puts
// the cursor on it. Should the engine refuse to open a list that way even once, a left click opens lists again:
// a list must never be left that cannot be opened.
let rightClickOpensLists = typeof HTMLSelectElement !== "undefined" && "showPicker" in HTMLSelectElement.prototype;
document.addEventListener("mousedown", (event) => {
  if (!rightClickOpensLists || event.button !== 0) return;
  const list = (event.target as HTMLElement | null)?.closest?.("select");
  if (!list || list.disabled) return;
  event.preventDefault();
  list.focus();
}, true);
document.addEventListener("contextmenu", (event) => {
  const list = (event.target as HTMLElement | null)?.closest?.("select");
  if (!list || list.disabled) return;
  event.preventDefault();
  list.focus();
  try { list.showPicker(); } catch { rightClickOpensLists = false; }
});
import { initArabicKeyboardShortcuts } from "@/shared/lib/arabicKeyboardShortcuts";
import { initContextOpensLists } from "@/shared/lib/contextOpensLists";

initArabicKeyboardShortcuts();
initContextOpensLists();
startPosApp();
// Only on https and localhost; tablets open the program by the server's address.
if (!crypto.randomUUID) crypto.randomUUID = newUuid as typeof crypto.randomUUID;

console.info(
  `[OneSoft frontend] build=${__VITE_BUILD_DATE_ID__} timestamp=${__VITE_BUILD_TIMESTAMP__} commit=${__VITE_BUILD_COMMIT__} cache=${__VITE_BUILD_CACHE_NAME__}`,
);

/**
 * What every document screen looks up (items, customers, branches, books ...) is kept for minutes, not
 * read again each time a document opens. Anything saved anywhere marks it old, so a price or a balance
 * changed here shows at once; what another user changes shows within the minutes, or on the next save.
 */
const LOOKUPS = ["products", "customers", "suppliers", "warehouses", "branches", "documentJournals", "documentTypes", "taxDefinitions", "currencies", "paymentMethods", "units", "categories", "qrSettings", "orgs"];
const LOOKUP_STALE = 5 * 60_000;
let queryClientRef: QueryClient | null = null;
const queryClient = new QueryClient({
  // Any document saved by someone whose documents are approved first.
  mutationCache: new MutationCache({
    onSuccess: (data) => {
      if ((data as { needsApproval?: boolean } | null | undefined)?.needsApproval) toast.info("المستند اتبعت للاعتماد، وهيترحّل بعد الموافقة عليه", { duration: 8000 });
      for (const name of LOOKUPS) void queryClientRef?.invalidateQueries({ queryKey: [[name]] });
    },
  }),
  defaultOptions: { queries: { retry: 1, staleTime: 30000 } },
});
queryClientRef = queryClient;
for (const name of LOOKUPS) queryClient.setQueryDefaults([[name]], { staleTime: LOOKUP_STALE });

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;

  const isUnauthorized = error.message === UNAUTHED_ERR_MSG;

  if (!isUnauthorized) return;

  window.location.replace('/login');
};

/** A server fault (not a refusal) opens the error window, with its reference in the server's log. */
const reportServerFault = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  const data = error.data as { code?: string; ref?: string; dbCode?: string; path?: string; stack?: string } | undefined;
  if (data?.code !== "INTERNAL_SERVER_ERROR") return;
  reportError({ title: "حدث خطأ في الخادم", message: error.message, ref: data.ref, code: data.dbCode, where: data.path, stack: data.stack });
};
watchUncaughtErrors();

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    reportServerFault(error);
    console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    reportServerFault(error);
    console.error("[API Mutation Error]", error);
  }
});

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      fetch(input, init) {
        return globalThis.fetch(input, {
          ...(init ?? {}),
          credentials: "include",
        });
      },
    }),
  ],
});

// The customer's screen signs no one in: the till tells it what to show.
createRoot(document.getElementById("root")!).render(location.pathname === "/customer-display" ? <CustomerDisplay /> :
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <App />
      <ErrorReportWindow />
    </QueryClientProvider>
  </trpc.Provider>
);
