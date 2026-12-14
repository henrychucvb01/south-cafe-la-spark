import {makeMonthlyPieces,initialCosts,seededRandom} from '../lib/monthlyPuzzleGeometry.js';
import {createGamesPhotoCache} from '../lib/gamesPhotoCache.js';
import {supervisorPhotoLibrary} from '../lib/supervisorPhotoLibrary.js';
import {sideQuestGallery} from '../lib/sideQuestGallery.js';
import {serverDatabase} from '../src/security/databaseEnvironment.js';
import {createClient} from '@supabase/supabase-js';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {makePieces,maskSvg} from '../lib/octoberGeometry.js';

export function previewEnabled(env=process.env){
 return env.VERCEL_ENV==='preview' && ['spark-development','development'].includes(env.VERCEL_GIT_COMMIT_REF);
}
export function productionEnabled(env=process.env){return env.VERCEL_ENV==='production'&&env.VERCEL_GIT_COMMIT_REF==='main';}
const deployedPhotoCaches=new Map();
export function createHandler(db,enabled=previewEnabled(),production=false,photoCache=createGamesPhotoCache()){
 return async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(!enabled)return res.status(404).json({error:'October Games is available only in SPARK Development.'});
  if(req.method==='GET')return res.status(200).json({enabled:true,mode:production?'production':'preview'});
  if(req.method!=='POST')return res.status(405).json({error:'Use POST.'});
  const {action='list',token,pin,photo,payload={}}=req.body||{};
  const bucket=db.storage.from('october-games-dev');let staged;
  const rpc=async(action,content)=>{
   const {data,error}=await db.rpc(production?'october_games_live':'october_games_dev',{p_action:action,p_token:token||null,p_pin:pin||null,p_payload:content||{}});
   if(error)throw Error(error.code==='PGRST202'?'October Games development database setup is pending. Your existing SPARK features are unaffected.':error.message);return data;
  };
  try{
   if(['photo_library','photo_library_download'].includes(action))return res.status(200).json(await supervisorPhotoLibrary({db,bucket,photoCache,pin,production,action,payload}));
   if(action==='side_quest_gallery'){const gallery=await rpc('list');return res.status(200).json(await sideQuestGallery(gallery,{createSignedUrls:paths=>photoCache.signedUrls(bucket,paths)}));}

   // Never accept a caller-provided storage path or puzzle arrangement.
   const {compact_response:compactResponse,...content}=payload;delete content.photo_path;delete content.expected_photo_path;delete content.pieces;
   if(action==='photo_rotate'){
    if(photo)throw Error('Unexpected photo.');
    if(![90,180,270].includes(content.angle))throw Error('Choose a quarter-turn rotation.');
    const snapshot=await rpc('list');
    if(!snapshot.admin)throw Error('Supervisor authorization required.');
    const entry=snapshot.entries?.find(e=>e.id===content.id);
    if(!entry||entry.state!=='pending'||entry.revision!==content.revision)throw Error('Submission changed. Refresh before rotating.');
    if(!entry.photo_path)throw Error('Submission photo is missing.');
    const {data:original,error:downloadError}=await bucket.download(entry.photo_path);
    if(downloadError||!original)throw Error('Could not load the submission photo.');
    const bytes=await sharp(Buffer.from(await original.arrayBuffer()),{limitInputPixels:20000000}).rotate(content.angle).webp({quality:90}).toBuffer();
    staged=`${randomUUID()}/${randomUUID()}.webp`;
    const {error}=await bucket.upload(staged,bytes,{contentType:'image/webp',upsert:false});
    if(error)throw Error('Could not save the rotated photo.');
    content.photo_path=staged;content.expected_photo_path=entry.photo_path;
   }
   if(photo){
    if(!['submit','round','collection_round','showdown_submit'].includes(action))throw Error('Unexpected photo.');
    const actor=await rpc('authorize');
    if(['round','collection_round'].includes(action)&&!actor.admin)throw Error('Supervisor authorization required.');
    if(typeof photo.base64!=='string'||photo.base64.length>2800000||!/^[A-Za-z0-9+/]+={0,2}$/.test(photo.base64))throw Error('Choose a photo under 2 MB.');
    const input=Buffer.from(photo.base64,'base64');
    const metadata=await sharp(input,{limitInputPixels:20000000}).metadata();
    if(!['webp','jpeg','png'].includes(metadata.format))throw Error('Choose a JPEG, PNG or WebP image.');
    // Re-encode server-side too: guarantees stripped metadata and bounded dimensions.
    const bytes=await sharp(input,{limitInputPixels:20000000}).rotate().resize({width:1200,height:1200,fit:'inside',withoutEnlargement:true}).webp({quality:70}).toBuffer();
    staged=`${randomUUID()}/${randomUUID()}.webp`;
    const {error}=await bucket.upload(staged,bytes,{contentType:'image/webp',upsert:false});
    if(error)throw Error('Photo upload failed. Try again.');
    content.photo_path=staged;
    if(action==='round')content.pieces=makePieces();
   }
   if(action==='collection_round'){
    const seed=content.layout_seed==null?Math.floor(Math.random()*2147483647):Number(content.layout_seed);
    if(!Number.isInteger(seed)||seed<0||seed>2147483647)throw Error('Invalid puzzle seed.');
    content.layout_seed=seed;content.pieces=makeMonthlyPieces(Number(content.piece_count),seededRandom(seed));
    if(content.piece_costs==null)content.piece_costs=initialCosts(content.pieces,content.difficulty);
    if(!Array.isArray(content.piece_costs)||content.piece_costs.length!==content.pieces.length||content.piece_costs.some(n=>!Number.isInteger(n)||n<1||n>5))throw Error('Choose 1–5 credits for each piece.');
   }
   const rpcStarted=performance.now();
   const data=await rpc(['badge','announcements'].includes(action)?'list':action,content);
   const rpcMs=performance.now()-rpcStarted;
   if(staged&&data?.unused_showdown_photo)await bucket.remove([staged]);
   staged=null;delete data.unused_showdown_photo;
   // Existing photo paths may be referenced by both launch and preview data. Keep replaced originals private.
   if(data && !Array.isArray(data))data.production=production;
   delete data.old_photo;
   if(action==='showdown_poll')return res.status(200).json(data);
   if(action==='authorize')return res.status(200).json(data);
   if(action==='badge')return res.status(200).json({participating:data.participating,new_challenge:data.new_challenge});
   // The banner needs metadata only. Do not sign photos or render mystery masks.
   if(action==='announcements')return res.status(200).json({participating:data.participating,server_time:data.server_time,game_cycles:data.game_cycles,game_waves:data.game_waves});
   // A review changes metadata, not the uploaded image. Return the saved entry
   // without signing unrelated photos or making the UI wait for them.
   if(action==='review'&&data.admin&&compactResponse===true){
    const entry=data.entries?.find(e=>e.id===content.id);
    if(entry){
     const {photo_path,...reviewedEntry}=entry;
     res.setHeader('Server-Timing',`games_db;dur=${rpcMs.toFixed(1)}`);
     return res.status(200).json({review_update:reviewedEntry,server_time:data.server_time,
      settings:data.settings,quests:data.quests,game_cycles:data.game_cycles,game_waves:data.game_waves,
      game_wave_wins:data.game_wave_wins,rewards:data.rewards,unlock_events:data.unlock_events});
    }
   }
   // A Showdown review can create a voting round and introduce its photos.
   // Refresh that section, while leaving unrelated contest and puzzle media alone.
   const showdownReview=data.admin&&compactResponse===true&&
    ['showdown_approve','showdown_reject'].includes(action)&&data.showdowns;
   const mediaStarted=performance.now();
   const targets=(data.showdowns?.submissions||[]).filter(s=>s.target_photo).map(s=>({parent:s,photo_path:s.target_photo}));
   const photoEntries=[...(showdownReview?[]:[...(data.door_history_detail?.entries||[]),...(data.entries||[]),...(data.admin?data.mystery_drafts||[]:[])]),...(data.showdowns?.rounds||[]).flatMap(r=>r.photos||[]),...(data.showdowns?.submissions||[]),...(data.showdowns?.champions||[]),...targets];
   const rounds=showdownReview?[]:data.rounds||[];
   photoEntries.push(...rounds.filter(r=>data.admin||r.solved_at));
   const paths=[...new Set(photoEntries.filter(e=>e.photo_path).map(e=>e.photo_path))];
   const urls=new Map();
   if(paths.length){const {data:signed,error}=await photoCache.signedUrls(bucket,paths);if(error)throw Error('Could not load submission photos.');for(const url of signed)urls.set(url.path,url.signedUrl);}
   for(const e of photoEntries){
    if(e.photo_path){e.photo_url=urls.get(e.photo_path);if(!e.photo_url)throw Error('Could not load a photo.');}
    delete e.photo_path;
   }
   for(const target of targets){target.parent.target_photo_url=target.photo_url;delete target.parent.target_photo;}
   for(const r of rounds){
    if(r.photo_path){
      // Include every reveal input: another school's unlocks must never leak.
      const maskKey='mask:'+JSON.stringify([r.photo_path,r.pieces,r.unlocked,r.revealed_indices]);
      r.photo_url=await photoCache.remember(maskKey,async()=>{
      const bytes=await photoCache.remember('source:'+r.photo_path,async()=>{
       const {data:blob,error}=await bucket.download(r.photo_path);if(error)throw Error('Could not load the mystery.');
       return Buffer.from(await blob.arrayBuffer());
      });const meta=await sharp(bytes).metadata();
      const masked=await sharp(bytes).ensureAlpha().composite([{input:maskSvg(r.pieces,r.unlocked,meta.width,meta.height,r.revealed_indices),blend:'dest-in'}]).png().toBuffer();
      // Flatten in a separate pass so even fully transparent RGB channels cannot
      // carry hidden pixels that a client could recover by editing the alpha.
      const safe=await sharp(masked).flatten({background:'#171717'}).png().toBuffer();
      return `data:image/png;base64,${safe.toString('base64')}`;
      });
    }
    delete r.photo_path;
    // Coordinates are harmless; retaining them lets the UI outline unrevealed pieces.
   }
   res.setHeader('Server-Timing',`games_db;dur=${rpcMs.toFixed(1)}, games_media;dur=${(performance.now()-mediaStarted).toFixed(1)}`);
   if(showdownReview)return res.status(200).json({showdown_review_update:true,
    server_time:data.server_time,showdowns:data.showdowns,quests:data.quests});
   return res.status(200).json(data);
  }catch(error){if(staged)await bucket.remove([staged]).catch(()=>{});return res.status(400).json({error:error.message||'October Games could not be saved.'});}
 };
}
export default async function handler(req,res){
 const production=productionEnabled();
 if(!previewEnabled()&&!production)return createHandler(null,false)(req,res);
 let configuration;
 try {configuration=serverDatabase(process.env);} catch(error) {return res.status(503).json({error:error.message});}
 const key=configuration.key;
 if(!key)return res.status(503).json({error:'October Games storage is not configured.'});
 const scope=configuration.url+':'+production;
 if(!deployedPhotoCaches.has(scope))deployedPhotoCaches.set(scope,createGamesPhotoCache());
 return createHandler(createClient(configuration.url,key,{auth:{persistSession:false,autoRefreshToken:false}}),true,production,deployedPhotoCaches.get(scope))(req,res);
}
