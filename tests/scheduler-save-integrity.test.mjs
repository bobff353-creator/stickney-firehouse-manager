import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { trainingModules } from './helpers/training-modules.mjs';

test('availability range is all-or-nothing and old tabs cannot overwrite or remove newer entries', async () => {
  const pg = new PGlite();
  const day = '2099-01-02', nextDay = '2099-01-03', thirdDay = '2099-01-04';
  const origin = 'https://fixture.test';
  try {
    await pg.exec(`
      CREATE TABLE station_availability (
        id text PRIMARY KEY, employee_id text, availability_date text, status text,
        all_day integer, start_time text, end_time text, note text,
        updated_at text DEFAULT CURRENT_TIMESTAMP, UNIQUE(employee_id,availability_date)
      );
      CREATE TABLE station_shift_slots (id text PRIMARY KEY, entry_id text, role text, employee_id text, status text, start_time text, end_time text);
      CREATE TABLE station_schedule_entries (id text PRIMARY KEY, entry_date text, shift_type_id text);
      CREATE TABLE station_shift_types (id text PRIMARY KEY, start_time text, end_time text);
      CREATE TABLE station_shift_claims (id text PRIMARY KEY, slot_id text, status text, reviewed_by text, reviewed_at text);
      CREATE TABLE station_trade_requests (id text PRIMARY KEY, slot_id text, return_slot_id text, status text, reviewed_by text, reviewed_at text);
      CREATE TABLE station_ot_offers (id text PRIMARY KEY, slot_id text, status text, responded_at text);
      INSERT INTO station_shift_types VALUES ('pattern','06:00','12:00');
      INSERT INTO station_schedule_entries VALUES ('day','2099-01-02','pattern');
      INSERT INTO station_shift_slots VALUES ('position','day','Extra member','other','filled','','');
      INSERT INTO station_shift_claims VALUES ('history','position','approved',NULL,NULL), ('waiting','position','pending',NULL,NULL);
      INSERT INTO station_trade_requests VALUES ('trade','different','position','awaiting_acceptance',NULL,NULL);
      INSERT INTO station_ot_offers VALUES ('offer','position','offered',NULL);
    `);
    let administrator = false;
    const db = {
      prepare(sql) {
        let args = [], required;
        return {
          bind(...values) { args = values; return this; },
          expectChanges(count) { required = count; return this; },
          async first() {
            if (sql.includes('employee_id_for_login')) return {id:'member',name:'Fixture Member',rank:'Firefighter'};
            if (sql.startsWith('SELECT e.id FROM employees')) return {id:'member'};
            if (sql.includes('SELECT s.role,s.employee_id')) {
              return (await pg.query('SELECT employee_id "employeeId", role, status FROM station_shift_slots WHERE id=$1',args)).rows
                .map(row => ({...row,entryDate:day,startTime:'06:00',endTime:'12:00'}))[0];
            }
            throw Error('Unexpected fixture read');
          },
          async execute(tx) {
            let i = 0;
            const result = await tx.query(sql.replaceAll('?', () => '$'+(++i)), args);
            if (required !== undefined && result.affectedRows !== required) throw Error('SAVE_CONFLICT');
          },
        };
      },
      batch(statements) { return pg.transaction(async tx => { for (const statement of statements) await statement.execute(tx); }); },
    };
    const modules = trainingModules({
      [resolve('db/bootstrap.ts')]: { ensureDatabase: async () => db },
      [resolve('app/server-permissions.ts')]: { hasAnyPermission: async () => true, hasPermission: async () => administrator },
      [resolve('app/scheduler-push-worker.ts')]: { scheduleSchedulerPushDelivery() {} },
      [resolve('app/cad-push.ts')]: {},
    });
    const route = modules('app/api/station-scheduler/route.ts');
    async function post(body, requestOrigin = origin) {
      const response = await route.POST(new Request(origin+'/api/station-scheduler', {
        method:'POST', headers:{origin:requestOrigin,'content-type':'application/json','oai-authenticated-user-email':'member@example.test'}, body:JSON.stringify(body),
      }));
      return {status:response.status, body:await response.json()};
    }
    const save = (dates, expected, extra={}) => ({action:'saveAvailability',memberId:'other-member',dates,expected,startTime:'06:00',endTime:'12:00',...extra});
    assert.equal((await post(save([day], {[day]:null}), 'https://foreign.test')).status,403);
    assert.equal((await post(save(['2099-02-30'], {'2099-02-30':null}))).status,400);
    assert.equal((await post(save([day], {[day]:null}))).status,200);
    const saved = (await pg.query('SELECT * FROM station_availability')).rows[0];
    assert.equal(saved.employee_id,'member');
    const revision = [saved.id,saved.status,saved.all_day,saved.start_time,saved.end_time,saved.note,saved.updated_at];
    assert.equal((await post(save([day], {[day]:revision}, {note:'Newer hours',endTime:'14:00'}))).status,200);

    const stale = await post(save([day,nextDay], {[day]:revision,[nextDay]:null}));
    assert.equal(stale.status,409,stale.body.error);
    assert.equal((await post({action:'deleteAvailability',date:day,expected:revision})).status,409);
    const repeat = await post(save([nextDay,thirdDay], {[nextDay]:null,[thirdDay]:null}));
    assert.equal(repeat.status,200,repeat.body.error);
    // The first statement inserts a new day, then the second conflicts. The new day must roll back.
    const earlyDate = '2099-01-01';
    assert.equal((await post(save([earlyDate,nextDay], {[earlyDate]:null,[nextDay]:null}))).status,409);
    const rows = (await pg.query('SELECT id,availability_date,end_time FROM station_availability ORDER BY availability_date')).rows;
    assert.deepEqual(rows.map(row => row.availability_date),[day,nextDay,thirdDay]);
    assert.equal(rows[0].id,saved.id);
    assert.equal(rows[0].end_time,'14:00');

    const clear = expected => post({action:'clearSlot',slotId:'position',expected});
    const expected = ['other','Extra member',day,'06:00','12:00'];
    assert.equal((await clear(expected)).status,403);
    administrator = true;
    assert.equal((await clear(['old member',...expected.slice(1)])).status,409);
    assert.equal((await pg.query("SELECT status FROM station_shift_claims WHERE id='waiting'")).rows[0].status,'pending');
    assert.equal((await clear(expected)).status,200);
    assert.equal((await pg.query('SELECT status FROM station_shift_slots')).rows[0].status,'open');
    assert.deepEqual((await pg.query('SELECT status FROM station_shift_claims ORDER BY id')).rows.map(row => row.status),['approved','cancelled']);
    assert.equal((await pg.query('SELECT status FROM station_trade_requests')).rows[0].status,'cancelled');
    assert.equal((await pg.query('SELECT status FROM station_ot_offers')).rows[0].status,'cancelled');
  } finally {
    await pg.close();
  }
});
