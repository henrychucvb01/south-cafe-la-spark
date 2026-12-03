import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {imageBytes} from './spotlight.js';
import {createClient} from '@supabase/supabase-js';
import {serverDatabase} from '../src/security/databaseEnvironment.js';
export const developmentEnabled=env=>env.REWARDS_DEVELOPMENT==='true'&&env.VERCEL_ENV!=='production';
export const productionSupervisorEnabled=env=>env.VERCEL_ENV==='production'&&env.VERCEL_GIT_COMMIT_REF==='main';
const supervisorActions=new Set(['context','settings','save','duplicate']);
const liveSupervisorActions=new Set([...supervisorActions,'cancel','fulfill','settle','start_session','spin','close_session']);
const liveManagerActions=new Set(['manager_context','claim','contribute','bid']);
export function createRewardsHandler(db,enabled=false,rpcName='spark_rewards_dev'){return async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(!enabled)return res.status(404).json({available:false,error:'Rewards development is not available.'});
 if(req.method==='GET'){
  if(rpcName==='spark_rewards_live'){
   try{const {data,error}=await db.rpc(rpcName,{p_action:'capabilities'});if(error||data?.protocol_version!==2||data?.supervisor_available!==true)return res.status(404).json({available:false});return res.status(200).json({available:true,supervisor_only:false,manager_enabled:data.manager_enabled===true});}catch{return res.status(404).json({available:false});}
  }
  if(rpcName==='spark_rewards_supervisor'){
   try{const {data,error}=await db.rpc(rpcName,{p_action:'capabilities'});if(error||data?.supervisor_available!==true||data?.protocol_version!==1||data?.manager_enabled!==false)return res.status(404).json({available:false});return res.status(200).json({available:true,supervisor_only:true,manager_enabled:false});}catch{return res.status(404).json({available:false});}
  }
  return res.status(200).json({available:true});
 }
 if(req.method!=='POST')return res.status(405).json({error:'Use POST.'});
 let staged;
 const bucket=()=>db.storage.from('spark-reward-art');
 try{
  const {action='context',pin,token,payload={}}=req.body||{};
  const production=rpcName==='spark_rewards_supervisor';
  if(rpcName==='spark_rewards_live'&&((!liveSupervisorActions.has(action)&&!liveManagerActions.has(action))||(liveSupervisorActions.has(action)&&!pin)||(liveManagerActions.has(action)&&!token)))return res.status(403).json({error:'Use the appropriate Supervisor or manager sign-in.'});
  if(production&&(!supervisorActions.has(action)||typeof pin!=='string'||!pin))return res.status(403).json({error:'Supervisor access only. Manager participation and real awards are not enabled.'});
  const {image_upload:photo,...content}=payload;
  if(photo){
   if(action!=='save'||!pin)return res.status(403).json({error:'Supervisor access required to upload reward images.'});
   const verification=await db.rpc('verify_supervisor_pin',{p_pin:pin});
   if(verification.error||verification.data!==true)return res.status(403).json({error:'Supervisor access required to upload reward images.'});
   const {bytes}=imageBytes(photo);
   const thumb=await sharp(bytes,{limitInputPixels:12000000}).rotate().resize(640,380,{fit:'cover',withoutEnlargement:true}).webp({quality:78}).toBuffer();
   const path=`${randomUUID()}.webp`;
   const upload=await bucket().upload(path,thumb,{contentType:'image/webp',cacheControl:'31536000',upsert:false});
   if(upload.error)throw Error('Reward image upload failed. Please try again.');
   staged=path;
   content.image_url=bucket().getPublicUrl(path).data.publicUrl;
  }
  const args={p_action:action,p_pin:pin||null,p_payload:content};
  if(!production)args.p_token=token||null;
  const {data,error}=await db.rpc(rpcName,args);
  if(error)throw Error(error.message);
  staged=null;
  return res.status(200).json(data);
 }catch(e){
  if(staged)await bucket().remove([staged]).catch(()=>{});
  return res.status(400).json({error:e.message||'Rewards could not be loaded.'});
 }
};}
let handler;
export default async function rewards(req,res){
 const production=productionSupervisorEnabled(process.env);
 if(!production&&!developmentEnabled(process.env))return createRewardsHandler(null,false)(req,res);
 try{if(!handler){const cfg=serverDatabase(process.env);handler=createRewardsHandler(createClient(cfg.url,cfg.key,{auth:{persistSession:false}}),true,production?'spark_rewards_live':'spark_rewards_dev');}return handler(req,res);}catch{return res.status(503).json({error:'Rewards configuration is not available.'});}
}
