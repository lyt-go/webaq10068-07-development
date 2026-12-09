import {
  getState,
  subscribe,
  saveDraft,
  approveDraft,
  publishDraft,
  withdrawDraft,
  suspendBulletin,
  resumeBulletin,
  resetToSeed,
  getDraft,
  statusOf,
  getOpenDraftId,
  setOpenDraftId,
  STATUS_LABEL,
} from './bulletin-store.js';
import { renderEditorPreview, renderPublicArticle } from './bulletin.js';

const $ = (selector) => document.querySelector(selector);

const els = {
  suspensionCard: $('#suspension-card'),
  suspensionStatus: $('#suspension-status'),
  suspensionDetail: $('#suspension-detail'),
  suspendBtn: $('#suspend-btn'),
  draftList: $('#draft-list'),
  newDraftBtn: $('#new-draft'),
  editorEmpty: $('#editor-empty'),
  editorForm: $('#editor-form'),
  title: $('#title'),
  body: $('#draft'),
  caption: $('#caption'),
  editorStatus: $('#editor-status'),
  saveBtn: $('#save'),
  approveBtn: $('#approve-btn'),
  publishBtn: $('#publish-btn'),
  withdrawBtn: $('#withdraw-btn'),
  feedback: $('#editor-feedback'),
  editorPreview: $('#editor-preview'),
  published: $('#published'),
  activityLog: $('#activity-log'),
  resetBtn: $('#reset-seed'),
};

// 每个编辑标签各自记住正在核对的稿件；默认打开当前公开生效稿（东门稿）。
let openId = getOpenDraftId() || getState().publishedId;
let feedbackTimer = null;
let resetArmed = false;
let resetTimer = null;

function escapeText(value) {
  const node = document.createTextNode(value ?? '');
  return node;
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function flash(message, warn = false) {
  els.feedback.textContent = message;
  els.feedback.classList.toggle('warn', warn);
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => {
    els.feedback.textContent = '';
    els.feedback.classList.remove('warn');
  }, 4000);
}

function currentEditorDraft() {
  return openId ? getDraft(openId) : null;
}

/* ---------------- 停发卡片 ---------------- */

function renderSuspension() {
  const s = getState();
  const effective = s.drafts.find((d) => d.id === s.publishedId) ?? null;

  els.suspensionCard.classList.toggle('is-suspended', Boolean(s.suspended));
  els.suspensionStatus.dataset.state = s.suspended ? 'suspended' : 'open';
  els.suspensionStatus.textContent = s.suspended ? '临时停发中' : '正常发布中';
  els.suspendBtn.textContent = s.suspended ? '解除停发' : '临时停发';
  els.suspendBtn.dataset.testid = 'suspend-toggle';

  if (s.suspended) {
    els.suspensionDetail.textContent =
      `自 ${formatTime(s.suspendedAt)} 起临时停发：访客公告页只显示停发提示。` +
      `停发前生效稿《${effective ? effective.title : '无'}》保留，停发期间的保存与核准照常进行。`;
  } else {
    const lastResume = [...s.events].reverse().find((e) => e.type === 'resume');
    const pending = s.drafts.filter((d) => !d.withdrawn && d.approvedAt && d.id !== s.publishedId);
    let detail = `当前访客页生效稿：《${effective ? effective.title : '无'}》。`;
    if (lastResume) detail += ` 最近一次解除停发（${formatTime(lastResume.at)}）：${lastResume.text}`;
    if (pending.length) detail += ` 待发列表另有 ${pending.length} 份已核准稿件，需显式“发布”才会切换公开页。`;
    els.suspensionDetail.textContent = detail;
  }
}

/* ---------------- 稿件列表 / 待发列表 ---------------- */

const GROUPS = [
  { key: 'effective', heading: '公开生效中（访客实际看到的一份）' },
  { key: 'approved', heading: '待发列表 · 已核准（解除停发后仍保留，等待发布）' },
  { key: 'draft', heading: '草稿 · 已保存未核准' },
  { key: 'withdrawn', heading: '已撤回' },
];

