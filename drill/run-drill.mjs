// 本机无脚本业务演练的“驾驶器”：用 Playwright 驱动真实 Chromium，
// 所有业务步骤都通过页面上的真实按钮/输入框/刷新完成，不直接改 localStorage
// （仅在最后用页面暴露的只读状态做交叉核对）。
//
// 两轮演练：
//   第 1 轮：东门稿已发布 -> 临时停发 -> 另一编辑保存并核准西门稿（含编辑专用配图说明）
//            -> 值班人点一次解除停发（策略：恢复东门稿，西门待发）
//            -> 重新打开西门稿办理一次发布 -> 公开页切换西门稿 -> 重复提交幂等
//   第 2 轮：全新浏览器上下文（只有播种的东门稿）-> 停发 -> 解除 -> 公开页恢复东门稿
//
// 运行：node /workspace/drill/run-drill.mjs
// 可选环境变量：BASE_URL=http://127.0.0.1:5173 CHROME_PATH=/opt/.../chrome

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPORT_DIR = process.env.REPORT_DIR || __dirname;
const SHOT_DIR = join(REPORT_DIR, 'shots');
mkdirSync(SHOT_DIR, { recursive: true });

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:5173';
const CHROME_PATH =
  process.env.CHROME_PATH || '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome';

// ---- 演练固定文案与唯一性标记 ----
const EAST_TITLE = '东门服务台通告';
const EAST_PHRASE = '东门南侧通道有序排队';
const EAST_BOLD_FRAGMENT = '加粗指引：请从东门南侧通道有序排队';

const WEST_TITLE = '西门开放补充通告';
const WEST_BODY =
  '<p>西门开放信息：西门侧门自今日起开放通行，可直达西侧停车场与接驳点。</p>' +
  '<p><strong>西门指引：步行访客请走西门北侧人行通道，开放时间 07:00–21:00。</strong></p>';
const WEST_PHRASE = '西门侧门自今日起开放通行';
const WEST_BOLD_FRAGMENT = '西门指引：步行访客请走西门北侧人行通道';
const CAPTION_SECRET = 'CAPTION_SECRET_WEST_7Q2';
const CAPTION_TEXT = `配图说明｜编辑核对专用｜${CAPTION_SECRET}｜西门开放首日配图：西门北侧通道与指示牌，仅供编辑核对，禁止公开。`;
const CAPTION_SENTENCE = '西门开放首日配图';
const CAPTION_BODY_OVERLAP = '西门北侧通道与指示牌';

const WINDOW_B_TITLE = '窗口B专属稿';
const WINDOW_B_MARKER = 'MARKER_B_9K_不同正文';
const WINDOW_B_BODY = `<p>窗口B保存的不同正文 ${WINDOW_B_MARKER}</p>`;

const results = [];
const pageErrors = [];
const consoleErrors = [];

function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  results.push({ name, ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  | ${String(detail).slice(0, 220)}` : ''}`);
  if (!ok) process.exitCode = 1;
}

async function waitFor(predicate, timeout = 8000, label = 'condition') {
  const start = Date.now();
  // 用页面内轮询 + 外部超时，避免对具体选择器过度耦合
  while (Date.now() - start < timeout) {
    const ok = await predicate();
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`等待超时：${label}`);
}

