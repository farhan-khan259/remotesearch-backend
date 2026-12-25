import jwt from 'jsonwebtoken';
import {randomBytes} from 'node:crypto';
import {env,base,secure} from '../config/env.js';
import {User,Domain} from '../models/index.js';
const opts={httpOnly:true,secure,sameSite:'lax',path:'/'};
export function sign(scope,data,expiresIn){return jwt.sign({...data,scope},env.JWT_SECRET,{algorithm:'HS256',issuer:'remote-search',expiresIn})}
export function verify(token,scope){try{const p=jwt.verify(token,env.JWT_SECRET,{algorithms:['HS256'],issuer:'remote-search'});return p.scope===scope?p:null}catch{return null}}
export function authCookie(res,user){res.cookie('rs_auth',sign('auth',{sub:String(user._id),v:user.tokenVersion},'8h'),{...opts,maxAge:8*3600*1000})}
export function clearAuth(res){res.clearCookie('rs_auth',opts)}
export function visitor(req,res){let p=verify(req.cookies.rs_visitor,'visitor');if(!p){p={sub:randomBytes(24).toString('hex')};res.cookie('rs_visitor',sign('visitor',p,'7d'),{...opts,maxAge:7*86400000})}return p.sub}
export async function auth(req,res,next){
 const p=verify(req.cookies.rs_auth,'auth');if(!p)return res.status(401).json({error:'Sign in required'});
 const user=await User.findById(p.sub);
 if(!user||user.status!=='active'||user.tokenVersion!==p.v)return res.status(401).json({error:'Session expired'});
 req.user=user;next();
}
export function admin(req,res,next){if(req.user?.role!=='admin')return res.status(403).json({error:'Admin access required'});next()}
export async function allowedOrigin(origin,host){
 if(!origin||!host)return false;
 try{const o=new URL(origin);if(o.host!==host||o.origin!==origin)return false;if(o.origin===base.origin)return true;
 if(o.protocol!=='https:')return false;
 return !!await Domain.exists({domain:o.hostname,verified:true,ssl:true,active:true});
 }catch{return false}
}
export async function csrf(req,res,next){
 if(['GET','HEAD','OPTIONS'].includes(req.method))return next();
 if(req.get('x-requested-with')!=='RemoteSearch'||!await allowedOrigin(req.get('origin'),req.get('host')))return res.status(403).json({error:'Invalid request origin'});
 next();
}
