import fs from 'node:fs';
import path from 'node:path';
import {
  readSnapshotsFromDirectory,
  writeSnapshotsToDirectory,
} from '../server/lib/databasePartitions.ts';
import type { DatabaseState } from '../server/seed.ts';

const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const sourceFile = path.join(dataDir, 'elimunest-db.json');
const snapshotDir = process.env.ELIMUNEST_SNAPSHOT_DIR
  ? path.resolve(process.env.ELIMUNEST_SNAPSHOT_DIR)
  : path.resolve(process.cwd(), 'seed-snapshots');

if (!fs.existsSync(sourceFile)) {
  console.error(`Source database not found at ${sourceFile}`);
  process.exit(1);
}

const raw = fs.readFileSync(sourceFile, 'utf-8');
const state = JSON.parse(raw) as DatabaseState;
if (!state || !Array.isArray(state.tenants) || state.tenants.length === 0) {
  console.error(`Source database at ${sourceFile} has no tenants.`);
  process.exit(1);
}

const manifest = writeSnapshotsToDirectory(state, snapshotDir);
const roundTrip = readSnapshotsFromDirectory(snapshotDir);
if (!roundTrip) {
  console.error('Failed to read back written snapshots for verification.');
  process.exit(1);
}

const checks: Array<[string, number, number]> = [
  ['tenants', state.tenants.length, roundTrip.state.tenants.length],
  ['users', (state.users || []).length, (roundTrip.state.users || []).length],
  ['students', (state.students || []).length, (roundTrip.state.students || []).length],
  ['invoices', (state.invoices || []).length, (roundTrip.state.invoices || []).length],
  ['examResults', (state.examResults || []).length, (roundTrip.state.examResults || []).length],
  ['timetable', (state.timetable || []).length, (roundTrip.state.timetable || []).length],
  ['payrollEntries', (state.payrollEntries || []).length, (roundTrip.state.payrollEntries || []).length],
];

for (const [label, expected, actual] of checks) {
  if (expected !== actual) {
    console.error(`Lossless verification failed for ${label}: expected ${expected}, got ${actual}`);
    process.exit(1);
  }
}

const totalCompressedBytes =
  manifest.platformCompressedBytes +
  manifest.tenants.reduce((acc, t) => acc + t.compressedBytes, 0);

console.log(
  `[elimuNest] Exported & verified ${manifest.tenantCount} tenant partitions to ${snapshotDir} (${(
    totalCompressedBytes /
    (1024 * 1024)
  ).toFixed(2)} MB compressed total):`
);
for (const entry of manifest.tenants) {
  console.log(
    `  - ${entry.id.padEnd(26)} | ${entry.name.padEnd(30)} | ${entry.counts.students} students | ${(
      entry.compressedBytes / 1024
    ).toFixed(1)} KB`
  );
}
