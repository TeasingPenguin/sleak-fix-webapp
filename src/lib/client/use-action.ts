"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "./api";

/**
 * Runs a server change with the usual trimmings: tracks which one is in
 * flight (so its button can spin), refreshes the data afterwards, and turns a
 * failure into a toast. Resolves to whether it worked.
 */
export function useAction(refresh: () => unknown) {
  const [pending, setPending] = useState<string | null>(null);

  const run = useCallback(
    async (key: string, change: () => Promise<unknown>, success?: string): Promise<boolean> => {
      setPending(key);
      try {
        await change();
        await refresh();
        if (success) toast.success(success);
        return true;
      } catch (error) {
        toast.error(errorMessage(error));
        // The screen may be out of date, which is often why it failed.
        void refresh();
        return false;
      } finally {
        setPending(null);
      }
    },
    [refresh],
  );

  return { pending, run };
}
