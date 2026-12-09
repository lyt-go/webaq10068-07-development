// 简报内容渲染器。
//
// 公开渲染（renderBody / renderPublicArticle）走严格白名单：
// - 只保留排版所需的少量标签；
// - 不在白名单内的元素子树【整体丢弃】，连其中的文字也不会进入公开 DOM。
//   旧实现会把 <figure>/<figcaption> 等非白名单节点里的文字递归复制出来，
//   导致“只供编辑核对的配图说明”随已发布稿泄漏到公开页。
//
// 配图说明在数据层是稿件的独立字段 `caption`，公开链路根本不读取它；
// 只有编辑台的 renderEditorPreview 会把它放进带 data-editor-only 标记的核对区块，
// 且一律用 textContent 写入，避免注入。

const ALLOWED_TAGS = new Set([
  'P',
  'EM',
  'STRONG',
  'B',
  'BR',
  'H2',
  'H3',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
]);

function appendSafe(parent, node) {
  if (node.nodeType === Node.TEXT_NODE) {
    parent.appendChild(document.createTextNode(node.data));
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;

  if (ALLOWED_TAGS.has(node.nodeName)) {
    const element = document.createElement(node.nodeName.toLowerCase());
    // 不复制任何属性（class/style/src/href 等均不进入公开 DOM），只保留安全的排版结构。
    for (const child of node.childNodes) appendSafe(element, child);
    parent.appendChild(element);
  }
  // 非白名单元素（IMG / FIGURE / FIGCAPTION / SCRIPT / SPAN / DIV ...）整棵子树丢弃。
}

// 把 HTML 字符串安全渲染进容器（容器原有内容会被清空）。
export function renderBody(container, html) {
  container.replaceChildren();
  const template = document.createElement('template');
  template.innerHTML = String(html ?? '');
  for (const node of Array.from(template.content.childNodes)) {
    appendSafe(container, node);
  }
  return container;
}

// 公开页/编辑台“公开效果”预览共用：只渲染标题与正文，绝不渲染 caption。
export function renderPublicArticle(articleEl, draft) {
  articleEl.replaceChildren();
  if (!draft) {
    const empty = document.createElement('p');
    empty.className = 'public-empty';
    empty.textContent = '暂无已发布简报';
    articleEl.appendChild(empty);
    return articleEl;
  }
  const title = document.createElement('h1');
  title.className = 'bulletin-title';
  title.textContent = draft.title;
  const body = document.createElement('div');
  body.className = 'bulletin-body';
  renderBody(body, draft.body);
  articleEl.append(title, body);
  return articleEl;
}

// 编辑台核对预览：正文按公开规则渲染，配图说明单独放在“仅编辑可见”区块。
export function renderEditorPreview(container, draft) {
  container.replaceChildren();

  const bodyWrap = document.createElement('div');
  bodyWrap.className = 'preview-body';
  renderBody(bodyWrap, draft?.body ?? '');
  container.appendChild(bodyWrap);

  const caption = (draft?.caption ?? '').trim();
  if (caption) {
    const box = document.createElement('aside');
    box.className = 'caption-check';
    box.setAttribute('data-editor-only', 'true');

    const badge = document.createElement('span');
    badge.className = 'caption-badge';
    badge.textContent = '配图说明 · 仅供编辑核对 · 不进入公开 DOM';

    const text = document.createElement('p');
    text.className = 'caption-text';
    text.textContent = caption; // 纯文本，不解析 HTML

    box.append(badge, text);
    container.appendChild(box);
  } else {
    const hint = document.createElement('p');
    hint.className = 'caption-none';
    hint.textContent = '本稿没有配图说明；配图说明字段不会出现在访客公开页。';
    container.appendChild(hint);
  }
  return container;
}

// 向后兼容旧 desk.js 的导出名：语义已收紧为“安全渲染正文”。
export function renderBulletin(article, text) {
  return renderBody(article, text);
}