function makeButton(label, action, extraClass = '') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `btn btn-small ${extraClass}`.trim();
  btn.dataset.action = action;
  btn.textContent = label;
  return btn;
}

function renderDraftRow(draft) {
  const status = statusOf(draft);
  const row = document.createElement('article');
  row.className = 'draft-row';
  row.dataset.draftId = draft.id;
  row.dataset.statusRow = status;
  if (draft.id === openId) row.classList.add('is-open');

  const main = document.createElement('div');
  main.className = 'draft-row-main';

  const titleLine = document.createElement('div');
  titleLine.className = 'draft-title';
  titleLine.appendChild(escapeText(draft.title));
  const pill = document.createElement('span');
  pill.className = 'status-pill';
  pill.dataset.status = status;
  pill.textContent = STATUS_LABEL[status] ?? status;
  titleLine.appendChild(pill);
  main.appendChild(titleLine);

  const meta = document.createElement('div');
  meta.className = 'draft-meta';
  meta.textContent = `更新 ${formatTime(draft.updatedAt)} · 正文 ${draft.body.replace(/<[^>]*>/g, '').length} 字`;
  main.appendChild(meta);

  if (draft.caption && draft.caption.trim()) {
    const flag = document.createElement('div');
    flag.className = 'caption-flag';
    flag.textContent = '🖼 含配图说明（仅编辑核对，不公开）';
    main.appendChild(flag);
  }

  const actions = document.createElement('div');
  actions.className = 'draft-row-actions';
  actions.appendChild(makeButton('打开', 'open'));
  if (status === 'draft') actions.appendChild(makeButton('核准', 'approve', 'btn'));
  if (status === 'approved') {
    const approved = makeButton('已核准', 'approve');
    approved.disabled = true;
    actions.appendChild(approved);
    actions.appendChild(makeButton('发布', 'publish', 'btn-success'));
  }
  if (status === 'effective') {
    actions.appendChild(makeButton('再次提交发布', 'publish', 'btn-success'));
  }
  if (status === 'draft') actions.appendChild(makeButton('发布', 'publish', 'btn-success'));
  if (status === 'draft' || status === 'approved') {
    actions.appendChild(makeButton('撤回', 'withdraw', 'btn-ghost'));
  }

  row.append(main, actions);
  return row;
}

function renderList() {
  const s = getState();
  els.draftList.replaceChildren();

  for (const group of GROUPS) {
    const drafts = s.drafts.filter((d) => statusOf(d) === group.key);
    const groupEl = document.createElement('div');
    groupEl.className = 'list-group';
    const heading = document.createElement('h3');
    heading.textContent = `${group.heading}（${drafts.length}）`;
    groupEl.appendChild(heading);

    if (drafts.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'list-empty';
      empty.textContent = '— 暂无稿件 —';
      groupEl.appendChild(empty);
    } else {
      const rows = document.createElement('div');
      rows.className = 'list-rows';
      // 列表按更新时间倒序，保证新保存的稿在前面。
      for (const draft of [...drafts].sort((a, b) => b.updatedAt - a.updatedAt)) {
        rows.appendChild(renderDraftRow(draft));
      }
      groupEl.appendChild(rows);
    }
    els.draftList.appendChild(groupEl);
  }
}

/* ---------------- 操作记录 ---------------- */

function renderLog() {
  const events = [...getState().events].reverse();
  els.activityLog.replaceChildren();
  if (events.length === 0) {
    const li = document.createElement('li');
    li.className = 'log-entry';
    li.textContent = '暂无操作记录';
    els.activityLog.appendChild(li);
    return;
  }
  for (const ev of events) {
    const li = document.createElement('li');
    li.className = 'log-entry';
    li.dataset.eventType = ev.type;
    if (ev.draftId) li.dataset.draftId = ev.draftId;
    const time = document.createElement('time');
    time.textContent = formatTime(ev.at);
    const text = document.createElement('span');
    text.className = 'log-text';
    text.textContent = ev.text;
    li.append(time, text);
    els.activityLog.appendChild(li);
  }
}

