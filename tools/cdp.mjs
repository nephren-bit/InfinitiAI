// Điều khiển Chrome headless qua DevTools Protocol, không cần thư viện ngoài.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const sleep = t => new Promise(r => setTimeout(r, t));

export async function launch() {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'hsnv-chrome-'));
  const proc = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=0',
    `--user-data-dir=${prof}`, '--no-first-run', '--allow-file-access-from-files', 'about:blank'], {stdio: 'ignore'});
  let port;
  for (let i = 0; i < 120 && !port; i++) {
    await sleep(250);
    try { port = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {}
  }
  const tg = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
  const ws = new WebSocket(tg.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let n = 0;
  const P = new Map(), errors = [], logs = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id) { P.get(m.id)?.(m); P.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.type + ': ' + m.params.args.map(a => a.value ?? a.description).join(' '));
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text + ' ' + (m.params.entry.url || ''));
  };
  const send = (method, params = {}, ms = 30000) => new Promise((res, rej) => {
    const id = ++n;
    const t = setTimeout(() => rej(new Error('CDP timeout ' + method)), ms);
    P.set(id, v => { clearTimeout(t); v.error ? rej(new Error(method + ': ' + v.error.message)) : res(v.result); });
    ws.send(JSON.stringify({id, method, params}));
  });
  for (const d of ['Runtime', 'Page', 'Log', 'DOM']) await send(d + '.enable');

  const ev = async (x, ms) => {
    const r = await send('Runtime.evaluate', {expression: x, returnByValue: true, awaitPromise: true}, ms);
    if (r.exceptionDetails) throw new Error(x.slice(0, 120) + ' => ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  };
  const size = (width, height, scale = 1) => send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: scale, mobile: false});
  const go = async (url, wait = 800) => {
    await send('Page.navigate', {url});
    await sleep(wait);
    for (let i = 0; i < 100; i++) { if (await ev('document.readyState').catch(() => '') === 'complete') break; await sleep(100); }
  };
  const setHtml = async html => {
    const tree = await send('Page.getFrameTree');
    await send('Page.setDocumentContent', {frameId: tree.frameTree.frame.id, html});
    await ev('document.fonts.ready.then(() => true)');
  };
  const pdf = async () => Buffer.from((await send('Page.printToPDF', {preferCSSPageSize: true, printBackground: true}, 60000)).data, 'base64');
  const shot = async (format = 'png', quality) => {
    const h = await ev('Math.ceil(document.documentElement.scrollHeight)');
    const w = await ev('Math.ceil(document.documentElement.scrollWidth)');
    const r = await send('Page.captureScreenshot', {format, quality, captureBeyondViewport: true, clip: {x: 0, y: 0, width: w, height: h, scale: 1}}, 60000);
    return Buffer.from(r.data, 'base64');
  };
  const file = async (selector, files) => {
    const d = await send('DOM.getDocument');
    const r = await send('DOM.querySelector', {nodeId: d.root.nodeId, selector});
    await send('DOM.setFileInputFiles', {nodeId: r.nodeId, files});
  };
  const close = async () => { try { await send('Browser.close', {}, 3000); } catch {} proc.kill(); };
  return {send, ev, size, go, setHtml, pdf, shot, file, close, errors, logs};
}
