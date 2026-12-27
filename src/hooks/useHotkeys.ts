import { useEffect } from 'react';
import type { Page } from '../lib/types';

interface HotkeysOptions {
  page: Page;
  filterOpen: boolean;
  frozen: boolean;
  loading: boolean;
  windowEnd: number;
  hasApps: boolean;
  onOpenFilters: () => void;
  onOpenAbout: () => void;
  onExport: () => void;
  onPause: (pausedAt: number | null) => void;
  onCloseFilters: () => void;
  onSettings: () => void;
}

function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function focusSearch() {
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.filter-search input')?.focus());
}

export function useHotkeys({
  page,
  filterOpen,
  frozen,
  loading,
  windowEnd,
  hasApps,
  onOpenFilters,
  onOpenAbout,
  onExport,
  onPause,
  onCloseFilters,
  onSettings,
}: HotkeysOptions) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (document.querySelector('dialog[open]') || document.querySelector(':popover-open')) return;
      const typing = isTyping(event.target);
      const mod = event.ctrlKey || event.metaKey;
      if (mod && !event.altKey && event.key.toLowerCase() === 'f') {
        if (page === 'monitor' || page === 'history') {
          event.preventDefault();
          onOpenFilters();
          focusSearch();
        }
        return;
      }
      if (mod && event.key === ',') {
        event.preventDefault();
        onSettings();
        return;
      }
      if (event.key === 'F1') {
        event.preventDefault();
        onOpenAbout();
        return;
      }
      if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'e') {
        if (!typing && !loading && hasApps) {
          event.preventDefault();
          onExport();
        }
        return;
      }
      if (event.key === '/' && !typing && !mod && (page === 'monitor' || page === 'history')) {
        event.preventDefault();
        onOpenFilters();
        focusSearch();
        return;
      }
      if (
        event.key === ' ' &&
        !typing &&
        !mod &&
        (page === 'monitor' || page === 'history') &&
        !(event.target instanceof HTMLButtonElement) &&
        !(event.target instanceof HTMLSelectElement) &&
        !(event.target instanceof HTMLAnchorElement)
      ) {
        event.preventDefault();
        onPause(frozen ? null : windowEnd);
        return;
      }
      if (event.key === 'Escape' && filterOpen) {
        event.preventDefault();
        onCloseFilters();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    page,
    filterOpen,
    frozen,
    loading,
    windowEnd,
    hasApps,
    onOpenFilters,
    onOpenAbout,
    onExport,
    onPause,
    onCloseFilters,
    onSettings,
  ]);
}