/* ---------------- 公开效果预览（与公开页同链路） ---------------- */

function renderPublishedPreview() {
  const s = getState();
  const effective = s.drafts.find((d) => d.id === s.publishedId) ?? null;
  renderPublicArticle(els.published, effective);
}

/* ---------------- 编辑器 ---------------- */

function renderEditorStatus() {
  if (!openId) {
    els.editorStatus.dataset.status = 'new';
    els.editorStatus.textContent = STATUS_LABEL.new;
    els.approveBtn.disabled = true;
    els.publishBtn.disabled = false;
    els.publishBtn.textContent = '发布到公开页（需先保存）';
    els.withdrawBtn.disabled = true;
    return;
  }
  const draft = currentEditorDraft();
  if (!draft) {
    openId = null;
    setOpenDraftId(null);
    return renderEditorStatus();
  }
  const status = statusOf(draft);
  els.editorStatus.dataset.status = status;
  els.editorStatus.textContent = STATUS_LABEL[status] ?? status;

  els.approveBtn.disabled = status === 'approved' || status === 'effective' || status === 'withdrawn';
  els.approveBtn.textContent = status === 'approved' || status === 'effective' ? '已核准' : '核准为待发';

  els.withdrawBtn.disabled = status === 'effective' || status === 'withdrawn';

  if (status === 'effective') {
    // 保持可点击：重复提交走幂等路径并给出反馈，绝不新增发布流水。
    els.publishBtn.disabled = false;
    els.publishBtn.textContent = '重复提交发布（幂等，不产生新记录）';
  } else if (status === 'withdrawn') {
    els.publishBtn.disabled = true;
    els.publishBtn.textContent = '已撤回，不能发布';
  } else {
    els.publishBtn.disabled = false;
    els.publishBtn.textContent = '发布到公开页';
  }
}

function populateEditor(draft) {
  els.editorEmpty.hidden = true;
  els.editorForm.hidden = false;
  els.title.value = draft.title ?? '';
  els.body.value = draft.body ?? '';
  els.caption.value = draft.caption ?? '';
  openId = draft.id;
  setOpenDraftId(draft.id);
  renderEditorPreview(els.editorPreview, draft);
  renderEditorStatus();
}

function openDraft(id) {
  const draft = getDraft(id);
  if (!draft) return;
  populateEditor(draft);
  renderList();
}

function startNewDraft() {
  openId = null;
  setOpenDraftId(null);
  els.editorEmpty.hidden = true;
  els.editorForm.hidden = false;
  els.title.value = '';
  els.body.value = '';
  els.caption.value = '';
  renderEditorPreview(els.editorPreview, { title: '', body: '', caption: '' });
  renderEditorStatus();
  els.title.focus();
}

function renderAll() {
  renderSuspension();
  renderList();
  renderLog();
  renderPublishedPreview();
  renderEditorStatus();
}

/* ---------------- 事件绑定 ---------------- */

els.suspendBtn.addEventListener('click', () => {
  const s = getState();
  if (s.suspended) {
    resumeBulletin();
    flash('已解除临时停发：公开页恢复停发前生效稿，待发稿仍在列表等待发布');
  } else {
    suspendBulletin();
    flash('已临时停发：访客公告页现在只显示停发提示', true);
  }
  renderAll();
});

els.newDraftBtn.addEventListener('click', startNewDraft);

