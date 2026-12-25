import {WebSocketServer} from 'ws';
import {allowedOrigin,verify} from '../middleware/auth.js';
import {resolveLink} from '../routes/viewer.js';
import {manager} from '../browser/manager.js';
export function gateway(server,{resolve=resolveLink,controller=manager,originCheck=allowedOrigin}={}){
 const wss=new WebSocketServer({noServer:true,maxPayload:4096,perMessageDeflate:false});
 const unauthedLimit=80;
 let upgrades=0;
 server.on('upgrade',async(req,socket,head)=>{
  socket.on('error',()=>{});
  if(req.url!=='/stream'||upgrades>=unauthedLimit||wss.clients.size>=180){socket.destroy();return}
  upgrades++;
  try{
   if(!await originCheck(req.headers.origin,req.headers.host)){socket.destroy();return}
   wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws,req));
  }catch{socket.destroy()}finally{upgrades--}
 });
 wss.on('connection',(ws,req)=>{
  ws.isAlive=true;ws.on('pong',()=>{ws.isAlive=true});ws.on('error',()=>{});
  const timer=setTimeout(()=>ws.close(4003,'Authentication timeout'),5000);
  ws.once('close',()=>clearTimeout(timer));
  ws.once('message',async(raw,binary)=>{
   try{
    const msg=JSON.parse(raw.toString());
    const p=!binary&&msg.type==='auth'&&typeof msg.token==='string'&&verify(msg.token,'viewer');
    const cookies=Object.fromEntries((req.headers.cookie||'').split(';').map(x=>x.trim().split('=')));
    const v=verify(cookies.rs_visitor,'visitor');
    if(!p||!v||v.sub!==p.sub||p.host!==req.headers.host){ws.close(4003,'Unauthorized');return}
    const link=await resolve(p.code,p.host);if(!link){ws.close(4004,'Unavailable');return}
    clearTimeout(timer);if(ws.readyState===1)await controller.attach(ws,link,p.sub,p.tab);
   }catch{ws.close(4003,'Unauthorized')}
  });
 });
 const heartbeat=setInterval(()=>{for(const ws of wss.clients){if(!ws.isAlive)ws.terminate();else{ws.isAlive=false;ws.ping()}}},20000);
 return {close(){clearInterval(heartbeat);for(const ws of wss.clients)ws.terminate();wss.close()}};
}
