import React,{useState} from 'react';
import {TYPES,numericFields,REWARD_ICONS,defaultSegments,wheelError} from './model';
import {prepareGamePhoto} from '../octoberGames/service';
import WheelBuilder from './WheelBuilder';
const localDate=value=>{if(!value)return '';const d=new Date(value);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
export default function RewardEditor({reward,busy,onSave,onCancel}){
 const [r,setR]=useState(()=>({...reward,config:{...(reward.type==='auction'&&!reward.id?{anti_sniping:true,trigger_minutes:2,extension_minutes:2}:{}),...reward.config}})),[error,setError]=useState(''),[photo,setPhoto]=useState(null),[preparing,setPreparing]=useState(false);
 const update=(key,value)=>setR({...r,[key]:value}),config=(key,value)=>setR({...r,config:{...r.config,[key]:value}});
 return <form className="sr-editor" onSubmit={async e=>{e.preventDefault();setError('');if(r.type==='wheel'){const invalid=wheelError(r.config,r.active);if(invalid){setError(invalid);return;}}try{if(!await onSave(photo?{...r,image_upload:{base64:photo.base64}}:r))setError('Could not save. Your changes are still here.');}catch(e){setError(e.message);}}}><h2>{r.id?'Edit Reward':'Create Reward'}</h2>{error&&<p role="alert">{error}</p>}<div className="sr-form-grid">
  <label>Reward name<input required maxLength={100} value={r.name} onChange={e=>update('name',e.target.value)}/></label><label>Reward type<select value={r.type} onChange={e=>{const type=e.target.value;setR({...r,type,config:{...r.config,...(type==='wheel'&&!r.config.segments?{wheel_type:'pull',session_limit:20,segments:defaultSegments('pull')}:{}),...(type==='auction'?{anti_sniping:true,trigger_minutes:2,extension_minutes:2,...r.config}:{})}});}}>{Object.entries(TYPES).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></label>
  <label className="sr-wide">Description<textarea aria-label="Description" maxLength={2000} value={r.description} onChange={e=>update('description',e.target.value)}/></label>
  <fieldset className="sr-wide sr-icon-picker"><legend>Reward icon</legend><div role="group" aria-label="Reward icon choices">{(REWARD_ICONS.some(([icon])=>icon===r.icon)||!r.icon?REWARD_ICONS:[...REWARD_ICONS,[r.icon,'Existing custom icon']]).map(([icon,label])=><button type="button" key={icon} aria-label={label} title={label} aria-pressed={(r.icon||'🎁')===icon} onClick={()=>update('icon',icon)}>{icon}</button>)}</div></fieldset>
  <div className="sr-wide sr-image-editor">
   {(photo?.preview||r.image_url)&&<img src={photo?.preview||r.image_url} alt="Reward image preview" referrerPolicy="no-referrer"/>}
   <label>{photo||r.image_url?'Replace reward image':'Upload reward image'}
    <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy||preparing} onChange={async e=>{
     const file=e.target.files?.[0];if(!file)return;
     setPreparing(true);setError('');
     try{setPhoto(await prepareGamePhoto(file));}catch(error){setError(error.message);}finally{setPreparing(false);}
    }}/></label>
   {(photo||r.image_url)&&<button type="button" disabled={preparing||busy} onClick={()=>{setPhoto(null);update('image_url','');}}>Remove image</button>}
   {preparing&&<small role="status">Preparing image…</small>}
  </div>
  {r.image_url&&<label className="sr-wide">Existing image URL<input type="url" value={r.image_url} onChange={e=>update('image_url',e.target.value)}/></label>}
  {numericFields[r.type].map(([key,label])=><label key={key}>{label}<input type="number" min="1" max="2147483647" step="1" value={r.config[key]??''} onChange={e=>config(key,e.target.value===''?null:Number(e.target.value))}/></label>)}
  {r.type==='auction'&&<div className="sr-wide sr-form-grid"><label>Opens<input type="datetime-local" value={localDate(r.opens_at)} onChange={e=>update('opens_at',e.target.value?new Date(e.target.value).toISOString():null)}/></label><label>Closes<input type="datetime-local" value={localDate(r.closes_at)} onChange={e=>update('closes_at',e.target.value?new Date(e.target.value).toISOString():null)}/></label></div>}
  {r.type==='pool'&&<label className="sr-check"><input type="checkbox" checked={!!r.config.show_names} onChange={e=>config('show_names',e.target.checked)}/>Show contributor names to managers</label>}
  {r.type==='auction'&&<><label className="sr-check sr-wide"><input type="checkbox" checked={r.config.anti_sniping!==false} onChange={e=>config('anti_sniping',e.target.checked)}/>Anti-sniping protection</label><div className="sr-wide sr-form-grid">{[['trigger_minutes','Trigger window'],['extension_minutes','Extension duration']].map(([key,label])=><label key={key}>{label}<select disabled={r.config.anti_sniping===false} value={r.config[key]??2} onChange={e=>config(key,Number(e.target.value))}>{[1,2,3,5,10].map(n=><option value={n} key={n}>{n} {n===1?'minute':'minutes'}</option>)}</select></label>)}</div></>}
  {r.type==='wheel'&&<div className="sr-wide"><WheelBuilder config={r.config} busy={busy} onChange={value=>setR({...r,config:value})}/></div>}
  <div className="sr-wide sr-actions"><label className="sr-check"><input type="checkbox" checked={r.fulfillment==='fulfilled'} onChange={e=>update('fulfillment',e.target.checked?'fulfilled':'not_started')}/>Fulfilled</label>
  <label className="sr-check"><input type="checkbox" checked={r.active} onChange={e=>setR({...r,active:e.target.checked,status:e.target.checked?'published':'draft'})}/>Active</label></div>
 </div><div className="sr-actions"><button disabled={busy||preparing}>Save Reward</button><button type="button" disabled={busy} onClick={onCancel}>Cancel</button></div></form>;
}
