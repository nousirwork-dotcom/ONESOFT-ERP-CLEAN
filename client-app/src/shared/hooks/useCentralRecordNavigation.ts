import { useCallback, useMemo, useRef, useState } from "react";

export type RecordNavigationId = string | number;

export type RecordLoadContext<ActiveTab> = {
  requestId: number;
  previousRecordId: RecordNavigationId | null;
  activeTab: ActiveTab | undefined;
};

export type RecordNavigationAdapter<
  Record,
  Id extends RecordNavigationId = number,
  ActiveTab = string,
> = {
  /** مصدر السجلات التي يمكن التنقل بينها. */
  records: readonly Record[] | undefined;
  /** المعرّف الحالي الخاص بهذه الشاشة. */
  currentRecordId: Id | null;
  setCurrentRecordId: (id: Id | null) => void;
  getRecordId: (record: Record) => Id;
  /** تحميل سجل واحد. لا يكتب مباشرة في State الشاشة. */
  loadRecord?: (
    id: Id,
    context: RecordLoadContext<ActiveTab>,
  ) => Record | null | Promise<Record | null>;
  /** يطبق السجل بعد أن يتأكد المحرك أن الاستجابة ما زالت الأحدث. */
  onRecordLoaded?: (record: Record, context: RecordLoadContext<ActiveTab>) => void;
  /** تبويب الشاشة الحالية؛ لا يتم تغييره أثناء التنقل. */
  activeTab?: ActiveTab;
  isDirty: boolean;
  isEmpty?: () => boolean;
  saveCurrentRecord?: () => void | boolean | Promise<void | boolean>;
  discardCurrentRecord?: () => void;
  onBeforeNavigate?: () => void;
  onLoadError?: (error: unknown) => void;
  onSaveError?: (error: unknown) => void;
};

type PendingNavigation<Id extends RecordNavigationId> =
  | { kind: "record"; targetId: Id }
  | { kind: "action"; action: () => void }
  | null;

export type CentralRecordNavigationResult<Id extends RecordNavigationId> = {
  currentRecordId: Id | null;
  currentIndex: number;
  isLoading: boolean;
  isSaving: boolean;
  hasRecord: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
  showUnsavedDialog: boolean;
  unsavedDialogActions: {
    onSave: () => void;
    onDiscard: () => void;
    onCancel: () => void;
  };
  requestRecordNavigation: (id: Id) => void;
  requestTransition: (action: () => void) => void;
  handlers: {
    first: () => void;
    previous: () => void;
    next: () => void;
    last: () => void;
  };
};

/**
 * المحرك الموحد لتنقل سجلات النظام.
 *
 * الشاشة لا تعرّف منطق الأول/السابق/التالي/الأخير ولا تدير حوار
 * التعديلات غير المحفوظة. عليها فقط توفير Adapter للسجلات والتحميل
 * والتطبيق. activeTab يبقى ملك الشاشة ويمرره المحرك إلى دورة التحميل.
 */
export function useCentralRecordNavigation<
  Record,
  Id extends RecordNavigationId = number,
  ActiveTab = string,
