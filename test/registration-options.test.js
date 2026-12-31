import test from 'node:test';
import assert from 'node:assert/strict';
import { getRegistrationOptions } from '../src/features/home/registrationOptions.js';

const heat = { roundType:'HEAT', isOpen:true };
const final = { roundType:'FINAL', isOpen:true };
const special = { roundType:'FINAL_X', competitionId:'bbb', isOpen:true };
for (const [catalog,h,f] of [
  [undefined,0,0], [[],0,0], [[heat],1,0], [[final],0,1], [[heat,final],1,1],
  [[special,{...special,competitionId:'timo'}],0,1],
  [[{...heat,isOpen:false,finalManuallyClosed:true},final,{...final,year:'2029'}],0,2],
]) test('open rounds '+JSON.stringify(catalog),()=>{
  const options=getRegistrationOptions(catalog);
  assert.deepEqual([options.heat.length,options.final.length],[h,f]);
});

test('FINAL year visibility filters open targets independently of HEAT and accepts Buddhist years',()=>{
  const a={...final,year:'2569'}, b={...special,year:'2027'};
  const catalog=[heat,a,b,{...a,isOpen:false}];
  assert.deepEqual(getRegistrationOptions(catalog,['2026']),{heat:[heat],final:[a]});
  assert.deepEqual(getRegistrationOptions(catalog,['2027']).final,[b]);
  assert.deepEqual(getRegistrationOptions(catalog,[]),{heat:[heat],final:[]});
  assert.deepEqual(getRegistrationOptions(catalog,null).final,[a,b]);
});
