import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import ts from 'typescript';
import { currentEmploymentSql } from '../app/employment-status.ts';

test('the account route reads only the verified active member record without exposing private staff fields', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`
      CREATE TABLE employees (id text PRIMARY KEY, name text, active int, pay_scale_id text);
      CREATE TABLE pay_scales (id text PRIMARY KEY, label text);
      CREATE TABLE employee_profiles (employee_id text PRIMARY KEY, phone text, email text, secondary_email text,
        emergency_name text, emergency_relationship text, emergency_phone text, employee_number text,
        start_date text, end_date text, employment_type text, date_of_birth text, notes text);
      CREATE FUNCTION employee_id_for_login(actor text) RETURNS text LANGUAGE sql AS
        $$ SELECT employee_id FROM employee_profiles WHERE email=actor $$;
      INSERT INTO pay_scales VALUES ('ff','Firefighter');
      INSERT INTO employees VALUES ('a','Member A',1,'ff'),('b','Member B',1,'ff'),('past','Past member',1,'ff');
      INSERT INTO employee_profiles VALUES
        ('a','555-0101','a@example.invalid',null,'Contact A','Sibling','555-0102','A01','2021-01-01',null,'Part-time','1990-01-01','Private note A'),
        ('b','555-0103','b@example.invalid',null,'Contact B','Sibling','555-0104','B02','2021-01-01',null,'Part-time',null,'Private note B'),
        ('past',null,'past@example.invalid',null,null,null,null,'P01','2021-01-01','2022-01-01','Part-time',null,null);
    `);
    let databaseOpens = 0;
    const db = { prepare(sql) {
      let position = 0;
      const query = sql.replaceAll('?', () => `$${++position}`).replace(/\bAS (\w+)/g, 'AS "$1"');
      return { bind: (...values) => ({ all: async () => ({ results: (await pg.query(query, values)).rows }) }) };
    } };
    const dependencies = {
      '../../../db/bootstrap': { ensureDatabase: async () => { databaseOpens++; return db; } },
      '../../employment-status': { currentEmploymentSql, departmentToday: () => '2026-12-06' },
      '../../server-permissions': { permissionsForEmail: async email => new Set(email === 'denied@example.invalid' ? [] : ['dashboard.view']) },
    };
    const file = new URL('../app/api/my-account/route.ts', import.meta.url);
    const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    const exports = {};
    vm.runInNewContext(code, { exports, require: name => dependencies[name], Response });
    const request = (email, verified = true) => new Request('https://fixture.invalid/api/my-account?employeeId=b', { headers: {
      'oai-authenticated-user-email': email, ...(verified ? { 'x-authenticated-user-id': 'fixture-user', 'x-department-id': 'fixture-department' } : {}),
    } });
    const guest = await exports.GET(request('a@example.invalid', false));
    assert.equal(guest.status, 401);
    assert.equal(databaseOpens, 0);
    assert.equal((await exports.GET(request('denied@example.invalid'))).status, 403);
    const own = await exports.GET(request('A@example.invalid'));
    assert.match(own.headers.get('Cache-Control'), /private, no-store/);
    const { profile } = await own.json();
    assert.equal(profile.emergencyName, 'Contact A');
    assert.equal(profile.employeeNumber, 'A01');
    assert.doesNotMatch(JSON.stringify(profile), /Contact B|Private note|dateOfBirth/);
    assert.equal((await (await exports.GET(request('b@example.invalid'))).json()).profile.name, 'Member B');
    assert.equal((await (await exports.GET(request('past@example.invalid'))).json()).profile, null);
    assert.equal((await (await exports.GET(request('unlinked@example.invalid'))).json()).profile, null);
  } finally { await pg.close(); }
});
