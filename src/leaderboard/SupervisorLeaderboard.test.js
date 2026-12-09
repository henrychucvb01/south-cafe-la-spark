import useGameRewards from '../octoberGames/useGameRewards';
jest.mock('../octoberGames/useGameRewards',()=>({__esModule:true,default:jest.fn(()=>({rewards:[],enabled:false,error:''}))}));
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import SupervisorLeaderboard, { monthlyBand } from './SupervisorLeaderboard';
import {supabase} from '../supabaseClient';
jest.mock('../supabaseClient',()=>({supabase:{from:jest.fn(),rpc:jest.fn(()=>({abortSignal:()=>Promise.resolve({data:[],error:null})}))}}));
let host,root;
beforeEach(()=>{useGameRewards.mockReturnValue({rewards:[],enabled:false,error:""});supabase.rpc.mockImplementation(()=>({abortSignal:()=>Promise.resolve({data:[],error:null})}));globalThis.IS_REACT_ACT_ENVIRONMENT=true;jest.useFakeTimers().setSystemTime(new Date('2026-09-25T12:00:00'));localStorage.clear();host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);supabase.from.mockImplementation(table=>{const q={};for(const method of ['select','eq','order','gte','lte','range'])q[method]=()=>q;q.abortSignal=()=>Promise.resolve({data:table==='locations'?[{id:1,school_name:'School One',location_code:'1111'},{id:2,school_name:'School Two',location_code:'2222'}]:[{location_id:1,points:30,service_date:'2026-08-25'},{location_id:2,points:10,service_date:'2026-08-25'},{location_id:1,points:5,service_date:'2026-09-25'}],error:null});return q;});});
afterEach(()=>{act(()=>root.unmount());host.remove();jest.useRealTimers();});
test('highlights new finished-month results, preserves standings, and never displays side-quest rewards',async()=>{
 await act(async()=>root.render(<SupervisorLeaderboard compact currentLocationId={1}/>));
 expect(host.textContent).toContain('NEW MONTHLY RESULTS');expect(host.textContent).toContain('August 2026 standings are ready');expect(host.textContent).toContain('September 2026');
 await act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent.includes('View results')).click());
 expect(host.querySelector('select').value).toBe('2026-08');expect(host.textContent).not.toContain('NEW MONTHLY RESULTS');expect(host.querySelector('tbody tr').textContent).toContain('School One');expect(host.querySelector('tbody tr').textContent).toContain('30');
 expect(host.textContent).not.toMatch(/passport|stamp|mystery|token/i);expect(localStorage.getItem('spark-monthly-results-seen-1')).toBe('2026-08');
});
test('Monthly Cup bands include tied boundary ranks without exposing reward rules',()=>{
 expect([1,5,5,6,17,17,18].map(rank=>monthlyBand({rank}))).toEqual(['cup-top-five','cup-top-five','cup-top-five','cup-top-seventeen','cup-top-seventeen','cup-top-seventeen','']);
});
test('closed-month standings use the frozen results instead of subsequently edited points',async()=>{
 supabase.rpc.mockReturnValueOnce({abortSignal:()=>Promise.resolve({data:[{month:'2026-08-01',location_id:2,school_name:'School Two',location_code:'2222',points:40,rank:1},{month:'2026-08-01',location_id:1,school_name:'School One',location_code:'1111',points:30,rank:2,monthly_points_earned:90}],error:null})});
 await act(async()=>root.render(<SupervisorLeaderboard compact currentLocationId={1}/>));
 await act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent.includes('View results')).click());
 expect(host.querySelector('tbody tr').textContent).toContain('School Two');
 expect(host.querySelector('tbody tr').className).toContain('cup-top-five');
 expect(host.querySelectorAll('tbody tr')[1].textContent).toContain('90');
 expect(host.textContent).not.toMatch(/pull|token|reward/i);
});

