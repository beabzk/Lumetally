use crate::{
    dns::normalize as normalize_dns, AppTraffic, DnsObservation, FlowTraffic, Frame, HistoryPoint,
};
use anyhow::{ensure, Result};
use rusqlite::{params, params_from_iter, types::Value, Connection, OpenFlags, OptionalExtension};
use std::{path::Path, time::Duration};

pub struct HistoryStore {
    db: Connection,
}

fn sql(value: u64) -> Result<i64> {
    Ok(i64::try_from(value)?)
}
fn unsigned(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<u64> {
    let value: i64 = row.get(index)?;
    u64::try_from(value).map_err(|_| rusqlite::Error::IntegralValueOutOfRange(index, value))
}

impl HistoryStore {
    pub fn flow_usage(&self, since: u64, until: u64) -> Result<Vec<FlowTraffic>> {
        let mut stmt = self.db.prepare("SELECT c.flow,c.app,c.pid,c.name,c.path,c.ip,c.port,c.protocol,SUM(s.upload),SUM(s.download)
            FROM flow_samples s JOIN flow_counters c ON c.session=s.session AND c.flow=s.flow
            JOIN frames f ON f.session=s.session AND f.sequence=s.sequence
            WHERE f.timestamp>=?1 AND f.timestamp<=?2
            GROUP BY COALESCE(c.path,c.app),c.ip,c.port,c.protocol ORDER BY SUM(s.upload)+SUM(s.download) DESC")?;
        let rows = stmt
            .query_map(params![sql(since)?, sql(until)?], |r| {
                Ok(FlowTraffic {
                    id: r.get(0)?,
                    app: AppTraffic {
                        id: r.get(1)?,
                        pid: r.get(2)?,
                        name: r.get(3)?,
                        path: r.get(4)?,
                        ..Default::default()
                    },
                    remote_ip: r.get(5)?,
                    remote_port: r.get(6)?,
                    protocol: r.get(7)?,
                    upload_bytes: unsigned(r, 8)?,
                    download_bytes: unsigned(r, 9)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }
    pub fn memory() -> Result<Self> {
        Self::initialize(Connection::open_in_memory()?)
    }
    pub fn open(path: &Path) -> Result<Self> {
        Self::initialize(Connection::open(path)?)
    }

    /// Separate readers use WAL snapshots, so long history queries do not hold
    /// the collector's persistence mutex or create/migrate the database.
    pub fn open_read_only(path: &Path) -> Result<Self> {
        let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        db.busy_timeout(Duration::from_secs(3))?;
        Ok(Self { db })
    }

    pub fn snapshot<T>(&self, read: impl FnOnce(&Self) -> Result<T>) -> Result<T> {
        let transaction = self.db.unchecked_transaction()?;
        let result = read(self)?;
        transaction.commit()?;
        Ok(result)
    }

    pub fn earliest_timestamp(&self) -> Result<Option<u64>> {
        let timestamp: Option<i64> =
            self.db
                .query_row("SELECT MIN(timestamp) FROM frames", [], |row| row.get(0))?;
        Ok(timestamp.map(u64::try_from).transpose()?)
    }

    fn initialize(db: Connection) -> Result<Self> {
        db.busy_timeout(Duration::from_secs(3))?;
        db.execute_batch("
            PRAGMA journal_mode=WAL;
            PRAGMA foreign_keys=ON;
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY, sequence INTEGER NOT NULL, timestamp INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS baselines (
                session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                app TEXT NOT NULL, upload INTEGER NOT NULL, download INTEGER NOT NULL,
                PRIMARY KEY(session, app)
            );
            CREATE TABLE IF NOT EXISTS frames (
                session TEXT NOT NULL, sequence INTEGER NOT NULL, timestamp INTEGER NOT NULL,
                duration INTEGER NOT NULL, upload INTEGER NOT NULL, download INTEGER NOT NULL,
                PRIMARY KEY(session, sequence)
            );
            CREATE INDEX IF NOT EXISTS frames_time ON frames(timestamp);
            CREATE TABLE IF NOT EXISTS samples (
                session TEXT NOT NULL, sequence INTEGER NOT NULL, app TEXT NOT NULL,
                name TEXT NOT NULL, path TEXT, pid INTEGER NOT NULL,
                upload INTEGER NOT NULL, download INTEGER NOT NULL,
                PRIMARY KEY(session, sequence, app),
                FOREIGN KEY(session, sequence) REFERENCES frames(session, sequence) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS flow_counters (
                session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                flow TEXT NOT NULL, app TEXT NOT NULL, pid INTEGER NOT NULL, name TEXT NOT NULL, path TEXT,
                ip TEXT NOT NULL, port INTEGER NOT NULL, protocol TEXT NOT NULL,
                upload INTEGER NOT NULL, download INTEGER NOT NULL, PRIMARY KEY(session,flow)
            );
            CREATE TABLE IF NOT EXISTS flow_samples (
                session TEXT NOT NULL, sequence INTEGER NOT NULL, flow TEXT NOT NULL,
                upload INTEGER NOT NULL, download INTEGER NOT NULL, PRIMARY KEY(session,sequence,flow),
                FOREIGN KEY(session,sequence) REFERENCES frames(session,sequence) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS dns_observations (
                session TEXT NOT NULL, hostname TEXT NOT NULL, address TEXT NOT NULL,
                timestamp INTEGER NOT NULL,
                PRIMARY KEY(session, hostname, address)
            );
            CREATE INDEX IF NOT EXISTS dns_observations_address ON dns_observations(address, timestamp);
            INSERT OR IGNORE INTO settings VALUES ('retention_days', 7);
        ")?;
        Ok(Self { db })
    }

    /// Cumulative counters and their checkpoint commit together: a retry or UI
    /// restart cannot double-count a frame or lose its delta baseline.
    pub fn record(&mut self, frame: &Frame) -> Result<()> {
        let tx = self.db.transaction()?;
        let previous: Option<(u64, u64)> = tx
            .query_row(
                "SELECT sequence,timestamp FROM sessions WHERE id=?1",
                [&frame.session_id],
                |r| Ok((unsigned(r, 0)?, unsigned(r, 1)?)),
            )
            .optional()?;
        if previous.is_some_and(|(sequence, _)| sequence >= frame.sequence) {
            return Ok(());
        }
        let duration = previous.map_or(1_000, |(_, time)| {
            frame.timestamp.saturating_sub(time).max(1)
        });
        tx.execute("INSERT INTO sessions VALUES (?1,?2,?3) ON CONFLICT(id) DO UPDATE SET sequence=excluded.sequence,timestamp=excluded.timestamp",
            params![frame.session_id, sql(frame.sequence)?, sql(frame.timestamp)?])?;
        tx.execute(
            "INSERT INTO frames VALUES (?1,?2,?3,?4,0,0)",
            params![
                frame.session_id,
                sql(frame.sequence)?,
                sql(frame.timestamp)?,
                sql(duration)?
            ],
        )?;
        let (mut upload, mut download) = (0u64, 0u64);
        for app in &frame.apps {
            let baseline: (u64, u64) = tx
                .query_row(
                    "SELECT upload,download FROM baselines WHERE session=?1 AND app=?2",
                    params![frame.session_id, app.id],
                    |r| Ok((unsigned(r, 0)?, unsigned(r, 1)?)),
                )
                .optional()?
                .unwrap_or_default();
            let up = app.upload_bytes.saturating_sub(baseline.0);
            let down = app.download_bytes.saturating_sub(baseline.1);
            upload = upload.saturating_add(up);
            download = download.saturating_add(down);
            if up > 0 || down > 0 {
                tx.execute(
                    "INSERT INTO samples VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
                    params![
                        frame.session_id,
                        sql(frame.sequence)?,
                        app.id,
                        app.name,
                        app.path,
                        app.pid,
                        sql(up)?,
                        sql(down)?
                    ],
                )?;
            }
            tx.execute("INSERT INTO baselines VALUES (?1,?2,?3,?4) ON CONFLICT(session,app) DO UPDATE SET upload=excluded.upload,download=excluded.download",
                params![frame.session_id, app.id, sql(app.upload_bytes)?, sql(app.download_bytes)?])?;
        }
        tx.execute(
            "UPDATE frames SET upload=?1,download=?2 WHERE session=?3 AND sequence=?4",
            params![
                sql(upload)?,
                sql(download)?,
                frame.session_id,
                sql(frame.sequence)?
            ],
        )?;
        for flow in &frame.flows {
            let baseline = tx
                .query_row(
                    "SELECT upload,download FROM flow_counters WHERE session=?1 AND flow=?2",
                    params![frame.session_id, flow.id],
                    |r| Ok((unsigned(r, 0)?, unsigned(r, 1)?)),
                )
                .optional()?
                .unwrap_or((0, 0));
            let up = flow.upload_bytes.saturating_sub(baseline.0);
            let down = flow.download_bytes.saturating_sub(baseline.1);
            tx.execute("INSERT INTO flow_counters VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
                ON CONFLICT(session,flow) DO UPDATE SET upload=excluded.upload,download=excluded.download",
                params![frame.session_id, flow.id, flow.app.id, flow.app.pid, flow.app.name, flow.app.path, flow.remote_ip, flow.remote_port, flow.protocol, sql(flow.upload_bytes)?,sql(flow.download_bytes)?])?;
            if up > 0 || down > 0 {
                tx.execute(
                    "INSERT INTO flow_samples VALUES (?1,?2,?3,?4,?5)",
                    params![
                        frame.session_id,
                        sql(frame.sequence)?,
                        flow.id,
                        sql(up)?,
                        sql(down)?
                    ],
                )?;
            }
        }
        // Observed DNS answers are metadata only: they never alter byte totals
        // or flow attribution. The collector repeats its live cache in every
        // frame, so one row per session/name/address retains the newest timestamp
        // instead of storing a copy per frame.
        for observation in &frame.dns {
            if let Some(observation) = normalize_dns(observation) {
                tx.execute(
                    "INSERT INTO dns_observations VALUES (?1,?2,?3,?4)
                     ON CONFLICT(session,hostname,address) DO UPDATE SET
                         timestamp=MAX(timestamp,excluded.timestamp)",
                    params![
                        frame.session_id,
                        observation.hostname,
                        observation.address,
                        sql(observation.timestamp)?
                    ],
                )?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Latest observed DNS hostnames for each requested address, never using an
    /// observation newer than the selected interval end.
    pub fn dns_observations_for(
        &self,
        addresses: &[String],
        until: u64,
    ) -> Result<Vec<DnsObservation>> {
        let mut rows = Vec::new();
        // Keep each statement well below SQLite's bind-variable limit even when
        // a selected interval contains thousands of distinct endpoints.
        for addresses in addresses.chunks(500) {
            let placeholders = std::iter::repeat_n("?", addresses.len())
                .collect::<Vec<_>>()
                .join(",");
            let query = format!(
                "SELECT DISTINCT d.timestamp,d.hostname,d.address
                 FROM dns_observations d
                 JOIN (
                     SELECT address,MAX(timestamp) latest FROM dns_observations
                     WHERE address IN ({placeholders}) AND timestamp<=?
                     GROUP BY address
                 ) m ON d.address=m.address AND d.timestamp=m.latest
                 ORDER BY d.address,d.hostname"
            );
            let mut values = addresses
                .iter()
                .map(|address| Value::Text(address.clone()))
                .collect::<Vec<_>>();
            values.push(Value::Integer(sql(until)?));
            let mut stmt = self.db.prepare(&query)?;
            rows.extend(
                stmt.query_map(params_from_iter(values), |row| {
                    Ok(DnsObservation {
                        timestamp: unsigned(row, 0)?,
                        hostname: row.get(1)?,
                        address: row.get(2)?,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?,
            );
        }
        Ok(rows)
    }

    pub fn points(&self, since: u64, bucket_ms: u64) -> Result<Vec<HistoryPoint>> {
        self.points_between(since, i64::MAX as u64, bucket_ms)
    }

    pub fn points_between(
        &self,
        since: u64,
        until: u64,
        bucket_ms: u64,
    ) -> Result<Vec<HistoryPoint>> {
        ensure!(
            (1_000..=86_400_000).contains(&bucket_ms),
            "Invalid history bucket size"
        );
        let mut stmt = self.db.prepare(
            "SELECT (timestamp/?2)*?2, SUM(upload), SUM(download), SUM(duration)
             FROM frames WHERE timestamp>=?1 AND timestamp<=?3 GROUP BY timestamp/?2 ORDER BY timestamp/?2",
        )?;
        let rows = stmt
            .query_map(params![sql(since)?, sql(bucket_ms)?, sql(until)?], |r| {
                Ok(HistoryPoint {
                    timestamp: unsigned(r, 0)?,
                    upload_bytes: unsigned(r, 1)?,
                    download_bytes: unsigned(r, 2)?,
                    duration_ms: unsigned(r, 3)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn applications(&self, since: u64) -> Result<Vec<AppTraffic>> {
        self.applications_between(since, i64::MAX as u64)
    }

    /// Project stored endpoint deltas without changing capture or checkpoints.
    /// Frames supply elapsed duration once, even when several endpoints match.
    /// Application deltas lacking endpoints remain explicit unclassified traffic.
    pub fn filtered_points_between(
        &self,
        since: u64,
        until: u64,
        bucket_ms: u64,
        matches: impl Fn(&FlowTraffic) -> bool,
    ) -> Result<Vec<HistoryPoint>> {
        let mut points = self.points_between(since, until, bucket_ms)?;
        for point in &mut points {
            point.upload_bytes = 0;
            point.download_bytes = 0;
        }
        let mut stmt = self.db.prepare(
            "WITH selected_frames AS (
                SELECT session,sequence,timestamp FROM frames WHERE timestamp>=?1 AND timestamp<=?2
             ), endpoint_totals AS (
                SELECT s.session,s.sequence,c.app,SUM(s.upload) upload,SUM(s.download) download
                FROM flow_samples s JOIN selected_frames f USING(session,sequence)
                JOIN flow_counters c ON c.session=s.session AND c.flow=s.flow
                GROUP BY s.session,s.sequence,c.app
             ), contributions AS (
                SELECT f.timestamp,c.app,c.pid,c.name,c.path,c.ip,c.port,c.protocol,s.upload,s.download
                FROM flow_samples s JOIN selected_frames f USING(session,sequence)
                JOIN flow_counters c ON c.session=s.session AND c.flow=s.flow
                UNION ALL
                SELECT f.timestamp,s.app,s.pid,s.name,s.path,'Unclassified traffic',0,'Unknown',
                    MAX(0,s.upload-COALESCE(e.upload,0)),MAX(0,s.download-COALESCE(e.download,0))
                FROM samples s JOIN selected_frames f USING(session,sequence)
                LEFT JOIN endpoint_totals e ON e.session=s.session AND e.sequence=s.sequence AND e.app=s.app
             )
             SELECT (timestamp/?3)*?3,app,pid,name,path,ip,port,protocol,SUM(upload),SUM(download)
             FROM contributions GROUP BY timestamp/?3,COALESCE(path,app) COLLATE NOCASE,ip,port,protocol",
        )?;
        let rows = stmt.query_map(params![sql(since)?, sql(until)?, sql(bucket_ms)?], |r| {
            Ok((
                unsigned(r, 0)?,
                FlowTraffic {
                    app: AppTraffic {
                        id: r.get(1)?,
                        pid: r.get(2)?,
                        name: r.get(3)?,
                        path: r.get(4)?,
                        ..Default::default()
                    },
                    remote_ip: r.get(5)?,
                    remote_port: r.get(6)?,
                    protocol: r.get(7)?,
                    upload_bytes: unsigned(r, 8)?,
                    download_bytes: unsigned(r, 9)?,
                    ..Default::default()
                },
            ))
        })?;
        for row in rows {
            let (timestamp, flow) = row?;
            if matches(&flow) {
                if let Ok(index) = points.binary_search_by_key(&timestamp, |point| point.timestamp)
                {
                    points[index].upload_bytes =
                        points[index].upload_bytes.saturating_add(flow.upload_bytes);
                    points[index].download_bytes = points[index]
                        .download_bytes
                        .saturating_add(flow.download_bytes);
                }
            }
        }
        Ok(points)
    }

    pub fn applications_between(&self, since: u64, until: u64) -> Result<Vec<AppTraffic>> {
        let mut stmt = self.db.prepare(
            "SELECT s.app,s.pid,s.name,s.path,SUM(s.upload),SUM(s.download)
             FROM samples s JOIN frames f USING(session,sequence) WHERE f.timestamp>=?1 AND f.timestamp<=?2
             GROUP BY COALESCE(s.path,s.app) COLLATE NOCASE ORDER BY SUM(s.upload)+SUM(s.download) DESC",
        )?;
        let rows = stmt
            .query_map(params![sql(since)?, sql(until)?], |r| {
                Ok(AppTraffic {
                    id: r.get(0)?,
                    pid: r.get(1)?,
                    name: r.get(2)?,
                    path: r.get(3)?,
                    upload_bytes: unsigned(r, 4)?,
                    download_bytes: unsigned(r, 5)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn prune(&mut self, before: u64) -> Result<()> {
        self.db
            .execute("DELETE FROM frames WHERE timestamp<?1", [sql(before)?])?;
        self.db.execute(
            "DELETE FROM dns_observations WHERE timestamp<?1",
            [sql(before)?],
        )?;
        Ok(())
    }

    pub fn retention_days(&self) -> Result<u32> {
        Ok(self.db.query_row(
            "SELECT value FROM settings WHERE key='retention_days'",
            [],
            |r| r.get(0),
        )?)
    }

    pub fn set_retention_days(&self, days: u32) -> Result<()> {
        ensure!(
            [1, 7, 30, 90].contains(&days),
            "Retention must be 1, 7, 30, or 90 days"
        );
        self.db.execute(
            "UPDATE settings SET value=?1 WHERE key='retention_days'",
            [days],
        )?;
        Ok(())
    }
}
