import {Router} from 'express';
import {randomBytes} from 'node:crypto';
import dns from 'node:dns/promises';
import tls from 'node:tls';
import {isIP} from 'node:net';
import {z} from 'zod';
import {User,Link,Session,Domain,Log,log} from '../models/index.js';
import {env,base} from '../config/env.js';
import {runtime,saveSettings} from '../config/settings.js';
import {auth,admin} from '../middleware/auth.js';
import {parse,paging,list,id,fail,escapeRegex} from '../utils/http.js';
import {validDomain} from '../utils/policy.js';
import {manager} from '../browser/manager.js';
import {linkView} from './links.js';
const r=Router();r.use(auth,admin);
r.get('/overview',async(req,res)=>{const [users,links,launches,failures]=await Promise.all([User.countDocuments(),Link.countDocuments(),Log.countDocuments({event:'browser.launched'}),Log.countDocuments({event:'browser.failure'})]);res.json({users,links,launches,failures, ...manager.counts(),totalLaunches:launches})});
r.get('/sessions',(req,res)=>res.json(manager.snapshots()));
r.get('/session-history',async(req,res)=>res.json(await list(Session,{},parse(paging,req.query),{visitorId:0,contextId:0})));
r.delete('/sessions/:id',async(req,res)=>{if(!await manager.endId(req.params.id))throw fail(404,'Session no longer active');res.json({ok:true})});
r.get('/users',async(req,res)=>{const p=parse(paging,req.query);const f=p.q?{$or:[{email:{$regex:escapeRegex(p.q),$options:'i'}},{name:{$regex:escapeRegex(p.q),$options:'i'}}]}:{};res.json(await list(User,f,p,{passwordHash:0,tokenVersion:0}))});
r.patch('/users/:id',async(req,res)=>{const uid=parse(id,req.params.id);if(uid===String(req.user._id))throw fail(400,'Cannot disable your own account');const {status}=parse(z.object({status:z.enum(['active','disabled'])}),req.body);const u=await User.findByIdAndUpdate(uid,{$set:{status},$inc:{tokenVersion:1}},{new:true});if(!u)throw fail(404,'User not found');if(status==='disabled'){const links=await Link.find({owner:u._id}).select('_id');await Link.updateMany({owner:u._id},{$set:{status:'disabled'}});await Promise.all(links.map(l=>manager.endLink(String(l._id))))}await log('admin.user.status',{userId:req.user._id,details:uid+': '+status});res.json({ok:true})});
r.get('/links',async(req,res)=>{const p=parse(paging,req.query);const f=p.q?{$or:[{shortCode:{$regex:escapeRegex(p.q),$options:'i'}},{originalUrl:{$regex:escapeRegex(p.q),$options:'i'}}]}:{};const result=await list(Link,f,p);res.json({...result,items:result.items.map(linkView)})});
r.delete('/links/:id',async(req,res)=>{const l=await Link.findByIdAndDelete(parse(id,req.params.id));if(!l)throw fail(404,'Link not found');await manager.endLink(String(l._id));await log('admin.link.deleted',{userId:req.user._id,shortLinkId:l._id});res.json({ok:true})});
r.get('/logs',async(req,res)=>{const p=parse(paging,req.query);res.json(await list(Log,p.q?{event:{$regex:escapeRegex(p.q),$options:'i'}}:{},p))});
r.get('/settings',(req,res)=>res.json(runtime));
const settingsSchema=z.object({maxSessions:z.coerce.number().int().min(1).max(30),idleSeconds:z.coerce.number().int().min(30).max(3600),maxSeconds:z.coerce.number().int().min(60).max(86400),maxBrowserRssMb:z.coerce.number().int().min(256).max(65536)}).refine(x=>x.idleSeconds<=x.maxSeconds,'Idle timeout must not exceed maximum session duration');
r.put('/settings',async(req,res)=>{const d=parse(settingsSchema,req.body);res.json(await saveSettings(d));manager.drain();void log('admin.settings.changed',{userId:req.user._id})});
r.get('/domains',async(req,res)=>res.json(await Domain.find().sort({createdAt:-1}).lean()));
r.post('/domains',async(req,res)=>{const {domain}=parse(z.object({domain:z.string().trim().toLowerCase().refine(validDomain,'Enter a valid domain name')}),req.body);if(domain===base.hostname||await Domain.exists({domain}))throw fail(409,'Domain already configured');const d=await Domain.create({domain,challenge:randomBytes(24).toString('hex')});res.status(201).json(d)});
async function verifyDomain(d){
 const allowed=env.VPS_PUBLIC_IPS.split(',').map(x=>x.trim()).filter(isIP);
 if(!allowed.length)throw fail(400,'Set VPS_PUBLIC_IPS on the server before verifying custom domains');
 const records=await Promise.allSettled([dns.resolveTxt('_remote-search.'+d.domain),dns.resolve4(d.domain),dns.resolve6(d.domain)]);
 const txt=records[0].status==='fulfilled'?records[0].value.map(x=>x.join('')):[];
 const ips=records.slice(1).flatMap(x=>x.status==='fulfilled'?x.value:[]);
 d.verified=txt.includes('remote-search='+d.challenge)&&ips.length>0&&ips.every(ip=>allowed.includes(ip));
 d.ssl=false;
 if(d.verified){
  d.ssl=await new Promise(resolve=>{
   const s=tls.connect({host:ips[0],port:443,servername:d.domain,rejectUnauthorized:true},()=>{const ok=s.authorized;s.end();resolve(ok)});
   s.setTimeout(5000,()=>{s.destroy();resolve(false)});s.once('error',()=>resolve(false));
  });
 }
 if(!d.verified||!d.ssl)d.active=false;
 await d.save();return d;
}
r.post('/domains/:id/verify',async(req,res)=>{const d=await Domain.findById(parse(id,req.params.id));if(!d)throw fail(404,'Domain not found');res.json(await verifyDomain(d))});
r.patch('/domains/:id',async(req,res)=>{const d=await Domain.findById(parse(id,req.params.id));if(!d)throw fail(404,'Domain not found');const {active}=parse(z.object({active:z.boolean()}),req.body);if(active){await verifyDomain(d);if(!d.verified||!d.ssl)throw fail(400,'DNS verification and valid SSL are required')}d.active=active;await d.save();if(!active){const links=await Link.find({shortDomain:d.domain}).select('_id');await Promise.all(links.map(l=>manager.endLink(String(l._id))))}res.json(d)});
r.delete('/domains/:id',async(req,res)=>{const d=await Domain.findById(parse(id,req.params.id));if(!d)throw fail(404,'Domain not found');if(await Link.exists({shortDomain:d.domain}))throw fail(409,'Delete or migrate existing links before removing the domain');await d.deleteOne();res.json({ok:true})});
export default r;
