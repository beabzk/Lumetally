import type { Page } from '@playwright/test';

// Only the native IPC boundary is substituted. Components, layout and interactions
// are the production frontend; this data is never included in the application.
export async function withCollector(page: Page, label = 'main') {
  await page.addInitScript(
    ({ label }) => {
      type Handler = (event: { event: string; id: number; payload: unknown }) => void;
      const callbacks = new Map<number, Handler>();
      const listeners = new Map<number, { event: string; handler: number }>();
      let nextId = 1;
      const root = window as unknown as {
        isTauri: boolean;
        __requests: Record<string, unknown>[];
        __desktopRequests: { command: string; args: Record<string, unknown> }[];
        __connected: boolean;
        __captureStatus: string;
        __captureRevision: number;
        __exportResult: string | null;
        __notification: unknown;
        __systemTextScale: number;
        __menuChoice: string | null;
        __menuRequests: {
          token: string;
          items: {
            id?: string;
            label?: string;
            type?: string;
            enabled?: boolean;
            checked?: boolean;
            name?: string;
            accelerator?: string;
          }[];
          x: number;
          y: number;
        }[];
        __emit: (event: string, payload: unknown) => void;
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: (event: string, id: number) => void };
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: string }; currentWebview: { label: string } };
          transformCallback: (callback: Handler) => number;
          unregisterCallback: (id: number) => void;
          invoke: (command: string, args: Record<string, unknown>) => Promise<unknown>;
        };
      };
      root.isTauri = true;
      root.__requests = [];
      root.__desktopRequests = [];
      root.__connected = true;
      root.__captureStatus = 'running';
      root.__captureRevision = 1;
      root.__exportResult = 'C:\\Exports\\lumetally.csv';
      root.__notification = null;
      root.__systemTextScale = 1;
      root.__menuChoice = null;
      root.__menuRequests = [];
      root.__emit = (event, payload) => {
        for (const [id, listener] of listeners) {
          if (listener.event === event) callbacks.get(listener.handler)?.({ event, id, payload });
        }
      };
      root.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (_, id) => listeners.delete(id) };
      let retentionDays = 7;
      let maximized = false;
      let lastCapture = '';
      function captureState() {
        const signature = `${root.__captureStatus}:${root.__connected}`;
        if (signature !== lastCapture) {
          lastCapture = signature;
          root.__captureRevision++;
        }
        return {
          connected: root.__connected,
          captureStatus: root.__captureStatus,
          captureRevision: root.__captureRevision,
        };
      }
      // All names, hosts and addresses below are synthetic test fixtures.
      const names = [
        'Atlas Browser',
        'Nimbus Player',
        'Cloud Sync',
        'Host Process for Windows Services',
        'Code Editor',
        'Snap Studio',
        'Runtime Host',
        'Drive Client',
        'Web Browser',
        'Chat Messenger',
        'Script Runtime',
        'File Manager',
      ];
      const executables = [
        'atlas.exe',
        'nimbus.exe',
        'cloudsync.exe',
        'svchost.exe',
        'editor.exe',
        'snapstudio.exe',
        'webviewhost.exe',
        'driveclient.exe',
        'browser.exe',
        'chat.exe',
        'runtime.exe',
        'filemgr.exe',
      ];
      const apps = names.map((name, i) => ({
        id: `${100 + i}:1`,
        pid: 100 + i,
        name: executables[i],
        path: `C:\\Apps\\${executables[i]}`,
        publisher: i < 2 ? 'Example Software' : 'Example Corporation',
        version: '1.2.3',
        description: name,
        downloadBytes: Math.round(47_000_000 / (i + 1) ** 2),
        uploadBytes: Math.round(600_000 / (i + 1)),
      }));
      const hosts = [
        'media-01.example.test',
        'music.example.test',
        'blob.storage.example.test',
        'cdn-node.example.test',
        'api.example.test',
        'gateway.example.test',
        'edge.example.test',
        'dns.example.test',
        'images.example.test',
        'static.example.test',
        'video.example.test',
        'files.example.test',
      ];
      const codes = ['FR', 'US', 'DE', 'GB', 'US', 'NL', 'CA', 'SE', 'SG', 'IT', 'JP', 'IE'];
      const flows = apps.map((app, i) => ({
        id: `f${i}`,
        app,
        remoteIp: `198.51.100.${i + 1}`,
        remotePort: 443,
        protocol: 'TCP',
        hostname: hosts[i],
        country: codes[i],
        local: false,
        service: i === 1 ? 'Other' : i === 7 ? 'Domain Name System (DNS)' : 'HTTPS',
        uploadBytes: app.uploadBytes,
        downloadBytes: app.downloadBytes,
      }));
      root.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label }, currentWebview: { label } },
        transformCallback: (callback) => {
          const id = nextId++;
          callbacks.set(id, callback);
          return id;
        },
        unregisterCallback: (id) => {
          callbacks.delete(id);
        },
        invoke: async (command, args = {}) => {
          if (command === 'plugin:event|listen') {
            const id = nextId++;
            listeners.set(id, { event: String(args.event), handler: Number(args.handler) });
            return id;
          }
          if (command === 'plugin:event|unlisten') {
            listeners.delete(Number(args.eventId));
            return;
          }
          if (command === 'get_app_icon') return null;
          if (command === 'window_backdrop') return false;
          if (command === 'system_text_scale') return root.__systemTextScale;
          if (command === 'popup_menu') {
            const request = {
              token: String(args.token),
              items: (args.items ?? []) as {
                id?: string;
                label?: string;
                type?: string;
                enabled?: boolean;
                checked?: boolean;
                name?: string;
                accelerator?: string;
              }[],
              x: Number(args.x),
              y: Number(args.y),
            };
            root.__menuRequests.push(request);
            const choice = root.__menuChoice;
            root.__menuChoice = null;
            return typeof choice === 'string' && request.items.some((item) => item.id === choice) ? choice : null;
          }
          if (command === 'get_capture_state') return captureState();
          if (command === 'set_retention') {
            retentionDays = Number(args.days);
            return;
          }
          if (command === 'export_history') {
            root.__requests.push({ command, ...args });
            return root.__exportResult;
          }
          if (
            command.startsWith('plugin:window|') ||
            [
              'set_window_controls',
              'set_close_to_tray',
              'open_database_folder',
              'set_ui_scale',
              'notification_ready',
              'dismiss_notification',
              'notification_action',
              'report_desktop_error',
            ].includes(command)
          ) {
            root.__desktopRequests.push({ command, args });
            if (command === 'plugin:window|is_maximized') return maximized;
            if (command === 'plugin:window|toggle_maximize') {
              maximized = !maximized;
              root.__emit('tauri://resize', { width: 1440, height: 1000 });
            }
            if (command === 'notification_ready') return root.__notification;
            if (command === 'dismiss_notification') {
              root.__notification = null;
              root.__emit('lumetally://notification', null);
            }
            return;
          }
          if (command === 'start_collector' || command === 'stop_collector') {
            root.__desktopRequests.push({ command, args });
            root.__connected = false;
            root.__captureStatus = command === 'start_collector' ? 'starting' : 'stopped';
            root.__emit('lumetally://capture', captureState());
            return;
          }
          if (command === 'get_dashboard') {
            root.__requests.push(args);
            const now = Number(args.endTime ?? Date.now());
            const specs: Record<string, [number, number]> = {
              five: [300_000, 1000],
              three: [10_800_000, 30_000],
              day: [86_400_000, 600_000],
              week: [604_800_000, 3_600_000],
              month: [2_592_000_000, 3_600_000],
            };
            const [duration, bucketMs] = specs[String(args.range)] ?? [300_000, 1000];
            const windowStart = Number(args.startTime ?? now - duration);
            const selectedStart = Number(args.since ?? windowStart),
              selectedEnd = Number(args.until ?? now);
            const filter = args.filters as { app?: string; direction?: string; network?: string } | undefined;
            const phase = filter?.app?.includes('atlas') ? 1 : filter?.app?.includes('nimbus') ? 2 : 0;
            const history = Array.from({ length: 300 }, (_, i) => ({
              timestamp: windowStart + ((now - windowStart) * i) / 300,
              durationMs: bucketMs,
              downloadBytes:
                filter?.direction === 'outgoing' || filter?.network === 'lan'
                  ? 0
                  : Math.max(0, Math.sin(i / 12 + phase)) * 180_000,
              uploadBytes:
                filter?.direction === 'incoming' || filter?.network === 'lan'
                  ? 0
                  : Math.max(0, Math.sin(i / 15 + phase)) * 9000,
            }));
            return {
              ...captureState(),
              retentionDays,
              databasePath: 'C:\\Test\\traffic.db',
              error: null,
              applications: apps,
              flows,
              windowStart,
              windowEnd: now,
              selectedStart,
              selectedEnd,
              bucketMs,
              selectedBucketMs: bucketMs,
              frame: {
                sessionId: 'fixture',
                sequence: 1,
                timestamp: now,
                apps,
                flows,
                droppedEvents: 0,
                lostBuffers: 0,
                parseErrors: 0,
                lossStatsAvailable: true,
                unattributedBytes: 0,
                connections: [
                  {
                    appId: '100:1',
                    protocol: 'TCP',
                    localAddress: '192.0.2.10:50000',
                    remoteAddress: '198.51.100.1:443',
                    state: 'Established',
                    lastSeen: now,
                  },
                ],
              },
              history,
              selectedHistory: history.filter(
                (point) => point.timestamp >= selectedStart && point.timestamp <= selectedEnd,
              ),
            };
          }
          throw new Error(`Unexpected test IPC: ${command}`);
        },
      };
    },
    { label },
  );
}
