// 聚焦诊断：公开页 reload 之后，编辑台解除停发，storage 事件是否到达并渲染。
import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs';

const BASE = 'http://127.0.0.1:5173';
const CHROME = '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome';

const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });

// 在任何页面脚本之前注入：记录 storage 事件
await ctx.addInitScript(() => {
  window.__se = [];
  window.addEventListener('storage', (e) => {
    window.__se.push({ key: e.key, newValue: e.newValue ? e.newValue.slice(0, 80) : null, at: Date.now() });
  });
});

const desk = await ctx.newPage();
const pub = await ctx.newPage();
desk.on('pageerror', (e) => console.log('DESK pageerror:', e.message));
pub.on('pageerror', (e) => console.log('PUB pageerror:', e.message));

await desk.goto(`${BASE}/desk.html`, { waitUntil: 'domcontentloaded' });
await desk.waitForSelector('#suspend-btn');
await pub.goto(`${BASE}/bulletin.html`, { waitUntil: 'domcontentloaded' });
await pub.waitForSelector('#public-article:not([hidden])');
console.log('initial pub body has east:', await pub.evaluate(() => document.querySelector('#public-body').textContent.includes('东门南侧')));

await desk.click('#suspend-btn');
await desk.waitForFunction(() => document.querySelector('#suspension-status')?.dataset.state === 'suspended');
await new Promise((r) => setTimeout(r, 800));
console.log('after suspend (no reload) pub notice visible:', await pub.evaluate(() => !document.querySelector('#suspension-notice').hasAttribute('hidden')));
console.log('pub storage events so far:', await pub.evaluate(() => window.__se.length));

// 模拟演练：停发期间刷新公开页
await pub.reload({ waitUntil: 'domcontentloaded' });
await pub.waitForSelector('#suspension-notice:not([hidden])');
console.log('after reload pub notice visible:', await pub.evaluate(() => !document.querySelector('#suspension-notice').hasAttribute('hidden')));
console.log('storage events after reload (should be 0):', await pub.evaluate(() => window.__se.length));

// 再制造一次别的标签写入（模拟另一编辑保存），看 reload 后的页面能否收到
await desk.evaluate(() => window.__bulletinStore.suspendBulletin()); // 已停发，幂等无写入？changed:false 不写
await new Promise((r) => setTimeout(r, 300));
console.log('after no-op suspend call events:', await pub.evaluate(() => window.__se.length));

// 解除
await desk.click('#suspend-btn');
await desk.waitForFunction(() => document.querySelector('#suspension-status')?.dataset.state === 'open');

for (let i = 0; i < 10; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const snap = await pub.evaluate(() => ({
    se: window.__se.length,
    lastKeys: window.__se.map((e) => e.key),
    noticeHidden: document.querySelector('#suspension-notice').hasAttribute('hidden'),
    articleHidden: document.querySelector('#public-article').hasAttribute('hidden'),
    bodyText: (document.querySelector('#public-body')?.textContent || '').slice(0, 60),
    storeSuspended: window.__bulletinStore ? 'no-store-on-pub' : 'no-handle',
  }));
  console.log(`t+${(i + 1) * 0.5}s`, JSON.stringify(snap));
  if (!snap.articleHidden && snap.bodyText.includes('东门南侧')) break;
}

// 直接读公开页模块状态（bulletin-page 没挂 window；用 localStorage 对照）
console.log('localStorage suspended flag:', await pub.evaluate(() => JSON.parse(localStorage.getItem('field-bulletin-desk:v1')).suspended));

await browser.close();
