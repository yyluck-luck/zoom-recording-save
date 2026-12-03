#!/usr/bin/env node
import { chromium } from 'playwright-core';
import { mediaUrl, saveMedia } from './media.js';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, mkdtemp, open, link, rm, stat } from 'node:fs/promises';

export function recordingUrl(input) {
  try {
    const u = new URL(input);
    if (u.protocol === 'https:' && !u.username && !u.password && !u.port &&
        /(^|\.)(zoom\.us|zoom\.com)$/i.test(u.hostname) &&
        /^\/rec\/(play|share)\/[^/]+/.test(u.pathname)) return u.href;
  } catch {}
  return null;
}

export async function archive(download, dir) {
  const name = path.basename(download.suggestedFilename().replaceAll('\\', '/')).replace(/[<>:"|?*\x00-\x1f]/g, '_');
  const ext = path.extname(name).toLowerCase();
  if (!['.mp4', '.zip'].includes(ext)) throw Error('Choose the MP4 recording or the recording ZIP in Zoom.');
  await mkdir(dir, {recursive: true});
  const scratch = await mkdtemp(path.join(dir, '.zoom-save-'));
  const partial = path.join(scratch, 'transfer');
  try {
    await download.saveAs(partial);
    const file = await open(partial, 'r');
    try {
      const head = Buffer.alloc(12);
      const {bytesRead} = await file.read(head);
      const valid = ext === '.mp4' ? head.toString('ascii', 4, 8) === 'ftyp' : head.readUInt32LE(0) === 0x04034b50;
      if (bytesRead < 12 || !valid) throw Error('The downloaded file has an unexpected format.');
    } finally { await file.close(); }
    for (let i = 0; ; i++) {
      const stem = path.parse(name).name.slice(0, 120) || 'Recording';
      const dest = path.join(dir, stem + (i ? ' (' + i + ')' : '') + ext);
      try { await link(partial, dest); return dest; }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  } finally { await rm(scratch, {recursive:true, force:true}); }
}

const downloadLabel = /^(?:download|下载|下載)(?:\s*(?:recording|录像|錄影|錄製檔|\(\s*\d+\s*(?:files?|个文件|個檔案)?\s*\)))?$/i;

async function postLoginLanding(page) {
  try {
    const url = new URL(page.url());
    if (url.protocol !== 'https:' || !/(^|\.)(zoom\.us|zoom\.com)$/i.test(url.hostname) || recordingUrl(url.href)) return false;
    // Never navigate away from an identity provider or an unfinished credential form.
    if (await page.locator('input[type="password"], input[type="email"]').filter({visible:true}).count()) return false;
    if (/^\/(?:profile|myhome|download)(?:\/|$)/i.test(url.pathname)) return true;
    const appLink = page.locator('a[href^="zoommtg:"], a[href^="zoomus:"]').filter({visible:true});
    const launchHeading = page.getByRole('heading', {name:/^(?:(?:launch|open|download)\s+zoom(?:\s+workplace)?|(?:启动|開啟|打开|下載|下载)\s*Zoom(?:\s+Workplace)?)[.!。！]?$/i}).filter({visible:true});
    return (await appLink.count()) > 0 || (await launchHeading.count()) > 0;
  } catch { return false; }
}

export async function collect(context, start, directory, waitMs = 600000, notify = console.log, transfer = saveMedia, returnRequested = () => false) {
  const page = await context.newPage();
  let pending, media;
  const played = new WeakSet();
  const clicked = new WeakMap();
  const locations = new WeakMap();
  let returns = 0, lastReturn = 0, lastNotice = Date.now();
  async function returnToRecording(p) {
    notify('Returning to your recording in this signed-in browser. No Zoom app is needed.');
    lastReturn = Date.now();
    played.delete(p);
    clicked.delete(p);
    await p.goto(start, {waitUntil:'domcontentloaded', timeout:30000}).catch(() => {});
    await p.bringToFront().catch(() => {});
  }
  function observe(p) {
    p.on('response', async response => {
      try {
        if(media || !recordingUrl(p.url()) || !mediaUrl(response.url()) || ![200,206].includes(response.status())) return;
        if(!/video\/mp4|application\/octet-stream/i.test(response.headers()['content-type'] || '')) return;
        const headers = await response.request().allHeaders();
        if(!media) media = {url:response.url(), headers};
      } catch { /* Navigation can invalidate a response. */ }
    });
    p.on('download', d => {
      if (!pending && recordingUrl(p.url()) && /\.(mp4|zip)$/i.test(d.suggestedFilename())) pending = d;
    });
  }
  observe(page);
  context.on('page', observe);
  try {
    await page.goto(start, {waitUntil:'domcontentloaded', timeout:60000}).catch(() => {});
    const end = Date.now() + waitMs;
    while (!pending && !media && Date.now() < end) {
      if (!context.pages().length) throw Error('Browser closed before a download started.');
      if (returnRequested()) {
        const target = page.isClosed() ? context.pages()[0] : page;
        await returnToRecording(target);
      }
      for (const p of context.pages()) {
        const current = p.url();
        if (locations.get(p)?.url !== current) {
          locations.set(p, {url:current, since:Date.now()});
          played.delete(p);
          clicked.delete(p);
        }
        if (!recordingUrl(current)) {
          if (returns < 3 && Date.now()-lastReturn > 10000 && Date.now()-locations.get(p).since >= 1500 && await postLoginLanding(p)) {
            returns++;
            await returnToRecording(p);
          }
          continue;
        }
        if(!played.has(p)) {
          const play=p.getByRole('button',{name:/^(Play|播放)$/i}).filter({visible:true});
          if(await play.count()===1) {
            await play.click({timeout:1000}).catch(()=>{});
            played.add(p);
          }
        }
        const control = p.getByRole('button', {name:downloadLabel}).or(p.getByRole('link', {name:downloadLabel})).filter({visible:true});
        if (await control.count() !== 1 || !await control.isEnabled().catch(()=>false)) continue;
        if (clicked.get(p) === p.url()) continue;
        try {
          await control.click({timeout:1500});
          clicked.set(p, p.url());
        } catch { /* A login redirect or layout change can invalidate the control. */ }
      }
      if (!pending && !media && Date.now()-lastNotice >= 15000) {
        notify('Waiting for recording playback. If sign-in has finished, press Enter in this terminal to reopen your recording.');
        lastNotice = Date.now();
      }
      if (!pending) await new Promise(resolve=>setTimeout(resolve, 500));
    }
    if(media) {
      notify('Recording detected. Downloading with this playback session…');
      let last=0;
      try {
        return await archive({
          suggestedFilename:()=>decodeURIComponent(new URL(media.url).pathname.split('/').pop()),
          saveAs:output=>transfer(media,output,(received,total)=>{
            if(Date.now()-last>3000) { notify(Math.floor(received/total*100)+'%'); last=Date.now(); }
          })
        },directory);
      } finally { media.headers={}; media.url=''; }
    }
    if (!pending) throw Error('No recording media detected. Complete sign-in, start playback or refresh the page and retry.');
    notify('Saving the recording…');
    return await archive(pending, directory);
  } finally { context.off('page', observe); }
}

async function main(args) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('zoom-recording-save [ZOOM_SHARE_OR_PLAY_LINK] [--output DIRECTORY]\nWith no link, paste one at the prompt. Default: ~/Downloads');
    return;
  }
  let input, dir = path.join(homedir(), 'Downloads');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--output' && args[i+1]) dir = path.resolve(args[++i]);
    else if (!input && !args[i].startsWith('-')) input = args[i];
    else throw Error('Invalid arguments. Use --help.');
  }
  if (!input) {
    const rl = createInterface({input:stdin, output:stdout});
    try { input = await rl.question('Zoom recording link: '); } finally { rl.close(); }
  }
  const url = recordingUrl(input.trim());
  if (!url) throw Error('Enter an HTTPS Zoom /rec/share/ or /rec/play/ recording link.');
  const browser = await chromium.launch({channel:'chrome', headless:false}).catch(() => {
    throw Error('Could not open Google Chrome. Install desktop Chrome and try again.');
  });
  let controls, requested = false;
  try {
    const context = await browser.newContext({acceptDownloads:true});
    console.log('Sign in or enter the recording passcode in Chrome, then start playback if needed. The current recording request is reused only with Zoom. Waiting up to 10 minutes for the media.');
    if (stdin.isTTY) {
      controls = createInterface({input:stdin, output:stdout});
      controls.on('line', () => { requested = true; });
      console.log('If login leaves you on a Zoom app or account page, press Enter here to return to the recording. You do not need to install Zoom.');
    }
    const dest = await collect(context, url, dir, 600000, console.log, saveMedia, () => {
      const value = requested;
      requested = false;
      return value;
    });
    console.log('Saved', dest, '(' + (await stat(dest)).size + ' bytes)');
  } finally { controls?.close(); await browser.close(); }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === (await import('node:fs')).realpathSync(process.argv[1])) {
  main(process.argv.slice(2)).catch(e => {
    // Browser and network errors can contain signed URLs. Only print our own fixed messages.
    const safe = /^(Choose the MP4|The downloaded file|Browser closed before|No recording media|Media transfer failed|Invalid arguments|Enter an HTTPS|Could not open Google)/;
    console.error(safe.test(e.message) ? e.message : 'Download failed. Check the network, destination permissions and free space, then retry.');
    process.exitCode = 1;
  });
}
