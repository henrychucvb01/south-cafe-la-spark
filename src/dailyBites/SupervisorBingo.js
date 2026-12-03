import React,{useEffect,useState} from 'react';
import {supabase} from '../supabaseClient';
import './supervisorBingo.css';

const tracking={
 free:'Automatic',manual:'Supervisor approval',finish:'Completed Finish Line days',
 streak:'Consecutive qualifying Finish Line days',perfect_week:'Perfect Finish Line week',
 item:'Yes in Finish Line',monday:'Both Monday Finish Line checks',
 meals:'Days with meal counts',visits:'Daily Bites visits',game:'Game wins on separate days',
 game_streak:'Consecutive qualifying game wins',training:'Correct training responses',
 mplh:'Days at the school MPLH target',mplh_valid:'Qualifying days at the school MPLH target',
 monitoring:'Accepted monitoring',perfect_monitoring:'Accepted perfect monitoring',
 scorecard:'Monthly Scorecard opened',sidequest:'First approved Side Quest win',
 guess:'Mystery Photo guess submitted',reaction:'Reaction to a published Spotlight'
};
const actions={approve:'Approved',reverse:'Reversed approval',replace:'Replaced square',issue:'Issued new card',create:'Created challenge'};
async function request(pin,action,args={}){
 const {data,error}=await supabase.rpc('spark_bingo_supervisor',{p_pin:pin,p_action:action,...args});
 if(error)throw error;
 return data;
}

export default function SupervisorBingo({supervisorPin}){
 const [schools,setSchools]=useState([]),[school,setSchool]=useState('');
 const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [slot,setSlot]=useState(null),[search,setSearch]=useState('');
 useEffect(()=>{
  let active=true;
  request(supervisorPin,'schools').then(rows=>{if(active)setSchools(rows);})
   .catch(e=>{if(active)setError(e.message);});
  return ()=>{active=false;};
 },[supervisorPin]);
 const card=data?.card;
 async function run(action,args={},schoolId=school){
  setBusy(true);setError('');
  try{
   const next=await request(supervisorPin,action,{p_school:Number(schoolId),
    p_card:card?.id??null,p_revision:card?.revision??null,...args});
   setData(next);setSlot(null);
  }catch(e){setError(e.message);}
  finally{setBusy(false);}
 }
 const selected=slot===null?null:data?.goals[slot];
 const inventory=data?.inventory||[];
 const byId=new Map(inventory.map(goal=>[goal.id,goal]));
 function available(goal){
  return selected&&goal.id!=='free'&&goal.id!==selected.id&&!data.goals.some((other,i)=>
   i!==slot&&(other.id===goal.id||(goal.family!=='manual'&&byId.get(other.id)?.family===goal.family)));
 }
 return <section className="supervisor-bingo">
  <div className="supervisor-bingo-toolbar">
   <label>School<select value={school} disabled={busy} onChange={e=>{
    const value=e.target.value;
    setSchool(value);setData(null);setSlot(null);setError('');
    if(value)void run('view',{},value);
   }}><option value="">Select a school</option>{schools.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
   {school&&<button type="button" disabled={busy} onClick={()=>run('view')}>Refresh</button>}
   {data&&<button type="button" disabled={busy} onClick={()=>{
    if(window.confirm(card?'Issue a new card? The current card will be archived and earned points will be kept.':'Issue this school its first Bingo card?'))
     void run('issue',{p_confirm:true});
   }}>{card?'Issue new card':'Issue first card'}</button>}
  </div>
  {busy&&<p role="status">Updating Bingo…</p>}
  {error&&<p role="alert">{error}</p>}
  {data&&<>
   {card?<><h3>Card {card.cycle} · Started {card.started_on}</h3>
    <div className="supervisor-bingo-grid">
     {data.goals.map((goal,i)=>{
      const total=goal.threshold||1;
      return <button key={i} type="button" disabled={busy||i===12} aria-pressed={slot===i}
       className={goal.completed?'bingo-complete':''} onClick={()=>setSlot(slot===i?null:i)}>
       <strong>{goal.label}</strong><small>{goal.detail}</small>
       <small>{goal.completed?(goal.manual?'Manually completed':'Completed'):
        goal.progress>0?`In progress · ${goal.progress} / ${total}`:`Incomplete · 0 / ${total}`}</small>
      </button>;
     })}
    </div></>:<p>This school has no Bingo card yet.</p>}
   {selected&&<div className="supervisor-bingo-selection">
    <h3>Square {slot+1} · {selected.label}</h3>
    <p>{tracking[selected.evidence]||selected.detail}. {selected.progress} / {selected.threshold||1} tracked.</p>
    {selected.manual?<button type="button" disabled={busy} onClick={()=>run('reverse',{p_square:slot})}>Reverse manual approval</button>:
     !selected.completed&&<button type="button" disabled={busy} onClick={()=>run('approve',{p_square:slot})}>Approve completion</button>}
    <p>Choose a replacement from the inventory below.</p>
   </div>}
   <h3>Challenge inventory</h3>
   <label>Search challenges<input value={search} onChange={e=>setSearch(e.target.value)}/></label>
   <div className="supervisor-bingo-table"><table><thead><tr><th>Challenge</th><th>Requirements</th><th>Tracked by</th>{selected&&<th>Replace</th>}</tr></thead><tbody>
    {inventory.filter(g=>`${g.label} ${g.detail} ${tracking[g.evidence]||''}`.toLowerCase().includes(search.trim().toLowerCase())).map(g=>
     <tr key={g.id}><td>{g.label}</td><td>{g.detail}</td><td>{tracking[g.evidence]||g.evidence}</td>
      {selected&&<td>{available(g)&&<button type="button" disabled={busy} onClick={()=>{
       if(!selected.completed||window.confirm('Replace this completed square? Earned points will be kept.'))void run('replace',{p_square:slot,p_goal:g.id});
      }}>Use challenge</button>}</td>}</tr>)}
   </tbody></table></div>
   <details><summary>Create a manual challenge</summary>
    <form onSubmit={e=>{e.preventDefault();const fields=new FormData(e.currentTarget);
     void run('create',{p_title:fields.get('title'),p_detail:fields.get('detail')});}}>
     <label>Challenge title<input name="title" maxLength={80} required/></label>
     <label>Completion requirements<textarea name="detail" maxLength={400} required/></label>
     <button disabled={busy}>Create challenge</button>
    </form>
   </details>
   <details><summary>Supervisor history</summary>
    {data.history.length?<ul>{data.history.map(event=><li key={event.id}>
     {new Date(event.created_at).toLocaleString('en-US',{timeZone:'America/Los_Angeles'})} · {actions[event.action]}
     {event.square!==null&&` · Square ${event.square+1}`}
     {event.old_goal&&` · ${byId.get(event.old_goal)?.label||event.old_goal}`}
     {event.new_goal&&` · ${byId.get(event.new_goal)?.label||event.new_goal}`}
    </li>)}</ul>:<p>No supervisor actions yet.</p>}
   </details>
  </>}
 </section>;
}
