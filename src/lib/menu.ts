import { invoke } from '@tauri-apps/api/core';
import { desktop } from './desktop';

export type NativeMenuItem =
  | { type?: 'item'; id: string; label: string; enabled?: boolean; accelerator?: string }
  | { type: 'check'; id: string; label: string; enabled?: boolean; checked?: boolean; accelerator?: string }
  | { type: 'separator' }
  | { type: 'predefined'; name: 'cut' | 'copy' | 'paste' | 'selectAll' | 'undo' | 'redo' };

let sequence = 0;

export async function showNativeMenu(
  items: NativeMenuItem[],
  position: { x: number; y: number },
): Promise<string | null> {
  if (!desktop) return null;
  const token = `${Date.now().toString(36)}-${++sequence}`;
  try {
    return await invoke<string | null>('popup_menu', {
      token,
      items: items.map((item) => ('type' in item ? item : { type: 'item', ...item })),
      x: Math.round(position.x),
      y: Math.round(position.y),
    });
  } catch (error) {
    console.warn('Native menu failed:', error);
    return null;
  }
}

function isTextEntry(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement {
  if (target instanceof HTMLTextAreaElement) return !target.disabled && !target.readOnly;
  if (!(target instanceof HTMLInputElement) || target.disabled || target.readOnly) return false;
  return !['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file', 'image'].includes(target.type);
}

export function installContextMenuGuard() {
  window.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (!desktop || !isTextEntry(event.target)) return;
    void showNativeMenu(
      [
        { type: 'predefined', name: 'cut' },
        { type: 'predefined', name: 'copy' },
        { type: 'predefined', name: 'paste' },
        { type: 'separator' },
        { type: 'predefined', name: 'selectAll' },
      ],
      { x: event.clientX, y: event.clientY },
    );
  });
}
