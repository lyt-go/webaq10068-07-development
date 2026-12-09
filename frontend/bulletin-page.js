// 访客公告页：只负责按本地状态渲染“停发提示 / 唯一生效稿 / 空态”。
// 关键安全边界：本模块从不读取、从不渲染 draft.caption（配图说明），
// 且停发时会把稿件容器清空，保证稿件节点与文字都不留在公开 DOM。

import { getState, subscribe } from './bulletin-store.js';
import { renderBody } from './bulletin.js';

const notice = document.querySelector('#suspension-notice');
const noticeSince = document.querySelector('#suspension-since');
const article = document.querySelector('#public-article');
const titleEl = document.querySelector('#public-title');
const bodyEl = document.querySelector('#public-body');
const metaEl = document.querySelector('#public-meta');
const emptyNotice = document.querySelector('#empty-notice');

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function render() {
  const state = getState();

  if (state.suspended) {
    // 停发：只保留停发提示；清空稿件内容容器（注意：不能 article.replaceChildren()，
    // 否则会把 #public-title/#public-body 等静态结构节点移出文档，后续解除渲染会写进脱离文档的节点）。
    notice.hidden = false;
    emptyNotice.hidden = true;
    article.hidden = true;
    titleEl.textContent = '';
    bodyEl.replaceChildren();
    metaEl.textContent = '';
    noticeSince.textContent = state.suspendedAt
      ? `停发开始时间：${formatTime(state.suspendedAt)}（解除后本页自动恢复公告）`
      : '';
    document.title = '站点公告临时停发';
    return;
  }

  const draft = state.drafts.find((d) => d.id === state.publishedId) ?? null;

  if (!draft) {
    notice.hidden = true;
    article.hidden = true;
    titleEl.textContent = '';
    bodyEl.replaceChildren();
    metaEl.textContent = '';
    emptyNotice.hidden = false;
    document.title = '现场公告';
    return;
  }

  // 正常：渲染唯一生效稿。注意：刻意不使用 draft.caption。
  notice.hidden = true;
  emptyNotice.hidden = true;
  article.hidden = false;
    titleEl.textContent = draft.title;
    renderBody(bodyEl, draft.body);
    metaEl.textContent = `发布时间：${formatTime(draft.publishedAt ?? draft.updatedAt)} · 现场公告`;
    document.title = `${draft.title} · 现场公告`;
}

// 同机其它标签（编辑台）写入后实时刷新；本标签重新可见/往返缓存恢复时也重算。
subscribe(render);
window.addEventListener('storage', render); // store 内部已订阅 storage，这里双保险
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') render();
});
window.addEventListener('pageshow', render);

render();
