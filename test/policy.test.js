import test from 'node:test';
import assert from 'node:assert/strict';
import {isSearchUrl,isResourceUrl,validDomain,shortCodeValid} from '../src/utils/policy.js';
import {escapeRegex,parse} from '../src/utils/http.js';
import {validateInput,pageStatus,isVerificationResource} from '../src/browser/chrome.js';
const real='https://www.google.com/search?q=apkgames&oq=ap&client=ms-android-transsion&sourceid=chrome-mobile&ie=UTF-8';
test('accepts exact allowed Google Search URL with existing parameters',()=>{assert(isSearchUrl(real));assert(isSearchUrl('https://google.com/search?q=hello%20world'));assert(isSearchUrl('https://www.google.com/search?q=a&tbm=isch'))});
test('rejects SSRF, deceptive hosts, credentials, non-search and non-HTTPS destinations',()=>{
 for(const u of ['http://www.google.com/search?q=x','https://google.com.evil.example/search?q=x','https://evil.example@www.google.com/search?q=x','https://www.google.com@127.0.0.1/search?q=x','https://127.0.0.1/search?q=x','https://169.254.169.254/search?q=x','https://www.google.com:444/search?q=x','https://www.google.com/url?q=https://example.com','https://www.google.com/search?q=','file:///etc/passwd','javascript:alert(1)',' https://www.google.com/search?q=x','https://accounts.google.com/search?q=x','https://www.google.com/search?q=x\n'])assert.equal(isSearchUrl(u),false,u)
});
test('navigation supports only approved internal paths, including restriction page',()=>{
 assert(isSearchUrl('https://www.google.com/sorry/index',{initial:false}));assert(!isSearchUrl('https://www.google.com/sorry/index'));
 assert(!isSearchUrl('https://www.google.com/maps',{initial:false}));assert(!isSearchUrl('https://www.google.com/url?url=https://example.org',{initial:false}));
});
test('subresources reject private addresses, host suffix confusion and non-HTTPS',()=>{
 for(const u of ['https://fonts.gstatic.com/font.woff','https://lh3.googleusercontent.com/image','https://www.google.com/favicon.ico','data:image/png;base64,AA'])assert(isResourceUrl(u),u);
 for(const u of ['https://gstatic.com.attacker.test/a','https://192.168.1.1/a','https://localhost/a','http://gstatic.com/a','https://gstatic.com:123/a','https://gstatic.com@evil.test/a'])assert(!isResourceUrl(u),u);
});
test('domain and short code validation',()=>{assert(validDomain('links.example.com'));for(const v of ['http://example.com','-hello.com','a..com','127.0.0.1','localhost','example.com/path'])assert(!validDomain(v),v);assert(shortCodeValid('aB_3cd-E'));assert(!shortCodeValid('../admin'))});
test('regex terms are escaped, input commands are bounded and arbitrary navigation unsupported',()=>{
 const input='.*[x](a)?';assert(new RegExp(escapeRegex(input)).test(input));assert(!new RegExp(escapeRegex(input)).test('matches everything'));
 assert(validateInput({type:'text',text:'hello'}));assert(validateInput({type:'key',key:'Control+A'}));assert(!validateInput({type:'text',text:'x'.repeat(257)}));assert(!validateInput({type:'key',key:'Control+L'}));assert(!validateInput({type:'click',x:Infinity,y:0}));assert(!validateInput({type:'navigate',url:'https://evil.test'}));
});
test('recognizes challenges and restrictions without marking them as solved',()=>{
 assert.equal(pageStatus({url:'https://www.google.com/sorry/index',status:429,hasCaptcha:true}).state,'verification');
 assert.equal(pageStatus({url:'https://www.google.com/sorry/index',status:200}).state,'restricted');
 assert.equal(pageStatus({url:'https://www.google.com/search?q=x',status:403}).state,'restricted');
 assert.equal(pageStatus({url:'https://www.google.com/search?q=x',status:200,unusualTraffic:true}).state,'restricted');
 assert.equal(pageStatus({url:'https://www.google.com/search?q=x',status:200}).state,'ready');
});
test('identifies only HTTPS Google reCAPTCHA resources for sanitized failure diagnostics',()=>{
 assert(isVerificationResource('https://www.google.com/recaptcha/api2/anchor?k=token'));
 assert(isVerificationResource('https://www.gstatic.com/recaptcha/releases/abc/script.js'));
 for(const url of ['http://www.google.com/recaptcha/api2/anchor','https://google.com/search?q=recaptcha','https://www.google.com.evil.test/recaptcha/api2/anchor','https://evil.test/recaptcha/api2/anchor'])assert.equal(isVerificationResource(url),false,url);
});
