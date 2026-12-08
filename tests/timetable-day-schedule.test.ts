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

  it('solves timetable for only a single selected stream via POST /api/timetable/solve cohorts filter', async () => {
    const buildRes = await request(app)
      .post('/api/timetable/lessons/build')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-tenant-id', tenantId)
      .send({ grades: ['Grade 7'], replace: true });
    expect(buildRes.status).toBe(200);

    const beforeWs = await request(app)
      .get(`/api/workspace?tenantId=${encodeURIComponent(tenantId)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    const g7bLessons = (beforeWs.body.tenant.timetableLessons || []).filter(
      (l: { grade: string; section: string }) => l.grade === 'Grade 7' && l.section === 'B'
    );
    const g7bBeforeSlots = (beforeWs.body.timetable || [])
      .filter((s: { grade: string; section: string }) => s.grade === 'Grade 7' && s.section === 'B')
      .map((s: { id: string }) => s.id)
      .sort();

    // Ensure Grade 7 Stream B exists in lessons so our test proves it wasn't touched when solving only Stream A
    expect(g7bLessons.length).toBeGreaterThan(0);

    const solveRes = await request(app)
      .post('/api/timetable/solve')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-tenant-id', tenantId)
      .send({ cohorts: [{ grade: 'Grade 7', section: 'A' }], assignRooms: false, seed: 42 });

    expect(solveRes.status).toBe(200);
    expect(solveRes.body.placedPeriods).toBeGreaterThan(0);

    const afterWs = await request(app)
      .get(`/api/workspace?tenantId=${encodeURIComponent(tenantId)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    const g7aAfterSlots = (afterWs.body.timetable || []).filter(
      (s: { grade: string; section: string }) => s.grade === 'Grade 7' && s.section === 'A'
    );
    const g7bAfterSlots = (afterWs.body.timetable || [])
      .filter((s: { grade: string; section: string }) => s.grade === 'Grade 7' && s.section === 'B')
      .map((s: { id: string }) => s.id)
      .sort();

    expect(g7aAfterSlots).toHaveLength(solveRes.body.placedPeriods);
    expect(g7bAfterSlots).toEqual(g7bBeforeSlots);
  });
});
