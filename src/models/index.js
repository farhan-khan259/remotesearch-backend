import mongoose from 'mongoose';
const {Schema,model}=mongoose; const oid=Schema.Types.ObjectId;
const options={timestamps:true,versionKey:false};
export const User=model('User',new Schema({name:{type:String,required:true},email:{type:String,required:true,unique:true,lowercase:true},passwordHash:{type:String,required:true,select:false},role:{type:String,enum:['user','admin'],default:'user'},status:{type:String,enum:['active','disabled'],default:'active'},tokenVersion:{type:Number,default:0}},options));
export const Link=model('ShortLink',new Schema({originalUrl:{type:String,required:true},shortCode:{type:String,required:true,unique:true},shortDomain:{type:String,required:true},owner:{type:oid,ref:'User',required:true,index:true},status:{type:String,enum:['active','disabled'],default:'active'},clickCount:{type:Number,default:0},sessionCount:{type:Number,default:0}},options).index({owner:1,createdAt:-1}));
export const Session=model('BrowserSession',new Schema({sessionId:{type:String,unique:true},shortLinkId:{type:oid,ref:'ShortLink',index:true},visitorId:String,contextId:String,lastActivity:Date,expiresAt:Date,status:{type:String,enum:['queued','starting','active','ended','failed','expired']},reason:String},options).index({createdAt:1},{expireAfterSeconds:2592000}));
export const Domain=model('Domain',new Schema({domain:{type:String,unique:true,required:true},challenge:String,verified:{type:Boolean,default:false},ssl:{type:Boolean,default:false},active:{type:Boolean,default:false}},options));
export const Log=model('Log',new Schema({event:{type:String,index:true},userId:oid,shortLinkId:oid,sessionId:String,details:String},options).index({createdAt:1},{expireAfterSeconds:2592000}));
export const Setting=model('Setting',new Schema({key:{type:String,unique:true},value:Schema.Types.Mixed},options));
export async function log(event,data={}){try{await Log.create({event,...data,details:data.details?.slice(0,500)})}catch(e){console.error('Log storage error:',e.message)}}
