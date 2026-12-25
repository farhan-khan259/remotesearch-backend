const NAV_HOSTS=new Set(['google.com','www.google.com']);
const RES_HOST_SUFFIXES=['google.com','gstatic.com','googleusercontent.com'];
const validHost=(host,suffix)=>host===suffix||host.endsWith('.'+suffix);
export function isSearchUrl(input,{initial=true}={}){
 if(typeof input!=='string'||input.length>4096||/[\u0000-\u0020\u007f]/.test(input))return false;
 try{
 const u=new URL(input);
 return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&NAV_HOSTS.has(u.hostname)&&
 (initial ? u.pathname==='/search'&&!!u.searchParams.get('q')?.trim() :
 ['/search','/webhp','/','/sorry','/sorry/index'].includes(u.pathname));
 }catch{return false}
}
export function isResourceUrl(input){
 try{
 const u=new URL(input);
 if(['data:','blob:'].includes(u.protocol))return true;
 return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&RES_HOST_SUFFIXES.some(s=>validHost(u.hostname,s));
 }catch{return false}
}
export function validDomain(input){
 if(typeof input!=='string'||input.length>253)return false;
 return /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(input);
}
export function shortCodeValid(s){return typeof s==='string'&&/^[A-Za-z0-9_-]{8}$/.test(s)}
