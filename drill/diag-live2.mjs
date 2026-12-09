// 深度诊断：解除后公开页 body 为空的原因
import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs';

const BASE = 'http://127.0.0.1:5173';
const CHROME = '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome';

const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
const desk = await ctx.newPage();
const pub = await ctx.newPage();
pub.on('pageerror', (e) => console.log('PUB pageerror:', e.message));
pub.on('console', (m) => { if (m.type() === 'error') console.log('PUB console.error:', m.text()); });

await desk.goto(`${BASE}/desk.html`, { waitUntil: 'domcontentloaded' });
await desk.waitForSelector('#suspend-btn');
await pub.goto(`${BASE}/bulletin.html`, { waitUntil: 'domcontentloaded' });
await pub.waitForSelector('#public-article:not([hidden])');

await desk.click('#suspend-btn');
await desk.waitForFunction(() => document.querySelector('#suspension-status')?.dataset.state === 'suspended');
await new Promise((r) => setTimeout(r, 500));
await pub.reload({ waitUntil: 'domcontentloaded' });
await pub.waitForSelector('#suspension-notice:not([hidden])');
await new Promise((r) => setTimeout(r, 300));

await desk.click('#suspend-btn');
await desk.waitForFunction(() => document.querySelector('#suspension-status')?.dataset.state === 'open');
await new Promise((r) => setTimeout(r, 1200));

const dump = await pub.evaluate(() => {
  const s = window.__bulletinStore.getState();
  return {
    suspended: s.suspended,
    publishedId: s.publishedId,
    drafts: s.drafts.map((d) => ({ id: d.id, title: d.title, bodyLen: (d.body || '').length, bodyHead: (d.body || '').slice(0, 50), captionLen: (d.caption || '').length })),
    titleDom: document.querySelector('#public-title')?.textContent,
    bodyHtml: document.querySelector('#public-body')?.innerHTML,
    articleHtmlHead: document.querySelector('#public-article')?.innerHTML.slice(0, 300),
    rawLocalHead: localStorage.getItem('field-bulletin-desk:v1').slice(0, 200),
  };
});
console.log('=== pub store/DOM dump after resume ===');
console.log(JSON.stringify(dump, null, 2));

// 手动再派发一次 storage 事件，让 store 重读并触发渲染
await pub.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'field-bulletin-desk:v1' })));
await new Promise((r) => setTimeout(r, 500));
const afterRedispatch = await pub.evaluate(() => ({
  title: document.querySelector('#public-title')?.textContent,
  bodyText: document.querySelector('#public-body')?.textContent?.slice(0, 120),
  bodyHtmlLen: document.querySelector('#public-body')?.innerHTML.length,
}));
console.log('=== after manual storage redispatch ===');
console.log(JSON.stringify(afterRedispatch, null, 2));

await browser.close();