// 列表事件委托：打开 / 核准 / 发布 / 撤回
els.draftList.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const row = event.target.closest('.draft-row[data-draft-id]');
  if (!row) return;
  const id = row.dataset.draftId;
  const action = button.dataset.action;

  if (action === 'open') {
    openDraft(id);
    return;
  }
  if (action === 'approve') {
    approveDraft(id);
    flash(`《${getDraft(id)?.title ?? id}》已核准为待发`);
  } else if (action === 'publish') {
    const result = publishDraft(id);
    if (result.duplicated) {
      flash(`《${result.draft.title}》已是公开生效稿，重复提交未再产生发布记录`, true);
    } else {
      flash(`《${result.draft.title}》已发布，访客公开页已切换`);
    }
  } else if (action === 'withdraw') {
    withdrawDraft(id);
    flash(`《${getDraft(id)?.title ?? id}》已撤回`, true);
  }
  renderAll();
  if (openId === id) {
    const draft = getDraft(id);
    if (draft) renderEditorPreview(els.editorPreview, draft);
    renderEditorStatus();
  }
});

// 保存（表单提交，兼容旧的 #save 按钮）
els.editorForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const input = { title: els.title.value, body: els.body.value, caption: els.caption.value };
  const draft = saveDraft(openId, input);
  openId = draft.id;
  setOpenDraftId(draft.id);
  els.title.value = draft.title;
  renderEditorPreview(els.editorPreview, draft);
  flash(`已保存简报《${draft.title}》`);
  renderAll();
});

els.approveBtn.addEventListener('click', () => {
  if (!openId) {
    flash('请先保存一份简报再核准', true);
    return;
  }
  const result = approveDraft(openId);
  if (result.changed) flash(`《${result.draft.title}》已核准，进入待发列表`);
  else flash(`《${result.draft.title}》此前已核准，未重复记录`);
  renderEditorPreview(els.editorPreview, getDraft(openId));
  renderAll();
});

els.publishBtn.addEventListener('click', () => {
  if (!openId) {
    flash('请先填写并保存简报，再办理发布', true);
    return;
  }
  const result = publishDraft(openId);
  if (result.duplicated) {
    flash(`《${result.draft.title}》已经随之前的发布生效，本次重复提交未再产生一笔`);
  } else {
    flash(`《${result.draft.title}》已发布：从访客标签刷新即可看到新正文`);
  }
  renderEditorPreview(els.editorPreview, getDraft(openId));
  renderAll();
});

els.withdrawBtn.addEventListener('click', () => {
  if (!openId) return;
  const draft = withdrawDraft(openId);
  flash(`《${draft.draft.title}》已撤回`, true);
  renderEditorPreview(els.editorPreview, getDraft(openId));
  renderAll();
});

// 编辑时实时刷新核对预览（不触发存储写入）
for (const input of [els.title, els.body, els.caption]) {
  input.addEventListener('input', () => {
    renderEditorPreview(els.editorPreview, {
      title: els.title.value,
      body: els.body.value,
      caption: els.caption.value,
    });
  });
}

// 重置演练数据：两次点击确认，避免误清。
els.resetBtn.addEventListener('click', () => {
  if (!resetArmed) {
    resetArmed = true;
    els.resetBtn.textContent = '再点一次确认：清空并恢复东门稿初始演练';
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      resetArmed = false;
      els.resetBtn.textContent = '重置为演练初始数据';
    }, 3500);
    return;
  }
  clearTimeout(resetTimer);
  resetArmed = false;
  els.resetBtn.textContent = '重置为演练初始数据';
  const seeded = resetToSeed();
  openId = seeded.publishedId;
  setOpenDraftId(openId);
  populateEditor(getDraft(openId));
  renderAll();
  flash('已重置：当前仅保留已发布的东门服务台稿');
});

// 其它标签（另一个编辑窗口/访客页）写入后，本台列表与状态实时刷新；
// 不回写正在输入的表单，避免打断编辑。
subscribe(() => {
  renderSuspension();
  renderList();
  renderLog();
  renderPublishedPreview();
  renderEditorStatus();
});

/* ---------------- 启动 ---------------- */

renderAll();
const initial = currentEditorDraft();
if (initial) {
  populateEditor(initial);
} else {
  const effective = getDraft(getState().publishedId);
  if (effective) populateEditor(effective);
  else startNewDraft();
}
