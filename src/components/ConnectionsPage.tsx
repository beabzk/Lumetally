import { ConnectionsTable } from './ConnectionsTable';
import type { AppTraffic, Connection } from '../lib/types';

export function ConnectionsPage({
  connections,
  processes,
  applications,
  connected,
}: {
  connections: Connection[];
  processes: AppTraffic[];
  applications: AppTraffic[];
  connected: boolean;
}) {
  return (
    <>
      <div className="page-caption">
        <h2>Connections</h2>
        <span>
          {connections.length} {connections.length === 1 ? 'connection' : 'connections'} · current snapshot
        </span>
      </div>
      <div className="connections-scroll">
        <ConnectionsTable connections={connections} processes={processes} applications={applications} />
        {!connections.length && (
          <p className="empty-message">
            {connected ? 'No matching connections.' : 'Start monitoring to see current connections.'}
          </p>
        )}
      </div>
    </>
  );
}
