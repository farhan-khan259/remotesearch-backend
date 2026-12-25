import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';

Object.assign(process.env,{NODE_ENV:'test',MONGO_URI:'mongodb://127.0.0.1/test',JWT_SECRET:'test-only-secret-1234567890-1234567890-1234567890',PUBLIC_BASE_URL:'http://localhost:5173',CHROME_PATH:'/unused'});
const {default:viewer}=await import('../src/routes/viewer.js');
const {Link,Domain}=await import('../src/models/index.js');

async function withServer(run){
 const app=express();app.use('/api/view',viewer);app.use((error,req,res,next)=>res.status(error.status||500).json({error:error.message}));
 const server=http.createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{return await run(`http://127.0.0.1:${server.address().port}`)}finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))}
}

test('short-link redirect opens the validated destination and records a link open',async()=>{
 const originalUrl='https://www.google.com/search?q=normal+website';
 let updates=0,query;
 const originalFind=Link.findOne,originalUpdate=Link.updateOne,originalExists=Domain.exists;
 Link.findOne=filter=>{query=filter;return {lean:async()=>filter.shortCode==='Abcd1234'&&filter.status==='active'?{_id:'link-id',shortCode:'Abcd1234',shortDomain:filter.shortDomain,originalUrl}:null}};
 Link.updateOne=async(filter,update)=>{assert.equal(filter._id,'link-id');assert.deepEqual(update,{$inc:{clickCount:1}});updates++};
 Domain.exists=async filter=>{assert.equal(filter.domain,query.shortDomain);assert.deepEqual(filter,{domain:query.shortDomain,verified:true,ssl:true,active:true});return true};
 try{
  await withServer(async base=>{
   const response=await fetch(`${base}/api/view/Abcd1234/redirect`,{redirect:'manual'});
   assert.equal(response.status,302);assert.equal(response.headers.get('location'),originalUrl);
  });
  assert.equal(updates,1);
 }finally{Link.findOne=originalFind;Link.updateOne=originalUpdate;Domain.exists=originalExists}
});

test('disabled or unknown short links do not redirect',async()=>{
 const originalFind=Link.findOne,originalUpdate=Link.updateOne,originalExists=Domain.exists;
 let updates=0;
 Link.findOne=()=>({lean:async()=>null});Link.updateOne=async()=>{updates++};Domain.exists=async()=>false;
 try{
  await withServer(async base=>{
   const response=await fetch(`${base}/api/view/Abcd1234/redirect`,{redirect:'manual'});
   assert.equal(response.status,404);assert.equal(response.headers.get('location'),null);
  });
  assert.equal(updates,0);
 }finally{Link.findOne=originalFind;Link.updateOne=originalUpdate;Domain.exists=originalExists}
});
