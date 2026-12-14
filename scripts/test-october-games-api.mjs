import assert from 'node:assert/strict';
import sharp from 'sharp';
import {createHandler,previewEnabled,productionEnabled} from '../api/october-games.js';
import {makePieces,maskSvg} from '../lib/octoberGeometry.js';
let checks=0;const check=(a,b)=>{assert.deepEqual(a,b);checks++;};
check(previewEnabled({VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'main'}),false);
check(previewEnabled({VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'spark-development'}),true);
check(previewEnabled({VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'unrelated'}),false);
check(productionEnabled({VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'main'}),true);
check(productionEnabled({VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'main'}),false);
check(productionEnabled({VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'unrelated'}),false);
const area=t=>Math.abs(t[0][0]*(t[1][1]-t[2][1])+t[1][0]*(t[2][1]-t[0][1])+t[2][0]*(t[0][1]-t[1][1]))/2;
for(let i=0;i<30;i++){const pieces=makePieces();check(pieces.length,32);assert(Math.abs(pieces.reduce((sum,p)=>sum+area(p),0)-1000000)<.001);checks++;assert(pieces.every(t=>area(t)>0&&t.every(p=>p.every(n=>n>=0&&n<=1000))));checks++;}
assert.notDeepEqual(makePieces(),makePieces());checks++;
const raster=await sharp({create:{width:80,height:60,channels:3,background:'#ff0000'}}).webp().toBuffer();
const pieces=makePieces();const calls=[];let invalid=false;
const db={storage:{from:name=>{check(name,'october-games-dev');return {
 upload:async(path,bytes,opts)=>{calls.push(['upload',path,bytes,opts]);return{};},remove:async paths=>{calls.push(['remove',paths]);return{};},
 createSignedUrls:async paths=>({data:paths.map(path=>({path,signedUrl:'https://private.test/'+path}))}),
 createSignedUrl:async path=>{calls.push(['signed',path]);return{data:{signedUrl:'https://private.test/'+path}};},download:async()=>({data:new Blob([raster])})};}},
 rpc:async(name,args)=>{calls.push(['rpc',args]);check(name,'october_games_dev');if(args.p_token==='invalid'||invalid)return{error:{message:'Invalid session'}};
  if(args.p_action==='authorize')return{data:{admin:args.p_pin==='admin'}};
  return{data:{admin:args.p_pin==='admin',entries:[{photo_path:'approved.webp'}],rounds:[{id:1,photo_path:'secret.webp',pieces,unlocked:0},{id:2,photo_path:null,pieces:null,unlocked:0}]}};
 }};
