import {createServer} from 'node:http';
import mongoose from 'mongoose';
import {env} from './config/env.js';
import {loadSettings} from './config/settings.js';
import {Session,User,Link,Domain,Log,Setting} from './models/index.js';
import {createApp} from './app.js';
import {manager} from './browser/manager.js';
import {gateway} from './websocket/gateway.js';
await mongoose.connect(env.MONGO_URI,{serverSelectionTimeoutMS:10000});
await Promise.all([User.init(),Link.init(),Domain.init(),Session.init(),Log.init(),Setting.init()]);
await Session.updateMany({status:{$in:['active','starting','queued']}},{$set:{status:'failed',reason:'Process restarted'}});
await loadSettings();
const server=createServer(createApp());const ws=gateway(server);manager.start();
server.listen(env.PORT,env.BIND_HOST,()=>console.log('Remote Search API ready on '+env.BIND_HOST+':'+env.PORT));
let stopping=false;
async function stop(){if(stopping)return;stopping=true;const timeout=setTimeout(()=>process.exit(1),25000);timeout.unref();ws.close();server.close();await manager.stop();await mongoose.disconnect();clearTimeout(timeout);process.exit(0)}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
