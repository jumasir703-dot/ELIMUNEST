import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, store } from '../server';

describe('Timetable HTTP routes: day-schedule and subject-constraints', () => {
  let adminToken = '';
  let tenantId = '';

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const cred = devCredentials.find((c) => c.role === 'Admin')!;
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: cred.email, password: cred.password });
    const chg = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ currentPassword: cred.password, newPassword: 'TimetableAdmin2026!' });
    adminToken = chg.body.token;
    tenantId = store.listTenants()[0].id;
  });

  it('saves custom school day structure and bell times via PUT /api/timetable/day-schedule', async () => {
    const customSchedule = [
      { id: 'r1', kind: 'lesson', label: 'Lesson 1', startTime: '08:00', endTime: '08:45' },
      { id: 'r2', kind: 'lesson', label: 'Lesson 2', startTime: '08:45', endTime: '09:30' },
      { id: 'b1', kind: 'break', label: 'Morning Break', startTime: '09:30', endTime: '09:50' },
      { id: 'r3', kind: 'lesson', label: 'Lesson 3', startTime: '09:50', endTime: '10:35' },
      { id: 'r4', kind: 'lesson', label: 'Lesson 4', startTime: '10:35', endTime: '11:20' },
    ];

    const res = await request(app)
      .put('/api/timetable/day-schedule')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-tenant-id', tenantId)
      .send({
        bellSchedule: customSchedule,
        dayOpeningNote: '07:40 – 08:00 Assembly',
        dayClosingNote: '15:30 – 16:30 Games',
      });

    expect(res.status).toBe(200);
    expect(res.body.bellSchedule).toHaveLength(5);
    expect(res.body.bellSchedule.filter((r: { kind: string }) => r.kind === 'lesson').map((r: { period: number }) => r.period)).toEqual([1, 2, 3, 4]);
    expect(res.body.dayOpeningNote).toBe('07:40 – 08:00 Assembly');
    expect(res.body.dayClosingNote).toBe('15:30 – 16:30 Games');

    const ws = await request(app)
      .get(`/api/workspace?tenantId=${encodeURIComponent(tenantId)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ws.status).toBe(200);
    expect(ws.body.tenant.bellSchedule).toHaveLength(5);
    expect(ws.body.tenant.dayOpeningNote).toBe('07:40 – 08:00 Assembly');
  });

  it('saves subject constraints via PUT /api/timetable/subject-constraints without hitting :id route', async () => {
    const res = await request(app)
      .put('/api/timetable/subject-constraints')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-tenant-id', tenantId)
      .send({
        subjectConstraints: [
          {
            subject: 'Mathematics',
            periodsPerWeek: 6,
            allowDouble: true,
            doubleCount: 1,
            maxPerDay: 2,
          },
        ],
        optionalSubjectGroups: [],
      });

    expect(res.status).toBe(200);
    expect(res.body.subjectConstraints).toHaveLength(1);
    expect(res.body.subjectConstraints[0].subject).toBe('Mathematics');
  });
});
