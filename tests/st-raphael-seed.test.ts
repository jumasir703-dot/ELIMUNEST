import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, store } from '../server';
import {
  computeStatutoryDeductions,
  createSeedDatabase,
  DEFAULT_STATUTORY_RATE_SCHEDULES,
  PERIOD_TIMES,
} from '../server/seed.ts';
import {
  ST_RAPHAEL_TENANT_ID,
  upgradeExistingStRaphaelIfNeeded,
} from '../server/seedStRaphael.ts';
import {
  distributeStRaphaelIntoThreeTenantsIfNeeded,
  THREE_TENANT_DEFAULT_PASSWORDS,
} from '../server/seedThreeTenants.ts';
import {
  distributeIntoTwelveSchoolsIfNeeded,
  NEW_FIVE_SCHOOL_IDS,
  PLAYGROUP_TO_GRADE9_GRADES,
  SENIOR_SCHOOL_GRADES,
  TWELVE_SCHOOL_DEFAULT_PASSWORDS,
  TWELVE_SCHOOL_IDS,
  TWELVE_SCHOOL_SPECS,
} from '../server/seedTwelveTenants.ts';
import {
  DEFAULT_DEV_BOOTSTRAP_PASSWORD,
  DEVELOPER_EMAIL,
  verifyPassword,
} from '../server/middleware/adminAuth.ts';
import {
  getClusterForGrade,
  getSubjectsForGrade,
  getTeacherAssignedSubjectsForCohort,
  isTeacherAssignedToCohort,
  TIER_SUBSCRIPTION_CATALOG,
} from '../src/shared/types.ts';

