# 脚本拦截看板

登记跨域脚本拦截规则，核对启用前后的请求过滤及安全风险处置。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 拦截规则 | `filtr` | 拦截规则 | 规则名称、匹配模式、生效范围 |
| 跨域白名单 | `domain` | 跨域白名单 | 域名、通配范围、协议限制 |
| 脚本标签 | `script` | 脚本标签 | 标签来源、脚本摘要、哈希校验 |
| CSP策略 | `csp` | CSP策略 | 策略名称、允许来源、报告端点 |
| 违规事件 | `violation` | 违规事件 | 受侵资源、违规类型、发生时刻 |
| 注入检测 | `inject` | 注入检测 | 检测规则、目标元素、检测时刻 |
| 沙箱隔离 | `sandbox` | 沙箱隔离 | 隔离标识、宿主页面、隔离等级 |
| 内嵌框架 | `iframe` | 内嵌框架 | 框架来源、权限声明、嵌套深度 |
| Cookie策略 | `cookie` | Cookie策略 | 站点范围、跨站行为、安全标记 |
| 重定向链 | `redirect` | 重定向链 | 起始URL、跳转次数、最终目标 |
| 表单提交 | `form` | 表单提交 | 表单编号、提交目标、字段加密 |
| 存储审计 | `storage` | 存储审计 | 存储类型、键名列表、数据体积 |
| Worker审查 | `worker` | Worker审查 | Worker脚本、消息端口、终止条件 |
| eval追踪 | `eval` | eval追踪 | 调用来源、参数预览、异常处理 |
| 导航策略 | `nav` | 导航策略 | 目标URL、打开方式、来源验证 |
| 协议检查 | `protoc` | 协议检查 | 请求URL、协议版本、证书链 |
| 资源哈希 | `hash` | 资源哈希 | 资源路径、算法名称、哈希数值 |
| 污点汇集 | `sink` | 污点汇集 | 汇点路径、来源分支、流经标记 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `script-guard-desk:entries` 这一项，或调用 `resetModule(模块)`。

## 现场简报编辑台与访客公告页（独立多页应用）

除 Vue 工作台外，`frontend/` 根目录还有一套零框架、纯 ESM 的现场简报流程，
Vite 已把 `desk.html`、`bulletin.html` 都登记为多页构建入口：

| 页面 | 地址 | 文件 |
| --- | --- | --- |
| 编辑台（值班人/编辑） | `/desk.html` | `desk.html` + `desk.js` + `bulletin-store.js` |
| 访客公告页（公开 DOM） | `/bulletin.html` | `bulletin.html` + `bulletin-page.js` |
| 安全渲染器（白名单、配图说明隔离） | — | `bulletin.js` |
| 共享样式 | — | `bulletin.css` |

数据保存在 localStorage 键 `field-bulletin-desk:v1`（旧单键 `field-bulletin`
会一次性迁移为一条已发布稿）。每份简报是带 `id` 的独立记录，字段含
`title / body / caption（配图说明，仅编辑核对）/ approvedAt / withdrawn`；
`publishedId` 是公开页唯一生效稿指针，`suspended` 是站点级临时停发闸门。

关键规则：

- 多窗口各自保存不同稿件不再互相覆盖；每个编辑标签用 `sessionStorage`
  记住自己打开的稿件，重开仍回到本窗口那份。
- 配图说明是独立字段，只有编辑台核对预览（`[data-editor-only]` 黄框）读取；
  公开渲染链路不读取 `caption`，正文渲染器只保留 `P/EM/STRONG/B/BR/H2/H3/
  UL/OL/LI/BLOCKQUOTE`，非白名单子树整棵丢弃（旧实现会复制非白名单标签内文字）。
- 停发期间 `/bulletin.html` 只渲染停发提示并清空稿件容器；编辑台仍可保存、
  核准、发布、撤回。解除停发（一次点击、不另选稿件）恢复停发前生效稿；
  停发期间核准的待发稿留在待发列表，由编辑显式「发布」切换公开页。
- `publishDraft` 幂等：对已是生效稿的重复提交不追加发布流水；编辑台底部
  「操作记录」可逐笔核对。跨标签通过 `storage` 事件实时刷新，公开页在
  `visibilitychange/pageshow` 时也会重算。
- 编辑台底部「重置为演练初始数据」（两次点击确认）可恢复到仅《东门服务台通告》
  已发布的演练起点。

两轮双标签演练（东门稿停发/解除 + 西门待发稿发布；以及仅东门稿的一轮）
的人工步骤、自动驾驶器与报告见 `../drill/README.md`
（`drill/drill-report.md`、`drill/preview/drill-report.md`，79 项断言全过）。
