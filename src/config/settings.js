import {env} from './env.js';
import {Setting} from '../models/index.js';
export const defaults={maxSessions:env.MAX_SESSIONS,idleSeconds:env.SESSION_IDLE_SECONDS,maxSeconds:env.SESSION_MAX_SECONDS,maxBrowserRssMb:env.MAX_BROWSER_RSS_MB};
export const runtime={...defaults};
export async function loadSettings(){const s=await Setting.findOne({key:'browser'});if(s)Object.assign(runtime,s.value)}
export async function saveSettings(values){await Setting.findOneAndUpdate({key:'browser'},{$set:{value:values}},{upsert:true});Object.assign(runtime,values);return runtime}
