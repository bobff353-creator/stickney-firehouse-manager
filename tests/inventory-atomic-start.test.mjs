import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

test('check start rolls back incomplete snapshots, resumes retries, and isolates rigs and departments', async () => {
  const pg = new PGlite();
  const department = '00000000-0000-4000-8000-000000000001';
  const rig = '00000000-0000-4000-8000-000000000002';
  const first = '00000000-0000-4000-8000-000000000003';
  const second = '00000000-0000-4000-8000-000000000004';
  const other = '00000000-0000-4000-8000-000000000005';
  try {
    await pg.exec(`
      CREATE ROLE authenticated;
      CREATE ROLE anon;
      CREATE SCHEMA auth;
      CREATE SCHEMA private;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${department}'::uuid $$;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"email":"fixture@example.test"}'::jsonb $$;
      CREATE FUNCTION private.inventory_can_write(id uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT id = '${department}'::uuid $$;
      CREATE TABLE public.inventory_apparatus_profiles (id uuid, department_id uuid);
      CREATE TABLE public.department_apparatus (id uuid, department_id uuid, status text);
      CREATE TABLE public.inventory_equipment (id uuid, department_id uuid, apparatus_id uuid, retired_at timestamptz, check_types text[]);
      CREATE TABLE public.inventory_checks (id uuid PRIMARY KEY, department_id uuid, apparatus_id uuid, shift_id text, check_type text, status text, started_by text);
      CREATE TABLE public.inventory_check_items (id uuid, department_id uuid, check_id uuid REFERENCES public.inventory_checks, equipment_id uuid, result text);
      INSERT INTO public.inventory_apparatus_profiles VALUES ('${rig}', '${department}');
      INSERT INTO public.department_apparatus VALUES ('${rig}', '${department}', 'in_service');
      INSERT INTO public.inventory_equipment VALUES
        ('${first}', '${department}', '${rig}', NULL, '{daily}'),
        ('${second}', '${department}', '${rig}', NULL, '{daily}'),
        ('${other}', '${department}', '${other}', NULL, '{daily}');
      GRANT USAGE ON SCHEMA public, auth, private TO authenticated;
      GRANT SELECT,INSERT ON ALL TABLES IN SCHEMA public TO authenticated;
    `);
    for (const file of ['20260802003513_support_shared_resumable_inspections.sql', '20261203010858_inventory_atomic_check_start.sql']) {
      await pg.exec(readFileSync(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8'));
    }
    const open = (items, dept = department) => pg.query(
      "SELECT public.inventory_start_check_atomic($1,$2,'daily',NULL,$3::uuid[]) opened", [dept, rig, items],
    );
    await pg.exec('SET ROLE anon');
    await assert.rejects(open([first]), /permission denied/);
    await pg.exec('SET ROLE authenticated');
    await assert.rejects(open([first], other), /writing permission/);
    await assert.rejects(open([first, other]), /Checklist setup changed/);
    assert.equal((await pg.query('SELECT id FROM public.inventory_checks')).rows.length, 0);
    assert.equal((await pg.query('SELECT id FROM public.inventory_check_items')).rows.length, 0);
    const opened = (await open([first, second])).rows[0].opened;
    assert.equal(opened.resumed, false);
    assert.deepEqual((await open([first, second])).rows[0].opened, {checkId: opened.checkId, resumed: true});
    const saved = await pg.query('SELECT equipment_id, result FROM public.inventory_check_items ORDER BY equipment_id');
    assert.deepEqual(saved.rows, [{equipment_id:first,result:'pending'}, {equipment_id:second,result:'pending'}]);
  } finally {
    await pg.close();
  }
});
