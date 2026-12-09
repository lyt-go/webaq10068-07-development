// 现场简报 —— 本地数据层（无后端，持久化在浏览器 localStorage）。
//
// 设计要点：
// 1. 每份简报是一条独立记录（有 id），不再用单个 `field-bulletin` 键覆盖全文，
//    因此两个窗口分别保存不同稿件后，重新打开各自稿件不会看到对方的内容。
// 2. `publishedId` 是访客公开页唯一的生效稿指针；`suspended` 是站点级临时停发闸门。
// 3. 配图说明 `caption` 是稿件上的独立字段，只供编辑台核对，公开渲染链路完全不读取它。
// 4. `publishDraft` 对“已是生效稿”的重复提交幂等：不追加发布流水、不产生第二笔记录。
// 5. 同一份状态通过 `storage` 事件在其它浏览器标签间同步。

const STORAGE_KEY = 'field-bulletin-desk:v1';
const LEGACY_KEY = 'field-bulletin';
const OPEN_DRAFT_KEY = 'bulletin-desk:open-draft'; // 存 sessionStorage：每个标签记住自己打开的稿

function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeEvent(type, text, draftId = null) {
  return { id: uid('ev'), at: Date.now(), type, draftId, text };
}

// 首轮演练的起点：东门服务台稿已经对外发布（保留一段加粗指引）。
export function seedState() {
  const now = Date.now();
  const east = {
    id: 'seed-east-gate',
    title: '东门服务台通告',
    body:
      '<p>东门服务台稿：东门服务台今日正常对外服务，提供咨询、物品寄存与失物招领。</p>' +
      '<p><strong>加粗指引：请从东门南侧通道有序排队，凭预约码核验后入场。</strong></p>',
    caption: '', // 东门稿没有配图说明
    createdAt: now - 24 * 3600 * 1000,
    updatedAt: now - 2 * 3600 * 1000,
    approvedAt: now - 3 * 3600 * 1000,
    publishedAt: now - 2 * 3600 * 1000,
    withdrawn: false,
  };
  return {
    version: 1,
    suspended: false,
    suspendedAt: null,
    resumedAt: null,
    publishedId: east.id,
    drafts: [east],
    events: [
      { id: uid('ev'), at: now - 3 * 3600 * 1000, type: 'approve', draftId: east.id, text: '《东门服务台通告》核准为待发' },
      { id: uid('ev'), at: now - 2 * 3600 * 1000, type: 'publish', draftId: east.id, text: '《东门服务台通告》对外发布，访客页开始展示' },
    ],
  };
}

// 兼容旧版单键数据：把旧 `field-bulletin` 里的正文迁移成一条已发布稿件。
function migrateLegacyState() {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw || !raw.trim()) return null;
    const now = Date.now();
    const draft = {
      id: uid('legacy'),
      title: '历史简报（旧版数据迁移）',
      body: raw,
      caption: '',
      createdAt: now,
      updatedAt: now,
      approvedAt: now,
      publishedAt: now,
      withdrawn: false,
    };
    return {
      version: 1,
      suspended: false,
      suspendedAt: null,
      resumedAt: null,
      publishedId: draft.id,
      drafts: [draft],
      events: [makeEvent('publish', '由旧版“单键保存”数据迁移并发布', draft.id)],
    };
  } catch {
    return null;
  }
}

let state = null;
const listeners = new Set();

function readFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.drafts)) return parsed;
    }
  } catch (err) {
    console.warn('[bulletin-store] 读取本地状态失败，改用初始数据：', err);
  }
  const seeded = migrateLegacyState() ?? seedState();
  writeStorage(seeded);
  return seeded;
}

function writeStorage(next) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch (err) {
    console.error('[bulletin-store] 写入本地状态失败：', err);
  }
}

export function getState() {
  if (!state) state = readFromStorage();
  return state;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  for (const fn of listeners) {
    try {
      fn(state);
    } catch (err) {
      console.error('[bulletin-store] 订阅回调异常：', err);
    }
  }
}

function commit(mutate, event) {
  const next = getState();
  mutate(next);
  if (event) next.events.push(event);
  writeStorage(next);
  state = next;
  emit();
  return next;
}

// 其它标签页写入 localStorage 时，本页重新读取并刷新。
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      state = null;
      state = getState();
      emit();
    }
  });
}

export function getDraft(id) {
  return getState().drafts.find((d) => d.id === id) ?? null;
}

// 稿件派生状态：effective（访客页唯一生效）/ approved（已核准待发）/ draft（已保存草稿）/ withdrawn
export function statusOf(draft) {
  const s = getState();
  if (!draft) return 'none';
  if (draft.withdrawn) return 'withdrawn';
  if (s.publishedId === draft.id) return 'effective';
  if (draft.approvedAt) return 'approved';
  return 'draft';
}

export const STATUS_LABEL = {
  effective: '公开生效中',
  approved: '已核准 · 待发',
  draft: '草稿 · 已保存',
  withdrawn: '已撤回',
  none: '未选择稿件',
  new: '新简报 · 尚未保存',
};

export function createDraft({ title, body, caption }) {
  const now = Date.now();
  const draft = {
    id: uid('draft'),
    title: (title || '').trim() || '未命名简报',
    body: body ?? '',
    caption: caption ?? '',
    createdAt: now,
    updatedAt: now,
    approvedAt: null,
    publishedAt: null,
    withdrawn: false,
  };
  commit(
    (s) => {
      s.drafts.unshift(draft);
    },
    makeEvent('save', `保存简报《${draft.title}》`, draft.id),
  );
  return draft;
}

