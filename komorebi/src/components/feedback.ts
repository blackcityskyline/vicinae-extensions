import { showToast, Toast } from "@vicinae/api";

import type { KomorebiResult } from "~/api/komorebi";

/**
 * Reports a komorebic call to the user. A missing CLI is reported apart from a
 * refused command: one needs installing, the other is komorebi saying why.
 */
export async function runAndReport(
  action: () => Promise<KomorebiResult<unknown>>,
  successTitle: string,
): Promise<boolean> {
  let result: KomorebiResult<unknown>;
  try {
    result = await action();
  } catch (error) {
    await showToast({
      style: Toast.Style.Failure,
      title: "komorebic is not installed",
      message: (error as Error).message,
    });
    return false;
  }

  if (result.ok) {
    await showToast({ style: Toast.Style.Success, title: successTitle });
    return true;
  }

  await showToast({
    style: Toast.Style.Failure,
    title: "Komorebi failed",
    message: result.message,
  });
  return false;
}
