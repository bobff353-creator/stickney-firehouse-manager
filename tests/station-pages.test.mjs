import assert from 'node:assert/strict';
import test from 'node:test';
import { eventDay, scheduledRig, classPages, currentStationPage, messagePages, stationSlides } from '../app/station-pages.ts';
import { defaultBoardConfiguration, recognitionText, validateBoardConfiguration } from '../app/board-configuration.ts';

test('each notice gets its own seconds without retiming other pages',()=>{
  const rotation=stationSlides(defaultBoardConfiguration(),{notices:3},12,[10,25,undefined]);
  assert.deepEqual(rotation.slice(0,3).map(row=>row.duration),[10000,25000,12000]);
  assert.equal(currentStationPage(rotation,9999),0);
  assert.equal(currentStationPage(rotation,10000),1);
  assert.equal(currentStationPage(rotation,35000),2);
});

test('classes drop at Chicago date rollover, refill from later listings and stay in pairs',()=>{
  const courses=Array.from({length:9},(_,i)=>({startDate:'2027-01-0'+(9-i),endDate:'2027-02-01'}));
  const pages=classPages(courses,'2027-01-02');
  assert.deepEqual(pages.map(row=>row.map(c=>c.startDate.slice(-2))),[['03','04'],['05','06'],['07','08']]);
  assert.equal(classPages(courses,'2027-01-03')[2][1].startDate,'2027-01-09');
  assert.equal(classPages(courses,'2027-01-08')[0].length,1);
  assert.equal(classPages(courses,'2027-01-09').length,0);
});

test('host pages stay together, enabled and timed per configuration',()=>{
  const config=defaultBoardConfiguration();
  for(const slide of config.slides) slide.enabled=['ifsi','romeoville','nipsta'].includes(slide.id);
  const pages=stationSlides(config,{ifsi:3,romeoville:3,nipsta:3,fatalities:2});
  assert.deepEqual(pages.map(p=>p.id),['romeoville','ifsi','nipsta'].flatMap(id=>[id,id,id]));
  assert.equal(currentStationPage(pages,35999),2);
  assert.equal(currentStationPage(pages,36000),3);
  assert.equal(currentStationPage(pages,108000),0);
});

test('long notices preserve the last words',()=>{
  const content='Schedule update '.repeat(20)+'end of notice';
  assert.equal(messagePages(content).join(' '),content);
});

test('anniversary only shows on matching completed milestones, with actual years',()=>{
  const row={kind:'service',day:'2020-02-12',interval:5,name:'Sample',approved:true};
  const config=validateBoardConfiguration({...defaultBoardConfiguration(),recognition:[row]});
  assert.equal(recognitionText(config.recognition[0],'2025-02-12'),'Sample · 5 years of service');
  for(const day of ['2025-02-11','2020-02-12','2026-02-12','2015-02-12'])assert.equal(recognitionText(row,day),'');
  assert.equal(recognitionText({...row,interval:1},'2021-02-12'),'Sample · 1 year of service');
});

test('approved birthday requires just month and day and rejects a birth year or invalid date',()=>{
  const row={kind:'birthday',day:'02-29',interval:1,name:'Sample',approved:true};
  const validate=entry=>validateBoardConfiguration({...defaultBoardConfiguration(),recognition:[entry]});
  assert.equal(recognitionText(validate(row).recognition[0],'2028-02-29'),'Happy birthday, Sample!');
  for(const change of [{day:'02-30'},{day:'2000-02-29'},{approved:false},{interval:0}])assert.throws(()=>validate({...row,...change}));
});

test('Chicago evening events, calendar-only dates and scheduled rig changes stay aligned',()=>{
  assert.equal(eventDay('2026-12-17T01:15:00.000Z'),'2026-12-16');
  assert.equal(eventDay('2026-07-12T04:59:00Z'),'2026-07-11');
  assert.equal(eventDay('2026-07-12'),'2026-07-12');
  const a={employeeId:'person',status:'assigned',unit:'A',workDate:'2026-12-16',endDate:'2026-12-17',startTime:'18:00',endTime:'06:00'};
  assert.equal(scheduledRig([a],'person','2026-12-16',1079),'');
  assert.equal(scheduledRig([a],'person','2026-12-16',1080),'Scheduled A');
  assert.equal(scheduledRig([a],'person','2026-12-17',359),'Scheduled A');
  assert.equal(scheduledRig([a],'person','2026-12-17',360),'');
  assert.equal(scheduledRig([a],'other','2026-12-17',359),'');
  assert.equal(scheduledRig([a,{...a,unit:'B'}],'person','2026-12-17',359),'Review rig assignments');
});
