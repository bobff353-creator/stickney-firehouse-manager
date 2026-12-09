import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { trainingHarness } from './helpers/training-harness.mjs';
import { trainingModules } from './helpers/training-modules.mjs';

test('permission history records committed changes, stays department scoped, and rolls back with the save', async () => {
  const { pg, db, close } = await trainingHarness();
  try {
    await pg.exec(`
      INSERT INTO system_meta(key,value) VALUES('permissions-revision','initial');
      CREATE TABLE pay_scales(label text, sort_order int);
      INSERT INTO pay_scales VALUES('Firefighter',1);
      CREATE TABLE employees(id text PRIMARY KEY, name text, pay_scale_id text, active int);
      ALTER TABLE pay_scales ADD COLUMN id text;
      CREATE TABLE employee_profiles(employee_id text, email text, is_admin int, end_date text);
      CREATE TABLE rank_permissions(rank text,permission_key text,allowed int,updated_at text,PRIMARY KEY(rank,permission_key));
      CREATE TABLE employee_permission_overrides(employee_id text,permission_key text,effect text,updated_at text);
      CREATE TABLE workspace_review_audit(department_id text, record_id text, version int, kind text, subject_id text,
        payload text, created_at text, actor text, PRIMARY KEY(department_id,record_id,version));
      CREATE FUNCTION fixture_permission_revision() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN UPDATE system_meta SET value=gen_random_uuid()::text WHERE key='permissions-revision'; RETURN NULL; END; $$;
      CREATE TRIGGER revision_change AFTER INSERT OR UPDATE ON rank_permissions FOR EACH ROW EXECUTE FUNCTION fixture_permission_revision();
    `);
    const load = trainingModules({
      [resolve('db/bootstrap.ts')]: { ensureDatabase: async () => db },
      [resolve('app/server-permissions.ts')]: {
        ownerAdminEmails: [],
        hasPermission: async request => request.headers.get('oai-authenticated-user-email') === 'admin@example.invalid',
        permissionsForEmail: async email => email === 'admin@example.invalid' ? ['permissions.manage'] : ['payroll.view_own'],
        isPermissionKey: key => typeof key === 'string',
      },
      [resolve('app/fire-inspections/access-context.ts')]: {},
      [resolve('app/lib/operational-signals.ts')]: {},
    });
    const { GET, PUT } = load('app/api/permissions/route.ts');
    const request = (department, body, email = 'admin@example.invalid') => new Request('http://localhost/api/permissions', {
      method: body ? 'PUT' : 'GET',
      headers: { 'x-department-id': department, 'oai-authenticated-user-email': email, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const edit = { scope: 'rank', rank: 'Firefighter', revision: 'initial', permissions: ['payroll.view_own'] };
    assert.equal((await PUT(request('test-stickney', edit, 'member@example.invalid'))).status, 403);
    const saved = await PUT(request('test-stickney', edit));
    assert.equal(saved.status, 200);
    const { revision } = await saved.json();
    assert.notEqual(revision, edit.revision);
    assert.equal((await PUT(request('test-stickney', edit))).status, 409);
    assert.equal((await PUT(request('test-stickney', { ...edit, revision }))).status, 200);
    const count = async () => (await pg.query('SELECT count(*)::int AS total FROM workspace_review_audit')).rows[0].total;
    assert.equal(await count(), 1);
    const ownHistory = await (await GET(request('test-stickney'))).json();
    assert.equal(ownHistory.audit[0].subject, 'Firefighter');
    assert.equal(ownHistory.audit[0].actor, 'admin@example.invalid');
    assert.deepEqual((await (await GET(request('other-department'))).json()).audit, []);
    assert.equal((await (await GET(request('test-stickney', undefined, 'member@example.invalid'))).json()).audit, undefined);
    await pg.exec("ALTER TABLE workspace_review_audit ADD CONSTRAINT fixture_reject_next_audit CHECK (record_id <> 'permission-change:" + revision + "')");
    const failed = await PUT(request('test-stickney', { ...edit, revision, permissions: ['scheduling.manage'] }));
    assert.equal(failed.status, 409);
    assert.equal(await count(), 1);
    assert.equal((await pg.query("SELECT value FROM system_meta WHERE key='permissions-revision'")).rows[0].value, revision);
  } finally { await close(); }
});
