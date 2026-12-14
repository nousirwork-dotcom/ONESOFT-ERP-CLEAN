import { useCallback } from "react";
import { trpc } from "@/shared/lib/trpc";

/** «طباعة مع الحفظ» of a book: runs `print` for a document just saved in it, and nothing for a draft or a book without it. */
export function usePrintOnSave() {
  const utils = trpc.useUtils();
  return useCallback(async (saved: { journalId?: number | null; status?: string | null }, print: () => void) => {
    if (!saved.journalId || saved.status === "draft") return;
    // The document is saved either way: without an answer it is printed by its button.
    const books = await utils.documentJournals.list.fetch({}).catch(() => []);
    if (books.find(book => book.id === saved.journalId)?.printOnSave) print();
  }, [utils]);
}
