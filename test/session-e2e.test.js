import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {launchChrome,openContext} from '../src/browser/chrome.js';

Object.assign(process.env,{NODE_ENV:'test',MONGO_URI:'mongodb://127.0.0.1/test',JWT_SECRET:'test-only-secret-1234567890-1234567890-1234567890',PUBLIC_BASE_URL:'http://localhost:5173',CHROME_PATH:'/unused',MAX_SESSIONS:'3'});
const {sign,verify}=await import('../src/middleware/auth.js');
const {gateway}=await import('../src/websocket/gateway.js');
const {Manager}=await import('../src/browser/manager.js');
const dist=fileURLToPath(new URL('../../frontend/dist/',import.meta.url));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function eventually(fn,timeout=10000){const start=Date.now();while(Date.now()-start<timeout){if(await fn())return;await sleep(100)}throw Error('condition timed out')}

test('viewer resumes a manually verified fixture across refresh and disconnection, isolates visitors and cleans up', {skip:!process.env.TEST_CHROME_PATH||!existsSync(path.join(dist,'index.html')),timeout:60000},async()=>{
 const app=express();app.use(express.json());
 app.get('/api/auth/me',(req,res)=>res.status(401).json({error:'Sign in required'}));
 app.post('/api/view/Abcd1234/session',(req,res)=>{
  const raw=(req.headers.cookie||'').split('; ').find(v=>v.startsWith('rs_visitor='))?.slice('rs_visitor='.length);
  const visitor=verify(raw,'visitor')?.sub||randomUUID();
  res.cookie('rs_visitor',sign('visitor',{sub:visitor},'5m'),{httpOnly:true});
  res.json({token:sign('viewer',{sub:visitor,tab:req.body.tab,code:'Abcd1234',host:req.get('host')},'1m')});
 });
 app.get('/fixture/challenge',(req,res)=>res.status(429).send('<!doctype html><html><body><h1>Local verification fixture</h1><form action="/fixture/verified"><div class="g-recaptcha"><label><input id="check" type="checkbox" required>Confirm manually</label></div><input id="text" name="answer"><button id="submit">Continue</button></form></body></html>'));
 app.get('/fixture/verified',(req,res)=>res.send('<!doctype html><html><body><h1>Verified fixture</h1></body></html>'));
 app.use(express.static(dist));app.use((req,res)=>res.sendFile(path.join(dist,'index.html')));
 const server=http.createServer(app);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const host='127.0.0.1:'+server.address().port,base='http://'+host,fixture=base+'/fixture/challenge';
 let browser,controller,g,client,other;
 try{
  browser=await launchChrome({path:process.env.TEST_CHROME_PATH,noSandbox:process.env.TEST_CHROME_NO_SANDBOX==='true'});
  const store={async create(){},async updateOne(){}};
  controller=new Manager({sessionStore:store,linkStore:store,logger:async()=>{},egressFactory:async()=>({url:'http://localhost:1',close:async()=>{}}),launch:async()=>browser,open:(b,opts)=>openContext(b,{...opts,policy:{navigation:u=>u.startsWith(base+'/fixture/'),resource:u=>u.startsWith(base+'/fixture/')}})});
  g=gateway(server,{originCheck:async(o,h)=>o===base&&h===host,resolve:async code=>code==='Abcd1234'?{_id:'link',originalUrl:fixture}:null,controller});
  client=await browser.createBrowserContext();const page=await client.newPage();
  await page.evaluateOnNewDocument(()=>{const Original=window.WebSocket;window.WebSocket=class extends Original{constructor(...args){super(...args);window.testSocket=this}}});
  await page.goto(base+'/viewer/Abcd1234');
  await page.waitForFunction(()=>document.querySelector('.status')?.textContent==='verification',{timeout:15000});
  await page.waitForFunction(()=>document.querySelector('.remote-canvas:not(.hidden-canvas)'));
  if(process.env.TEST_VIEWER_SCREENSHOT)await page.screenshot({path:process.env.TEST_VIEWER_SCREENSHOT,fullPage:true});
  const session=[...controller.entries.values()][0],remote=session.remote,contextId=remote.context.id;
  await remote.page.evaluate(()=>{window.savedChallenge=document.querySelector('.g-recaptcha');window.savedChallenge.remove()});
  await page.waitForFunction(()=>document.querySelector('.status')?.textContent==='restricted',{timeout:5000});
  await remote.page.evaluate(()=>document.querySelector('form').prepend(window.savedChallenge));
  await page.waitForFunction(()=>document.querySelector('.status')?.textContent==='verification',{timeout:5000});
  await remote.page.evaluate(()=>{document.cookie='visitor_cookie=one; path=/';localStorage.setItem('fixture','local');sessionStorage.setItem('fixture','session')});
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('.status')?.textContent==='verification',{timeout:15000});
  assert.equal([...controller.entries.values()][0].remote.context.id,contextId);
  assert.deepEqual(await remote.page.evaluate(()=>[document.cookie,localStorage.getItem('fixture'),sessionStorage.getItem('fixture')]),['visitor_cookie=one','local','session']);
  await page.evaluate(()=>window.testSocket.close());
  await page.waitForFunction(()=>document.querySelector('.status')?.textContent==='reconnecting');
  await page.waitForFunction(()=>document.querySelector('.status')?.textContent==='verification',{timeout:12000});
  assert.equal([...controller.entries.values()][0].remote.context.id,contextId);
  const clickRemote=async selector=>{
   const point=await remote.page.$eval(selector,e=>{const r=e.getBoundingClientRect();return{x:(r.x+r.width/2)/1280,y:(r.y+r.height/2)/800}});
   const rect=await page.$eval('canvas',e=>{const r=e.getBoundingClientRect(),scale=Math.min(r.width/e.width,r.height/e.height),w=e.width*scale,h=e.height*scale;return{x:r.x+(r.width-w)/2,y:r.y+(r.height-h)/2,w,h}});
   await page.mouse.click(rect.x+point.x*rect.w,rect.y+point.y*rect.h);
  };
  await remote.page.evaluate(()=>{window.fixtureClicks=0;document.addEventListener('click',()=>window.fixtureClicks++)});
  await page.$eval('canvas',e=>{e.style.width='400px';e.style.height='600px';e.style.maxHeight='none'});
  await clickRemote('#check');await eventually(async()=>await remote.page.$eval('#check',e=>e.checked));
  const before=await remote.page.evaluate(()=>window.fixtureClicks);
  const canvasRect=await page.$eval('canvas',e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width}});
  await page.mouse.click(canvasRect.x+canvasRect.w/2,canvasRect.y+10);await sleep(200);
  assert.equal(await remote.page.evaluate(()=>window.fixtureClicks),before);
  await clickRemote('#check');await eventually(async()=>!await remote.page.$eval('#check',e=>e.checked));
  await page.$eval('canvas',e=>e.removeAttribute('style'));
  await clickRemote('#text');await page.keyboard.type('manual input');
  await eventually(async()=>await remote.page.$eval('#text',e=>e.value)==='manual input');
  await clickRemote('#check');await eventually(async()=>await remote.page.$eval('#check',e=>e.checked));
  await clickRemote('#submit');await page.waitForFunction(()=>document.querySelector('.status')?.textContent==='ready',{timeout:10000});
  assert.equal(new URL(page.url()).pathname,'/viewer/Abcd1234');assert.match(remote.page.url(),/fixture\/verified/);
  assert.equal([...controller.entries.values()][0].remote.context.id,contextId);
  assert.deepEqual(await remote.page.evaluate(()=>[document.cookie,localStorage.getItem('fixture'),sessionStorage.getItem('fixture')]),['visitor_cookie=one','local','session']);
  other=await browser.createBrowserContext();const otherPage=await other.newPage();await otherPage.goto(base+'/viewer/Abcd1234');
  await otherPage.waitForFunction(()=>document.querySelector('.status')?.textContent==='verification',{timeout:15000});
  assert.equal(controller.entries.size,2);
  const otherSession=[...controller.entries.values()].find(s=>s!==session);
  assert.notEqual(otherSession.remote.context.id,contextId);
  assert.deepEqual(await otherSession.remote.page.evaluate(()=>[document.cookie,localStorage.getItem('fixture'),sessionStorage.getItem('fixture')]),['',null,null]);
  await controller.end(session,'ended','Test cleanup');await controller.end(otherSession,'ended','Test cleanup');
  assert.equal(controller.entries.size,0);assert.equal(remote.context.closed,true);
 }finally{g?.close();await controller?.stop();await client?.close().catch(()=>{});await other?.close().catch(()=>{});await browser?.close().catch(()=>{});await new Promise(r=>server.close(r))}
});