>(
  adapter: RecordNavigationAdapter<Record, Id, ActiveTab>,
): CentralRecordNavigationResult<Id> {
  const {
    records,
    currentRecordId,
    setCurrentRecordId,
    getRecordId,
    loadRecord,
    onRecordLoaded,
    activeTab,
    isDirty,
    isEmpty,
    saveCurrentRecord,
    discardCurrentRecord,
    onBeforeNavigate,
    onLoadError,
    onSaveError,
  } = adapter;

  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const requestSequenceRef = useRef(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showUnsavedDialog, setShowUnsavedDialog] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<PendingNavigation<Id>>(null);

  const recordIds = useMemo(
    () => (records ?? []).map(record => getRecordId(record)),
    [records, getRecordId],
  );
  const hasRecord = recordIds.length > 0;
  const currentIndex = currentRecordId == null
    ? -1
    : recordIds.findIndex(id => Object.is(id, currentRecordId));
  const hasPrevious = hasRecord && !isLoading &&
    (currentRecordId == null || currentIndex > 0);
  const hasNext = hasRecord && !isLoading &&
    (currentRecordId == null || currentIndex < recordIds.length - 1);

  const executeRecordNavigation = useCallback(async (targetId: Id): Promise<boolean> => {
    const targetExists = recordIds.some(id => Object.is(id, targetId));
    if (!targetExists || isLoading) return false;

    const requestId = requestSequenceRef.current + 1;
    requestSequenceRef.current = requestId;
    const previousRecordId = currentRecordId;
    const context: RecordLoadContext<ActiveTab> = {
      requestId,
      previousRecordId,
      activeTab: activeTabRef.current,
    };

    onBeforeNavigate?.();
    setIsLoading(true);
    setCurrentRecordId(targetId);

    try {
      if (loadRecord) {
        const record = await loadRecord(targetId, context);
        if (requestSequenceRef.current !== requestId) return false;
        if (record == null) {
          throw new Error(`Record ${String(targetId)} was not found`);
        }
        onRecordLoaded?.(record, context);
      }
      if (requestSequenceRef.current !== requestId) return false;
      setPendingNavigation(null);
      setShowUnsavedDialog(false);
      return true;
    } catch (error) {
      if (requestSequenceRef.current === requestId) {
        setCurrentRecordId(previousRecordId);
        onLoadError?.(error);
      }
      return false;
    } finally {
      if (requestSequenceRef.current === requestId) {
        setIsLoading(false);
      }
    }
  }, [
    currentRecordId,
    isLoading,
    loadRecord,
    onBeforeNavigate,
    onLoadError,
    onRecordLoaded,
    recordIds,
    setCurrentRecordId,
  ]);

  const executePendingNavigation = useCallback(async (
    pending: Exclude<PendingNavigation<Id>, null>,
  ): Promise<boolean> => {
    if (pending.kind === "record") {
      return executeRecordNavigation(pending.targetId);
    }
    onBeforeNavigate?.();
    pending.action();
    setPendingNavigation(null);
    setShowUnsavedDialog(false);
    return true;
  }, [executeRecordNavigation, onBeforeNavigate]);

  const requestRecordNavigation = useCallback((targetId: Id) => {
    if (!recordIds.some(id => Object.is(id, targetId)) || isLoading) return;
    if (!isDirty || isEmpty?.()) {
      void executeRecordNavigation(targetId);
      return;
    }
    setPendingNavigation({ kind: "record", targetId });
    setShowUnsavedDialog(true);
  }, [executeRecordNavigation, isDirty, isEmpty, isLoading, recordIds]);

  const requestTransition = useCallback((action: () => void) => {
    if (!isDirty || isEmpty?.()) {
      onBeforeNavigate?.();
      action();
      return;
    }
    setPendingNavigation({ kind: "action", action });
    setShowUnsavedDialog(true);
  }, [isDirty, isEmpty, onBeforeNavigate]);

  const handleSave = useCallback(async () => {
    if (!pendingNavigation || isSaving) return;
    setIsSaving(true);
    try {
      if (saveCurrentRecord) {
        const result = await saveCurrentRecord();
        if (result === false) return;
      }
      await executePendingNavigation(pendingNavigation);
    } catch (error) {
      onSaveError?.(error);
    } finally {
      setIsSaving(false);
    }
  }, [
    executePendingNavigation,
    isSaving,
    onSaveError,
    pendingNavigation,
    saveCurrentRecord,
  ]);

  const handleDiscard = useCallback(() => {
    if (!pendingNavigation) return;
    discardCurrentRecord?.();
    void executePendingNavigation(pendingNavigation);
  }, [discardCurrentRecord, executePendingNavigation, pendingNavigation]);

  const handleCancel = useCallback(() => {
    setPendingNavigation(null);
    setShowUnsavedDialog(false);
  }, []);

  const steps: CentralRecordNavigationResult<Id>["handlers"] = {
    first: () => {
      if (hasRecord && !isLoading) requestRecordNavigation(recordIds[0]);
    },
    previous: () => {
      if (!hasPrevious) return;
      const targetIndex = currentRecordId == null
        ? recordIds.length - 1
        : currentIndex - 1;
      const targetId = recordIds[targetIndex];
      if (targetId !== undefined) requestRecordNavigation(targetId);
    },
    next: () => {
      if (!hasNext) return;
      const targetIndex = currentRecordId == null ? 0 : currentIndex + 1;
      const targetId = recordIds[targetIndex];
      if (targetId !== undefined) requestRecordNavigation(targetId);
    },
    last: () => {
      if (hasRecord && !isLoading) requestRecordNavigation(recordIds[recordIds.length - 1]);
    },
  };

  // The handlers stay the same functions for the screen's life and do what the last render says. Screens build their
  // command bar from them: new ones at each render registered the bar again, which rendered the screen again, without end.
  const stepsRef = useRef(steps);
  stepsRef.current = steps;
  const handlers = useMemo<typeof steps>(() => ({
    first: () => stepsRef.current.first(),
    previous: () => stepsRef.current.previous(),
    next: () => stepsRef.current.next(),
    last: () => stepsRef.current.last(),
  }), []);

  return {
    currentRecordId,
    currentIndex,
    isLoading,
    isSaving,
    hasRecord,
    hasPrevious,
    hasNext,
    showUnsavedDialog,
    unsavedDialogActions: {
      onSave: () => { void handleSave(); },
      onDiscard: handleDiscard,
      onCancel: handleCancel,
    },
    requestRecordNavigation,
    requestTransition,
    handlers,
  };
}
/**
 * Records in the order they were made, whatever order a list came in (newest first, by date): the arrows
 * then go 9, 10, 11 in a book, and documents of other books in their turn.
 */
export function navOrder<T extends { id: number }>(records: T[]): T[] {
  return [...records].sort((a, b) => a.id - b.id);
}
