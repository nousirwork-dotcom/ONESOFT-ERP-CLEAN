import { toast } from "sonner";
import { trpc } from "@/shared/lib/trpc";
import { UNAUTHED_ERR_MSG } from '@/shared/constants/const';
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import { startPosApp } from "@/shared/lib/posApp";
import { newUuid } from "@/modules/pos/parts";
import CustomerDisplay from "@/modules/pos/CustomerDisplay";
import "./index.css";
import { applyTopBar } from "@/shared/lib/topBar";
applyTopBar();
import { applyUiStyle, deviceUiStyle } from "@/shared/lib/uiStyle";
applyUiStyle(deviceUiStyle());

// A list (<select>) has no arrow and opens on a right click, anywhere in the program; a left click
// only puts the cursor on it (the keyboard still opens it).
document.addEventListener("mousedown", (event) => {
  const list = (event.target as HTMLElement | null)?.closest?.("select");
  if (!list || list.disabled || event.button !== 0) return;
  event.preventDefault();
  list.focus();
}, true);
document.addEventListener("contextmenu", (event) => {
  const list = (event.target as HTMLElement | null)?.closest?.("select");
  if (!list || list.disabled) return;
  event.preventDefault();
  list.focus();
  try { list.showPicker(); } catch { /* an older engine: the keyboard and a left click still open it */ }
});
import { initArabicKeyboardShortcuts } from "@/shared/lib/arabicKeyboardShortcuts";

initArabicKeyboardShortcuts();
startPosApp();
// Only on https and localhost; tablets open the program by the server's address.
if (!crypto.randomUUID) crypto.randomUUID = newUuid as typeof crypto.randomUUID;

console.info(
  `[OneSoft frontend] build=${__VITE_BUILD_DATE_ID__} timestamp=${__VITE_BUILD_TIMESTAMP__} commit=${__VITE_BUILD_COMMIT__} cache=${__VITE_BUILD_CACHE_NAME__}`,
);

const queryClient = new QueryClient({
  // Any document saved by someone whose documents are approved first.
  mutationCache: new MutationCache({
    onSuccess: (data) => { if ((data as { needsApproval?: boolean } | null | undefined)?.needsApproval) toast.info("المستند اتبعت للاعتماد، وهيترحّل بعد الموافقة عليه", { duration: 8000 }); },
  }),
  defaultOptions: { queries: { retry: 1, staleTime: 30000 } },
});

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;

  const isUnauthorized = error.message === UNAUTHED_ERR_MSG;

  if (!isUnauthorized) return;

  window.location.replace('/login');
};

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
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
    </QueryClientProvider>
  </trpc.Provider>
);
