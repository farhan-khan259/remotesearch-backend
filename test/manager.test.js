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
  assert.deepEqual(controller.snapshots()[0].diagnostics,{clicksQueued:1,clicksDelivered:1,clicksFailed:0,clicksRejected:0,framesReceived:0,framesQueued:0,framesDropped:0});
 }finally{finishMove?.();await controller.stop()}
});
test('preserves clicks beyond the regular input queue limit and reports hard-limit overflow',async()=>{
 let finishFirst,clicks=0;
 const store={async create(){},async updateOne(){}};
 const browser=new EventEmitter();browser.connected=true;browser.process=()=>null;browser.close=async()=>{browser.connected=false;browser.emit('disconnected')};
 const remote={context:{id:'context'},page:{mouse:{click:async()=>{if(clicks===0)await new Promise(r=>{finishFirst=r});clicks++}}},async close(){},async navigate(){}};
 const controller=new Manager({sessionStore:store,linkStore:store,logger:async()=>{},egressFactory:async()=>({url:'http://localhost:1',close:async()=>{}}),launch:async()=>browser,open:async()=>remote});
 const socket=new Socket(),link={_id:'link',originalUrl:'https://www.google.com/search?q=x'};
 try{
  await controller.attach(socket,link,'visitor','tab');await until(()=>[...controller.entries.values()][0]?.remote);
  for(let i=0;i<16;i++)socket.emit('message',Buffer.from(JSON.stringify({type:'click',x:i,y:i})),false);
  const session=[...controller.entries.values()][0];assert.equal(session.pendingCount,16);
  socket.emit('message',Buffer.from('{"type":"click","x":20,"y":20}'),false);
  assert.equal(session.diagnostics.clicksRejected,1);
  assert(socket.messages.some(m=>typeof m==='string'&&JSON.parse(m).message==='Remote browser is busy. This input was not sent; wait and try again.'));
  await until(()=>!!finishFirst);
  finishFirst();await until(()=>clicks===16);
  assert.equal(session.diagnostics.clicksDelivered,16);
 }finally{finishFirst?.();await controller.stop()}
});
test('reports failed click delivery without exposing the underlying error',async()=>{
 const events=[];const store={async create(){},async updateOne(){}};
 const browser=new EventEmitter();browser.connected=true;browser.process=()=>null;browser.close=async()=>{browser.connected=false;browser.emit('disconnected')};
 const remote={context:{id:'context'},page:{mouse:{click:async()=>{throw Error('captcha-response-token')}}},async close(){},async navigate(){}};
 const controller=new Manager({sessionStore:store,linkStore:store,logger:async(event,data)=>events.push({event,data}),egressFactory:async()=>({url:'http://localhost:1',close:async()=>{}}),launch:async()=>browser,open:async()=>remote});
 const socket=new Socket(),link={_id:'link',originalUrl:'https://www.google.com/search?q=x'};
 try{
  await controller.attach(socket,link,'visitor','tab');await until(()=>[...controller.entries.values()][0]?.remote);
  socket.emit('message',Buffer.from('{"type":"click","x":20,"y":20}'),false);
  const session=[...controller.entries.values()][0];await until(()=>session.diagnostics.clicksFailed===1);
  const failure=events.find(item=>item.event==='session.input-failure');
  assert.equal(failure.data.details,'click');assert(!JSON.stringify(failure).includes('captcha-response-token'));
  assert.equal(session.diagnostics.clicksQueued,1);assert.equal(session.diagnostics.clicksDelivered,0);
  assert(socket.messages.some(message=>typeof message==='string'&&JSON.parse(message).type==='notice'&&JSON.parse(message).message==='Remote browser could not process the last input. Wait and try again.'));
 }finally{await controller.stop()}
});
test('records page state and verification failure without storing page text',async()=>{
 const events=[];const store={async create(){},async updateOne(){}};
 const browser=new EventEmitter();browser.connected=true;browser.process=()=>null;browser.close=async()=>{browser.connected=false;browser.emit('disconnected')};
 const remote={context:{id:'context'},async close(){},async navigate(){}};
 const controller=new Manager({sessionStore:store,linkStore:store,logger:async(event,data)=>events.push({event,data}),egressFactory:async()=>({url:'http://localhost:1',close:async()=>{}}),launch:async()=>browser,open:async(b,{onStatus,onDiagnostic})=>{onStatus('verification','page-token-must-not-be-logged');onStatus('verification','duplicate-status');onDiagnostic('verification-resource-failure','HTTP 429');return remote}});
 const socket=new Socket(),link={_id:'link',originalUrl:'https://www.google.com/search?q=x'};
 try{
  await controller.attach(socket,link,'visitor','tab');await until(()=>[...controller.entries.values()][0]?.remote);
  const status=events.find(item=>item.event==='session.page-status');
  const failure=events.find(item=>item.event==='session.verification-resource-failure');
  assert.equal(status.data.details,'verification');assert.equal(failure.data.details,'HTTP 429');
  assert.equal(events.filter(item=>item.event==='session.page-status').length,1);
  assert(!JSON.stringify(events).includes('page-token-must-not-be-logged'));
 }finally{await controller.stop()}
});
test('counts frames queued, dropped under backpressure, and replayed after reconnect',async()=>{
 let emitFrame,contexts=0;const store={async create(){},async updateOne(){}};
 const browser=new EventEmitter();browser.connected=true;browser.process=()=>null;browser.close=async()=>{browser.connected=false;browser.emit('disconnected')};
 const controller=new Manager({sessionStore:store,linkStore:store,logger:async()=>{},egressFactory:async()=>({url:'http://localhost:1',close:async()=>{}}),launch:async()=>browser,open:async(b,{onFrame})=>{contexts++;emitFrame=onFrame;return {context:{id:'context'},async close(){},async navigate(){}}}});
 const link={_id:'link',originalUrl:'https://www.google.com/search?q=x'},socket=new Socket();
 try{
  await controller.attach(socket,link,'visitor','tab');await until(()=>[...controller.entries.values()][0]?.remote);
  const session=[...controller.entries.values()][0];
  emitFrame(Buffer.from('frame-1'));socket.bufferedAmount=1_500_000;emitFrame(Buffer.from('frame-2'));
  assert.equal(session.diagnostics.framesReceived,2);assert.equal(session.diagnostics.framesQueued,1);assert.equal(session.diagnostics.framesDropped,1);
  socket.close();const reconnected=new Socket();await controller.attach(reconnected,link,'visitor','tab');
  assert.equal(contexts,1);assert.equal(session.diagnostics.framesQueued,2);
  assert(reconnected.messages.some(message=>Buffer.isBuffer(message)&&message.toString()==='frame-2'));
 }finally{await controller.stop()}
});