function attachErrorLog(page, tag) {
  page.on('pageerror', (err) => pageErrors.push(`[${tag}] pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (/favicon|Failed to load resource/i.test(text) && !/bulletin|desk|store/.test(text)) return;
      consoleErrors.push(`[${tag}] console.error: ${text}`);
    }
  });
}

async function publicAssertNoCaption(pub, label) {
  const html = await pub.evaluate(() => document.documentElement.innerHTML);
  const bodyText = await pub.evaluate(() => document.body.innerText);
  check(`${label}：公开 DOM 不含配图说明唯一标记`, !html.includes(CAPTION_SECRET), CAPTION_SECRET);
  check(`${label}：公开页面可见文字不含配图说明句子`, !bodyText.includes(CAPTION_SENTENCE));
  check(`${label}：公开 DOM 不含配图说明原文`, !html.includes(CAPTION_BODY_OVERLAP));
  const forbiddenNodes = await pub.locator(
    '#public-article figcaption, #public-article [data-editor-only], #public-article .caption-check, #public-article [data-caption], #public-article img, #suspension-notice figcaption',
  ).count();
  check(`${label}：公开 DOM 无配图说明/图片节点`, forbiddenNodes === 0, `forbidden nodes=${forbiddenNodes}`);
}

async function runRound1(browser) {
  console.log('\n================ 第 1 轮：东门已发布 → 停发 → 西门待发 → 解除 → 发布西门 ================');
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });

  const desk = await context.newPage();
  attachErrorLog(desk, 'desk-值班台');
  const pub = await context.newPage();
  attachErrorLog(pub, 'pub-访客页');

  await desk.goto(`${BASE_URL}/desk.html`, { waitUntil: 'domcontentloaded' });
  await desk.waitForSelector('#suspend-btn');
  await desk.waitForSelector('.draft-row[data-draft-id="seed-east-gate"]');

  // 初始：东门稿已发布，编辑台默认打开东门稿
  check('R1-01 编辑台播种东门稿且在列表中', await desk.locator('.draft-row[data-draft-id="seed-east-gate"]').count() === 1);
  check('R1-02 编辑台默认打开东门稿标题', (await desk.inputValue('#title')) === EAST_TITLE, await desk.inputValue('#title'));
  const eastEditorBody = await desk.inputValue('#draft');
  check('R1-03 编辑台正文含东门加粗指引', eastEditorBody.includes(EAST_PHRASE) && eastEditorBody.includes('<strong>'), eastEditorBody.slice(0, 120));
  const deskPreviewText = await desk.locator('#published').innerText();
  check('R1-04 编辑台“公开效果”预览显示东门正文与加粗', deskPreviewText.includes(EAST_PHRASE), deskPreviewText.slice(0, 120));
  check('R1-05 编辑台公开预览无配图区块', await desk.locator('#published .caption-check').count() === 0);

  // 访客标签（另一个生产浏览器标签）打开公开页
  await pub.goto(`${BASE_URL}/bulletin.html`, { waitUntil: 'domcontentloaded' });
  await pub.waitForSelector('#public-article:not([hidden])');
  const pubEast = await pub.locator('#public-body').innerText();
  check('R1-06 访客公开页初始显示东门稿正文', pubEast.includes(EAST_PHRASE), pubEast.slice(0, 120));
  check('R1-07 东门稿加粗指引渲染为 strong 节点', await pub.locator('#public-body strong').count() >= 1);
  await publicAssertNoCaption(pub, 'R1-08 初始东门页');

  // ---- 回归原题缺陷：两个窗口保存不同稿，先保存的窗口重开仍看自己的稿 ----
  const deskB = await context.newPage();
  attachErrorLog(deskB, 'desk-B窗口');
  await deskB.goto(`${BASE_URL}/desk.html`, { waitUntil: 'domcontentloaded' });
  await deskB.waitForSelector('#suspend-btn');
  await deskB.click('#new-draft');
  await deskB.fill('#title', WINDOW_B_TITLE);
  await deskB.fill('#draft', WINDOW_B_BODY);
  await deskB.click('#save'); // 表单提交
  await deskB.waitForFunction((t) => document.querySelector('#editor-feedback')?.textContent.includes('已保存') && document.querySelector('#title')?.value === t, WINDOW_B_TITLE);
  const bId = await deskB.evaluate(() => window.__bulletinStore.getState().drafts.find((d) => d.title === '窗口B专属稿').id);
  check('R1-09 第二窗口保存了独立的 B 稿记录', Boolean(bId), bId);
  check('R1-10 B 窗口编辑器保留 B 稿正文', (await deskB.inputValue('#draft')).includes(WINDOW_B_MARKER));

  // 先保存的 A 窗口重新打开（reload）：其 sessionStorage 记住东门稿
  await desk.reload({ waitUntil: 'domcontentloaded' });
  await desk.waitForSelector('#title');
  await waitFor(() => desk.inputValue('#title').then((v) => v === EAST_TITLE), 8000, 'A窗口重开恢复东门稿');
  const reloadedBody = await desk.inputValue('#draft');
  check('R1-11 先保存的窗口重开后仍是东门稿（不被后一次保存覆盖）', reloadedBody.includes(EAST_PHRASE), reloadedBody.slice(0, 120));
  check('R1-12 重开后的 A 窗口看不到 B 稿正文标记', !reloadedBody.includes(WINDOW_B_MARKER));
  check('R1-13 列表中两份稿各自独立存在', await desk.locator('.draft-row').filter({ hasText: WINDOW_B_TITLE }).count() === 1);
  await deskB.close();

  // ---- 值班人临时停发 ----
  await desk.click('#suspend-btn');
  await desk.waitForFunction(() => document.querySelector('#suspension-status')?.dataset.state === 'suspended');
  check('R1-14 编辑台状态变为临时停发中', (await desk.textContent('#suspension-status')).includes('临时停发中'));
  check('R1-15 停发操作记录恰好一笔', await desk.locator('.log-entry[data-event-type="suspend"]').count() === 1);

  // 访客标签不刷新也应通过 storage 事件实时变成停发提示
  await waitFor(async () => (await pub.locator('#suspension-notice:not([hidden])').count()) === 1, 6000, '访客页实时出现停发提示');
  await pub.reload({ waitUntil: 'domcontentloaded' });
  await pub.waitForSelector('#suspension-notice:not([hidden])');
  const noticeText = await pub.locator('#suspension-notice').innerText();
  check('R1-16 停发后公开页只显示停发提示文案', noticeText.includes('站点公告临时停发') && noticeText.includes('值班人已暂停'), noticeText.slice(0, 160));
  check('R1-17 停发后稿件容器隐藏', await pub.locator('#public-article').isHidden());
  const articleTextDuringSuspension = await pub.locator('#public-article').textContent();
  check('R1-18 停发后稿件 DOM 已清空（无东门正文文字残留）', articleTextDuringSuspension.trim() === '', JSON.stringify(articleTextDuringSuspension.slice(0, 120)));
  const mainTextDuring = await pub.locator('main').innerText();
  check('R1-19 停发后公开主区不含东门正文', !mainTextDuring.includes(EAST_PHRASE) && !mainTextDuring.includes('东门服务台稿'));

  // ---- 另一位编辑在停发期间保存并核准西门稿（新标签） ----
  const editorC = await context.newPage();
  attachErrorLog(editorC, 'desk-西门编辑');
  await editorC.goto(`${BASE_URL}/desk.html`, { waitUntil: 'domcontentloaded' });
  await editorC.waitForSelector('#suspend-btn');
  await editorC.click('#new-draft');
  await editorC.fill('#title', WEST_TITLE);
  await editorC.fill('#draft', WEST_BODY);
  await editorC.fill('#caption', CAPTION_TEXT);
  await editorC.click('#save');
  await editorC.waitForFunction((t) => document.querySelector('#editor-feedback')?.textContent.includes('已保存') && document.querySelector('#title')?.value === t, WEST_TITLE);
  const westId = await editorC.evaluate(() => window.__bulletinStore.getState().drafts.find((d) => d.title === '西门开放补充通告').id);
  check('R1-20 停发期间保存出西门稿独立记录', Boolean(westId), westId);
  check('R1-21 西门稿初始为草稿状态', await editorC.locator(`.draft-row[data-draft-id="${westId}"] .status-pill[data-status="draft"]`).count() === 1);

  // 编辑核对预览必须显示配图说明区块（仅编辑台；data-editor-only 标记在区块自身）
  await editorC.waitForSelector('#editor-preview .caption-check[data-editor-only="true"]');
  const captionInDeskPreview = await editorC.locator('#editor-preview .caption-text').textContent();
  check('R1-22 编辑台核对预览显示配图说明原文', captionInDeskPreview.includes(CAPTION_SECRET) && captionInDeskPreview.includes(CAPTION_SENTENCE));

  // 核准
  await editorC.click(`.draft-row[data-draft-id="${westId}"] button[data-action="approve"]`);
  await editorC.waitForFunction((id) => document.querySelector(`.draft-row[data-draft-id="${id}"] .status-pill`)?.dataset.status === 'approved', westId);
  check('R1-23 西门稿核准后进入待发列表（approved）', await editorC.locator(`.draft-row[data-draft-id="${westId}"] .status-pill[data-status="approved"]`).count() === 1);
  check('R1-24 核准流水恰好一笔', await editorC.locator(`.log-entry[data-event-type="approve"][data-draft-id="${westId}"]`).count() === 1);
  check('R1-25 停发期间编辑台停发状态不变', (await editorC.textContent('#suspension-status')).includes('临时停发中'));

  // 值班台标签通过跨标签同步看到西门待发稿
  await desk.waitForSelector(`.draft-row[data-draft-id="${westId}"] .status-pill[data-status="approved"]`, { timeout: 6000 });
  check('R1-26 值班台待发列表实时反映西门核准稿', await desk.locator(`.draft-row[data-draft-id="${westId}"]`).count() === 1);

  // 停发期间访客页仍是提示，且不含西门正文/配图
  await pub.reload({ waitUntil: 'domcontentloaded' });
  await pub.waitForSelector('#suspension-notice:not([hidden])');
  const mainTextWestPending = await pub.locator('main').innerText();
  check('R1-27 停发期间西门待发稿不公开', !mainTextWestPending.includes(WEST_PHRASE));
  await publicAssertNoCaption(pub, 'R1-28 停发期间');

  await editorC.close();

  // ---- 值班人点一次解除停发（不另选稿件；策略=恢复东门生效稿） ----
  const resumeCountBefore = await desk.locator('.log-entry[data-event-type="resume"]').count();
  await desk.click('#suspend-btn');
  await desk.waitForFunction(() => document.querySelector('#suspension-status')?.dataset.state === 'open');
  check('R1-29 点击一次解除后状态恢复正常发布中', (await desk.textContent('#suspension-status')).includes('正常发布中'));
  check('R1-30 解除流水只新增一笔（点一次）', (await desk.locator('.log-entry[data-event-type="resume"]').count()) === resumeCountBefore + 1);
  check('R1-31 解除后东门稿仍为公开生效稿（Policy A）', await desk.locator('.draft-row[data-draft-id="seed-east-gate"] .status-pill[data-status="effective"]').count() === 1);
  check('R1-32 解除后西门稿仍在待发列表（approved）', await desk.locator(`.draft-row[data-draft-id="${westId}"] .status-pill[data-status="approved"]`).count() === 1);
  const suspensionDetail = await desk.textContent('#suspension-detail');
  check('R1-33 停发卡片说明解除结果与待发保留', suspensionDetail.includes('东门服务台通告') && suspensionDetail.includes('待发'), suspensionDetail.slice(0, 200));

  // 访客标签实时恢复东门稿，再按演练要求刷新核对（用 evaluate 读 DOM，避免 locator 自动等待干扰轮询）
  await waitFor(async () => {
    return pub.evaluate((phrase) => {
      const article = document.querySelector('#public-article');
      const body = document.querySelector('#public-body');
      return Boolean(article && !article.hasAttribute('hidden') && body && (body.textContent || '').includes(phrase));
    }, EAST_PHRASE);
  }, 8000, '访客页解除后实时恢复东门稿');
  await pub.reload({ waitUntil: 'domcontentloaded' });
  await pub.waitForSelector('#public-article:not([hidden])');
  const pubAfterResume = await pub.locator('#public-body').innerText();
  check('R1-34 解除并刷新后公开页恢复东门稿正文', pubAfterResume.includes(EAST_PHRASE), pubAfterResume.slice(0, 120));
  check('R1-35 解除后东门加粗指引仍为 strong', await pub.locator('#public-body strong').textContent().then((t) => t.includes(EAST_BOLD_FRAGMENT)));
  check('R1-36 解除后公开页尚未换成西门稿', !pubAfterResume.includes(WEST_PHRASE));
  await publicAssertNoCaption(pub, 'R1-37 解除恢复东门时');
  await pub.screenshot({ path: join(SHOT_DIR, 'round1-after-resume-east.png'), fullPage: true });

  // ---- 从编辑台重新打开原待发稿，按实际状态办理一次发布 ----
  await desk.click(`.draft-row[data-draft-id="${westId}"] button[data-action="open"]`);
  await desk.waitForFunction((id) => document.querySelector('#title')?.value === '西门开放补充通告' && window.__bulletinStore.getState().publishedId !== id, westId);
  check('R1-38 重新打开原西门待发稿：标题正确', (await desk.inputValue('#title')) === WEST_TITLE);
  check('R1-39 重开后正文为西门稿', (await desk.inputValue('#draft')).includes(WEST_PHRASE));
  check('R1-40 重开后配图说明字段仍在（编辑核对用）', (await desk.inputValue('#caption')).includes(CAPTION_SECRET));
  check('R1-41 重开时实际状态为已核准待发', (await desk.locator('#editor-status').getAttribute('data-status')) === 'approved');
  const westPublishCountBefore = await desk.locator(`.log-entry[data-event-type="publish"][data-draft-id="${westId}"]`).count();
  check('R1-42 发布前西门稿没有发布流水', westPublishCountBefore === 0, `count=${westPublishCountBefore}`);

  await desk.click('#publish-btn');
  await desk.waitForFunction((id) => document.querySelector('#editor-status')?.dataset.status === 'effective' && window.__bulletinStore.getState().publishedId === id, westId);
  check('R1-43 办理一次发布后西门稿成为生效稿', (await desk.locator('#editor-status').getAttribute('data-status')) === 'effective');
  const westPublishCountAfter = await desk.locator(`.log-entry[data-event-type="publish"][data-draft-id="${westId}"]`).count();
  check('R1-44 西门稿恰好产生一笔发布记录', westPublishCountAfter === 1, `count=${westPublishCountAfter}`);
  check('R1-45 发布反馈提示已切换', (await desk.locator('#editor-feedback').textContent()).includes('已发布'));
  check('R1-46 列表中西门行标记为公开生效中', await desk.locator(`.draft-row[data-draft-id="${westId}"] .status-pill[data-status="effective"]`).count() === 1);

  // ---- 重复提交幂等：再点一次发布按钮 + 直接调用两次动作层 ----
  await desk.click('#publish-btn');
  await desk.waitForFunction(() => document.querySelector('#editor-feedback')?.textContent.includes('重复提交'));
  const westPublishCountDupClick = await desk.locator(`.log-entry[data-event-type="publish"][data-draft-id="${westId}"]`).count();
  check('R1-47 对已生效稿重复点击发布不新增流水（UI 幂等）', westPublishCountDupClick === 1, `count=${westPublishCountDupClick}`);
  const idem = await desk.evaluate((id) => {
    const before = window.__bulletinStore.getState().events.filter((e) => e.type === 'publish' && e.draftId === id).length;
    const r1 = window.__bulletinStore.publishDraft(id);
    const r2 = window.__bulletinStore.publishDraft(id);
    const after = window.__bulletinStore.getState().events.filter((e) => e.type === 'publish' && e.draftId === id).length;
    return { before, after, dup1: r1.duplicated, dup2: r2.duplicated };
  }, westId);
  check('R1-48 动作层重复发布返回 duplicated 且笔数不变', idem.before === 1 && idem.after === 1 && idem.dup1 === true && idem.dup2 === true, JSON.stringify(idem));

  // 编辑台公开效果预览同步为西门稿，且无配图
  const deskPublishedText = await desk.locator('#published').innerText();
  check('R1-49 编辑台公开效果预览换成西门正文', deskPublishedText.includes(WEST_PHRASE));
  check('R1-50 编辑台公开效果预览不含配图说明', !deskPublishedText.includes(CAPTION_SECRET) && await desk.locator('#published .caption-check').count() === 0);

  // 访客标签：实时切换 + 刷新后核对
  await waitFor(async () => {
    return pub.evaluate((phrase) => {
      const body = document.querySelector('#public-body');
      const article = document.querySelector('#public-article');
      return Boolean(article && !article.hasAttribute('hidden') && body && (body.textContent || '').includes(phrase));
    }, WEST_PHRASE);
  }, 8000, '访客页实时切换到西门稿');
  await pub.reload({ waitUntil: 'domcontentloaded' });
  await pub.waitForSelector('#public-article:not([hidden])');
  const pubWest = await pub.locator('#public-body').innerText();
  check('R1-51 再次办理并刷新后公开页换成西门稿正文', pubWest.includes(WEST_PHRASE) && pubWest.includes(WEST_BOLD_FRAGMENT), pubWest.slice(0, 200));
  check('R1-52 西门加粗指引渲染为 strong', (await pub.locator('#public-body strong').textContent()).includes(WEST_BOLD_FRAGMENT));
  check('R1-53 访客页只显示实际生效的西门一份稿（无东门正文）', !pubWest.includes(EAST_PHRASE) && !(await pub.locator('#public-title').textContent()).includes(EAST_TITLE));
  await publicAssertNoCaption(pub, 'R1-54 西门生效后');
  await pub.screenshot({ path: join(SHOT_DIR, 'round1-public-west-final.png'), fullPage: true });
  await desk.screenshot({ path: join(SHOT_DIR, 'round1-desk-west-published.png'), fullPage: true });

  await context.close();
  console.log('第 1 轮结束。');
}

async function runRound2(browser) {
  console.log('\n================ 第 2 轮：只有东门稿的一轮停发/解除 ================');
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const desk = await context.newPage();
  attachErrorLog(desk, 'R2-desk');
  const pub = await context.newPage();
  attachErrorLog(pub, 'R2-pub');

  await desk.goto(`${BASE_URL}/desk.html`, { waitUntil: 'domcontentloaded' });
  await desk.waitForSelector('#suspend-btn');
  await desk.waitForSelector('.draft-row[data-draft-id="seed-east-gate"]');

  const rowCount = await desk.locator('.draft-row').count();
  const allTitles = await desk.locator('.draft-title').allInnerTexts();
  check('R2-01 全新上下文播种后只有东门一份稿', rowCount === 1 && allTitles.some((t) => t.includes(EAST_TITLE)), `rows=${rowCount}, titles=${JSON.stringify(allTitles)}`);
  check('R2-02 不存在西门稿', !(await desk.locator('.draft-row').filter({ hasText: WEST_TITLE }).count()));

  await pub.goto(`${BASE_URL}/bulletin.html`, { waitUntil: 'domcontentloaded' });
  await pub.waitForSelector('#public-article:not([hidden])');
  check('R2-03 公开页初始为东门稿', (await pub.locator('#public-body').innerText()).includes(EAST_PHRASE));

  await desk.click('#suspend-btn');
  await desk.waitForFunction(() => document.querySelector('#suspension-status')?.dataset.state === 'suspended');
  await pub.reload({ waitUntil: 'domcontentloaded' });
  await pub.waitForSelector('#suspension-notice:not([hidden])');
  const notice = await pub.locator('#suspension-notice').innerText();
  check('R2-04 第二轮停发：公开页只显示停发提示', notice.includes('站点公告临时停发'));
  check('R2-05 第二轮停发：东门正文不在公开 DOM', !(await pub.locator('main').innerText()).includes(EAST_PHRASE));
  await pub.screenshot({ path: join(SHOT_DIR, 'round2-suspended.png'), fullPage: true });

  await desk.click('#suspend-btn');
  await desk.waitForFunction(() => document.querySelector('#suspension-status')?.dataset.state === 'open');
  check('R2-06 第二轮解除只产生一笔 resume', await desk.locator('.log-entry[data-event-type="resume"]').count() === 1);
  check('R2-07 东门稿恢复为生效稿', await desk.locator('.draft-row[data-draft-id="seed-east-gate"] .status-pill[data-status="effective"]').count() === 1);

  await pub.reload({ waitUntil: 'domcontentloaded' });
  await pub.waitForSelector('#public-article:not([hidden])');
  const restored = await pub.locator('#public-body').innerText();
  check('R2-08 第二轮解除刷新后公开页恢复东门稿', restored.includes(EAST_PHRASE) && (await pub.locator('#public-body strong').count()) >= 1, restored.slice(0, 160));
  const articleText = await pub.locator('#public-article').innerText();
  check('R2-09 第二轮公开页始终没有西门内容', !articleText.includes('西门'));
  await publicAssertNoCaption(pub, 'R2-10 第二轮');
  await pub.screenshot({ path: join(SHOT_DIR, 'round2-resumed-east.png'), fullPage: true });

  await context.close();
  console.log('第 2 轮结束。');
}

function writeReport() {
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const json = {
    baseUrl: BASE_URL,
    chromePath: CHROME_PATH,
    at: new Date().toISOString(),
    total: results.length,
    passed,
    failed,
    pageErrors,
    consoleErrors,
    checks: results,
  };
  writeFileSync(join(REPORT_DIR, 'drill-result.json'), JSON.stringify(json, null, 2));

  const md = [];
  md.push('# 本机双标签演练报告');
  md.push('');
  md.push(`- 时间：${json.at}`);
  md.push(`- 地址：${BASE_URL}`);
  md.push(`- 浏览器：${CHROME_PATH}`);
  md.push(`- 结果：**${passed}/${results.length} 通过**，失败 ${failed}`);
  md.push(`- 页面未捕获异常：${pageErrors.length} 条；console.error：${consoleErrors.length} 条`);
  md.push('');
  md.push('## 断言明细');
  md.push('');
  md.push('| 结果 | 编号与检查 | 细节 |');
  md.push('| --- | --- | --- |');
  for (const r of results) {
    md.push(`| ${r.ok ? '✅' : '❌'} | ${r.name} | ${String(r.detail).replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 180)} |`);
  }
  if (pageErrors.length || consoleErrors.length) {
    md.push('');
    md.push('## 浏览器错误');
    md.push('');
    for (const e of [...pageErrors, ...consoleErrors]) md.push(`- ${e}`);
  }
  md.push('');
  md.push('## 截图');
  md.push('');
  for (const f of [
    'round1-after-resume-east.png',
    'round1-public-west-final.png',
    'round1-desk-west-published.png',
    'round2-suspended.png',
    'round2-resumed-east.png',
  ]) {
    md.push(`- [${f}](./shots/${f})`);
  }
  writeFileSync(join(REPORT_DIR, 'drill-report.md'), md.join('\n'));
  console.log(`\n报告已写入 ${join(REPORT_DIR, 'drill-report.md')}`);
  console.log(`汇总：${passed}/${results.length} 通过；页面异常 ${pageErrors.length}；console.error ${consoleErrors.length}`);
}

async function main() {
  console.log(`启动 Chromium：${CHROME_PATH}`);
  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME_PATH,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  try {
    await runRound1(browser);
  } catch (err) {
    console.error('第 1 轮中断：', err);
    results.push({ name: 'R1_DRIVER_FATAL', ok: false, detail: err.stack || String(err) });
    process.exitCode = 1;
  }
  try {
    await runRound2(browser);
  } catch (err) {
    console.error('第 2 轮中断：', err);
    results.push({ name: 'R2_DRIVER_FATAL', ok: false, detail: err.stack || String(err) });
    process.exitCode = 1;
  } finally {
    await browser.close();
    writeReport();
  }
}

main();
