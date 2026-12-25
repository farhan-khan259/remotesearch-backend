import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import {isResourceUrl} from '../utils/policy.js';
// This listener is internal only. It is not a public forward proxy.
export function approvedConnect(authority){
 if(typeof authority!=='string'||!/^[a-z0-9.-]+:443$/i.test(authority))return null;
 const host=authority.slice(0,-4).toLowerCase();
 if(!isResourceUrl('https://'+host+'/'))return null;
 return host;
}
export function publicIp(address){
 try{let a=ipaddr.parse(address);if(a.kind()==='ipv6'&&a.isIPv4MappedAddress())a=a.toIPv4Address();return a.range()==='unicast'}catch{return false}
}
export async function createEgress({lookup=dns.lookup,connect=net.connect}={}){
 const clients=new Set();const upstreams=new Set();const MAX_TUNNELS=600;
 const server=http.createServer((req,res)=>{res.writeHead(403);res.end('HTTPS CONNECT to approved Google hosts only')});
 server.on('connection',socket=>{clients.add(socket);socket.on('close',()=>clients.delete(socket));socket.on('error',()=>{});if(clients.size>MAX_TUNNELS)socket.destroy()});
 server.on('connect',async(req,downstream,head)=>{
  const reject=(code)=>{if(!downstream.destroyed)downstream.end('HTTP/1.1 '+code+'\r\nConnection: close\r\n\r\n')};
  const host=approvedConnect(req.url);if(!host){reject('403 Forbidden');return}
  try{
   const addresses=await lookup(host,{all:true,verbatim:true});
   if(!addresses.length||addresses.some(a=>!publicIp(a.address))){reject('403 Forbidden');return}
   if(downstream.destroyed)return;
   const target=addresses.find(a=>a.family===4)||addresses[0];
   const upstream=connect({host:target.address,port:443,family:target.family});
   upstreams.add(upstream);upstream.on('close',()=>{upstreams.delete(upstream);downstream.destroy()});
   upstream.setTimeout(30000,()=>upstream.destroy());downstream.setTimeout(30000,()=>downstream.destroy());
   downstream.on('close',()=>upstream.destroy());
   upstream.on('error',()=>{reject('502 Bad Gateway');upstream.destroy()});
   upstream.once('connect',()=>{if(downstream.destroyed){upstream.destroy();return}downstream.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);downstream.pipe(upstream).pipe(downstream)});
  }catch{reject('502 Bad Gateway')}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 return {url:'http://127.0.0.1:'+server.address().port,async close(){for(const s of clients)s.destroy();for(const s of upstreams)s.destroy();await new Promise(resolve=>server.close(resolve))}};
}