describe('12-School Random Distribution, Subscription Tiers, Grade Scopes & Tenant Name Editing', () => {
  it('distributes all 12,034 learners and 2,149 staff across 12 schools (7 existing + 5 new) with 3 Senior Schools, 9 PG-G9 schools, 3 subscription tiers, and full modules', async () => {
    const { state, devCredentials } = await createSeedDatabase({
      empty: false,
      includeLargeTenants: true,
    });

    // 1. Verify exactly 12 schools (7 existing + 5 new)
    expect(state.tenants).toHaveLength(12);
    expect(state.tenants.map((t) => t.id).sort()).toEqual([...TWELVE_SCHOOL_IDS].sort());

    const devUser = state.users.find((u) => u.email === DEVELOPER_EMAIL);
    expect(devUser).toBeDefined();
    expect(await verifyPassword(DEFAULT_DEV_BOOTSTRAP_PASSWORD, devUser!.passwordHash)).toBe(true);

    for (const [email, expectedPw] of Object.entries({
      ...TWELVE_SCHOOL_DEFAULT_PASSWORDS,
    })) {
      const user = state.users.find((u) => u.email === email);
      expect(user, `Missing portal user ${email}`).toBeDefined();
      expect(await verifyPassword(expectedPw, user!.passwordHash)).toBe(true);
    }
    expect(devCredentials.some((c) => c.email === 'francis.gachagua@nyerisenior.ac.ke')).toBe(true);

    // 2. Idempotency guards return false once applied
    expect(
      distributeIntoTwelveSchoolsIfNeeded(state, {
        periodTimes: PERIOD_TIMES,
        statutorySchedules: state.statutoryRateSchedules || DEFAULT_STATUTORY_RATE_SCHEDULES,
        computeStatutoryDeductions,
        hashWebhook: (s: string) => s,
      }).changed
    ).toBe(false);
    expect(
      distributeStRaphaelIntoThreeTenantsIfNeeded(state, {
        periodTimes: PERIOD_TIMES,
        statutorySchedules: state.statutoryRateSchedules || DEFAULT_STATUTORY_RATE_SCHEDULES,
        computeStatutoryDeductions,
        hashWebhook: (s: string) => s,
      }).changed
    ).toBe(false);
    expect(
      upgradeExistingStRaphaelIfNeeded(state, {
        statutorySchedules: state.statutoryRateSchedules || DEFAULT_STATUTORY_RATE_SCHEDULES,
        computeStatutoryDeductions,
      })
    ).toBe(false);

    // 3. Verify 3 Senior Schools (Grade 10-12 only) & 9 Playgroup-Grade 9 schools
    const seniorGradeSet = new Set<string>(SENIOR_SCHOOL_GRADES);
    const pgGradeSet = new Set<string>(PLAYGROUP_TO_GRADE9_GRADES);
    const seniorTenants = state.tenants.filter(
      (t) =>
        t.grades.length === SENIOR_SCHOOL_GRADES.length &&
        SENIOR_SCHOOL_GRADES.every((g) => t.grades.includes(g)) &&
        !t.grades.some((g) => pgGradeSet.has(g))
    );
    const juniorTenants = state.tenants.filter(
      (t) =>
        PLAYGROUP_TO_GRADE9_GRADES.every((g) => t.grades.includes(g)) &&
        !t.grades.some((g) => seniorGradeSet.has(g))
    );
    expect(seniorTenants).toHaveLength(3);
    expect(juniorTenants).toHaveLength(9);

    // 4. Verify 5 new schools span Basic, Standard, and Premium tiers + annual KES pricing
    const newTenants = state.tenants.filter((t) => NEW_FIVE_SCHOOL_IDS.includes(t.id));
    expect(newTenants).toHaveLength(5);
    const newPlans = new Set(newTenants.map((t) => t.plan));
    expect(newPlans.has('Basic')).toBe(true);
    expect(newPlans.has('Standard')).toBe(true);
    expect(newPlans.has('Premium')).toBe(true);
    expect(TIER_SUBSCRIPTION_CATALOG.Basic.annualKes).toBe(45000);
    expect(TIER_SUBSCRIPTION_CATALOG.Standard.annualKes).toBe(60000);
    expect(TIER_SUBSCRIPTION_CATALOG.Premium.annualKes).toBe(75000);

    // 5. Verify total lossless conservation & per-school constraints
    let totalActive = 0;
    let totalAlumni = 0;
    let totalTeachers = 0;
    let totalNonTeaching = 0;

    for (const spec of TWELVE_SCHOOL_SPECS) {
      const tenant = state.tenants.find((t) => t.id === spec.id)!;
      expect(tenant).toBeDefined();
      expect(tenant.plan).toBe(spec.plan);
      expect(tenant.learnerCap).toBe(spec.learnerCap);
      expect(tenant.teachers).toHaveLength(spec.targetTeachers);
      expect(tenant.nonTeachingStaff).toHaveLength(spec.targetNonTeaching);

      const tenantStudents = state.students.filter((s) => s.tenantId === spec.id && !s.deleted);
      const activeStudents = tenantStudents.filter(
        (s) => s.status === 'Active' || s.status === 'On Leave'
      );
      const alumniStudents = tenantStudents.filter(
        (s) => s.status === 'Graduated' || s.status === 'Transferred' || s.status === 'Withdrawn'
      );

      expect(activeStudents).toHaveLength(spec.targetActiveLearners);
      if (spec.plan === 'Basic') {
        expect(activeStudents.length).toBeLessThanOrEqual(450);
      } else if (spec.plan === 'Standard') {
        expect(activeStudents.length).toBeGreaterThanOrEqual(451);
        expect(activeStudents.length).toBeLessThanOrEqual(700);
      } else {
        expect(activeStudents.length).toBeGreaterThanOrEqual(701);
      }

      totalActive += activeStudents.length;
      totalAlumni += alumniStudents.length;
      totalTeachers += tenant.teachers.length;
      totalNonTeaching += (tenant.nonTeachingStaff || []).length;

      // Check learner grades & subjects strictly match school's grade scope
      for (const stu of tenantStudents) {
        expect(tenant.grades).toContain(stu.grade);
        const expectedSubs = getSubjectsForGrade(tenant, stu.grade);
        expect(stu.registeredSubjects).toEqual(expectedSubs);
      }

      // Check zero teacher subject coverage gaps across every grade & stream
      for (const grade of tenant.grades) {
        const requiredSubs = getSubjectsForGrade(tenant, grade);
        const streams = tenant.gradeStreams?.[grade] || tenant.sections;
        for (const section of streams) {
          const assignedTeachers = tenant.teachers.filter((t) =>
            isTeacherAssignedToCohort(t, grade, section, [])
          );
          expect(assignedTeachers.length).toBeGreaterThan(0);

          const coveredSubs = new Set<string>();
          for (const t of assignedTeachers) {
            const tSubs = getTeacherAssignedSubjectsForCohort(tenant, t, grade, section, []);
            tSubs.forEach((s) => coveredSubs.add(s));
          }
          for (const sub of requiredSubs) {
            expect(
              coveredSubs.has(sub),
              `Coverage gap in ${tenant.name} ${grade} ${section}: missing teacher for "${sub}" (cluster ${getClusterForGrade(grade)})`
            ).toBe(true);
          }
        }
      }

      // Verify timetable has all lesson periods placed without any teacher/room/class collision
      const slots = state.timetable.filter((s) => s.tenantId === spec.id);
      const expectedTotalPeriods = (tenant.timetableLessons || []).reduce(
        (sum, l) => sum + l.periodsPerWeek,
        0
      );
      expect(slots.length).toBeGreaterThan(0);
      expect(slots).toHaveLength(expectedTotalPeriods);

      const slotsPerLesson = new Map<string, number>();
      const seenTeacher = new Set<string>();
      const seenRoom = new Set<string>();
      const seenClass = new Set<string>();
      for (const slot of slots) {
        const tKey = `${slot.day}|${slot.period}|${slot.teacherId}`;
        const rKey = `${slot.day}|${slot.period}|${slot.room}`;
        const cKey = `${slot.day}|${slot.period}|${slot.grade}|${slot.section}`;
        expect(seenTeacher.has(tKey), `Teacher collision in ${spec.id}: ${tKey}`).toBe(false);
        expect(seenRoom.has(rKey), `Room collision in ${spec.id}: ${rKey}`).toBe(false);
        expect(seenClass.has(cKey), `Class collision in ${spec.id}: ${cKey}`).toBe(false);
        seenTeacher.add(tKey);
        seenRoom.add(rKey);
        seenClass.add(cKey);
        if (slot.lessonId) {
          slotsPerLesson.set(slot.lessonId, (slotsPerLesson.get(slot.lessonId) || 0) + 1);
        }
      }
      for (const lesson of tenant.timetableLessons || []) {
        expect(slotsPerLesson.get(lesson.id)).toBe(lesson.periodsPerWeek);
      }

      // Verify EVERY major operational module is populated for every one of the 12 schools
      expect(state.admissions.filter((a) => a.tenantId === spec.id).length).toBeGreaterThan(0);
      expect(state.staffAttendance.filter((a) => a.tenantId === spec.id).length).toBeGreaterThan(0);
      expect(state.attendance.filter((a) => a.tenantId === spec.id).length).toBeGreaterThan(0);
      expect(state.whatsappDispatches.filter((w) => w.tenantId === spec.id).length).toBeGreaterThan(0);
      expect((state.schemesOfWork || []).filter((s) => s.tenantId === spec.id).length).toBeGreaterThan(0);
      expect((state.lessonNotes || []).filter((n) => n.tenantId === spec.id).length).toBeGreaterThan(0);
      expect(state.payrollEntries.filter((p) => p.tenantId === spec.id).length).toBeGreaterThan(0);
      expect(state.budgets.filter((b) => b.tenantId === spec.id).length).toBeGreaterThan(0);
      expect(state.expenses.filter((e) => e.tenantId === spec.id).length).toBeGreaterThan(0);
      expect(state.examResults.filter((r) => r.tenantId === spec.id).length).toBeGreaterThan(0);
      expect(state.invoices.filter((i) => i.tenantId === spec.id).length).toBeGreaterThan(0);
    }

    expect(totalActive).toBe(12018);
    expect(totalAlumni).toBe(16);
    expect(totalActive + totalAlumni).toBe(12034);
    expect(totalTeachers).toBe(1671);
    expect(totalNonTeaching).toBe(478);

    // St. Raphael tenant still exists with its alumni retained in system
    expect(state.tenants.some((t) => t.id === ST_RAPHAEL_TENANT_ID)).toBe(true);
  }, 30000);

  it('allows Developer Admin to edit school/tenant names via PATCH /api/dev/tenants/:id with RBAC and duplicate protection', async () => {
    await store.ensureInitialized();
    await store.resetForTests({ empty: false, includeLargeTenants: true });

    const devLogin = await request(app).post('/api/auth/login').send({
      email: DEVELOPER_EMAIL,
      password: DEFAULT_DEV_BOOTSTRAP_PASSWORD,
    });
    expect(devLogin.status).toBe(200);
    const devToken = devLogin.body.token as string;

    // Non-developer user must receive 403
    const schoolAdminEmail = 'amina.hassan@mombasahorizon.ac.ke';
    const schoolAdminLogin = await request(app).post('/api/auth/login').send({
      email: schoolAdminEmail,
      password: THREE_TENANT_DEFAULT_PASSWORDS[schoolAdminEmail],
    });
    expect(schoolAdminLogin.status).toBe(200);
    const forbiddenRes = await request(app)
      .patch('/api/dev/tenants/tenant-nyeri-senior')
      .set('Authorization', `Bearer ${schoolAdminLogin.body.token}`)
      .send({ name: 'Unauthorized Rename' });
    expect(forbiddenRes.status).toBe(403);

    // Duplicate name against another tenant returns 409
    const dupRes = await request(app)
      .patch('/api/dev/tenants/tenant-nyeri-senior')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ name: 'Oakridge Preparatory Academy' });
    expect(dupRes.status).toBe(409);

    // Valid rename updates name, mpesa accountName, and records UPDATE_TENANT_DETAILS audit log
    const renameRes = await request(app)
      .patch('/api/dev/tenants/tenant-nyeri-senior')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        name: 'Mt. Kenya Highland Senior Academy',
        location: 'Nyeri Town, Central KE',
      });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.tenant.name).toBe('Mt. Kenya Highland Senior Academy');
    expect(renameRes.body.tenant.location).toBe('Nyeri Town, Central KE');
    expect(renameRes.body.tenant.mpesaConfig?.accountName).toBe('Mt. Kenya Highland Senior Academy');
    expect(renameRes.body.auditEntry?.action).toBe('UPDATE_TENANT_DETAILS');
  }, 30000);
});
