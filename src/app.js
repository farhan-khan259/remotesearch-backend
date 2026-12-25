import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import {rateLimit} from 'express-rate-limit';
import mongoose from 'mongoose';
import {env} from './config/env.js';
import {csrf} from './middleware/auth.js';
import auth from './routes/auth.js';
import links from './routes/links.js';
import viewer from './routes/viewer.js';
import admin from './routes/admin.js';
export function createApp(){
 const app=express();app.disable('x-powered-by');
 if(env.TRUST_PROXY==='true')app.set('trust proxy','loopback');
 app.use(helmet({crossOriginEmbedderPolicy:false,contentSecurityPolicy:{directives:{defaultSrc:["'self'"],imgSrc:["'self'",'blob:','data:'],connectSrc:["'self'",'wss:','ws:']}}}));
 app.use(express.json({limit:'16kb'}),cookieParser());
 app.use('/api',rateLimit({windowMs:60000,limit:180,standardHeaders:'draft-8',legacyHeaders:false}));
 app.use('/api',csrf);app.use('/api',(req,res,next)=>{res.set('Cache-Control','no-store');next()});
 app.get('/api/health',(req,res)=>res.status(mongoose.connection.readyState===1?200:503).json({ok:mongoose.connection.readyState===1}));
 app.use('/api/auth',auth);app.use('/api/links',links);app.use('/api/view',viewer);app.use('/api/admin',admin);
 app.use('/api',(req,res)=>res.status(404).json({error:'Endpoint not found'}));
 app.use((err,req,res,next)=>{if(res.headersSent)return next(err);if(err.code===11000)return res.status(409).json({error:'Record already exists'});const status=err.status>=400&&err.status<600?err.status:500;if(status===500)console.error(err);res.status(status).json({error:status===500?'Unexpected server error':err.message})});
 return app;
}
