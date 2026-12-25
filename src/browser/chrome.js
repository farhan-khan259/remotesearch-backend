import puppeteer from 'puppeteer-core';
import {isSearchUrl,isResourceUrl} from '../utils/policy.js';
export const VIEW={width:1280,height:800};
export function isVerificationResource(value){
 try{const url=new URL(value);return url.protocol==='https:'&&url.pathname.startsWith('/recaptcha/')&&['google.com','www.google.com','www.gstatic.com'].includes(url.hostname)}catch{return false}
}
export function pageStatus({url,status,hasCaptcha,unusualTraffic}){
 if(hasCaptcha)return {state:'verification',message:'Google requires verification. Complete the challenge in the remote page to continue.'};
 let restriction=false;try{restriction=new URL(url).pathname.startsWith('/sorry')}catch{}
 if(restriction||unusualTraffic||status===403||status===429)return {state:'restricted',message:'Google restricted access. Follow the instructions shown in the remote page.'};
 if(status>=400)return {state:'notice',message:'Remote server returned HTTP '+status+'.'};
 return {state:'ready',message:'Connected to remote Chromium.'};
}
export async function launchChrome({path,noSandbox=false,extraArgs=[]}){
 return puppeteer.launch({executablePath:path,headless:true,pipe:true,defaultViewport:VIEW,timeout:20000,ignoreDefaultArgs:['--disable-popup-blocking'],
 args:['--disable-background-networking','--disable-sync','--disable-quic','--dns-prefetch-disable','--disable-dev-shm-usage','--disable-extensions','--no-first-run',...(noSandbox?['--no-sandbox','--disable-setuid-sandbox']:[]),...extraArgs]});
}
export async function openContext(browser,{onFrame,onStatus,onDiagnostic,jpegQuality=78,policy={navigation:isSearchUrl,resource:isResourceUrl}}){
 const context=await browser.createBrowserContext({downloadBehavior:{policy:'deny'}});
 try{
 const page=await context.newPage();await page.setViewport(VIEW);await page.setBypassServiceWorker(true);
 await page.setRequestInterception(true);
 page.on('request',req=>{
  const url=req.url();const nav=req.isNavigationRequest()&&req.frame()===page.mainFrame();
  const allowed=nav?policy.navigation(url,{initial:false}):policy.resource(url);
  if(nav&&!allowed)onStatus?.('blocked','Navigation restricted to Google Search. External websites and account pages are not available.');
  (allowed?req.continue():req.abort('blockedbyclient')).catch(()=>{});
 });
 page.on('popup',p=>{void p.close().catch(()=>{});onStatus?.('notice','New tabs are disabled in the remote viewer.')});
 page.on('dialog',d=>void d.dismiss().catch(()=>{}));
 page.on('pageerror',()=>{});
 page.on('error',()=>onStatus?.('failed','Chromium page crashed.'));
 const responses=new Map();let inspection=0,lastInspection='';
 page.on('response',response=>{
  const request=response.request();
  if(response.status()>=400&&isVerificationResource(response.url()))onDiagnostic?.('verification-resource-failure','HTTP '+response.status());
  if(request.isNavigationRequest()&&request.frame()===page.mainFrame()){
   responses.set(response.url(),response.status());
   if(responses.size>20)responses.delete(responses.keys().next().value);
  }
 });
 page.on('requestfailed',request=>{if(isVerificationResource(request.url()))onDiagnostic?.('verification-resource-network-failure','no-http-status')});
 async function inspect(){
  const id=++inspection,url=page.url();
  if(!policy.navigation(url,{initial:false}))return;
  try{
   const details=await page.evaluate(()=>({
    hasCaptcha:!!document.querySelector('.g-recaptcha, iframe[src*="/recaptcha/"], textarea[name="g-recaptcha-response"]'),
    unusualTraffic:/unusual traffic from your (computer|network)|automated queries/i.test((document.body?.innerText||'').slice(0,12000))
   }));
   if(id!==inspection||page.url()!==url)return;
   const result=pageStatus({url,status:responses.get(url),...details});
   const key=result.state+'\n'+result.message;
   if(key!==lastInspection){lastInspection=key;onStatus?.(result.state,result.message)}
  }catch{}
 }
 page.on('domcontentloaded',()=>void inspect());
 page.on('framenavigated',frame=>{if(frame!==page.mainFrame()&&/\/recaptcha\//.test(frame.url()))void inspect()});
 const cdp=await page.createCDPSession();
 cdp.on('Page.screencastFrame',({data,sessionId})=>{
  void cdp.send('Page.screencastFrameAck',{sessionId}).catch(()=>onDiagnostic?.('frame-ack-failure','cdp'));
  try{onFrame?.(Buffer.from(data,'base64'))}catch{}
 });
 await cdp.send('Page.enable');
 await cdp.send('Page.startScreencast',{format:'jpeg',quality:jpegQuality,maxWidth:VIEW.width,maxHeight:VIEW.height,everyNthFrame:1});
 const inspectTimer=setInterval(()=>void inspect(),2000);inspectTimer.unref();
 let initialUrl;
 async function navigate(url){
  if(!policy.navigation(url,{initial:true}))throw new Error('Navigation denied by policy');
  initialUrl=url;lastInspection='';onStatus?.('loading','Loading remote webpage…');
  try{
   await page.goto(url,{waitUntil:'domcontentloaded',timeout:25000});
  }catch(e){const code=String(e.message).match(/net::ERR_[A-Z_]+/)?.[0];onStatus?.('notice','Navigation was interrupted, timed out, or blocked by the Google-only policy.'+(code?' ('+code+')':'')+' Try reload.');}
 }
 async function close(){clearInterval(inspectTimer);await cdp.send('Page.stopScreencast').catch(()=>{});await context.close().catch(()=>{})}
 async function reload(){const url=page.url();if(initialUrl&&!policy.navigation(url,{initial:false}))return navigate(initialUrl);lastInspection='';onStatus?.('loading','Reloading remote webpage…');try{await page.reload({waitUntil:'domcontentloaded',timeout:20000})}catch{onStatus?.('notice','Reload failed. Reconnect and check Google access.')}} 
 return {context,page,cdp,navigate,reload,close};
 }catch(e){await context.close().catch(()=>{});throw e}
}
const SPECIAL=new Set(['Enter','Backspace','Delete','Escape','Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','Space','Control+A','Control+Backspace','Control+Delete','Control+Z','Control+Y','Control+Home','Control+End']);
const clamp=(v,min,max)=>Math.max(min,Math.min(max,Number(v)||0));
export function validateInput(msg){
 if(!msg||typeof msg!=='object')return false;
 switch(msg.type){case 'move':case 'click':return Number.isFinite(msg.x)&&Number.isFinite(msg.y);
 case 'wheel':return Number.isFinite(msg.dx)&&Number.isFinite(msg.dy)&&Number.isFinite(msg.x)&&Number.isFinite(msg.y);
 case 'text':return typeof msg.text==='string'&&msg.text.length>0&&msg.text.length<=256&&!/[\u0000-\u001f\u007f]/.test(msg.text);
 case 'key':return SPECIAL.has(msg.key);
 case 'reload':case 'back':case 'end':return true;
 default:return false}
}
export async function applyInput(remote,msg){
 if(!validateInput(msg))return;
 const p=remote.page;const x=clamp(msg.x,0,VIEW.width-1),y=clamp(msg.y,0,VIEW.height-1);
 switch(msg.type){
  case 'move':await p.mouse.move(x,y);break;
  case 'click':await p.mouse.click(x,y,{button:'left',clickCount:msg.double===true?2:1});break;
  case 'wheel':await p.mouse.move(x,y);await p.mouse.wheel({deltaX:clamp(msg.dx,-1200,1200),deltaY:clamp(msg.dy,-1200,1200)});break;
  case 'text':await remote.cdp.send('Input.insertText',{text:msg.text});break;
  case 'key':if(msg.key.startsWith('Control+')){await p.keyboard.down('Control');try{await p.keyboard.press(msg.key.split('+')[1])}finally{await p.keyboard.up('Control')}}else await p.keyboard.press(msg.key);break;
  case 'reload':await remote.reload();break;
  case 'back':await p.goBack({waitUntil:'domcontentloaded',timeout:20000}).catch(()=>{});break;
 }
}
