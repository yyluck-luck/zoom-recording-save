import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { collect } from '../cli.js';
import { mediaUrl, saveRanges } from '../media.js';

const payload = Buffer.alloc(1200000, 42);
payload.writeUInt32BE(24, 0);
payload.write('ftypisom', 4);
function fixtureAPI({failOnce = false, malformed = false} = {}) {
  let failed = false, calls = 0;
  return {
    get calls() { return calls; },
    async get(url, options) {
      calls++;
      assert.equal(options.maxRedirects, 0, 'Never forward authentication to redirects');
      const [,a,b] = /^bytes=(\d+)-(\d+)$/.exec(options.headers.range);
      const start = Number(a), end = Number(b);
      if (failOnce && end > 0 && !failed) { failed = true; throw Error('Simulated connection interruption'); }
      return {
        status: () => 206,
        headers: () => ({'content-range': `bytes ${malformed ? start+1 : start}-${end}/${payload.length}`}),
        body: async () => payload.subarray(start,end+1),
        dispose: async () => {}
      };
    }
  };
}

test('media destination excludes non-Zoom hosts and unsafe URL forms', () => {
  assert.equal(mediaUrl('https://ssrweb.zoom.us/replay02/demo.mp4?token=test'),true);
  for (const url of ['http://zoom.us/demo.mp4','https://zoom.us.evil.test/demo.mp4','https://user:pass@zoom.us/demo.mp4','https://zoom.us:444/demo.mp4','https://zoom.us/demo.m3u8']) assert.equal(mediaUrl(url),false);
});

test('interrupted ranges retry and reconstruct every byte', async t => {
  const dir=await mkdtemp(path.join(tmpdir(),'zoom-ranges-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const api=fixtureAPI({failOnce:true});
  const output=path.join(dir,'out.mp4');
  let received=0;
  await saveRanges(api,'https://ssrweb.zoom.us/demo.mp4',{},output,n=>received=n);
  assert.deepEqual(await readFile(output),payload);
  assert.equal(received,payload.length);
  assert.equal(api.calls,5);
});

test('incorrect Content-Range is rejected without creating an output', async t => {
  const dir=await mkdtemp(path.join(tmpdir(),'zoom-invalid-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const output=path.join(dir,'out.mp4');
  await assert.rejects(saveRanges(fixtureAPI({malformed:true}),'https://ssrweb.zoom.us/demo.mp4',{},output),/Media transfer failed/);
  await assert.rejects(readFile(output),{code:'ENOENT'});
});

test('Chrome detects playback media after login with no download button', async t => {
  const dir=await mkdtemp(path.join(tmpdir(),'zoom-no-button-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const browser=await chromium.launch({channel:'chrome',headless:true});
  t.after(()=>browser.close());
  const context=await browser.newContext();
  await context.addCookies([{name:'fixture_session',value:'synthetic-only',domain:'example.zoom.us',path:'/'}]);
  let loggedIn=false, transferred=false;
  await context.route('**/*',async route=>{
    const pathname=new URL(route.request().url()).pathname;
    if(pathname==='/demo.mp4') return route.fulfill({status:206,contentType:'video/mp4',headers:{'content-range':`bytes 0-${payload.length-1}/${payload.length}`},body:payload});
    if(pathname==='/login') {
      loggedIn=true;
      return route.fulfill({contentType:'text/html',body:'<script>setTimeout(()=>location.replace("/rec/share/demo"),100)</script>'});
    }
    if(!loggedIn) return route.fulfill({status:302,headers:{location:'/login'}});
    return route.fulfill({contentType:'text/html',body:'<button onclick="fetch(\'/demo.mp4\')">Play</button>'});
  });
  const dest=await collect(context,'https://example.zoom.us/rec/share/demo',dir,10000,()=>{},async(candidate,output,progress)=>{
    transferred=true;
    assert.equal(candidate.url,'https://example.zoom.us/demo.mp4');
    assert.match(candidate.headers.cookie,/fixture_session=synthetic-only/);
    await saveRanges(fixtureAPI(),candidate.url,candidate.headers,output,progress);
  });
  assert.equal(transferred,true);
  assert.deepEqual(await readFile(dest),payload);
});
