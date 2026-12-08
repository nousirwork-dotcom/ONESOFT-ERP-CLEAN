import { useEffect } from "react";
import { connectPrinting, desktop, desktopKey, printHere } from "@/shared/lib/print/directPrint";
import { trpc } from "@/shared/lib/trpc";

/** While someone is signed in on the desktop program: tells the server this computer's printers, and prints what other computers send to them. */
export default function PrintAgent() {
  const { client } = trpc.useUtils();
  connectPrinting(client); // before any screen prints
  useEffect(() => {
    if (!desktop) return;
    const key = desktopKey()!; let stopped = false; let timer: ReturnType<typeof setTimeout>; let prints = false; let told = 0;
    const turn = async () => {
      try {
        if (Date.now() - told > 60_000) { const { computer, printers } = await desktop!.printers(); ({ prints } = await client.printCenter.hello.mutate({ key, name: computer, printers })); told = Date.now(); }
        if (prints && !stopped) for (const job of await client.printCenter.claim.mutate({ key })) await printHere(job);
      } catch { /* the server restarts or the session ended: the next turn tries again */ }
      if (!stopped) timer = setTimeout(turn, prints ? 3000 : 15_000);
    };
    void turn();
    return () => { stopped = true; clearTimeout(timer); };
  }, [client]);
  return null;
}