test('pagination uses a unique tie-breaker when more than 1000 awards share a date',async()=>{
 const {fetchAllSeasonPoints}=require('./SupervisorLeaderboard');
 const rows=Array.from({length:1001},(_,i)=>({location_id:1,points:5,service_date:'2026-09-02',id:i+1}));
 const orders=[];
 supabase.from.mockImplementation(()=>{
  let first=0,last=0;const q={};
  for(const method of ['select','gte','lte'])q[method]=()=>q;
  q.order=(column)=>{orders.push(column);return q;};
  q.range=(a,b)=>{first=a;last=b;return q;};
  q.abortSignal=()=>Promise.resolve({data:rows.slice(first,last+1),error:null});return q;
 });
 const result=await fetchAllSeasonPoints('2026-09-01','2026-09-30',new AbortController().signal);
 expect(orders).toEqual(['service_date','id','service_date','id']);
 expect(result.reduce((total,r)=>total+r.points,0)).toBe(5005);
 expect(new Set(result.map(r=>r.id)).size).toBe(1001);
});


test('development reward overlay uses earning month without changing live rows',async()=>{
 useGameRewards.mockReturnValue({rewards:[{location_id:1,points:25,service_date:'2026-09-25'},{location_id:1,points:10,service_date:'2026-10-01'}],enabled:true,error:''});
 await act(async()=>root.render(<SupervisorLeaderboard compact currentLocationId={1}/>));
 expect(host.textContent).toContain('Development preview');
 const first=host.querySelector('tbody tr');expect(first.textContent).toContain('School One');expect(first.textContent).toContain('30');
 expect(supabase.from.mock.calls.every(([table])=>['locations','spark_points_scoring'].includes(table))).toBe(true);
});

test('wallet transactions do not change the monthly leader',async()=>{
 const original=supabase.from.getMockImplementation();
 const rows=[
  {location_id:1,points:60,earned_points:60,service_date:'2026-09-10'},
  {location_id:1,points:-50,earned_points:0,service_date:'2026-09-11'},
  {location_id:2,points:50,earned_points:50,service_date:'2026-09-10'},
  {location_id:2,points:20,earned_points:0,service_date:'2026-09-12'},
  {location_id:1,points:-5,earned_points:-5,service_date:'2026-09-13'},
 ];
 supabase.from.mockImplementation(table=>{
  const query=original(table);
  if(table==='spark_points_scoring')query.abortSignal=()=>Promise.resolve({data:rows,error:null});
  return query;
 });
 await act(async()=>root.render(<SupervisorLeaderboard compact currentLocationId={1}/>));
 const entries=[...host.querySelectorAll('tbody tr')];
 expect(entries[0].textContent).toContain('School One');
 expect(entries[0].textContent).toContain('55');
 expect(entries[1].textContent).toContain('50');
});

test('January opens the combined winter Cup and scores both months', async () => {
 jest.setSystemTime(new Date('2027-01-20T20:00:00Z'));
 const original = supabase.from.getMockImplementation();
 supabase.from.mockImplementation(table => {
  const query = original(table);
  if (table === 'spark_points_scoring') query.abortSignal = () => Promise.resolve({data:[
   {location_id:1, earned_points:30, service_date:'2026-12-01'},
   {location_id:1, earned_points:40, service_date:'2027-01-20'},
   {location_id:2, earned_points:65, service_date:'2027-01-20'},
   {location_id:2, earned_points:100, service_date:'2027-02-01'},
  ],error:null});
  return query;
 });
 await act(async () => root.render(<SupervisorLeaderboard compact currentLocationId={1}/>));
 const picker = host.querySelector('select');
 expect(picker.value).toBe('2026-12');
 expect(picker.selectedOptions[0].textContent).toBe('December 2026–January 2027 · In progress');
 expect(picker.querySelector('[value="2027-01"]')).toBeNull();
 expect(host.textContent).toContain('November 2026 standings are ready');
 expect(host.querySelector('tbody tr').textContent).toContain('70');
});
