import {Router} from 'express';
import {rateLimit} from 'express-rate-limit';
import {z} from 'zod';
import bcrypt from 'bcryptjs';
import {User,log} from '../models/index.js';
import {env} from '../config/env.js';
import {auth,authCookie,clearAuth} from '../middleware/auth.js';
import {parse,fail} from '../utils/http.js';
const r=Router();const limiter=rateLimit({windowMs:15*60000,limit:20,standardHeaders:'draft-8',legacyHeaders:false});
const credentials=z.object({email:z.string().email().max(254).transform(s=>s.toLowerCase()),password:z.string().min(10).max(72).refine(s=>Buffer.byteLength(s,'utf8')<=72,'Password is too long in UTF-8 bytes')});
const safe=u=>({id:u._id,name:u.name,email:u.email,role:u.role,createdAt:u.createdAt});
r.get('/config',(req,res)=>res.json({registration:env.PUBLIC_REGISTRATION==='true'}));
r.post('/register',limiter,async(req,res)=>{
 if(env.PUBLIC_REGISTRATION!=='true')throw fail(403,'Registration disabled');
 const d=parse(credentials.extend({name:z.string().trim().min(2).max(100)}),req.body);
 if(await User.exists({email:d.email}))throw fail(409,'Email already registered');
 const u=await User.create({name:d.name,email:d.email,passwordHash:await bcrypt.hash(d.password,12)});
 authCookie(res,u);await log('user.registered',{userId:u._id});res.status(201).json(safe(u));
});
r.post('/login',limiter,async(req,res)=>{
 const d=parse(credentials,req.body);const u=await User.findOne({email:d.email}).select('+passwordHash');
 if(!u||u.status!=='active'||!await bcrypt.compare(d.password,u.passwordHash))throw fail(401,'Invalid email or password');
 authCookie(res,u);res.json(safe(u));
});
r.get('/me',auth,(req,res)=>res.json(safe(req.user)));
r.post('/logout',auth,async(req,res)=>{req.user.tokenVersion++;await req.user.save();clearAuth(res);res.json({ok:true})});
r.patch('/profile',auth,async(req,res)=>{const d=parse(z.object({name:z.string().trim().min(2).max(100)}),req.body);req.user.name=d.name;await req.user.save();res.json(safe(req.user))});
r.post('/password',auth,limiter,async(req,res)=>{const d=parse(z.object({current:z.string().min(1).max(72),password:z.string().min(10).max(72).refine(s=>Buffer.byteLength(s,'utf8')<=72,'Password is too long in UTF-8 bytes')}),req.body);const u=await User.findById(req.user._id).select('+passwordHash');if(!await bcrypt.compare(d.current,u.passwordHash))throw fail(400,'Current password incorrect');u.passwordHash=await bcrypt.hash(d.password,12);u.tokenVersion++;await u.save();authCookie(res,u);res.json({ok:true})});
export default r;
