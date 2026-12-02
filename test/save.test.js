import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { archive, collect, recordingUrl } from '../cli.js';

test('accepts recording links only on HTTPS Zoom domains', () => {
  assert.ok(recordingUrl('https://example.zoom.us/rec/share/demo'));
  for (const url of ['https://zoom.us.evil.example/rec/share/demo','https://zoom.us/j/123','http://zoom.us/rec/play/demo','https://user:pw@zoom.us/rec/play/demo']) assert.equal(recordingUrl(url),null);
});

test('a failed transfer or HTML payload leaves no finished file', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'save-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for (const saveAs of [async p=>writeFile(p,'<!doctype html>'), async p=>{ await writeFile(p,'partial'); throw Error('interrupted'); }]) {
    await assert.rejects(archive({suggestedFilename:()=>'video.mp4',saveAs},dir));
    assert.deepEqual(await readdir(dir), []);
  }
});

test('Chrome waits through login and saves the offered recording without overwriting a file',async t=>{
  const dir = await mkdtemp(path.join(tmpdir(), 'save-browser-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(path.join(dir,'demo.mp4'),'original');
  const browser = await chromium.launch({channel:'chrome',headless:true});
  t.after(()=>browser.close());
  const context = await browser.newContext();
  const start = 'https://example.zoom.us/rec/share/demo';
  const body = Buffer.from('000000106674797069736f6d00000000','hex');
  let loggedIn = false;
  await context.route('**/*', async route=>{
    const pathname = new URL(route.request().url()).pathname;
    if(pathname==='/login') {
      loggedIn=true;
      return route.fulfill({contentType:'text/html',body:'<script>setTimeout(()=>location.replace("/rec/share/demo"),100)</script>'});
    }
    if(!loggedIn) return route.fulfill({status:302,headers:{location:'/login'}});
    const html = `<a id="save" download="demo.mp4">Download (1 file)</a>
      <script>document.querySelector('a').href = URL.createObjectURL(new Blob([new Uint8Array([${[...body]}])], {type:'video/mp4'}));</script>`;
    return route.fulfill({contentType:'text/html',body:html});
  });
  const dest = await collect(context,start,dir,10000,()=>{});
  assert.deepEqual(await readFile(dest),body);
  assert.equal(await readFile(path.join(dir,'demo.mp4'),'utf8'),'original');
});