async function request(body,enabled=true,method='POST'){let status,result;await createHandler(db,enabled)({method,body},{setHeader(){},status(s){status=s;return this;},json(v){result=v;return this;}});return{status,result};}
check((await request({},false)).status,404);check(calls.length,0);check((await request({},true,'GET')).result.enabled,true);
check((await request({action:'submit',token:'invalid',photo:{base64:raster.toString('base64')}})).status,400);check(calls.filter(c=>c[0]==='upload').length,0);
let res=await request({action:'submit',token:'manager',payload:{photo_path:'evil.webp',pieces:['evil']},photo:{base64:raster.toString('base64')}});
check(res.status,200);const submitted=calls.find(c=>c[0]==='rpc'&&c[1].p_action==='submit')[1].p_payload;assert.match(submitted.photo_path,/\.webp$/);check(submitted.pieces,undefined);
check(res.result.entries[0].photo_path,undefined);check(res.result.rounds[0].photo_path,undefined);check(res.result.rounds[1].photo_url,undefined);
check(calls.some(c=>c[0]==='signed'&&c[1]==='secret.webp'),false);
const image=Buffer.from(res.result.rounds[0].photo_url.split(',')[1],'base64');const {data:raw,info}=await sharp(image).raw().toBuffer({resolveWithObject:true});
check(info.channels,3);for(let i=0;i<raw.length;i+=3){assert.deepEqual([...raw.subarray(i,i+3)],[23,23,23]);}checks++;
const full=await sharp(raster).ensureAlpha().composite([{input:maskSvg(pieces,32,80,60),blend:'dest-in'}]).png().toBuffer();assert((await sharp(full).stats()).channels[3].mean>254);checks++;
const before=calls.filter(c=>c[0]==='upload').length;res=await request({action:'round',token:'manager',photo:{base64:raster.toString('base64')}});check(res.status,400);check(calls.filter(c=>c[0]==='upload').length,before);
res=await request({action:'round',pin:'admin',payload:{id:1},photo:{base64:raster.toString('base64')}});check(res.status,200);
const roundPayload=calls.find(c=>c[0]==='rpc'&&c[1].p_action==='round')[1].p_payload;check(roundPayload.pieces.length,32);
check((await request({action:'submit',token:'manager',photo:{base64:Buffer.from('<svg/>').toString('base64')}})).status,400);
let liveStatus,liveData;const liveDb={...db,rpc:async(name,args)=>{check(name,'october_games_live');return {data:{admin:true,entries:[],rounds:[],old_photo:'keep-shared.webp'}};}};
const removes=calls.filter(c=>c[0]==='remove').length;
await createHandler(liveDb,true,true)({method:'POST',body:{action:'list',pin:'admin'}},{setHeader(){},status(s){liveStatus=s;return this;},json(v){liveData=v;return this;}});
check(liveStatus,200);check(liveData.production,true);check(calls.filter(c=>c[0]==='remove').length,removes);
console.log(`PASS ${checks} assertions: preview-only server, authorized uploads, re-encoding, 32 randomized triangles with complete coverage, private originals, unrecoverable hidden pixels, future-image privacy, server-owned paths and geometry.`);
const monthly=await request({action:'collection_round',pin:'admin',payload:{piece_count:12,difficulty:2,layout_seed:1234,piece_costs:Array(12).fill(4),pieces:['untrusted']}});check(monthly.status,200);
const designed=calls.filter(c=>c[0]==='rpc'&&c[1].p_action==='collection_round').at(-1)[1].p_payload;
check(designed.pieces.length,12);check(designed.piece_costs,Array(12).fill(4));check(designed.layout_seed,1234);
check((await request({action:'collection_round',pin:'admin',payload:{piece_count:12,difficulty:2,layout_seed:1234,piece_costs:Array(12).fill(99)}})).status,400);
console.log('PASS monthly API: server-generated layout, retained manual costs, invalid costs rejected.');
const arbitraryMask=await sharp({create:{width:100,height:50,channels:3,background:'#ff0000'}}).ensureAlpha().composite([{input:maskSvg([[[0,0],[500,0],[500,1000],[0,1000]],[[500,0],[1000,0],[1000,1000],[500,1000]]],1,100,50,[1]),blend:'dest-in'}]).png().toBuffer();
const arbitraryBytes=await sharp(arbitraryMask).flatten({background:'#171717'}).raw().toBuffer();
assert.deepEqual([...arbitraryBytes.subarray((25*100+10)*3,(25*100+10)*3+3)],[23,23,23]);
assert.deepEqual([...arbitraryBytes.subarray((25*100+80)*3,(25*100+80)*3+3)],[255,0,0]);
console.log('PASS: only the selected non-prefix piece reveals image pixels.');

check((await request({action:'collection_round',pin:'admin',payload:{piece_count:48,difficulty:3,layout_seed:1234,piece_costs:Array(48).fill(3)}})).status,200);
check((await request({action:'collection_round',pin:'admin',payload:{piece_count:49,difficulty:3,layout_seed:1234,piece_costs:Array(49).fill(3)}})).status,400);
console.log('PASS: server permits 48 pieces and rejects 49.');

const signedBatches=[];
const reviewDb={
 storage:{from:()=>({createSignedUrls:async paths=>{
  signedBatches.push(paths);
  return {data:paths.map(path=>({path,signedUrl:'https://private.test/'+path}))};
 }})},
 rpc:async(_name,args)=>{
  assert.equal(args.p_payload.compact_response,undefined);
  if(args.p_pin!=='admin')return {error:{message:'Supervisor authorization required'}};
  return {data:{
   admin:true,entries:[{id:'entry',state:'approved',photo_path:'entry.webp'}],
   rounds:[{id:1,photo_path:'mystery-1.webp'},{id:2,photo_path:'mystery-2.webp'}],
   showdowns:{rounds:[{photos:[{photo_path:'challenger.webp'}]}]},
  }};
 },
};
async function supervisorRequest(action,pin='admin'){
 let result,status;
 await createHandler(reviewDb,true)({method:'POST',body:{action,pin,payload:{id:'entry',compact_response:true}}},{
  setHeader(){},status(value){status=value;return this;},json(value){result=value;},
 });
 return {result,status};
}
const listed=await supervisorRequest('list');
assert.equal(listed.status,200);
assert.deepEqual(signedBatches.splice(0),[['entry.webp','challenger.webp','mystery-1.webp','mystery-2.webp']]);
assert.match(listed.result.rounds[1].photo_url,/mystery-2/);
const reviewed=await supervisorRequest('review');
assert.equal(reviewed.status,200);
assert.deepEqual(reviewed.result.review_update,{id:'entry',state:'approved'});
assert.equal(signedBatches.length,0);
const showdown=await supervisorRequest('showdown_approve');
assert.equal(showdown.status,200);
assert.equal(showdown.result.showdown_review_update,true);
assert.deepEqual(signedBatches.splice(0),[['challenger.webp']]);
assert.equal((await supervisorRequest('review','invalid')).status,400);
assert.equal(signedBatches.length,0);
console.log('PASS: one cold photo batch for supervisor Games, zero signing for ordinary review, and Showdown-only signing for challenge approvals.');
