import test from 'node:test';
import assert from 'node:assert/strict';
import {remotePoint} from '../../frontend/src/services/remoteCoordinates.js';

test('maps clicks to the displayed frame and ignores letterboxed margins',()=>{
 const canvas={width:1280,height:800,getBoundingClientRect:()=>({left:10,top:20,width:400,height:600})};
 assert.deepEqual(remotePoint(210,320,canvas),{x:640,y:400});
 assert.equal(remotePoint(210,50,canvas),null);
 assert.equal(remotePoint(210,590,canvas),null);
 const wide={width:1280,height:800,getBoundingClientRect:()=>({left:5,top:10,width:1000,height:300})};
 assert.deepEqual(remotePoint(505,160,wide),{x:640,y:400});
 assert.equal(remotePoint(50,160,wide),null);
});
