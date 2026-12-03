import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {bingoFixture} from './bingo-upgrade-fixture.mjs';

const db=await bingoFixture();
try {
 await db.exec("create function verify_supervisor_pin(text) returns boolean language sql as $$select $1='test'$$");
 await db.exec(await readFile('supabase/migrations/20261203100000_supervisor_bingo.sql','utf8'));
 await db.exec("create or replace function spark_bingo_now() returns timestamptz language sql stable as $$select '2026-11-19 12:00 America/Los_Angeles'::timestamptz$$");
 const query=async(sql,args=[]) => (await db.query(sql,args)).rows[0];
 let state;
 const action=async(action,{square=null,goal=null,confirm=false,title=null,detail=null,pin='test',revision=state?.card?.revision}={})=>
  (await query('select spark_bingo_supervisor($1,$2,4,$3,$4,$5,$6,$7,$8,$9) data',
   [pin,action,state?.card?.id||null,revision??null,square,goal,confirm,title,detail])).data;

 await assert.rejects(action('view',{pin:'bad'}),/authorization/);
 state=await action('view');
 const original=[...state.card.goal_ids];
 const finish=original.indexOf('finish-line-10');
 assert.equal(state.goals[finish].progress,0);
 await db.exec("insert into finish_line_checks(id,location_id,service_date,status,submitted_at) values(1,4,'2026-11-18','complete','2026-11-18T20:00:00Z')");
 state=await action('view');
 assert.equal(state.goals[finish].progress,1);
 const square=original.indexOf('mplh-3');
 await assert.rejects(action('replace',{square,goal:'finish-line-20'}),/duplicating/);
 await assert.rejects(action('approve',{square,revision:0}),/card changed/);
 state=await action('create',{title:'Safety walkthrough',detail:'Review the checklist with the supervisor.'});
 const custom=state.inventory.find(g=>g.evidence==='manual');
 const balance=(await query('select spark_bingo_season_balance(4) balance')).balance;
 state=await action('replace',{square,goal:custom.id});
 assert.deepEqual(state.card.goal_ids.map((id,i)=>i===square?original[i]:id),original);
 assert.equal((await query('select spark_bingo_season_balance(4) balance')).balance,balance);
 assert.equal(state.paid_shop.count,0);
 // Approve the last square of a blackout and reverse it without clawing back rewards.
 await db.query('update spark_bingo_cards set completed_ids=array_remove(goal_ids,$1) where id=$2',[custom.id,state.card.id]);
 state=await action('approve',{square});
 assert.equal(state.goals[square].manual,true);
 assert(state.card.blackout_at);
 const earned=(await query('select count(*) n from spark_points where location_id=4')).n;
 state=await action('reverse',{square});
 assert.equal(state.goals[square].completed,false);
 assert.equal(state.card.blackout_at,null);
 state=await action('approve',{square});
 assert.equal((await query('select count(*) n from spark_points where location_id=4')).n,earned);
 const old=state.card.id;
 await assert.rejects(action('issue'),/Confirm/);
 state=await action('issue',{confirm:true});
 assert.equal(state.card.cycle,2);
 assert.notEqual(state.card.id,old);
 assert.equal((await query('select count(*) n from spark_bingo_cards where id=$1',[old])).n,1);
 assert.equal(state.history[0].action,'issue');
 assert(!state.card.goal_ids.includes(custom.id));
 console.log('Supervisor Bingo progress, overrides, rewards, and renewal verified');
} finally {
 await db.close();
}
