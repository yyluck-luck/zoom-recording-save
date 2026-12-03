import { request } from 'playwright-core';
import { open } from 'node:fs/promises';

export function mediaUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      /(^|\.)(zoom\.us|zoom\.com)$/i.test(u.hostname) && /\.mp4$/i.test(u.pathname);
  } catch { return false; }
}

export async function saveRanges(api, url, headers, output, progress = () => {}) {
  async function range(start, end) {
    for (let attempt = 0; attempt < 5; attempt++) {
      let response;
      try {
        response = await api.get(url, {headers:{...headers,range:`bytes=${start}-${end}`, 'accept-encoding':'identity'},maxRedirects:0,timeout:45000});
        const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers()['content-range'] || '');
        if(response.status() !== 206 || !match || +match[1] !== start || +match[2] !== end) throw Error('Invalid media range');
        const body = await response.body();
        if(body.length !== end-start+1) throw Error('Incomplete media range');
        return {body,total:+match[3]};
      } catch {
        if(attempt === 4) throw Error('Media transfer failed after retries. Refresh the recording page and try again.');
        await new Promise(resolve=>setTimeout(resolve, 500 * (attempt+1)));
      } finally { if(response) await response.dispose(); }
    }
  }
  const {total} = await range(0,0);
  if(!Number.isSafeInteger(total) || total < 12) throw Error('Invalid media size');
  const file = await open(output,'wx');
  let next = 0, received = 0, failed = false;
  try {
    async function worker() {
      while(next < total && !failed) {
        const start = next;
        next += 524288;
        const end = Math.min(total-1, start+524287);
        try {
          const data = await range(start,end);
          if(data.total !== total) throw Error('Recording changed during transfer');
          let offset=0;
          while(offset<data.body.length) {
            const {bytesWritten}=await file.write(data.body,offset,data.body.length-offset,start+offset);
            if(!bytesWritten) throw Error('Unable to write media');
            offset+=bytesWritten;
          }
          received+=data.body.length;
          progress(received,total);
        } catch(e) { failed=true; throw e; }
      }
    }
    const results = await Promise.allSettled(Array.from({length:4},worker));
    const error = results.find(r=>r.status==='rejected');
    if(error) throw error.reason;
    if(received!==total) throw Error('Incomplete media transfer');
    await file.sync();
  } finally { await file.close(); }
}

export async function saveMedia(candidate, output, progress) {
  if(!mediaUrl(candidate.url)) throw Error('Unsupported media destination');
  const headers={};
  for(const key of ['cookie','referer','origin','user-agent','accept','accept-language']) {
    if(candidate.headers[key]) headers[key]=candidate.headers[key];
  }
  const api=await request.newContext({ignoreHTTPSErrors:false});
  try { await saveRanges(api,candidate.url,headers,output,progress); }
  finally { await api.dispose(); for(const key of Object.keys(headers)) delete headers[key]; }
}
