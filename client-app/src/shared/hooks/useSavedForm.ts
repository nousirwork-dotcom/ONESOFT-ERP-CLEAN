import { useRef, useState } from "react";
import { toast } from "sonner";

/** Said by every save button when there is nothing new to write. */
export function notifyNoChanges() {
  toast.info("لا توجد تعديلات لحفظها");
}

/**
 * Remembers a form as it was last loaded or saved. A record window stays open
 * after saving, so its save button has to know when nothing has changed.
 */
export function useSavedForm<T>() {
  const saved = useRef<string | null>(null);
  const [api] = useState(() => ({
    /** Call when a record is opened, and with the form that was sent after a save. */
    mark: (form: T) => { saved.current = JSON.stringify(form); },
    /** True, after telling the user, when the form has nothing new to save. */
    nothingToSave: (form: T) => {
      if (saved.current !== JSON.stringify(form)) return false;
      notifyNoChanges();
      return true;
    },
  }));
  return api;
}
