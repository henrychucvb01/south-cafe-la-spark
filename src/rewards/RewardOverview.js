import React,{useState} from 'react';
import {TYPES} from './model';
import {CATEGORY_ICONS,points} from './marketplace';

export default function RewardOverview({catalog,activity,selected,onSelect}){
 const [showAll,setShowAll]=useState(false);
 const rewards=showAll?catalog:catalog.filter(r=>r.active||r.id===selected||activity.some(t=>t.reward_id===r.id));
 return <section className="sr-overview" aria-label="Reward overview">
  <div className="sr-overview-heading"><h2>Reward overview</h2>
   {rewards.length<catalog.length||showAll?<button type="button" onClick={()=>setShowAll(!showAll)}>{showAll?'Show active and recent':'Show all rewards'}</button>:null}
  </div>
  <div className="sr-overview-grid">
   {rewards.map(r=>{
    const entries=activity.filter(t=>t.reward_id===r.id);
    const redemption=entries.find(t=>t.kind==='claim'&&!t.refunded);
    const winner=entries.find(t=>t.auction_won&&!t.refunded);
    const goal=Number(r.config.goal)||0,total=Number(r.contributed)||0;
    const isPool=r.type==='pool'||r.type==='wheel';
    const status=r.fulfillment==='fulfilled'?'Fulfilled':r.fulfillment==='canceled'?'Canceled':!r.active?'Inactive':
     r.type==='fixed'?(r.sold_out||r.config.sold_out?'Sold out':redemption?'Redeemed':'Available'):
     r.type==='auction'?(winner?'Winner confirmed':r.auction?.settled?'Closed':r.auction?.reserve_met?'Reserve met':'Reserve not met'):
     goal&&total>=goal?'Goal reached':'Contributions open';
    return <button className="sr-overview-card" type="button" key={r.id} aria-pressed={selected===r.id} onClick={()=>onSelect(r.id)}>
     <small>{CATEGORY_ICONS[r.type]} {TYPES[r.type]}</small>
     <strong>{r.name}</strong>
     <span>{r.type==='auction'?`${points(r.auction?.highest_bid)} points bid`:
      isPool?`${points(total)} / ${points(goal)} points`:redemption?`Redeemed by ${redemption.school_name||'a school'}`:`${points(r.config.price)} SPARK Points`}</span>
     {isPool&&goal>0&&<span className="sr-market-progress" role="progressbar" aria-label={`${r.name} goal progress`}
      aria-valuenow={Math.min(100,Math.floor(total/goal*100))}><span style={{width:`${Math.min(100,total/goal*100)}%`}}/></span>}
     <small>{winner?`${status} · ${winner.school_name}`:status}{entries.length>0?` · ${entries.length} recent`:''}</small>
    </button>;
   })}
  </div>
 </section>;
}
