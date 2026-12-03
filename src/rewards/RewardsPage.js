import React,{useEffect,useRef,useState} from 'react';
import {TYPES,HELP,visibleRewards} from './model';
import {rewardsRequest} from './service';
import {openSession,closeSession} from '../supperMonitoring/service';
import './rewards.css';
import {CATEGORY_ICONS,points,rewardArt,rewardStatus,auctionOpen} from './marketplace';
import RewardDetails from './RewardDetails';
function RewardImage({reward}){
 const [failed,setFailed]=useState(false);
 const fallback=rewardArt(reward);
 const source=failed==='fallback'?null:failed?fallback:reward.image_url||fallback;
 if(!source)return <div className="sr-reward-art" aria-hidden="true"><span/></div>;
 return <img className="sr-reward-image" src={source}
  onError={()=>setFailed(source===fallback?'fallback':true)} loading="lazy" decoding="async" referrerPolicy="no-referrer" alt=""/>;
}

export function RewardsPage({data,preview=false,onlyReward,onBack,run,busy,error,message,onRefresh}){
 const [type,setType]=useState('all'),[drafts,setDrafts]=useState(true),[activityFilter,setActivityFilter]=useState(null);
 const [historyOpen,setHistoryOpen]=useState(false),[historyOnlyWins,setHistoryOnlyWins]=useState(false),[feedback,setFeedback]=useState(null);
 const historyRef=useRef(null),cardsRef=useRef(null);
 const activity=data?.activity||[];
 if(!preview&&(!data?.manager_enabled||!data?.launch_ready))return <section className="sr"><h1>SPARK Rewards</h1><p>Rewards is not available yet.</p>{onBack&&<button onClick={onBack}>Back to Daily Bites</button>}</section>;
 const available=onlyReward?data.catalog.filter(r=>r.id===onlyReward):data.catalog;
 const now=Date.now();
 const auctions=available.filter(r=>auctionOpen(r,now));
 const winning=auctions.filter(r=>r.auction?.leading);
 const outbid=auctions.filter(r=>Number(r.auction?.own_bid)>0&&!r.auction?.leading);
 const won=activity.filter(t=>t.auction_won&&!t.refunded);
 const activeBids=auctions.filter(r=>r.auction?.leading||activity.some(t=>t.reward_id===r.id&&t.kind==='bid'&&!t.refunded));
 const categories=[['all','All Rewards'],...Object.entries(TYPES)];
 const indicators=[['winning','In the lead',winning],['outbid','Outbid',outbid],['bids','Active bids',activeBids]];
 const ids=new Set(indicators.find(([key])=>key===activityFilter)?.[2].map(r=>r.id));
 const cards=visibleRewards(available,{preview,includeDrafts:preview&&drafts,type,now})
  .filter(r=>!activityFilter||ids.has(r.id));
 const contribution=new Map();
 for(const entry of activity){
  if(entry.kind==='contribute'&&!entry.refunded)contribution.set(entry.reward_id,(contribution.get(entry.reward_id)||0)+Number(entry.amount));
 }
 const jump=ref=>ref.current?.scrollIntoView?.({block:'nearest'});
 const history=historyOnlyWins?won:activity;
 function openHistory(wonOnly){
  setHistoryOpen(true);setActivityFilter(null);
  if(wonOnly)setHistoryOnlyWins(true);
  else setHistoryOnlyWins(false);
  jump(historyRef);
 }
 async function transact(action,payload){
  if(!await run(action,payload))return false;
  setFeedback({id:payload.id,action,key:Date.now()});
  return true;
 }
 return <section className="sr sr-manager sr-marketplace">
  <header className="sr-page-heading sr-market-header">
   <div>{preview&&<strong className="sr-preview-label">Supervisor Preview · Read-only</strong>}
    <h1>SPARK Rewards</h1><p>You've earned it. Now make it count!</p></div>
   <div className="sr-balance sr-market-balance">
    <span><span aria-hidden="true">⚡ </span>SPARK POINTS</span>
    <strong aria-label={data.location_id?`${points(data.balance)} SPARK Points`:undefined}>{data.location_id?points(data.balance):'Select a school'}</strong>
    <small>Available to spend</small>
   </div>
  </header>
  <div className="sr-market-tools">
   {onBack&&<button onClick={onBack}>← Back to Daily Bites</button>}
   {onRefresh&&<button disabled={busy} onClick={onRefresh}>Refresh rewards</button>}
  </div>
  {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
  {(indicators.some(([, ,items])=>items.length)||won.length>0)&&<nav className="sr-activity-strip" aria-label="My Reward Activity">
   {indicators.filter(([, ,items])=>items.length).map(([key,label,items])=><button type="button" key={key} data-tone={key}
    aria-pressed={activityFilter===key} onClick={()=>{setType('all');setActivityFilter(activityFilter===key?null:key);jump(cardsRef);}}>
    <strong>{items.length}</strong> {label}</button>)}
   {won.length>0&&<button type="button" onClick={()=>openHistory(true)}><strong>{won.length}</strong> Rewards won</button>}
  </nav>}
  <nav className="sr-filters" aria-label="Reward categories">{categories.map(([key,label])=><button key={key} aria-label={label} aria-pressed={type===key&&!activityFilter}
   onClick={()=>{setType(key);setActivityFilter(null);}}><span aria-hidden="true">{CATEGORY_ICONS[key]} </span>{label}</button>)}</nav>
  {preview&&<label className="sr-check"><input type="checkbox" checked={drafts} onChange={e=>setDrafts(e.target.checked)}/>Include unpublished and inactive rewards</label>}
  <div ref={cardsRef} className="sr-reward-grid">{cards.map(r=><article className="sr-reward" key={r.id} data-reward-type={r.type}>
   <RewardImage key={r.image_url||r.id} reward={r}/>
   <div className="sr-card-body">
    <div className="sr-card-status"><span>{CATEGORY_ICONS[r.type]} {TYPES[r.type]}</span>
     <details className="sr-help"><summary title={HELP[r.type]} aria-label={`About ${TYPES[r.type]}`}>?</summary><p>{HELP[r.type]}</p></details>
     {r.status==='draft'&&<strong>Draft</strong>}{!r.active&&<span>Inactive</span>}</div>
    <h2>{r.name}</h2>{r.description&&<p className="sr-reward-description">{r.description}</p>}
    <RewardDetails reward={r} school={data.location_id} marketplace balance={data.balance}
     ownContribution={r.own_contribution??contribution.get(r.id)??0}/>
    <RewardAction reward={r} preview={preview} run={run?transact:null} busy={busy} balance={data.balance}/>
    {feedback?.id===r.id&&<small key={feedback.key} className="sr-reward-feedback" role="status">
     {feedback.action==='claim'?'✦ Reward redeemed!':feedback.action==='bid'?'✓ Bid saved!':'✓ Contribution saved!'}</small>}
   </div></article>)}</div>
  {!cards.length&&<p role="status">No rewards in this category.</p>}
  {won.length>0&&<div className="sr-auction-wins" role="status">
   {won.map(entry=><p key={entry.request_id}><span className="sr-win-confetti" aria-hidden="true"/>✦ <strong>Congratulations! You won!</strong> {entry.reward_name}</p>)}
  </div>}
  <details ref={historyRef} className="sr-market-history" open={historyOpen} onToggle={e=>setHistoryOpen(e.currentTarget.open)}>
   <summary>My Rewards History {activity.length>0&&<small>{activity.length} recent transactions</small>}</summary>
   {historyOnlyWins&&<button type="button" onClick={()=>openHistory(false)}>Show all activity</button>}
   {history.length?<div className="sr-table"><table><thead><tr><th>Reward</th><th>Action</th><th>Points</th><th>Status</th></tr></thead>
    <tbody>{history.map(t=><tr key={t.request_id}><td>{t.reward_name}</td><td>{{claim:'Redemption',contribute:'Contribution',bid:'Auction bid'}[t.kind]||t.kind}</td>
     <td>{points(t.amount)}</td><td>{rewardStatus(t)}</td></tr>)}</tbody></table></div>:<p>No rewards activity.</p>}
  </details>
 </section>;
}

function RewardAction({reward:r,preview,run,busy,balance}){
 const [amount,setAmount]=useState('');
 const label=r.type==='wheel'?(Number(r.contributed)>=Number(r.config.goal)?'Spin unlocked':'Spin to Win'):r.type==='pool'?'Contribute Points':r.type==='fixed'?(r.claimed?'Claimed':'Redeem Reward'):'Place Bid';
 if(preview)return <button disabled title="Read-only Supervisor preview">{label}</button>;
 const remaining=Math.max(0,Number(r.config.goal||0)-Number(r.contributed||0));
 const nextBid=r.auction?.highest_bid?Number(r.auction.highest_bid)+Number(r.config.increment||1):Number(r.config.starting_bid||0);
 const disabled=busy||!run||r.fulfillment==='fulfilled'||r.fulfillment==='canceled'||(r.type==='fixed'&&(r.claimed||r.sold_out||r.config.sold_out||Number(balance)<Number(r.config.price)))||(['pool','wheel'].includes(r.type)&&remaining<=0);
 async function submit(event){event.preventDefault();const cost=r.type==='fixed'?Number(r.config.price):Number(amount||nextBid);if(!window.confirm(`${r.type==='auction'?'Reserve':'Spend'} ${cost.toLocaleString()} school SPARK Points for ${r.name}?${r.type==='auction'?' Points return automatically if your school is outbid.':''}`))return;
  if(await run(r.type==='fixed'?'claim':r.type==='auction'?'bid':'contribute',{id:r.id,revision:r.revision,amount:cost,confirmed:true}))setAmount('');
 }
 return <form onSubmit={submit} className="sr-reward-action">{r.type!=='fixed'&&<label>{r.type==='auction'?'Your bid (SPARK Points)':'Contribution (SPARK Points)'}<input type="number" required min={r.type==='auction'?nextBid:Number(r.config.minimum)||1} max={r.type==='auction'?2147483647:Math.min(remaining,Number(r.config.maximum)||2147483647)} step="1" value={amount} placeholder={r.type==='auction'?String(nextBid):''} disabled={disabled} onChange={e=>setAmount(e.target.value)}/></label>}<button disabled={disabled}>{label}</button></form>;
}
export default function ManagerRewards({location,employee,managerPin,onBack}){
 const [data,setData]=useState(null),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const latest=useRef(null);useEffect(()=>{latest.current=data;},[data]);
 const tokenRef=useRef(null),inFlight=useRef(false),requests=useRef(new Map()),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;let alive=true,token,timer;
  const refresh=async()=>{if(!alive||document.visibilityState==='hidden'||inFlight.current||!latest.current?.catalog.some(r=>r.type==='auction'&&!r.auction?.settled&&r.fulfillment!=='fulfilled'&&r.fulfillment!=='canceled'&&r.closes_at&&(!r.opens_at||Date.parse(r.opens_at)<=Date.now())))return;inFlight.current=true;try{const result=await rewardsRequest('manager_context',null,{},token);if(alive)setData(result);}catch{}finally{inFlight.current=false;}};
  (async()=>{try{token=await openSession(location,employee,managerPin);if(!alive){await closeSession(token);return;}tokenRef.current=token;const result=await rewardsRequest('manager_context',null,{},token);if(alive){setData(result);timer=setInterval(refresh,30000);}}catch(e){if(alive)setError(e.message);}})();
  return()=>{alive=false;mounted.current=false;clearInterval(timer);tokenRef.current=null;if(token)closeSession(token).catch(()=>{});};
 },[location,employee,managerPin]);
 async function run(action,payload={}){if(!tokenRef.current||inFlight.current)return false;inFlight.current=true;setBusy(true);setError('');setMessage('');
  const key=JSON.stringify([action,payload.id,payload.amount]);if(action!=='manager_context'&&!requests.current.has(key))requests.current.set(key,crypto.randomUUID());
  try{const result=await rewardsRequest(action,null,{...payload,...(action!=='manager_context'?{request_id:requests.current.get(key)}:{})},tokenRef.current);requests.current.delete(key);if(mounted.current){setData(result);setMessage(action==='manager_context'?'Updated.':'Saved. School points and rewards activity are updated.');}return true;}
  catch(e){if(mounted.current){setError(e.message);try{const latest=await rewardsRequest('manager_context',null,{},tokenRef.current);if(mounted.current)setData(latest);}catch{}}return false;}
  finally{inFlight.current=false;if(mounted.current)setBusy(false);}
 }
 if(!data)return <section className="sr"><h1>SPARK Rewards</h1>{error?<p role="alert">{error}</p>:<p>Checking Rewards availability...</p>}<button onClick={onBack}>Back to Daily Bites</button></section>;
 return <RewardsPage data={data} onBack={onBack} run={run} busy={busy} error={error} message={message} onRefresh={()=>run('manager_context')}/>;
}
