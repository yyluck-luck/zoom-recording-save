import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { collect } from '../cli.js';

const bytes=Buffer.from('000000106674797069736f6d00000000','hex');
async function setup(t, landing, html) {
  const dir=await mkdtemp(path.join(tmpdir(),'zoom-login-return-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const browser=await chromium.launch({channel:'chrome',headless:true});
  t.after(()=>browser.close());
  const context=await browser.newContext();
  let signedIn=false, visits=0;
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/video.mp4') return route.fulfill({contentType:'video/mp4',body:bytes});
    if(url.pathname==='/login') {
      signedIn=true;
      return route.fulfill({contentType:'text/html',body:`<script>location.replace(${JSON.stringify(landing)})</script>`});
    }
    if(url.pathname==='/rec/share/demo') {
      visits++;
      if(!signedIn) return route.fulfill({status:302,headers:{location:'/login'}});
      return route.fulfill({contentType:'text/html',body:'<script>fetch("/video.mp4")</script>'});
    }
    return route.fulfill({contentType:'text/html',body:html});
  });
  return {context,dir,visits:()=>visits};
}

for(const [landing,html] of [
  ['/sso','<h1>Launch Zoom Workplace</h1><a href="zoommtg://zoom.us/sso">Launch Zoom</a><p>Download Zoom Workplace</p>'],
  ['/profile','<h1>My profile</h1>']
]) test('returns to the original recording after login lands on '+landing,async t=>{
  const f=await setup(t,landing,html);
  const result=await collect(f.context,'https://example.zoom.us/rec/share/demo',f.dir,7000,()=>{},async(_,output)=>writeFile(output,bytes));
  assert.deepEqual(await readFile(result),bytes);
  assert.equal(f.visits(),2);
});

test('does not interrupt unfinished SSO even when its footer advertises the app',async t=>{
  const f=await setup(t,'/sso','<h1>Sign in with SSO</h1><input type="email"><a href="/download">Download Zoom Workplace</a>');
  await assert.rejects(collect(f.context,'https://example.zoom.us/rec/share/demo',f.dir,3500,()=>{}),/No recording media/);
  assert.equal(f.visits(),1);
});

test('explicit return request recovers an unrecognized post-login page',async t=>{
  const f=await setup(t,'/custom-finish','<h1>Sign-in complete</h1>');
  let requested=false;
  const result=await collect(f.context,'https://example.zoom.us/rec/share/demo',f.dir,7000,()=>{},async(_,output)=>writeFile(output,bytes),()=>{
    if(!requested && f.context.pages().some(p=>p.url().endsWith('/custom-finish'))) { requested=true; return true; }
    return false;
  });
  assert.deepEqual(await readFile(result),bytes);
  assert.equal(requested,true);
});
