import {z} from 'zod';
export const fail=(status,message)=>Object.assign(new Error(message),{status});
export function parse(schema,value){const r=schema.safeParse(value);if(!r.success)throw fail(400,r.error.issues[0]?.message||'Invalid input');return r.data}
export const id=z.string().regex(/^[a-f0-9]{24}$/i,'Invalid record ID');
export const paging=z.object({page:z.coerce.number().int().min(1).max(10000).default(1),limit:z.coerce.number().int().min(1).max(100).default(10),q:z.string().max(100).default(''),status:z.string().max(24).optional()});
export const escapeRegex=(s)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export async function list(Model,filter,p,projection){const [items,total]=await Promise.all([Model.find(filter,projection).sort({createdAt:-1}).skip((p.page-1)*p.limit).limit(p.limit).lean(),Model.countDocuments(filter)]);return {items,total,page:p.page,pages:Math.max(1,Math.ceil(total/p.limit))}}
