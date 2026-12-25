import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import {z} from 'zod';
import {env} from './config/env.js';
import {User} from './models/index.js';
const {email,password}=z.object({email:z.string().email().transform(x=>x.toLowerCase()),password:z.string().min(14).max(72).refine(s=>Buffer.byteLength(s,'utf8')<=72,'Password exceeds 72 UTF-8 bytes')}).parse({email:process.env.ADMIN_EMAIL,password:process.env.ADMIN_PASSWORD});
await mongoose.connect(env.MONGO_URI);await User.init();
try{if(await User.exists({email}))throw Error('An account with this email exists; seed never overwrites accounts');await User.create({email,name:'Administrator',role:'admin',passwordHash:await bcrypt.hash(password,12)});console.log('Administrator created. Remove seed credentials from environment.');}
finally{await mongoose.disconnect()}
