import ts from "typescript";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const migration = readFileSync("supabase/migrations/20261219152126_inventory_apparatus_and_supply_locations.sql", "utf8");
const dept = "10000000-0000-4000-a000-000000000001";
const user = "10000000-0000-4000-a000-000000000002";
const other = "10000000-0000-4000-a000-000000000003";
const rig = "10000000-0000-4000-a000-000000000004";
const link = "10000000-0000-4000-a000-000000000005";

test("station location RLS, duplicate names, atomic rig creation, linking, replay and rollback", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role authenticated; create role anon;
      create schema auth; create schema private;
      create table auth.users (id uuid primary key);
      insert into auth.users values ('${user}');
      create table departments(id uuid primary key, name text);
      insert into departments values ('${dept}','Test station'), ('${other}','Other station');
      create function auth.uid() returns uuid language sql as $$select '${user}'::uuid$$;
      create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
      create function private.inventory_can_admin(uuid) returns boolean language sql as $$select $1='${dept}'::uuid$$;
      create function private.portal_server_request() returns boolean language sql as $$select current_setting('test.server')='yes'$$;
      create function private.portal_has_permission(text) returns boolean language sql as $$select current_setting('test.admin')='yes' and $1='inventory.setup.manage'$$;
      create table department_apparatus(id uuid primary key, department_id uuid, unit_name text, unit_type text, call_sign text, station text, status text, notes text, created_by uuid, updated_by uuid);
      create table inventory_apparatus_profiles(id uuid primary key references department_apparatus, department_id uuid, name text, asset_type text, vin text, manufacturer text, model text, year int check(year between 1900 and 2100));
      create table inventory_audit_events(department_id uuid, actor_id uuid, actor_email text, action text, aggregate_type text, aggregate_id text, next_json jsonb, source_device text);
      grant usage on schema auth, private to authenticated;
      grant select,insert,update on all tables in schema public to authenticated;
      insert into department_apparatus(id,department_id,unit_name,unit_type,status) values ('${link}','${dept}','TEST existing','Engine','out_of_service');
      ${migration}
      set role authenticated;
      set test.admin='yes'; set test.server='yes';
    `);
    const add = (id, unit, department=dept) => db.query("select inventory_add_apparatus($1,$2,$3,null) as saved", [department,id,JSON.stringify({name:"TEST engine",asset_type:"Engine",...unit})]);
    const location = (name, department=dept) => db.query("insert into inventory_supply_locations(department_id,name) values ($1,$2) returning name,created_by", [department,name]);
    assert.deepEqual((await location("Test shelf")).rows,[{name:"Test shelf",created_by:user}]);
    await assert.rejects(location("TEST  Shelf"), /duplicate/i);
    await assert.rejects(location("other", other), /row-level security/i);
    await assert.rejects(location("All"), /constraint/i);
    await assert.rejects(db.exec("delete from inventory_supply_locations"), /permission/i);
    await db.exec("set test.server='no'");
    await assert.rejects(location("direct"), /row-level security/i);
    await db.exec("set test.server='yes';set test.admin='no'");
    await assert.rejects(add(rig,{}), /permission/i);
    await assert.rejects(location("unapproved"), /row-level security/i);
    assert.equal((await db.query("select * from inventory_supply_locations")).rows.length,0);
    await db.exec("set test.admin='yes'");
    await assert.rejects(add(rig,{},other), /permission/i);
    await assert.rejects(add(rig,{year:1800}), /constraint/i);
    assert.equal((await db.query("select * from department_apparatus")).rows.length,1);
    assert.deepEqual((await add(rig,{vin:"TEST"})).rows[0].saved,{id:rig});
    await add(rig,{vin:"TEST"});
    await assert.rejects(add(rig,{vin:"overwrite"}), /already exists/i);
    await assert.rejects(add(crypto.randomUUID(),{name:"Test Engine"}), /duplicate/i);
    await assert.rejects(add(link,{link:true,name:"Changed"}), /changed/i);
    await add(link,{link:true,name:"TEST existing"});
    assert.equal((await db.query("select status from department_apparatus where id=$1",[link])).rows[0].status,"out_of_service");
    assert.equal((await db.query("select * from inventory_audit_events")).rows.length,2);
    assert.equal((await db.query("select * from inventory_apparatus_profiles")).rows.length,2);
  } finally { await db.close(); }
});

test("both setup actions require same origin and setup permission and use only the session department", async () => {
  const writes = [];
  let origin = false;
  let admin = false;
  const mock = {
    verifyInventoryRequest: async () => ({ok:true,context:{department:{id:dept},user:{id:user,email:"test@example.invalid"}}}),
    sameOriginInventoryRequest: () => origin,
    canMutateInventory: (_, permission) => admin && permission === "inventory.setup.manage",
    createInventorySupabaseClient: async () => ({
      rpc: async (name,args) => {
        writes.push([name,args.p_department,args.p_id]);
        return {data:{id:args.p_id}};
      },
      from(table) {
        return { insert(row) {
          writes.push([table,row.department_id,row.name]);
          return {select:()=>({single:async()=>({data:{id:"saved",name:row.name}})})};
        }};
      },
    }),
  };
  for (const [route,body] of [
    ["digital-twin",{action:"create_apparatus",id:rig,name:"TEST unit",assetType:"Engine"}],
    ["operations",{action:"create_supply_location",name:"  TEST   Shelf  "}],
  ]) {
    const api={};
    const source=ts.transpileModule(readFileSync("app/api/"+route+"/route.ts","utf8"),
      {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    new Function("exports","require",source)(api,()=>mock);
    const save = (changes={}) => api.POST(new Request("https://fixture.invalid/api/"+route, {
      method:"POST",body:JSON.stringify({...body,departmentId:other,department_id:other,...changes}),
    }));
    origin=false; admin=true;
    assert.equal((await save()).status,403);
    origin=true; admin=false;
    assert.equal((await save()).status,403);
    admin=true;
    assert.equal((await save({name:"   "})).status,400);
    assert.equal((await save()).status,201);
  }
  assert.deepEqual(writes, [["inventory_add_apparatus",dept,rig],["inventory_supply_locations",dept,"TEST Shelf"]]);
});
