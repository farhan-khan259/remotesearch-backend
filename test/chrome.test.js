import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {launchChrome,openContext,applyInput} from '../src/browser/chrome.js';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function eventually(fn,timeout=7000){const t=Date.now();while(Date.now()-t<timeout){if(await fn())return;await sleep(100)}throw Error('condition timed out')}
test('real Chromium streams frames, receives input, scrolls, isolates cookies, blocks navigation and cleans contexts',{skip:!process.env.TEST_CHROME_PATH,timeout:45000},async()=>{
 let invalidRequests=0;
 const server=http.createServer((req,res)=>{if(req.url==='/forbidden')invalidRequests++;res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><body style="height:2600px;margin:20px"><input id="search" style="width:280px;height:50px" placeholder="Local isolated test fixture"><button id="submit" style="height:50px" onclick="document.getElementById(\'output\').textContent=document.getElementById(\'search\').value">Submit</button><p id="output"></p><a href="/forbidden" id="blocked">Forbidden navigation</a></body></html>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port+'/fixture';
 const policy={navigation:u=>u===url,resource:u=>u.startsWith(url)};
 let browser,a,b;const frames=[];
 try{
  browser=await launchChrome({path:process.env.TEST_CHROME_PATH,noSandbox:process.env.TEST_CHROME_NO_SANDBOX==='true'});
  a=await openContext(browser,{policy,onFrame:f=>frames.push(f),onStatus:()=>{}});await a.navigate(url);
  await eventually(()=>frames.some(f=>f.length>2000&&f[0]===0xff&&f[1]===0xd8));
  const center=async selector=>a.page.$eval(selector,e=>{const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}});
  await applyInput(a,{type:'click',...await center('#search')});await applyInput(a,{type:'text',text:'remote interaction'});await applyInput(a,{type:'click',...await center('#submit')});
  await eventually(async()=>await a.page.$eval('#output',e=>e.textContent)==='remote interaction');
  await applyInput(a,{type:'click',...await center('#search')});await applyInput(a,{type:'key',key:'Backspace'});assert.equal(await a.page.$eval('#search',e=>e.value),'remote interactio');
  await applyInput(a,{type:'wheel',x:500,y:500,dx:0,dy:700});await eventually(async()=>await a.page.evaluate(()=>scrollY)>300);
  await a.page.evaluate(()=>{document.cookie='isolated=first; path=/';sessionStorage.setItem('session','first')});
  b=await openContext(browser,{policy,onFrame:()=>{},onStatus:()=>{}});await b.navigate(url);
  assert.equal(await b.page.evaluate(()=>document.cookie),'');assert.equal(await b.page.evaluate(()=>sessionStorage.getItem('session')),null);
  assert.equal(await a.page.evaluate(()=>document.cookie),'isolated=first');assert.notEqual(a.context.id,b.context.id);
  await b.page.evaluate(()=>document.getElementById('blocked').click());await sleep(300);assert.equal(invalidRequests,0);
  await b.close();b=null;await a.close();a=null;assert.equal(browser.browserContexts().length,1);
 }finally{await b?.close();await a?.close();await browser?.close();await new Promise(r=>server.close(r))}
});
