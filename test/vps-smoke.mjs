// Run against your own dedicated staging deployment and disposable account only.
// This is not part of the offline tests; it uses real MongoDB, HTTPS and Chrome.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {WebSocket} from 'ws';
const origin=new URL(process.env.TEST_BASE_URL||'https://invalid.example').origin;
const email=process.env.TEST_EMAIL,password=process.env.TEST_PASSWORD;
if(!process.env.TEST_BASE_URL||!email||!password)throw Error('Set TEST_BASE_URL, TEST_EMAIL and TEST_PASSWORD for a disposable staging account');
if(!origin.startsWith('https://'))throw Error('VPS smoke test requires HTTPS');
const cookies=new Map();
async function req(path,{method='GET',body,expect=200}={}){
 const r=await fetch(origin+'/api'+path,{method,headers:{'Content-Type':'application/json','X-Requested-With':'RemoteSearch',Origin:origin,Cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')},body:body===undefined?undefined:JSON.stringify(body)});
 for(const c of r.headers.getSetCookie()){const [kv]=c.split(';'),i=kv.indexOf('=');cookies.set(kv.slice(0,i),kv.slice(i+1))}
 const data=await r.json().catch(()=>null);assert.equal(r.status,expect,JSON.stringify(data));return data
}
let link;
try{
 await req('/health');await req('/auth/login',{method:'POST',body:{email,password}});
 await req('/links',{method:'POST',body:{url:'https://127.0.0.1/search?q=unsafe'},expect:400});
 const url='https://www.google.com/search?q=apkgames&oq=ap&client=ms-android-transsion&sourceid=chrome-mobile&ie=UTF-8';
 link=await req('/links',{method:'POST',body:{url},expect:201});
 assert.equal(link.originalUrl,url);assert.equal(new URL(link.shortUrl).origin,origin);
 const stored=await req('/links/'+link._id);assert.equal(stored.originalUrl,url);
 console.log('Created and retrieved an actual MongoDB short link:',link.shortUrl);
 const {token}=await req('/view/'+link.shortCode+'/session',{method:'POST',body:{tab:randomUUID()}});
 await new Promise((resolve,reject)=>{
  const socket=new WebSocket(origin.replace('https:','wss:')+'/stream',{origin,headers:{Cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')}});
  let frame=false,ready=false;const timeout=setTimeout(()=>{socket.terminate();reject(Error('Timed out waiting for ready Google session'))},60000);
  function finish(error){clearTimeout(timeout);socket.close();error?reject(error):resolve()}
  socket.on('open',()=>socket.send(JSON.stringify({type:'auth',token})));
  socket.on('message',(data,binary)=>{
   if(binary){frame=data[0]===255&&data[1]===216;if(frame&&ready){socket.send(JSON.stringify({type:'end'}));finish()}return}
   const status=JSON.parse(data);console.log(status.state,status.message);
   if(status.state==='ready')ready=true;
   if(['notice','blocked','expired','failed'].includes(status.state)){finish(Error('Google load is restricted or unavailable: '+status.message));return}
   if(frame&&ready){socket.send(JSON.stringify({type:'end'}));finish()}
  });
  socket.on('error',e=>finish(e));socket.on('close',()=>{if(!frame||!ready){clearTimeout(timeout);reject(Error('Session closed before ready'))}})
 });
 console.log('HTTPS API and WSS JPEG streaming succeeded. Manually inspect the real Google page and address bar; this smoke test alone does not certify visual compatibility.');
}finally{if(link){await req('/links/'+link._id,{method:'DELETE'});console.log('Deleted the staging test link.')}}
