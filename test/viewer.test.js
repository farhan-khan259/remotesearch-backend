import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {launchChrome,openContext,applyInput} from '../src/browser/chrome.js';
Object.assign(process.env,{NODE_ENV:'test',MONGO_URI:'mongodb://127.0.0.1/test',JWT_SECRET:'test-only-secret-1234567890-1234567890-1234567890',PUBLIC_BASE_URL:'http://localhost:5173',CHROME_PATH:'/unused'});
const {sign}=await import('../src/middleware/auth.js');
const {gateway}=await import('../src/websocket/gateway.js');
const dist=fileURLToPath(new URL('../../frontend/dist/',import.meta.url));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test('compiled viewer retains short URL while drawing real remote frames and sending keyboard input',{skip:!process.env.TEST_CHROME_PATH||!existsSync(path.join(dist,'index.html')),timeout:45000},async()=>{
 const app=express();app.use(express.json());
 app.get('/api/auth/me',(req,res)=>res.status(401).json({error:'Sign in required'}));
 app.post('/api/view/Abcd1234/session',(req,res)=>{res.cookie('rs_visitor',sign('visitor',{sub:'test-visitor'},'5m'),{httpOnly:true});res.json({token:sign('viewer',{sub:'test-visitor',tab:req.body.tab,code:'Abcd1234',host:req.get('host')},'1m')})});
 app.get('/fixture',(req,res)=>res.send('<!doctype html><html><body style="background:#eef4ff;margin:20px;height:2100px"><h1>Local browser integration test</h1><input id="field" style="height:50px;width:300px"></body></html>'));
 app.use(express.static(dist));app.use((req,res)=>res.sendFile(path.join(dist,'index.html')));
 const server=http.createServer(app);await new Promise(r=>server.listen(0,'127.0.0.1',r));const host='127.0.0.1:'+server.address().port,base='http://'+host,fixture=base+'/fixture';
 let browser,remote,g,visitor;
 try{
  browser=await launchChrome({path:process.env.TEST_CHROME_PATH,noSandbox:process.env.TEST_CHROME_NO_SANDBOX==='true'});
  g=gateway(server,{originCheck:async(o,h)=>o===base&&h===host,resolve:async(code)=>code==='Abcd1234'?{_id:'test'}:null,controller:{async attach(ws){
   remote=await openContext(browser,{policy:{navigation:u=>u===fixture,resource:u=>u===fixture},onFrame:frame=>ws.readyState===1&&ws.send(frame),onStatus:(state,message)=>ws.readyState===1&&ws.send(JSON.stringify({type:'status',state,message}))});
   let input=Promise.resolve();ws.on('message',raw=>{const msg=JSON.parse(raw.toString());input=input.then(()=>applyInput(remote,msg)).catch(()=>{})});await remote.navigate(fixture)
  }}});
  visitor=await browser.newPage();await visitor.goto(base+'/viewer/Abcd1234');
  await visitor.waitForFunction(()=>document.querySelector('.status')?.textContent?.trim()==='ready',{timeout:10000});await visitor.waitForSelector('canvas:not(.hidden-canvas)');
  assert.equal(new URL(visitor.url()).pathname,'/viewer/Abcd1234');
  const point=await remote.page.$eval('#field',e=>{const r=e.getBoundingClientRect();return{x:(r.x+r.width/2)/1280,y:(r.y+r.height/2)/800}});
  const rect=await visitor.$eval('canvas',e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}});
  await visitor.mouse.click(rect.x+point.x*rect.w,rect.y+point.y*rect.h);await sleep(200);await visitor.keyboard.type('test123',{delay:25});
  for(let i=0;i<60&&await remote.page.$eval('#field',e=>e.value)!=='test123';i++)await sleep(100);
  assert.equal(await remote.page.$eval('#field',e=>e.value),'test123');assert.equal(new URL(visitor.url()).pathname,'/viewer/Abcd1234');
 }finally{await visitor?.close();await remote?.close();g?.close();await browser?.close();await new Promise(r=>server.close(r))}
});
