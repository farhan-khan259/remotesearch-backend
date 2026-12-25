import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {approvedConnect,publicIp,createEgress} from '../src/browser/egress.js';
test('CONNECT policy allows only port 443 on exact approved domains',()=>{
 assert.equal(approvedConnect('www.google.com:443'),'www.google.com');
 for(const host of ['localhost:443','127.0.0.1:443','169.254.169.254:443','google.com.evil.test:443','www.google.com:80','www.google.com:444','[::1]:443','evil.test:443'])assert.equal(approvedConnect(host),null);
});
test('egress DNS validation rejects non-public and mapped-private addresses',()=>{
 for(const ip of ['127.0.0.1','10.1.2.3','172.16.1.1','192.168.0.2','169.254.169.254','100.64.1.1','::1','fc00::1','fe80::1','::ffff:192.168.1.1','0.0.0.0','224.0.0.1'])assert.equal(publicIp(ip),false,ip);
 assert(publicIp('8.8.8.8'));assert(publicIp('2001:4860:4860::8888'));
});
test('internal proxy refuses resolution to localhost instead of opening a tunnel',async()=>{
 let dialed=false;const proxy=await createEgress({lookup:async()=>[{address:'127.0.0.1',family:4}],connect:()=>{dialed=true;throw Error('Should not dial')}});
 try{const port=Number(new URL(proxy.url).port);const response=await new Promise((resolve,reject)=>{const s=net.connect(port,'127.0.0.1',()=>s.write('CONNECT www.google.com:443 HTTP/1.1\r\nHost: www.google.com:443\r\n\r\n'));s.on('data',d=>resolve(d.toString()));s.on('error',reject);s.setTimeout(3000,()=>{s.destroy();reject(Error('timeout'))})});assert.match(response,/403 Forbidden/);assert.equal(dialed,false)}finally{await proxy.close()}
});
