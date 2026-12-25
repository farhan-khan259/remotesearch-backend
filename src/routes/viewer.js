import {Router} from 'express';
import {rateLimit} from 'express-rate-limit';
import {z} from 'zod';
import {Link,Domain} from '../models/index.js';
import {base} from '../config/env.js';
import {shortCodeValid,isSearchUrl} from '../utils/policy.js';
import {sign,visitor} from '../middleware/auth.js';
import {parse,fail} from '../utils/http.js';
export async function resolveLink(code,host){
 if(!shortCodeValid(code)||typeof host!=='string')return null;
 const l=await Link.findOne({shortCode:code,shortDomain:host,status:'active'}).lean();
 if(!l||!isSearchUrl(l.originalUrl))return null;
 if(host!==base.host&&!await Domain.exists({domain:host,verified:true,ssl:true,active:true}))return null;
 return l;
}
const r=Router();const limit=rateLimit({windowMs:60000,limit:20,standardHeaders:'draft-8',legacyHeaders:false});
r.get('/:code',async(req,res)=>{const l=await resolveLink(req.params.code,req.get('host'));if(!l)throw fail(404,'This short link does not exist or has been disabled.');res.json({code:l.shortCode,status:'active'})});
r.get('/:code/redirect',async(req,res)=>{const l=await resolveLink(req.params.code,req.get('host'));if(!l)throw fail(404,'This short link does not exist or has been disabled.');await Link.updateOne({_id:l._id},{$inc:{clickCount:1}});res.redirect(302,l.originalUrl)});
r.post('/:code/session',limit,async(req,res)=>{
 const {tab}=parse(z.object({tab:z.string().uuid()}),req.body);
 const l=await resolveLink(req.params.code,req.get('host'));if(!l)throw fail(404,'Short link unavailable');
 const vid=visitor(req,res);await Link.updateOne({_id:l._id},{$inc:{clickCount:1}});
 res.json({token:sign('viewer',{sub:vid,tab,code:l.shortCode,host:req.get('host')},'2m')});
});
export default r;
