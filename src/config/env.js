import dotenv from 'dotenv';
import { z } from 'zod';
dotenv.config();
const schema = z.object({
 NODE_ENV:z.enum(['development','test','production']).default('development'),
 PORT:z.coerce.number().int().min(1).max(65535).default(5000),
 BIND_HOST:z.string().default('127.0.0.1'),
 MONGO_URI:z.string().min(1),
 JWT_SECRET:z.string().min(40),
 PUBLIC_BASE_URL:z.string().url(),
 CHROME_PATH:z.string().min(1),
 CHROME_DEV_NO_SANDBOX:z.enum(['true','false']).default('false'),
 TRUST_PROXY:z.enum(['true','false']).default('false'),
 PUBLIC_REGISTRATION:z.enum(['true','false']).default('true'),
 VPS_PUBLIC_IPS:z.string().default(''),
 MAX_SESSIONS:z.coerce.number().int().min(1).max(30).default(3),
 MAX_QUEUE:z.coerce.number().int().min(0).max(100).default(12),
 SESSION_IDLE_SECONDS:z.coerce.number().int().min(30).max(3600).default(300),
 SESSION_MAX_SECONDS:z.coerce.number().int().min(60).max(86400).default(1800),
 MAX_BROWSER_RSS_MB:z.coerce.number().int().min(256).max(65536).default(3000),
 RELOAD_MIN_INTERVAL_MS:z.coerce.number().int().min(1000).max(60000).default(5000),
 SCREENCAST_JPEG_QUALITY:z.coerce.number().int().min(40).max(95).default(78),
});
export const env=schema.parse(process.env);
export const base=new URL(env.PUBLIC_BASE_URL);
if(!['http:','https:'].includes(base.protocol))throw Error('PUBLIC_BASE_URL must use HTTP(S)');
if(env.NODE_ENV==='production'&&/(REPLACE_WITH|YOUR_LONG_RANDOM)/i.test(env.JWT_SECRET))throw Error('Set a real random JWT secret');
if(base.pathname!=='/'||base.search||base.hash||base.username||base.password)throw Error('PUBLIC_BASE_URL must contain only scheme and host');
if(env.NODE_ENV==='production'&&(base.protocol!=='https:'||env.CHROME_DEV_NO_SANDBOX==='true'))throw Error('Production requires HTTPS and Chrome sandbox');
export const secure=base.protocol==='https:';
