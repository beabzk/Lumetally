import { useEffect, useState } from 'react';
import { desktop, setCloseToTray, setUiScale, systemTextScale } from '../lib/backend';
import { reportDesktopError } from '../lib/desktop';

export const manualUiScales = [
  { value: '1', label: '100%' },
  { value: '1.15', label: '115%' },
  { value: '1.3', label: '130%' },
  { value: '1.5', label: '150%' },
];

function storedCloseToTray() {
  try {
    return window.localStorage.getItem('lumetally.closeToTray') !== 'false';
  } catch {
    return true;
  }
}

function storedUiScale() {
  try {
    const stored = window.localStorage.getItem('lumetally.uiScale');
    return stored && (stored === 'auto' || manualUiScales.some((option) => option.value === stored)) ? stored : 'auto';
  } catch {
    return 'auto';
  }
}

export function useAppSettings() {
  const [closeToTray, setCloseToTrayState] = useState(storedCloseToTray);
  const [uiScale, setUiScaleState] = useState(storedUiScale);
  const [systemScale, setSystemScale] = useState<number | null>(null);

  useEffect(() => {
    if (!desktop) return;
    void setCloseToTray(closeToTray).catch((error) => void reportDesktopError('settings', error));
  }, [closeToTray]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    function refresh() {
      void systemTextScale().then((scale) => {
        if (!cancelled) setSystemScale(scale);
      });
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const effectiveScale = uiScale === 'auto' ? systemScale : Number(uiScale);
  useEffect(() => {
    if (!desktop || effectiveScale === null) return;
    void setUiScale(effectiveScale).catch((error) => void reportDesktopError('settings', error));
  }, [effectiveScale]);

  function changeCloseToTray(enabled: boolean) {
    setCloseToTrayState(enabled);
    try {
      window.localStorage.setItem('lumetally.closeToTray', String(enabled));
    } catch {
      // Persistence is best-effort in restricted webviews.
    }
  }

  function changeUiScale(value: string) {
    setUiScaleState(value);
    try {
      window.localStorage.setItem('lumetally.uiScale', value);
    } catch {
      // Persistence is best-effort in restricted webviews.
    }
  }

  return { closeToTray, changeCloseToTray, uiScale, systemScale, changeUiScale };
}
