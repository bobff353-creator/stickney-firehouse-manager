import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration=readFileSync("supabase/migrations/20261217173451_daily_medication_deduplication.sql","utf8");
test("Daily de-duplication requires matching active medication records and retains bag items and history",async()=>{
  const pg=new PGlite();
  try{
    await pg.exec(`
      create table departments(id uuid default gen_random_uuid(),slug text);
      insert into departments(slug) values('stickney-fire-department'),('other');
      create table inventory_apparatus_profiles(id uuid default gen_random_uuid(),department_id uuid,name text);
      insert into inventory_apparatus_profiles(department_id,name)
        select id,n from departments cross join unnest(array['1201','1203','1205','1207']) n;
      create table inventory_equipment(id uuid default gen_random_uuid(),department_id uuid,apparatus_id uuid,name text,check_types text[],
        updated_at timestamptz,retired_at timestamptz,parent_equipment_id uuid,response_type text,quantity_required int default 1);
      create table inventory_inspection_schedules(department_id uuid,apparatus_id uuid,day_of_week int,check_type text,active boolean default true,
        start_time time default '06:00',end_time time default '12:00',feeds_daily_duties boolean default true,feeds_operations_board boolean default true,
        require_officer_signoff boolean default true,created_by text,updated_by text);
      insert into inventory_inspection_schedules(department_id,apparatus_id,day_of_week,check_type)
        select department_id,id,n,case when name='1201' then 'daily' else 'drug' end from inventory_apparatus_profiles cross join generate_series(0,6)n;
      insert into inventory_equipment(department_id,apparatus_id,name,check_types,response_type)
        select department_id,id,n,'{drug}','medication' from inventory_apparatus_profiles
        cross join unnest(array['Aspirin','Epinephrine','Atrovent','Glucagon','Oral Glucose','Zofran','Narcan','Albuterol']) n;
      update inventory_equipment set quantity_required=2 where name='Epinephrine';
      insert into inventory_equipment(department_id,apparatus_id,name,check_types)
        select department_id,id,case when name='1201' then 'EMS Bag' else 'Perform morning ambulance / engine medication checklist' end,'{daily}'
        from inventory_apparatus_profiles where name in ('1201','1205','1207');
      insert into inventory_equipment(department_id,apparatus_id,name,parent_equipment_id,check_types)
        select department_id,apparatus_id,n,id,'{daily}' from inventory_equipment cross join
        unnest(array['Aspirin','Epinephrine','Atrovent - verify quantity and expiration','Glucagon - verify quantity and expiration',
          'Oral Glucose - verify quantity and expiration','Zofran - verify quantity and expiration','Oxygen']) n where name='EMS Bag';
      create table inventory_check_items as select id as equipment_id,'pending'::text as result from inventory_equipment;
    `);
    const count=async condition=>(await pg.query("select count(*)::int n from inventory_equipment e join departments d on d.id=e.department_id where "+condition)).rows[0].n;
    await pg.exec("update inventory_equipment set retired_at=now() where name='Atrovent'");
    await assert.rejects(pg.exec(migration),/1201/);
    assert.equal(await count('updated_at is not null'),0);
    await pg.exec("update inventory_equipment set retired_at=null");
    await pg.exec(migration);
    assert.equal(await count("slug='other' and updated_at is not null"),0);
    assert.equal(await count("slug='stickney-fire-department' and 'daily'=any(check_types)"),2);
    assert.equal(await count("slug='stickney-fire-department' and 'drug'=any(check_types)"),32);
    assert.equal(await count("slug='stickney-fire-department' and parent_equipment_id is not null and cardinality(check_types)=0"),6);
    assert.equal((await pg.query("select count(*)::int n from inventory_check_items where result='pending'")).rows[0].n,await count("true"));
  } finally{await pg.close();}
});
