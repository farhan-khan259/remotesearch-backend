import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
Object.assign(process.env,{NODE_ENV:'test',MONGO_URI:'mongodb://127.0.0.1/test',JWT_SECRET:'test-only-secret-1234567890-1234567890-1234567890',PUBLIC_BASE_URL:'http://localhost:5173',CHROME_PATH:'/unused',MAX_SESSIONS:'1',MAX_QUEUE:'1'});
const {Manager}=await import('../src/browser/manager.js');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f){for(let i=0;i<80;i++){if(f())return;await sleep(20)}throw Error('timeout')}
class Socket extends EventEmitter{readyState=1;bufferedAmount=0;messages=[];send(x){this.messages.push(x)}close(){this.readyState=3;this.emit('close')}}
test('manager bounds active and queued sessions, reattaches, expires, drains and recovers from browser crash',async()=>{
 const records=new Map(),closed=[];let launchCount=0,contextCount=0,browser;
 const sStore={async create(x){records.set(x.sessionId,x)},async updateOne(filter,update){const x=records.get(filter.sessionId);if(x)Object.assign(x,update.$set)}};
 const controller=new Manager({sessionStore:sStore,linkStore:{async updateOne(){}},logger:async()=>{},egressFactory:async()=>({url:'http://localhost:1',close:async()=>{}}),launch:async()=>{launchCount++;browser=new EventEmitter();browser.connected=true;browser.process=()=>null;browser.close=async()=>{browser.connected=false;browser.emit('disconnected')};return browser},open:async(b,{onStatus})=>{const id=String(++contextCount);return {context:{id},async close(){closed.push(id)},async navigate(){onStatus('ready','ready')}}}});
 const link={_id:'link',originalUrl:'https://www.google.com/search?q=example'},s1=new Socket(),s2=new Socket(),s3=new Socket();
 try{
  await controller.attach(s1,link,'v1','t1');await until(()=>controller.counts().active===1&&contextCount===1);
  await controller.attach(s2,link,'v2','t2');assert.equal(controller.counts().queued,1);
  await controller.attach(s3,link,'v3','t3');assert.equal(s3.readyState,3);
  const session=controller.snapshots().find(x=>x.status==='active');const replacement=new Socket();await controller.attach(replacement,link,'v1','t1');assert.equal(s1.readyState,3);assert.equal(contextCount,1);assert.equal(controller.snapshots().find(x=>x.status==='active').sessionId,session.sessionId);
  const active=[...controller.entries.values()].find(x=>x.status==='active');active.deadline=Date.now()-1;await controller.sweep();await until(()=>contextCount===2&&controller.counts().active===1);
  assert.equal(records.get(session.sessionId).status,'expired');assert.equal(launchCount,1);assert(closed.includes('1'));
  browser.connected=false;browser.emit('disconnected');await until(()=>controller.counts().active===0);
  const s4=new Socket();await controller.attach(s4,link,'v4','t4');await until(()=>contextCount===3);assert.equal(launchCount,2);
 }finally{await controller.stop()}
});
test('deduplicates a visitor across tabs and throttles overlapping reloads',async()=>{
 let contexts=0,reloads=0,finishReload;
 const store={async create(){},async updateOne(){}};
 const browser=new EventEmitter();browser.connected=true;browser.process=()=>null;browser.close=async()=>{browser.connected=false;browser.emit('disconnected')};
 const controller=new Manager({sessionStore:store,linkStore:store,logger:async()=>{},egressFactory:async()=>({url:'http://localhost:1',close:async()=>{}}),launch:async()=>browser,open:async()=>({context:{id:String(++contexts)},page:{},async close(){},async navigate(){},async reload(){reloads++;await new Promise(r=>{finishReload=r})}})});
 const link={_id:'link',originalUrl:'https://www.google.com/search?q=x'},first=new Socket(),second=new Socket();
 try{
  await controller.attach(first,link,'visitor','tab-one');await until(()=>controller.counts().active===1&&contexts===1);
  await controller.attach(second,link,'visitor','tab-two');assert.equal(first.readyState,3);assert.equal(contexts,1);assert.equal(controller.entries.size,1);
  second.emit('message',Buffer.from('{"type":"reload"}'),false);await until(()=>reloads===1);
  second.emit('message',Buffer.from('{"type":"reload"}'),false);assert.equal(reloads,1);
  assert(second.messages.some(m=>typeof m==='string'&&JSON.parse(m).type==='notice'));
  finishReload();await until(()=>![...controller.entries.values()][0].reloadPending);
  second.emit('message',Buffer.from('{"type":"reload"}'),false);await sleep(20);assert.equal(reloads,1);
 }finally{finishReload?.();await controller.stop()}
});
test('reattaching a disconnected queued visitor drains the queue and expired contexts are replaced',async()=>{
 let contexts=0,closed=0;
 const store={async create(){},async updateOne(){}};
 const browser=new EventEmitter();browser.connected=true;browser.process=()=>null;browser.close=async()=>{browser.connected=false;browser.emit('disconnected')};
 const controller=new Manager({sessionStore:store,linkStore:store,logger:async()=>{},egressFactory:async()=>({url:'http://localhost:1',close:async()=>{}}),launch:async()=>browser,open:async()=>({context:{id:String(++contexts)},async close(){closed++},async navigate(){}})});
 const link={_id:'link',originalUrl:'https://www.google.com/search?q=x'},first=new Socket(),queued=new Socket();
 try{
  await controller.attach(first,link,'v1','t1');await until(()=>contexts===1);
  await controller.attach(queued,link,'v2','t2');assert.equal(controller.counts().queued,1);queued.close();
  await controller.end([...controller.entries.values()].find(s=>s.visitorId==='v1'));
  assert.equal(controller.counts().active,0);
  const reconnected=new Socket();await controller.attach(reconnected,link,'v2','different-tab');await until(()=>contexts===2);
  const previous=[...controller.entries.values()][0];previous.deadline=Date.now()-1;
  const replacement=new Socket();await controller.attach(replacement,link,'v2','t3');await until(()=>contexts===3);
  assert.notEqual([...controller.entries.values()][0].id,previous.id);assert.equal(closed,2);
 }finally{await controller.stop()}
});
test('coalesces slow mouse movement so a subsequent click is not dropped',async()=>{
 let finishMove,clicks=0;
 const store={async create(){},async updateOne(){}};
 const browser=new EventEmitter();browser.connected=true;browser.process=()=>null;browser.close=async()=>{browser.connected=false;browser.emit('disconnected')};
 const remote={context:{id:'context'},page:{mouse:{move:async()=>new Promise(r=>{finishMove=r}),click:async()=>{clicks++}}},async close(){},async navigate(){}};
 const controller=new Manager({sessionStore:store,linkStore:store,logger:async()=>{},egressFactory:async()=>({url:'http://localhost:1',close:async()=>{}}),launch:async()=>browser,open:async()=>remote});
 const socket=new Socket(),link={_id:'link',originalUrl:'https://www.google.com/search?q=x'};
 try{
  await controller.attach(socket,link,'visitor','tab');await until(()=>[...controller.entries.values()][0]?.remote);
  for(let i=0;i<40;i++)socket.emit('message',Buffer.from(JSON.stringify({type:'move',x:i,y:i})),false);
  socket.emit('message',Buffer.from(JSON.stringify({type:'click',x:20,y:20})),false);
  const session=[...controller.entries.values()][0];assert.equal(session.pendingCount,2);
  await until(()=>!!finishMove);finishMove();await until(()=>clicks===1);
 }finally{finishMove?.();await controller.stop()}
});
