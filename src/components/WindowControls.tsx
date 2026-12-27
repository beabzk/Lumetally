import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { desktop, reportDesktopError } from '../lib/desktop';

export function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  const maximizeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!desktop) return;
    const nativeWindow = getCurrentWindow();
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    let stateRequest = 0;
    let lastBounds = '';

    async function refreshState() {
      const request = ++stateRequest;
      try {
        const next = await nativeWindow.isMaximized();
        if (!cancelled && request === stateRequest) setMaximized(next);
      } catch (error) {
        if (!cancelled) void reportDesktopError('window-controls', error);
      }
    }
    function measure() {
      const box = maximizeButton.current?.getBoundingClientRect();
      if (!box || cancelled) return;
      const maximize = { x: box.x, y: box.y, width: box.width, height: box.height };
      const signature = JSON.stringify(maximize);
      if (signature === lastBounds) return;
      lastBounds = signature;
      void invoke('set_window_controls', { maximize }).catch((error) => reportDesktopError('window-controls', error));
    }
    const observer = new ResizeObserver(measure);
    if (maximizeButton.current) observer.observe(maximizeButton.current);
    window.addEventListener('resize', measure);
    void nativeWindow
      .onResized(() => {
        measure();
        void refreshState();
      })
      .then((remove) => {
        if (cancelled) remove();
        else unlisten = remove;
      })
      .catch((error) => {
        if (!cancelled) void reportDesktopError('window-controls', error);
      });
    measure();
    void refreshState();
    return () => {
      cancelled = true;
      unlisten?.();
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  if (!desktop) return null;
  function act(operation: 'minimize' | 'toggleMaximize' | 'close' | 'startDragging') {
    void getCurrentWindow()
      [operation]()
      .catch((error) => reportDesktopError('window-controls', error));
  }
  function drag(event: MouseEvent<HTMLDivElement>) {
    if (event.button === 0) act(event.detail === 2 ? 'toggleMaximize' : 'startDragging');
  }
  return (
    <>
      <div className="window-drag-region" role="region" aria-label="Drag window" onMouseDown={drag} />
      <div className="window-controls" role="group" aria-label="Window controls">
        <button aria-label="Minimize window" title="Minimize" onClick={() => act('minimize')}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M1 6.5h10" />
          </svg>
        </button>
        <button
          ref={maximizeButton}
          aria-label={maximized ? 'Restore window' : 'Maximize window'}
          title={maximized ? 'Restore' : 'Maximize'}
          onClick={() => act('toggleMaximize')}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            {maximized ? (
              <>
                <path d="M3.5 2.5v-1h7v7h-1" />
                <rect x="1.5" y="3.5" width="7" height="7" />
              </>
            ) : (
              <rect x="1.5" y="1.5" width="9" height="9" />
            )}
          </svg>
        </button>
        <button
          className="window-close"
          aria-label="Close to tray"
          title="Close to tray — Lumetally keeps running"
          onClick={() => act('close')}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="m1.5 1.5 9 9m0-9-9 9" />
          </svg>
        </button>
      </div>
    </>
  );
}
