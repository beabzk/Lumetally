import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { AlertCircle, Check, FolderOpen, Info, X } from 'lucide-react';
import { desktop } from './lib/desktop';

interface DesktopNotification {
  id: number;
  title: string;
  body: string;
  tone: 'info' | 'success' | 'error';
  actionLabel: string | null;
}

async function notificationCommand(command: 'dismiss_notification' | 'notification_action', id: number) {
  await invoke(command, { id }).catch((error) => console.warn('Notification action failed:', error));
}

export default function Notification() {
  const [notice, setNotice] = useState<DesktopNotification | null>(null);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    let eventRevision = 0;
    void listen<DesktopNotification | null>('lumetally://notification', (event) => {
      eventRevision++;
      if (!cancelled) setNotice(event.payload);
    })
      .then(async (remove) => {
        if (cancelled) {
          remove();
          return;
        }
        unlisten = remove;
        const revision = eventRevision;
        const current = await invoke<DesktopNotification | null>('notification_ready');
        if (!cancelled && revision === eventRevision) setNotice(current);
      })
      .catch((error) => {
        if (!cancelled) console.warn('Notification subscription failed:', error);
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const noticeId = notice?.id;
  useEffect(() => {
    if (noticeId === undefined) return;
    const id = noticeId;
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        void notificationCommand('dismiss_notification', id);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [noticeId]);

  if (!notice) return null;
  const ToneIcon = notice.tone === 'success' ? Check : notice.tone === 'error' ? AlertCircle : Info;
  return (
    <section
      key={notice.id}
      className={`notification-card ${notice.tone}`}
      role={notice.tone === 'error' ? 'alert' : 'status'}
      aria-atomic="true"
    >
      <header className="notification-brand">
        <svg className="notification-mark" width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
          <path d="M3 17h6l4-10 6 19 4-9h6" />
          <circle cx="28" cy="17" r="1.5" />
        </svg>
        <div>
          <strong>Lumetally</strong>
          <span>YOUR NETWORK, IN FOCUS</span>
        </div>
        <button
          className="notification-dismiss"
          aria-label="Dismiss notification"
          title="Dismiss"
          onClick={() => void notificationCommand('dismiss_notification', notice.id)}
        >
          <X size={14} />
        </button>
      </header>
      <div className="notification-message">
        <span className="notification-tone">
          <ToneIcon size={15} />
        </span>
        <div>
          <h1>{notice.title}</h1>
          <p title={notice.body}>{notice.body}</p>
        </div>
      </div>
      {notice.actionLabel && (
        <footer>
          <button
            className="notification-action"
            onClick={() => void notificationCommand('notification_action', notice.id)}
          >
            <FolderOpen size={13} />
            {notice.actionLabel}
          </button>
        </footer>
      )}
    </section>
  );
}