export function updateDraft(id, patch) {
  let title = '';
  commit(
    (s) => {
      const draft = s.drafts.find((d) => d.id === id);
      if (!draft) throw new Error(`找不到简报：${id}`);
      if (typeof patch.title === 'string') draft.title = patch.title.trim() || '未命名简报';
      if (typeof patch.body === 'string') draft.body = patch.body;
      if (typeof patch.caption === 'string') draft.caption = patch.caption;
      draft.updatedAt = Date.now();
      title = draft.title;
    },
    makeEvent('save', `保存简报《${title}》`, id),
  );
  return getDraft(id);
}

// 保存：有 id 更新，没有则新建。返回稿件记录。
export function saveDraft(id, input) {
  if (id && getDraft(id)) return updateDraft(id, input);
  return createDraft(input);
}

export function approveDraft(id) {
  const draft = getDraft(id);
  if (!draft) throw new Error(`找不到简报：${id}`);
  if (draft.withdrawn) throw new Error('已撤回的稿件不能核准');
  if (draft.approvedAt) return { changed: false, draft }; // 已核准：不重复记流水
  commit(
    (s) => {
      const d = s.drafts.find((x) => x.id === id);
      d.approvedAt = Date.now();
    },
    makeEvent('approve', `核准《${draft.title}》为待发稿，等待发布`, id),
  );
  return { changed: true, draft: getDraft(id) };
}

// 发布到访客公开页。幂等：若该稿已是生效稿，直接返回重复提交标记，不写事件、不改状态。
export function publishDraft(id) {
  const draft = getDraft(id);
  if (!draft) throw new Error(`找不到简报：${id}`);
  if (draft.withdrawn) throw new Error('已撤回的稿件不能发布');
  const current = getState();
  if (current.publishedId === id) {
    return { duplicated: true, draft, state: current };
  }
  commit(
    (s) => {
      s.publishedId = id;
      const d = s.drafts.find((x) => x.id === id);
      d.publishedAt = Date.now();
    },
    makeEvent('publish', `发布《${draft.title}》：访客公开页切换为该稿`, id),
  );
  return { duplicated: false, draft: getDraft(id) };
}

export function withdrawDraft(id) {
  const draft = getDraft(id);
  if (!draft) throw new Error(`找不到简报：${id}`);
  if (draft.withdrawn) return { changed: false, draft };
  commit(
    (s) => {
      const d = s.drafts.find((x) => x.id === id);
      d.withdrawn = true;
      // 撤回的若是当前生效稿，公开页暂时没有生效稿（停发闸门之外的空态）。
      if (s.publishedId === id) s.publishedId = null;
    },
    makeEvent('withdraw', `撤回《${draft.title}》，该稿不再参与发布`, id),
  );
  return { changed: true, draft: getDraft(id) };
}

// 临时停发：站点级闸门。停发期间公开页只显示停发提示。
export function suspendBulletin() {
  const s = getState();
  if (s.suspended) return { changed: false, state: s };
  commit(
    (next) => {
      next.suspended = true;
      next.suspendedAt = Date.now();
    },
    makeEvent('suspend', '值班人执行临时停发：访客公告页仅显示停发提示'),
  );
  return { changed: true, state: getState() };
}

// 解除停发（值班人只点这一次、不另选稿件）：
// 按既定策略恢复“停发前已发布的生效稿”（publishedId 不变）；
// 停发期间新核准的待发稿继续留在待发列表，由编辑显式“发布”后才切换公开页。
export function resumeBulletin() {
  const s = getState();
  if (!s.suspended) return { changed: false, state: s };
  const effective = s.drafts.find((d) => d.id === s.publishedId) ?? null;
  const pendingCount = s.drafts.filter((d) => !d.withdrawn && d.approvedAt && d.id !== s.publishedId).length;
  commit(
    (next) => {
      next.suspended = false;
      next.resumedAt = Date.now();
    },
    makeEvent(
      'resume',
      `解除临时停发：公开页恢复《${effective ? effective.title : '无生效稿'}》；${pendingCount} 份已核准待发稿保留在待发列表`,
    ),
  );
  return { changed: true, state: getState() };
}

// 演练/重复演练用：清空并恢复到“只有东门稿已发布”的初始状态。
export function resetToSeed() {
  state = seedState();
  state.events.push(makeEvent('reset', '重置为演练初始数据：仅东门服务台稿已发布'));
  writeStorage(state);
  emit();
  return state;
}

// 每个编辑标签各自记住当前打开的稿件（sessionStorage 不跨标签共享），
// 避免“先保存的窗口重新打开却看到后一次的稿”。
export function getOpenDraftId() {
  try {
    return sessionStorage.getItem(OPEN_DRAFT_KEY);
  } catch {
    return null;
  }
}

export function setOpenDraftId(id) {
  try {
    if (id) sessionStorage.setItem(OPEN_DRAFT_KEY, id);
    else sessionStorage.removeItem(OPEN_DRAFT_KEY);
  } catch {
    /* 隐私模式等场景下忽略 */
  }
}

// 便于本机演练脚本/人工在控制台交叉核对状态（UI 操作仍是主路径）。
if (typeof window !== 'undefined') {
  window.__bulletinStore = {
    getState,
    getDraft,
    statusOf,
    saveDraft,
    createDraft,
    updateDraft,
    approveDraft,
    publishDraft,
    withdrawDraft,
    suspendBulletin,
    resumeBulletin,
    resetToSeed,
    subscribe,
  };
}
