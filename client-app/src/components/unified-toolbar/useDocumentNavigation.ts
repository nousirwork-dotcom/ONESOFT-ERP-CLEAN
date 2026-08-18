/**
 * Compatibility adapter for invoice screens.
 *
 * New screens should use useCentralRecordNavigation directly. Existing
 * document screens keep this API while sharing the same central engine.
 */
import { useCentralRecordNavigation } from "@/shared/hooks/useCentralRecordNavigation";
import type { CommandHandlers } from "./UnifiedCommandSystem";

interface UseDocumentNavigationOptions<T extends { id: number }> {
  records: T[] | undefined;
  currentId: number | null;
  setCurrentId: (id: number | null) => void;
  isDirty: boolean;
  isEmpty: () => boolean;
  saveAsDraft?: () => void | Promise<void>;
  onBeforeNavigate?: () => void;
}

export interface DocumentNavigationResult {
  handlers: Pick<CommandHandlers, "first" | "previous" | "next" | "last">;
  hasRecord: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
  showUnsavedDialog: boolean;
  unsavedDialogActions: {
    onSaveAsDraft: () => void;
    onDiscard: () => void;
    onCancel: () => void;
  };
  isSavingDraft: boolean;
}

export function useDocumentNavigation<T extends { id: number }>(
  options: UseDocumentNavigationOptions<T>,
): DocumentNavigationResult {
  const navigation = useCentralRecordNavigation<T, number>({
    records: options.records,
    currentRecordId: options.currentId,
    setCurrentRecordId: options.setCurrentId,
    getRecordId: record => record.id,
    isDirty: options.isDirty,
    isEmpty: options.isEmpty,
    saveCurrentRecord: options.saveAsDraft
      ? async () => {
          await options.saveAsDraft?.();
        }
      : undefined,
    onBeforeNavigate: options.onBeforeNavigate,
  });

  return {
    handlers: navigation.handlers,
    hasRecord: navigation.hasRecord,
    hasPrevious: navigation.hasPrevious,
    hasNext: navigation.hasNext,
    showUnsavedDialog: navigation.showUnsavedDialog,
    unsavedDialogActions: {
      onSaveAsDraft: navigation.unsavedDialogActions.onSave,
      onDiscard: navigation.unsavedDialogActions.onDiscard,
      onCancel: navigation.unsavedDialogActions.onCancel,
    },
    isSavingDraft: navigation.isSaving,
  };
}