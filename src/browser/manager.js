import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import {env} from '../config/env.js';
import {runtime} from '../config/settings.js';
import {Link,Session,log} from '../models/index.js';
import {createEgress} from './egress.js';
import {launchChrome,openContext,applyInput,validateInput,VIEW} from './chrome.js';
const exec=promisify(execFile);
const safeSend=(ws,x)=>{if(ws?.readyState===1&&ws.bufferedAmount<2_000_000)ws.send(JSON.stringify(x))};
export class Manager{
 constructor({sessionStore=Session,linkStore=Link,logger=log,launch=launchChrome,open=openContext,egressFactory=createEgress}={}){this.Session=sessionStore;this.Link=linkStore;this.logger=logger;this.launch=launch;this.open=open;this.egressFactory=egressFactory;this.entries=new Map();this.browser=null;this.egress=null;this.launching=null;this.launches=0;this.timer=null;this.stopping=false;this.rssMb=0;this.cpu=0;this.sweeping=false;}
 start(){this.timer=setInterval(()=>{if(this.sweeping)return;this.sweeping=true;void this.sweep().catch(e=>console.error('Session sweep:',e.message)).finally(()=>this.sweeping=false)},5000);this.timer.unref();}
 counts(){return {active:[...this.entries.values()].filter(s=>['starting','active'].includes(s.status)).length,queued:[...this.entries.values()].filter(s=>s.status==='queued').length,launches:this.launches,browserRssMb:this.rssMb,browserCpuPercent:this.cpu,loadAverage:os.loadavg(),memory:{total:os.totalmem(),free:os.freemem()}}}
 snapshots(){return [...this.entries.values()].map(s=>({sessionId:s.id,shortLinkId:s.link._id,status:s.status,createdAt:new Date(s.created),lastActivity:new Date(s.last),expiresAt:new Date(s.deadline),position:s.status==='queued'?this.position(s):undefined}))}
 position(s){return [...this.entries.values()].filter(x=>x.status==='queued').indexOf(s)+1}
 send(s,state,message){s.message={type:'status',state,message,sessionId:s.id,width:VIEW.width,height:VIEW.height,position:s.status==='queued'?this.position(s):undefined};safeSend(s.ws,s.message)}
 async getBrowser(){
 if(this.browser?.connected)return this.browser;
 if(this.launching)return this.launching;
 this.launching=(async()=>{
  if(!this.egress)this.egress=await this.egressFactory();
  const b=await this.launch({path:env.CHROME_PATH,noSandbox:env.CHROME_DEV_NO_SANDBOX==='true',extraArgs:['--proxy-server='+this.egress.url,'--proxy-bypass-list=<-loopback>','--force-webrtc-ip-handling-policy=disable_non_proxied_udp']});
  this.browser=b;this.launches++;void this.logger('browser.launched');
  b.once('disconnected',()=>{if(this.browser!==b)return;this.browser=null;for(const s of [...this.entries.values()])if(s.status==='active'||s.status==='starting')void this.end(s,'failed','Chromium disconnected. Reconnect to create a new session.');});
  return b;
 })();
 try{return await this.launching}finally{this.launching=null}
 }
 async attach(ws,link,visitorId,tab){
 if(this.stopping){safeSend(ws,{type:'status',state:'failed',message:'Server shutting down'});ws.close();return;}
 const key=String(link._id)+':'+visitorId;let s=this.entries.get(key);
 if(s&&(Date.now()>=s.deadline||Date.now()-s.last>runtime.idleSeconds*1000)){await this.end(s,'expired','Session timed out. Reconnect for a new session.');s=this.entries.get(key)}
 if(s){const previous=s.ws;s.ws=ws;if(previous&&previous!==ws)previous.close(4001,'Replaced connection');s.last=Date.now();this.send(s,s.message?.state||s.status,s.message?.message||'Reconnected');if(s.frame&&ws.readyState===1)ws.send(s.frame);this.bind(ws,s);if(s.status==='queued')this.drain();return}
 if(this.entries.size>=runtime.maxSessions+env.MAX_QUEUE){safeSend(ws,{type:'status',state:'failed',message:'Browser capacity reached. Try again later.'});ws.close(1013,'At capacity');return}
 s={key,id:randomUUID(),link,visitorId,tab,ws,status:'queued',created:Date.now(),last:Date.now(),deadline:Date.now()+runtime.maxSeconds*1000,pending:Promise.resolve(),pendingCount:0,frame:null,rate:{since:Date.now(),count:0},lastReload:0,reloadPending:false,movePending:false};
 this.entries.set(key,s);this.bind(ws,s);this.send(s,'queued','Waiting for a browser slot…');
 try{await this.Session.create({sessionId:s.id,shortLinkId:link._id,visitorId,createdAt:new Date(s.created),lastActivity:new Date(s.last),expiresAt:new Date(s.deadline),status:'queued'});}
 catch(e){await this.end(s,'failed','Session storage unavailable');return}
 s.persisted=true;if(this.entries.get(s.key)!==s){await this.Session.updateOne({sessionId:s.id},{$set:{status:'ended',reason:'Session closed before allocation'}});return}this.drain();
 }
 bind(ws,s){
 ws.on('message',(raw,binary)=>{
  if(binary||s.ws!==ws||raw.length>4096)return;
  let msg;try{msg=JSON.parse(raw.toString())}catch{return}
  if(msg.type==='end'){void this.end(s,'ended','Session ended by visitor');return}
  if(s.status!=='active'||!s.remote||!validateInput(msg))return;
  if(msg.type==='move'&&s.movePending)return;
  if(Date.now()-s.rate.since>1000)s.rate={since:Date.now(),count:0};
  if(++s.rate.count>60||s.pendingCount>=12)return;
  if(msg.type==='reload'){
   if(s.reloadPending||Date.now()-s.lastReload<env.RELOAD_MIN_INTERVAL_MS){safeSend(ws,{type:'notice',message:'Please wait before reloading again.'});return}
   s.lastReload=Date.now();s.reloadPending=true;
  }
  if(msg.type==='move')s.movePending=true;
  s.last=Date.now();s.pendingCount++;
  s.pending=s.pending.then(async()=>{if(s.status==='active')await applyInput(s.remote,msg)}).catch(()=>{}).finally(()=>{s.pendingCount--;if(msg.type==='reload')s.reloadPending=false;if(msg.type==='move')s.movePending=false});
 });
 ws.on('close',()=>{if(s.ws===ws){s.ws=null;s.last=Date.now()}});
 }
 drain(){
 if(this.stopping)return;
 while(this.counts().active<runtime.maxSessions&&this.rssMb<runtime.maxBrowserRssMb){
  const s=[...this.entries.values()].find(x=>x.status==='queued'&&x.persisted&&x.ws?.readyState===1);
  if(!s)break;s.status='starting';this.send(s,'starting','Starting isolated Chromium context…');void this.activate(s);
 }
 for(const s of this.entries.values())if(s.status==='queued')this.send(s,'queued','Waiting for available browser capacity…');
 }
 async activate(s){
 try{
  await this.Session.updateOne({sessionId:s.id},{$set:{status:'starting'}});
  const b=await this.getBrowser();if(this.entries.get(s.key)!==s)return;
  const remote=await this.open(b,{jpegQuality:env.SCREENCAST_JPEG_QUALITY,onFrame:frame=>{if(this.entries.get(s.key)!==s)return;s.frame=frame;if(s.ws?.readyState===1&&s.ws.bufferedAmount<1_500_000)s.ws.send(frame);},onStatus:(state,msg)=>{if(this.entries.get(s.key)!==s)return;if(state==='failed')void this.end(s,'failed',msg);else this.send(s,state,msg);}});
  if(this.entries.get(s.key)!==s){await remote.close();return}
  s.remote=remote;s.status='active';s.last=Date.now();
  await Promise.all([this.Session.updateOne({sessionId:s.id},{$set:{status:'active',contextId:remote.context.id,lastActivity:new Date(s.last)}}),this.Link.updateOne({_id:s.link._id},{$inc:{sessionCount:1}})]);
  await remote.navigate(s.link.originalUrl);
 }catch(e){await this.end(s,'failed','Unable to start remote Chromium. Contact the administrator.');void this.logger('browser.failure',{shortLinkId:s.link._id,sessionId:s.id,details:e.message})}
 }
 async end(s,state='ended',reason='Session closed'){
 if(!this.entries.has(s.key)||this.entries.get(s.key)!==s)return;
 this.entries.delete(s.key);s.status=state;this.send(s,state,reason);
 if(s.ws?.readyState===1)s.ws.close(4000,reason.slice(0,100));
 if(s.remote)await s.remote.close();
 await this.Session.updateOne({sessionId:s.id},{$set:{status:state,reason,lastActivity:new Date(s.last)}}).catch(()=>{});
 void this.logger('session.'+state,{sessionId:s.id,shortLinkId:s.link._id,details:reason});this.drain();
 }
 async endId(id){const s=[...this.entries.values()].find(x=>x.id===id);if(!s)return false;await this.end(s,'ended','Session terminated by administrator');return true}
 async endLink(id){await Promise.all([...this.entries.values()].filter(s=>String(s.link._id)===id).map(s=>this.end(s,'ended','Short link is unavailable')))}
 async sweep(){
 const now=Date.now();for(const s of [...this.entries.values()]){
 if(now>=s.deadline||now-s.last>runtime.idleSeconds*1000){await this.end(s,'expired','Session timed out. Reconnect for a new session.');continue;}
 if(s.persisted)await this.Session.updateOne({sessionId:s.id},{$set:{lastActivity:new Date(s.last)}}).catch(()=>{});
 }
 try{const pid=this.browser?.process()?.pid;if(pid){const {stdout}=await exec('ps',['-eo','pid=,ppid=,rss=,pcpu=']);const rows=stdout.trim().split('\n').map(l=>l.trim().split(/\s+/).map(Number));const ids=new Set([pid]);for(let changed=true;changed;){changed=false;for(const [p,pp] of rows)if(ids.has(pp)&&!ids.has(p)){ids.add(p);changed=true;}}const family=rows.filter(([p])=>ids.has(p));this.rssMb=Math.round(family.reduce((a,r)=>a+r[2],0)/1024);this.cpu=Math.round(family.reduce((a,r)=>a+r[3],0));}else{this.rssMb=0;this.cpu=0}}
 catch{}
 if(this.rssMb>runtime.maxBrowserRssMb){const oldest=[...this.entries.values()].filter(s=>s.status==='active').sort((a,b)=>a.last-b.last)[0];if(oldest)await this.end(oldest,'failed','Browser memory limit reached');else if(this.browser){const b=this.browser;this.browser=null;await b.close().catch(()=>{});this.rssMb=0}}
 if(!this.entries.size&&this.browser){const b=this.browser;this.browser=null;await b.close().catch(()=>{});this.rssMb=0}
 this.drain();
 }
 async stop(){this.stopping=true;clearInterval(this.timer);await Promise.all([...this.entries.values()].map(s=>this.end(s,'ended','Server stopping')));if(this.launching)await this.launching.catch(()=>{});await this.browser?.close().catch(()=>{});await this.egress?.close().catch(()=>{});}
}
export const manager=new Manager();
