import {Router} from 'express';
import {randomBytes} from 'node:crypto';
import {z} from 'zod';
import {Link,Domain,log} from '../models/index.js';
import {base} from '../config/env.js';
import {auth} from '../middleware/auth.js';
import {isSearchUrl} from '../utils/policy.js';
import {parse,fail,paging,escapeRegex,id,list} from '../utils/http.js';
import {manager} from '../browser/manager.js';
const r=Router(); r.use(auth);
export const linkView=l=>({...l,shortUrl:(l.shortDomain===base.host?base.origin:'https://'+l.shortDomain)+'/'+l.shortCode});
r.get('/domains',async(req,res)=>res.json([base.host,...(await Domain.find({verified:true,ssl:true,active:true}).lean()).map(d=>d.domain).filter(d=>d!==base.host)]));
r.get('/stats',async(req,res)=>{const [doc]=await Link.aggregate([{$match:{owner:req.user._id}},{$group:{_id:null,total:{$sum:1},active:{$sum:{$cond:[{$eq:['$status','active']},1,0]}},views:{$sum:'$clickCount'},sessions:{$sum:'$sessionCount'}}}]);res.json(doc||{total:0,active:0,views:0,sessions:0})});
r.get('/',async(req,res)=>{const p=parse(paging,req.query);const f={owner:req.user._id};if(p.status)f.status=parse(z.enum(['active','disabled']),p.status);if(p.q)f.$or=[{originalUrl:{$regex:escapeRegex(p.q),$options:'i'}},{shortCode:{$regex:escapeRegex(p.q),$options:'i'}}];const result=await list(Link,f,p);res.json({...result,items:result.items.map(linkView)})});
r.post('/',async(req,res)=>{
 const d=parse(z.object({url:z.string().max(4096).refine(v=>isSearchUrl(v),'Only HTTPS Google Search URLs with a query are allowed'),domain:z.string().max(253).optional()}),req.body);
 const domain=d.domain||base.host;
 if(domain!==base.host&&!await Domain.exists({domain,verified:true,ssl:true,active:true}))throw fail(400,'Domain is not active');
 let link;for(let i=0;i<6;i++){try{const code=randomBytes(6).toString('base64url');if(['register'].includes(code))continue;link=await Link.create({originalUrl:d.url,shortCode:code,shortDomain:domain,owner:req.user._id});break}catch(e){if(e.code!==11000)throw e}}
 if(!link)throw fail(503,'Could not allocate a short code');await log('link.created',{userId:req.user._id,shortLinkId:link._id});res.status(201).json(linkView(link.toObject()));
});
r.get('/:id',async(req,res)=>{const l=await Link.findOne({_id:parse(id,req.params.id),owner:req.user._id}).lean();if(!l)throw fail(404,'Link not found');res.json(linkView(l))});
r.patch('/:id',async(req,res)=>{const {status}=parse(z.object({status:z.enum(['active','disabled'])}),req.body);const l=await Link.findOneAndUpdate({_id:parse(id,req.params.id),owner:req.user._id},{$set:{status}},{new:true}).lean();if(!l)throw fail(404,'Link not found');if(status==='disabled')await manager.endLink(String(l._id));res.json(linkView(l))});
r.delete('/:id',async(req,res)=>{const l=await Link.findOneAndDelete({_id:parse(id,req.params.id),owner:req.user._id});if(!l)throw fail(404,'Link not found');await manager.endLink(String(l._id));await log('link.deleted',{shortLinkId:l._id,userId:req.user._id});res.json({ok:true})});
export default r;
