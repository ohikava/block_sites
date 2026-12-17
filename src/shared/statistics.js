// SQLite is stored as a portable database image in the same atomic record as the timer.
export function decodeDatabase(encoded) {
  return encoded ? Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0)) : undefined;
}

export function encodeDatabase(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

export function openStatistics(SQL, encoded) {
  const db = new SQL.Database(decodeDatabase(encoded));
  db.run(`CREATE TABLE IF NOT EXISTS work_starts (
    id TEXT PRIMARY KEY,
    started_at_ms INTEGER NOT NULL,
    local_date TEXT NOT NULL
  ); CREATE INDEX IF NOT EXISTS work_starts_date ON work_starts(local_date);`);
  return db;
}

export function recordWorkStart(SQL, record, { id, startedAtMs, dateKey }) {
  const db = openStatistics(SQL, record.statisticsDatabase);
  try {
    db.run('INSERT OR IGNORE INTO work_starts (id, started_at_ms, local_date) VALUES (?, ?, ?)', [id, startedAtMs, dateKey]);
    return { ...record, statisticsDatabase: encodeDatabase(db.export()) };
  } finally { db.close(); }
}

export function readStatistics(SQL, record) {
  const db = openStatistics(SQL, record.statisticsDatabase);
  try {
    const result = db.exec('SELECT local_date, COUNT(*) FROM work_starts GROUP BY local_date ORDER BY local_date');
    return { days: (result[0]?.values ?? []).map(([date, count]) => ({ date, count })) };
  } finally { db.close(); }
}
