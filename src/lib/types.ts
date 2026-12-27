export interface AppTraffic {
  id: string;
  pid: number;
  name: string;
  path: string | null;
  uploadBytes: number;
  downloadBytes: number;
  publisher?: string | null;
  version?: string | null;
  description?: string | null;
  productName?: string | null;
}

export interface Connection {
  appId: string;
  protocol: string;
  localAddress: string;
  remoteAddress: string;
  lastSeen: number;
  state: string;
}

export interface Frame {
  flows?: Flow[];
  dns?: { timestamp: number; hostname: string; address: string }[];
  sessionId: string;
  sequence: number;
  timestamp: number;
  apps: AppTraffic[];
  connections: Connection[];
  droppedEvents: number;
  parseErrors: number;
  unattributedBytes: number;
  lossStatsAvailable: boolean;
  lostBuffers: number;
}

export interface HistoryPoint {
  timestamp: number;
  uploadBytes: number;
  downloadBytes: number;
  durationMs: number;
}

export type CaptureStatus = 'stopped' | 'starting' | 'running' | 'stopping' | 'error';
export interface CaptureState {
  connected: boolean;
  captureStatus: CaptureStatus;
  captureRevision: number;
}

export interface Dashboard extends CaptureState {
  flows: Flow[];
  windowStart: number;
  windowEnd: number;
  frame: Frame | null;
  history: HistoryPoint[];
  selectedHistory: HistoryPoint[];
  selectedStart: number;
  selectedEnd: number;
  bucketMs: number;
  selectedBucketMs: number;
  applications: AppTraffic[];
  retentionDays: number;
  databasePath: string;
  error: string | null;
}

export type CalendarRange = 'calendarDay' | 'calendarWeek' | 'calendarMonth';
export type Range =
  | 'live'
  | 'five'
  | 'hour'
  | 'three'
  | 'day'
  | 'week'
  | 'month'
  | CalendarRange
  | 'unlimited'
  | 'custom';
export interface TimeWindow {
  start: number;
  end: number;
}
export type Page = 'monitor' | 'connections' | 'history' | 'settings';
export type UsageView = 'usage' | 'graph';
export interface Rates {
  upload: number;
  download: number;
}
export interface AppGroup extends AppTraffic {
  members: string[];
  pids: number[];
  rates: Rates;
}
export interface Flow {
  id: string;
  app: AppTraffic;
  remoteIp: string;
  remotePort: number;
  protocol: string;
  uploadBytes: number;
  downloadBytes: number;
  hostname: string | null;
  hostnames?: string[];
  hostnameSource?: 'dns' | 'ptr' | 'local' | null;
  country: string | null;
  local: boolean;
  service: string;
}
export interface TimeSelection {
  since: number;
  until: number;
  anchor: number;
}
