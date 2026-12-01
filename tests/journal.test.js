import test from 'node:test';
import assert from 'node:assert/strict';
import { readObservations, saveObservation } from '../journal.js';
const storage = raw => ({ raw, getItem(){return this.raw;}, setItem(k,v){this.raw=v;} });
test('legacy journal preserves all entries, including more than 100',()=>{const old=Array.from({length:120},(_,i)=>'old '+i),s=storage(JSON.stringify(old));assert.equal(saveObservation(s,' new observation ',new Date('2026-12-01T01:00:00Z')),true);const saved=readObservations(s);assert.equal(saved.length,121);assert.deepEqual(saved.slice(1),old);assert.match(saved[0],/Nov 30, 2026/);});
test('corrupt journal is not overwritten',()=>{for(const raw of ['oops','{}','[{}]']){const s=storage(raw);assert.throws(()=>saveObservation(s,'test'));assert.equal(s.raw,raw);}});
test('storage failure propagates without erasing previous data',()=>{const s=storage('["old"]');s.setItem=()=>{throw new Error('quota');};assert.throws(()=>saveObservation(s,'new'));assert.equal(s.raw,'["old"]');});
test('empty observations do not write',()=>{const s=storage(null);assert.equal(saveObservation(s,'  '),false);assert.equal(s.raw,null);});
