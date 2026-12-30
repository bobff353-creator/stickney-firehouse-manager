import assert from 'node:assert/strict';
import test from 'node:test';
import { stationPageAt, chunks, eventDay, scheduledRig, classPages, currentStationPage, messagePages, stationSlides } from '../app/station-pages.ts';
import { defaultRecognitionTiming, defaultBoardConfiguration, recognitionDetails, recognitionText, validateBoardConfiguration } from '../app/board-configuration.ts';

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

test('five greetings rotate once each with room for a short final page and independent notice timing',()=>{
  for(const size of [2,3]){
    const config=validateBoardConfiguration({...defaultBoardConfiguration(),recognitionPerPage:size});
    const groups=chunks([1,2,3,4,5],config.recognitionPerPage);
    const slides=stationSlides(config,{notices:1,recognition:groups.length,briefing:1},14,[9]);
    assert.deepEqual(groups.map(g=>g.length),size===2?[2,2,1]:[3,2]);
    const at=t=>slides[currentStationPage(slides,t)];
    assert.equal(at(8999).id,'notices');
    assert.deepEqual(groups.flatMap((_,i)=>{
      const slide=at(9000+i*14000);
      assert.deepEqual(slide,{id:'recognition',page:i,pages:groups.length,duration:14000});
      return groups[slide.page];
    }),[1,2,3,4,5]);
    assert.equal(at(9000+14000*groups.length).id,'briefing');
    assert.ok(!stationSlides(config,{recognition:0}).some(s=>s.id==='recognition'));
  }
});

test('full pages honor approval, Chicago windows and service milestones without showing birth years',()=>{
  const row={name:'Sample',approved:true,interval:1,kind:'birthday',day:'01-02',timing:'range',before:10,after:10};
  assert.deepEqual(recognitionDetails(row,'2026-12-28'),{title:'Happy birthday, Sample! · Jan 2',date:'Jan 2',milestone:'Happy birthday!'});
  assert.equal(recognitionDetails({...row,approved:false},'2027-01-02'),undefined);
  assert.equal(recognitionDetails(row,'2027-01-13'),undefined);
  assert.equal(recognitionDetails({...row,kind:'service',day:'2022-01-02'},'2026-12-28').milestone,'5 years of service');
});

test('fixed Recognition shows one group every five minutes for 12 seconds without drifting with board size',()=>{
  const config={...defaultBoardConfiguration(),recognitionPerPage:3,recognitionTiming:defaultRecognitionTiming};
  for(const [notices,seconds] of [[1,12],[7,45]]){
    const slides=stationSlides(config,{recognition:3,notices,briefing:1},seconds,[19]);
    const at=now=>slides[stationPageAt(slides,now,config.recognitionTiming.minutes)];
    assert.notEqual(at(29999).id,'recognition');
    for(let i=0;i<7;i++){
      const start=i*300000+30000;
      assert.deepEqual(at(start),{id:'recognition',page:i%3,pages:3,duration:12000});
      assert.equal(at(start+11999),at(start));
      assert.notEqual(at(start+12000).id,'recognition');
      assert.notEqual(at(start+299999).id,'recognition');
    }
    assert.equal(at(42000).id,'notices');
    assert.equal(at(60999).id,'notices');
    assert.notEqual(at(61000),at(42000));
  }
});

test('Recognition preview starts immediately, custom slots preserve other slides, absent greetings use normal timing',()=>{
  const config={...defaultBoardConfiguration(),recognitionPerPage:2,recognitionTiming:{seconds:15,minutes:2}};
  const slides=stationSlides(config,{notices:1,recognition:2,briefing:1},20);
  const preview=offset=>slides[stationPageAt(slides,123456+offset,2,123456)];
  assert.equal(preview(0).page,0);
  assert.equal(preview(14999).id,'recognition');
  assert.equal(preview(15000).id,'notices');
  assert.equal(preview(35000).id,'briefing');
  assert.equal(preview(120000).page,1);
  assert.equal(preview(120000).id,'recognition');
  const none=stationSlides(config,{notices:1},20);
  for(const now of [30000,44444,66000,150000])assert.equal(stationPageAt(none,now,2),currentStationPage(none,now));
  const legacy=stationSlides(defaultBoardConfiguration(),{notices:1,recognition:2},20);
  assert.equal(stationPageAt(legacy,50000),2);
  assert.equal(stationPageAt(legacy,50000,undefined,50000),1);
});

test('full announcements stagger, preserve Recognition and keep footer time independent',()=>{
  const config={...defaultBoardConfiguration(),recognitionTiming:defaultRecognitionTiming};
  const slides=stationSlides(config,{recognition:2,notices:1,briefing:1},18,[15],[
    {minutes:5,seconds:12,pages:1},{minutes:10,seconds:8,pages:2}
  ]);
  const index=ms=>stationPageAt(slides,ms,5);
  for(const base of [0,600000,3600000,Date.parse('2027-01-01T12:00:00Z')]){
    assert.equal(index(base),1);
    assert.equal(index(base+11999),1);
    assert.equal(index(base+12000),2);
    assert.equal(index(base+20000),3);
    assert.notEqual(slides[index(base+28000)].id,'announcements');
    assert.equal(slides[index(base+30000)].id,'recognition');
    assert.equal(index(base+41999),index(base+30000));
    const ordinary=slides.filter(s=>s.id!=='announcements'&&s.id!=='recognition');
    // Each ten minutes has 40 seconds of announcements and 24 of Recognition.
    const ordinaryTime=base/600000*536000;
    assert.equal(slides[index(base+42000)],ordinary[currentStationPage(ordinary,ordinaryTime+2000)]);
    if(base===0){
      assert.equal(index(54999),0);
      assert.equal(slides[index(55000)].id,'briefing');
    }
    assert.equal(index(base+300000),1);
    assert.notEqual(slides[index(base+312000)].id,'announcements');
    assert.notEqual(index(base+330000),index(base+30000));
  }
});
test('a timed notice alone has no second appearance in the regular rotation',()=>{
  const slides=stationSlides(defaultBoardConfiguration(),{notices:1},12,[],[{minutes:5,seconds:12,pages:1}]);
  const appearances=Array.from({length:600},(_,i)=>slides[stationPageAt(slides,i*1000)].id);
  assert.equal(appearances.filter(id=>id==='announcements').length,24);
  assert.notEqual(appearances[299],'announcements');
  assert.equal(appearances[300],'announcements');
});
