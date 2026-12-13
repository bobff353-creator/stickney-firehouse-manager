import test from 'node:test';
import assert from 'node:assert/strict';
import {geocodeAddress} from '../app/arrival/lib/geocoding.ts';
test('configured Google address lookup returns validated coordinates without returning credentials',async()=>{
 const calls=[];const result=await geocodeAddress('100 Test Street','fixture-key',async url=>{calls.push(new URL(url));return Response.json({status:'OK',results:[{formatted_address:'100 TEST STREET',geometry:{location:{lat:41.82,lng:-87.77}}},{formatted_address:'Invalid',geometry:{location:{lat:999,lng:0}}}]});});
 assert.equal(calls.length,1);assert.equal(calls[0].hostname,'maps.googleapis.com');assert.equal(calls[0].searchParams.get('key'),'fixture-key');assert.deepEqual(result.matches,[{address:'100 TEST STREET',lat:41.82,lng:-87.77}]);assert.match(result.source,/Google/);assert.ok(!JSON.stringify(result).includes('fixture-key'));
});
test('a rejected provider key falls back to Census without passing the key to Census',async()=>{
 const calls=[];const result=await geocodeAddress('100 Test Street','fixture-key',async url=>{calls.push(String(url));return calls.length===1?Response.json({status:'REQUEST_DENIED'}):Response.json({result:{addressMatches:[{matchedAddress:'100 TEST STREET',coordinates:{x:-87.77,y:41.82}}]}});});
 assert.equal(calls.length,2);assert.equal(new URL(calls[1]).hostname,'geocoding.geo.census.gov');assert.ok(!calls[1].includes('fixture-key'));assert.match(result.source,/Census/);
});
test('missing Google configuration uses Census and does not turn unavailable coordinates into zero',async()=>{
 let called='';const result=await geocodeAddress('100 Test Street','',async url=>{called=String(url);return Response.json({result:{addressMatches:[{matchedAddress:'Missing coordinates',coordinates:{x:null,y:null}}]}});});
 assert.equal(new URL(called).hostname,'geocoding.geo.census.gov');assert.deepEqual(result.matches,[]);
});
test('total provider failure rejects instead of reporting a successful lookup',async()=>{
 await assert.rejects(()=>geocodeAddress('100 Test Street','fixture-key',async()=>{throw Error('Network failure');}),/Network failure/);
});
