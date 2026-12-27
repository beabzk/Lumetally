import { invoke, isTauri } from '@tauri-apps/api/core';

export const desktop = isTauri();
type ErrorScope = 'capture' | 'export' | 'retention' | 'history-query' | 'window-controls' | 'settings';

// Success notices belong to the native operation that actually completed.
export async function reportDesktopError(scope: ErrorScope, error: unknown) {
  if (!desktop) return;
  await invoke('report_desktop_error', { scope, message: error === null ? null : String(error) }).catch((failure) =>
    console.warn('Unable to deliver desktop notification:', failure),
  );
}
