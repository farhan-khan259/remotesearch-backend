import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {WebSocket} from 'ws';
Object.assign(process.env,{NODE_ENV:'test',MONGO_URI:'mongodb://127.0.0.1:27017/test',JWT_SECRET:'test-only-secret-1234567890-1234567890-1234567890',PUBLIC_BASE_URL:'http://localhost:5173',CHROME_PATH:'/does-not-launch/chrome'});
const {sign,verify}=await import('../src/middleware/auth.js');
const {gateway}=await import('../src/websocket/gateway.js');
test('JWT scopes stay separate and invalid tokens are rejected',()=>{
 const t=sign('visitor',{sub:'one'},'60s');assert.equal(verify(t,'visitor').sub,'one');assert.equal(verify(t,'auth'),null);assert.equal(verify(t+'x','visitor'),null)
});
test('WebSocket gateway rejects missing or mismatched visitor credentials and accepts scoped token',async()=>{
 const server=http.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const host='127.0.0.1:'+server.address().port;
 const g=gateway(server,{originCheck:async(o,h)=>o==='http://'+host&&h===host,resolve:async(code,h)=>code==='abcdEF12'&&h===host?{_id:'fixture-link'}:null,controller:{attach(ws,link,visitor,tab){ws.send(JSON.stringify({accepted:visitor,link:link._id,tab}));ws.close()}}});
 const token=sign('viewer',{sub:'visitor-A',tab:'test-tab',code:'abcdEF12',host},'1m');
 const visitorA=sign('visitor',{sub:'visitor-A'},'1m'),visitorB=sign('visitor',{sub:'visitor-B'},'1m');
 async function connect(cookie,origin='http://'+host){return new Promise((resolve,reject)=>{
  const ws=new WebSocket('ws://'+host+'/stream',{origin,headers:{Cookie:cookie?'rs_visitor='+cookie:''}});let response=null;const timer=setTimeout(()=>{ws.terminate();reject(Error('timeout'))},3000);
  ws.on('open',()=>ws.send(JSON.stringify({type:'auth',token})));ws.on('message',d=>response=JSON.parse(d));ws.on('close',code=>{clearTimeout(timer);resolve({code,response})});ws.on('error',()=>{clearTimeout(timer);resolve({code:0,response:null})});
 })}
 try{assert.equal((await connect(null)).code,4003);assert.equal((await connect(visitorB)).code,4003);assert.equal((await connect(visitorA,'https://untrusted.example')).code,0);const good=await connect(visitorA);assert.deepEqual(good.response,{accepted:'visitor-A',link:'fixture-link',tab:'test-tab'})}finally{g.close();await new Promise(r=>server.close(r))}
});
