import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import {
  decodePartitionFromKv,
  encodePartitionForKv,
  KV_CHUNK_MAX_CHARS,
  mergeTenantPartitionIntoState,
  partitionDatabaseState,
  readSnapshotsFromDirectory,
  reassembleDatabaseState,
  writeSnapshotsToDirectory,
  type PlatformPartitionSlice,
  type TenantPartitionSlice,
} from '../server/lib/databasePartitions';
import { createSeedDatabase } from '../server/seed';

describe('Lossless Per-Tenant Partitioning, Compressed Snapshots & Transfer Safety', () => {
  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    await store.resetForTests({ empty: false, includeLargeTenants: false });
  });

  it('losslessly partitions and reassembles all 12 tenants (12k+ students) and writes Git-friendly <1MB gzip shards', async () => {
    const { state } = await createSeedDatabase({ empty: false, includeLargeTenants: true });
    expect(state.tenants.length).toBe(12);

    const { platform, tenants } = partitionDatabaseState(state);
    expect(tenants.size).toBe(12);

    const reassembled = reassembleDatabaseState(platform, tenants.values());
    expect(reassembled.tenants.length).toBe(state.tenants.length);
    expect(reassembled.users.length).toBe(state.users.length);
    expect(reassembled.students.length).toBe(state.students.length);
    expect(reassembled.invoices.length).toBe(state.invoices.length);
    expect(reassembled.examResults.length).toBe(state.examResults.length);
    expect(reassembled.timetable.length).toBe(state.timetable.length);
    expect(reassembled.payrollEntries.length).toBe(state.payrollEntries.length);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'elimunest-snap-test-'));
    try {
      const manifest = writeSnapshotsToDirectory(state, tmpDir);
      expect(manifest.tenantCount).toBe(12);
      // Every tenant shard stays well below 1MB compressed for GitHub & Upstash KV safety
      for (const entry of manifest.tenants) {
        expect(entry.compressedBytes).toBeLessThan(1024 * 1024);
      }

      const loaded = readSnapshotsFromDirectory(tmpDir);
      expect(loaded).not.toBeNull();
      expect(loaded!.state.tenants.map((t) => t.id).sort()).toEqual(
        state.tenants.map((t) => t.id).sort()
      );
      expect(loaded!.state.students.length).toBe(state.students.length);
      expect(loaded!.state.examResults.length).toBe(state.examResults.length);
      expect(loaded!.state.timetable.length).toBe(state.timetable.length);

      // Verify KV v2 chunking stays strictly below KV_CHUNK_MAX_CHARS and decodes cleanly
      const horizonSlice = tenants.get('tenant-horizon-coast')!;
      const encoded = encodePartitionForKv(horizonSlice);
      expect(encoded.chunks.length).toBeGreaterThanOrEqual(1);
      for (const chunk of encoded.chunks) {
        expect(chunk.length).toBeLessThanOrEqual(KV_CHUNK_MAX_CHARS);
      }
      const decoded = decodePartitionFromKv<TenantPartitionSlice>(encoded.chunks);
      expect(decoded.tenant.id).toBe('tenant-horizon-coast');
      expect(decoded.students.length).toBe(horizonSlice.students.length);
      expect(decoded.examResults.length).toBe(horizonSlice.examResults.length);

      const encodedPlat = encodePartitionForKv(platform);
      const decodedPlat = decodePartitionFromKv<PlatformPartitionSlice>(encodedPlat.chunks);
      expect(decodedPlat.users.length).toBe(platform.users.length);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('supports compressed .json.gz full export/restore and single-tenant merge without losing other tenants', async () => {
    const devLogin = await request(app).post('/api/auth/login').send({
      email: 'developer@elimunest.platform',
      password: process.env.DEVELOPER_BOOTSTRAP_PASSWORD || 'ElimuDev2026!',
    });
    expect(devLogin.status).toBe(200);
    const token = devLogin.body.token as string;

    // 1. Export compressed full snapshot (.json.gz)
    const gzExportRes = await request(app)
      .get('/api/dev/database/export?format=gz')
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(gzExportRes.status).toBe(200);
    expect(gzExportRes.headers['content-type']).toContain('application/gzip');
    const decompressed = JSON.parse(gunzipSync(gzExportRes.body as Buffer).toString('utf-8'));
    expect(decompressed.state.tenants.length).toBe(3);

    // 2. Export a single portable tenant snapshot (Oakridge) and modify Westfield locally
    const singleTenantRes = await request(app)
      .get('/api/dev/database/export?tenantId=tenant-oakridge')
      .set('Authorization', `Bearer ${token}`);
    expect(singleTenantRes.status).toBe(200);
    expect(singleTenantRes.body.kind).toBe('elimunest-tenant-snapshot');
    expect(singleTenantRes.body.tenantPartition.tenant.id).toBe('tenant-oakridge');

    // Merge-restore the gzipped Oakridge snapshot: Westfield and St. Jude must remain intact
    const singleGz = gzipSync(Buffer.from(JSON.stringify(singleTenantRes.body), 'utf-8'));
    const mergeRes = await request(app)
      .post('/api/dev/database/restore')
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/gzip')
      .send(singleGz);
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.restoredTenants).toBe(1);
    expect(store.listTenants().map((t) => t.id).sort()).toEqual([
      'tenant-oakridge',
      'tenant-stjude',
      'tenant-westfield',
    ]);

    // 3. Verify mergeTenantPartitionIntoState preserves unrelated tenants cleanly
    const current = store.exportDatabaseState().state;
    const oakSlice = store.exportTenantBackup('tenant-oakridge').tenantPartition;
    oakSlice.tenant.name = 'Oakridge Merged Name';
    const merged = mergeTenantPartitionIntoState(current, oakSlice);
    expect(merged.tenants.length).toBe(3);
    expect(merged.tenants.find((t) => t.id === 'tenant-oakridge')?.name).toBe(
      'Oakridge Merged Name'
    );
    expect(merged.tenants.find((t) => t.id === 'tenant-westfield')?.name).toBe(
      'Westfield STEM High'
    );
  });
});
