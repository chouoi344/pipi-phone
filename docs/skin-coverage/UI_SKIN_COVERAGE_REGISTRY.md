# 全站 UI 元素与新皮肤验收总清单

源码版本：0.16.4。生成时间：2026-12-23T06:36:25.913Z。本文件与同名 JSON 由 docs/skin-coverage/build-ui-registry.cjs 只读提取生成。

这是一份静态源码实例清单。每个模板节点、弹层调用、控件辅助函数调用、图标资源与引用都有独立 ID 和精确行列；循环列表记录模板及数据展开规则，不能把会随好友/消息数量变化的页面写成固定 DOM 总数。这里的数量可复算，静态列入清单不代表手机画面已经通过验收。

## 汇总计数面板

各行计数单位独立：同一个按钮的共享模板和调用位置分开统计，不能把这两列相加当成实际按钮总数。`dom-template` 的类别可以重叠（如按钮同时属于浮层），所有唯一源码记录按 ID 去重。

| 项目 | 精确数量 | 计数单位 |
| --- | --- | --- |
| 可执行主视图路由 | 57 | data-route 身份 |
| 路由/门禁/外部路径合计 | 61 | routes 条目 |
| 弹层 API 调用位置 | 462 | surface-call；按 API 见后表 |
| 浮层 HTML 模板 | 14 | 独立源码节点 |
| details 模板 | 27 | <details> 源码位置 |
| 折叠辅助函数调用 | 14 | fold / fnAdvDetails 调用位置 |
| 分页/分段/筛选组模板 | 24 | 源码位置 |
| 按钮/可点击模板 | 555 | 源码节点 |
| 按钮类目 | 11 | 按职责分类 |
| 按钮/开关辅助函数调用 | 166 | 调用位置 |
| 输入/textarea/select模板 | 197 | 不含 option |
| 输入/选择辅助函数调用 | 103 | 调用位置 |
| 引擎设置 schema | 85 | 逐字段定义（含 roleOnly） |
| 传到前端的 schema 字段 | 82 | 排除 roleOnly |
| public/icons 资源 | 74 | 图片文件 |
| 其中 SVG 资源 | 68 | 文件 |
| 补充 vendor 原生 SVG | 17 | 排除 originals 副本 |
| JS/HTML 内联 SVG 模板 | 79 | <svg> 源码位置 |
| SVG 子图形字符串 | 65 | 由 statusSvg/categoryMark 等套壳 |
| 图标引用位置 | 354 | URL、helper、icons 映射引用 |
| 动态图标引用待绑定 | 19 | 表达式位置 |
| 视觉元素模板 | 311 | 头像/角标/图像/状态 |
| 卡片/布局容器模板 | 500 | 源码节点 |
| 卡片/容器 class 类目 | 278 | 唯一静态 class token |
| 表单标签/帮助/错误模板 | 212 | 源码节点 |
| 有限字面量循环展开 | 82 | ENU 分组 |
| 唯一源码记录合计 | 3179 | records ID 去重 |
| 本清单已运行验证记录 | 0 | 静态生成器不产生视觉 PASS |

## 方法、边界与复算

- 前端扫描 103 个文件，其中 JS 51 个，Acorn 成功解析 51 个；解析失败 0 个。扫描范围 public/ 与 src/web/，排除第三方 vendor 源码；public/icons/ 与 vendor/native-icons 图标单列。
- 使用 JavaScript AST（语法树，按代码结构读懂字符串与调用）逐一提取字符串/模板；HTML lexer 识别引号，避免把属性里的 > 当成标签结束。原始 source、精确 offset、line、column 保留在 JSON。
- `DOM` 是 HTML 源码节点；`HLP` 是具体辅助函数调用；`OVL` 是弹层 API 调用；`CRT` 是 createElement 位置；`CLS` 是运行期 className 赋值。重复渲染、条件分支、数据循环不会被冒充成独立固定实例。
- routes 的进入路径是人工归纳的导航说明；具体触发代码在 DOM 的 data-nav/data-action 和辅助调用参数中。路由候选通过同文件调用图传播；不确定的上下文标为 file-scope-candidates。
- 动态列表、模型/城市/日历选项、schema 字段、同一参数化弹窗的不同标题必须在验收时绑定真实数据。JSON 的有限字面量枚举和字段 schema 用于补足这些变体。
- 当前生成器没有进行视觉测量。390×844、320×640、水滴/经典、浅底/深色/花哨壁纸的结果必须来自运行截图与 DOM 测量；没有证据的项目保持 STATIC_ONLY。
- 复算命令：`node docs/skin-coverage/build-ui-registry.cjs`。写入仅限本目录下两个清单文件。

## 路由真实名称与规范别名

| 规范叫法 | 真实身份 | 来源 |
| --- | --- | --- |
| model-config | engine-home | public/engine-ui.js:334:5 |
| usage | engine-usage | public/engine-ui.js:324:5 |
| personas | role-personas | public/personas.js:893:5 |
| android-settings | /__android/settings | public/app.js:2940:7 |
| sticker-store | stickers | public/app.js:1225:5 |

## 全部页面、路由、认证与引导入口

| ID | 级别 | 页面 / data-route | 进入路径 | 参数 / 条件 | 运行渲染证据数 | 源码 |
| --- | --- | --- | --- | --- | --- | --- |
| RTE-001 | L4 | Android 设置 / /__android/settings | 设置 → Android 设置 | null/optional route-specific state；Android 管理路径，由 location.href 进入；需原生桥与平台上下文。 | 0 | public/android-page.js:16:99 |
| RTE-002 | L4 | 开发用生活预览 / /life-preview.html | 开发路径直接打开 | null/optional route-specific state | 0 | public/life-preview.html:2:1 |
| RTE-003 | L3 | 关于屁屁机 / about | 我 → 设置 → 关于屁屁机 | null/optional route-specific state | 0 | public/app.js:1791:257 |
| RTE-004 | L3 | 账号与安全 / account-security | 设置 → 账号与安全 | null/optional route-specific state | 0 | src/web/app/settings-pages.js:459:3 |
| RTE-005 | L3 | 添加朋友 / add-friend | 通讯录 → 添加朋友 | null/optional route-specific state | 0 | public/app.js:1791:529 |
| RTE-006 | L3 | 后台通知与保活 / android-keepalive | 设置 → 后台通知与保活 | null/optional route-specific state | 0 | public/app.js:1791:558 |
| RTE-007 | L1 | 登录/首次配置 / auth | 未登录/首次配置自动显示 | null/optional route-specific state；Authentication UI, rendered before authenticated routes; not a showView route. | 0 | public/app.js:4002:3 |
| RTE-008 | L3 | 存储空间与备份入口 / backup | 我 → 设置 → 存储空间与备份 | null/optional route-specific state | 0 | public/app.js:1791:275 |
| RTE-009 | L3 | 黑名单 / blacklist | 设置/朋友权限 → 通讯录黑名单 | null/optional route-specific state | 0 | public/app.js:1791:441 |
| RTE-010 | L2 | 聊天 / chat | 消息/通讯录 → 好友 → 发消息 | {roleId: actual state.roles[].id} | 0 | public/app.js:1791:155 |
| RTE-011 | L2 | 聊天信息 / chat-info | 聊天 → 右上更多 | {roleId: actual state.roles[].id} | 0 | public/app.js:1791:295 |
| RTE-012 | L2 | 查找聊天记录 / chat-search | 聊天信息 → 查找聊天内容 | {roleId: actual state.roles[].id} | 0 | public/app.js:1791:467 |
| RTE-013 | L1 | 消息 / chats | 底部 消息 | null/optional route-specific state | 0 | public/app.js:1791:24 |
| RTE-014 | L3 | 朋友更多信息 / contact-more | 朋友资料 → 更多信息 | {roleId: actual state.roles[].id} | 0 | public/app.js:1789:5 |
| RTE-015 | L3 | 朋友权限 / contact-permissions | 资料设置 → 朋友权限 | {roleId: actual state.roles[].id} | 0 | public/app.js:1791:394 |
| RTE-016 | L3 | 资料设置 / contact-settings | 朋友资料 → 更多 | {roleId: actual state.roles[].id} | 0 | public/app.js:1791:353 |
| RTE-017 | L4 | 标签 / contact-tags | 通讯录 → 标签 | null/optional route-specific state | 0 | public/app.js:1790:5 |
| RTE-018 | L1 | 通讯录 / contacts | 底部 通讯录 | null/optional route-specific state | 0 | public/app.js:1791:77 |
| RTE-019 | L1 | 发现 / discover | 底部 发现 | null/optional route-specific state | 0 | public/app.js:1791:101 |
| RTE-020 | L4 | 陪伴功能 / engine-functions | 发现 → 陪伴功能 | null/optional route-specific state | 0 | public/engine-ui.js:16:3 |
| RTE-021 | L3 | 模型配置 / engine-home | 发现/设置 → 模型配置 | null/optional route-specific state | 0 | public/engine-ui.js:16:3 |
| RTE-022 | L3 | 陪伴功能模块页 / engine-module | 陪伴功能 → 功能模块 | {moduleId: active engine registry id} | 0 | public/engine-ui.js:16:3 |
| RTE-023 | L4 | 用量与日志 / engine-usage | 发现 → 用量与日志 | null/optional route-specific state | 0 | public/engine-ui.js:16:3 |
| RTE-024 | L4 | 收藏 / favorites | 我/聊天更多 → 收藏 | null/optional route-specific state | 0 | public/app.js:191:3 |
| RTE-025 | L4 | 首次使用须知 / first-use-notice | 首次启动显示须知 | null/optional route-specific state；首次使用浮层，不是主视图 data-route。 | 0 | public/first-use-notice.js:8:3 |
| RTE-026 | L3 | 朋友权限入口 / friend-permissions | 设置 → 朋友权限 | null/optional route-specific state | 0 | src/web/app/settings-pages.js:460:3 |
| RTE-027 | L3 | 朋友资料字段页 / friend-profile | 朋友资料 → 资料字段 | {roleId: actual state.roles[].id} | 0 | src/web/app/settings-pages.js:461:3 |
| RTE-028 | L4 | 全局搜索 / global-search | 消息 → 搜索 | null/optional route-specific state | 0 | public/app.js:1791:42 |
| RTE-029 | L4 | 记账本 / ledger | 服务 → 记账本 | null/optional route-specific state | 0 | public/app.js:191:3 |
| RTE-030 | L4 | 好友配置预览工作台 / life-workbench | 开发预览或 role-config 的共享工作台 | {roleId: actual state.roles[].id} | 0 | public/engine-ui.js:322:9 |
| RTE-031 | L1 | 我 / me | 底部 我 | null/optional route-specific state | 0 | public/app.js:1791:125 |
| RTE-032 | L4 | 共同记忆 / memories | 好友配置 → 记忆 | {roleId: actual state.roles[].id} | 0 | public/app.js:1791:211 |
| RTE-033 | L4 | 朋友圈相册 / moment-album | 我 → 朋友圈 | {optional roleId/filter} | 0 | public/app.js:191:3 |
| RTE-034 | L4 | 朋友圈 / moments | 发现/我/朋友资料 → 朋友圈 | {optional roleId/filter} | 0 | public/app.js:191:3 |
| RTE-035 | L3 | 新的朋友 / new-friends | 通讯录 → 新的朋友 | null/optional route-specific state | 0 | public/app.js:1791:498 |
| RTE-036 | L3 | 个人信息 / profile | 我 → 个人资料卡 | null/optional route-specific state | 0 | public/app.js:1791:235 |
| RTE-037 | L3 | 个人更多资料 / profile-more | 个人信息 → 更多信息 | null/optional route-specific state | 0 | public/app.js:1791:601 |
| RTE-038 | L3 | 服务商与密钥 / providers | 模型配置 → 服务商与密钥 | null/optional route-specific state | 0 | public/engine-ui.js:16:3 |
| RTE-039 | L3 | 朋友资料 / role | 通讯录 → 好友 | {roleId: actual state.roles[].id} | 0 | public/app.js:1791:171 |
| RTE-040 | L3 | 好友配置 / role-config | 朋友资料/聊天信息 → 好友配置 | {roleId: actual state.roles[].id} | 0 | public/app.js:1791:322 |
| RTE-041 | L3 | 设定详情 / role-persona-detail | 设定仓库 → 设定卡片 | {actual item id/tag value} | 0 | public/personas.js:892:5 |
| RTE-042 | L3 | 设定仓库 / role-personas | 通讯录/发现 → 设定仓库 | {optional folderId} | 0 | public/personas.js:893:5 |
| RTE-043 | L4 | 好友参考图 / role-references | 好友配置 → 照片/参考图 | {roleId: actual state.roles[].id} | 0 | public/engine-ui.js:16:3 |
| RTE-044 | L4 | 好友提醒 / role-reminders | 好友提醒/定时提醒列表 | {roleId: actual state.roles[].id} | 0 | public/engine-ui.js:16:3 |
| RTE-045 | L4 | 好友日程 / role-schedule | 好友配置 → 日程 → 查看全天日程 | {roleId: actual state.roles[].id} | 0 | public/engine-ui.js:16:3 |
| RTE-046 | L4 | 好友表情库 / role-stickers | 好友配置 → 表情包 | {roleId: actual state.roles[].id} | 0 | public/engine-ui.js:16:3 |
| RTE-047 | L4 | 服务 / services | 我 → 服务 | null/optional route-specific state | 0 | public/app.js:191:3 |
| RTE-048 | L3 | 设置 / settings | 我 → 设置 | null/optional route-specific state | 0 | public/app.js:1791:187 |
| RTE-049 | L3 | 外观与皮肤 / skins | 我 → 设置 → 外观与皮肤 | null/optional route-specific state | 0 | public/app.js:1791:137 |
| RTE-050 | L3 | 当前状态 / status | 我 → 当前状态 | null/optional route-specific state | 0 | public/app.js:1791:634 |
| RTE-051 | L3 | 编辑状态 / status-editor | 状态 → 修改 | null/optional route-specific state | 0 | public/app.js:1791:728 |
| RTE-052 | L3 | 历史状态 / status-history | 状态 → 历史 | null/optional route-specific state | 0 | public/app.js:1791:656 |
| RTE-053 | L3 | 选择状态 / status-picker | 我 → 添加状态 | null/optional route-specific state | 0 | public/app.js:1791:693 |
| RTE-054 | L4 | 表情库 / stickers | 我 → 表情管理 | null/optional route-specific state | 0 | public/app.js:1790:5 |
| RTE-055 | L3 | 存储空间 / storage | 设置 → 存储空间 | null/optional route-specific state | 0 | src/web/app/settings-pages.js:458:3 |
| RTE-056 | L4 | 标签内朋友 / tag-contacts | 通讯录 → 标签 → 具体标签 | {actual item id/tag value} | 0 | public/app.js:1790:5 |
| RTE-057 | L3 | 音色仓库 / voice-warehouse | 我 → 音色仓库 | null/optional route-specific state | 0 | public/voice-warehouse.js:203:5 |
| RTE-058 | L4 | 钱包 / wallet | 服务 → 钱包 | null/optional route-specific state | 0 | public/app.js:191:3 |
| RTE-059 | L3 | 网页通知 / web-notifications | 设置 → 网页通知 | null/optional route-specific state | 0 | src/web/app/settings-pages.js:457:3 |
| RTE-060 | L3 | 世界书详情 / worldbook-detail | 世界书 → 书卡片 | {actual item id/tag value} | 0 | public/worldbooks.js:304:9 |
| RTE-061 | L3 | 世界书 / worldbooks | 发现 → 世界书 | null/optional route-specific state | 0 | public/worldbooks.js:303:9 |

### 有限路由与分页变体（逐项展开）

| 路由 | 真实参数/Tab/状态 | 类型 | 源码 |
| --- | --- | --- | --- |
| engine-module | outreach | visible-module | public/engine-ui.js:176:3 |
| engine-module | scheduler | visible-module | public/engine-ui.js:176:3 |
| engine-module | schedule | visible-module | public/engine-ui.js:176:3 |
| engine-module | actions | visible-module | public/engine-ui.js:176:3 |
| engine-module | voice | visible-module | public/engine-ui.js:176:3 |
| engine-module | selfie | visible-module | public/engine-ui.js:176:3 |
| engine-module | memory | visible-module | public/engine-ui.js:176:3 |
| engine-module | waiting | visible-module | public/engine-ui.js:176:3 |
| engine-module | segments | visible-module | public/engine-ui.js:176:3 |
| engine-module | life-moments | non-hub-schema-module | public/engine-ui.js:321:5 |
| engine-module | compression | non-hub-schema-module | public/engine-ui.js:321:5 |
| engine-module | caption | redirect-to-engine-home | public/engine-ui.js:321:5 |
| role-config | basic | friend-config-tab | public/life-ui.js:7:3 |
| role-config | schedule | friend-config-tab | public/life-ui.js:7:3 |
| role-config | interaction | friend-config-tab | public/life-ui.js:7:3 |
| role-config | memory | friend-config-tab | public/life-ui.js:7:3 |
| role-config | stickers | friend-config-tab | public/life-ui.js:7:3 |
| role-config | photo | friend-config-tab | public/life-ui.js:7:3 |
| role-config | wardrobe | friend-config-tab | public/life-ui.js:7:3 |
| role-config | moments | friend-config-tab | public/life-ui.js:7:3 |
| providers | chat | provider-category | public/model-settings.js:17:3 |
| providers | stt | provider-category | public/model-settings.js:17:3 |
| providers | tts | provider-category | public/model-settings.js:17:3 |
| providers | image | provider-category | public/model-settings.js:17:3 |
| providers | embedding | provider-category | public/model-settings.js:17:3 |
| providers | rerank | provider-category | public/model-settings.js:17:3 |
| role-personas | mine | persona-tab | public/personas.js:22:3 |
| role-personas | market | persona-tab | public/personas.js:22:3 |
| engine-usage | usage | usage-tab | public/usage-ui.js:16:3 |
| engine-usage | logs | usage-tab | public/usage-ui.js:16:3 |
| global/shared | select | picker-variant | public/picker-sheet.js:17:3 |
| global/shared | date | picker-variant | public/picker-sheet.js:17:3 |
| global/shared | month | picker-variant | public/picker-sheet.js:17:3 |
| global/shared | time | picker-variant | public/picker-sheet.js:17:3 |
| auth | setup | auth-gate | public/app.js:4002:3 |
| auth | login | auth-gate | public/app.js:4002:3 |
| auth | connection-error | auth-gate | public/app.js:4002:3 |

### 本轮真实夹具参数

下列 ID 只属于已隔离的合成测试数据，不能用于正式服务。复跑时应读取新夹具状态。

| 字段 | 值 |
| --- | --- |

### 路由渲染观察与静态条目分开

从本轮 [运行证据索引](RUNTIME_VERIFICATION_INDEX.md) 导入 0 个有截图场景，0 个路由/门禁条目有同名渲染观察。截图文件缺失 0 个。这里仅说明页面出现过，单个按钮、输入框或所有状态是否合格仍需逐项证据。
首次使用须知与 auth 共屏，单独渲染观察须见 [路由运行对账](ROUTE_RUNTIME_CROSSWALK.md)；Android 路径由原生宿主处理，开发预览路径在发布模式为404。

| 类型 | 原始候选数 | AST模板匹配数 |
| --- | --- | --- |
| button | 495 | 492 |
| input | 167 | 167 |
| textarea | 29 | 29 |
| select | 1 | 1 |
| details | 27 | 27 |
| dialog | 3 | 3 |
| svg | 80 | 79 |

必查标签漏配 0 个；另排除 SVG MIME 探测字符串 1 处及配对模式替换既有按钮前缀 3 处。

## 隐藏表面与特殊状态（禁止按不可见跳过）

| ID | 表面 / 路由 | 状态 | 必须跑的变体 | 说明 / 源码 |
| --- | --- | --- | --- | --- |
| HID-001 | .vg-surface / chat | DOM_CREATED_PROGRAMMATICALLY | voice, cancel, text, opening-microphone, recording, 60s-capped, stt-unavailable | 全屏录音层由createElement创建；两套皮肤均须透底可见聊天，data-mode三态必须分别实测。 public/voice-hold.js:15:5 |
| HID-002 | .voice-confirm-card / chat | IN_TEMPLATE_REGISTRY | loading, recognized-editable, error, original-audio, confirm-disabled, confirm-enabled | 转文字确认卡含独立textarea、错误和三按钮。 src/web/app/voice-session.js:298:74 |
| HID-003 | .rp-sheet .rp-voice-list / role-persona-detail | DYNAMIC_CLASS_SHEET | no-model, disabled-model, unassigned, loading, empty, error, selection, preview, same-source-switch, manual, default, save-conflict | 人设档案的「声音与模型」打开贴底音色选择窗。核对渠道提示，试听不误选，选择后回填并关闭。同渠道换音色保留来源，手填或默认清除来源，跨端冲突保留草稿。 public/personas.js:420:3；public/voice-warehouse.css:433:1 |
| HID-004 | .life-crop-dialog / profile/role-config | DOM_CREATED_PROGRAMMATICALLY | open, drag, zoom, cancel, confirm | 裁剪原生dialog由脚本创建，走openChildDialog或openModal fallback。 public/life-crop.js:107:31 |
| HID-005 | .bubble-menu / .message-selection-toolbar / chat | DOM_CREATED_PROGRAMMATICALLY | text-bubble, voice-bubble, image-bubble, dark-wallpaper, multi-select | 聊天长按气泡菜单与多选底栏；不得越出顶栏/输入栏，无错位菱形箭头，多指取消无残留。 src/web/app/chat-actions.js:734:79 |
| HID-006 | .pipi-picker-sheet / global/shared | DOM_CREATED_PROGRAMMATICALLY | select, date, month, time, nested-under-page-editor | 四类底部选择器；二级弹出时必须保留父全屏页壁纸，底边贴齐视口，320px日历格≥44×44。 public/app.js:799:39 |
| HID-007 | .life-view-dialog / .rp-replace-dialog / .schedule-wardrobe-dialog / role-config/role-personas | DIALOG_OR_MODAL | open, confirm, cancel | 居中浮窗与底部表单抽屉不冲突，遮罩清晰，按钮≥44×44。 public/life-ui.js:151:27 |
| HID-008 | .classic-entry-sheet / .chat-background-editor / .contact-remark-editor / .offline-banner / #toast / global/shared | DYNAMIC_CLASS_SHEET | bottom-anchored, light-wallpaper, dark-wallpaper, offline | 全部底部抽屉（含暂未开放说明、聊天背景、备注标签）必须贴齐视口底边（top:auto;bottom:0），严禁贴顶悬空或底边露壁纸。 public/classic-entries.js:12:10 |
| HID-009 | .rp-city-sheet / role-persona-detail | DYNAMIC_CLASS_SHEET | unset, domestic, overseas, search, custom, keyboard, dismiss | 地区抽屉用三列宫格，搜索支持城市、首字母、省份或国家。点选或按回车直接回填，遮罩和返回取消。 public/personas.js:361:3；public/personas.css:161:22 |
| HID-010 | .wb-preview-sheet / worldbooks/worldbook-detail | DYNAMIC_CLASS_SHEET | global, role, book, paused, selected, skipped, unmatched, recent, dismiss | 从顶栏测触发进入。按朋友模拟，详情仅列本书，保留真实总预算。关闭时取消待发预览。 public/worldbooks.js:340:3；public/worldbooks.css:1:36 |
| HID-011 | .wb-entry-form / .wb-writer / worldbook-detail | DYNAMIC_CLASS_SHEET | constant, keyword, chips, regex, advanced, writer, keyboard, return | 蓝灯常驻、绿灯关键词，未按回车的词也保存。全屏写返回后检查正文、字数、预算和进阶参数。 public/worldbooks.js:604:3；public/worldbooks.css:1:10 |
| HID-012 | .vw-sheet / voice-warehouse | DYNAMIC_CLASS_SHEET | add, preview, duplicate, edit, delete, favorite, return, reload | 我 → 音色仓库。核对手填音色 ID、底部提示和水滴皮肤的分组标题、卡片小字。收藏回包迟到时已删音色不重现，返回「我」并刷新后数量仍正确。 public/voice-warehouse.js:390:3；public/voice-warehouse.css:386:1 |

## 弹层调用按 API 对账

| API | 调用位置数 |
| --- | --- |
| actionSheet | 26 |
| confirmDialog | 48 |
| detailPage | 8 |
| lightbox | 2 |
| momentSelectionPage | 3 |
| openChildDialog | 4 |
| openLifeView | 7 |
| openModal | 45 |
| openNestedPage | 5 |
| openPage | 17 |
| openPhoto | 8 |
| openPickerSheet | 4 |
| toast | 285 |

## 全部弹窗、抽屉、浮层、提示调用

参数化标题保留原表达式；下方逐条列出 API 触发位置，紧接着列所有浮层模板与原生 dialog。按钮、输入、SVG 细项在各自清单用相同 DOM ID 关联。

| ID | 级别 | API / 标题 | 触发函数 / 路由候选 | 选择器 | 源码 |
| --- | --- | --- | --- | --- | --- |
| OVL-00001 | L3 | openModal / 修改密码 | password / account-security | #overlay | public/account-ui.js:17:5 |
| OVL-00002 | L3 | toast / result.message | password / account-security | #toast | public/account-ui.js:19:267 |
| OVL-00003 | L3 | confirmDialog / 退出其他设备？ | revoke / account-security | #overlay | public/account-ui.js:22:77 |
| OVL-00004 | L3 | toast / result.message | revoke / account-security | #toast | public/account-ui.js:22:350 |
| OVL-00005 | L1 | toast / 该功能需要连接服务器后使用 | blockServerOnly / auth | #toast | public/app.js:280:84 |
| OVL-00006 | L1 | toast / 有新版界面，刷新后生效 | showShellUpdateHint / global/shared | #toast | public/app.js:324:28 |
| OVL-00007 | L1 | toast / error.message | cancelChatReply / global/shared | #toast | public/app.js:450:41 |
| OVL-00008 | L1 | toast / err.message | syncVisibleChatRead / auth | #toast | public/app.js:467:67 |
| OVL-00009 | L1 | toast / 本机待发记录清理失败，请检查存储空间。 | act / auth | #toast | public/app.js:648:16 |
| OVL-00010 | L1 | toast / error.message | act / auth | #toast | public/app.js:654:171 |
| OVL-00011 | L1 | confirmDialog / 放弃这次修改？ | closeModal / auth | #overlay | public/app.js:820:7 |
| OVL-00012 | L1 | toast / err.message | openModal / auth | #toast | public/app.js:952:110 |
| OVL-00013 | L1 | openModal / title | openPage / auth | #overlay | public/app.js:973:12 |
| OVL-00014 | L1 | openPage / title | openNestedPage / global/shared | #overlay | public/app.js:976:57 |
| OVL-00015 | L1 | openPage / title | openNestedPage / global/shared | #overlay | public/app.js:977:5 |
| OVL-00016 | L1 | toast / err.message | el.onclick / global/shared | #toast | public/app.js:1073:23 |
| OVL-00017 | L1 | toast / err.message | button.onclick / global/shared | #toast | public/app.js:1139:14 |
| OVL-00018 | L1 | toast / error.message | ensureInteractionMetadata / auth | #toast | public/app.js:1148:53 |
| OVL-00019 | L1 | toast / 正在处理，请稍候 | confirmPageLeave / auth | #toast | public/app.js:1191:48 |
| OVL-00020 | L1 | confirmDialog / persona?'放弃当前修改？':'有未保存的修改' | confirmPageLeave / auth | #overlay | public/app.js:1192:5 |
| OVL-00021 | L1 | toast / 这项资料需要联网后查看；已保存的聊天和草稿仍可使用。 | showView / auth | #toast | public/app.js:1222:30 |
| OVL-00022 | L1 | toast / error.message | showView / auth | #toast | public/app.js:1223:230 |
| OVL-00023 | L1 | toast / error.message | restoreBrowserPage / global/shared | #toast | public/app.js:1690:181 |
| OVL-00024 | L1 | toast / hint | explainMissingModel / auth | #toast | public/app.js:2065:36 |
| OVL-00025 | L1 | confirmDialog / 聊天模型还没配好，TA 暂时无法回复哦 | explainMissingModel / auth | #overlay | public/app.js:2068:5 |
| OVL-00026 | L1 | openPage / 核对待发草稿 | reviewDrafts / auth | #overlay | public/app.js:2249:5 |
| OVL-00027 | L1 | toast / op==='recover'?'已恢复，请回到聊天核对后手动发送':'已放弃草稿' | button.onclick / global/shared | #toast | public/app.js:2259:60 |
| OVL-00028 | L1 | toast / error.message | button.onclick / global/shared | #toast | public/app.js:2260:59 |
| OVL-00029 | L1 | openModal / 导出聊天记录 | exportChat / auth | #overlay | public/app.js:2264:5 |
| OVL-00030 | L1 | openPage / 历史状态 | button.onclick / global/shared | #overlay | public/app.js:2872:203 |
| OVL-00031 | L1 | confirmDialog / 删除这条记忆？ | el.onclick / global/shared | #overlay | public/app.js:2877:7 |
| OVL-00032 | L1 | confirmDialog / 移除这个表情？ | el.onclick / global/shared | #overlay | public/app.js:2890:79 |
| OVL-00033 | L1 | toast / err.message | bindActionButtons / auth | #toast | public/app.js:2895:267 |
| OVL-00034 | L1 | toast / 当前为离线只读模式，联网后可编辑资料。 | handleAction / auth | #toast | public/app.js:2898:49 |
| OVL-00035 | L1 | toast / ({ 'coming-channels':'视频号内容暂未开放','coming-scan':'扫一扫暂未开放','coming-group':'群聊暂未开放','coming-camera':'拍摄暂未开放，可使用「照片」上传图片','coming-call':'音视频通话暂未开放','coming-more':'更多扩展暂未开放','coming-strong-alert':'强提醒暂未开放','coming-pay':'收付款暂未开放','coming-video':'视频通话暂未开放','coming-location':'位置暂未开放','coming-contact-card':'个人名片发送暂未开放','coming-file':'文件发送暂未开放','coming-cards':'卡券暂未开放','coming-music':'音乐暂未开放','coming-gift':'礼物暂未开放','coming-radar':'雷达加朋友暂未开放','coming-phone-contacts':'手机联系人暂未开放' })[action] \|\| '此功能暂未开放' | handleAction / auth | #toast | public/app.js:2920:108 |
| OVL-00036 | L1 | toast / error.message | handleAction / auth | #toast | public/app.js:2932:39 |
| OVL-00037 | L1 | confirmDialog / 结束状态？ | handleAction / auth | #overlay | public/app.js:2937:25 |
| OVL-00038 | L1 | confirmDialog / 加入黑名单？ | handleAction / auth | #overlay | public/app.js:2969:179 |
| OVL-00039 | L1 | confirmDialog / 删除这位联系人？ | handleAction / auth | #overlay | public/app.js:2974:32 |
| OVL-00040 | L1 | confirmDialog / 删除选中的消息？ | handleAction / auth | #overlay | public/app.js:2997:173 |
| OVL-00041 | L1 | confirmDialog / 退出登录？ | handleAction / auth | #overlay | public/app.js:3024:22 |
| OVL-00042 | L1 | toast / error.message | onError / global/shared | #toast | public/app.js:3184:70 |
| OVL-00043 | L1 | toast / error.message | withChatModel / auth | #toast | public/app.js:3310:55 |
| OVL-00044 | L1 | toast / 登录或模型尚未确认，已保留草稿。 | sendMessage / auth | #toast | public/app.js:3316:64 |
| OVL-00045 | L1 | toast / 正在发送… | sendMessage / auth | #toast | public/app.js:3338:74 |
| OVL-00046 | L1 | toast / warning | sendMessage / auth | #toast | public/app.js:3344:17 |
| OVL-00047 | L1 | toast / 登录状态尚未确认，消息仍保留在输入框。 | submitOutgoing / auth | #toast | public/app.js:3514:35 |
| OVL-00048 | L1 | toast / 其他页面正在发送这条消息。 | submitOutgoing / auth | #toast | public/app.js:3530:35 |
| OVL-00049 | L1 | toast / 无法锁定本机记录，请稍后重试。 | submitOutgoing / auth | #toast | public/app.js:3533:14 |
| OVL-00050 | L1 | toast / result.notice | submitOutgoing / auth | #toast | public/app.js:3616:51 |
| OVL-00051 | L1 | toast / err.message | submitOutgoing / auth | #toast | public/app.js:3632:56 |
| OVL-00052 | L1 | toast / 发送太快了，消息已排队，会自动重试。 | submitOutgoing / auth | #toast | public/app.js:3637:60 |
| OVL-00053 | L1 | toast / 发送未确认，消息仍保存在本机。联网后请手动重新发送。 | submitOutgoing / auth | #toast | public/app.js:3646:48 |
| OVL-00054 | L1 | toast / !record&&!previous&&!err.conflict?'本机存储不可用或空间不足，消息未发送。':err.message | submitOutgoing / auth | #toast | public/app.js:3647:14 |
| OVL-00055 | L1 | toast / 未能移除这条记录，请稍后重试。 | remove / auth | #toast | public/app.js:3666:99 |
| OVL-00056 | L1 | toast / 聊天资料已恢复，请核对后重新填写。 | send / auth | #toast | public/app.js:3677:21 |
| OVL-00057 | L1 | toast / 发送未确认，消息仍保存在本机。联网后请手动重新发送。 | retry / auth | #toast | public/app.js:3689:11 |
| OVL-00058 | L1 | openModal / 编辑未确认的消息 | edit / global/shared | #overlay | public/app.js:3698:7 |
| OVL-00059 | L1 | actionSheet / '这条消息尚未确认送达'+(item.error?' · '+item.error:'') | openFailedSend / global/shared | #overlay | public/app.js:3712:5 |
| OVL-00060 | L1 | confirmDialog / 移除这条未确认消息？ | run / auth | #overlay | public/app.js:3715:53 |
| OVL-00061 | L1 | toast / 正在发送… | sendSticker / global/shared | #toast | public/app.js:3724:64 |
| OVL-00062 | L1 | toast / 媒体已过期，请重新选图或录制语音。 | retryMessage / global/shared | #toast | public/app.js:3737:31 |
| OVL-00063 | L1 | toast / err.message | retryMessage / global/shared | #toast | public/app.js:3746:7 |
| OVL-00064 | L1 | openModal / id?'编辑记忆':'添加一条记忆' | editMemory / auth | #overlay | public/app.js:3760:5 |
| OVL-00065 | L1 | toast / 记忆已保存 | editMemory / auth | #toast | public/app.js:3763:52 |
| OVL-00066 | L1 | toast / 当前为离线只读模式，联网后可编辑联系人资料。 | roleMenu / global/shared | #toast | public/app.js:3768:49 |
| OVL-00067 | L1 | toast / error.message | roleMenu / global/shared | #toast | public/app.js:3769:219 |
| OVL-00068 | L1 | actionSheet / roleName(r) | roleMenu / global/shared | #overlay | public/app.js:3771:5 |
| OVL-00069 | L1 | confirmDialog / 删除这位联系人？ | run / auth | #overlay | public/app.js:3776:42 |
| OVL-00070 | L1 | toast / 记忆库暂时无法打开，请勿清除数据。请检查存储空间后重试。 | startSession / global/shared | #toast | public/app.js:4177:35 |
| OVL-00071 | L1 | toast / 旧版记忆库被占用，请关闭旧版本，下次启动将自动继续迁移。 | startSession / global/shared | #toast | public/app.js:4178:46 |
| OVL-00072 | L1 | toast / (status.memoryConflict?'检测到另一份记忆，当前记录已保留。':'')+'旧版记忆备份尚未完成，请关闭旧版本，下次启动将重试备份。' | startSession / global/shared | #toast | public/app.js:4179:42 |
| OVL-00073 | L1 | toast / conflict?'检测到两份不同的记忆，当前记录已保留，旧版记忆也已另存为备份。':another?'检测到另一份旧版记忆，已另存为备份。':'旧版记忆已另存为备份。' | startSession / global/shared | #toast | public/app.js:4185:11 |
| OVL-00074 | L1 | toast / 正在保存，请完成后再打开消息 | openIncomingChat / global/shared | #toast | public/app.js:4201:188 |
| OVL-00075 | L1 | toast / 请先完成或取消录音，再打开消息 | openIncomingChat / global/shared | #toast | public/app.js:4202:41 |
| OVL-00076 | L1 | toast / 请完成当前操作后再打开消息 | openIncomingChat / global/shared | #toast | public/app.js:4204:62 |
| OVL-00077 | L1 | confirmDialog / 有未保存的修改 | openIncomingChat / global/shared | #overlay | public/app.js:4228:7 |
| OVL-00078 | L1 | confirmDialog / 清空聊天记录？ | confirmClearConversation / auth | #overlay | public/app.js:4729:5 |
| OVL-00079 | L1 | openNestedPage / title | sheet / global/shared | #overlay | public/classic-entries.js:9:17 |
| OVL-00080 | L1 | openModal / title | sheet / global/shared | #overlay | public/classic-entries.js:10:10 |
| OVL-00081 | L3 | toast / error.message | task / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:130:68 |
| OVL-00082 | L3 | toast / 设置已保存 | form.onsubmit / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:617:11 |
| OVL-00083 | L3 | toast / 设置已保存 | form.onsubmit / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:673:11 |
| OVL-00084 | L3 | openPage / id?'服务商':'添加其他服务商' | editSource / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #overlay | public/engine-ui.js:944:5 |
| OVL-00085 | L3 | toast / 服务商已保存，可获取模型 | editSource / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:944:864 |
| OVL-00086 | L3 | toast / 模型已保存 | editModel / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1031:37 |
| OVL-00087 | L3 | toast / info.warning | refreshMetadata / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1080:25 |
| OVL-00088 | L3 | toast / 设置已保存 | form.onsubmit / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1131:11 |
| OVL-00089 | L3 | toast / 设置已保存 | moduleForm.onsubmit / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1228:22 |
| OVL-00090 | L3 | confirmDialog / 移除这张表情？ | control.onclick / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #overlay | public/engine-ui.js:1257:7 |
| OVL-00091 | L3 | toast / action==='remove'?'已移除参考图':action==='primary'?'已设为主图':'参考图已上传' | updateReference / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1304:9 |
| OVL-00092 | L3 | confirmDialog / 移除这张参考图？ | remove / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #overlay | public/engine-ui.js:1324:24 |
| OVL-00093 | L3 | actionSheet / (key==='faceReferences'?'脸部参考图':'全身身材图')+' · 第'+(Number(index)+1)+'张' | btn.onclick / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #overlay | public/engine-ui.js:1331:9 |
| OVL-00094 | L3 | actionSheet / 选择月份 | moreMonths.onclick / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #overlay | public/engine-ui.js:1358:9 |
| OVL-00095 | L3 | toast / 已恢复到当前记忆 | btn.onclick / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1366:64 |
| OVL-00096 | L3 | openModal / 编辑记忆 | btn.onclick / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #overlay | public/engine-ui.js:1383:7 |
| OVL-00097 | L3 | toast / 记忆已更新 | btn.onclick / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1386:83 |
| OVL-00098 | L3 | confirmDialog / 删除这条记忆？ | btn.onclick / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #overlay | public/engine-ui.js:1389:76 |
| OVL-00099 | L3 | actionSheet / 记忆管理 | manage.onclick / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #overlay | public/engine-ui.js:1434:34 |
| OVL-00100 | L3 | toast / ˋ已成功导入 ${res.result.importedCount} 条记忆ˋ+(res.result.skippedDuplicateCount?ˋ（跳过重复 ${res.result.skippedDuplicateCount} 条）ˋ:'') | impForm.onsubmit / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1524:7 |
| OVL-00101 | L3 | openPage / 我的表情包库 | addRoleStickers / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #overlay | public/engine-ui.js:1530:5 |
| OVL-00102 | L3 | toast / res.added?.length?ˋ已提炼 ${res.added.length} 条新记忆ˋ:'暂未发现新的重要记忆' | action / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1570:166 |
| OVL-00103 | L3 | toast / res.archivedCount?(decayOn?ˋ已合并整理 ${res.archivedCount} 条重复或久未提及的小事ˋ:ˋ已合并去重 ${res.archivedCount} 条重复记忆ˋ):'当前记忆库已经很整洁了' | action / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1576:7 |
| OVL-00104 | L3 | openModal / 添加记忆 | action / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #overlay | public/engine-ui.js:1581:7 |
| OVL-00105 | L3 | toast / res.card.locked?'已保存并锁定记忆':'记忆已保存' | action / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1585:83 |
| OVL-00106 | L3 | toast / count?'已开始下载 '+count+' 条记忆':'记忆备份已开始下载' | action / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #toast | public/engine-ui.js:1596:53 |
| OVL-00107 | L3 | actionSheet / 选择时区 | pickTimezone / engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories | #overlay | public/engine-ui.js:1603:5 |
| OVL-00108 | L3 | openPage / title | page / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:31:49 |
| OVL-00109 | L4 | toast / text \|\| '此功能暂未开放' | unavailable / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:50:31 |
| OVL-00110 | L4 | toast / error.message \|\| '操作失败，请稍后重试' | run / moments, ledger, favorites, moment-album | #toast | public/features.js:70:50 |
| OVL-00111 | L3 | confirmDialog / title | confirmDelete / moments, ledger, favorites, moment-album | #overlay | public/features.js:77:35 |
| OVL-00112 | L3 | openModal / title | confirmDelete / moments, ledger, favorites, moment-album | #overlay | public/features.js:78:5 |
| OVL-00113 | L3 | openPhoto / images[index] | bindAlbumPhotos / moments, moment-album, ledger, wallet, favorites, services | .lightbox | public/features.js:133:26 |
| OVL-00114 | L3 | detailPage / 搜索朋友圈 | searchOwnMoments / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:182:5 |
| OVL-00115 | L3 | actionSheet /  | openMomentCamera / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:364:5 |
| OVL-00116 | L3 | openNestedPage / title | momentSelectionPage / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:401:5 |
| OVL-00117 | L3 | momentSelectionPage / 选择标签 | pickMomentTags / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:421:18 |
| OVL-00118 | L4 | toast / 每次最多选择 200 位朋友 | pickMomentTags / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:433:30 |
| OVL-00119 | L3 | momentSelectionPage / title | pickMomentFriends / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:440:18 |
| OVL-00120 | L4 | toast / 每次最多选择 200 位朋友 | pickMomentFriends / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:447:74 |
| OVL-00121 | L3 | momentSelectionPage / 谁可以看 | pickMomentPrivacy / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:463:18 |
| OVL-00122 | L3 | openModal / privatePost ? '私密发表' : '发表朋友圈' | composeMoment / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:510:5 |
| OVL-00123 | L3 | openPhoto / images[index] | drawImages / moments, ledger, favorites, moment-album | .lightbox | public/features.js:536:110 |
| OVL-00124 | L4 | toast / 已移除不在可见范围内的提醒朋友 | composeMoment / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:571:39 |
| OVL-00125 | L4 | toast / 请先在“通讯录 → 新的朋友”添加朋友 | generateMoment / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:579:33 |
| OVL-00126 | L3 | openModal / 邀请角色发动态 | generateMoment / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:581:5 |
| OVL-00127 | L4 | toast / 已邀请，生成后会出现在朋友圈 | generateMoment / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:585:7 |
| OVL-00128 | L3 | detailPage / 朋友圈管理 | manageMoments / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:591:5 |
| OVL-00129 | L4 | toast / 正在保存朋友圈封面，请稍候 | chooseOwnCover / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:603:46 |
| OVL-00130 | L3 | detailPage / 朋友圈封面 | previewCover / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:609:5 |
| OVL-00131 | L3 | openPhoto / cover | updatePreview / moments, moment-album, ledger, wallet, favorites, services | .lightbox | public/features.js:618:47 |
| OVL-00132 | L4 | toast / 朋友圈封面已更换 | applyFile / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:634:9 |
| OVL-00133 | L4 | toast / 正在保存朋友圈封面，请稍候 | change.onclick / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:641:51 |
| OVL-00134 | L4 | toast / 这条朋友圈已无法查看 | momentDetail / moments, ledger, favorites, moment-album | #toast | public/features.js:654:47 |
| OVL-00135 | L3 | detailPage / 消息 | momentNotifications / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:706:5 |
| OVL-00136 | L4 | toast / warning | saveDrafts / moments, ledger, favorites, moment-album | #toast | public/features.js:768:9 |
| OVL-00137 | L4 | toast / 这条评论已删除，无法回复 | commentMoment / moments, ledger, favorites, moment-album | #toast | public/features.js:806:35 |
| OVL-00138 | L3 | actionSheet /  | bindMoments / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:991:45 |
| OVL-00139 | L3 | openPhoto / images[index] | bindMomentCards / moments, ledger, favorites, moment-album | .lightbox | public/features.js:1089:201 |
| OVL-00140 | L3 | actionSheet /  | bindMomentComments / moments, ledger, favorites, moment-album | #overlay | public/features.js:1094:57 |
| OVL-00141 | L3 | openModal / id ? '编辑账目' : '记一笔' | editLedger / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:1127:5 |
| OVL-00142 | L3 | openModal / 拍照记账 | recognizeLedger / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:1133:5 |
| OVL-00143 | L4 | toast / ˋ已确认 ${drafts.filter(item => item._saved).length} 笔账目ˋ | recognizeLedger / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:1152:64 |
| OVL-00144 | L3 | detailPage / 零钱 | walletBalance / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:1256:5 |
| OVL-00145 | L3 | detailPage / 零钱明细 | walletBills / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:1289:5 |
| OVL-00146 | L3 | confirmDialog / redpacket?'退还红包？':'退还转账？' | bindWalletTransaction / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:1326:50 |
| OVL-00147 | L4 | toast / 这笔交易记录不存在 | walletTransaction / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:1333:58 |
| OVL-00148 | L3 | detailPage / redpacket ? '红包详情' : '转账详情' | walletTransaction / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:1345:5 |
| OVL-00149 | L4 | toast / 先去通讯录添加一个角色 | walletTransfer / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:1356:33 |
| OVL-00150 | L3 | detailPage / 选择朋友 | walletTransfer / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:1360:7 |
| OVL-00151 | L3 | openPage / isRedpacket ? '发红包' : '转账' | walletTransfer / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:1383:5 |
| OVL-00152 | L3 | openChildDialog / noteDialog | walletTransfer / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:1420:13 |
| OVL-00153 | L4 | toast / 祝福语最多100字 | walletTransfer / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:1522:46 |
| OVL-00154 | L3 | openPhoto / images[index] | bindFavoriteMedia / moments, ledger, favorites, moment-album | .lightbox | public/features.js:1652:382 |
| OVL-00155 | L4 | toast / 这条收藏已删除 | favoriteDetail / moments, ledger, favorites, moment-album | #toast | public/features.js:1656:23 |
| OVL-00156 | L3 | actionSheet /  | button.onclick / moments, moment-album, ledger, wallet, favorites, services | #overlay | public/features.js:1675:7 |
| OVL-00157 | L4 | toast / 原消息已删除，收藏内容仍然保留 | run / moments, ledger, favorites, moment-album | #toast | public/features.js:1676:165 |
| OVL-00158 | L3 | openPhoto / images[index] | drawImages / moments, ledger, favorites, moment-album | .lightbox | public/features.js:1715:108 |
| OVL-00159 | L4 | toast / 每次最多选择 100 条 | toggle / moments, ledger, favorites, moment-album | #toast | public/features.js:1787:147 |
| OVL-00160 | L4 | toast / 每次最多选择 100 条，请缩小筛选范围 | bindFavorites / moments, moment-album, ledger, wallet, favorites, services | #toast | public/features.js:1792:68 |
| OVL-00161 | L3 | actionSheet /  | menu / moments, ledger, favorites, moment-album | #overlay | public/features.js:1810:133 |
| OVL-00162 | L3 | toast / error.message \|\| '图片处理失败' | confirmBtn.onclick / profile, role-config | #toast | public/life-crop.js:359:11 |
| OVL-00163 | L3 | toast / error.message \|\| '图片读取失败' | originalBtn.onclick / profile, role-config | #toast | public/life-crop.js:373:13 |
| OVL-00164 | L3 | openChildDialog / dialog | pick / profile, role-config | #overlay | public/life-crop.js:479:14 |
| OVL-00165 | L3 | openModal / cfg.title | pick / profile, role-config | #overlay | public/life-crop.js:481:9 |
| OVL-00166 | L3 | openModal / title | openLifeView / role-config, life-workbench | #overlay | public/life-ui.js:148:5 |
| OVL-00167 | L3 | openLifeView / 全天日程 | show / role-config, life-workbench | #overlay | public/life-ui.js:171:20 |
| OVL-00168 | L3 | openLifeView / 选择月份 | monthPicker / role-config, life-workbench | #overlay | public/life-ui.js:270:18 |
| OVL-00169 | L3 | openLifeView / albumDate(day)+' · '+count+' 张' | openAlbumDay / role-config, life-workbench | #overlay | public/life-ui.js:346:18 |
| OVL-00170 | L3 | openPhoto / images[index] | body.onclick / role-config, life-workbench | .lightbox | public/life-ui.js:370:19 |
| OVL-00171 | L3 | toast / error.message | refresh / role-config, life-workbench | #toast | public/life-ui.js:577:46 |
| OVL-00172 | L3 | toast / error.message | perform / role-config, life-workbench | #toast | public/life-ui.js:647:41 |
| OVL-00173 | L3 | toast / 正在保存，请稍候 | perform / role-config, life-workbench | #toast | public/life-ui.js:658:39 |
| OVL-00174 | L3 | toast / 正在保存，请稍候 | perform / role-config, life-workbench | #toast | public/life-ui.js:660:21 |
| OVL-00175 | L3 | confirmDialog / restore?'恢复生活档案？':'生成生活档案？' | perform / role-config, life-workbench | #overlay | public/life-ui.js:664:7 |
| OVL-00176 | L3 | toast / restore?'生活档案已恢复':'生活档案已生成' | perform / role-config, life-workbench | #toast | public/life-ui.js:670:11 |
| OVL-00177 | L3 | openLifeView / outfitLabel(outfitType) | perform / role-config, life-workbench | #overlay | public/life-ui.js:678:7 |
| OVL-00178 | L3 | openLifeView / 筛选季节 | perform / role-config, life-workbench | #overlay | public/life-ui.js:694:20 |
| OVL-00179 | L3 | openLifeView / 跳转页码 | perform / role-config, life-workbench | #overlay | public/life-ui.js:706:20 |
| OVL-00180 | L3 | toast / ˋ已导入 ${result.added} 套${result.duplicates?ˋ，跳过 ${result.duplicates} 张重复图片ˋ:''}ˋ | perform / role-config, life-workbench | #toast | public/life-ui.js:722:11 |
| OVL-00181 | L3 | actionSheet /  | perform / role-config, life-workbench | #overlay | public/life-ui.js:734:7 |
| OVL-00182 | L3 | confirmDialog / 移除这套穿搭？ | run / role-config, life-workbench | #overlay | public/life-ui.js:734:61 |
| OVL-00183 | L3 | toast / 已移除穿搭 | run / role-config, life-workbench | #toast | public/life-ui.js:739:9 |
| OVL-00184 | L3 | toast / ui.notice | perform / role-config, life-workbench | #toast | public/life-ui.js:771:20 |
| OVL-00185 | L3 | toast / error.message | perform / role-config, life-workbench | #toast | public/life-ui.js:772:42 |
| OVL-00186 | L3 | openLifeView / 表情预览 | showLibrary / role-config, life-workbench | #overlay | public/life-ui.js:789:61 |
| OVL-00187 | L3 | toast / error.message | input.onchange / role-config, life-workbench | #toast | public/life-ui.js:832:22 |
| OVL-00188 | L3 | openPhoto / images[index] | button.onclick / role-config, life-workbench | .lightbox | public/life-ui.js:894:11 |
| OVL-00189 | L1 | toast / ˋ消息快到上限了（${count}/50000），可以清空一些不需要的聊天记录ˋ | check / global/shared | #toast | public/message-limit.js:12:99 |
| OVL-00190 | L3 | toast / status.hint | finishChatSelection / engine-home, providers | #toast | public/model-settings.js:12:23 |
| OVL-00191 | L3 | toast / 主模型已在别处更改，请重新确认。 | finishChatSelection / engine-home, providers | #toast | public/model-settings.js:13:30 |
| OVL-00192 | L3 | toast / 已设为聊天主模型，现在可以去聊天啦 | finishChatSelection / engine-home, providers | #toast | public/model-settings.js:14:5 |
| OVL-00193 | L3 | toast / error.message | run / engine-home, providers | #toast | public/model-settings.js:103:59 |
| OVL-00194 | L3 | actionSheet / ˋ「${names.join('、')}」的密钥已在其他窗口修改。本次修改尚未保存。ˋ | confirmKeyChange / engine-home, providers | #overlay | public/model-settings.js:110:5 |
| OVL-00195 | L3 | openModal / title | sheet / engine-home, providers | #overlay | public/model-settings.js:116:5 |
| OVL-00196 | L3 | actionSheet / name | button.onclick / engine-home, providers | #overlay | public/model-settings.js:564:7 |
| OVL-00197 | L3 | confirmDialog / 删除服务商？ | removeSource / engine-home, providers | #overlay | public/model-settings.js:605:5 |
| OVL-00198 | L3 | toast / 服务商已删除 | removeSource / engine-home, providers | #toast | public/model-settings.js:618:7 |
| OVL-00199 | L3 | toast / error.message | testCardModel / engine-home, providers | #toast | public/model-settings.js:639:58 |
| OVL-00200 | L3 | confirmDialog / 确认真实生图测试？ | runBtn.onclick / engine-home, providers | #overlay | public/model-settings.js:777:9 |
| OVL-00201 | L3 | confirmDialog / 放弃本次修改？ | discard.onclick / engine-home, providers | #overlay | public/model-settings.js:844:25 |
| OVL-00202 | L3 | confirmDialog / 移除模型？ | body.onclick / engine-home, providers | #overlay | public/model-settings.js:986:7 |
| OVL-00203 | L3 | toast / 已取消图片转述绑定 | persist / engine-home, providers | #toast | public/model-settings.js:1022:9 |
| OVL-00204 | L3 | toast / source.key?'密钥已保存':'已保存' | persist / engine-home, providers | #toast | public/model-settings.js:1024:35 |
| OVL-00205 | L3 | toast / 已入库首个对话模型，可前往「发现 → 模型配置」设为聊天主模型 | saveModel / engine-home, providers | #toast | public/model-settings.js:1142:13 |
| OVL-00206 | L3 | toast / 设置已保存 | saveCompression / engine-home, providers | #toast | public/model-settings.js:1314:176 |
| OVL-00207 | L3 | toast / 最多选择 20 个回退模型 | input.onchange / engine-home, providers | #toast | public/model-settings.js:1350:153 |
| OVL-00208 | L3 | toast / '已切换为'+preset.title | btn.onclick / engine-home, providers | #toast | public/model-settings.js:1376:83 |
| OVL-00209 | L3 | toast / 转述要求已保存 | form.onsubmit / engine-home, providers | #toast | public/model-settings.js:1412:11 |
| OVL-00210 | L3 | actionSheet / '密钥已保存，对话尚未验证。请稍后重新填写对话密钥再试。'+extra | editRelay / engine-home, providers | #overlay | public/model-settings.js:1491:9 |
| OVL-00211 | L3 | toast / '已帮你选好 '+chatStatus().model.model+extra | editRelay / engine-home, providers | #toast | public/model-settings.js:1517:11 |
| OVL-00212 | L3 | toast / '密钥已保存。请到「发现 → 模型配置」选择聊天主模型。'+extra | editRelay / engine-home, providers | #toast | public/model-settings.js:1521:11 |
| OVL-00213 | L3 | toast / extra?'密钥已保存。'+extra:'密钥已保存并完成用途核验' | editRelay / engine-home, providers | #toast | public/model-settings.js:1523:11 |
| OVL-00214 | L3 | toast / '已帮你选好 '+chatStatus().model.model+extra | editRelay / engine-home, providers | #toast | public/model-settings.js:1531:9 |
| OVL-00215 | L3 | toast / '密钥已保存。请到「发现 → 模型配置」选择聊天主模型。'+extra | editRelay / engine-home, providers | #toast | public/model-settings.js:1536:9 |
| OVL-00216 | L3 | toast / extra?'密钥已保存。'+extra:'密钥已保存' | editRelay / engine-home, providers | #toast | public/model-settings.js:1538:7 |
| OVL-00217 | L3 | toast / error.message | leaveSource / engine-home, providers | #toast | public/model-settings.js:1585:60 |
| OVL-00218 | L3 | confirmDialog / 有未保存的修改 | leaveSource / engine-home, providers | #overlay | public/model-settings.js:1589:5 |
| OVL-00219 | L3 | toast / error.message | loadPreview / role-personas, role-persona-detail | #toast | public/personas.js:100:7 |
| OVL-00220 | L3 | toast / ˋ已导入「${item.name}」到「我的设定」ˋ | importBuiltin / role-personas, role-persona-detail | #toast | public/personas.js:130:7 |
| OVL-00221 | L3 | toast / error.message | importBuiltin / role-personas, role-persona-detail | #toast | public/personas.js:132:30 |
| OVL-00222 | L3 | toast / 这份人设已删除 | openEditor / role-personas, role-persona-detail | #toast | public/personas.js:196:25 |
| OVL-00223 | L3 | openModal / title | sheet / role-personas, role-persona-detail | #overlay | public/personas.js:265:5 |
| OVL-00224 | L3 | openModal / 选择音色 | chooseVoice / role-personas, role-persona-detail | #overlay | public/personas.js:446:5 |
| OVL-00225 | L3 | toast / msg | btn.onclick / role-personas, role-persona-detail | #toast | public/personas.js:655:76 |
| OVL-00226 | L3 | toast / error.message | chooseFile / role-personas, role-persona-detail | #toast | public/personas.js:708:71 |
| OVL-00227 | L3 | actionSheet / 更换头像 | avatarMenu / role-personas, role-persona-detail | #overlay | public/personas.js:732:5 |
| OVL-00228 | L3 | openPage / 核心人设 | writePrompt / role-personas, role-persona-detail | #overlay | public/personas.js:766:5 |
| OVL-00229 | L3 | confirmDialog / 替换核心人设？ | upload.onclick / role-personas, role-persona-detail | #overlay | public/personas.js:791:7 |
| OVL-00230 | L3 | toast / 这份人设已删除 | createFriend / role-personas, role-persona-detail | #toast | public/personas.js:797:21 |
| OVL-00231 | L3 | confirmDialog / '已创建好友「'+item.name+'」' | createFriend / role-personas, role-persona-detail | #overlay | public/personas.js:816:7 |
| OVL-00232 | L3 | toast / error.message | createFriend / role-personas, role-persona-detail | #toast | public/personas.js:818:19 |
| OVL-00233 | L3 | openPickerSheet / 导入人设卡 | pickForFriend / role-personas, role-persona-detail | .picker-sheet | public/personas.js:824:5 |
| OVL-00234 | L3 | toast / 这份人设已删除 | el.onclick / role-personas, role-persona-detail | #toast | public/personas.js:831:29 |
| OVL-00235 | L3 | toast / 请先填写名字 | saveEditor / role-personas, role-persona-detail | #toast | public/personas.js:858:30 |
| OVL-00236 | L3 | toast / 请先填写核心人设 | saveEditor / role-personas, role-persona-detail | #toast | public/personas.js:859:32 |
| OVL-00237 | L3 | toast / 人设已保存 | save / role-personas, role-persona-detail | #toast | public/personas.js:883:14 |
| OVL-00238 | L3 | toast / error.message | save / role-personas, role-persona-detail | #toast | public/personas.js:884:21 |
| OVL-00239 | L3 | toast / 暂时无法获取本机设备码，请重试 | openMarketActivation / role-personas, role-persona-detail | #toast | public/personas.js:983:25 |
| OVL-00240 | L3 | openModal / ˋ激活「${item.name}」ˋ | openMarketActivation / role-personas, role-persona-detail | #overlay | public/personas.js:985:5 |
| OVL-00241 | L3 | toast / ˋ「${item.name}」已激活并加入设定仓库ˋ | openMarketActivation / role-personas, role-persona-detail | #toast | public/personas.js:1002:7 |
| OVL-00242 | L3 | toast / 已复制 | copyBtn.onclick / role-personas, role-persona-detail | #toast | public/personas.js:1008:80 |
| OVL-00243 | L3 | actionSheet / 新建 | el.onclick / role-personas, role-persona-detail | #overlay | public/personas.js:1060:28 |
| OVL-00244 | L3 | actionSheet / item.name | menu / role-personas, role-persona-detail | #overlay | public/personas.js:1080:5 |
| OVL-00245 | L3 | confirmDialog / 删除这份设定？ | run / role-personas, role-persona-detail | #overlay | public/personas.js:1080:134 |
| OVL-00246 | L3 | openModal / id?'编辑设定':'新建设定' | edit / role-personas, role-persona-detail | #overlay | public/personas.js:1089:5 |
| OVL-00247 | L3 | toast / 设定已保存 | edit / role-personas, role-persona-detail | #toast | public/personas.js:1092:129 |
| OVL-00248 | L3 | confirmDialog / 放弃本次修改？ | edit / role-personas, role-persona-detail | #overlay | public/personas.js:1093:133 |
| OVL-00249 | L3 | openChildDialog / dialog | file.onchange / role-personas, role-persona-detail | #overlay | public/personas.js:1114:15 |
| OVL-00250 | L3 | actionSheet / folder.name | folderMenu / role-personas, role-persona-detail | #overlay | public/personas.js:1131:5 |
| OVL-00251 | L3 | confirmDialog / 删除这个文件夹？ | run / role-personas, role-persona-detail | #overlay | public/personas.js:1131:69 |
| OVL-00252 | L3 | openModal / 绑定好友 | bindFriends / role-personas, role-persona-detail | #overlay | public/personas.js:1157:5 |
| OVL-00253 | L3 | openModal / 角色人设 | editRolePrompt / role-personas, role-persona-detail | #overlay | public/personas.js:1164:5 |
| OVL-00254 | L3 | toast / 角色人设已保存 | editRolePrompt / role-personas, role-persona-detail | #toast | public/personas.js:1167:7 |
| OVL-00255 | L1 | openPickerSheet / title | open / global/shared | .picker-sheet | public/picker-sheet.js:49:7 |
| OVL-00256 | L1 | openPickerSheet / title | openCalendar / global/shared | .picker-sheet | public/picker-sheet.js:66:5 |
| OVL-00257 | L1 | openPickerSheet / title | openTime / global/shared | .picker-sheet | public/picker-sheet.js:90:5 |
| OVL-00258 | L3 | openModal / title | openEditor / role-reminders, engine-module:scheduler | #overlay | public/reminder-ui.js:196:5 |
| OVL-00259 | L3 | toast / result.job===null?'这条提醒已删除':job?'提醒已更新':'提醒已创建' | openEditor / role-reminders, engine-module:scheduler | #toast | public/reminder-ui.js:205:63 |
| OVL-00260 | L3 | confirmDialog / 删除这个提醒？ | button.onclick / role-reminders, engine-module:scheduler | #overlay | public/reminder-ui.js:234:11 |
| OVL-00261 | L3 | openChildDialog / dialog | openWardrobeModal / role-config:schedule, role-schedule | #overlay | public/schedule-ui.js:77:9 |
| OVL-00262 | L3 | toast / 穿搭已保存 | editWardrobe / role-config:schedule, role-schedule | #toast | public/schedule-ui.js:103:7 |
| OVL-00263 | L3 | openPage / (item.id?'编辑':'新增')+(isPromise?'约定':'我的事项') | editMatter / role-config:schedule, role-schedule | #overlay | public/schedule-ui.js:153:5 |
| OVL-00264 | L3 | toast / 已保存 | editMatter / role-config:schedule, role-schedule | #toast | public/schedule-ui.js:156:23 |
| OVL-00265 | L3 | openPage / event.id?'编辑长期事件':'新增长期事件' | editEvent / role-config:schedule, role-schedule | #overlay | public/schedule-ui.js:161:5 |
| OVL-00266 | L3 | toast / 长期事件已保存 | editEvent / role-config:schedule, role-schedule | #toast | public/schedule-ui.js:163:23 |
| OVL-00267 | L3 | openPage / u.view.plan?'重写未来安排':'生成今日日程' | generate / role-config:schedule, role-schedule | #overlay | public/schedule-ui.js:166:109 |
| OVL-00268 | L3 | toast / u.view.plan?'日程已更新':'日程已生成' | generate / role-config:schedule, role-schedule | #toast | public/schedule-ui.js:166:538 |
| OVL-00269 | L3 | toast / e.message | run / role-config:schedule, role-schedule | #toast | public/schedule-ui.js:167:466 |
| OVL-00270 | L3 | confirmDialog / 恢复生活档案？ | b.onclick / role-config:schedule, role-schedule | #overlay | public/schedule-ui.js:167:1390 |
| OVL-00271 | L3 | toast / 生活档案已恢复 | b.onclick / role-config:schedule, role-schedule | #toast | public/schedule-ui.js:167:1498 |
| OVL-00272 | L3 | confirmDialog / 生成生活档案？ | b.onclick / role-config:schedule, role-schedule | #overlay | public/schedule-ui.js:167:1561 |
| OVL-00273 | L3 | toast / 生活档案已生成 | b.onclick / role-config:schedule, role-schedule | #toast | public/schedule-ui.js:167:1665 |
| OVL-00274 | L3 | confirmDialog / 删除这套穿搭？ | b.onclick / role-config:schedule, role-schedule | #overlay | public/schedule-ui.js:167:1747 |
| OVL-00275 | L3 | toast / a==='collect'?'已收藏到衣柜':'已更新' | b.onclick / role-config:schedule, role-schedule | #toast | public/schedule-ui.js:167:1972 |
| OVL-00276 | L3 | toast / 生活档案已保存 | profile.onsubmit / role-config:schedule, role-schedule | #toast | public/schedule-ui.js:176:241 |
| OVL-00277 | L3 | toast / 此好友设置已保存 | settings.onsubmit / role-config:schedule, role-schedule | #toast | public/schedule-ui.js:176:691 |
| OVL-00278 | L3 | openPage / 表情含义 | openDetail / stickers, role-stickers | #overlay | public/stickers.js:13:5 |
| OVL-00279 | L4 | toast / 动图读取失败，可手动填写含义 | analyze / stickers, role-stickers | #toast | public/stickers.js:58:63 |
| OVL-00280 | L4 | toast / 请先配置图片转述模型，或手动标注表情含义 | complete.onclick / stickers, role-stickers | #toast | public/stickers.js:74:11 |
| OVL-00281 | L4 | toast / error.message | complete.onclick / stickers, role-stickers | #toast | public/stickers.js:76:21 |
| OVL-00282 | L3 | toast / 保存时长已更新 | accept / storage | #toast | public/storage-ui.js:43:150 |
| OVL-00283 | L3 | openModal / 确认缩短保存时长 | confirm / storage | #overlay | public/storage-ui.js:47:5 |
| OVL-00284 | L3 | confirmDialog / 清理本机缓存？ | clearNativeCache / storage | #overlay | public/storage-ui.js:60:31 |
| OVL-00285 | L3 | confirmDialog / '更新到 v' + version + '？' | installButton.onclick / about, settings | #overlay | public/updates.js:212:7 |
| OVL-00286 | L4 | toast / error.message | load / engine-usage | #toast | public/usage-ui.js:41:62 |
| OVL-00287 | L4 | toast / message | copyCheckup / engine-usage | #toast | public/usage-ui.js:149:33 |
| OVL-00288 | L3 | openModal / title | sheet / engine-usage | #overlay | public/usage-ui.js:186:5 |
| OVL-00289 | L3 | actionSheet / 记录状态 | pickStatus / engine-usage | #overlay | public/usage-ui.js:216:25 |
| OVL-00290 | L3 | actionSheet / 调用用途 | pickPurpose / engine-usage | #overlay | public/usage-ui.js:217:26 |
| OVL-00291 | L3 | actionSheet / 统计时间 | button.onclick / engine-usage | #overlay | public/usage-ui.js:224:48 |
| OVL-00292 | L3 | toast / data.error | loadWarehouse / voice-warehouse | #toast | public/voice-warehouse.js:273:19 |
| OVL-00293 | L3 | toast / 试听音频播放失败 | togglePreview / voice-warehouse | #toast | public/voice-warehouse.js:313:9 |
| OVL-00294 | L3 | toast / 浏览器未能播放音频，请再点一次试听 | togglePreview / voice-warehouse | #toast | public/voice-warehouse.js:321:11 |
| OVL-00295 | L3 | toast / (err && err.message) \|\| '试听失败' | togglePreview / voice-warehouse | #toast | public/voice-warehouse.js:328:7 |
| OVL-00296 | L3 | toast / nextFav ? '已收藏「' + item.name + '」' : '已取消收藏' | toggleFavorite / voice-warehouse | #toast | public/voice-warehouse.js:355:7 |
| OVL-00297 | L3 | toast / (err && err.message) \|\| '操作失败' | toggleFavorite / voice-warehouse | #toast | public/voice-warehouse.js:358:7 |
| OVL-00298 | L3 | confirmDialog / '删除音色「' + item.name + '」？' | confirmDelete / voice-warehouse | #overlay | public/voice-warehouse.js:368:5 |
| OVL-00299 | L3 | toast / '已删除「' + item.name + '」' | confirmDelete / voice-warehouse | #toast | public/voice-warehouse.js:376:11 |
| OVL-00300 | L3 | openModal / 添加音色 | openAddSheet / voice-warehouse | #overlay | public/voice-warehouse.js:413:7 |
| OVL-00301 | L3 | openModal / 添加音色 | openAddSheet / voice-warehouse | #overlay | public/voice-warehouse.js:464:5 |
| OVL-00302 | L3 | toast / 已存入音色仓库 | saveBtn.onclick / voice-warehouse | #toast | public/voice-warehouse.js:801:9 |
| OVL-00303 | L3 | toast / (err && err.message) \|\| '保存失败' | saveBtn.onclick / voice-warehouse | #toast | public/voice-warehouse.js:804:14 |
| OVL-00304 | L3 | openModal / 编辑音色 | openEditSheet / voice-warehouse | #overlay | public/voice-warehouse.js:833:5 |
| OVL-00305 | L3 | toast / 已保存修改 | openEditSheet / voice-warehouse | #toast | public/voice-warehouse.js:843:7 |
| OVL-00306 | L3 | openModal / 批量导入穿搭 | open / role-config:wardrobe | #overlay | public/wardrobe-import.js:66:5 |
| OVL-00307 | L3 | openModal / 试聊触发预览 | openTester / worldbooks, worldbook-detail | #overlay | public/worldbooks.js:342:5 |
| OVL-00308 | L3 | openModal / 世界书设置 | openGlobalSettings / worldbooks, worldbook-detail | #overlay | public/worldbooks.js:405:5 |
| OVL-00309 | L3 | toast / 世界书设置已保存 | openGlobalSettings / worldbooks, worldbook-detail | #toast | public/worldbooks.js:419:7 |
| OVL-00310 | L3 | toast / 这本世界书已删除 | openBookModal / worldbooks, worldbook-detail | #toast | public/worldbooks.js:480:36 |
| OVL-00311 | L3 | openModal / existing ? '编辑世界书' : '新建世界书' | openBookModal / worldbooks, worldbook-detail | #overlay | public/worldbooks.js:518:5 |
| OVL-00312 | L3 | toast / 世界书已创建，现在可以添加词条 | openBookModal / worldbooks, worldbook-detail | #toast | public/worldbooks.js:553:11 |
| OVL-00313 | L3 | toast / existing ? '已保存修改' : '世界书已创建' | openBookModal / worldbooks, worldbook-detail | #toast | public/worldbooks.js:558:7 |
| OVL-00314 | L3 | openNestedPage / 设定内容 | openWriter / worldbooks, worldbook-detail | #overlay | public/worldbooks.js:583:5 |
| OVL-00315 | L3 | toast / 这条词条已删除 | openEntryModal / worldbooks, worldbook-detail | #toast | public/worldbooks.js:608:35 |
| OVL-00316 | L3 | openModal / existing ? '编辑词条' : '添加词条' | openEntryModal / worldbooks, worldbook-detail | #overlay | public/worldbooks.js:695:5 |
| OVL-00317 | L3 | toast / existing ? '词条已更新' : '词条已添加' | openEntryModal / worldbooks, worldbook-detail | #toast | public/worldbooks.js:750:7 |
| OVL-00318 | L3 | actionSheet / book.name | openBookMenu / worldbooks, worldbook-detail | #overlay | public/worldbooks.js:864:5 |
| OVL-00319 | L3 | confirmDialog / '删除「' + book.name + '」？' | run / worldbooks, worldbook-detail | #overlay | public/worldbooks.js:870:20 |
| OVL-00320 | L3 | toast / 世界书已删除 | run / worldbooks, worldbook-detail | #toast | public/worldbooks.js:878:11 |
| OVL-00321 | L3 | actionSheet / entry.title | openEntryMenu / worldbooks, worldbook-detail | #overlay | public/worldbooks.js:888:5 |
| OVL-00322 | L3 | confirmDialog / '删除词条「' + entry.title + '」？' | run / worldbooks, worldbook-detail | #overlay | public/worldbooks.js:893:20 |
| OVL-00323 | L3 | toast / 词条已删除 | run / worldbooks, worldbook-detail | #toast | public/worldbooks.js:896:11 |
| OVL-00324 | L3 | toast / 正在导出世界书 JSON | exportBookJson / worldbooks, worldbook-detail | #toast | public/worldbooks.js:939:5 |
| OVL-00325 | L3 | toast / JSON 文件不能超过 16 MiB | handleImportFile / worldbooks, worldbook-detail | #toast | public/worldbooks.js:956:41 |
| OVL-00326 | L3 | toast / 无法读取所选文件 | handleImportFile / worldbooks, worldbook-detail | #toast | public/worldbooks.js:958:62 |
| OVL-00327 | L3 | toast / JSON 格式有误，请检查文件内容 | handleImportFile / worldbooks, worldbook-detail | #toast | public/worldbooks.js:961:48 |
| OVL-00328 | L3 | toast / error.message | handleImportFile / worldbooks, worldbook-detail | #toast | public/worldbooks.js:965:21 |
| OVL-00329 | L3 | openModal / 确认导入世界书 | handleImportFile / worldbooks, worldbook-detail | #overlay | public/worldbooks.js:985:5 |
| OVL-00330 | L3 | toast / 服务器未返回导入条数，请在书架核对 | handleImportFile / worldbooks, worldbook-detail | #toast | public/worldbooks.js:999:16 |
| OVL-00331 | L3 | toast / '已导入 ' + result.importedCount + ' 条词条' + importSkipNote(result.skipped) + (scope==='roles'?'。请点「修改范围」绑定朋友后生效':'') | handleImportFile / worldbooks, worldbook-detail | #toast | public/worldbooks.js:1001:7 |
| OVL-00332 | L3 | toast / 世界书已恢复开启 | el.onclick / worldbooks, worldbook-detail | #toast | public/worldbooks.js:1067:15 |
| OVL-00333 | L3 | toast / err && err.message ? err.message : '操作失败' | el.onclick / worldbooks, worldbook-detail | #toast | public/worldbooks.js:1086:11 |
| OVL-00334 | L2 | openPage / 共同记忆 | panel.onclick / chat, chat-search, global-search | #overlay | src/web/app/chat-actions.js:142:14 |
| OVL-00335 | L2 | toast / error.message | panel.onclick / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:144:76 |
| OVL-00336 | L2 | toast / 这段聊天记录请联网后查看。 | requestChatPage / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:255:7 |
| OVL-00337 | L2 | toast / error.message | requestChatPage / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:276:35 |
| OVL-00338 | L2 | toast / error.message | activateChatPages / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:301:173 |
| OVL-00339 | L2 | actionSheet / roleName(r) | conversationMenu / chat, chat-search, global-search | #overlay | src/web/app/chat-actions.js:365:5 |
| OVL-00340 | L2 | toast / 已从会话列表隐藏，通讯录中仍可找到 | run / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:381:118 |
| OVL-00341 | L2 | toast / err.message | el.onclick / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:393:157 |
| OVL-00342 | L2 | confirmDialog / 删除该聊天？ | el.onclick / chat, chat-search, global-search | #overlay | src/web/app/chat-actions.js:478:11 |
| OVL-00343 | L2 | toast / err.message | el.onclick / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:483:19 |
| OVL-00344 | L2 | toast / 每次最多选择 100 条消息 | toggleSelectedMessage / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:501:106 |
| OVL-00345 | L2 | toast / 每次最多选择 100 条消息 | selectMessageRange / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:507:22 |
| OVL-00346 | L2 | toast / 图片或语音已过期，无法转发；保留的文字可以复制。 | forwardMessages / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:510:77 |
| OVL-00347 | L2 | toast / 已转发 | forwardMessages / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:516:129 |
| OVL-00348 | L2 | openPage / 文字消息 | readTextMessage / chat, chat-search, global-search | #overlay | src/web/app/chat-actions.js:532:5 |
| OVL-00349 | L2 | toast / err.message | el.onclick / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:607:132 |
| OVL-00350 | L2 | toast / expiredLabel('语音已过期') | el.onclick / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:643:444 |
| OVL-00351 | L2 | toast / 未找到这笔交易的详情 | el.onclick / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:643:689 |
| OVL-00352 | L2 | toast / expiredLabel('图片已过期') | el.onclick / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:643:882 |
| OVL-00353 | L2 | lightbox / src | el.onclick / chat, chat-search, global-search | .lightbox | src/web/app/chat-actions.js:643:1246 |
| OVL-00354 | L2 | toast / message.meta.expired.kind==='image'?'图片已过期，请重新选图发送。'+(message.type==='text'?'原文可长按复制。':''):'语音已过期，请重新录制。' | explainExpiredSend / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:663:5 |
| OVL-00355 | L2 | openModal / 编辑消息 | edit / chat, chat-search, global-search | #overlay | src/web/app/chat-actions.js:682:7 |
| OVL-00356 | L2 | actionSheet / '消息已送达，回复失败'+(original.error?' · '+original.error:'') | confirmRetry / chat, chat-search, global-search | #overlay | src/web/app/chat-actions.js:697:5 |
| OVL-00357 | L2 | confirmDialog / 删除这条消息？ | run / chat, chat-search, global-search | #overlay | src/web/app/chat-actions.js:700:39 |
| OVL-00358 | L2 | toast / 图片或语音已过期，无法收藏；保留的文字可以复制。 | run / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:714:191 |
| OVL-00359 | L2 | toast / 已加入收藏 | run / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:714:284 |
| OVL-00360 | L2 | toast / 已添加到表情 | run / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:715:151 |
| OVL-00361 | L2 | confirmDialog / 撤回这条消息？ | run / chat, chat-search, global-search | #overlay | src/web/app/chat-actions.js:728:287 |
| OVL-00362 | L2 | confirmDialog / 删除这条消息？ | run / chat, chat-search, global-search | #overlay | src/web/app/chat-actions.js:729:67 |
| OVL-00363 | L2 | toast / err.message | el.onclick / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:765:42 |
| OVL-00364 | L2 | confirmDialog / 替换当前草稿？ | reeditMessage / chat, chat-search, global-search | #overlay | src/web/app/chat-actions.js:772:32 |
| OVL-00365 | L2 | toast / 图片已过期 | el.onclick / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:786:205 |
| OVL-00366 | L2 | lightbox / src | el.onclick / chat, chat-search, global-search | .lightbox | src/web/app/chat-actions.js:786:432 |
| OVL-00367 | L2 | toast / 语音已过期 | el.onclick / chat, chat-search, global-search | #toast | src/web/app/chat-actions.js:787:161 |
| OVL-00368 | L2 | openNestedPage / 聊天记录 | openForwardDetails / chat, chat-search, global-search | #overlay | src/web/app/chat-actions.js:792:5 |
| OVL-00369 | L2 | toast / 已离开聊天，图片没有发送 | chooseComposerFiles / chat, profile, stickers | #toast | src/web/app/media-upload.js:254:114 |
| OVL-00370 | L2 | toast / 已离开聊天，图片没有发送 | useChatImage / chat, profile, stickers | #toast | src/web/app/media-upload.js:263:19 |
| OVL-00371 | L2 | toast / 已换为新选的图片 | useChatImage / chat, profile, stickers | #toast | src/web/app/media-upload.js:264:29 |
| OVL-00372 | L2 | toast / 已离开聊天，图片没有发送 | useChatImage / chat, profile, stickers | #toast | src/web/app/media-upload.js:271:21 |
| OVL-00373 | L2 | toast / error.message | useChatImage / chat, profile, stickers | #toast | src/web/app/media-upload.js:275:37 |
| OVL-00374 | L2 | toast / 正在发送图片，请稍候 | sendDesktopImages / chat, profile, stickers | #toast | src/web/app/media-upload.js:284:30 |
| OVL-00375 | L2 | confirmDialog / ˋ发送这 ${files.length} 张图片？ˋ | sendDesktopImages / chat, profile, stickers | #overlay | src/web/app/media-upload.js:292:5 |
| OVL-00376 | L2 | toast / error.message | sendDesktopImages / chat, profile, stickers | #toast | src/web/app/media-upload.js:309:35 |
| OVL-00377 | L2 | toast / ˋ已确认发送 ${sent} 张，请检查剩余图片ˋ | sendDesktopImages / chat, profile, stickers | #toast | src/web/app/media-upload.js:312:53 |
| OVL-00378 | L2 | toast / 图片已过期 | save.onclick / chat, profile, stickers | #toast | src/web/app/media-upload.js:380:66 |
| OVL-00379 | L2 | toast / 已开始保存图片 | save.onclick / chat, profile, stickers | #toast | src/web/app/media-upload.js:380:778 |
| OVL-00380 | L2 | toast / '保存图片失败：'+error.message | save.onclick / chat, profile, stickers | #toast | src/web/app/media-upload.js:380:809 |
| OVL-00381 | L2 | toast / 图片已过期，无法转发。 | forward.onclick / chat, profile, stickers | #toast | src/web/app/media-upload.js:382:41 |
| OVL-00382 | L2 | openNestedPage / 转发给朋友 | forward.onclick / chat, profile, stickers | #overlay | src/web/app/media-upload.js:385:7 |
| OVL-00383 | L2 | toast / 已转发 | forward.onclick / chat, profile, stickers | #toast | src/web/app/media-upload.js:386:141 |
| OVL-00384 | L2 | toast / 图片已过期，无法收藏。 | favorite.onclick / chat, profile, stickers | #toast | src/web/app/media-upload.js:390:41 |
| OVL-00385 | L2 | toast / 已加入收藏 | favorite.onclick / chat, profile, stickers | #toast | src/web/app/media-upload.js:392:107 |
| OVL-00386 | L2 | toast / err.message | favorite.onclick / chat, profile, stickers | #toast | src/web/app/media-upload.js:393:18 |
| OVL-00387 | L2 | toast / 正在添加表情，请稍候 | uploadStickers / chat, profile, stickers | #toast | src/web/app/media-upload.js:614:41 |
| OVL-00388 | L2 | toast / ˋ表情库最多 200 张，还能添加 ${remaining} 张，这次选了 ${fresh} 张新表情ˋ | uploadStickers / chat, profile, stickers | #toast | src/web/app/media-upload.js:626:104 |
| OVL-00389 | L2 | toast / (added?added<files.length?ˋ已添加 ${added} 个表情，${files.length-added} 个重复未添加ˋ:ˋ已添加 ${added} 个表情ˋ:'所选表情已在表情库中，未重复添加')+next | uploadStickers / chat, profile, stickers | #toast | src/web/app/media-upload.js:631:7 |
| OVL-00390 | L2 | toast / err.message | uploadStickers / chat, profile, stickers | #toast | src/web/app/media-upload.js:632:43 |
| OVL-00391 | L3 | toast / '已切换到「' + target.name + '」' | handleSkinAction / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:141:28 |
| OVL-00392 | L3 | toast / error.message | refreshSkinActivation / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:158:64 |
| OVL-00393 | L3 | toast / error.message | selectSkin / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:163:51 |
| OVL-00394 | L3 | toast / 浏览器未能保存皮肤选择 | selectSkin / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:167:7 |
| OVL-00395 | L3 | openModal / '激活'+label+'皮肤' | activateSkin / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:186:5 |
| OVL-00396 | L3 | toast / label+'皮肤已激活' | activateSkin / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:200:18 |
| OVL-00397 | L3 | toast / 状态已设置 | form.onsubmit / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:256:9 |
| OVL-00398 | L3 | toast / err.message | form.onsubmit / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:258:112 |
| OVL-00399 | L3 | toast / '已打开'+result.route+'，请按这一步的说明设置。' | button.onclick / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:325:182 |
| OVL-00400 | L3 | toast / error.message | button.onclick / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:325:237 |
| OVL-00401 | L3 | toast / error.message | runtimeSwitch.onchange / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:326:570 |
| OVL-00402 | L3 | toast / error.message | details.onchange / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:342:46 |
| OVL-00403 | L3 | toast / error.message | control.onchange / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:348:45 |
| OVL-00404 | L3 | toast / 测试通知已发送，可锁屏或稍等片刻查看 | testBtn.onclick / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:399:59 |
| OVL-00405 | L3 | toast / error.message\|\|'测试通知发送失败，请稍后再试' | testBtn.onclick / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:400:22 |
| OVL-00406 | L3 | toast / error.message | enabled.onchange / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:414:104 |
| OVL-00407 | L3 | toast / error.message\|\|'暂时无法保存通知设置' | changePrivacy / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:436:32 |
| OVL-00408 | L3 | openModal / 设置备注和标签 | editContactRemark / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:465:5 |
| OVL-00409 | L3 | openPage / 个人头像 | previewProfileAvatar / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:500:5 |
| OVL-00410 | L3 | toast / 正在保存头像，请稍候 | choose.onclick / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:503:49 |
| OVL-00411 | L3 | toast / '头像：'+err.message | file.onchange / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:520:39 |
| OVL-00412 | L3 | confirmDialog / 移除头像？ | form.querySelector('[data-avatar-remove]').onclick / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:523:60 |
| OVL-00413 | L3 | openModal / isPat?'设置拍一拍':labels[key] | editProfileField / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:538:5 |
| OVL-00414 | L3 | openModal / 连接诊断 | openConnectionDiagnostics / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:554:5 |
| OVL-00415 | L3 | toast / 许可文件读取失败，请重试 | license.onclick / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:605:32 |
| OVL-00416 | L3 | openModal / 设置聊天背景 | editChatBackground / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:674:5 |
| OVL-00417 | L3 | toast / error.message | file.onchange / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:706:61 |
| OVL-00418 | L3 | toast / copied?toastMessage:'浏览器不支持复制，请手动选择文本' | copyText / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:718:5 |
| OVL-00419 | L3 | toast / ˋ${label}：${err.message}ˋ | file.onchange / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:744:39 |
| OVL-00420 | L3 | openModal / 个人资料 | editProfile / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:766:5 |
| OVL-00421 | L3 | toast / 个人资料已保存 | editProfile / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:773:7 |
| OVL-00422 | L3 | openPage / 性别 | editProfileGender / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:780:5 |
| OVL-00423 | L3 | openModal / id?'编辑角色资料':'添加新的朋友' | editRole / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:807:5 |
| OVL-00424 | L3 | toast / 角色资料已保存 | editRole / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:821:29 |
| OVL-00425 | L3 | toast / 角色资料已保存 | editRole / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:824:23 |
| OVL-00426 | L3 | openModal / TA 的声音 | editRoleVoice / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:891:5 |
| OVL-00427 | L3 | toast / 语音设置已保存 | editRoleVoice / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:894:52 |
| OVL-00428 | L3 | toast / err.message | loadVoices / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:911:19 |
| OVL-00429 | L3 | openModal / 日常联系 | editRoleOutreach / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:925:5 |
| OVL-00430 | L3 | toast / 日常联系设置已保存 | editRoleOutreach / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:929:52 |
| OVL-00431 | L3 | toast / partial?'已开始下载可用资料，缺少 '+result.missingMediaCount+' 个媒体原件。请保留旧备份':'备份已开始下载，请在浏览器下载列表查看进度' | downloadBackup / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:947:9 |
| OVL-00432 | L3 | toast / missing?'备份中缺少 '+missing+' 个媒体原件，请保留旧备份':'备份已开始下载' | downloadBackup / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:960:7 |
| OVL-00433 | L3 | toast / error.message | downloadBackup / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:961:32 |
| OVL-00434 | L3 | toast / 请先升级屁屁机服务，再恢复 .tar 备份 | pickBackup / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:971:105 |
| OVL-00435 | L3 | toast / 旧格式 JSON 备份不能超过 88 MB | pickBackup / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:971:177 |
| OVL-00436 | L3 | openModal / 恢复这份备份？ | pickBackup / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #overlay | src/web/app/settings-pages.js:988:9 |
| OVL-00437 | L3 | toast / '数据已恢复'+restored+skipped+(checkKeys?'，请在「发现 → 模型仓库」检查密钥':'') | pickBackup / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:1015:11 |
| OVL-00438 | L3 | toast / err instanceof SyntaxError?'这不是有效的 JSON 备份文件':err.message | pickBackup / settings, profile, skins, about, role-config, contact-settings, contact-permissions | #toast | src/web/app/settings-pages.js:1019:18 |
| OVL-00439 | L2 | toast / 已听状态未保存，请联网后重试 | markHeard / chat | #toast | src/web/app/voice-session.js:110:7 |
| OVL-00440 | L2 | toast / 没有可播放的安全音频 | startSpeechAudio / chat | #toast | src/web/app/voice-session.js:114:47 |
| OVL-00441 | L2 | toast / 这条音频无法解码，可能已损坏或格式不受支持 | audio.onerror / chat | #toast | src/web/app/voice-session.js:159:79 |
| OVL-00442 | L2 | toast / error.name==='NotAllowedError'?'浏览器阻止了播放，请允许此网页播放声音':'音频播放失败，请重试' | startSpeechAudio / chat | #toast | src/web/app/voice-session.js:167:79 |
| OVL-00443 | L2 | toast / 语音已过期，可以查看或复制原文字。 | speakMessage / chat | #toast | src/web/app/voice-session.js:187:41 |
| OVL-00444 | L2 | toast / 请先在「发现 → 模型配置 → 发语音模型」配置文字转语音 | speakMessage / chat | #toast | src/web/app/voice-session.js:189:128 |
| OVL-00445 | L2 | toast / error.message | speakMessage / chat | #toast | src/web/app/voice-session.js:207:65 |
| OVL-00446 | L2 | toast / message.meta.expired.reason==='tooLarge'?'原文件超过 8 MB，仅保存在原设备':message.meta.expired.reason?'原文件不可用':'语音已过期' | playAudio / chat | #toast | src/web/app/voice-session.js:211:32 |
| OVL-00447 | L2 | toast / 这条语音没有可播放的音频 | playAudio / chat | #toast | src/web/app/voice-session.js:212:26 |
| OVL-00448 | L2 | toast / session.error | sendRecordedMessage / chat | #toast | src/web/app/voice-session.js:346:49 |
| OVL-00449 | L2 | toast / 没有录到声音，请按住稍久一点再试 | finishRecording / chat | #toast | src/web/app/voice-session.js:355:24 |
| OVL-00450 | L2 | toast / 说话时间太短 | finishRecording / chat | #toast | src/web/app/voice-session.js:356:24 |
| OVL-00451 | L2 | toast / 录音过大，请缩短后重试 | finishRecording / chat | #toast | src/web/app/voice-session.js:359:39 |
| OVL-00452 | L2 | toast / session.error | finishRecording / chat | #toast | src/web/app/voice-session.js:364:198 |
| OVL-00453 | L2 | toast / recordingError(error,false) | finishRecording / chat | #toast | src/web/app/voice-session.js:376:212 |
| OVL-00454 | L2 | toast / 录音中断，请重新按住说话 | modules.voiceSession / chat | #toast | src/web/app/voice-session.js:424:51 |
| OVL-00455 | L2 | toast / 请先联网确认登录和模型，当前可继续写文字草稿。 | startRecording / chat | #toast | src/web/app/voice-session.js:427:91 |
| OVL-00456 | L2 | toast / window.isSecureContext===false?'这个网址无法使用麦克风，请用 HTTPS 网址再试。':'当前设备暂时无法录音，你仍然可以发文字和图片。' | startRecording / chat | #toast | src/web/app/voice-session.js:433:7 |
| OVL-00457 | L2 | toast / 请先在「发现 → 模型配置」里选择「语音转文字」模型。 | startRecording / chat | #toast | src/web/app/voice-session.js:436:132 |
| OVL-00458 | L2 | toast / 录音中断，请重新按住说话 | session.recorder.onerror / chat | #toast | src/web/app/voice-session.js:467:93 |
| OVL-00459 | L2 | toast / 第一次录音，请松手后允许使用麦克风 | startRecording / chat | #toast | src/web/app/voice-session.js:476:68 |
| OVL-00460 | L2 | toast / errName==='NotAllowedError'\|\|errName==='PermissionDeniedError' ?(/\bPipiPhoneAndroid\//.test(navigator.userAgent)?'麦克风权限未开启，请在系统设置中允许屁屁机录音':'麦克风权限未开启，请在浏览器设置中允许录音') :errName==='NotFoundError'?'没有检测到可用的麦克风' :errName==='NotReadableError'?'麦克风正被其他应用占用，请稍后再试' :'无法开始录音：'+errMsg | startRecording / chat | #toast | src/web/app/voice-session.js:511:9 |
| OVL-00461 | L2 | toast / 说话时间太短 | stopRecording / chat | #toast | src/web/app/voice-session.js:538:9 |
| OVL-00462 | L2 | toast / 录音中断，请重新按住说话 | stopRecording / chat | #toast | src/web/app/voice-session.js:543:46 |

| ID | 级别 | 浮层模板 | 状态 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- | --- | --- |
| DOM-00060 | L1 | section.modal-sheet.page-editor | open, closed, back/close, nested/restore, normal, empty/loading/error-when-rendered | auth / openModal | public/app.js:942:26 |
| DOM-00065 | L1 | div.sheet-actions.model-menu | open, closed, back/close, nested/restore | global/shared / actionSheet | public/app.js:1061:69 |
| DOM-00066 | L1 | section.modal-sheet.pipi-picker-sheet | open, closed, back/close, nested/restore, normal, empty/loading/error-when-rendered | global/shared / openPickerSheet | public/app.js:1111:86 |
| DOM-00067 | L1 | section.alert-dialog | open, closed, back/close, nested/restore, normal, empty/loading/error-when-rendered | auth / confirmDialog | public/app.js:1123:67 |
| DOM-00507 | L4 | div.moment-action-menu | open, closed, back/close, nested/restore | moments, ledger, favorites, moment-album / postControls | public/features.js:292:110 |
| DOM-00596 | L4 | dialog.transfer-note-dialog | open, closed, back/close, nested/restore | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1376:147 |
| DOM-00660 | L4 | dialog.first-notice | open, closed, back/close, nested/restore, normal, empty/loading/error-when-rendered | first-use-notice / show | public/first-use-notice.js:19:5 |
| DOM-00679 | L1 | #toast | open, closed, back/close, nested/restore, normal, empty/loading/error-when-rendered | boot/global / <top-level> | public/index.html:95:5 |
| DOM-00680 | L1 | #portrait-notice | open, closed, back/close, nested/restore | boot/global / <top-level> | public/index.html:97:3 |
| DOM-00717 | L4 | #toast | open, closed, back/close, nested/restore, normal, empty/loading/error-when-rendered | /life-preview.html / <top-level> | public/life-preview.html:39:5 |
| DOM-01457 | L2 | div.top-menu | open, closed, back/close, nested/restore | chat, chat-search, global-search / topMenu | src/web/app/chat-actions.js:389:67 |
| DOM-01476 | L2 | div.bubble-menu | open, closed, back/close, nested/restore, normal, empty/loading/error-when-rendered | chat, chat-search, global-search / messageMenu | src/web/app/chat-actions.js:734:67 |
| DOM-01487 | L2 | div.lightbox.image-viewer | open, closed, back/close, nested/restore | chat, profile, stickers / lightbox | src/web/app/media-upload.js:332:24 |
| DOM-01705 | L2 | section.modal-sheet.voice-confirm-card | open, closed, back/close, nested/restore, normal, empty/loading/error-when-rendered | chat / openVoiceConfirm | src/web/app/voice-session.js:298:74 |

## 全部折叠区与分页、分段、筛选组

| ID | 级别 | 类型 / 标签 | 选择器或参数 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- | --- | --- |
| DOM-00086 | L1 | nav | nav.bottom-tabs | chats, contacts, discover, me, auth / tabbar | public/app.js:1181:13 |
| DOM-00098 | L1 | nav | nav.classic-chat-filters | chats, auth / renderChatFilters | public/app.js:1980:13 |
| DOM-00110 | L1 | nav | nav.classic-chat-filters | global/shared / renderChatsPreview | public/app.js:2115:16 |
| DOM-00215 | L1 | div | div.emoji-toolbar | chat, auth / renderEmojiBoard | public/app.js:2532:20 |
| DOM-00314 | L3 | details | details.engine-details.fn-adv | engine-module, providers / fnAdvDetails | public/engine-ui.js:391:13 |
| HLP-00143 | L3 | fnAdvDetails | 零钱额度与进阶设置 · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:415:11 |
| HLP-00146 | L3 | fnAdvDetails | 进阶微调（分段方式与文字清理） · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:426:11 |
| HLP-00150 | L3 | fnAdvDetails | 进阶微调（提炼、淡忘与检索） · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:441:11 |
| HLP-00154 | L3 | fnAdvDetails | 画风描述与进阶参数（比例、连拍张数） · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:455:21 |
| HLP-00158 | L3 | fnAdvDetails | 进阶微调（停顿缓冲、最长等待秒数） · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:466:11 |
| HLP-00160 | L3 | fnAdvDetails | 提醒规则与上限设置 · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:473:11 |
| DOM-00352 | L3 | details | details.engine-details | engine-module, providers / renderModule | public/engine-ui.js:533:171 |
| HLP-00167 | L3 | fnAdvDetails | 进阶微调（间隔分钟、上限、补充提示词） · advNumeric+advPrompt | engine-module, providers / renderOutreachSettings | public/engine-ui.js:564:11 |
| HLP-00169 | L3 | fnAdvDetails | 进阶微调（作息浮动、小插曲、穿搭避重复） · adv | engine-module, providers / renderScheduleSettings | public/engine-ui.js:642:9 |
| DOM-00385 | L3 | details | details.life-memory-card | memories, providers / renderLifeMemoryCard | public/engine-ui.js:800:13 |
| DOM-00409 | L3 | div | div.lm-filters | memories, providers / renderLifeMemories | public/engine-ui.js:863:40 |
| DOM-00428 | L3 | div | div.lm-filters | memories, providers / renderRoleMemories | public/engine-ui.js:891:252 |
| DOM-00443 | L3 | div | div.engine-subtabs | memories, providers / renderRoleMemories | public/engine-ui.js:909:17 |
| DOM-00463 | L3 | details | details.engine-details.model-parameters | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:995:129 |
| DOM-00482 | L4 | span | span.moment-album-tabs | moments, moment-album, ledger, wallet, favorites, services / bindMomentAlbum | public/features.js:162:24 |
| DOM-00505 | L4 | details | details.moment-actions | moments, ledger, favorites, moment-album / postControls | public/features.js:292:13 |
| DOM-00609 | L4 | div | div.redpacket-sticker-tabs | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:1036 |
| DOM-00632 | L4 | div | div.favorites-tabs | favorites / renderFavorites | public/features.js:1594:293 |
| DOM-00718 | L3 | details | details | role-config, life-workbench / fold | public/life-ui.js:35:36 |
| DOM-00731 | L3 | div | div.life-wardrobe-filters | role-config, life-workbench / wardrobeCard | public/life-ui.js:124:25 |
| DOM-00743 | L3 | details | details[name="life-timeline-slot"] | role-config, life-workbench / openTimeline | public/life-ui.js:186:9 |
| DOM-00782 | L3 | details | details.life-feed-copy | role-config, life-workbench / momentsCard | public/life-ui.js:441:12 |
| HLP-00304 | L3 | fold | ui · 'moment-comment-'+esc(post.id) · comments.length?'评论 '+comments.length:'评论' · discussion+editor | role-config, life-workbench / momentsCard | public/life-ui.js:457:15 |
| DOM-00797 | L3 | div | div.category-tabs | role-config, life-workbench / render | public/life-ui.js:485:101 |
| DOM-00834 | L3 | details | details.inline-provider-options | engine-home, providers / sourceCard | public/model-settings.js:352:9 |
| DOM-00853 | L3 | nav | nav.repo-tabs | engine-home, providers / render | public/model-settings.js:471:9 |
| DOM-00864 | L3 | details | details.caption-prompt-details | engine-home, providers / renderCaptionPrompt | public/model-settings.js:1214:7 |
| DOM-00877 | L3 | details | details.mh-fold | engine-home, providers / renderPreferences | public/model-settings.js:1289:9 |
| DOM-00880 | L3 | details | details.model-context-details.mh-nested-fold | engine-home, providers / renderPreferences | public/model-settings.js:1300:13 |
| DOM-00905 | L3 | div | div.rp-tabs-wrap | role-personas, role-persona-detail / renderTabs | public/personas.js:24:13 |
| DOM-00906 | L3 | div | div.rp-tabs | role-personas, role-persona-detail / renderTabs | public/personas.js:24:39 |
| DOM-00913 | L3 | div | div.rp-market-cats | role-personas, role-persona-detail / renderMarketBody | public/personas.js:41:41 |
| DOM-00943 | L3 | div | div.rp-segment | role-personas, role-persona-detail / renderDetail | public/personas.js:223:17 |
| DOM-00964 | L3 | details | #rp-voice-manual | role-personas, role-persona-detail / chooseVoice | public/personas.js:436:9 |
| DOM-01095 | L3 | details | details.engine-details | role-config:schedule, role-schedule / profileBody | public/schedule-ui.js:64:284 |
| DOM-01109 | L3 | details | details.engine-details | role-config:schedule, role-schedule / settingsBody | public/schedule-ui.js:69:472 |
| DOM-01119 | L3 | div | div.schedule-tabs | role-config:schedule, role-schedule / render | public/schedule-ui.js:71:333 |
| DOM-01132 | L3 | details | details | role-config:schedule, role-schedule / fold | public/schedule-ui.js:180:35 |
| HLP-00451 | L3 | fold | today · 今天的安排与穿搭 · today | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:132 |
| HLP-00452 | L3 | fold | profile · 生活档案 · profileBody({...view,profile:{...view.profile,...profileDraft}},true) | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:165 |
| HLP-00453 | L3 | fold | wardrobe · 衣柜 · wardrobeBody(view) | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:260 |
| HLP-00454 | L3 | fold | events · 约定与事项 · eventsBody(view) | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:303 |
| HLP-00455 | L3 | fold | history · 历史日程 · history | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:345 |
| DOM-01138 | L3 | details | details.life-archive-row | role-config:schedule, role-schedule / row | public/schedule-ui.js:198:15 |
| DOM-01144 | L3 | details | details.life-archive-manage | profile / renderProfile | public/schedule-ui.js:211:7 |
| DOM-01193 | L3 | details | details.section | about, settings / markup | public/updates.js:50:13 |
| DOM-01211 | L4 | details | details.usage-models-more | engine-usage / usageBody | public/usage-ui.js:161:269 |
| DOM-01219 | L4 | div | div.usage-filters | engine-usage / logsBody | public/usage-ui.js:178:191 |
| DOM-01225 | L4 | nav | nav.usage-tabs | engine-usage / render | public/usage-ui.js:183:375 |
| DOM-01272 | L3 | div | div.rp-segment.vw-segment | voice-warehouse / render | public/voice-warehouse.js:212:10 |
| DOM-01332 | L3 | details | details | worldbooks, worldbook-detail / group | public/worldbooks.js:120:15 |
| DOM-01335 | L3 | details | details | worldbooks, worldbook-detail / recentHtml | public/worldbooks.js:131:15 |
| DOM-01337 | L3 | details | details.wb-history | worldbooks, worldbook-detail / recentHtml | public/worldbooks.js:133:13 |
| DOM-01379 | L3 | div | div.wb-filter-pills | worldbook-detail / renderBookDetail | public/worldbooks.js:282:9 |
| DOM-01413 | L3 | details | details.wb-adv-details | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:652:7 |
| DOM-01446 | L2 | section | section.chat-search-filters | chat-search / renderChatSearch | src/web/app/chat-actions.js:215:397 |
| DOM-01512 | L3 | div | div.skin-dock-tabs | skins / renderSkins | src/web/app/settings-pages.js:99:11 |
| DOM-01570 | L3 | details | details.android-keepalive-card.keepalive-help | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:300:17 |
| DOM-01588 | L3 | details | details.section.keepalive-help | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:386:17 |
| DOM-01697 | L3 | details | details.engine-details | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleOutreach | src/web/app/settings-pages.js:924:580 |

## 全部按钮与可点击节点

每个模板节点列出常态、按压、焦点、禁用；具有 aria-selected/pressed 或 active 类的节点追加选中/未选中。角色开关和 checkbox 追加开/关。以下是源码位置数；实际循环数据数量由夹具决定。

| 按钮职责类目 | 模板位置数 |
| --- | --- |
| back | 10 |
| close/cancel | 3 |
| danger | 14 |
| header-text | 3 |
| icon | 12 |
| list-row | 50 |
| other | 372 |
| primary | 35 |
| secondary | 25 |
| switch-button | 26 |
| tab | 5 |

| ID | 级别 | 职责 / 文案 | 关键选择器 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- | --- | --- |
| DOM-00002 | L3 | list-row / 修改密码 | button.cell.plain-cell | account-security / render | public/account-ui.js:14:170 |
| DOM-00005 | L3 | list-row / 退出其他设备 | button.cell.plain-cell | account-security / render | public/account-ui.js:14:634 |
| DOM-00009 | L3 | secondary / 重新读取 | button.secondary-btn | account-security / render | public/account-ui.js:14:1142 |
| DOM-00059 | L1 | primary / {动态} | button.primary-btn.modal-submit | auth / openModal | public/app.js:940:10 |
| DOM-00062 | L1 | close/cancel / EXPR | button.modal-close | auth / openModal | public/app.js:942:259 |
| DOM-00064 | L1 | other / {动态}{动态} | button.sheet-action | global/shared / actionSheet | public/app.js:1059:15 |
| DOM-00069 | L1 | other / {动态} | button | auth / confirmDialog | public/app.js:1123:426 |
| DOM-00070 | L1 | other / {动态} | #alert-confirm | auth / confirmDialog | public/app.js:1123:473 |
| DOM-00078 | L1 | list-row / {动态} | button.cell.list-item | discover, me / cell | public/app.js:1163:13 |
| DOM-00081 | L1 | other / 停止生成 | button | chats, contacts, discover, stickers, contact-tags, tag-contacts, role, chat-info, new-friends, add-friend, memories, chat, auth / header | public/app.js:1174:297 |
| DOM-00083 | L1 | header-text / 取消多选 | button.nav-text[data-action="back"] | chats, contacts, discover, stickers, contact-tags, tag-contacts, role, chat-info, new-friends, add-friend, memories, chat, auth / header | public/app.js:1176:114 |
| DOM-00084 | L1 | back / 返回 | button.back-btn[data-action="back"] | chats, contacts, discover, stickers, contact-tags, tag-contacts, role, chat-info, new-friends, add-friend, memories, chat, auth / header | public/app.js:1176:197 |
| DOM-00085 | L1 | icon / EXPR | button.icon-btn | chats, contacts, role, memories, chat, auth / iconButton | public/app.js:1178:48 |
| DOM-00087 | L1 | tab / {动态}{动态}{动态} | button.tab | chats, contacts, discover, me, auth / tabbar | public/app.js:1181:338 |
| DOM-00089 | L1 | header-text / 账单 | button.nav-text[data-action="wallet-bills"] | auth / renderView | public/app.js:1785:298 |
| DOM-00091 | L1 | other / {动态} | button.unread-action | chats, auth / renderConversation | public/app.js:1975:140 |
| DOM-00092 | L1 | other / 不显示 | button.hide-action | chats, auth / renderConversation | public/app.js:1975:297 |
| DOM-00093 | L1 | danger / 删除 | button.delete-action | chats, auth / renderConversation | public/app.js:1975:407 |
| DOM-00094 | L1 | other / {动态}{动态} | button.conversation | chats, auth / renderConversation | public/app.js:1975:526 |
| DOM-00099 | L1 | other / EXPR | button | chats, auth / renderChatFilters | public/app.js:1984:115 |
| DOM-00103 | L1 | other / 去配置 | button[data-action="configure-chat-model"] | chat, auth / modelGuide | public/app.js:2031:116 |
| DOM-00105 | L1 | primary / 创建新朋友 | button.primary-btn[data-action="add-role"] | chats, auth / renderEmptyChats | public/app.js:2079:45 |
| DOM-00106 | L1 | other / 搜索联系人与消息 | button.search-input-wrap.search-entry[data-action="global-search"] | chats, auth / renderChats | public/app.js:2091:117 |
| DOM-00111 | L1 | other / EXPR | button | global/shared / renderChatsPreview | public/app.js:2115:104 |
| DOM-00113 | L1 | other / 搜索联系人与消息 | button.search-input-wrap.search-entry[data-action="global-search"] | global/shared / renderChatsPreview | public/app.js:2117:261 |
| DOM-00117 | L1 | list-row / {动态}{动态} | button.cell[data-nav="role"] | contacts / renderContacts | public/app.js:2206:14 |
| DOM-00119 | L1 | other / 通讯录顶部 | button | contacts / renderContacts | public/app.js:2211:97 |
| DOM-00120 | L1 | other / 跳到   EXPR | button | contacts / renderContacts | public/app.js:2211:195 |
| DOM-00122 | L1 | other / 清除搜索 | button.search-clear[data-action="clear-list-search"] | contacts / renderContacts | public/app.js:2215:266 |
| DOM-00124 | L1 | list-row / {动态} | button.cell | contacts / renderContacts | public/app.js:2215:577 |
| DOM-00128 | L1 | other /  | button[data-nav="profile"] | me / renderMe | public/app.js:2236:126 |
| DOM-00130 | L1 | other /  | button.profile-card[data-nav="profile"] | me / renderMe | public/app.js:2236:274 |
| DOM-00132 | L1 | other / EXPR | button.me-status-button[data-action="open-status"] | me / renderMe | public/app.js:2236:622 |
| DOM-00134 | L1 | other / 朋友的状态 | button.me-status-friends | me / renderMe | public/app.js:2236:926 |
| DOM-00140 | L1 | list-row / {动态}{动态} | button.cell[data-nav="role"] | contact-tags, tag-contacts, auth / renderContactTags | public/app.js:2239:324 |
| DOM-00141 | L1 | list-row / {动态} | button.cell.plain-cell[data-nav="tag-contacts"] | contact-tags, tag-contacts, auth / renderContactTags | public/app.js:2239:495 |
| DOM-00146 | L3 | list-row / 朋友资料 | button.cell.plain-cell.friend-profile-cell[data-action="friend-profile"] | role / renderRole | public/app.js:2242:428 |
| DOM-00149 | L3 | list-row / 发消息 | button.cell.centered-cell.link-cell[data-nav="chat"] | role / renderRole | public/app.js:2242:898 |
| DOM-00150 | L3 | list-row /  | button.cell.centered-cell.link-cell.role-call | role / renderRole | public/app.js:2242:1009 |
| DOM-00153 | L1 | list-row / 恢复到聊天，手动发送 | button.cell.plain-cell.draft-review-recover | auth / reviewDrafts | public/app.js:2250:7 |
| DOM-00154 | L1 | danger / 放弃草稿 | button.cell.plain-cell.danger.draft-review-discard | auth / reviewDrafts | public/app.js:2251:7 |
| DOM-00158 | L2 | other /  | button[data-nav="role"] | chat-info / renderChatInfo | public/app.js:2285:202 |
| DOM-00159 | L2 | other / 添加聊天成员 | button | chat-info / renderChatInfo | public/app.js:2285:306 |
| DOM-00162 | L2 | list-row / 强提醒 | button.cell.plain-cell | chat-info / renderChatInfo | public/app.js:2285:778 |
| DOM-00165 | L3 | list-row / {动态}{动态} | button.cell.new-friend-row[data-nav="role"] | new-friends / renderNewFriends | public/app.js:2288:33 |
| DOM-00167 | L3 | other / 搜索屁屁机号或手机号 | button.search-bar.new-friends-search[data-action="add-friend"] | new-friends / renderNewFriends | public/app.js:2289:40 |
| DOM-00168 | L3 | list-row / 创建新朋友 | button.cell.centered-cell.link-cell.new-friend-create[data-action="add-role"] | new-friends / renderNewFriends | public/app.js:2289:259 |
| DOM-00169 | L3 | list-row / {动态} | button.cell.add-friend-tool | add-friend / toolRow | public/app.js:2295:61 |
| DOM-00172 | L3 | other / 清除搜索 | button.search-clear[data-action="clear-list-search"] | add-friend / renderAddFriend | public/app.js:2296:286 |
| DOM-00176 | L3 | list-row / {动态}{动态} | button.cell[data-nav="role"] | add-friend / renderAddFriend | public/app.js:2296:563 |
| DOM-00178 | L3 | other / 我的二维码 | button | add-friend / renderAddFriend | public/app.js:2296:925 |
| DOM-00182 | L4 | other / 编辑 | button | memories / renderMemories | public/app.js:2301:356 |
| DOM-00183 | L4 | danger / 删除 | button.danger | memories / renderMemories | public/app.js:2301:407 |
| DOM-00186 | L4 | primary / 添加一条记忆 | button.primary-btn[data-action="add-memory"] | memories / renderMemories | public/app.js:2301:652 |
| DOM-00188 | L1 | other / 查看更早消息 | button.chat-history-more | chat, auth / renderChat | public/app.js:2325:41 |
| DOM-00189 | L1 | other / 回到最新消息 | button.chat-history-more | chat, auth / renderChat | public/app.js:2326:51 |
| DOM-00190 | L1 | other / {动态} | button.chat-history-more | chat, auth / renderChat | public/app.js:2334:26 |
| DOM-00192 | L1 | other / 重新编辑 | button.recall-edit | chat, auth / messageRow | public/app.js:2343:190 |
| DOM-00196 | L1 | other / EXPR                     ，长按或右键操作 | div.message-bubble | chat, auth / messageRow | public/app.js:2405:64 |
| DOM-00197 | L1 | other / EXPR                                                                                                                                                                                  ，长按或右键操作 | div.message-bubble | chat, auth / messageRow | public/app.js:2405:239 |
| DOM-00198 | L1 | other / {动态} | div.message-bubble.image-bubble.expired-media-bubble | chat, auth / messageRow | public/app.js:2406:77 |
| DOM-00199 | L1 | other / {动态} | div.message-bubble.image-bubble | chat, auth / messageRow | public/app.js:2406:307 |
| DOM-00200 | L1 | other / 媒体已过期，点击查看说明 | button.message-failure | chat, auth / messageRow | public/app.js:2408:11 |
| DOM-00201 | L1 | other / {动态} | button.message-failure | chat, auth / messageRow | public/app.js:2409:11 |
| DOM-00202 | L1 | other / 选择消息 | button.message-select | chat, auth / messageRow | public/app.js:2411:226 |
| DOM-00203 | L1 | other / EXPR                 ：单击查看资料，双击拍一拍 | button.message-avatar | chat, auth / messageRow | public/app.js:2411:407 |
| DOM-00205 | L1 | other / 选择到这里 | button.message-range | chat, auth / messageRow | public/app.js:2411:1044 |
| DOM-00206 | L1 | other / 补标注 | button.recall-edit | chat, auth / renderChat | public/app.js:2428:116 |
| DOM-00207 | L1 | other / 查看后续消息 | button.chat-history-more | chat, auth / renderChat | public/app.js:2432:48 |
| DOM-00211 | L1 | other /  | button.chat-new-messages | chat, auth / renderChat | public/app.js:2447:504 |
| DOM-00214 | L1 | other / EXPR | button | chat, auth / emojiButtons | public/app.js:2528:45 |
| DOM-00216 | L1 | other / EXPR | button | chat, auth / renderEmojiBoard | public/app.js:2532:112 |
| DOM-00219 | L1 | other / 整理 | button[data-action="manage-stickers"] | chat, auth / renderEmojiBoard | public/app.js:2536:81 |
| DOM-00220 | L1 | other / 添加收藏表情 | button.add-sticker[data-action="add-sticker"] | chat, auth / renderEmojiBoard | public/app.js:2536:176 |
| DOM-00221 | L1 | other / 发送收藏表情 | button | chat, auth / renderEmojiBoard | public/app.js:2536:347 |
| DOM-00225 | L1 | other / 删除上一个表情或文字 | button[data-action="emoji-delete"] | chat, auth / renderEmojiBoard | public/app.js:2539:84 |
| DOM-00226 | L1 | other / 发送 | button[data-action="emoji-send"] | chat, auth / renderEmojiBoard | public/app.js:2539:225 |
| DOM-00227 | L1 | icon / 更多功能 | button.icon-btn.classic-inline-more[data-action="toggle-panel"] | chat, auth / renderComposeMore | public/app.js:2542:40 |
| DOM-00228 | L1 | other / 发送消息 | button.classic-chat-send.has-draft | chat, auth / renderComposeTrailing | public/app.js:2550:13 |
| DOM-00231 | L1 | other / 取消 | button[data-action="clear-image"] | chat, auth / composeImagePreview | public/app.js:2638:135 |
| DOM-00233 | L1 | other / 移除 | button[data-action="clear-image"] | chat, auth / composeImagePreview | public/app.js:2640:159 |
| DOM-00234 | L1 | other / {动态} | button | chat, auth / renderChatTools | public/app.js:2666:15 |
| DOM-00236 | L1 | other / 第   E E   页 | button | chat, auth / renderChatTools | public/app.js:2669:42 |
| DOM-00239 | L1 | other / 按住说话；左上滑取消，右上滑转文字 | button.voice-record | chat, auth / renderComposer | public/app.js:2675:419 |
| DOM-00242 | L1 | other / 完成 | button[data-action="finish-dictation"] | chat, auth / renderComposer | public/app.js:2677:247 |
| DOM-00243 | L1 | other / 取消 | button[data-action="cancel-dictation"] | chat, auth / renderComposer | public/app.js:2677:311 |
| DOM-00252 | L1 | other / 消息未确认送达，点按重试、编辑或删除 | button.message-failure | chat, auth / renderPendingSend | public/app.js:3256:25 |
| DOM-00265 | L1 | other / {动态} | button | auth / paintConnectionMode | public/app.js:3810:94 |
| DOM-00267 | L1 | other / 重连 | button | auth / paintConnectionMode | public/app.js:3817:69 |
| DOM-00268 | L1 | primary / 打开连接设置 | #phone-login-settings | auth / renderAuth | public/app.js:4021:169 |
| DOM-00270 | L1 | primary / 重新连接 | #retry-boot | auth / renderAuth | public/app.js:4028:283 |
| DOM-00273 | L1 | primary / {动态} | button.primary-btn.weui-btn.weui-btn_primary | auth / renderAuth | public/app.js:4028:633 |
| DOM-00276 | L1 | primary / 复制名片 | button.classic-entry-primary | global/shared / card | public/classic-entries.js:29:99 |
| DOM-00279 | L1 | other / {动态}{动态} | button.classic-entry-person | global/shared / cards | public/classic-entries.js:44:144 |
| DOM-00285 | L3 | back / 返回 | button.back-btn[data-action="back"] | engine-functions, engine-module, memories, providers / heading | public/engine-ui.js:121:161 |
| DOM-00286 | L3 | list-row / {动态} | button.cell.plain-cell | engine-module, providers / row | public/engine-ui.js:122:52 |
| DOM-00294 | L3 | other / {动态} | button | memories, providers / button | public/engine-ui.js:128:60 |
| DOM-00295 | L3 | list-row / {动态} | button.fn-hub-row[data-engine-action="module"] | engine-functions, providers / renderFunctionsHub | public/engine-ui.js:309:17 |
| DOM-00302 | L3 | secondary / 重新读取 | button.secondary-btn | providers / render | public/engine-ui.js:332:116 |
| DOM-00303 | L3 | switch-button / {动态} | input.switch | engine-module, providers / renderSetting | public/engine-ui.js:342:58 |
| DOM-00308 | L3 | switch-button /  | input.switch.weui-switch | engine-module, providers / fnSwitchRow | public/engine-ui.js:357:142 |
| DOM-00315 | L3 | other / {动态} | summary | engine-module, providers / fnAdvDetails | public/engine-ui.js:391:52 |
| DOM-00316 | L3 | other / {动态} | button.fn-preset-btn | engine-module, providers / fnPresetGrid | public/engine-ui.js:397:15 |
| DOM-00322 | L3 | primary / 保存设置 | button.primary-btn.weui-btn.weui-btn_primary | engine-module, providers / renderFriendlyModule | public/engine-ui.js:416:35 |
| DOM-00328 | L3 | primary / 保存设置 | button.primary-btn.weui-btn.weui-btn_primary | engine-module, providers / renderFriendlyModule | public/engine-ui.js:427:35 |
| DOM-00335 | L3 | primary / 保存设置 | button.primary-btn.weui-btn.weui-btn_primary | engine-module, providers / renderFriendlyModule | public/engine-ui.js:442:35 |
| DOM-00339 | L3 | primary / 保存设置 | button.primary-btn.weui-btn.weui-btn_primary | engine-module, providers / renderFriendlyModule | public/engine-ui.js:456:35 |
| DOM-00342 | L3 | primary / 保存设置 | button.primary-btn.weui-btn.weui-btn_primary | engine-module, providers / renderFriendlyModule | public/engine-ui.js:467:35 |
| DOM-00344 | L3 | primary / 保存设置 | button.primary-btn.weui-btn.weui-btn_primary | engine-module, providers / renderFriendlyModule | public/engine-ui.js:474:35 |
| DOM-00348 | L3 | switch-button / 开启发语音功能 | input.switch.weui-switch[name="enabled"] | engine-module, providers / renderModule | public/engine-ui.js:507:9 |
| DOM-00349 | L3 | primary / 保存设置 | button.primary | engine-module, providers / renderModule | public/engine-ui.js:509:34 |
| DOM-00353 | L3 | other / 专业微调（不懂无需修改） | summary | engine-module, providers / renderModule | public/engine-ui.js:533:203 |
| DOM-00354 | L3 | primary / 保存设置 | button.primary-btn.weui-btn.weui-btn_primary | engine-module, providers / renderModule | public/engine-ui.js:533:260 |
| DOM-00355 | L3 | switch-button /  | input.switch.weui-switch | engine-module, providers / toggle | public/engine-ui.js:543:57 |
| DOM-00366 | L3 | primary / 保存设置 | button.primary-btn.weui-btn.weui-btn_primary | engine-module, providers / renderOutreachSettings | public/engine-ui.js:566:33 |
| DOM-00367 | L3 | switch-button /  | input.switch.weui-switch | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / renderRow | public/engine-ui.js:633:11 |
| DOM-00373 | L3 | primary / 保存设置 | button.primary-btn.weui-btn.weui-btn_primary | engine-module, providers / renderScheduleSettings | public/engine-ui.js:643:42 |
| DOM-00376 | L3 | other / 设为主图 | button | providers / renderRefSlots | public/engine-ui.js:686:216 |
| DOM-00377 | L3 | danger / 删除 | button.danger | providers / renderRefSlots | public/engine-ui.js:686:294 |
| DOM-00378 | L3 | other / {动态} | button.ref-slot-add | providers / renderRefSlots | public/engine-ui.js:688:37 |
| DOM-00380 | L3 | other / EXPR    EXPR    EXPR               ，管理 | button.ref-inline-thumb | providers / renderRoleReferences | public/engine-ui.js:699:199 |
| DOM-00382 | L3 | other / 上传EXPR | button.ref-inline-add | providers / renderRoleReferences | public/engine-ui.js:699:443 |
| DOM-00386 | L3 | other / {动态} | summary | memories, providers / renderLifeMemoryCard | public/engine-ui.js:801:7 |
| DOM-00389 | L3 | other / 恢复记忆 | button | memories, providers / renderLifeMemoryCard | public/engine-ui.js:806:38 |
| DOM-00390 | L3 | other / 编辑 | button | memories, providers / renderLifeMemoryCard | public/engine-ui.js:807:9 |
| DOM-00391 | L3 | other / {动态} | button | memories, providers / renderLifeMemoryCard | public/engine-ui.js:808:9 |
| DOM-00392 | L3 | danger / 删除 | button.danger | memories, providers / renderLifeMemoryCard | public/engine-ui.js:809:9 |
| DOM-00393 | L3 | other / {动态} | button | memories, providers / renderMemoryMonths | public/engine-ui.js:822:8 |
| DOM-00395 | L3 | other / 重新读取 | #lm-retry | memories, providers / renderLifeMemoryResults | public/engine-ui.js:829:97 |
| DOM-00397 | L3 | other / 更多月份 | button | memories, providers / renderLifeMemoryResults | public/engine-ui.js:839:38 |
| DOM-00399 | L3 | other / 上页 | button | memories, providers / renderLifeMemoryResults | public/engine-ui.js:842:11 |
| DOM-00400 | L3 | other / 下页 | button | memories, providers / renderLifeMemoryResults | public/engine-ui.js:844:11 |
| DOM-00403 | L3 | other / {动态} | button | memories, providers / renderLifeMemories | public/engine-ui.js:858:77 |
| DOM-00405 | L3 | other / {动态}添加记忆 | button.life-memory-add[data-engine-action="lm-add-memory"] | memories, providers / renderLifeMemories | public/engine-ui.js:861:55 |
| DOM-00408 | L3 | other / 搜索 | button | memories, providers / renderLifeMemories | public/engine-ui.js:862:198 |
| DOM-00410 | L3 | other / 管理 | button | memories, providers / renderLifeMemories | public/engine-ui.js:863:98 |
| DOM-00412 | L3 | other / 重新读取 | #lm-retry | memories, providers / renderMemoryCards | public/engine-ui.js:876:94 |
| DOM-00415 | L3 | other / {动态} | button.lm-lock-btn | memories, providers / renderMemoryCards | public/engine-ui.js:877:242 |
| DOM-00418 | L3 | other / 恢复记忆 | button | memories, providers / renderMemoryCards | public/engine-ui.js:877:628 |
| DOM-00419 | L3 | other / 编辑 | button | memories, providers / renderMemoryCards | public/engine-ui.js:877:697 |
| DOM-00420 | L3 | danger / 删除 | button.danger | memories, providers / renderMemoryCards | public/engine-ui.js:877:758 |
| DOM-00427 | L3 | other / 搜索 | button | memories, providers / renderRoleMemories | public/engine-ui.js:891:187 |
| DOM-00429 | L3 | other / {动态} | button | memories, providers / renderRoleMemories | public/engine-ui.js:891:352 |
| DOM-00431 | L3 | primary / 测试回忆 | button.primary-btn.weui-btn.weui-btn_primary | memories, providers / renderRoleMemories | public/engine-ui.js:894:159 |
| DOM-00438 | L3 | primary / 导入勾选分组到当前角色 | button.primary-btn.weui-btn.weui-btn_primary | memories, providers / renderRoleMemories | public/engine-ui.js:901:311 |
| DOM-00442 | L3 | other / {动态}共同记忆 | button | memories, providers / renderRoleMemories | public/engine-ui.js:906:45 |
| DOM-00444 | L3 | other / {动态} | button | memories, providers / renderRoleMemories | public/engine-ui.js:909:156 |
| DOM-00445 | L3 | icon / 添加记忆 | button.icon-btn[data-engine-action="lm-add-memory"] | memories, providers / renderRoleMemories | public/engine-ui.js:910:41 |
| DOM-00446 | L3 | other / EXPR | button.add-sticker[data-engine-action="add-role-sticker"] | providers / renderStickers | public/engine-ui.js:919:20 |
| DOM-00447 | L3 | other / EXPR                  表情：EXPR | button | providers / renderStickers | public/engine-ui.js:922:15 |
| DOM-00450 | L3 | other / {动态} | button | providers / renderStickers | public/engine-ui.js:926:104 |
| DOM-00464 | L3 | other /  | summary | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:995:178 |
| DOM-00472 | L4 | other / 查看EXPR                            的第EXPR        张照片 | button | moment-album, moments, ledger, favorites / albumPhotoButtons | public/features.js:111:52 |
| DOM-00475 | L4 | other / 当前状态 | #moment-current-status | moment-album / renderMomentAlbum | public/features.js:116:93 |
| DOM-00476 | L4 | other / 历史状态 | #moment-status-history | moment-album / renderMomentAlbum | public/features.js:116:311 |
| DOM-00478 | L4 | other / 设个状态 {动态} | #moment-set-status | moment-album / renderMomentAlbum | public/features.js:116:543 |
| DOM-00479 | L4 | other / 前往朋友圈 {动态} | #moment-album-timeline | moment-album / renderMomentAlbum | public/features.js:119:23 |
| DOM-00481 | L4 | other / 加载更多照片 | button.moment-album-link | moment-album / renderMomentAlbum | public/features.js:123:43 |
| DOM-00483 | L4 | other / 朋友圈相册 | button | moments, moment-album, ledger, wallet, favorites, services / bindMomentAlbum | public/features.js:162:90 |
| DOM-00484 | L4 | other / 状态 | button | moments, moment-album, ledger, wallet, favorites, services / bindMomentAlbum | public/features.js:162:205 |
| DOM-00486 | L4 | other / {动态}发表 | #moment-publish-public | moments, ledger, favorites, moment-album / renderOwnTimeline | public/features.js:178:460 |
| DOM-00487 | L4 | other / {动态}私密发表 | #moment-publish-private | moments, ledger, favorites, moment-album / renderOwnTimeline | public/features.js:178:563 |
| DOM-00489 | L4 | other / {动态} | button.moment-timeline-entry | moments, ledger, favorites, moment-album / renderOwnTimeline | public/features.js:178:823 |
| DOM-00492 | L4 | other / {动态} | button.moment-search-result | moments, ledger, favorites, moment-album / append | public/features.js:191:38 |
| DOM-00493 | L4 | other / 加载更多动态 | button.moment-album-link | moments, ledger, favorites, moment-album / append | public/features.js:192:46 |
| DOM-00496 | L4 | other / {动态} | #moment-unread-pill | moments / unreadBanner | public/features.js:231:103 |
| DOM-00498 | L4 | other / 查看朋友圈封面 | #moment-cover | moments / momentCover | public/features.js:241:8 |
| DOM-00500 | L4 | other / 加载更多动态 | button.moment-album-link | moments / renderMoments | public/features.js:265:44 |
| DOM-00502 | L4 | other / 查看朋友圈第EXPR        张图片 | button.moment-photo-btn | moments, ledger, favorites, moment-album / postGallery | public/features.js:285:15 |
| DOM-00503 | L4 | other / EXPR | button | moments, ledger, favorites, moment-album / postControls | public/features.js:290:19 |
| DOM-00504 | L4 | other / 评论 | button | moments, ledger, favorites, moment-album / postControls | public/features.js:291:22 |
| DOM-00506 | L4 | other / 赞或评论 | summary | moments, ledger, favorites, moment-album / postControls | public/features.js:292:45 |
| DOM-00508 | L4 | other / 全文 | button.moment-expand | moments, ledger, favorites, moment-album / renderMomentCard | public/features.js:303:35 |
| DOM-00509 | L4 | danger / 删除动态 | button.moment-delete | moments, ledger, favorites, moment-album / renderMomentCard | public/features.js:309:30 |
| DOM-00511 | L4 | other / 回复EXPR | button.moment-comment | moments, ledger, favorites, moment-album / renderMomentReactions | public/features.js:332:22 |
| DOM-00517 | L4 | other / 按标签选择 | #moment-picker-tags | moments, moment-album, ledger, wallet, favorites, services / pickMomentFriends | public/features.js:440:203 |
| DOM-00521 | L4 | other / {动态}{动态} | button.moment-privacy-option | moments, moment-album, ledger, wallet, favorites, services / pickMomentPrivacy | public/features.js:463:172 |
| DOM-00522 | L4 | other / 从通讯录选择 | #moment-privacy-contacts | moments, moment-album, ledger, wallet, favorites, services / pickMomentPrivacy | public/features.js:463:578 |
| DOM-00523 | L4 | other / 选择标签 | #moment-privacy-tags | moments, moment-album, ledger, wallet, favorites, services / pickMomentPrivacy | public/features.js:463:675 |
| DOM-00527 | L4 | list-row / {动态}谁可以看 | #moment-visibility | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:510:750 |
| DOM-00528 | L4 | list-row / @ | #moment-mention | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:510:978 |
| DOM-00529 | L4 | other / 预览第EXPR        张照片 | button | moments, ledger, favorites, moment-album / drawImages | public/features.js:533:123 |
| DOM-00531 | L4 | other / 移除第EXPR        张照片 | button.compose-photo-remove | moments, ledger, favorites, moment-album / drawImages | public/features.js:533:265 |
| DOM-00532 | L4 | other / 第EXPR        张照片前移 | button | moments, ledger, favorites, moment-album / drawImages | public/features.js:533:435 |
| DOM-00533 | L4 | other / 第EXPR        张照片后移 | button | moments, ledger, favorites, moment-album / drawImages | public/features.js:533:607 |
| DOM-00536 | L4 | list-row / 邀请角色发动态 | #moment-generate | moments, moment-album, ledger, wallet, favorites, services / manageMoments | public/features.js:591:221 |
| DOM-00537 | L4 | other / 更换相册封面 | #moment-cover-change | moments, moment-album, ledger, wallet, favorites, services / previewCover | public/features.js:609:99 |
| DOM-00539 | L4 | other /  | #moment-cover-full | moments, moment-album, ledger, wallet, favorites, services / updatePreview | public/features.js:617:36 |
| DOM-00544 | L4 | other / {动态}{动态} | button.moment-notification | moments, moment-album, ledger, wallet, favorites, services / momentNotifications | public/features.js:704:15 |
| DOM-00547 | L4 | other / 发送 | button | moments, ledger, favorites, moment-album / commentMoment | public/features.js:821:215 |
| DOM-00548 | L4 | icon / 搜索我的朋友圈 | #moment-own-search | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:989:70 |
| DOM-00549 | L4 | icon / 更多 | #moment-own-more | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:989:179 |
| DOM-00550 | L4 | other / {动态}记一笔 | #ledger-add | ledger / renderLedger | public/features.js:1114:465 |
| DOM-00551 | L4 | other / {动态}拍照记账 | #ledger-recognize | ledger / renderLedger | public/features.js:1114:520 |
| DOM-00552 | L4 | other / {动态} | button.ledger-entry | ledger / renderLedger | public/features.js:1114:1149 |
| DOM-00558 | L4 | danger / 删除这笔账目 | #ledger-delete | moments, moment-album, ledger, wallet, favorites, services / editLedger | public/features.js:1127:70 |
| DOM-00566 | L4 | list-row /  | #wallet-balance | wallet / renderWallet | public/features.js:1215:8 |
| DOM-00567 | L4 | other / 零钱明细 | #wallet-details | moments, moment-album, ledger, wallet, favorites, services / walletBalance | public/features.js:1247:8 |
| DOM-00569 | L4 | other / {动态} | button | moments, moment-album, ledger, wallet, favorites, services / walletBalance | public/features.js:1252:44 |
| DOM-00570 | L4 | other / {动态} | button.wallet-transaction | moments, moment-album, ledger, wallet, favorites, services / walletBillRows | public/features.js:1284:25 |
| DOM-00574 | L4 | primary / 领取 | button.primary-btn.weui-btn.weui-btn_primary | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1297:92 |
| DOM-00575 | L4 | secondary / 退还 | button.secondary-btn | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1297:201 |
| DOM-00581 | L4 | other / 查看零钱明细{动态} | #payment-detail-bill | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1303:229 |
| DOM-00587 | L4 | other / {动态}{动态} | button.wallet-recipient | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1360:81 |
| DOM-00590 | L4 | other / EXPR | button.pay-key | moments, moment-album, ledger, wallet, favorites, services / key | public/features.js:1374:54 |
| DOM-00592 | L4 | other / 确定 | button.pay-key.pay-key-action | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1375:179 |
| DOM-00593 | L4 | other / 转账 | button.pay-key.pay-key-action.wallet-pay-confirm | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1375:268 |
| DOM-00595 | L4 | other / 添加转账说明 | #transfer-note-editor | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1376:60 |
| DOM-00599 | L4 | other / 取消 | button | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1376:401 |
| DOM-00600 | L4 | other / 确定 | #transfer-note-save | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1376:451 |
| DOM-00601 | L4 | list-row / 输入红包金额 | div.redpacket-amount-row | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:125 |
| DOM-00603 | L4 | other / 选择红包表情 | #redpacket-emoji | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:399 |
| DOM-00605 | L4 | other / 移除红包表情 | button | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:567 |
| DOM-00606 | L4 | list-row / 红包封面 | #redpacket-cover | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:646 |
| DOM-00607 | L4 | other / 塞钱进红包 | button.wallet-pay-confirm | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:887 |
| DOM-00610 | L4 | other / 搜索表情 | button | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:1107 |
| DOM-00611 | L4 | other / 收藏表情 | button | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:1231 |
| DOM-00612 | L4 | other / 收起表情面板 | button | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:1356 |
| DOM-00615 | L4 | other / 添加收藏表情 | button.add-sticker | moments, moment-album, ledger, wallet, favorites, services / drawStickers | public/features.js:1502:162 |
| DOM-00616 | L4 | other / 选择收藏表情 | button | moments, moment-album, ledger, wallet, favorites, services / drawStickers | public/features.js:1502:353 |
| DOM-00619 | L4 | other / EXPR | button | moments, moment-album, ledger, wallet, favorites, services / drawResults | public/features.js:1508:85 |
| DOM-00620 | L4 | other / 查看收藏图片 | button.favorite-image-button | moments, ledger, favorites, moment-album / favoriteBody | public/features.js:1543:24 |
| DOM-00622 | L4 | other / 播放收藏语音 | button.favorite-voice | moments, ledger, favorites, moment-album / favoriteBody | public/features.js:1544:71 |
| DOM-00623 | L4 | other / 查看收藏图片 | button.favorite-image-button | moments, ledger, favorites, moment-album / favoriteBody | public/features.js:1545:77 |
| DOM-00626 | L4 | other / 查看笔记第EXPR        张图片 | button.favorite-image-button | moments, ledger, favorites, moment-album / favoriteBody | public/features.js:1545:386 |
| DOM-00633 | L4 | other / {动态} | button | favorites / renderFavorites | public/features.js:1594:392 |
| DOM-00634 | L4 | other / 多选 | #favorite-select | favorites / renderFavorites | public/features.js:1594:647 |
| DOM-00637 | L4 | other / 全选 | #favorite-select-all | favorites / renderFavorites | public/features.js:1594:970 |
| DOM-00638 | L4 | other / 删除 | #favorite-delete-selected | favorites / renderFavorites | public/features.js:1594:1103 |
| DOM-00642 | L4 | other / 移除待办 | button | moments, ledger, favorites, moment-album / noteTodoFields | public/features.js:1683:226 |
| DOM-00649 | L4 | other / 添加待办 | #note-add-todo | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1692:540 |
| DOM-00651 | L4 | other / 预览笔记图片EXPR | button | moments, ledger, favorites, moment-album / drawImages | public/features.js:1714:113 |
| DOM-00653 | L4 | other / 移除笔记图片EXPR | button | moments, ledger, favorites, moment-album / drawImages | public/features.js:1714:253 |
| DOM-00654 | L4 | other / {动态} | button[data-feature-view="wallet"] | services / renderServices | public/features.js:1862:82 |
| DOM-00656 | L4 | other / {动态} | button[data-feature-view="ledger"] | services / renderServices | public/features.js:1862:262 |
| DOM-00667 | L4 | other / 我知道了 | #dismiss-notice | first-use-notice / show | public/first-use-notice.js:35:35 |
| DOM-00669 | L1 | other / 重新搜索 | button.search-result | global/shared / current.paint | public/history-search.js:44:34 |
| DOM-00671 | L1 | other / {动态} | button.search-result | global/shared / current.paint | public/history-search.js:46:68 |
| DOM-00687 | L3 | other / {动态} | button.lb-image-action | role-config:basic / image | public/life-basic.js:23:352 |
| DOM-00689 | L3 | switch-button /  | input | role-config:basic / field | public/life-basic.js:31:85 |
| DOM-00691 | L3 | other / 清空拍一拍后缀 | button | role-config:basic / field | public/life-basic.js:41:11 |
| DOM-00694 | L3 | switch-button /  | input | role-config:basic / region | public/life-basic.js:59:77 |
| DOM-00696 | L3 | other / 当前人设卡：{动态}› | button.lb-persona-link | role-config:basic / render | public/life-basic.js:67:79 |
| DOM-00702 | L3 | other / 填写人设或绑定人设卡 › | button.lb-persona-link | role-config:basic / render | public/life-basic.js:71:32 |
| DOM-00703 | L3 | other / 前往设定仓库 › | button.lb-persona-link | role-config:basic / render | public/life-basic.js:72:7 |
| DOM-00710 | L3 | other / 保留原图动画 | button.life-crop-keep-anim | profile, role-config / pick | public/life-crop.js:83:21 |
| DOM-00714 | L3 | other / 取消 | button.life-crop-btn | profile, role-config / pick | public/life-crop.js:96:11 |
| DOM-00715 | L3 | other / 还原 | button.life-crop-btn.life-crop-reset | profile, role-config / pick | public/life-crop.js:97:11 |
| DOM-00716 | L3 | other / 完成 | button.life-crop-btn.life-crop-confirm | profile, role-config / pick | public/life-crop.js:98:11 |
| DOM-00719 | L3 | other / {动态} | summary | role-config, life-workbench / fold | public/life-ui.js:35:101 |
| DOM-00720 | L3 | other / 查看第 EXPR       张朋友圈图片 | button.life-feed-image | role-config, life-workbench / feedImages | public/life-ui.js:61:84 |
| DOM-00722 | L3 | other / {动态} | button.life-now-outfit[data-life-action="outfitDetails"] | role-config, life-workbench / currentLife | public/life-ui.js:83:38 |
| DOM-00723 | L3 | other / 生成今日日程 | button.life-generate-today[data-life-action="generateToday"] | role-config, life-workbench / overview | public/life-ui.js:93:44 |
| DOM-00724 | L3 | other / 查看全天日程 | button.life-now-outfit[data-life-action="viewTimeline"] | role-config, life-workbench / overview | public/life-ui.js:95:17 |
| DOM-00727 | L3 | switch-button / 开启日程 | input | role-config, life-workbench / scheduleCard | public/life-ui.js:102:41 |
| DOM-00729 | L3 | other / 手动添加 | button[data-life-action="wardrobeAdd"] | role-config, life-workbench / wardrobeCard | public/life-ui.js:120:11 |
| DOM-00730 | L3 | other / 批量导入 | button[data-life-action="wardrobeImport"] | role-config, life-workbench / wardrobeCard | public/life-ui.js:121:11 |
| DOM-00732 | L3 | other / {动态} | button[data-life-action="wardrobeFilter"] | role-config, life-workbench / wardrobeCard | public/life-ui.js:125:10 |
| DOM-00733 | L3 | other / {动态} | button.life-album-month-toggle[data-life-action="wardrobeSeason"] | role-config, life-workbench / wardrobeCard | public/life-ui.js:127:9 |
| DOM-00735 | L3 | other / 上页 | button[data-life-action="wardrobePage"] | role-config, life-workbench / wardrobeCard | public/life-ui.js:129:11 |
| DOM-00736 | L3 | other / 跳转页码，当前第 EXPR    页，共 EXPR     页 | button[data-life-action="wardrobeJump"] | role-config, life-workbench / wardrobeCard | public/life-ui.js:130:11 |
| DOM-00737 | L3 | other / 下页 | button[data-life-action="wardrobePage"] | role-config, life-workbench / wardrobeCard | public/life-ui.js:131:11 |
| DOM-00739 | L3 | other / 编辑穿搭：EXPR | button.life-wardrobe-outfit[data-life-action="wardrobeEdit"] | role-config, life-workbench / wardrobeCard | public/life-ui.js:136:11 |
| DOM-00741 | L3 | other / 穿搭操作 | button[data-life-action="wardrobeMenu"] | role-config, life-workbench / wardrobeCard | public/life-ui.js:142:13 |
| DOM-00744 | L3 | other / {动态}–{动态} | summary | role-config, life-workbench / openTimeline | public/life-ui.js:187:11 |
| DOM-00745 | L3 | switch-button /  | input | role-config, life-workbench / outreachSetting | public/life-ui.js:220:96 |
| DOM-00750 | L3 | switch-button / 开启主动信息 | input | role-config, life-workbench / interactionCard | public/life-ui.js:240:41 |
| DOM-00753 | L3 | switch-button /  | input | role-config, life-workbench / interactionCard | public/life-ui.js:248:11 |
| DOM-00756 | L3 | other / 上页 | button | role-config, life-workbench / albumPager | public/life-ui.js:264:7 |
| DOM-00757 | L3 | other / 下页 | button | role-config, life-workbench / albumPager | public/life-ui.js:266:7 |
| DOM-00758 | L3 | other / {动态} | button | role-config, life-workbench / monthPicker | public/life-ui.js:271:7 |
| DOM-00759 | L3 | other / {动态} | button.life-album-day[data-life-action="albumDay"] | role-config, life-workbench / photoCard | public/life-ui.js:295:7 |
| DOM-00763 | L3 | switch-button /  | input | role-config, life-workbench / photoCard | public/life-ui.js:301:69 |
| DOM-00765 | L3 | other / {动态} | button.life-album-month-toggle[data-life-action="albumMonths"] | role-config, life-workbench / photoCard | public/life-ui.js:306:28 |
| DOM-00767 | L3 | other / 重试 | button[data-life-action="albumRetry"] | role-config, life-workbench / photoCard | public/life-ui.js:310:89 |
| DOM-00769 | L3 | other / 查看第 EXPR                   张照片 | button | role-config, life-workbench / loadPage | public/life-ui.js:357:11 |
| DOM-00772 | L3 | other / 重试 | button | role-config, life-workbench / loadPage | public/life-ui.js:360:104 |
| DOM-00773 | L3 | switch-button /  | input | role-config, life-workbench / toggle | public/life-ui.js:398:7 |
| DOM-00776 | L3 | switch-button / 开启自动发圈 | input | role-config, life-workbench / momentsCard | public/life-ui.js:416:41 |
| DOM-00778 | L3 | switch-button /  | input | role-config, life-workbench / momentsCard | public/life-ui.js:425:68 |
| DOM-00780 | L3 | other / {动态} | button.life-album-month-toggle[data-life-action="momentMonths"] | role-config, life-workbench / momentsCard | public/life-ui.js:431:24 |
| DOM-00783 | L3 | other / {动态}… | summary | role-config, life-workbench / momentsCard | public/life-ui.js:442:13 |
| DOM-00784 | L3 | other / 评论内容 | input | role-config, life-workbench / momentsCard | public/life-ui.js:447:11 |
| DOM-00785 | L3 | secondary / 发送 | button.secondary-btn[data-life-action="comment"] | role-config, life-workbench / momentsCard | public/life-ui.js:448:11 |
| DOM-00788 | L3 | other / 重试 | button[data-life-action="momentRetry"] | role-config, life-workbench / momentsCard | public/life-ui.js:462:90 |
| DOM-00793 | L3 | back / 返回 | button.back-btn[data-action="back"] | role-config, life-workbench / render | public/life-ui.js:475:45 |
| DOM-00795 | L3 | tab / {动态}{动态} | button.category-tab | role-config, life-workbench / categoryButton | public/life-ui.js:482:15 |
| DOM-00799 | L3 | back / 返回 | button.back-btn[data-action="back"] | role-config, life-workbench / render | public/life-ui.js:491:64 |
| DOM-00802 | L3 | other / 重试 | button.text-btn[data-life-action="retryLoad"] | role-config, life-workbench / render | public/life-ui.js:495:78 |
| DOM-00804 | L3 | primary / {动态} | button.life-save.primary-btn[data-life-action="saveAll"] | role-config, life-workbench / render | public/life-ui.js:495:212 |
| DOM-00805 | L3 | other / {动态} | button | role-config, life-workbench / perform | public/life-ui.js:695:10 |
| DOM-00807 | L3 | other / 跳转 | button | role-config, life-workbench / perform | public/life-ui.js:706:212 |
| DOM-00813 | L3 | other / {动态} | button | engine-home, providers / button | public/model-settings.js:272:42 |
| DOM-00815 | L3 | other / EXPR    ：EXPR | button.model-action | engine-home, providers / tool | public/model-settings.js:275:62 |
| DOM-00817 | L3 | switch-button / 启用 EXPR | button.inline-model-switch | engine-home, providers / rows | public/model-settings.js:292:37 |
| DOM-00820 | L3 | other / 添加 EXPR | button.model-action.add-candidate | engine-home, providers / rows | public/model-settings.js:296:355 |
| DOM-00823 | L3 | other / 一键修正 | button.provider-fix-btn | engine-home, providers / previewMarkup | public/model-settings.js:313:174 |
| DOM-00826 | L3 | other / 确认允许本机访问 | button.provider-local-btn | engine-home, providers / localAccessMarkup | public/model-settings.js:337:110 |
| DOM-00829 | L3 | other / {动态}{动态} | button.source-toggle | engine-home, providers / sourceCard | public/model-settings.js:348:31 |
| DOM-00830 | L3 | other / EXPR        更多操作 | button.more-btn | engine-home, providers / sourceCard | public/model-settings.js:348:354 |
| DOM-00835 | L3 | other / 高级配置 | summary | engine-home, providers / sourceCard | public/model-settings.js:352:106 |
| DOM-00837 | L3 | other / {动态} | button | engine-home, providers / sourceCard | public/model-settings.js:354:34 |
| DOM-00838 | L3 | other / 自定义模型 | button | engine-home, providers / sourceCard | public/model-settings.js:354:149 |
| DOM-00842 | L3 | other / 放弃草稿并读取最新配置 | button.provider-reset | engine-home, providers / sourceCard | public/model-settings.js:357:205 |
| DOM-00845 | L3 | other / {动态} | button.repo-entry | engine-home, providers / groupBody | public/model-settings.js:457:13 |
| DOM-00848 | L3 | tab / {动态}{动态} | button.repo-tab | engine-home, providers / render | public/model-settings.js:466:38 |
| DOM-00851 | L3 | back / 返回 | button.back-btn[data-action="back"] | engine-home, providers / render | public/model-settings.js:467:64 |
| DOM-00852 | L3 | other / {动态} | #model-relay | engine-home, providers / render | public/model-settings.js:469:9 |
| DOM-00855 | L3 | other / {动态}{动态} | button.provider-choice | engine-home, providers / chooseProvider | public/model-settings.js:579:15 |
| DOM-00857 | L3 | other / {动态}{动态} | button.model-test-mode | engine-home, providers / testCardModel | public/model-settings.js:646:116 |
| DOM-00859 | L3 | primary / {动态} | button.primary.model-test-run | engine-home, providers / testCardModel | public/model-settings.js:651:9 |
| DOM-00860 | L3 | close/cancel / 取消 | button.model-test-cancel | engine-home, providers / testCardModel | public/model-settings.js:652:9 |
| DOM-00862 | L3 | list-row / {动态} | button.model-preference-row | engine-home, providers / preferenceRow | public/model-settings.js:1200:13 |
| DOM-00865 | L3 | other / {动态} | summary | engine-home, providers / renderCaptionPrompt | public/model-settings.js:1215:9 |
| DOM-00867 | L3 | other / 保存 | button.link-action | engine-home, providers / renderCaptionPrompt | public/model-settings.js:1217:9 |
| DOM-00868 | L3 | list-row / {动态} | button.mh-row | engine-home, providers / coreRow | public/model-settings.js:1256:15 |
| DOM-00878 | L3 | list-row / 长对话整理策略 | summary.mh-row.mh-fold-summary | engine-home, providers / renderPreferences | public/model-settings.js:1290:11 |
| DOM-00879 | L3 | other / {动态} | button.mh-preset-opt | engine-home, providers / renderPreferences | public/model-settings.js:1298:41 |
| DOM-00881 | L3 | other / 微调上下文细节参数 | summary | engine-home, providers / renderPreferences | public/model-settings.js:1300:100 |
| DOM-00884 | L3 | other / 上移 EXPR | button | engine-home, providers / paint | public/model-settings.js:1347:392 |
| DOM-00885 | L3 | other / 下移 EXPR | button | engine-home, providers / paint | public/model-settings.js:1347:549 |
| DOM-00897 | L3 | primary / 仍要保存 | button.primary-btn.modal-submit | engine-home, providers / editRelay | public/model-settings.js:1457:263 |
| DOM-00899 | L3 | back / 返回 | button.back-btn[data-action="back"] | role-personas, role-persona-detail / heading | public/personas.js:15:87 |
| DOM-00900 | L3 | other / {动态} | button | role-personas, role-persona-detail / button | public/personas.js:16:42 |
| DOM-00953 | L3 | other / 清空搜索 | button | role-personas, role-persona-detail / chooseCity | public/personas.js:368:7 |
| DOM-00954 | L3 | list-row / {动态}{动态} | button.rp-city-row[name="region"] | role-personas, role-persona-detail / option | public/personas.js:378:44 |
| DOM-00955 | L3 | other / {动态} | button[name="region"] | role-personas, role-persona-detail / grid | public/personas.js:381:8 |
| DOM-00957 | L3 | list-row / 使用自定义地区：「{动态}」 已收录城市可查天气，其他地区按设定推演 | button.rp-city-row.rp-city-custom[name="region"] | role-personas, role-persona-detail / draw | public/personas.js:395:10 |
| DOM-00965 | L3 | other / 手动填写音色 ID | summary | role-personas, role-persona-detail / chooseVoice | public/personas.js:437:9 |
| DOM-00969 | L3 | secondary / 试听 | button.vw-btn-secondary | role-personas, role-persona-detail / chooseVoice | public/personas.js:443:9 |
| DOM-00970 | L3 | primary / 应用此 ID | button.vw-btn-primary | role-personas, role-persona-detail / chooseVoice | public/personas.js:444:9 |
| DOM-00971 | L3 | other / 全部 | button.vw-pill | role-personas, role-persona-detail / renderFilters | public/personas.js:570:17 |
| DOM-00972 | L3 | other / 收藏 | button.vw-pill | role-personas, role-persona-detail / renderFilters | public/personas.js:571:11 |
| DOM-00973 | L3 | other / {动态} | button.vw-pill | role-personas, role-persona-detail / renderFilters | public/personas.js:574:16 |
| DOM-00974 | L3 | list-row / 默认音色 | div.assignment-option.rp-option.rp-voice-row | role-personas, role-persona-detail / draw | public/personas.js:592:17 |
| DOM-00976 | L3 | list-row / {动态} | div.assignment-option.rp-option.rp-voice-row | role-personas, role-persona-detail / draw | public/personas.js:599:16 |
| DOM-00979 | L3 | list-row / {动态} | div.assignment-option.rp-option.rp-voice-row | role-personas, role-persona-detail / draw | public/personas.js:624:16 |
| DOM-00981 | L3 | other / EXPR | button | role-personas, role-persona-detail / draw | public/personas.js:628:13 |
| DOM-00983 | L3 | other / 设为主图 | button | role-personas, role-persona-detail / picture | public/personas.js:739:26 |
| DOM-00985 | L3 | other / 更换 | button | role-personas, role-persona-detail / picture | public/personas.js:741:50 |
| DOM-00986 | L3 | other / 移除 | button | role-personas, role-persona-detail / picture | public/personas.js:741:95 |
| DOM-00988 | L3 | list-row / {动态}{动态} | button.rp-quick-row | role-personas, role-persona-detail / row | public/personas.js:822:27 |
| DOM-01001 | L3 | other / 复制本机设备码 | button.skin-copy-btn | role-personas, role-persona-detail / openMarketActivation | public/personas.js:986:106 |
| DOM-01010 | L3 | secondary / {动态}上传 TXT | #rp-upload | role-personas, role-persona-detail / edit | public/personas.js:1089:291 |
| DOM-01015 | L3 | other / 取消 | button | role-personas, role-persona-detail / file.onchange | public/personas.js:1110:166 |
| DOM-01016 | L3 | other / 替换 | button | role-personas, role-persona-detail / file.onchange | public/personas.js:1110:211 |
| DOM-01030 | L1 | other / {动态}<span class="pipi-picker-value{动态}" id="{动态} | button.pipi-picker-trigger | global/shared / field | public/picker-sheet.js:21:479 |
| DOM-01031 | L1 | other / {动态} | button.pipi-picker-option | global/shared / open | public/picker-sheet.js:49:155 |
| DOM-01032 | L1 | other / EXPR | button | global/shared / paint | public/picker-sheet.js:71:55 |
| DOM-01033 | L1 | other / EXPR | button | global/shared / paint | public/picker-sheet.js:71:245 |
| DOM-01034 | L1 | other / {动态}月 | button | global/shared / paint | public/picker-sheet.js:73:148 |
| DOM-01035 | L1 | other / {动态} | button | global/shared / paint | public/picker-sheet.js:76:294 |
| DOM-01036 | L1 | other / {动态}{动态} | button | global/shared / column | public/picker-sheet.js:89:154 |
| DOM-01037 | L1 | other / 确定 | button.pipi-picker-confirm | global/shared / openTime | public/picker-sheet.js:90:162 |
| DOM-01039 | L3 | other / 重新读取 | button | role-reminders, engine-module:scheduler / overviewRows | public/reminder-ui.js:28:115 |
| DOM-01042 | L3 | list-row / {动态} | button.cell.plain-cell.reminder-overview-row | role-reminders, engine-module:scheduler / overviewRows | public/reminder-ui.js:35:8 |
| DOM-01044 | L3 | other / 上页 | button | role-reminders, engine-module:scheduler / overviewRows | public/reminder-ui.js:41:74 |
| DOM-01045 | L3 | other / 下页 | button | role-reminders, engine-module:scheduler / overviewRows | public/reminder-ui.js:41:219 |
| DOM-01051 | L3 | other / 编辑提醒：EXPR | button | role-reminders, engine-module:scheduler / renderJob | public/reminder-ui.js:142:63 |
| DOM-01052 | L3 | danger / 删除提醒：EXPR | button.danger | role-reminders, engine-module:scheduler / renderJob | public/reminder-ui.js:142:164 |
| DOM-01054 | L3 | other / 上页 | button | role-reminders, engine-module:scheduler / renderGroup | public/reminder-ui.js:150:82 |
| DOM-01055 | L3 | other / 下页 | button | role-reminders, engine-module:scheduler / renderGroup | public/reminder-ui.js:150:258 |
| DOM-01060 | L3 | other / 重新读取 | button | role-reminders, engine-module:scheduler / render | public/reminder-ui.js:158:96 |
| DOM-01062 | L3 | primary / 新建 | button.header-primary | role-reminders, engine-module:scheduler / render | public/reminder-ui.js:164:105 |
| DOM-01075 | L3 | other / 作息类型 | button.lb-voice | role-config:schedule, role-schedule / renderSleepProfile | public/schedule-ui.js:14:177 |
| DOM-01077 | L3 | other / {动态} | button | role-config:schedule, role-schedule / button | public/schedule-ui.js:34:47 |
| DOM-01082 | L3 | switch-button /  | input.switch | role-config:schedule, role-schedule / check | public/schedule-ui.js:37:85 |
| DOM-01096 | L3 | other / 恢复以前的生活档案 | summary | role-config:schedule, role-schedule / profileBody | public/schedule-ui.js:64:355 |
| DOM-01098 | L3 | primary / 保存生活档案 | button.primary-btn.weui-btn.weui-btn_primary | role-config:schedule, role-schedule / profileBody | public/schedule-ui.js:64:778 |
| DOM-01110 | L3 | other / 作息与生活变化 | summary | role-config:schedule, role-schedule / settingsBody | public/schedule-ui.js:69:535 |
| DOM-01111 | L3 | primary / 保存此好友设置 | button.primary-btn.weui-btn.weui-btn_primary | role-config:schedule, role-schedule / settingsBody | public/schedule-ui.js:69:697 |
| DOM-01115 | L3 | secondary / 查看日程 | button.secondary-btn | role-config:schedule, role-schedule / render | public/schedule-ui.js:70:923 |
| DOM-01117 | L3 | back / 返回 | button.back-btn[data-action="back"] | role-config:schedule, role-schedule / render | public/schedule-ui.js:71:64 |
| DOM-01120 | L3 | other / {动态} | button | role-config:schedule, role-schedule / render | public/schedule-ui.js:71:414 |
| DOM-01125 | L3 | other / 取消 | button | role-config:schedule, role-schedule / openWardrobeModal | public/schedule-ui.js:75:68 |
| DOM-01126 | L3 | other / 保存 | button | role-config:schedule, role-schedule / openWardrobeModal | public/schedule-ui.js:75:142 |
| DOM-01133 | L3 | other / {动态} | summary | role-config:schedule, role-schedule / fold | public/schedule-ui.js:180:118 |
| DOM-01135 | L3 | secondary / 查看 | button.secondary-btn | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:182:138 |
| DOM-01139 | L3 | other / {动态} | summary | role-config:schedule, role-schedule / row | public/schedule-ui.js:199:9 |
| DOM-01142 | L3 | secondary / 恢复 {动态} | button.secondary-btn[data-life-action="restoreProfileBackup"] | profile / renderProfile | public/schedule-ui.js:206:8 |
| DOM-01145 | L3 | other / 档案管理 | summary | profile / renderProfile | public/schedule-ui.js:212:9 |
| DOM-01146 | L3 | secondary / {动态} | button.secondary-btn[data-life-action="generateProfile"] | profile / renderProfile | public/schedule-ui.js:213:14 |
| DOM-01147 | L4 | other / 补全含义 | button | stickers, role-stickers / render | public/stickers.js:8:200 |
| DOM-01148 | L4 | other / 添加收藏表情 | button.add-sticker[data-action="add-sticker"] | stickers, role-stickers / render | public/stickers.js:8:295 |
| DOM-01150 | L4 | other / 查看表情含义 | button.sticker-library-image | stickers, role-stickers / render | public/stickers.js:8:452 |
| DOM-01152 | L4 | danger / 移除收藏表情 | button.sticker-delete-mark | stickers, role-stickers / render | public/stickers.js:8:604 |
| DOM-01160 | L4 | secondary / {动态} | button.secondary-btn.sticker-analyze | stickers, role-stickers / openDetail | public/stickers.js:13:694 |
| DOM-01164 | L3 | secondary / 重新读取 | button.secondary-btn | storage / render | public/storage-ui.js:26:140 |
| DOM-01167 | L3 | list-row / 保存时长 | button.cell.plain-cell.storage-retention | storage / render | public/storage-ui.js:29:95 |
| DOM-01170 | L3 | primary / {动态} | button.primary-btn.weui-btn.weui-btn_primary.storage-save | storage / render | public/storage-ui.js:29:462 |
| DOM-01173 | L3 | secondary / 重新读取 | button.secondary-btn | storage / render | public/storage-ui.js:29:776 |
| DOM-01183 | L3 | secondary / 重新读取 | button.secondary-btn | storage / render | public/storage-ui.js:31:397 |
| DOM-01184 | L3 | secondary / {动态} | button.secondary-btn.storage-native-clear | storage / render | public/storage-ui.js:31:483 |
| DOM-01194 | L3 | list-row / 网页程序更新 | summary.cell.plain-cell | about, settings / markup | public/updates.js:51:7 |
| DOM-01197 | L3 | secondary / 检查更新 | button.secondary-btn | about, settings / markup | public/updates.js:61:9 |
| DOM-01198 | L3 | primary / 立即更新 | button.primary-btn | about, settings / markup | public/updates.js:62:9 |
| DOM-01199 | L3 | secondary / 刷新页面 | button.secondary-btn | about, settings / markup | public/updates.js:63:9 |
| DOM-01204 | L4 | other / {动态}{动态} | button.usage-period | engine-usage / usageToolbar | public/usage-ui.js:77:40 |
| DOM-01206 | L4 | other / 统计说明 | button | engine-usage / usageBody | public/usage-ui.js:159:118 |
| DOM-01212 | L4 | other / 查看全部模型 | summary | engine-usage / usageBody | public/usage-ui.js:161:329 |
| DOM-01216 | L4 | list-row / {动态}{动态}{动态} | button.usage-log-row | engine-usage / logRows | public/usage-ui.js:175:85 |
| DOM-01220 | L4 | other / {动态}{动态} | button | engine-usage / logsBody | public/usage-ui.js:178:218 |
| DOM-01221 | L4 | other / {动态}{动态} | button | engine-usage / logsBody | public/usage-ui.js:178:327 |
| DOM-01223 | L4 | back / 返回 | button.back-btn[data-action="back"] | engine-usage / render | public/usage-ui.js:183:64 |
| DOM-01224 | L4 | icon / 刷新用量与日志 | button.icon-btn.usage-refresh | engine-usage / render | public/usage-ui.js:183:221 |
| DOM-01226 | L4 | other / 用量 | #usage-summary-tab | engine-usage / render | public/usage-ui.js:183:433 |
| DOM-01227 | L4 | other / 日志 | #usage-log-tab | engine-usage / render | public/usage-ui.js:183:572 |
| DOM-01228 | L4 | secondary / 复制体检单 | button.secondary-btn | engine-usage / render | public/usage-ui.js:183:865 |
| DOM-01245 | L3 | other / 全部渠道 | button.vw-pill | voice-warehouse / renderPillsHtml | public/voice-warehouse.js:104:17 |
| DOM-01246 | L3 | other / {动态} | button.vw-pill | voice-warehouse / renderPillsHtml | public/voice-warehouse.js:107:16 |
| DOM-01253 | L3 | primary / 重新加载 | button.primary-btn | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:117:136 |
| DOM-01257 | L3 | primary / 添加音色 | button.primary-btn | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:120:148 |
| DOM-01263 | L3 | list-row /  | button.vw-row-main | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:182:17 |
| DOM-01266 | L3 | other / EXPR | button | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:190:17 |
| DOM-01267 | L3 | icon / EXPR | button.vw-icon-btn | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:191:17 |
| DOM-01268 | L3 | icon / EXPR | button.vw-icon-btn.is-del | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:192:17 |
| DOM-01270 | L3 | back / 返回 | button.back-btn[data-action="back"] | voice-warehouse / render | public/voice-warehouse.js:207:38 |
| DOM-01271 | L3 | other / + 添加 | button.rp-save.vw-add-btn | voice-warehouse / render | public/voice-warehouse.js:209:38 |
| DOM-01273 | L3 | other / 全部 ( {动态}) | button | voice-warehouse / render | public/voice-warehouse.js:213:10 |
| DOM-01274 | L3 | other / 收藏 ( {动态}) | button | voice-warehouse / render | public/voice-warehouse.js:214:10 |
| DOM-01278 | L3 | primary / 去模型仓库配置 | button.vw-btn-primary | voice-warehouse / openAddSheet | public/voice-warehouse.js:411:12 |
| DOM-01279 | L3 | other / {动态} | button.vw-pill | voice-warehouse / openAddSheet | public/voice-warehouse.js:437:15 |
| DOM-01285 | L3 | other / 重新获取音色列表 | button.vw-refresh-btn | voice-warehouse / openAddSheet | public/voice-warehouse.js:442:111 |
| DOM-01289 | L3 | other /  | #vw-fetch-action | voice-warehouse / openAddSheet | public/voice-warehouse.js:449:10 |
| DOM-01296 | L3 | secondary / 试听确认 | button.vw-btn-secondary | voice-warehouse / openAddSheet | public/voice-warehouse.js:458:10 |
| DOM-01297 | L3 | primary / 存入音色仓库 | button.vw-btn-primary | voice-warehouse / openAddSheet | public/voice-warehouse.js:459:10 |
| DOM-01302 | L3 | list-row / {动态} | div.vw-fetched-row | voice-warehouse / renderFetched | public/voice-warehouse.js:563:17 |
| DOM-01303 | L3 | icon / EXPR | button.vw-icon-btn.is-play | voice-warehouse / renderFetched | public/voice-warehouse.js:565:14 |
| DOM-01304 | L3 | other / {动态} | button.vw-pill | voice-warehouse / openEditSheet | public/voice-warehouse.js:826:15 |
| DOM-01312 | L3 | other / 选择图片 | button | role-config:wardrobe / open | public/wardrobe-import.js:58:7 |
| DOM-01319 | L3 | other / 移除 EXPR | button | role-config:wardrobe / addRow | public/wardrobe-import.js:116:116 |
| DOM-01324 | L3 | other / 重试 | button | role-config:wardrobe / addRow | public/wardrobe-import.js:120:99 |
| DOM-01330 | L3 | back / 返回 | button.back-btn[data-action="back"] | worldbooks, worldbook-detail / heading | public/worldbooks.js:29:99 |
| DOM-01333 | L3 | other / {动态}{动态}条 | summary | worldbooks, worldbook-detail / group | public/worldbooks.js:120:79 |
| DOM-01336 | L3 | other / {动态}· {动态}· {动态}{动态} | summary | worldbooks, worldbook-detail / recentHtml | public/worldbooks.js:131:24 |
| DOM-01338 | L3 | other / 最近聊天记录 · 世界书用量 | summary | worldbooks, worldbook-detail / recentHtml | public/worldbooks.js:133:41 |
| DOM-01342 | L3 | other / 测触发 | button.wb-test-btn[data-wb-action="tester"] | worldbooks, worldbook-detail / <top-level> | public/worldbooks.js:155:23 |
| DOM-01343 | L3 | icon / 世界书设置 | button.icon-btn[data-wb-action="settings"] | worldbooks / renderShelf | public/worldbooks.js:160:58 |
| DOM-01345 | L3 | primary / {动态}{动态} | button.wb-quick-btn.wb-primary[data-wb-action="create-book"] | worldbooks / renderShelf | public/worldbooks.js:163:7 |
| DOM-01346 | L3 | other / {动态}导入 JSON | button.wb-quick-btn[data-wb-action="import-json"] | worldbooks / renderShelf | public/worldbooks.js:164:7 |
| DOM-01351 | L3 | other / {动态} | button.wb-card-main[data-wb-action="open-book"] | worldbooks / renderShelf | public/worldbooks.js:202:11 |
| DOM-01354 | L3 | switch-button / 启停EXPR | button.wb-switch-btn[data-wb-action="toggle-book"] | worldbooks / renderShelf | public/worldbooks.js:206:11 |
| DOM-01355 | L3 | other / {动态} | button.wb-card-tags[data-wb-action="open-book"] | worldbooks / renderShelf | public/worldbooks.js:208:9 |
| DOM-01359 | L3 | other / 进入词条 › | button.wb-card-link[data-wb-action="open-book"] | worldbooks / renderShelf | public/worldbooks.js:212:13 |
| DOM-01360 | L3 | other / EXPR             更多操作 | button.wb-card-more[data-wb-action="book-menu"] | worldbooks / renderShelf | public/worldbooks.js:213:13 |
| DOM-01362 | L3 | other / 恢复开启 | button[data-wb-action="resume-global"] | worldbooks / renderShelf | public/worldbooks.js:220:71 |
| DOM-01364 | L3 | other / 清除搜索 | button.search-clear[data-wb-action="clear-search"] | worldbooks / renderShelf | public/worldbooks.js:225:210 |
| DOM-01368 | L3 | icon / 添加词条 | button.icon-btn[data-wb-action="create-entry"] | worldbook-detail / renderBookDetail | public/worldbooks.js:235:38 |
| DOM-01369 | L3 | icon / 世界书操作 | button.icon-btn[data-wb-action="book-menu"] | worldbook-detail / renderBookDetail | public/worldbooks.js:236:41 |
| DOM-01371 | L3 | other / {动态}{动态} | button.wb-entry-open[data-wb-action="edit-entry"] | worldbook-detail / renderBookDetail | public/worldbooks.js:256:11 |
| DOM-01372 | L3 | switch-button / 启停EXPR | button.wb-switch-btn[data-wb-action="toggle-entry"] | worldbook-detail / renderBookDetail | public/worldbooks.js:262:13 |
| DOM-01373 | L3 | other / EXPR               操作 | button.wb-entry-more[data-wb-action="entry-menu"] | worldbook-detail / renderBookDetail | public/worldbooks.js:263:13 |
| DOM-01376 | L3 | other / · 修改范围 | button.wb-scope-pill[data-wb-action="edit-scope"] | worldbook-detail / renderBookDetail | public/worldbooks.js:274:13 |
| DOM-01377 | L3 | switch-button / 总开关 | button.wb-switch-btn[data-wb-action="toggle-book"] | worldbook-detail / renderBookDetail | public/worldbooks.js:276:11 |
| DOM-01380 | L3 | other / 全部 {动态} | button.wb-filter-pill[data-wb-action="filter-entry"] | worldbook-detail / renderBookDetail | public/worldbooks.js:283:11 |
| DOM-01381 | L3 | other / {动态}常驻 {动态} | button.wb-filter-pill[data-wb-action="filter-entry"] | worldbook-detail / renderBookDetail | public/worldbooks.js:284:11 |
| DOM-01382 | L3 | other / {动态}关键词 {动态} | button.wb-filter-pill[data-wb-action="filter-entry"] | worldbook-detail / renderBookDetail | public/worldbooks.js:285:11 |
| DOM-01386 | L3 | primary / ＋ 添加词条 | button.primary-btn.wb-empty-cta[data-wb-action="create-entry"] | worldbook-detail / renderBookDetail | public/worldbooks.js:296:13 |
| DOM-01388 | L3 | other / 精简 800 | button.wb-preset-btn | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:381:11 |
| DOM-01389 | L3 | other / 平衡 1500 | button.wb-preset-btn | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:382:11 |
| DOM-01390 | L3 | other / 丰富 3000 | button.wb-preset-btn | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:383:11 |
| DOM-01391 | L3 | other / 自定义 | button.wb-preset-btn | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:384:11 |
| DOM-01396 | L3 | other / 书脊颜色 | button.wb-swatch | worldbooks, worldbook-detail / openBookModal | public/worldbooks.js:488:48 |
| DOM-01401 | L3 | other / 所有朋友通用 | button | worldbooks, worldbook-detail / openBookModal | public/worldbooks.js:510:11 |
| DOM-01402 | L3 | other / 仅指定朋友生效 | button | worldbooks, worldbook-detail / openBookModal | public/worldbooks.js:511:11 |
| DOM-01406 | L3 | other / {动态}蓝灯常驻 | button | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:633:11 |
| DOM-01407 | L3 | other / {动态}绿灯关键词 | button | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:634:11 |
| DOM-01411 | L3 | other / 全屏写 ↗ | button | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:647:11 |
| DOM-01414 | L3 | other / 进阶规则（位置 · 权重 {动态} | summary | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:653:9 |
| DOM-01421 | L3 | other / 移除关键词EXPR | button | worldbooks, worldbook-detail / paintChips | public/worldbooks.js:773:98 |
| DOM-01423 | L3 | other / 所有朋友通用 | button | worldbooks, worldbook-detail / handleImportFile | public/worldbooks.js:977:11 |
| DOM-01424 | L3 | other / 稍后指定朋友 | button.is-active | worldbooks, worldbook-detail / handleImportFile | public/worldbooks.js:978:11 |
| DOM-01426 | L2 | other / {动态} | a.message-link | chat, chat-search, global-search / linkedMessageText | src/web/app/chat-actions.js:46:54 |
| DOM-01428 | L2 | other / {动态}{动态} | button.search-result | chat, chat-search, global-search / render | src/web/app/chat-actions.js:106:21 |
| DOM-01429 | L2 | other / 查看这条消息 | button.search-result | chat, chat-search, global-search / render | src/web/app/chat-actions.js:109:33 |
| DOM-01431 | L2 | other / {动态} | button.search-result.search-result--source | chat, chat-search, global-search / resultRow | src/web/app/chat-actions.js:132:74 |
| DOM-01436 | L4 | other / 清除搜索 | button.search-clear[data-action="clear-list-search"] | global-search / renderGlobalSearch | src/web/app/chat-actions.js:211:255 |
| DOM-01437 | L4 | header-text / 取消 | button.nav-text[data-action="cancel-global-search"] | global-search / renderGlobalSearch | src/web/app/chat-actions.js:211:385 |
| DOM-01439 | L4 | list-row / {动态}{动态} | button.cell[data-nav="role"] | global-search / renderGlobalSearch | src/web/app/chat-actions.js:211:569 |
| DOM-01445 | L2 | other / 清除搜索 | button.search-clear[data-action="clear-chat-search"] | chat-search / renderChatSearch | src/web/app/chat-actions.js:215:240 |
| DOM-01447 | L2 | other / {动态} | button | chat-search / renderChatSearch | src/web/app/chat-actions.js:215:757 |
| DOM-01448 | L2 | other / {动态} 清除 | button.chat-search-reset | chat-search / renderChatSearch | src/web/app/chat-actions.js:215:961 |
| DOM-01450 | L2 | other / EXPR | button.message-quote.quote-unavailable | chat, chat-search, global-search / renderMessageQuote | src/web/app/chat-actions.js:342:28 |
| DOM-01453 | L2 | other / 取消引用 | button[data-action="clear-quote"] | chat, chat-search, global-search / renderMessageQuote | src/web/app/chat-actions.js:353:71 |
| DOM-01454 | L2 | other / EXPR | button.message-quote | chat, chat-search, global-search / renderMessageQuote | src/web/app/chat-actions.js:354:13 |
| DOM-01458 | L2 | other / {动态}{动态} | button | chat, chat-search, global-search / topMenu | src/web/app/chat-actions.js:389:155 |
| DOM-01460 | L2 | other / 转发 | button[data-action="forward-selected"] | chat, chat-search, global-search / renderMessageSelection | src/web/app/chat-actions.js:488:55 |
| DOM-01461 | L2 | danger / 删除 | button.danger[data-action="delete-selected"] | chat, chat-search, global-search / renderMessageSelection | src/web/app/chat-actions.js:488:170 |
| DOM-01477 | L2 | other / {动态} | button | chat, chat-search, global-search / messageMenu | src/web/app/chat-actions.js:734:144 |
| DOM-01479 | L2 | other / {动态} | button.forward-entry-image | chat, chat-search, global-search / renderForwardEntries | src/web/app/chat-actions.js:780:44 |
| DOM-01480 | L2 | other /  | button.forward-entry-image | chat, chat-search, global-search / renderForwardEntries | src/web/app/chat-actions.js:780:190 |
| DOM-01482 | L2 | other / {动态}{动态}″ | button.forward-entry-voice | chat, chat-search, global-search / renderForwardEntries | src/web/app/chat-actions.js:781:40 |
| DOM-01483 | L2 | other / 聊天记录 · {动态}条 {动态} | button.forward-entry-nested | chat, chat-search, global-search / renderForwardEntries | src/web/app/chat-actions.js:781:418 |
| DOM-01489 | L2 | close/cancel / 关闭图片 | button.lightbox-close | chat, profile, stickers / lightbox | src/web/app/media-upload.js:332:233 |
| DOM-01491 | L2 | other / 转发 | button | chat, profile, stickers / lightbox | src/web/app/media-upload.js:332:429 |
| DOM-01492 | L2 | other / 收藏 | button | chat, profile, stickers / lightbox | src/web/app/media-upload.js:332:481 |
| DOM-01493 | L2 | other / 保存原图 | button.image-save | chat, profile, stickers / lightbox | src/web/app/media-upload.js:332:534 |
| DOM-01499 | L3 | other / 试穿EXPR | button.skin-swatch[data-action="skin-preview"] | skins / renderSkins | src/web/app/settings-pages.js:58:15 |
| DOM-01502 | L3 | other / {动态}当前正在使用「{动态}」 | button.skin-cta-btn.is-current | skins / renderSkins | src/web/app/settings-pages.js:72:10 |
| DOM-01503 | L3 | other / 应用「{动态}」 | button.skin-cta-btn.is-apply[data-action="skin-apply"] | skins / renderSkins | src/web/app/settings-pages.js:74:12 |
| DOM-01504 | L3 | other / 激活EXPR | button.skin-cta-btn.is-activate | skins / renderSkins | src/web/app/settings-pages.js:75:12 |
| DOM-01513 | L3 | tab / 我的皮肤 ( ) | button.skin-dock-tab[data-action="skin-tab-mine"] | skins / renderSkins | src/web/app/settings-pages.js:100:13 |
| DOM-01514 | L3 | tab / 皮肤市场 ( ) | button.skin-dock-tab[data-action="skin-tab-market"] | skins / renderSkins | src/web/app/settings-pages.js:101:13 |
| DOM-01516 | L3 | other / 复制本机设备码 | button.skin-copy-btn | settings, profile, skins, about, role-config, contact-settings, contact-permissions / activateSkin | src/web/app/settings-pages.js:187:106 |
| DOM-01525 | L3 | danger / 结束状态 | button.cell.centered-cell.danger[data-action="end-status"] | status / renderStatus | src/web/app/settings-pages.js:220:582 |
| DOM-01527 | L3 | list-row / {动态} | button.cell.status-history-row | status-history / renderStatusHistory | src/web/app/settings-pages.js:224:167 |
| DOM-01532 | L3 | other / 取消设置状态 | button.status-dismiss[data-action="cancel-status"] | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:117 |
| DOM-01536 | L3 | other / {动态}{动态} | button.status-selected[data-action="choose-status"] | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:396 |
| DOM-01543 | L3 | other / 就这样 | button.status-save | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:1034 |
| DOM-01546 | L3 | other / 取消设置状态 | button.status-dismiss[data-action="cancel-status"] | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:85 |
| DOM-01547 | L3 | other / 历史 | button.status-history-entry[data-action="status-history"] | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:200 |
| DOM-01551 | L3 | other / EXPR | button.status-tile | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:526 |
| DOM-01554 | L3 | other / 重试 | button.keepalive-action-btn | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:273:228 |
| DOM-01555 | L3 | other / 发一条测试提醒 | button.keepalive-action-btn | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:280:58 |
| DOM-01556 | L3 | other / {动态} | button.keepalive-action-btn | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:282:31 |
| DOM-01560 | L3 | switch-button /  | input.switch | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:291:87 |
| DOM-01567 | L3 | other / {动态} | button.keepalive-action-btn | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:296:154 |
| DOM-01569 | L3 | switch-button /  | input.switch | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:299:91 |
| DOM-01571 | L3 | other / 后台运行设置与提醒测试 | summary | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:300:133 |
| DOM-01573 | L3 | switch-button /  | input.switch | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:311:9 |
| DOM-01580 | L3 | other / {动态} | button.keepalive-action-btn.web-notify-test-btn | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:382:123 |
| DOM-01581 | L3 | other / {动态} | button.web-notify-test-btn | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:383:69 |
| DOM-01583 | L3 | switch-button /  | input.switch | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:384:125 |
| DOM-01586 | L3 | switch-button /  | input.switch | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:385:126 |
| DOM-01589 | L3 | other / 收不到提醒？排查与测试 | summary | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:386:78 |
| DOM-01593 | L3 | list-row / 消息提醒 | button.cell.plain-cell[data-nav="web-notifications"] | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:371 |
| DOM-01595 | L3 | list-row / 退出登录 | button.cell.centered-cell[data-action="logout"] | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:735 |
| DOM-01602 | L3 | list-row / {动态} | button.cell.plain-cell | status, settings, web-notifications, role-config, contact-settings, profile, profile-more / plainCell | src/web/app/settings-pages.js:478:63 |
| DOM-01603 | L3 | switch-button / {动态} | button.cell.plain-cell | contact-settings, contact-permissions / toggleCell | src/web/app/settings-pages.js:479:60 |
| DOM-01608 | L3 | danger / 删除角色 | button.cell.centered-cell.danger[data-action="delete-role"] | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:1065 |
| DOM-01612 | L3 | danger / 删除联系人 | button.cell.centered-cell.danger[data-action="delete-role"] | contact-settings / renderContactSettings | src/web/app/settings-pages.js:484:542 |
| DOM-01622 | L3 | list-row / {动态}{动态} | button.cell[data-nav="contact-permissions"] | blacklist / renderBlacklist | src/web/app/settings-pages.js:492:120 |
| DOM-01626 | L3 | list-row / 头像 | button.cell.plain-cell.profile-avatar-row[data-action="profile-avatar"] | profile / renderProfile | src/web/app/settings-pages.js:495:130 |
| DOM-01630 | L3 | secondary / 选择头像 | button.secondary-btn.block-btn | settings, profile, skins, about, role-config, contact-settings, contact-permissions / previewProfileAvatar | src/web/app/settings-pages.js:500:194 |
| DOM-01631 | L3 | secondary / 移除头像 | button.secondary-btn.block-btn | settings, profile, skins, about, role-config, contact-settings, contact-permissions / previewProfileAvatar | src/web/app/settings-pages.js:500:280 |
| DOM-01635 | L3 | secondary / 复制完整体检单 | button.secondary-btn | settings, profile, skins, about, role-config, contact-settings, contact-permissions / openConnectionDiagnostics | src/web/app/settings-pages.js:554:64 |
| DOM-01637 | L3 | list-row / 安卓 App 更新 | a.cell.plain-cell | about / renderAbout | src/web/app/settings-pages.js:616:59 |
| DOM-01638 | L3 | list-row / 源代码 | a.cell.plain-cell | about / renderAbout | src/web/app/settings-pages.js:617:22 |
| DOM-01640 | L3 | list-row / 连接诊断 | button.cell.plain-cell[data-action="connection-diagnostics"] | about / renderAbout | src/web/app/settings-pages.js:630:7 |
| DOM-01644 | L3 | other / 下载随包许可 | a | about / renderAbout | src/web/app/settings-pages.js:642:92 |
| DOM-01649 | L3 | list-row / 切换到独立单机模式 | a.cell.plain-cell | backup / renderBackup | src/web/app/settings-pages.js:654:327 |
| DOM-01651 | L3 | secondary / 从相册选择 | #pick-chat-background | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editChatBackground | src/web/app/settings-pages.js:674:68 |
| DOM-01652 | L3 | secondary / 恢复默认背景 | #clear-chat-background | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editChatBackground | src/web/app/settings-pages.js:674:162 |
| DOM-01656 | L3 | other / 上传头像 | #pick-avatar | settings, profile, skins, about, role-config, contact-settings, contact-permissions / avatarForm | src/web/app/settings-pages.js:723:40 |
| DOM-01658 | L3 | other / 移除头像 | #remove-avatar | settings, profile, skins, about, role-config, contact-settings, contact-permissions / avatarForm | src/web/app/settings-pages.js:723:270 |
| DOM-01666 | L3 | other / 上传朋友圈背景图 | #pick-role-cover | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:794:104 |
| DOM-01672 | L3 | other / {动态} | button | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:801:8 |
| DOM-01673 | L3 | other / 不使用人设卡 | button | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:802:8 |
| DOM-01690 | L3 | secondary / 刷新音色 | #role-voice-refresh | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:890:457 |
| DOM-01698 | L3 | other / 联系节奏微调（一般保持默认即可） | summary | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleOutreach | src/web/app/settings-pages.js:924:635 |
| DOM-01700 | L2 | other / {动态} | button.message-speech | chat / speechIndicator | src/web/app/voice-session.js:15:13 |
| DOM-01704 | L2 | other / 重试 | button | chat / renderVoiceTranscript | src/web/app/voice-session.js:29:106 |
| DOM-01711 | L2 | other / 取消 | button | chat / openVoiceConfirm | src/web/app/voice-session.js:298:597 |
| DOM-01712 | L2 | other / 改发原语音 | button | chat / openVoiceConfirm | src/web/app/voice-session.js:298:648 |
| DOM-01713 | L2 | other / 确认发送 | button | chat / openVoiceConfirm | src/web/app/voice-session.js:298:704 |

## 全部输入、文本框、原生选择、隐藏值、开关、上传

输入框与帮助/错误位置分别列出；自定义 picker 的共享 hidden input 和可点击 trigger 都保留，具体 select/date 调用在辅助函数表中。

| 控件类型 | 模板数 |
| --- | --- |
| input:checkbox | 53 |
| input:date | 1 |
| input:dynamic | 5 |
| input:file | 19 |
| input:hidden | 16 |
| input:number | 10 |
| input:password | 1 |
| input:radio | 12 |
| input:range | 1 |
| input:search | 16 |
| input:text | 33 |
| option | 1 |
| select | 1 |
| textarea | 29 |

| ID | 级别 | 类型 / 名称 | 选择器 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- | --- | --- |
| DOM-00012 | L3 | input:password / EXPR | input | account-security / password | public/account-ui.js:17:134 |
| DOM-00073 | L1 | textarea / {动态} | textarea | auth / field | public/app.js:1153:162 |
| DOM-00074 | L1 | input:dynamic /  | input | auth / field | public/app.js:1153:228 |
| DOM-00121 | L1 | input:search / 搜索联系人 | #list-search | contacts / renderContacts | public/app.js:2215:151 |
| DOM-00157 | L1 | input:date / EXPR | input | auth / exportChat | public/app.js:2265:80 |
| DOM-00171 | L3 | input:search / 搜索已有朋友的名字、屁屁机号或手机号 | #list-search | add-friend / renderAddFriend | public/app.js:2296:152 |
| DOM-00217 | L1 | input:search / 搜索表情 | #emoji-search | chat, auth / renderEmojiBoard | public/app.js:2535:81 |
| DOM-00245 | L1 | input:file /  | #chat-image-file | chat, auth / renderComposer | public/app.js:2677:899 |
| DOM-00246 | L1 | input:file /  | #sticker-file | chat, auth / renderComposer | public/app.js:2677:963 |
| DOM-00256 | L1 | input:checkbox / removeImage | input[name="removeImage"] | global/shared / edit | public/app.js:3696:171 |
| DOM-00259 | L1 | input:checkbox / removeQuote | input[name="removeQuote"] | global/shared / edit | public/app.js:3697:108 |
| DOM-00262 | L1 | textarea / content | textarea[name="content"] | global/shared / edit | public/app.js:3699:95 |
| DOM-00291 | L3 | textarea / EXPR | textarea | memories, engine-module, providers / field | public/engine-ui.js:127:156 |
| DOM-00292 | L3 | input:dynamic / EXPR | input | memories, engine-module, providers / field | public/engine-ui.js:127:231 |
| DOM-00303 | L3 | input:checkbox / EXPR | input.switch | engine-module, providers / renderSetting | public/engine-ui.js:342:58 |
| DOM-00306 | L3 | input:number / EXPR | input | engine-module, providers / renderSetting | public/engine-ui.js:347:95 |
| DOM-00308 | L3 | input:checkbox / EXPR | input.switch.weui-switch | engine-module, providers / fnSwitchRow | public/engine-ui.js:357:142 |
| DOM-00309 | L3 | input:hidden / EXPR | input | engine-module, providers / fnFieldRow | public/engine-ui.js:377:48 |
| DOM-00311 | L3 | input:number / EXPR | input | engine-module, providers / fnFieldRow | public/engine-ui.js:383:182 |
| DOM-00312 | L3 | textarea / EXPR | textarea | engine-module, providers / fnFieldRow | public/engine-ui.js:386:158 |
| DOM-00313 | L3 | input:text / EXPR | input | engine-module, providers / fnFieldRow | public/engine-ui.js:388:156 |
| DOM-00330 | L3 | input:hidden / detailPreset | input[name="detailPreset"] | engine-module, providers / renderFriendlyModule | public/engine-ui.js:434:9 |
| DOM-00348 | L3 | input:checkbox / enabled | input.switch.weui-switch[name="enabled"] | engine-module, providers / renderModule | public/engine-ui.js:507:9 |
| DOM-00350 | L3 | input:hidden / {动态}{动态} | input | engine-module, providers / controls | public/engine-ui.js:524:17 |
| DOM-00355 | L3 | input:checkbox / EXPR | input.switch.weui-switch | engine-module, providers / toggle | public/engine-ui.js:543:57 |
| DOM-00356 | L3 | input:text / EXPR | input | engine-module, providers / time | public/engine-ui.js:544:73 |
| DOM-00357 | L3 | input:number / EXPR | input | engine-module, providers / renderOutreachSettings | public/engine-ui.js:546:120 |
| DOM-00358 | L3 | textarea / EXPR | textarea | engine-module, providers / renderOutreachSettings | public/engine-ui.js:548:143 |
| DOM-00367 | L3 | input:checkbox / EXPR | input.switch.weui-switch | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / renderRow | public/engine-ui.js:633:11 |
| DOM-00368 | L3 | input:text / EXPR | input | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / renderRow | public/engine-ui.js:634:36 |
| DOM-00379 | L3 | input:file /  | #ref-image-input | providers / renderRoleReferences | public/engine-ui.js:697:22 |
| DOM-00407 | L3 | input:search / 搜索记忆 | #lm-search-input | memories, providers / renderLifeMemories | public/engine-ui.js:862:54 |
| DOM-00426 | L3 | input:search / 搜索记忆 | #lm-search-input | memories, providers / renderRoleMemories | public/engine-ui.js:891:58 |
| DOM-00432 | L3 | input:checkbox / importScope | input[name="importScope"] | memories, providers / renderRoleMemories | public/engine-ui.js:900:83 |
| DOM-00437 | L3 | input:checkbox / includeArchived | input[name="includeArchived"] | memories, providers / renderRoleMemories | public/engine-ui.js:901:246 |
| DOM-00440 | L3 | input:file /  | #lm-import-file | memories, providers / renderRoleMemories | public/engine-ui.js:903:195 |
| DOM-00451 | L3 | input:checkbox / clearKey | input[name="clearKey"] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editSource | public/engine-ui.js:944:375 |
| DOM-00453 | L3 | input:checkbox / capabilities | input[name="capabilities"] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:988:207 |
| DOM-00458 | L3 | textarea / extraBody | textarea[name="extraBody"] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:992:120 |
| DOM-00461 | L3 | input:hidden / model | input[name="model"] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:994:126 |
| DOM-00466 | L3 | input:checkbox / stickerIds | input[name="stickerIds"] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / addRoleStickers | public/engine-ui.js:1532:75 |
| DOM-00491 | L3 | input:search / 搜索我的朋友圈 | #moment-own-query | moments, moment-album, ledger, wallet, favorites, services / searchOwnMoments | public/features.js:182:125 |
| DOM-00514 | L3 | input:checkbox / EXPR | input | moments, moment-album, ledger, wallet, favorites, services / pickMomentTags | public/features.js:421:323 |
| DOM-00516 | L3 | input:search / 搜索朋友 | #moment-picker-query | moments, moment-album, ledger, wallet, favorites, services / pickMomentFriends | public/features.js:440:114 |
| DOM-00519 | L3 | input:checkbox / 选择EXPR | input | moments, moment-album, ledger, wallet, favorites, services / pickMomentFriends | public/features.js:440:529 |
| DOM-00524 | L3 | textarea / content | textarea.moment-compose-text[name="content"] | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:510:80 |
| DOM-00525 | L3 | input:file /  | #moment-image-input | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:510:454 |
| DOM-00526 | L3 | input:text / location | #moment-location | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:510:642 |
| DOM-00538 | L3 | input:file /  | #moment-cover-file | moments, moment-album, ledger, wallet, favorites, services / previewCover | public/features.js:609:161 |
| DOM-00546 | L3 | textarea / content | textarea[name="content"] | moments, ledger, favorites, moment-album / commentMoment | public/features.js:821:32 |
| DOM-00555 | L3 | input:text / amountEXPR | input | moments, moment-album, ledger, wallet, favorites, services / ledgerFields | public/features.js:1118:189 |
| DOM-00556 | L3 | input:text / merchantEXPR | input | moments, moment-album, ledger, wallet, favorites, services / ledgerFields | public/features.js:1118:576 |
| DOM-00557 | L3 | input:text / noteEXPR | input | moments, moment-album, ledger, wallet, favorites, services / ledgerFields | public/features.js:1118:793 |
| DOM-00560 | L3 | input:file /  | #receipt-file | moments, moment-album, ledger, wallet, favorites, services / recognizeLedger | public/features.js:1133:280 |
| DOM-00563 | L3 | input:checkbox / include-EXPR | input | moments, moment-album, ledger, wallet, favorites, services / recognizeLedger | public/features.js:1170:154 |
| DOM-00589 | L3 | input:hidden / amount | input[name="amount"] | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1373:121 |
| DOM-00594 | L3 | input:hidden / note | input[name="note"] | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1376:27 |
| DOM-00597 | L3 | input:text / 转账说明 | #transfer-note-draft | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1376:262 |
| DOM-00602 | L3 | input:text / note | input[name="note"] | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:321 |
| DOM-00613 | L3 | input:file /  | input | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:1497 |
| DOM-00618 | L3 | input:search / 搜索红包表情 | input | moments, moment-album, ledger, wallet, favorites, services / drawStickers | public/features.js:1505:71 |
| DOM-00629 | L3 | input:checkbox /  | input.favorite-check | moments, moment-album, ledger, wallet, favorites, services / html | public/features.js:1581:236 |
| DOM-00631 | L3 | input:search / 搜索收藏 | #favorite-search | favorites / renderFavorites | public/features.js:1594:169 |
| DOM-00640 | L3 | input:checkbox / 已完成 | input | moments, ledger, favorites, moment-album / noteTodoFields | public/features.js:1683:44 |
| DOM-00641 | L3 | input:text / 待办内容 | input | moments, ledger, favorites, moment-album / noteTodoFields | public/features.js:1683:122 |
| DOM-00644 | L3 | textarea / content | textarea[name="content"] | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1692:67 |
| DOM-00648 | L3 | input:file /  | #note-image-input | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1692:465 |
| DOM-00688 | L3 | input:file /  | input | role-config:basic / image | public/life-basic.js:23:479 |
| DOM-00689 | L3 | input:checkbox /  | input | role-config:basic / field | public/life-basic.js:31:85 |
| DOM-00690 | L3 | input:text / 拍一拍后缀 | input | role-config:basic / field | public/life-basic.js:40:11 |
| DOM-00692 | L3 | input:text /  | input | role-config:basic / field | public/life-basic.js:48:19 |
| DOM-00693 | L3 | textarea / {动态} | textarea | role-config:basic / field | public/life-basic.js:50:65 |
| DOM-00694 | L3 | input:checkbox /  | input | role-config:basic / region | public/life-basic.js:59:77 |
| DOM-00713 | L3 | input:range / 图片缩放 | input | profile, role-config / pick | public/life-crop.js:92:11 |
| DOM-00727 | L3 | input:checkbox / 开启日程 | input | role-config, life-workbench / scheduleCard | public/life-ui.js:102:41 |
| DOM-00745 | L3 | input:checkbox /  | input | role-config, life-workbench / outreachSetting | public/life-ui.js:220:96 |
| DOM-00746 | L3 | textarea / {动态} | textarea | role-config, life-workbench / outreachSetting | public/life-ui.js:221:96 |
| DOM-00747 | L3 | input:dynamic /  | input | role-config, life-workbench / outreachSetting | public/life-ui.js:224:76 |
| DOM-00750 | L3 | input:checkbox / 开启主动信息 | input | role-config, life-workbench / interactionCard | public/life-ui.js:240:41 |
| DOM-00753 | L3 | input:checkbox /  | input | role-config, life-workbench / interactionCard | public/life-ui.js:248:11 |
| DOM-00763 | L3 | input:checkbox /  | input | role-config, life-workbench / photoCard | public/life-ui.js:301:69 |
| DOM-00773 | L3 | input:checkbox /  | input | role-config, life-workbench / toggle | public/life-ui.js:398:7 |
| DOM-00776 | L3 | input:checkbox / 开启自动发圈 | input | role-config, life-workbench / momentsCard | public/life-ui.js:416:41 |
| DOM-00777 | L3 | input:number / 条 | input | role-config, life-workbench / momentsCard | public/life-ui.js:421:44 |
| DOM-00778 | L3 | input:checkbox /  | input | role-config, life-workbench / momentsCard | public/life-ui.js:425:68 |
| DOM-00784 | L3 | input:text / 评论内容 | input | role-config, life-workbench / momentsCard | public/life-ui.js:447:11 |
| DOM-00806 | L3 | input:number / page | input[name="page"] | role-config, life-workbench / perform | public/life-ui.js:706:73 |
| DOM-00810 | L3 | input:dynamic / EXPR | input | engine-home, providers / input | public/model-settings.js:101:126 |
| DOM-00811 | L3 | input:radio / EXPR | input | engine-home, providers / markup | public/model-settings.js:123:243 |
| DOM-00824 | L3 | select / protocol | select[name="protocol"] | engine-home, providers / protocolField | public/model-settings.js:332:74 |
| DOM-00825 | L3 | option / {动态} | option | engine-home, providers / protocolField | public/model-settings.js:332:114 |
| DOM-00836 | L3 | input:checkbox / clearKey | input[name="clearKey"] | engine-home, providers / sourceCard | public/model-settings.js:352:154 |
| DOM-00839 | L3 | input:search / 搜索模型 | input | engine-home, providers / sourceCard | public/model-settings.js:355:34 |
| DOM-00854 | L3 | input:search / 搜索服务商 | #model-provider-search | engine-home, providers / chooseProvider | public/model-settings.js:577:44 |
| DOM-00866 | L3 | textarea / prompt | #caption-prompt | engine-home, providers / renderCaptionPrompt | public/model-settings.js:1216:9 |
| DOM-00883 | L3 | input:checkbox /  | input | engine-home, providers / paint | public/model-settings.js:1347:255 |
| DOM-00887 | L3 | textarea / value | textarea[name="value"] | engine-home, providers / editCompression | public/model-settings.js:1364:79 |
| DOM-00888 | L3 | input:number / value | input[name="value"] | engine-home, providers / editCompression | public/model-settings.js:1364:259 |
| DOM-00950 | L3 | input:text / value | input[name="value"] | role-personas, role-persona-detail / editName | public/personas.js:257:52 |
| DOM-00951 | L3 | input:checkbox / book | input[name="book"] | role-personas, role-persona-detail / pickBooks | public/personas.js:277:7 |
| DOM-00952 | L3 | input:text / city | input[name="city"] | role-personas, role-persona-detail / chooseCity | public/personas.js:367:7 |
| DOM-00966 | L3 | input:text / 手动填写音色 ID | #rp-manual-voice-id | role-personas, role-persona-detail / chooseVoice | public/personas.js:439:9 |
| DOM-00967 | L3 | input:text / 手动音色备注名 | #rp-manual-voice-name | role-personas, role-persona-detail / chooseVoice | public/personas.js:440:9 |
| DOM-00975 | L3 | input:radio / voice | input[name="voice"] | role-personas, role-persona-detail / draw | public/personas.js:594:11 |
| DOM-00978 | L3 | input:radio / voice | input[name="voice"] | role-personas, role-persona-detail / draw | public/personas.js:601:13 |
| DOM-00982 | L3 | input:radio / voice | input[name="voice"] | role-personas, role-persona-detail / draw | public/personas.js:629:13 |
| DOM-00987 | L3 | textarea / prompt | textarea[name="prompt"] | role-personas, role-persona-detail / writePrompt | public/personas.js:766:26 |
| DOM-00991 | L3 | input:text / 搜索设定 | #rp-search | role-personas, role-persona-detail / render | public/personas.js:902:186 |
| DOM-01005 | L3 | input:text / code | input[name="code"] | role-personas, role-persona-detail / openMarketActivation | public/personas.js:988:69 |
| DOM-01008 | L3 | input:text / name | input[name="name"] | role-personas, role-persona-detail / edit | public/personas.js:1089:123 |
| DOM-01011 | L3 | input:file /  | #rp-file | role-personas, role-persona-detail / edit | public/personas.js:1089:385 |
| DOM-01012 | L3 | textarea / prompt | textarea.rp-textarea[name="prompt"] | role-personas, role-persona-detail / edit | public/personas.js:1089:455 |
| DOM-01019 | L3 | input:text / name | input[name="name"] | role-personas, role-persona-detail / createFolder | public/personas.js:1127:84 |
| DOM-01021 | L3 | input:radio / folderId | input[name="folderId"] | role-personas, role-persona-detail / move | public/personas.js:1135:172 |
| DOM-01023 | L3 | input:checkbox / roleIds | input[name="roleIds"] | role-personas, role-persona-detail / bindFriends | public/personas.js:1142:101 |
| DOM-01026 | L3 | textarea / prompt | textarea[name="prompt"] | role-personas, role-persona-detail / editRolePrompt | public/personas.js:1164:192 |
| DOM-01029 | L1 | input:hidden / {动态} | input.pipi-picker-input | global/shared / field | public/picker-sheet.js:21:72 |
| DOM-01065 | L3 | textarea / note | textarea[name="note"] | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:188:70 |
| DOM-01067 | L3 | input:radio / repeat | input[name="repeat"] | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:189:160 |
| DOM-01069 | L3 | input:checkbox / weekday | input[name="weekday"] | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:192:178 |
| DOM-01072 | L3 | input:number / hours | input[name="hours"] | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:193:101 |
| DOM-01074 | L3 | input:hidden / sleepProfile | input[name="sleepProfile"] | role-config:schedule, role-schedule / renderSleepProfile | public/schedule-ui.js:14:83 |
| DOM-01080 | L3 | textarea / EXPR | textarea | role-config:schedule, role-schedule / input | public/schedule-ui.js:35:266 |
| DOM-01081 | L3 | input:dynamic / EXPR | input | role-config:schedule, role-schedule / input | public/schedule-ui.js:35:379 |
| DOM-01082 | L3 | input:checkbox / EXPR | input.switch | role-config:schedule, role-schedule / check | public/schedule-ui.js:37:85 |
| DOM-01129 | L3 | input:checkbox / seasons | input[name="seasons"] | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:90:326 |
| DOM-01131 | L3 | input:file /  | #schedule-image-file | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:90:667 |
| DOM-01140 | L3 | textarea / EXPR | textarea | role-config:schedule, role-schedule / row | public/schedule-ui.js:200:9 |
| DOM-01154 | L3 | input:file /  | #sticker-file | stickers, role-stickers / render | public/stickers.js:8:997 |
| DOM-01156 | L3 | textarea / meaning | textarea[name="meaning"] | stickers, role-stickers / openDetail | public/stickers.js:13:242 |
| DOM-01157 | L3 | input:text / tags | input[name="tags"] | stickers, role-stickers / openDetail | public/stickers.js:13:370 |
| DOM-01158 | L3 | textarea / usage | textarea[name="usage"] | stickers, role-stickers / openDetail | public/stickers.js:13:492 |
| DOM-01218 | L3 | input:search / 搜索日志 | #usage-search | engine-usage / logsBody | public/usage-ui.js:178:76 |
| DOM-01275 | L3 | input:search / 搜索音色 | #vw-search | voice-warehouse / render | public/voice-warehouse.js:216:37 |
| DOM-01292 | L3 | input:text / voiceId | #vw-add-voice-id | voice-warehouse / openAddSheet | public/voice-warehouse.js:454:87 |
| DOM-01294 | L3 | input:text / name | #vw-add-voice-name | voice-warehouse / openAddSheet | public/voice-warehouse.js:455:88 |
| DOM-01309 | L3 | input:text / voiceId | #vw-edit-voice-id | voice-warehouse / openEditSheet | public/voice-warehouse.js:830:85 |
| DOM-01311 | L3 | input:text / name | #vw-edit-voice-name | voice-warehouse / openEditSheet | public/voice-warehouse.js:831:86 |
| DOM-01314 | L3 | input:file /  | input | role-config:wardrobe / open | public/wardrobe-import.js:60:7 |
| DOM-01321 | L3 | textarea / 穿搭描述 | textarea | role-config:wardrobe / addRow | public/wardrobe-import.js:117:120 |
| DOM-01322 | L3 | input:checkbox / {动态} | input | role-config:wardrobe / addRow | public/wardrobe-import.js:119:108 |
| DOM-01341 | L3 | input:text / 输入模拟聊天内容 | input.wb-tester-input | worldbooks, worldbook-detail / renderTesterBox | public/worldbooks.js:149:7 |
| DOM-01344 | L3 | input:file /  | #wb-import-file | worldbooks / renderShelf | public/worldbooks.js:161:24 |
| DOM-01363 | L3 | input:search / 搜索世界书 | #wb-search | worldbooks / renderShelf | public/worldbooks.js:225:86 |
| DOM-01387 | L3 | input:checkbox / enabled | input[name="enabled"] | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:376:40 |
| DOM-01392 | L3 | input:number / tokenBudget | input[name="tokenBudget"] | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:387:11 |
| DOM-01393 | L3 | input:number / scanDepth | input[name="scanDepth"] | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:394:9 |
| DOM-01394 | L3 | input:checkbox / recursive | input[name="recursive"] | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:398:40 |
| DOM-01395 | L3 | input:checkbox / affectMoments | input[name="affectMoments"] | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:402:40 |
| DOM-01397 | L3 | input:checkbox / roleIds | input[name="roleIds"] | worldbooks, worldbook-detail / openBookModal | public/worldbooks.js:490:55 |
| DOM-01398 | L3 | input:text / name | input[name="name"] | worldbooks, worldbook-detail / openBookModal | public/worldbooks.js:496:9 |
| DOM-01399 | L3 | input:text / description | input[name="description"] | worldbooks, worldbook-detail / openBookModal | public/worldbooks.js:500:9 |
| DOM-01400 | L3 | input:hidden / accent | input[name="accent"] | worldbooks, worldbook-detail / openBookModal | public/worldbooks.js:505:9 |
| DOM-01403 | L3 | input:hidden / scope | input[name="scope"] | worldbooks, worldbook-detail / openBookModal | public/worldbooks.js:513:9 |
| DOM-01404 | L3 | textarea / 设定内容 | textarea | worldbooks, worldbook-detail / openWriter | public/worldbooks.js:583:32 |
| DOM-01405 | L3 | input:text / title | input[name="title"] | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:628:9 |
| DOM-01408 | L3 | input:hidden / constant | input[name="constant"] | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:636:9 |
| DOM-01409 | L3 | input:hidden / keywordChips | input[name="keywordChips"] | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:640:11 |
| DOM-01410 | L3 | textarea / keys | textarea.wb-key-input[name="keys"] | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:641:11 |
| DOM-01412 | L3 | textarea / content | textarea.wb-textarea[name="content"] | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:649:9 |
| DOM-01415 | L3 | input:number / order | input[name="order"] | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:662:13 |
| DOM-01416 | L3 | input:checkbox / caseSensitive | input[name="caseSensitive"] | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:674:44 |
| DOM-01417 | L3 | textarea / secondaryKeys | textarea.wb-key-input[name="secondaryKeys"] | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:681:13 |
| DOM-01418 | L3 | input:checkbox / allowInbound | input[name="allowInbound"] | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:685:44 |
| DOM-01419 | L3 | input:checkbox / allowOutbound | input[name="allowOutbound"] | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:689:44 |
| DOM-01422 | L3 | input:text / name | input[name="name"] | worldbooks, worldbook-detail / handleImportFile | public/worldbooks.js:972:9 |
| DOM-01425 | L3 | input:hidden / scope | input[name="scope"] | worldbooks, worldbook-detail / handleImportFile | public/worldbooks.js:980:9 |
| DOM-01435 | L3 | input:search / 搜索联系人、聊天记录、朋友圈、收藏和记忆 | #list-search | global-search / renderGlobalSearch | src/web/app/chat-actions.js:211:103 |
| DOM-01444 | L2 | input:search / 搜索聊天内容 | #chat-search | chat-search / renderChatSearch | src/web/app/chat-actions.js:215:114 |
| DOM-01462 | L2 | input:radio / targetRoleId | input[name="targetRoleId"] | chat, chat-search, global-search / forwardMessages | src/web/app/chat-actions.js:512:202 |
| DOM-01465 | L2 | input:radio / mode | input[name="mode"] | chat, chat-search, global-search / forwardMessages | src/web/app/chat-actions.js:514:173 |
| DOM-01466 | L2 | input:radio / mode | input[name="mode"] | chat, chat-search, global-search / forwardMessages | src/web/app/chat-actions.js:514:295 |
| DOM-01472 | L2 | input:checkbox / EXPR | input | chat, chat-search, global-search / option | src/web/app/chat-actions.js:681:121 |
| DOM-01475 | L2 | textarea / content | textarea[name="content"] | chat, chat-search, global-search / edit | src/web/app/chat-actions.js:683:9 |
| DOM-01494 | L2 | input:radio / targetRoleId | input[name="targetRoleId"] | chat, profile, stickers / forward.onclick | src/web/app/media-upload.js:384:269 |
| DOM-01501 | L3 | input:radio / appearance-skin | input[name="appearance-skin"] | skins / renderSkins | src/web/app/settings-pages.js:69:39 |
| DOM-01535 | L3 | input:hidden / preset | input[name="preset"] | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:321 |
| DOM-01538 | L3 | textarea / description | textarea[name="description"] | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:617 |
| DOM-01560 | L3 | input:checkbox /  | input.switch | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:291:87 |
| DOM-01569 | L3 | input:checkbox /  | input.switch | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:299:91 |
| DOM-01573 | L3 | input:checkbox /  | input.switch | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:311:9 |
| DOM-01583 | L3 | input:checkbox /  | input.switch | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:384:125 |
| DOM-01586 | L3 | input:checkbox /  | input.switch | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:385:126 |
| DOM-01632 | L3 | input:file /  | input | settings, profile, skins, about, role-config, contact-settings, contact-permissions / previewProfileAvatar | src/web/app/settings-pages.js:500:421 |
| DOM-01633 | L3 | input:text / patText | input[name="patText"] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfileField | src/web/app/settings-pages.js:535:55 |
| DOM-01653 | L3 | input:file /  | #chat-background-file | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editChatBackground | src/web/app/settings-pages.js:674:258 |
| DOM-01657 | L3 | input:file / {动态} | #avatar-file | settings, profile, skins, about, role-config, contact-settings, contact-permissions / avatarForm | src/web/app/settings-pages.js:723:176 |
| DOM-01660 | L3 | input:radio / gender | input[name="gender"] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfileGender | src/web/app/settings-pages.js:780:217 |
| DOM-01663 | L3 | input:text / patText | input[name="patText"] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:793:7 |
| DOM-01668 | L3 | input:hidden / cover | input[name="cover"] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:794:255 |
| DOM-01669 | L3 | input:file /  | #role-cover-file | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:794:311 |
| DOM-01671 | L3 | input:hidden / rolePersonaId | input[name="rolePersonaId"] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:800:35 |
| DOM-01676 | L3 | input:checkbox / momentsAutoEnabled | input[name="momentsAutoEnabled"] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:804:129 |
| DOM-01679 | L3 | input:checkbox / outreachEnabled | input[name="outreachEnabled"] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:805:128 |
| DOM-01686 | L3 | input:checkbox / voiceEnabled | input[name="voiceEnabled"] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:890:101 |
| DOM-01693 | L3 | input:checkbox / outreachEnabled | input[name="outreachEnabled"] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleOutreach | src/web/app/settings-pages.js:924:110 |
| DOM-01696 | L3 | input:checkbox / momentsAutoEnabled | input[name="momentsAutoEnabled"] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleOutreach | src/web/app/settings-pages.js:924:301 |
| DOM-01709 | L2 | textarea / 确认发送的文字 | textarea.voice-confirm-text | chat / openVoiceConfirm | src/web/app/voice-session.js:298:409 |

## 全部表单标签、帮助、错误与提示模板

| ID | 级别 | 标签 / 文案 | 选择器 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- | --- | --- |
| DOM-00006 | L3 | {动态} | p.page-note | account-security / render | public/account-ui.js:14:936 |
| DOM-00007 | L3 | 正在更新登录设备… | p.page-note | account-security / render | public/account-ui.js:14:1043 |
| DOM-00008 | L3 | {动态} | p.page-note | account-security / render | public/account-ui.js:14:1091 |
| DOM-00010 | L3 | {动态} | label.form-field | account-security / password | public/account-ui.js:17:67 |
| DOM-00011 | L3 | {动态} | span.field-label | account-security / password | public/account-ui.js:17:93 |
| DOM-00013 | L3 | 新密码至少 8 位。修改后，其他设备需要重新登录。 | p.page-note | account-security / password | public/account-ui.js:17:280 |
| DOM-00063 | L1 |  | div.modal-error | auth / openModal | public/app.js:942:497 |
| DOM-00068 | L1 |  | div.modal-error | auth / confirmDialog | public/app.js:1123:355 |
| DOM-00071 | L1 | {动态} | label.form-field | auth / field | public/app.js:1153:13 |
| DOM-00072 | L1 | {动态} | span.field-label | auth / field | public/app.js:1153:91 |
| DOM-00075 | L1 | {动态} | span.field-help | auth / field | public/app.js:1153:333 |
| DOM-00076 | L1 | {动态}{动态} | div.form-field | global/shared / selectField | public/app.js:1156:13 |
| DOM-00077 | L1 | {动态} | span.field-help | global/shared / selectField | public/app.js:1156:146 |
| DOM-00143 | L1 | 可在好友资料的「设置备注和标签」中添加或修改 | p.page-note.contact-tags-note | contact-tags, tag-contacts, auth / renderContactTags | public/app.js:2239:857 |
| DOM-00155 | L1 | {动态}（可选） | label.form-field | auth / exportChat | public/app.js:2265:8 |
| DOM-00156 | L1 | {动态}（可选） | span.field-label | auth / exportChat | public/app.js:2265:34 |
| DOM-00180 | L4 | 与 的明确记忆。这些内容会随该角色的对话提供给模型。 | p.page-note | memories / renderMemories | public/app.js:2301:119 |
| DOM-00194 | L1 | {动态} | span.payment-note | chat, auth / messageRow | public/app.js:2400:129 |
| DOM-00204 | L1 | 语音已过期 | p.expired-voice-note | chat, auth / messageRow | public/app.js:2411:762 |
| DOM-00253 | L1 | 移除图片 | label.form-field.check-row | global/shared / edit | public/app.js:3696:33 |
| DOM-00255 | L1 | 移除图片 | span.field-label | global/shared / edit | public/app.js:3696:134 |
| DOM-00257 | L1 | 取消引用 | label.form-field.check-row | global/shared / edit | public/app.js:3697:35 |
| DOM-00258 | L1 | 取消引用 | span.field-label | global/shared / edit | public/app.js:3697:71 |
| DOM-00260 | L1 | 消息内容 | label.form-field | global/shared / edit | public/app.js:3699:9 |
| DOM-00261 | L1 | 消息内容 | #failed-send-label | global/shared / edit | public/app.js:3699:35 |
| DOM-00263 | L1 | 修改后将作为新消息发送。 | #failed-send-note | global/shared / edit | public/app.js:3699:247 |
| DOM-00264 | L1 | 保存后，下次聊天会将这条明确记忆提供给角色。 | p.page-note | auth / editMemory | public/app.js:3760:106 |
| DOM-00269 | L1 | {动态} | div.inline-note | auth / renderAuth | public/app.js:4028:229 |
| DOM-00272 | L1 |  | div.auth-error | auth / renderAuth | public/app.js:4028:590 |
| DOM-00275 | L1 | 可以复制资料，自行粘贴分享。 | p.classic-entry-note | global/shared / card | public/classic-entries.js:29:51 |
| DOM-00278 | L1 | 选择一位已有朋友，查看并复制名片。 | p.classic-entry-note | global/shared / cards | public/classic-entries.js:44:32 |
| DOM-00280 | L1 | 暂无朋友，可先在通讯录添加。 | p.classic-entry-note | global/shared / cards | public/classic-entries.js:44:438 |
| DOM-00281 | L1 | 当前尚未接入音视频通话服务。 | p.classic-entry-note | global/shared / open | public/classic-entries.js:73:55 |
| DOM-00282 | L1 | 拍摄暂未开放。你可以使用聊天更多里的“照片”选择已有图片。 | p.classic-entry-note | global/shared / open | public/classic-entries.js:75:20 |
| DOM-00283 | L1 | {动态}暂未开放。 | p.classic-entry-note | global/shared / open | public/classic-entries.js:77:20 |
| DOM-00288 | L3 | {动态} | p.page-note | engine-module, memories, providers / note | public/engine-ui.js:125:25 |
| DOM-00289 | L3 | {动态} | label.form-field | memories, engine-module, providers / field | public/engine-ui.js:127:63 |
| DOM-00290 | L3 | {动态} | span.field-label | memories, engine-module, providers / field | public/engine-ui.js:127:89 |
| DOM-00293 | L3 | {动态} | span.field-help | memories, engine-module, providers / field | public/engine-ui.js:127:412 |
| DOM-00301 | L3 | 正在读取设置… | p.page-note | providers / render | public/engine-ui.js:332:58 |
| DOM-00304 | L3 | {动态} | label.form-field | engine-module, providers / renderSetting | public/engine-ui.js:347:15 |
| DOM-00305 | L3 | {动态} | span.field-label | engine-module, providers / renderSetting | public/engine-ui.js:347:41 |
| DOM-00307 | L3 | {动态} | span.field-help | engine-module, providers / renderSetting | public/engine-ui.js:347:373 |
| DOM-00310 | L3 | {动态} | p.fn-row-hint | engine-module, providers / fnFieldRow | public/engine-ui.js:377:233 |
| DOM-00336 | L3 | 旧设置为 {动态}张，实际最多拍 {动态}张。保存后会采用下方设置的整数。 | p.page-note | engine-module, providers / renderFriendlyModule | public/engine-ui.js:449:11 |
| DOM-00452 | L3 | 模型能力 | p.field-label | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:988:63 |
| DOM-00454 | L3 | 说明：语音条识别由「语音转文字 / 语音条理解」负责，此处「音频」仅表示对话模型原生支持音频输入。 | p.capability-note | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:988:374 |
| DOM-00456 | L3 | {动态} | label.form-field | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:992:23 |
| DOM-00457 | L3 | {动态} | span.field-label | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:992:49 |
| DOM-00459 | L3 | 模型 ID | div.form-field | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:994:32 |
| DOM-00460 | L3 | 模型 ID | span.field-label | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:994:56 |
| DOM-00535 | L4 | 使用该角色的人设和独立会话上下文，不读取现实账本。 | p.feature-note | moments, moment-album, ledger, wallet, favorites, services / generateMoment | public/features.js:581:251 |
| DOM-00554 | L4 | 现实账本仅你可见 · 与虚拟钱包独立 | div.feature-bottom-note | ledger / renderLedger | public/features.js:1114:1650 |
| DOM-00559 | L4 | 将把所选图片发送给当前视觉模型，可能产生模型用量。识别结果只生成草稿，确认后才会入账。 | p.feature-note | moments, moment-album, ledger, wallet, favorites, services / recognizeLedger | public/features.js:1133:169 |
| DOM-00573 | L4 | 仅记录虚拟钱包收支 | div.feature-bottom-note | moments, moment-album, ledger, wallet, favorites, services / walletBills | public/features.js:1289:114 |
| DOM-00576 | L4 | {动态} | p.wallet-detail-note | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1301:169 |
| DOM-00580 | L4 | {动态} | p.wallet-detail-note | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1302:339 |
| DOM-00582 | L4 | 虚拟互动记录，不涉及真实支付 | p.feature-bottom-note | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1303:337 |
| DOM-00584 | L4 | {动态} | p.wallet-detail-note | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:510 |
| DOM-00586 | L4 | 虚拟互动记录，不涉及真实支付 | p.feature-bottom-note | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:1067 |
| DOM-00595 | L4 | 添加转账说明 | #transfer-note-editor | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1376:60 |
| DOM-00596 | L4 | 添加转账说明 | dialog.transfer-note-dialog | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1376:147 |
| DOM-00598 | L4 | 取消 | div.transfer-note-actions | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1376:366 |
| DOM-00625 | L4 | {动态} | div.favorite-note-images | moments, ledger, favorites, moment-album / favoriteBody | public/features.js:1545:320 |
| DOM-00639 | L4 |  | label.note-todo-check | moments, ledger, favorites, moment-album / noteTodoFields | public/features.js:1683:13 |
| DOM-00643 | L4 | {动态} | div.favorite-note-editor | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1692:33 |
| DOM-00645 | L4 |  | #note-images | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1692:197 |
| DOM-00646 | L4 | {动态} | #note-todos | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1692:251 |
| DOM-00647 | L4 | 添加图片 | div.note-editor-tools | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1692:423 |
| DOM-00650 | L4 |  | div.note-image-item | moments, ledger, favorites, moment-album / drawImages | public/features.js:1714:84 |
| DOM-00658 | L4 | 钱包内为虚拟余额 · 记账本独立记录收支 | p.feature-bottom-note | services / renderServices | public/features.js:1862:386 |
| DOM-00695 | L3 | {动态} | p.page-note | role-config:basic / region | public/life-basic.js:60:35 |
| DOM-00704 | L3 | 在人设卡中设置音色、城市和参考图，绑定后由好友使用。 | p.page-note | role-config:basic / render | public/life-basic.js:73:7 |
| DOM-00712 | L3 | {动态}{动态} | p.life-crop-hint | profile, role-config / pick | public/life-crop.js:89:9 |
| DOM-00752 | L3 | {动态} | p.life-outreach-note | role-config, life-workbench / interactionCard | public/life-ui.js:245:9 |
| DOM-00754 | L3 | 参考消息填 0 不带入聊天原文。人设、摘要和长期记忆仍按设置使用。 | p.section-note | role-config, life-workbench / interactionCard | public/life-ui.js:252:74 |
| DOM-00800 | L3 | {动态} | p.life-error | role-config, life-workbench / render | public/life-ui.js:494:29 |
| DOM-00801 | L3 | {动态}重试 | p.life-error | role-config, life-workbench / render | public/life-ui.js:495:22 |
| DOM-00812 | L3 | {动态} | p.small-note | engine-home, providers / markup | public/model-settings.js:123:362 |
| DOM-00827 | L3 | {动态} | p.provider-nokey-note | engine-home, providers / localAccessMarkup | public/model-settings.js:339:13 |
| DOM-00833 | L3 | 要继续保存刷新前输入的密钥，请重新填写 API Key。 | p.provider-key-note | engine-home, providers / sourceCard | public/model-settings.js:351:9 |
| DOM-00840 | L3 | {动态} | p.small-note | engine-home, providers / sourceCard | public/model-settings.js:356:9 |
| DOM-00841 | L3 | {动态} | p.inline-provider-error | engine-home, providers / sourceCard | public/model-settings.js:357:9 |
| DOM-00856 | L3 | 未找到匹配的服务商 | p.provider-empty.small-note | engine-home, providers / chooseProvider | public/model-settings.js:580:23 |
| DOM-00869 | L3 | 还没有可用模型，可以回到「发现 → 模型仓库」添加。 | p.mh-footer-note | engine-home, providers / renderPreferences | public/model-settings.js:1268:16 |
| DOM-00872 | L3 | {动态} | p.mh-footer-note | engine-home, providers / renderPreferences | public/model-settings.js:1280:77 |
| DOM-00882 | L3 | 网络波动、超时或限流时按已选顺序自动切换；密钥错、余额不足、内容被拒或半路断流后不会自动重发。 | p.small-note | engine-home, providers / chooseFallbacks | public/model-settings.js:1340:19 |
| DOM-00886 | L3 | 请先添加对话模型。 | p.small-note | engine-home, providers / paint | public/model-settings.js:1348:21 |
| DOM-00889 | L3 | {动态} | p.small-note | engine-home, providers / editCompression | public/model-settings.js:1365:83 |
| DOM-00901 | L3 | {动态} | p.page-note | role-personas, role-persona-detail / note | public/personas.js:17:21 |
| DOM-00948 | L3 |  | p.rp-ref-note | role-personas, role-persona-detail / renderDetail | public/personas.js:244:12 |
| DOM-00968 | L3 |  | #rp-manual-error | role-personas, role-persona-detail / chooseVoice | public/personas.js:441:9 |
| DOM-01000 | L3 | 本机设备码 | div.skin-installation-label.field-label | role-personas, role-persona-detail / openMarketActivation | public/personas.js:985:39 |
| DOM-01002 | L3 | 发给设定提供者获取激活码。一枚码仅能激活当前屁屁机的该设定，激活后可自由查看与编辑。 | p.skin-activation-note | role-personas, role-persona-detail / openMarketActivation | public/personas.js:987:7 |
| DOM-01003 | L3 | 激活码 | label.form-field | role-personas, role-persona-detail / openMarketActivation | public/personas.js:988:7 |
| DOM-01004 | L3 | 激活码 | span.field-label | role-personas, role-persona-detail / openMarketActivation | public/personas.js:988:33 |
| DOM-01006 | L3 | 设定名称 | label.form-field | role-personas, role-persona-detail / edit | public/personas.js:1089:60 |
| DOM-01007 | L3 | 设定名称 | span.field-label | role-personas, role-persona-detail / edit | public/personas.js:1089:86 |
| DOM-01009 | L3 | 设定正文 | span.field-label | role-personas, role-persona-detail / edit | public/personas.js:1089:254 |
| DOM-01014 | L3 |  | #rp-file-error | role-personas, role-persona-detail / edit | public/personas.js:1089:740 |
| DOM-01017 | L3 | 文件夹名称 | label.form-field | role-personas, role-persona-detail / createFolder | public/personas.js:1127:20 |
| DOM-01018 | L3 | 文件夹名称 | span.field-label | role-personas, role-persona-detail / createFolder | public/personas.js:1127:46 |
| DOM-01024 | L3 | 手写人设 | label.form-field | role-personas, role-persona-detail / editRolePrompt | public/personas.js:1164:75 |
| DOM-01025 | L3 | 手写人设 | span.field-label | role-personas, role-persona-detail / editRolePrompt | public/personas.js:1164:155 |
| DOM-01038 | L3 | 读取提醒总览失败。{动态} | div.reminder-load-error | role-reminders, engine-module:scheduler / overviewRows | public/reminder-ui.js:28:31 |
| DOM-01050 | L3 | {动态} | p.reminder-meta.reminder-error | role-reminders, engine-module:scheduler / renderJob | public/reminder-ui.js:141:35 |
| DOM-01059 | L3 | {动态} | div.reminder-load-error | role-reminders, engine-module:scheduler / render | public/reminder-ui.js:158:25 |
| DOM-01061 | L3 | 正在读取提醒… | p.page-note | role-reminders, engine-module:scheduler / render | public/reminder-ui.js:163:32 |
| DOM-01063 | L3 | 提醒内容 | label.form-field | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:188:7 |
| DOM-01064 | L3 | 提醒内容 | span.field-label | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:188:33 |
| DOM-01070 | L3 | 每隔多少小时 | label.form-field | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:193:7 |
| DOM-01071 | L3 | 每隔多少小时 | span.field-label | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:193:62 |
| DOM-01073 | L3 | 按屁屁机时区 {动态}执行。 {动态} | p.small-note | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:194:7 |
| DOM-01076 | L3 | {动态} | p.page-note | profile / note | public/schedule-ui.js:33:18 |
| DOM-01078 | L3 | {动态} | label.form-field | role-config:schedule, role-schedule / input | public/schedule-ui.js:35:175 |
| DOM-01079 | L3 | {动态} | span.field-label | role-config:schedule, role-schedule / input | public/schedule-ui.js:35:201 |
| DOM-01113 | L3 | 上次生成失败：{动态}{动态} | div.schedule-error | role-config:schedule, role-schedule / render | public/schedule-ui.js:70:569 |
| DOM-01121 | L3 | {动态}{动态} | div.schedule-error | role-config:schedule, role-schedule / render | public/schedule-ui.js:71:576 |
| DOM-01122 | L3 | 正在处理，请稍候… | p.page-note | role-config:schedule, role-schedule / render | public/schedule-ui.js:71:676 |
| DOM-01127 | L3 |  | p.schedule-wardrobe-error | role-config:schedule, role-schedule / openWardrobeModal | public/schedule-ui.js:75:235 |
| DOM-01130 | L3 | 识别结果可继续编辑，保存后才加入衣柜。 | #schedule-image-status | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:90:582 |
| DOM-01137 | L3 | {动态} | p.life-error | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:73 |
| DOM-01159 | L4 | {动态} | p.sticker-semantic-error | stickers, role-stickers / openDetail | public/stickers.js:13:606 |
| DOM-01161 | L3 | {动态} | p.storage-note | storage / cleanup | public/storage-ui.js:24:51 |
| DOM-01162 | L3 | {动态}{动态}{动态} | p.storage-note | storage / cleanup | public/storage-ui.js:24:224 |
| DOM-01163 | L3 | {动态} | p.page-note | storage / render | public/storage-ui.js:26:75 |
| DOM-01168 | L3 | 从消息发送时间起计算。升级前的旧消息从完成整理时起计算。 | p.storage-note | storage / render | public/storage-ui.js:29:343 |
| DOM-01169 | L3 | 这里设置聊天图片和语音原件保留多久。改短后，超过期限的原件会永久删除。 | p.storage-note | storage / render | public/storage-ui.js:29:399 |
| DOM-01171 | L3 | 正在更新存储空间… | p.storage-note | storage / render | public/storage-ui.js:29:670 |
| DOM-01172 | L3 | {动态} | p.storage-error | storage / render | public/storage-ui.js:29:721 |
| DOM-01176 | L3 | {动态} | p.storage-note | storage / render | public/storage-ui.js:30:246 |
| DOM-01177 | L3 | 正在更新空间大小… | p.storage-note | storage / render | public/storage-ui.js:30:353 |
| DOM-01180 | L3 | 正在读取本机缓存… | p.storage-note | storage / render | public/storage-ui.js:31:229 |
| DOM-01181 | L3 | 只清这台手机上的临时副本，聊天记录和原件都会保留。 | p.storage-note | storage / render | public/storage-ui.js:31:268 |
| DOM-01182 | L3 | {动态} | p.storage-error | storage / render | public/storage-ui.js:31:336 |
| DOM-01189 | L3 | {动态} | p.storage-note | storage / render | public/storage-ui.js:33:170 |
| DOM-01190 | L3 | 文字资料大小：{动态}→ {动态} | p.storage-note | storage / render | public/storage-ui.js:33:264 |
| DOM-01191 | L3 | 整理前备份：{动态} | p.storage-note.storage-backup-name | storage / render | public/storage-ui.js:33:402 |
| DOM-01192 | L3 | “约涉及大小”包含这些消息引用的媒体，不代表立即释放的硬盘空间。 | p.storage-note | storage / confirm | public/storage-ui.js:47:95 |
| DOM-01196 | L3 |  | pre.software-update-notes | about, settings / markup | public/updates.js:59:7 |
| DOM-01214 | L4 | {动态}用量不代表实际扣费 | p.usage-note | engine-usage / usageBody | public/usage-ui.js:162:7 |
| DOM-01233 | L4 | 失败原因 | div.usage-detail-error | engine-usage / showRecord | public/usage-ui.js:209:326 |
| DOM-01236 | L2 | 松开 发送 | span.vg-release-hint | chat / buildSurface | public/voice-hold.js:25:11 |
| DOM-01282 | L3 | 1. 所属发语音渠道 | span.vw-field-label | voice-warehouse / openAddSheet | public/voice-warehouse.js:441:38 |
| DOM-01284 | L3 | 2. 从渠道获取音色 | span.vw-field-label | voice-warehouse / openAddSheet | public/voice-warehouse.js:442:65 |
| DOM-01288 | L3 |  | #vw-fetch-hint | voice-warehouse / openAddSheet | public/voice-warehouse.js:448:10 |
| DOM-01295 | L3 |  | #vw-add-error | voice-warehouse / openAddSheet | public/voice-warehouse.js:456:10 |
| DOM-01307 | L3 | 所属发语音渠道 | span.vw-field-label | voice-warehouse / openEditSheet | public/voice-warehouse.js:829:38 |
| DOM-01315 | L3 | 选图后自动识别穿搭、类型和季节，可修改后统一入库。{动态} | p.wardrobe-import-note | role-config:wardrobe / open | public/wardrobe-import.js:62:5 |
| DOM-01316 | L3 |  | p.wardrobe-import-selection-error | role-config:wardrobe / open | public/wardrobe-import.js:63:5 |
| DOM-01339 | L3 | 暂未指定朋友，请先在「修改范围」选择朋友。 | p.page-note | worldbooks, worldbook-detail / renderTesterBox | public/worldbooks.js:140:42 |
| DOM-01378 | L3 | 这本世界书还未绑定朋友，暂未生效。点「修改范围」选择朋友后才会使用。 | p.page-note | worldbook-detail / renderBookDetail | public/worldbooks.js:279:59 |
| DOM-01434 | L2 | 部分记忆无法读取，已显示其他结果 | p.page-note | chat, chat-search, global-search / load | src/web/app/chat-actions.js:195:68 |
| DOM-01451 | L2 | {动态} | small.quote-unavailable-note | chat, chat-search, global-search / renderMessageQuote | src/web/app/chat-actions.js:342:149 |
| DOM-01463 | L2 | 已选择 {动态}条消息，请选择接收的朋友并确认发送。 | p.page-note | chat, chat-search, global-search / forwardMessages | src/web/app/chat-actions.js:514:19 |
| DOM-01468 | L2 | 暂无可接收转发的朋友 | p.page-note | chat, chat-search, global-search / forwardMessages | src/web/app/chat-actions.js:514:419 |
| DOM-01470 | L2 | {动态} | label.form-field.check-row | chat, chat-search, global-search / option | src/web/app/chat-actions.js:681:44 |
| DOM-01471 | L2 | {动态} | span.field-label | chat, chat-search, global-search / option | src/web/app/chat-actions.js:681:80 |
| DOM-01473 | L2 | {动态} | label.form-field | chat, chat-search, global-search / edit | src/web/app/chat-actions.js:682:57 |
| DOM-01474 | L2 | {动态} | span.field-label | chat, chat-search, global-search / edit | src/web/app/chat-actions.js:682:83 |
| DOM-01484 | L2 | 语音已过期 | p.expired-voice-note | chat, chat-search, global-search / renderForwardEntries | src/web/app/chat-actions.js:781:666 |
| DOM-01495 | L2 | 请选择接收图片的朋友并确认发送。 | p.page-note | chat, profile, stickers / forward.onclick | src/web/app/media-upload.js:385:31 |
| DOM-01497 | L2 | 暂无可接收转发的朋友 | p.page-note | chat, profile, stickers / forward.onclick | src/web/app/media-upload.js:385:131 |
| DOM-01515 | L3 | 本机设备码 | div.skin-installation-label.field-label | settings, profile, skins, about, role-config, contact-settings, contact-permissions / activateSkin | src/web/app/settings-pages.js:186:33 |
| DOM-01517 | L3 | {动态} | p.skin-activation-note | settings, profile, skins, about, role-config, contact-settings, contact-permissions / activateSkin | src/web/app/settings-pages.js:188:7 |
| DOM-01540 | L3 |  | div.status-error | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:887 |
| DOM-01542 | L3 | 24小时内有效 仅在这部屁屁机中展示 | #status-note | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:969 |
| DOM-01557 | L3 | {动态} | p.small-note | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:285:63 |
| DOM-01558 | L3 | {动态} | p.small-note | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:287:15 |
| DOM-01561 | L3 | {动态} | p.small-note | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:292:7 |
| DOM-01562 | L3 | 系统通知 {动态}· 新消息提醒 {动态} | p.small-note | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:293:65 |
| DOM-01563 | L3 | 上次检查成功 {动态} | p.small-note | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:293:155 |
| DOM-01564 | L3 | {动态} | p.small-note | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:294:50 |
| DOM-01565 | L3 | {动态}· 请允许自启动，并将屁屁机加入电池优化白名单（不限制后台运行）。 | p.small-note | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:295:7 |
| DOM-01566 | L3 | {动态} | p.small-note | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:296:103 |
| DOM-01574 | L3 | {动态} | p.small-note | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:312:7 |
| DOM-01576 | L3 |  | p.small-note | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:361:34 |
| DOM-01577 | L3 |  | p.small-note | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:362:74 |
| DOM-01578 | L3 | 确认名称为「屁屁机」，再点右上角「添加」。 | p.small-note | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:363:75 |
| DOM-01579 | L3 | 首次打开重新登录一次即可，聊天记录都在。进入「设置 → 消息提醒」开启通知。 | p.small-note | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:364:76 |
| DOM-01584 | L3 | {动态} | #web-notify-note | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:384:323 |
| DOM-01587 | L3 | {动态} | p.page-note | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:385:262 |
| DOM-01590 | L3 | {动态} | p.page-note | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:387:7 |
| DOM-01616 | L3 | 开启后，与这位朋友保留聊天，双方朋友圈互不可见。 | p.page-note | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:209 |
| DOM-01620 | L3 | 加入黑名单后，停止与这位朋友收发消息及主动活动；解除后恢复。 | p.page-note | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:591 |
| DOM-01624 | L3 | 点开联系人，关闭「加入黑名单」即可解除。 | p.page-note | blacklist / renderBlacklist | src/web/app/settings-pages.js:492:384 |
| DOM-01634 | L3 | 最近 50 条记录仅保存在本机。 | p.page-note | settings, profile, skins, about, role-config, contact-settings, contact-permissions / openConnectionDiagnostics | src/web/app/settings-pages.js:554:23 |
| DOM-01645 | L3 | {动态} | p.page-note | backup / backupStatus | src/web/app/settings-pages.js:651:13 |
| DOM-01646 | L3 | 建议定期导出备份留底，防止{动态}丢失资料 | p.page-note | backup / backupStatus | src/web/app/settings-pages.js:651:111 |
| DOM-01647 | L3 | 仅导出这台手机上的资料。完整换机建议在服务器端导出。 | p.page-note | backup / renderBackup | src/web/app/settings-pages.js:654:142 |
| DOM-01650 | L3 | 备份包含 API 密钥，请妥善保管。恢复会覆盖当前资料，保留登录密码。 | p.page-note | backup / renderBackup | src/web/app/settings-pages.js:654:584 |
| DOM-01661 | L3 | 拍一拍 | label.form-field.friend-pat | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:792:8 |
| DOM-01662 | L3 | 拍一拍 | span.field-label | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:792:45 |
| DOM-01664 | L3 | 朋友圈背景图 | div.form-field.role-cover-picker | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:794:23 |
| DOM-01665 | L3 | 朋友圈背景图 | span.field-label | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:794:65 |
| DOM-01674 | L3 | 自动发朋友圈 | label.form-field.check-row.switch-row | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:804:8 |
| DOM-01675 | L3 | 自动发朋友圈 | span.field-label | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:804:55 |
| DOM-01677 | L3 | 主动发消息 | label.form-field.check-row.switch-row | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:805:8 |
| DOM-01678 | L3 | 主动发消息 | span.field-label | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:805:55 |
| DOM-01680 | L3 | 开启后会按日程主动联系（产生模型用量） | #friend-usage | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:806:29 |
| DOM-01684 | L3 | 启用语音 | label.form-field.check-row.switch-row | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:890:17 |
| DOM-01685 | L3 | 启用语音 | span.field-label | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:890:64 |
| DOM-01687 | L3 | {动态} | p.page-note | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:890:222 |
| DOM-01689 | L3 | 刷新音色 | div.form-field | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:890:335 |
| DOM-01691 | L3 | 允许 TA 平时主动联系我 | label.form-field.check-row.switch-row | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleOutreach | src/web/app/settings-pages.js:924:17 |
| DOM-01692 | L3 | 允许 TA 平时主动联系我 | span.field-label | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleOutreach | src/web/app/settings-pages.js:924:64 |
| DOM-01694 | L3 | 允许 TA 每天按作息发朋友圈 | label.form-field.check-row.switch-row | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleOutreach | src/web/app/settings-pages.js:924:206 |
| DOM-01695 | L3 | 允许 TA 每天按作息发朋友圈 | span.field-label | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleOutreach | src/web/app/settings-pages.js:924:253 |
| DOM-01699 | L3 | 文件：{动态}恢复会覆盖当前业务资料，保留登录密码。{动态}{动态}{动态} | div.inline-note | settings, profile, skins, about, role-config, contact-settings, contact-permissions / pickBackup | src/web/app/settings-pages.js:988:30 |
| DOM-01701 | L2 | 语音已过期，无法转文字。 | span.transcript-error | chat / renderVoiceTranscript | src/web/app/voice-session.js:25:13 |
| DOM-01703 | L2 | {动态} | span.transcript-error | chat / renderVoiceTranscript | src/web/app/voice-session.js:29:13 |
| DOM-01710 | L2 |  | div.voice-confirm-error | chat / openVoiceConfirm | src/web/app/voice-session.js:298:503 |

## 全部具体辅助函数调用（覆盖参数化控件与弹页）

共享的按钮/输入模板只定义一次，这里逐条展开它被谁调用、标题/字段名是什么。source 与完整参数在 JSON；此表保留全部调用参数。

| ID | 级别 | 类别 / helper | 参数 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- | --- | --- |
| HLP-00001 | L4 | function toString() { [native code] } / toString | 16 | /__android/settings / randomId | public/android-page.js:24:39 |
| HLP-00002 | L4 | avatar / avatar | role · size · true | /__android/settings / paintFace | public/android-page.js:717:24 |
| HLP-00003 | L4 | avatar / avatar | {...role,avatar:''} · size · true | /__android/settings / paintFace | public/android-page.js:720:67 |
| HLP-00004 | L1 | icon-use / assetIcon | address-book-outlined | global/shared / <top-level> | public/app.js:44:29 |
| HLP-00005 | L1 | icon-use / assetIcon | discover-outlined | global/shared / <top-level> | public/app.js:44:74 |
| HLP-00006 | L1 | icon-use / assetIcon | people-outlined | global/shared / <top-level> | public/app.js:44:109 |
| HLP-00007 | L1 | icon-use / assetIcon | plus-circle | global/shared / <top-level> | public/app.js:45:10 |
| HLP-00008 | L1 | icon-use / assetIcon | add2-outlined | global/shared / <top-level> | public/app.js:45:40 |
| HLP-00009 | L1 | icon-use / assetIcon | search-outlined | global/shared / <top-level> | public/app.js:45:75 |
| HLP-00010 | L1 | icon-use / assetIcon | arrow-outlined · false · chevron | global/shared / <top-level> | public/app.js:46:13 |
| HLP-00011 | L1 | icon-use / assetIcon | close-outlined | global/shared / <top-level> | public/app.js:47:11 |
| HLP-00012 | L1 | icon-use / assetIcon | album-outlined | global/shared / <top-level> | public/app.js:47:46 |
| HLP-00013 | L1 | icon-use / assetIcon | camera-outlined | global/shared / <top-level> | public/app.js:47:82 |
| HLP-00014 | L1 | icon-use / assetIcon | video-call-outlined | global/shared / <top-level> | public/app.js:47:118 |
| HLP-00015 | L1 | icon-use / assetIcon | voice-outlined | global/shared / <top-level> | public/app.js:48:11 |
| HLP-00016 | L1 | icon-use / assetIcon | voice | global/shared / <top-level> | public/app.js:48:50 |
| HLP-00017 | L1 | icon-use / assetIcon | voice-outlined | global/shared / <top-level> | public/app.js:48:74 |
| HLP-00018 | L1 | icon-use / assetIcon | keyboard-outlined | global/shared / <top-level> | public/app.js:48:112 |
| HLP-00019 | L1 | icon-use / assetIcon | sticker-outlined | global/shared / <top-level> | public/app.js:48:150 |
| HLP-00020 | L1 | icon-use / assetIcon | like-outlined | global/shared / <top-level> | public/app.js:50:11 |
| HLP-00021 | L1 | icon-use / assetIcon | wallet-outlined | global/shared / <top-level> | public/app.js:50:46 |
| HLP-00022 | L1 | icon-use / assetIcon | favorites · true | global/shared / <top-level> | public/app.js:50:88 |
| HLP-00023 | L1 | icon-use / assetIcon | favorites | global/shared / <top-level> | public/app.js:50:167 |
| HLP-00024 | L1 | icon-use / assetIcon | album-filled | global/shared / <top-level> | public/app.js:50:201 |
| HLP-00025 | L1 | icon-use / assetIcon | camera-filled | global/shared / <top-level> | public/app.js:50:239 |
| HLP-00026 | L1 | icon-use / nativeIcon | tool-me-filled | global/shared / <top-level> | public/app.js:50:279 |
| HLP-00027 | L1 | icon-use / nativeIcon | tool-video-call-filled | global/shared / <top-level> | public/app.js:50:369 |
| HLP-00028 | L1 | icon-use / nativeIcon | tool-location-filled | global/shared / <top-level> | public/app.js:50:420 |
| HLP-00029 | L1 | icon-use / nativeIcon | tool-mike-filled | global/shared / <top-level> | public/app.js:50:466 |
| HLP-00030 | L1 | icon-use / nativeIcon | tool-folder-filled | global/shared / <top-level> | public/app.js:50:507 |
| HLP-00031 | L1 | icon-use / assetIcon | setting-outlined | global/shared / <top-level> | public/app.js:51:14 |
| HLP-00032 | L1 | icon-use / assetIcon | done-filled | global/shared / <top-level> | public/app.js:51:51 |
| HLP-00033 | L1 | icon-use / assetIcon | news-outlined | global/shared / <top-level> | public/app.js:52:10 |
| HLP-00034 | L1 | icon-use / assetIcon | more-2-outlined | global/shared / <top-level> | public/app.js:52:43 |
| HLP-00035 | L1 | icon-use / assetIcon | paylogo-outlined | global/shared / <top-level> | public/app.js:52:82 |
| HLP-00036 | L1 | icon-use / assetIcon | moment · true | global/shared / <top-level> | public/app.js:53:13 |
| HLP-00037 | L1 | icon-use / assetIcon | help-outlined | global/shared / <top-level> | public/app.js:53:137 |
| HLP-00038 | L1 | icon-use / assetIcon | comment-outlined | global/shared / <top-level> | public/app.js:54:11 |
| HLP-00039 | L1 | icon-use / assetIcon | transfer2-outlined | global/shared / <top-level> | public/app.js:54:59 |
| HLP-00040 | L1 | icon-use / assetIcon | done2-outlined | global/shared / <top-level> | public/app.js:55:10 |
| HLP-00041 | L1 | icon-use / assetIcon | display-mobile-outlined | global/shared / <top-level> | public/app.js:55:45 |
| HLP-00042 | L1 | icon-use / assetIcon | back-filled | global/shared / <top-level> | public/app.js:55:90 |
| HLP-00043 | L1 | icon-use / assetIcon | qrcode-outlined | global/shared / <top-level> | public/app.js:56:12 |
| HLP-00044 | L1 | icon-use / assetIcon | scan-outlined | global/shared / <top-level> | public/app.js:56:47 |
| HLP-00045 | L1 | icon-use / assetIcon | add-friend-outlined | global/shared / <top-level> | public/app.js:56:85 |
| HLP-00046 | L1 | icon-use / assetIcon | games · true | global/shared / <top-level> | public/app.js:63:15 |
| HLP-00047 | L1 | icon-use / assetIcon | mini-program-2-outlined | global/shared / <top-level> | public/app.js:64:21 |
| HLP-00048 | L1 | icon-use / nativeIcon | name | global/shared / <top-level> | public/app.js:82:154 |
| HLP-00049 | L1 | icon-use / nativeIcon | contact-card | global/shared / <top-level> | public/app.js:82:187 |
| HLP-00050 | L1 | inline-svg-fragment / statusSvg | <circle cx="12" cy="12" r="9"/><path d="M8.2 10.2c.5-.8 1.5-.8 2 0M13.8 10.2c.5-.8 1.5-.8 2 0M8.5 14.2c.9 1.6 2.1 2.3 3.5 2.3s2.6-.7 3.5-2.3"/> | global/shared / <top-level> | public/app.js:85:17 |
| HLP-00051 | L1 | inline-svg-fragment / statusSvg | <circle cx="12" cy="12.5" r="8.5"/><circle cx="9.2" cy="11.2" r="1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="11.2" r="1" fill="currentColor" stroke="none"/><path d="M9.5 15.2h5"/><circle cx="19.5" cy="4.5" r="1.3"/> | global/shared / <top-level> | public/app.js:86:16 |
| HLP-00052 | L1 | inline-svg-fragment / statusSvg | <circle cx="12" cy="12" r="9"/><path d="M12.6 7.2 9.4 12.3h4.2l-.8 4.5 3.8-5.3h-4.2Z"/> | global/shared / <top-level> | public/app.js:87:16 |
| HLP-00053 | L1 | inline-svg-fragment / statusSvg | <path d="M12 6.2C10.2 5 7.5 4.6 4.5 5v12.5c3-.4 5.7 0 7.5 1.3m0-12.6c1.8-1.2 4.5-1.6 7.5-1.2v12.5c-3-.4-5.7 0-7.5 1.3m0-12.6v12.6"/> | global/shared / <top-level> | public/app.js:88:17 |
| HLP-00054 | L1 | inline-svg-fragment / statusSvg | <path d="M20.5 12c-2.4-3.6-6-5.2-9.8-4.5-2.1.4-3.9 1.6-5.2 3.2L2.5 8.5v7l3-2.2c1.3 1.6 3.1 2.8 5.2 3.2 3.8.7 7.4-.9 9.8-4.5Z"/><circle cx="15.8" cy="10.8" r="1" fill="currentColor" stroke="none"/> | global/shared / <top-level> | public/app.js:89:16 |
| HLP-00055 | L1 | inline-svg-fragment / statusSvg | <rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5V5.8A1.8 1.8 0 0 1 10.8 4h2.4A1.8 1.8 0 0 1 15 5.8v1.7M3.5 12.5h17"/> | global/shared / <top-level> | public/app.js:90:16 |
| HLP-00056 | L1 | inline-svg-fragment / statusSvg | <path d="M21 15.5 13.5 11V4.8a1.5 1.5 0 0 0-3 0V11L3 15.5v2l7.5-2.3V19l-2.2 1.5V22l3.7-1 3.7 1v-1.5L13.5 19v-3.8L21 17.5Z"/> | global/shared / <top-level> | public/app.js:91:18 |
| HLP-00057 | L1 | inline-svg-fragment / statusSvg | <path d="M6.5 7v10M3.8 9v6M17.5 7v10M20.2 9v6M6.5 12h11"/> | global/shared / <top-level> | public/app.js:92:20 |
| HLP-00058 | L1 | inline-svg-fragment / statusSvg | <path d="M5 9h11v5a5.5 5.5 0 0 1-11 0V9Zm11 1.2h1.8a2.4 2.4 0 0 1 0 4.8H16M4 20h13M8.2 4.5c0 1.2 1 1.4 1 2.5M12.2 4.5c0 1.2 1 1.4 1 2.5"/> | global/shared / <top-level> | public/app.js:93:18 |
| HLP-00059 | L1 | inline-svg-fragment / statusSvg | <path d="M6 18C6 10.5 11.5 5.5 19.5 5c.5 8-4.5 13.5-12 13.5H6Zm0 0L4 20M6.5 17.5 14 10"/> | global/shared / <top-level> | public/app.js:94:16 |
| HLP-00060 | L1 | inline-svg-fragment / statusSvg | <path d="M4.5 14v-2a7.5 7.5 0 0 1 15 0v2"/><rect x="3.5" y="13.5" width="3.5" height="6" rx="1.5"/><rect x="17" y="13.5" width="3.5" height="6" rx="1.5"/> | global/shared / <top-level> | public/app.js:95:17 |
| HLP-00061 | L1 | inline-svg-fragment / statusSvg | <rect x="3" y="7.5" width="18" height="10" rx="4.5"/><path d="M8.5 10.5v4M6.5 12.5h4"/><circle cx="15.2" cy="11.3" r=".9" fill="currentColor" stroke="none"/><circle cx="17.2" cy="13.5" r=".9" fill="currentColor" stroke="none"/> | global/shared / <top-level> | public/app.js:96:16 |
| HLP-00062 | L1 | inline-svg-fragment / statusSvg | <path d="M18.5 14.8A7.5 7.5 0 0 1 9.2 5.5a7.5 7.5 0 1 0 9.3 9.3Z"/><path d="M16.5 4.5h3l-3 3.5h3" stroke-width="1.5"/> | global/shared / <top-level> | public/app.js:97:17 |
| HLP-00063 | L1 | inline-svg-fragment / statusSvg | <path d="m12 3.5 2.1 5.6 5.6 2.1-5.6 2.1L12 18.9l-2.1-5.6-5.6-2.1 5.6-2.1Z"/><path d="M18.5 4v3M17 5.5h3" stroke-width="1.5"/> | global/shared / <top-level> | public/app.js:98:17 |
| HLP-00064 | L1 | inline-svg-fragment / statusSvg | <path d="M12 15V4m0 0-4 4m4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/> | global/shared / <top-level> | public/app.js:99:18 |
| HLP-00065 | L1 | inline-svg-fragment / statusSvg | <path d="M12 4v11m0 0-4-4m4 4 4-4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/> | global/shared / <top-level> | public/app.js:100:19 |
| HLP-00066 | L1 | icon-use / assetIcon | people-filled | contacts, me, contact-tags, tag-contacts, role, chat-info, new-friends, add-friend, chat, chats, auth / avatar | public/app.js:277:424 |
| HLP-00067 | L1 | switch / check | state | auth / setState | public/app.js:361:117 |
| HLP-00068 | L1 | picker / select | options.map(option=>[option.value,option.label]) · selected · {name,label} | global/shared / selectField | public/app.js:1156:39 |
| HLP-00069 | L1 | shell / header | titles[name] · {back:true,right:name==='moments'&&(!route.arg?.roleId\|\|route.arg?.roleId==='me')?iconButton('camera','compose-moment','发表朋友圈')+iconButton('more','moments-settings','朋友圈管理'):name==='moments'?iconButton('more','moments-settings','朋友圈管理'):name==='wallet'?'<button class="nav-text" data-action="wallet-bills">账单</button>':''} | auth / renderView | public/app.js:1785:24 |
| HLP-00070 | L1 | button / iconButton | camera · compose-moment · 发表朋友圈 | auth / renderView | public/app.js:1785:126 |
| HLP-00071 | L1 | button / iconButton | more · moments-settings · 朋友圈管理 | auth / renderView | public/app.js:1785:172 |
| HLP-00072 | L1 | button / iconButton | more · moments-settings · 朋友圈管理 | auth / renderView | public/app.js:1785:235 |
| HLP-00073 | L1 | avatar / avatar | r · 48 | chats, auth / renderConversation | public/app.js:1975:670 |
| HLP-00074 | L1 | icon-use / assetIcon | muted · false · conversation-muted | chats, auth / renderConversation | public/app.js:1975:1104 |
| HLP-00075 | L1 | shell / header | conversationTitle(unread) · {right:iconButton('plus','new-menu','添加')} | chats, auth / renderChats | public/app.js:2091:12 |
| HLP-00076 | L1 | button / iconButton | plus · new-menu · 添加 | chats, auth / renderChats | public/app.js:2091:53 |
| HLP-00077 | L1 | shell / header | previewTitle · {right:iconButton('plus','new-menu','添加')} | global/shared / renderChatsPreview | public/app.js:2117:172 |
| HLP-00078 | L1 | button / iconButton | plus · new-menu · 添加 | global/shared / renderChatsPreview | public/app.js:2117:199 |
| HLP-00079 | L1 | avatar / avatar | r · 40 | contacts / renderContacts | public/app.js:2206:77 |
| HLP-00080 | L1 | shell / header | 通讯录 · {right:iconButton('addFriend','add-friend','添加朋友')} | contacts / renderContacts | public/app.js:2215:12 |
| HLP-00081 | L1 | button / iconButton | addFriend · add-friend · 添加朋友 | contacts / renderContacts | public/app.js:2215:32 |
| HLP-00082 | L1 | shell / header | 发现 | discover / renderDiscover | public/app.js:2230:12 |
| HLP-00083 | L1 | avatar / avatar | profile · 64 | me / renderMe | public/app.js:2236:361 |
| HLP-00084 | L1 | icon-use / uiIcon | plus | me / renderMe | public/app.js:2236:823 |
| HLP-00085 | L1 | shell / header | 表情库 · {back:true} | stickers, auth / renderStickers | public/app.js:2238:36 |
| HLP-00086 | L1 | shell / header | tag\|\|'标签' · {back:true} | contact-tags, tag-contacts, auth / renderContactTags | public/app.js:2239:164 |
| HLP-00087 | L1 | avatar / avatar | r · 40 | contact-tags, tag-contacts, auth / renderContactTags | public/app.js:2239:387 |
| HLP-00088 | L3 | shell / header | 详细资料 · {back:true} | role / renderRole | public/app.js:2241:47 |
| HLP-00089 | L3 | shell / header |  · {back:true,right:iconButton('more','role-menu','资料设置')} | role / renderRole | public/app.js:2242:12 |
| HLP-00090 | L3 | button / iconButton | more · role-menu · 资料设置 | role / renderRole | public/app.js:2242:39 |
| HLP-00091 | L3 | avatar / avatar | r · 66 | role / renderRole | public/app.js:2242:139 |
| HLP-00092 | L3 | button / plainCell | 朋友圈 · contact-moments | role / renderRole | public/app.js:2242:780 |
| HLP-00093 | L3 | button / plainCell | 更多信息 · contact-more | role / renderRole | public/app.js:2242:817 |
| HLP-00094 | L2 | shell / header | 聊天信息 · {back:true} | chat-info / renderChatInfo | public/app.js:2285:70 |
| HLP-00095 | L2 | shell / header | 聊天信息 · {back:true} | chat-info / renderChatInfo | public/app.js:2285:104 |
| HLP-00096 | L2 | avatar / avatar | r · 54 | chat-info / renderChatInfo | public/app.js:2285:252 |
| HLP-00097 | L2 | icon-use / assetIcon | add-outlined | chat-info / renderChatInfo | public/app.js:2285:384 |
| HLP-00098 | L2 | button / plainCell | 查找聊天内容 · chat-search | chat-info / renderChatInfo | public/app.js:2285:502 |
| HLP-00099 | L2 | button / plainCell | 导出聊天记录 · export-chat | chat-info / renderChatInfo | public/app.js:2285:538 |
| HLP-00100 | L2 | button / plainCell | 核对待发草稿 · review-drafts | chat-info / renderChatInfo | public/app.js:2285:613 |
| HLP-00101 | L2 | switch / toggleCell | 消息免打扰 · toggle-mute · !!r.muted | chat-info / renderChatInfo | public/app.js:2285:689 |
| HLP-00102 | L2 | switch / toggleCell | 置顶聊天 · toggle-pin · !!r.pinned | chat-info / renderChatInfo | public/app.js:2285:735 |
| HLP-00103 | L2 | button / plainCell | 设置当前聊天背景 · chat-background · r.chatBackground?'自选图片':window.PipiSkins?.wallpaperName\|\|'经典浅灰' | chat-info / renderChatInfo | public/app.js:2285:981 |
| HLP-00104 | L2 | button / plainCell | 清空聊天记录 · clear-conversation | chat-info / renderChatInfo | public/app.js:2285:1122 |
| HLP-00105 | L3 | avatar / avatar | r · 44 | new-friends / renderNewFriends | public/app.js:2288:157 |
| HLP-00106 | L3 | shell / header | 新的朋友 · {back:true} | new-friends / renderNewFriends | public/app.js:2289:12 |
| HLP-00107 | L3 | shell / header | 添加朋友 · {back:true} | add-friend / renderAddFriend | public/app.js:2296:12 |
| HLP-00108 | L3 | avatar / avatar | r · 40 | add-friend / renderAddFriend | public/app.js:2296:626 |
| HLP-00109 | L4 | shell / header | 共同记忆 · {back:true,right:iconButton('plus','add-memory','添加记忆')} | memories / renderMemories | public/app.js:2301:12 |
| HLP-00110 | L4 | button / iconButton | plus · add-memory · 添加记忆 | memories / renderMemories | public/app.js:2301:43 |
| HLP-00111 | L1 | shell / header | 聊天 · {back:true} | chat, auth / renderChat | public/app.js:2306:48 |
| HLP-00112 | L1 | avatar / avatar | entity · 43 | chat, auth / messageRow | public/app.js:2411:532 |
| HLP-00113 | L1 | avatar / avatar | r · 43 | chat, auth / renderChat | public/app.js:2443:139 |
| HLP-00114 | L1 | shell / header | chatSelection?ˋ已选 ${chatSelection.ids.size} 条ˋ:window.PipiEngine?.isTyping(r.id)?'对方正在输入…':roleName(r) · {back:true,right:chatSelection?'':iconButton('more','chat-details','聊天信息')} | chat, auth / renderChat | public/app.js:2447:12 |
| HLP-00115 | L1 | button / iconButton | more · chat-details · 聊天信息 | chat, auth / renderChat | public/app.js:2447:156 |
| HLP-00116 | L1 | icon-use / assetIcon | backspace | chat, auth / renderEmojiBoard | public/app.js:2539:192 |
| HLP-00117 | L1 | button / iconButton | panel==='voice'?'keyboard':'voice' · toggle-voice · panel==='voice'?'切换到键盘输入':'切换到按住说话' | chat, auth / renderComposer | public/app.js:2677:453 |
| HLP-00118 | L1 | button / iconButton | panel==='emoji'?'keyboard':'smile' · toggle-emoji · panel==='emoji'?'切换到键盘输入':'选择表情' | chat, auth / renderComposer | public/app.js:2677:561 |
| HLP-00119 | L1 | function toLocaleString() { [native code] } / toLocaleString | zh-CN · {hourCycle:'h23'} | global/shared / button.onclick | public/app.js:2872:352 |
| HLP-00120 | L1 | avatar / avatar | state.profile · 43 | chat, auth / renderPendingSend | public/app.js:3267:142 |
| HLP-00121 | L1 | input / field | 记忆内容 · content · m.content · 例如：我们第一次见面是在秋天，我最喜欢热拿铁。 · textarea | auth / editMemory | public/app.js:3760:34 |
| HLP-00122 | L1 | input / field | 你的名字 · displayName ·  · 怎么称呼你 | auth / renderAuth | public/app.js:4028:398 |
| HLP-00123 | L1 | input / field | setup?'设置访问密码':'访问密码' · password ·  · setup?'至少 8 个字符':'请输入访问密码' · password | auth / renderAuth | public/app.js:4028:442 |
| HLP-00124 | L1 | input / field | 再次输入密码 · confirmPassword ·  · 再输入一次 · password | auth / renderAuth | public/app.js:4028:531 |
| HLP-00125 | L1 | function toString() { [native code] } / toString |  | global/shared / <top-level> | public/app.js:4721:22 |
| HLP-00126 | L1 | function toString() { [native code] } / toString | 16 | global/shared / crypto.randomUUID | public/browser-compat.js:63:44 |
| HLP-00127 | L1 | avatar / avatar | friend · 56 | global/shared / identity | public/classic-entries.js:25:51 |
| HLP-00128 | L1 | surface / sheet | title · identity(friend) + '<p class="classic-entry-note">可以复制资料，自行粘贴分享。</p><button type="button" class="classic-entry-primary" data-entry-copy>复制名片</button><p class="classic-entry-status" role="status" aria-live="polite"></p>' · nested · onClose | global/shared / card | public/classic-entries.js:29:18 |
| HLP-00129 | L1 | surface / sheet | title · '<p class="classic-entry-note">选择一位已有朋友，查看并复制名片。</p><div class="classic-entry-people">' + friends.map(friend => ˋ<button type="button" class="classic-entry-person" data-entry-friend="${esc(friend.id)}">${P().avatar(friend, 40)}<span><strong>${esc(name(friend))}</strong><small>屁屁机号：${esc(friend.wechatId \|\| '未设置')}</small></span>${P().icons.chevron}</button>ˋ).join('') + '</div>' + (friends.length ? '' : '<p class="classic-entry-note">暂无朋友，可先在通讯录添加。</p>') | global/shared / cards | public/classic-entries.js:44:18 |
| HLP-00130 | L1 | avatar / avatar | friend · 40 | global/shared / cards | public/classic-entries.js:44:235 |
| HLP-00131 | L1 | surface / sheet | title · content | global/shared / open | public/classic-entries.js:79:7 |
| HLP-00132 | L3 | shell / heading | title · right · singleIcon | engine-functions, engine-module, memories, providers / page | public/engine-ui.js:124:58 |
| HLP-00133 | L3 | picker / select | items.map(item=>[item.value,item.label]) · value · {name,label} | engine-module, providers / select | public/engine-ui.js:126:46 |
| HLP-00134 | L3 | surface / page | 陪伴功能 · ˋ<div class="fn-hub">${groups}</div>ˋ | engine-functions, providers / renderFunctionsHub | public/engine-ui.js:318:12 |
| HLP-00135 | L3 | surface / page | titles[name] · <div data-config-loading><p class="page-note" role="status">正在读取设置…</p><div hidden><button type="button" class="secondary-btn">重新读取</button></div></div> | providers / render | public/engine-ui.js:332:14 |
| HLP-00136 | L3 | surface / page | 模型配置 · window.PipiModels.renderPreferences(ui.config,{timezoneLabel:timezoneLabel(ui.config.timezone\|\|defaultTimezone)}) | providers / render | public/engine-ui.js:334:36 |
| HLP-00137 | L3 | picker / select | setting.label · setting.key · value · setting.options.map(option=>typeof option==='object'?option:{value:option,label:String(option)}) | engine-module, providers / renderSetting | public/engine-ui.js:343:48 |
| HLP-00138 | L3 | input / field | setting.label · setting.key · value · type==='textarea'\|\|type==='longtext'?'textarea':'text' · setting.hint | engine-module, providers / renderSetting | public/engine-ui.js:349:12 |
| HLP-00139 | L3 | switch / fnSwitchRow | copy?copy[0]:setting.label · copy?copy[1]:hint · key · Boolean(value) | engine-module, providers / fnFieldRow | public/engine-ui.js:372:19 |
| HLP-00140 | L3 | button / row | setting.label · module-choice · current?current.label:'' · 'data-setting="'+esc(key)+'" aria-haspopup="dialog"' | engine-module, providers / fnFieldRow | public/engine-ui.js:377:112 |
| HLP-00141 | L3 | schema-field / fnFieldRow | id · module · s · values | engine-module, providers / renderKeys | public/engine-ui.js:405:67 |
| HLP-00142 | L3 | surface / page | meta.title · intro+ˋ<form id="engine-module-form" data-module="actions" class="fn-module-form"> <h3 class="section-title fn-group-title">聊天常用互动</h3> <section class="section fn-card">${renderKeys(chatKeys)}</section> <h3 class="section-title fn-group-title">生活与社交</h3> <section class="section fn-card">${renderKeys(lifeKeys)}</section> ${fnAdvDetails('零钱额度与进阶设置',renderKeys(advKeys))} <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div> </form>ˋ | engine-module, providers / renderFriendlyModule | public/engine-ui.js:410:14 |
| HLP-00143 | L3 | collapsible / fnAdvDetails | 零钱额度与进阶设置 · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:415:11 |
| HLP-00144 | L3 | surface / page | meta.title · intro+ˋ<form id="engine-module-form" data-module="segments" class="fn-module-form"> <section class="section fn-card">${fnSwitchRow('开启分段回复','关闭后，每次回复会合并成一整条发出','enabled',values.enabled!==false)}</section> <h3 class="section-title fn-group-title">发送节奏</h3> <section class="section fn-card"><div class="fn-card-head">气泡之间的停顿速度</div>${fnPresetGrid('segments',SEGMENT_PRESETS,activePreset)}</section> ${fnAdvDetails('进阶微调（分段方式与文字清理）',renderKeys(advKeys))} <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div> </form>ˋ | engine-module, providers / renderFriendlyModule | public/engine-ui.js:422:14 |
| HLP-00145 | L3 | switch / fnSwitchRow | 开启分段回复 · 关闭后，每次回复会合并成一整条发出 · enabled · values.enabled!==false | engine-module, providers / renderFriendlyModule | public/engine-ui.js:423:44 |
| HLP-00146 | L3 | collapsible / fnAdvDetails | 进阶微调（分段方式与文字清理） · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:426:11 |
| HLP-00147 | L3 | surface / page | meta.title · intro+ˋ<form id="engine-module-form" data-module="memory" class="fn-module-form"> <input type="hidden" name="detailPreset" value="${esc(activePreset\|\|values.detailPreset\|\|'balanced')}"> <section class="section fn-card"> ${fnSwitchRow('开启长期记忆','聊天时自动回忆与你相关的点滴','enabled',values.enabled!==false)} ${fnSwitchRow('聊完自动整理新记忆','定期从聊天中提炼重点并更新对你的印象','autoExtract',values.autoExtract!==false)} </section> <h3 class="section-title fn-group-title">记忆细致度</h3> <section class="section fn-card"><div class="fn-card-head" data-memory-count>${activePreset?'每次聊天带入多少回忆':'自定义 · 最多 '+esc(values.maxInjectCount)+' 条'}</div>${fnPresetGrid('memory',MEMORY_PRESETS,activePreset)}</section> ${fnAdvDetails('进阶微调（提炼、淡忘与检索）',renderKeys(advKeys))} <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div> </form>ˋ | engine-module, providers / renderFriendlyModule | public/engine-ui.js:433:14 |
| HLP-00148 | L3 | switch / fnSwitchRow | 开启长期记忆 · 聊天时自动回忆与你相关的点滴 · enabled · values.enabled!==false | engine-module, providers / renderFriendlyModule | public/engine-ui.js:436:13 |
| HLP-00149 | L3 | switch / fnSwitchRow | 聊完自动整理新记忆 · 定期从聊天中提炼重点并更新对你的印象 · autoExtract · values.autoExtract!==false | engine-module, providers / renderFriendlyModule | public/engine-ui.js:437:13 |
| HLP-00150 | L3 | collapsible / fnAdvDetails | 进阶微调（提炼、淡忘与检索） · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:441:11 |
| HLP-00151 | L3 | surface / page | meta.title · intro+ˋ<form id="engine-module-form" data-module="selfie" class="fn-module-form"> <section class="section fn-card"> ${fnSwitchRow('开启日常拍照与自拍','允许好友在聊天时为你生成生活照片','enabled',values.enabled!==false)} ${fnSwitchRow('发朋友圈时偶尔附上照片','自动发朋友圈时可自然配上生活照','autoMomentsPhoto',values.autoMomentsPhoto!==false)} </section> ${warning}${fnAdvDetails('画风描述与进阶参数（比例、连拍张数）',renderKeys(advKeys))} <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div> </form>ˋ | engine-module, providers / renderFriendlyModule | public/engine-ui.js:450:14 |
| HLP-00152 | L3 | switch / fnSwitchRow | 开启日常拍照与自拍 · 允许好友在聊天时为你生成生活照片 · enabled · values.enabled!==false | engine-module, providers / renderFriendlyModule | public/engine-ui.js:452:13 |
| HLP-00153 | L3 | switch / fnSwitchRow | 发朋友圈时偶尔附上照片 · 自动发朋友圈时可自然配上生活照 · autoMomentsPhoto · values.autoMomentsPhoto!==false | engine-module, providers / renderFriendlyModule | public/engine-ui.js:453:13 |
| HLP-00154 | L3 | collapsible / fnAdvDetails | 画风描述与进阶参数（比例、连拍张数） · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:455:21 |
| HLP-00155 | L3 | surface / page | meta.title · intro+ˋ<form id="engine-module-form" data-module="waiting" class="fn-module-form"> <section class="section fn-card"> ${fnSwitchRow('开启连发合并','你连续发多条消息时，等停顿后再一起回复','enabled',values.enabled!==false)} ${fnSwitchRow('中途有新消息时重新组织回答','TA 正在打字时如果你又补充了一句，会合并新内容一起答','cancelOnNewMessage',values.cancelOnNewMessage!==false)} </section> ${fnAdvDetails('进阶微调（停顿缓冲、最长等待秒数）',renderKeys(advKeys))} <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div> </form>ˋ | engine-module, providers / renderFriendlyModule | public/engine-ui.js:461:14 |
| HLP-00156 | L3 | switch / fnSwitchRow | 开启连发合并 · 你连续发多条消息时，等停顿后再一起回复 · enabled · values.enabled!==false | engine-module, providers / renderFriendlyModule | public/engine-ui.js:463:13 |
| HLP-00157 | L3 | switch / fnSwitchRow | 中途有新消息时重新组织回答 · TA 正在打字时如果你又补充了一句，会合并新内容一起答 · cancelOnNewMessage · values.cancelOnNewMessage!==false | engine-module, providers / renderFriendlyModule | public/engine-ui.js:464:13 |
| HLP-00158 | L3 | collapsible / fnAdvDetails | 进阶微调（停顿缓冲、最长等待秒数） · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:466:11 |
| HLP-00159 | L3 | surface / page | meta.title · intro+window.PipiReminders.renderOverview()+ˋ<form id="engine-module-form" data-module="scheduler" class="fn-module-form"> ${fnAdvDetails('提醒规则与上限设置',renderKeys(advKeys))} <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div> </form>ˋ | engine-module, providers / renderFriendlyModule | public/engine-ui.js:472:14 |
| HLP-00160 | L3 | collapsible / fnAdvDetails | 提醒规则与上限设置 · renderKeys(advKeys) | engine-module, providers / renderFriendlyModule | public/engine-ui.js:473:11 |
| HLP-00161 | L3 | surface / page | 发语音 · note(FN_META.voice.intro)+ˋ<form id="engine-module-form" data-module="voice" class="model-ui schedule-parameters pt-voice-form"> <fieldset ${ui.voiceSaving?'disabled':''}><section class="pt-settings-group"><label class="model-preference-row pt-voice-toggle"><span class="preference-copy"><strong>开启发语音功能</strong><small id="voice-model-hint">${ready?'当前发语音模型：'+esc(model.model):window.PipiModels.voiceSetupHint(ui.config.ai)}</small></span> <input type="checkbox" name="enabled" class="switch weui-switch" role="switch" aria-label="开启发语音功能" ${ready&&(draft.enabled??availability.enabled)?'checked':''} ${ready?'':'disabled aria-describedby="voice-model-hint"'}></label> </section></fieldset> <div class="button-area"><button type="submit" class="primary" ${ready&&!ui.voiceSaving?'':'disabled'}>保存设置</button></div></form>ˋ | engine-module, providers / renderModule | public/engine-ui.js:505:14 |
| HLP-00162 | L3 | surface / page | 功能 · note('找不到这个功能。') | engine-module, providers / renderModule | public/engine-ui.js:512:79 |
| HLP-00163 | L3 | surface / page | module.name · note(module.description)+faultNote | engine-module, providers / renderModule | public/engine-ui.js:519:60 |
| HLP-00164 | L3 | button / row | setting.label · module-choice · label · ˋdata-setting="${esc(setting.key)}" aria-haspopup="dialog"ˋ | engine-module, providers / controls | public/engine-ui.js:524:89 |
| HLP-00165 | L3 | surface / page | module.name · note(module.description)+faultNote+ˋ<form id="engine-module-form" data-module="${esc(id)}" class="form-section">${controls(false)}${advanced?ˋ<details class="engine-details"><summary>专业微调（不懂无需修改）</summary>${advanced}</details>ˋ:''}<button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></form>ˋ+overview | engine-module, providers / renderModule | public/engine-ui.js:533:12 |
| HLP-00166 | L3 | surface / page | FN_META.outreach.title · note(FN_META.outreach.intro)+faultNote+ˋ<form id="engine-module-form" data-module="outreach" class="fn-module-form outreach-settings"> <fieldset ${ui.outreachSaving?'disabled':''}> <h3 class="section-title fn-group-title">夜间免打扰</h3> <section class="section fn-card"> ${toggle('开启免打扰时段','睡觉时段暂停主动发消息，不打扰休息','quietHoursEnabled')} ${time('开始时间','quietStart')} ${time('结束时间','quietEnd')} </section> <h3 class="section-title fn-group-title">联系频率（点一下自动配好）</h3> <section class="section fn-card"> <div class="fn-card-head">选择 TA 主动找你的节奏</div> ${fnPresetGrid('outreach',OUTREACH_PRESETS,activePreset)} ${toggle('允许主动发语音','配置语音模型后，主动问候可发语音','voiceEnabled')} ${toggle('允许主动发照片','话题合适时偶尔附上一张日常照片','photoEnabled')} </section> ${fnAdvDetails('进阶微调（间隔分钟、上限、补充提示词）',advNumeric+advPrompt)} </fieldset> <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary" ${ui.outreachSaving\|\|!Object.keys(draft).length?'disabled':''}>保存设置</button></div> </form>ˋ | engine-module, providers / renderOutreachSettings | public/engine-ui.js:549:12 |
| HLP-00167 | L3 | collapsible / fnAdvDetails | 进阶微调（间隔分钟、上限、补充提示词） · advNumeric+advPrompt | engine-module, providers / renderOutreachSettings | public/engine-ui.js:564:11 |
| HLP-00168 | L3 | surface / page | FN_META.schedule.title · note(FN_META.schedule.intro)+ˋ<form id="schedule-parameters-form" class="fn-module-form schedule-parameters"><fieldset ${ui.scheduleSaving?'disabled':''}> <h3 class="section-title fn-group-title">常用设置</h3> <section class="section fn-card">${basic}</section> ${fnAdvDetails('进阶微调（作息浮动、小插曲、穿搭避重复）',adv)} </fieldset><div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary" ${ui.scheduleSaving\|\|!Object.keys(draft).length?'disabled':''}>保存设置</button></div></form>ˋ | engine-module, providers / renderScheduleSettings | public/engine-ui.js:639:12 |
| HLP-00169 | L3 | collapsible / fnAdvDetails | 进阶微调（作息浮动、小插曲、穿搭避重复） · adv | engine-module, providers / renderScheduleSettings | public/engine-ui.js:642:9 |
| HLP-00170 | L3 | icon-use / uiIcon | plus | providers / renderRefSlots | public/engine-ui.js:688:125 |
| HLP-00171 | L3 | surface / page | 人物参考图与自拍 · note('找不到这位好友。') | providers / renderRoleReferences | public/engine-ui.js:695:18 |
| HLP-00172 | L3 | icon-use / uiIcon | plus | providers / renderRoleReferences | public/engine-ui.js:699:554 |
| HLP-00173 | L3 | surface / page | ˋ${r.remark\|\|r.name} · 人物参考图与生图ˋ · intro+content | providers / renderRoleReferences | public/engine-ui.js:705:12 |
| HLP-00174 | L3 | icon-use / uiIcon | plus | memories, providers / renderLifeMemories | public/engine-ui.js:861:138 |
| HLP-00175 | L3 | surface / page | 共同记忆与迁移 · note('找不到这位好友。') | memories, providers / renderRoleMemories | public/engine-ui.js:887:18 |
| HLP-00176 | L3 | button / button | 提炼记忆 · lm-extract · false · ˋdata-role-id="${esc(roleId)}"ˋ | memories, providers / renderRoleMemories | public/engine-ui.js:891:495 |
| HLP-00177 | L3 | button / button | 整理去重 · lm-consolidate · false · ˋdata-role-id="${esc(roleId)}"ˋ | memories, providers / renderRoleMemories | public/engine-ui.js:891:563 |
| HLP-00178 | L3 | input / field | 测试语句 · query · result?.query\|\|'' · text · 例如：还记得我喜欢喝什么吗？ | memories, providers / renderRoleMemories | public/engine-ui.js:894:95 |
| HLP-00179 | L3 | button / button | 选择文件 · lm-pick-import · true | memories, providers / renderRoleMemories | public/engine-ui.js:903:81 |
| HLP-00180 | L3 | button / button | 导出这位好友的记忆 · lm-export-json · false · ˋdata-role-id="${esc(roleId)}"ˋ | memories, providers / renderRoleMemories | public/engine-ui.js:903:120 |
| HLP-00181 | L3 | surface / page | ˋ${r.remark\|\|r.name} · 共同记忆ˋ · tabs+body · rightBtn · true | memories, providers / renderRoleMemories | public/engine-ui.js:911:12 |
| HLP-00182 | L3 | surface / page | TA 的表情库 · note('找不到这位朋友。') | providers / renderStickers | public/engine-ui.js:915:75 |
| HLP-00183 | L3 | icon-use / uiIcon | plus | providers / renderStickers | public/engine-ui.js:919:148 |
| HLP-00184 | L3 | icon-use / uiIcon | close | providers / renderStickers | public/engine-ui.js:922:250 |
| HLP-00185 | L3 | surface / page | TA 的表情库 · ˋ<div class="sticker-manager"><div class="sticker-library-tools">${summary}</div>${reason}<div class="sticker-grid">${addTile}${thumbs}</div></div>${note('点按可移除，不会删除我的表情包库中的原图。')}ˋ | providers / renderStickers | public/engine-ui.js:931:12 |
| HLP-00186 | L3 | surface / page | TA 的提醒 · body · action | providers / renderReminders | public/engine-ui.js:935:12 |
| HLP-00187 | L3 | input / field | 服务商名称 · name · source.name | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editSource | public/engine-ui.js:944:183 |
| HLP-00188 | L3 | input / field | 接口地址 · baseUrl · source.baseUrl · url | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editSource | public/engine-ui.js:944:217 |
| HLP-00189 | L3 | input / field | API Key · key ·  · password · source.keySet?'已保存；留空保留':'也可先留空，回到模型页粘贴密钥并获取模型。' | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editSource | public/engine-ui.js:944:264 |
| HLP-00190 | L3 | picker / select | 出图方式 · imageProtocol · model.imageProtocol\|\|'auto' · imageProtocolOptions | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:989:29 |
| HLP-00191 | L3 | input / field | 默认音色 ID（选填） · voice · model.voice\|\|'' · text · 好友未单独设置音色时使用此默认音色 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:990:28 |
| HLP-00192 | L3 | input / field | 上下文容量 · maxContextTokens · model.maxContextTokens??0 · number · 0 = 自动识别 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:991:25 |
| HLP-00193 | L3 | picker / select | 调用方式 · protocol · model.protocol\|\|'auto' · protocolOptions(model) | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:993:48 |
| HLP-00194 | L3 | input / field | 温度 · temperature · model.temperature??'' · number · 留空使用服务商默认值 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:993:130 |
| HLP-00195 | L3 | input / field | 最大回复长度 · maxTokens · model.maxTokens??'' · number · 留空自动，单位为 Token | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:993:200 |
| HLP-00196 | L3 | input / field | 超时（秒） · timeoutSeconds · model.timeoutSeconds??'' · number · 留空使用默认超时 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:993:278 |
| HLP-00197 | L3 | input / field | 模型名称 · model · model.model | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:994:196 |
| HLP-00198 | L3 | input / field | 记忆内容 · content · card.content · textarea | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / btn.onclick | public/engine-ui.js:1383:28 |
| HLP-00199 | L3 | picker / select | 分类 · memoryType · card.memoryType\|\|'FACT' · types | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / btn.onclick | public/engine-ui.js:1383:76 |
| HLP-00200 | L3 | function toString() { [native code] } / toString |  | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / impForm.onsubmit | public/engine-ui.js:1521:49 |
| HLP-00201 | L3 | surface / singleChoiceSheet | control.querySelector('.cell-title').textContent · options · input.value · value=>{ input.value=value; display.textContent=options.find(option=>option.value===value).label; form.querySelectorAll(ˋ[data-setting-mode="${setting.key}"]ˋ).forEach(field=>{field.hidden=field.dataset.settingValue!==value;}); } · {selectImmediately:true} | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / action | public/engine-ui.js:1558:7 |
| HLP-00202 | L3 | input / field | 记忆内容 · content ·  · textarea · 例如：我只喝热拿铁，而且对花生过敏。 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / action | public/engine-ui.js:1581:28 |
| HLP-00203 | L3 | picker / select | 分类 · memoryType · FACT · [{value:'FACT',label:'个人事实'},{value:'PREFERENCE',label:'喜好忌口'},{value:'EVENT',label:'重要经历'},{value:'RELATIONSHIP',label:'关系点滴'},{value:'PLAN',label:'约定计划'}] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / action | public/engine-ui.js:1581:87 |
| HLP-00204 | L4 | function toLocaleString() { [native code] } / toLocaleString | zh-CN · { minimumFractionDigits: 2, maximumFractionDigits: 2 } | ledger, services, wallet / money | public/features.js:19:26 |
| HLP-00205 | L4 | avatar / avatar | person(id) · size \|\| 40 | moments, ledger, favorites, moment-album / avatar | public/features.js:24:32 |
| HLP-00206 | L4 | function toLocaleString() { [native code] } / toLocaleString | zh-CN · { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' } | moment-album, moments, ledger, favorites / dateText | public/features.js:25:100 |
| HLP-00207 | L4 | function toString() { [native code] } / toString | 36 | moments, ledger, favorites, moment-album / requestId | public/features.js:28:81 |
| HLP-00208 | L4 | icon-use / icon | chevron | moment-album / renderMomentAlbum | public/features.js:116:259 |
| HLP-00209 | L4 | icon-use / icon | chevron | moment-album / renderMomentAlbum | public/features.js:116:459 |
| HLP-00210 | L4 | icon-use / icon | chevron | moment-album / renderMomentAlbum | public/features.js:116:621 |
| HLP-00211 | L4 | icon-use / icon | chevron | moment-album / renderMomentAlbum | public/features.js:119:106 |
| HLP-00212 | L4 | icon-use / nativeIcon | camera-filled | moments, ledger, favorites, moment-album / renderOwnTimeline | public/features.js:178:511 |
| HLP-00213 | L4 | icon-use / nativeIcon | search-outlined | moments, moment-album, ledger, wallet, favorites, services / searchOwnMoments | public/features.js:182:95 |
| HLP-00214 | L4 | avatar / avatar | actor · 28 | moments / unreadBanner | public/features.js:230:23 |
| HLP-00215 | L4 | icon-use / icon | chevron | moments / unreadBanner | public/features.js:230:86 |
| HLP-00216 | L4 | avatar / avatar | profile · 72 | moments / momentCover | public/features.js:242:69 |
| HLP-00217 | L4 | icon-use / nativeIcon | people-outlined | moments, ledger, favorites, moment-album / postVisibilityBadge | public/features.js:274:36 |
| HLP-00218 | L4 | icon-use / nativeIcon | like-outlined | moments, ledger, favorites, moment-album / postControls | public/features.js:290:122 |
| HLP-00219 | L4 | icon-use / nativeIcon | comment-outlined | moments, ledger, favorites, moment-album / postControls | public/features.js:291:84 |
| HLP-00220 | L4 | icon-use / nativeIcon | more-filled | moments, ledger, favorites, moment-album / postControls | public/features.js:292:74 |
| HLP-00221 | L4 | avatar / avatar | post.authorId · 44 | moments, ledger, favorites, moment-album / renderMomentCard | public/features.js:311:68 |
| HLP-00222 | L4 | icon-use / nativeIcon | like-outlined | moments, ledger, favorites, moment-album / renderMomentReactions | public/features.js:322:48 |
| HLP-00223 | L4 | icon-use / icon | tag | moments, moment-album, ledger, wallet, favorites, services / pickMomentTags | public/features.js:421:199 |
| HLP-00224 | L4 | icon-use / nativeIcon | people-outlined | moments, moment-album, ledger, wallet, favorites, services / pickMomentTags | public/features.js:421:214 |
| HLP-00225 | L4 | icon-use / nativeIcon | search-outlined | moments, moment-album, ledger, wallet, favorites, services / pickMomentFriends | public/features.js:440:84 |
| HLP-00226 | L4 | icon-use / icon | chevron | moments, moment-album, ledger, wallet, favorites, services / pickMomentFriends | public/features.js:440:301 |
| HLP-00227 | L4 | avatar / avatar | friend · 36 | moments, moment-album, ledger, wallet, favorites, services / pickMomentFriends | public/features.js:440:457 |
| HLP-00228 | L4 | icon-use / uiIcon | check | moments, moment-album, ledger, wallet, favorites, services / pickMomentPrivacy | public/features.js:463:447 |
| HLP-00229 | L4 | icon-use / icon | chevron | moments, moment-album, ledger, wallet, favorites, services / pickMomentPrivacy | public/features.js:463:650 |
| HLP-00230 | L4 | icon-use / icon | chevron | moments, moment-album, ledger, wallet, favorites, services / pickMomentPrivacy | public/features.js:463:741 |
| HLP-00231 | L4 | icon-use / uiIcon | plus | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:510:420 |
| HLP-00232 | L4 | icon-use / icon | location | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:510:608 |
| HLP-00233 | L4 | icon-use / icon | chevron | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:510:953 |
| HLP-00234 | L4 | icon-use / icon | chevron | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:510:1169 |
| HLP-00235 | L4 | icon-use / icon | close | moments, ledger, favorites, moment-album / drawImages | public/features.js:533:379 |
| HLP-00236 | L4 | icon-use / icon | back | moments, ledger, favorites, moment-album / drawImages | public/features.js:533:560 |
| HLP-00237 | L4 | icon-use / icon | chevron | moments, ledger, favorites, moment-album / drawImages | public/features.js:533:753 |
| HLP-00238 | L4 | icon-use / icon | chevron | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:565:141 |
| HLP-00239 | L4 | picker / select | roles().map(role=>[role.id,role.remark\|\|role.name]) · roles()[0].id · {name:'roleId',label:'选择角色'} | moments, moment-album, ledger, wallet, favorites, services / generateMoment | public/features.js:581:60 |
| HLP-00240 | L4 | picker / select | [['all','我的朋友圈'],...roles().map(role=>[role.id,(role.remark\|\|role.name)+'的可见动态'])] · ui.momentRole · {id:'moment-role-filter',label:'查看动态'} | moments, moment-album, ledger, wallet, favorites, services / manageMoments | public/features.js:591:59 |
| HLP-00241 | L4 | icon-use / icon | chevron | moments, moment-album, ledger, wallet, favorites, services / manageMoments | public/features.js:591:351 |
| HLP-00242 | L4 | avatar / avatar | item.actorId · 40 | moments, moment-album, ledger, wallet, favorites, services / momentNotifications | public/features.js:704:159 |
| HLP-00243 | L4 | icon-use / icon | search | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:989:155 |
| HLP-00244 | L4 | icon-use / icon | more | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:989:257 |
| HLP-00245 | L4 | surface / confirmDelete | 删除朋友圈 · 删除这条朋友圈？ · () => mutation('moment.delete', { id }) | moments, ledger, favorites, moment-album / bindMomentCards | public/features.js:1088:97 |
| HLP-00246 | L4 | surface / confirmDelete | 删除评论 · 删除这条评论？ · async () => { await mutation('moment.comment.delete', { id: button.dataset.comment, commentId: button.dataset.replyTo });refreshMomentDetail(button.dataset.comment); } · {keepParent:true} | moments, ledger, favorites, moment-album / run | public/features.js:1096:49 |
| HLP-00247 | L4 | picker / date | month · month · {id:'ledger-month',label:'账本月份',variant:'filter'} | ledger / renderLedger | public/features.js:1114:107 |
| HLP-00248 | L4 | icon-use / icon | camera | ledger / renderLedger | public/features.js:1114:552 |
| HLP-00249 | L4 | picker / select | [['all','全部收支'],['expense','支出'],['income','收入']] · ui.flow · {id:'ledger-flow',label:'收支筛选',variant:'filter'} | ledger / renderLedger | public/features.js:1114:616 |
| HLP-00250 | L4 | picker / select | [['all','全部分类'],...categoryOptions.map(category=>[category,category])] · ui.category · {id:'ledger-category',label:'分类筛选',variant:'filter'} | ledger / renderLedger | public/features.js:1114:751 |
| HLP-00251 | L4 | icon-use / icon | book | ledger / renderLedger | public/features.js:1114:1245 |
| HLP-00252 | L4 | picker / select | [['expense','支出'],['income','收入']] · item.type\|\|'expense' · {name:'type'+suffix,label:'收支'} | moments, moment-album, ledger, wallet, favorites, services / ledgerFields | public/features.js:1118:47 |
| HLP-00253 | L4 | input / field | amount · 金额（元） · ˋ<input name="amount${suffix}" type="text" inputmode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value="${item.amountCents ? esc((item.amountCents / 100).toFixed(2)) : ''}" placeholder="0.00" required maxlength="12">ˋ | moments, moment-album, ledger, wallet, favorites, services / ledgerFields | public/features.js:1118:163 |
| HLP-00254 | L4 | picker / select | [...new Set([...categories,category])].map(value=>[value,value]) · category · {name:'category'+suffix,label:'分类'} | moments, moment-album, ledger, wallet, favorites, services / ledgerFields | public/features.js:1118:408 |
| HLP-00255 | L4 | input / field | merchant · 商户 / 名称 · ˋ<input name="merchant${suffix}" value="${esc(item.merchant \|\| '')}" placeholder="例如：街角早餐店" maxlength="100">ˋ | moments, moment-album, ledger, wallet, favorites, services / ledgerFields | public/features.js:1118:546 |
| HLP-00256 | L4 | picker / date | date · item.date\|\|today() · {name:'date'+suffix,label:'日期'} | moments, moment-album, ledger, wallet, favorites, services / ledgerFields | public/features.js:1118:688 |
| HLP-00257 | L4 | input / field | note · 备注 · ˋ<input name="note${suffix}" value="${esc(item.note \|\| '')}" placeholder="可选" maxlength="500">ˋ | moments, moment-album, ledger, wallet, favorites, services / ledgerFields | public/features.js:1118:772 |
| HLP-00258 | L4 | surface / confirmDelete | 删除账目 · 删除后，这笔记录将从月度汇总中移除。 · () => mutation('ledger.delete', { id }) | moments, moment-album, ledger, wallet, favorites, services / editLedger | public/features.js:1128:41 |
| HLP-00259 | L4 | icon-use / icon | camera | moments, moment-album, ledger, wallet, favorites, services / recognizeLedger | public/features.js:1133:102 |
| HLP-00260 | L4 | icon-use / nativeIcon | coin-outlined | wallet / renderWallet | public/features.js:1216:7 |
| HLP-00261 | L4 | icon-use / icon | chevron | wallet / renderWallet | public/features.js:1216:84 |
| HLP-00262 | L4 | icon-use / nativeIcon | coin-filled | moments, moment-album, ledger, wallet, favorites, services / walletBalance | public/features.js:1249:35 |
| HLP-00263 | L4 | icon-use / icon | redpacket | moments, moment-album, ledger, wallet, favorites, services / walletBillRows | public/features.js:1284:303 |
| HLP-00264 | L4 | icon-use / nativeIcon | transfer2-outlined | moments, moment-album, ledger, wallet, favorites, services / walletBillRows | public/features.js:1284:323 |
| HLP-00265 | L4 | avatar / avatar | sender · 22 | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1301:107 |
| HLP-00266 | L4 | icon-use / icon | transfer | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1302:68 |
| HLP-00267 | L4 | function toLocaleString() { [native code] } / toLocaleString | zh-CN | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1303:166 |
| HLP-00268 | L4 | icon-use / icon | chevron | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1303:312 |
| HLP-00269 | L4 | avatar / avatar | item.roleId · 42 | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:84 |
| HLP-00270 | L4 | button / row | incoming ? '付款方' : '收款方' · name | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:731 |
| HLP-00271 | L4 | button / row | 交易时间 · new Date(item.createdAt).toLocaleString('zh-CN') | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:769 |
| HLP-00272 | L4 | function toLocaleString() { [native code] } / toLocaleString | zh-CN | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:781 |
| HLP-00273 | L4 | button / row | paymentStatus === 'returned' ? '退还时间' : '领取时间' · new Date(settledAt).toLocaleString('zh-CN') | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:857 |
| HLP-00274 | L4 | function toLocaleString() { [native code] } / toLocaleString | zh-CN | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:909 |
| HLP-00275 | L4 | button / row | 零钱变动 · ¥0.00 | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:998 |
| HLP-00276 | L4 | button / row | 支付方式 · 虚拟零钱 | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:1018 |
| HLP-00277 | L4 | button / row | 交易单号 · item.id | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:1040 |
| HLP-00278 | L4 | avatar / avatar | role · 44 | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1360:167 |
| HLP-00279 | L4 | icon-use / icon | chevron | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1360:235 |
| HLP-00280 | L4 | icon-use / nativeIcon | sticker-outlined | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:464 |
| HLP-00281 | L4 | icon-use / icon | close | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:611 |
| HLP-00282 | L4 | icon-use / icon | chevron | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:736 |
| HLP-00283 | L4 | icon-use / icon | search | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:1207 |
| HLP-00284 | L4 | icon-use / icon | heart | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:1333 |
| HLP-00285 | L4 | icon-use / icon | chevron | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:1421 |
| HLP-00286 | L4 | avatar / avatar | recipient · 44 | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1382:212 |
| HLP-00287 | L4 | icon-use / uiIcon | plus | moments, moment-album, ledger, wallet, favorites, services / drawStickers | public/features.js:1502:267 |
| HLP-00288 | L4 | icon-use / icon | camera | moments, moment-album, ledger, wallet, favorites, services / drawStickers | public/features.js:1503:93 |
| HLP-00289 | L4 | icon-use / nativeIcon | voice-outlined | moments, ledger, favorites, moment-album / favoriteBody | public/features.js:1544:165 |
| HLP-00290 | L4 | avatar / avatar | sourceRoleId · 22 | moments, moment-album, ledger, wallet, favorites, services / html | public/features.js:1581:514 |
| HLP-00291 | L4 | icon-use / nativeIcon | favorites | moments, moment-album, ledger, wallet, favorites, services / html | public/features.js:1581:572 |
| HLP-00292 | L4 | icon-use / nativeIcon | search-outlined | favorites / renderFavorites | public/features.js:1594:139 |
| HLP-00293 | L4 | icon-use / nativeIcon | more-filled | moments, ledger, favorites, moment-album / paintFavoriteDetail | public/features.js:1670:211 |
| HLP-00294 | L4 | surface / confirmDelete | 删除收藏 · 只删除这条收藏，原始聊天消息会保留。 · () => mutation('favorite.delete', { id }) | moments, ledger, favorites, moment-album / run | public/features.js:1677:47 |
| HLP-00295 | L4 | icon-use / icon | close | moments, ledger, favorites, moment-album / noteTodoFields | public/features.js:1683:285 |
| HLP-00296 | L4 | icon-use / icon | close | moments, ledger, favorites, moment-album / drawImages | public/features.js:1714:337 |
| HLP-00297 | L4 | icon-use / uiIcon | plus | moments, moment-album, ledger, wallet, favorites, services / bindFavorites | public/features.js:1767:122 |
| HLP-00298 | L4 | surface / confirmDelete | 删除收藏 · ˋ删除选中的 ${ids.length} 条收藏？原始聊天消息会保留。ˋ · async () => { await P().act('favorite.deleteMany', { ids }); ui.favoriteSelection = null; ui.favoriteSelectionFinished = true; } | moments, moment-album, ledger, wallet, favorites, services / bindFavorites | public/features.js:1795:93 |
| HLP-00299 | L4 | surface / confirmDelete | 删除收藏 · 只删除这条收藏，原始聊天消息会保留。 · () => mutation('favorite.delete', { id }) | moments, ledger, favorites, moment-album / run | public/features.js:1813:51 |
| HLP-00300 | L4 | icon-use / nativeIcon | wallet-outlined | services / renderServices | public/features.js:1862:151 |
| HLP-00301 | L4 | icon-use / icon | book | services / renderServices | public/features.js:1862:331 |
| HLP-00302 | L3 | input / field | ui · role · f | role-config:basic / render | public/life-basic.js:64:59 |
| HLP-00303 | L3 | avatar / avatar | role · 34 | role-config, life-workbench / momentsCard | public/life-ui.js:451:13 |
| HLP-00304 | L3 | collapsible / fold | ui · 'moment-comment-'+esc(post.id) · comments.length?'评论 '+comments.length:'评论' · discussion+editor | role-config, life-workbench / momentsCard | public/life-ui.js:457:15 |
| HLP-00305 | L3 | function toString() { [native code] } / toString | 36 | role-config, life-workbench / perform | public/life-ui.js:760:87 |
| HLP-00306 | L1 | surface / page | input?.route | global/shared / ui | public/local-cache.js:94:22 |
| HLP-00307 | L1 | function toString() { [native code] } / toString | 36 | global/shared / nonce | public/local-cache.js:114:21 |
| HLP-00308 | L1 | function toString() { [native code] } / toString | 36 | global/shared / nonce | public/local-cache.js:114:44 |
| HLP-00309 | L1 | switch / check |  | global/shared / outboxTransaction | public/local-cache.js:402:7 |
| HLP-00310 | L1 | switch / check |  | global/shared / outboxTransaction | public/local-cache.js:408:9 |
| HLP-00311 | L1 | switch / check |  | global/shared / outboxTransaction | public/local-cache.js:410:11 |
| HLP-00312 | L1 | switch / check |  | global/shared / outboxTransaction | public/local-cache.js:415:9 |
| HLP-00313 | L3 | icon-use / icon | template.icon\|\|'connection' | engine-home, providers / mark | public/model-settings.js:100:236 |
| HLP-00314 | L3 | surface / sheet | title · markup([],note) | engine-home, providers / singleChoiceSheet | public/model-settings.js:129:7 |
| HLP-00315 | L3 | surface / sheet | title · markup(choices,note) · submit | engine-home, providers / singleChoiceSheet | public/model-settings.js:138:5 |
| HLP-00316 | L3 | function toLocaleString() { [native code] } / toLocaleString |  | engine-home, providers / modelSummary | public/model-settings.js:166:55 |
| HLP-00317 | L3 | function toLocaleString() { [native code] } / toLocaleString |  | engine-home, providers / modelSummary | public/model-settings.js:168:73 |
| HLP-00318 | L3 | function toLocaleString() { [native code] } / toLocaleString |  | engine-home, providers / modelSummary | public/model-settings.js:169:53 |
| HLP-00319 | L3 | button / button | -1 · 上页 · page===0 | engine-home, providers / pageOf | public/model-settings.js:273:132 |
| HLP-00320 | L3 | button / button | 1 · 下页 · page===count-1 | engine-home, providers / pageOf | public/model-settings.js:273:194 |
| HLP-00321 | L3 | icon-use / icon | plug | engine-home, providers / rows | public/model-settings.js:293:126 |
| HLP-00322 | L3 | icon-use / icon | settings | engine-home, providers / rows | public/model-settings.js:294:52 |
| HLP-00323 | L3 | icon-use / icon | remove | engine-home, providers / rows | public/model-settings.js:294:115 |
| HLP-00324 | L3 | icon-use / uiIcon | plus | engine-home, providers / rows | public/model-settings.js:296:494 |
| HLP-00325 | L3 | picker / select | list.map(id=>[id,protocolLabels[id]\|\|id]) · current · {name:'protocol',label:'接口协议'} | engine-home, providers / protocolField | public/model-settings.js:330:59 |
| HLP-00326 | L3 | icon-use / icon | down | engine-home, providers / sourceCard | public/model-settings.js:348:332 |
| HLP-00327 | L3 | input / input | 名称 · name · value.name ·  · text · mode | engine-home, providers / sourceCard | public/model-settings.js:350:82 |
| HLP-00328 | L3 | input / input | 接口地址 · baseUrl · value.baseUrl · 填写服务商地址 · url · mode | engine-home, providers / sourceCard | public/model-settings.js:350:152 |
| HLP-00329 | L3 | input / input | API Key · key ·  · keyPlaceholder · password | engine-home, providers / sourceCard | public/model-settings.js:350:308 |
| HLP-00330 | L3 | icon-use / icon | plug | engine-home, providers / overview | public/model-settings.js:452:78 |
| HLP-00331 | L3 | icon-use / uiIcon | plus | engine-home, providers / groupBody | public/model-settings.js:458:35 |
| HLP-00332 | L3 | icon-use / icon | site | engine-home, providers / render | public/model-settings.js:469:108 |
| HLP-00333 | L3 | surface / sheet | 添加渠道 · ˋ<div class="search-wrap"><input type="search" id="model-provider-search" placeholder="搜索服务商" aria-label="搜索服务商"></div><div class="provider-grid">${list.map(item=>{ const terms=[item.name,item.id,item.desc,item.alias\|\|''].join(' ').toLowerCase(); return ˋ<button type="button" class="provider-choice" data-template="${esc(item.id)}" data-name="${esc(terms)}">${mark(item)}<span><strong>${esc(item.name)}</strong><small>${esc(item.desc)}</small></span></button>ˋ; }).join('')}</div><p class="provider-empty small-note" role="status" hidden>未找到匹配的服务商</p>ˋ | engine-home, providers / chooseProvider | public/model-settings.js:577:5 |
| HLP-00334 | L3 | surface / sheet | 连接测试 · ˋ<div class="model-test-panel"> <div class="model-test-head"><strong>${esc(model.model)}</strong><small>${esc(source?.name\|\|'')} · ${esc(categories.find(c=>c.id===model.kind)?.label\|\|model.kind)}</small></div> ${modeButtons} <div class="model-test-actions"> <button type="button" class="primary model-test-run" data-test-run>${esc(modes.length>1?'开始测试':modes[0].label)}</button> <button type="button" class="model-test-cancel" data-test-cancel hidden>取消</button> </div> <div class="model-test-result" data-test-result role="status" hidden></div> </div>ˋ · undefined · 完成 · cancelRunning | engine-home, providers / testCardModel | public/model-settings.js:647:5 |
| HLP-00335 | L3 | surface / singleChoiceSheet | label · options · preferenceId(purpose)\|\|'' · async (value,form)=>{ if(value===undefined)throw new Error('请选择模型'); await updateModels('assign',{assign:{[purpose]:value}}); if(form.isConnected)P().closePage(false); if(document.querySelector('#view .model-repo'))updateGroup();else P().refresh(); if(purpose==='chat'&&value)finishChatSelection(value); } · {name:'preference-model',note:models.length?'':purpose==='tts'?voiceSetupHint(ai()):ˋ可以在「发现 → 模型仓库」添加并启用${needed}。ˋ} | engine-home, providers / choosePreferenceModel | public/model-settings.js:1325:5 |
| HLP-00336 | L3 | surface / sheet | 回退模型 · <p class="small-note">网络波动、超时或限流时按已选顺序自动切换；密钥错、余额不足、内容被拒或半路断流后不会自动重发。</p><div id="model-fallback-choices"></div> · async form=>{await updateModels('assign',{assign:{chatFallbacks:selected}});if(form.isConnected)P().closePage(false);P().refresh();} | engine-home, providers / chooseFallbacks | public/model-settings.js:1340:5 |
| HLP-00337 | L3 | icon-use / icon | up | engine-home, providers / paint | public/model-settings.js:1347:529 |
| HLP-00338 | L3 | icon-use / icon | down | engine-home, providers / paint | public/model-settings.js:1347:701 |
| HLP-00339 | L3 | surface / singleChoiceSheet | 上下文处理方式 · [ {value:'summary',label:'总结较早聊天',detail:'将较早内容整理成摘要，保留最近原话'}, {value:'truncate',label:'按轮次裁剪',detail:'不生成摘要，减少发送给模型的早期轮次'} ] · settings.strategy\|\|'summary' · strategy=>saveCompression({strategy}) · {name:'strategy'} | engine-home, providers / editCompression | public/model-settings.js:1357:7 |
| HLP-00340 | L3 | surface / sheet | setting.label · ˋ<div class="form-block">${controls}</div>${setting.hint?ˋ<p class="small-note">${esc(setting.hint)}</p>ˋ:''}ˋ · form=>saveCompression({[key]:key==='prompt'?form.elements.value.value:Number(form.elements.value.value)/(percent?100:1)}) | engine-home, providers / editCompression | public/model-settings.js:1365:5 |
| HLP-00341 | L3 | icon-use / uiIcon | check | engine-home, providers / paintProbe | public/model-settings.js:1430:73 |
| HLP-00342 | L3 | input / input | API Key · group.id ·  · source.keySet?'已保存，留空保留':'填写该分组 API Key' · password | engine-home, providers / editRelay | public/model-settings.js:1455:237 |
| HLP-00343 | L3 | surface / sheet | 屁屁自己的站 · ˋ<p class="relay-intro">请填写 choupi.tech 对应分组的密钥。仅免费读取模型列表验证，不会产生模型调用费用。仅自动绑定列表中检测到的型号，未检测到的用途不会盲绑，已有选择会原样保留。</p><p class="relay-result-banner" data-relay-summary role="status" hidden></p><div class="form-block relay-form-block">${fields}</div><button type="button" class="primary-btn modal-submit" data-relay-save-unverified hidden>仍要保存</button>ˋ · async form=>{ if(completed){P().closePage(false);return;} const keys=Object.fromEntries(groups.map(({id})=>[id,form.elements[id].value.trim()])); for(const {id} of groups)if(keys[id])checkKeySavingAvailable(sourceFor(id)); let result; try{result=await updateModels('station',{keys,expectedKeyRevisions,probe:true,allowUnverified});} catch(error){ allowUnverified=false; if(['STATION_PROBE_FAILED','STATION_PROBE_WARNING'].includes(error.code)&&form.isConnected){ paintProbe(error.probeResults); paintPurposes([]); showWarning(error.code==='STATION_PROBE_WARNING'); const first=root.querySelector('[data-relay-probe][data-status="error"],[data-relay-probe][data-status="warning"]'); const body=root.querySelector('.modal-body'); if(first&&body)body.scrollTop+=first.getBoundingClientRect().top-body.getBoundingClientRect().top-12; return; } if(error.code!=='PROVIDER_KEY_CHANGED'\|\|!form.isConnected)throw error; const names=groups.filter(({id})=>Object.hasOwn(error.keyRevisions,id)).map(group=>group.label); confirmKeyChange(names,'确认使用本次密钥',()=>{ if(!form.isConnected)return; expectedKeyRevisions={...expectedKeyRevisions,...error.keyRevisions}; form.requestSubmit(); }); return; } const {unconfiguredGroups,purposeResults=[]}=result; const missing=groups.filter(group=>unconfiguredGroups?.includes(group.id)).map(group=>group.label); const warnings=result.probeResults?.filter(item=>item.status==='warning').map(item=>item.message\|\|item.label+'尚未验证，请稍后重试。')\|\|[]; const extra=(missing.length?' '+missing.join('、')+'有模型需要手动配置。':'')+ (warnings.length?' '+warnings.join('。'):''); if(!form.isConnected)return; if(result.probeResults?.some(item=>item.id==='pipi'&&item.status==='warning')){ P().closePage(false);updateGroup(); P().actionSheet('密钥已保存，对话尚未验证。请稍后重新填写对话密钥再试。'+extra,[{label:'重新验证密钥',run:editRelay}]);return; } if(Array.isArray(purposeResults)&&purposeResults.length&&root.querySelector?.('[data-relay-purposes="pipi"]')){ completed=true; expectedKeyRevisions=Object.fromEntries(groups.map(({id})=>[id,sourceFor(id)?.keyRevision])); for(const {id} of groups){ if(form.elements[id])form.elements[id].value=''; const src=sourceFor(id); const badge=root.querySelector?.(ˋ[data-relay-state="${id}"]ˋ); if(badge){badge.textContent=src?.keySet?'已配置':'未配置';badge.classList.toggle('is-set',Boolean(src?.keySet));} if(form.elements[id])form.elements[id].placeholder=src?.keySet?'已保存，留空保留':'填写该分组 API Key'; } paintProbe(result.probeResults\|\|[]); paintPurposes(purposeResults); const summary=root.querySelector?.('[data-relay-summary]'); const verifiedCount=purposeResults.filter(r=>r.status==='verified').length; const missingCount=purposeResults.filter(r=>r.status==='missing').length; const preservedCount=purposeResults.filter(r=>r.status==='preserved').length; if(summary){ summary.hidden=false; summary.textContent=ˋ核验完成：已绑定 ${verifiedCount} 项ˋ+(missingCount?ˋ，未检测到 ${missingCount} 项（未盲绑）ˋ:'')+(preservedCount?ˋ，保留原选择 ${preservedCount} 项ˋ:''); } button.textContent='完成'; setTimeout(()=>{if(completed&&button.isConnected)button.textContent='完成';},0); updateGroup(); if(result.autoChatId&&chatStatus().ready&&result.autoChatId===ai().assign.chat){ P().toast('已帮你选好 '+chatStatus().model.model+extra); P().finishChatModelGuide?.(); }else if(keys.pipi&&!ai().assign.chat){ P().continueChatModelGuide?.(); P().toast('密钥已保存。请到「发现 → 模型配置」选择聊天主模型。'+extra); }else{ P().toast(extra?'密钥已保存。'+extra:'密钥已保存并完成用途核验'); } const body=root.querySelector('.modal-body'); if(body)body.scrollTop=0; return; } P().closePage(false);updateGroup(); if(result.autoChatId&&chatStatus().ready&&result.autoChatId===ai().assign.chat){ P().toast('已帮你选好 '+chatStatus().model.model+extra); P().finishChatModelGuide?.();return; } if(keys.pipi&&!ai().assign.chat){ P().continueChatModelGuide?.(); P().toast('密钥已保存。请到「发现 → 模型配置」选择聊天主模型。'+extra);return; } P().toast(extra?'密钥已保存。'+extra:'密钥已保存'); } · 一键配置 | engine-home, providers / editRelay | public/model-settings.js:1457:5 |
| HLP-00344 | L3 | button / button | ˋ我的设定${count?ˋ <span class="rp-tab-count">${count}</span>ˋ:''}ˋ · tab-mine · ˋrole="tab" aria-selected="${activeTab==='mine'}" class="rp-tab${activeTab==='mine'?' is-active':''}"ˋ | role-personas, role-persona-detail / renderTabs | public/personas.js:24:97 |
| HLP-00345 | L3 | button / button | 设定市场 · tab-market · ˋrole="tab" aria-selected="${activeTab==='market'}" class="rp-tab${activeTab==='market'?' is-active':''}"ˋ | role-personas, role-persona-detail / renderTabs | public/personas.js:24:285 |
| HLP-00346 | L3 | button / button | 重新加载 · market-refresh · class="primary-btn" | role-personas, role-persona-detail / renderMarketBody | public/personas.js:32:140 |
| HLP-00347 | L3 | button / button | 刷新 · market-refresh · class="secondary-btn" | role-personas, role-persona-detail / renderMarketBody | public/personas.js:36:241 |
| HLP-00348 | L3 | button / button | esc(cat) · market-cat · ˋdata-cat="${esc(cat)}" role="tab" aria-selected="${currentCat===cat}" class="rp-market-cat${currentCat===cat?' is-active':''}"ˋ | role-personas, role-persona-detail / renderMarketBody | public/personas.js:41:124 |
| HLP-00349 | L3 | button / button | 激活 · market-activate · ˋdata-id="${esc(item.id)}" class="rp-market-activate-btn" aria-label="激活${esc(item.name)}"ˋ | role-personas, role-persona-detail / renderMarketBody | public/personas.js:49:10 |
| HLP-00350 | L3 | button / button | title+ˋ<p class="rp-snippet">${esc(item.snippet)}</p>ˋ+bottom · builtin-view · ˋ${id} class="rp-card-open" aria-label="${saved?'打开设定':'查看详情'}：${esc(item.name)}"ˋ | role-personas, role-persona-detail / builtinCard | public/personas.js:69:9 |
| HLP-00351 | L3 | button / button | saved?checkSvg+'<span>已导入</span>':'导入' · builtin-import · ˋ${id} class="rp-builtin-import${saved?' is-saved':''}" ${importing?'disabled':''}ˋ | role-personas, role-persona-detail / builtinCard | public/personas.js:70:9 |
| HLP-00352 | L3 | shell / heading | 设定详情 · <span class="rp-builtin-badge">内置设定</span> | role-personas, role-persona-detail / builtinDetail | public/personas.js:74:16 |
| HLP-00353 | L3 | button / button | 重新加载 · builtin-retry · class="secondary-btn" | role-personas, role-persona-detail / builtinDetail | public/personas.js:77:84 |
| HLP-00354 | L3 | button / button | savedId(p)?'打开设定':'一键导入到「我的设定」' · builtin-import · ˋclass="primary-btn" data-id="${esc(id)}" ${importing?'disabled':''}ˋ | role-personas, role-persona-detail / builtinDetail | public/personas.js:90:11 |
| HLP-00355 | L3 | shell / heading | 人设档案 | role-personas, role-persona-detail / renderDetail | public/personas.js:203:25 |
| HLP-00356 | L3 | button / button | 保存 · save · ˋclass="rp-save" ${busy\|\|id&&!dirty()?'disabled':''}ˋ | role-personas, role-persona-detail / renderDetail | public/personas.js:213:16 |
| HLP-00357 | L3 | button / button | portrait(p)+ˋ<span class="rp-camera">${camera}</span>ˋ · avatar · class="rp-portrait" aria-label="更换头像" | role-personas, role-persona-detail / renderDetail | public/personas.js:215:9 |
| HLP-00358 | L3 | button / button | ˋ<span>${esc(p.name\|\|'点击填写名字')}</span>${pencil}ˋ · name · class="rp-name" aria-label="编辑名字" | role-personas, role-persona-detail / renderDetail | public/personas.js:217:11 |
| HLP-00359 | L3 | function toLocaleString() { [native code] } / toLocaleString |  | role-personas, role-persona-detail / renderDetail | public/personas.js:220:60 |
| HLP-00360 | L3 | button / button | label · switch · ˋrole="tab" data-tab="${key}" aria-selected="${tab===key}"ˋ | role-personas, role-persona-detail / renderDetail | public/personas.js:224:7 |
| HLP-00361 | L3 | button / button | ˋ<span class="rp-label">${label}</span><span class="rp-value${value?'':' is-empty'}">${esc(compact(value)\|\|empty)}</span>${P().icons.chevron\|\|''}ˋ · action · ˋclass="rp-row${stacked?' rp-stacked':''}"ˋ | role-personas, role-persona-detail / row | public/personas.js:226:57 |
| HLP-00362 | L3 | button / row | 核心人设 · write · p.prompt · 点击编写性格、背景或导入 TXT · true | role-personas, role-persona-detail / renderDetail | public/personas.js:231:25 |
| HLP-00363 | L3 | button / row | 关联世界书 · books · p.worldbookIds?.length?'已选 '+p.worldbookIds.length+' 本':'' · 未关联 | role-personas, role-persona-detail / renderDetail | public/personas.js:232:9 |
| HLP-00364 | L3 | button / row | 地区 · city · p.city · 未设置 | role-personas, role-persona-detail / renderDetail | public/personas.js:233:22 |
| HLP-00365 | L3 | button / button | content · picture · ˋdata-group="${key}" data-index="${index}" class="rp-tile" aria-label="${src?'查看':'上传'}${label}"ˋ | role-personas, role-persona-detail / renderDetail | public/personas.js:241:18 |
| HLP-00366 | L3 | button / row | 音色 · voice · voiceName(p) · 默认音色 | role-personas, role-persona-detail / renderDetail | public/personas.js:247:26 |
| HLP-00367 | L3 | button / row | 使用模型 · model · modelName(p)\|\|'跟随全局' · 跟随全局 | role-personas, role-persona-detail / renderDetail | public/personas.js:248:9 |
| HLP-00368 | L3 | shell / heading | 人设档案 · save | role-personas, role-persona-detail / renderDetail | public/personas.js:250:12 |
| HLP-00369 | L3 | button / button | 用此人设创建好友 · make-friend · ˋclass="primary-btn" ${busy?'disabled':''}ˋ | role-personas, role-persona-detail / renderDetail | public/personas.js:251:35 |
| HLP-00370 | L3 | button / button | 绑定到已有好友 · link-friend · ˋclass="rp-link" ${busy?'disabled':''}ˋ | role-personas, role-persona-detail / renderDetail | public/personas.js:252:9 |
| HLP-00371 | L3 | surface / sheet | 修改名字 · ˋ<div class="rp-field"><input name="value" maxlength="80" value="${esc(value)}" placeholder="填写名字" required></div>ˋ · form=>{ const name=form.elements.value.value.trim(); if(!name)throw new Error('请填写名字'); if(editor===session)session.draft.name=name; } | role-personas, role-persona-detail / editName | public/personas.js:257:16 |
| HLP-00372 | L3 | surface / sheet | 关联世界书 · choices\|\|note('还没有可关联的世界书。全局世界书自动生效。') · books.length?form=>{ session.draft.worldbookIds=Array.from(form.querySelectorAll('[name=book]:checked'),el=>el.value); }:undefined | role-personas, role-persona-detail / pickBooks | public/personas.js:278:5 |
| HLP-00373 | L3 | surface / sheet | 选择地区 · ˋ<div class="rp-city-search"> <input name="city" aria-label="搜索或输入地区" maxlength="30" autocomplete="off" enterkeyhint="done" placeholder="搜国内外城市，或输入虚拟地名（如临空市）"> <button type="button" aria-label="清空搜索" hidden>×</button></div><div class="rp-city-results"></div>ˋ | role-personas, role-persona-detail / chooseCity | public/personas.js:366:16 |
| HLP-00374 | L3 | surface / singleChoiceSheet | 使用模型 · [{value:'',label:'跟随全局'},...choices] · p.modelId\|\|'' · value=>{ p.modelId=value;P().refresh(); } · {name:'persona-model',selectImmediately:true} | role-personas, role-persona-detail / chooseModel | public/personas.js:415:5 |
| HLP-00375 | L3 | surface / sheet | label · ˋ<div class="rp-lightbox-img"><img src="${esc(src)}" alt="${label}"></div> <div class="rp-lightbox-actions">${promote}<button type="button" data-change>更换</button><button type="button" data-remove>移除</button></div>ˋ | role-personas, role-persona-detail / picture | public/personas.js:740:16 |
| HLP-00376 | L3 | button / row | p.id · ˋ<span class="rp-mini-avatar">${portrait(p)}</span><span><strong>${esc(p.name)}</strong><small>${esc(subtitle(p))}</small></span>ˋ | role-personas, role-persona-detail / pickForFriend | public/personas.js:823:34 |
| HLP-00377 | L3 | button / row |  · 不使用人设卡 | role-personas, role-persona-detail / pickForFriend | public/personas.js:824:95 |
| HLP-00378 | L3 | picker / select | item · item&&modelName(item) · item&&portrait(item) | role-personas, role-persona-detail / el.onclick | public/personas.js:832:9 |
| HLP-00379 | L3 | button / button | refreshSvg · market-refresh · aria-label="刷新设定市场" class="nav-text rp-market-refresh" | role-personas, role-persona-detail / render | public/personas.js:898:43 |
| HLP-00380 | L3 | shell / heading | 设定仓库 · rightAction | role-personas, role-persona-detail / render | public/personas.js:899:14 |
| HLP-00381 | L3 | button / button | P().icons.add · create-menu · aria-label="新建人设或导入 TXT" class="nav-text" | role-personas, role-persona-detail / render | public/personas.js:901:23 |
| HLP-00382 | L3 | shell / heading | folder?.name\|\|'设定仓库' · rightAction | role-personas, role-persona-detail / render | public/personas.js:902:12 |
| HLP-00383 | L3 | button / button | ˋ<span class="rp-card-top"><span class="rp-mini-avatar">${portrait(item)}</span><span class="rp-card-intro"><h3>${esc(item.name)}</h3><span class="rp-meta">${esc(subtitle(item)+' · '+(modelName(item)\|\|'默认模型'))}</span></span></span>${term?ˋ<p class="rp-snippet rp-source">文件夹：${esc(folders().find(folder=>folder.id===item.folderId)?.name\|\|'未分类')}</p>ˋ:''}<p class="rp-snippet">${esc(compact(item.prompt))}</p>ˋ · detail · ˋ${attrs} class="rp-card-open"ˋ | role-personas, role-persona-detail / renderResults | public/personas.js:911:11 |
| HLP-00384 | L3 | button / button | esc(label) · state().roles.length?'bind':'create-friend' · ˋ${attrs} class="rp-bound" aria-haspopup="dialog"ˋ | role-personas, role-persona-detail / renderResults | public/personas.js:912:39 |
| HLP-00385 | L3 | button / button | P().icons.more · menu · ˋ${attrs} class="rp-card-menu" aria-label="${esc(item.name)}的操作"ˋ | role-personas, role-persona-detail / renderResults | public/personas.js:913:11 |
| HLP-00386 | L3 | button / button | ˋ<span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h7l2 3h9v12H3Z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>${esc(item.name)}</span><small>${personas().filter(p=>p.folderId===item.id).length}</small>ˋ · folder · ˋdata-id="${esc(item.id)}" class="rp-folder-open"ˋ | role-personas, role-persona-detail / renderResults | public/personas.js:916:123 |
| HLP-00387 | L3 | button / button | P().icons.more · folder-menu · ˋdata-id="${esc(item.id)}" class="rp-folder-menu" aria-label="${esc(item.name)}的文件夹操作"ˋ | role-personas, role-persona-detail / renderResults | public/personas.js:916:426 |
| HLP-00388 | L3 | button / button | 新建人设 · create · class="primary-btn" | role-personas, role-persona-detail / renderResults | public/personas.js:916:910 |
| HLP-00389 | L3 | surface / sheet | 新建文件夹 · <label class="form-field"><span class="field-label">文件夹名称</span><input name="name" maxlength="40" required></label> · async form=>{await P().act('personaFolder.save',{name:form.querySelector('[name=name]').value});} | role-personas, role-persona-detail / createFolder | public/personas.js:1127:5 |
| HLP-00390 | L3 | surface / sheet | 移动设定 · ˋ<div class="rp-choice-list">${[{id:'',name:'全部设定'},...folders()].map(folder=>ˋ<label class="rp-choice assignment-option"><span>${esc(folder.name)}</span><input type="radio" name="folderId" value="${esc(folder.id)}" ${(item.folderId\|\|'')===folder.id?'checked':''}></label>ˋ).join('')}</div>ˋ · async form=>{await P().act('rolePersona.move',{id,folderId:form.querySelector('[name=folderId]:checked').value});} | role-personas, role-persona-detail / move | public/personas.js:1135:5 |
| HLP-00391 | L3 | avatar / avatar | role · 40 | role-personas, role-persona-detail / bindFriends | public/personas.js:1142:208 |
| HLP-00392 | L3 | picker / select | [['','使用手写人设'],...personas().map(item=>[item.id,item.name])] · role.rolePersonaId\|\|'' · {name:'rolePersonaId',label:'设定仓库'} | role-personas, role-persona-detail / editRolePrompt | public/personas.js:1163:18 |
| HLP-00393 | L1 | icon-use / uiIcon | chevron-left | global/shared / paint | public/picker-sheet.js:71:174 |
| HLP-00394 | L1 | icon-use / uiIcon | chevron-right | global/shared / paint | public/picker-sheet.js:71:360 |
| HLP-00395 | L1 | input / field | select · value · settings · options | global/shared / select | public/picker-sheet.js:100:69 |
| HLP-00396 | L1 | input / field | kind · value · settings | global/shared / date | public/picker-sheet.js:100:136 |
| HLP-00397 | L3 | picker / date | date · date · {name:'date',label:'日期',required:true} | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:190:39 |
| HLP-00398 | L3 | picker / date | time · time · {name:'time',label:'时间',required:true} | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:191:52 |
| HLP-00399 | L3 | surface / singleChoiceSheet | 作息类型 · sleepProfiles · input.value · value=>{ input.value=value;row.querySelector('[data-sleep-profile-label]').textContent=sleepProfiles.find(option=>option.value===value).label; input.dispatchEvent(new Event('input',{bubbles:true})); } · {selectImmediately:true,name:'sleep-profile'} | role-config:schedule, role-schedule / button.onclick | public/schedule-ui.js:19:7 |
| HLP-00400 | L3 | function toLocaleString() { [native code] } / toLocaleString | zh-CN · {timeZone:timezone\|\|'UTC'} | profile / dateTime | public/schedule-ui.js:32:33 |
| HLP-00401 | L3 | picker / date | type · value · {name,label,required:attrs.includes('required')} | role-config:schedule, role-schedule / input | public/schedule-ui.js:35:90 |
| HLP-00402 | L3 | picker / select | items · value · {name,label} | role-config:schedule, role-schedule / select | public/schedule-ui.js:36:42 |
| HLP-00403 | L3 | button / button | 收藏 · collect · ˋdata-kind="${E(kind)}"ˋ | role-config:schedule, role-schedule / planBody | public/schedule-ui.js:60:424 |
| HLP-00404 | L3 | button / button | 实际安排 · actual · ˋaria-pressed="${!u.original}"ˋ | role-config:schedule, role-schedule / planBody | public/schedule-ui.js:62:458 |
| HLP-00405 | L3 | button / button | 原计划 · original · ˋaria-pressed="${u.original}"ˋ | role-config:schedule, role-schedule / planBody | public/schedule-ui.js:62:516 |
| HLP-00406 | L3 | button / button | Object.keys(v.profile\|\|{}).length?'重新生成生活档案':'自动生成生活档案' · generateProfile | role-config:schedule, role-schedule / profileBody | public/schedule-ui.js:64:163 |
| HLP-00407 | L3 | button / button | '恢复 '+dateTime(b.at,v.timezone) · restoreProfileBackup · ˋdata-index="${i}"ˋ | role-config:schedule, role-schedule / profileBody | public/schedule-ui.js:64:418 |
| HLP-00408 | L3 | input / input | t · k · v.profile?.[k]\|\|'' · textarea · rows="2" | role-config:schedule, role-schedule / profileBody | public/schedule-ui.js:64:703 |
| HLP-00409 | L3 | button / button | 新增穿搭 · addWardrobe ·  · true | role-config:schedule, role-schedule / wardrobeBody | public/schedule-ui.js:65:64 |
| HLP-00410 | L3 | button / button | 编辑 · editWardrobe · ˋdata-id="${E(i.id)}"ˋ | role-config:schedule, role-schedule / wardrobeBody | public/schedule-ui.js:65:463 |
| HLP-00411 | L3 | button / button | 删除 · removeWardrobe · ˋdata-id="${E(i.id)}"ˋ | role-config:schedule, role-schedule / wardrobeBody | public/schedule-ui.js:65:516 |
| HLP-00412 | L3 | button / button | 编辑 · kind==='promise'?'editPromise':'editUserEvent' · ˋdata-id="${E(i.id)}"ˋ | role-config:schedule, role-schedule / eventList | public/schedule-ui.js:67:703 |
| HLP-00413 | L3 | button / button | 编辑 · editEvent · ˋdata-id="${E(i.id)}"ˋ | role-config:schedule, role-schedule / eventList | public/schedule-ui.js:67:806 |
| HLP-00414 | L3 | button / button | 完成 · completeEvent · ˋdata-id="${E(i.id)}"ˋ | role-config:schedule, role-schedule / eventList | public/schedule-ui.js:67:854 |
| HLP-00415 | L3 | button / button | 完成 · kind==='promise'?'completePromise':'completeUserEvent' · ˋdata-id="${E(i.id)}"ˋ | role-config:schedule, role-schedule / eventList | public/schedule-ui.js:67:906 |
| HLP-00416 | L3 | button / button | 取消 · kind==='promise'?'cancelPromise':kind==='user'?'removeUserEvent':'cancelEvent' · ˋdata-id="${E(i.id)}"ˋ | role-config:schedule, role-schedule / eventList | public/schedule-ui.js:67:999 |
| HLP-00417 | L3 | button / button | 新增约定 · addPromise | role-config:schedule, role-schedule / eventsBody | public/schedule-ui.js:68:97 |
| HLP-00418 | L3 | button / button | 新增我的事项 · addUserEvent | role-config:schedule, role-schedule / eventsBody | public/schedule-ui.js:68:230 |
| HLP-00419 | L3 | button / button | 新增长期事件 · addEvent | role-config:schedule, role-schedule / eventsBody | public/schedule-ui.js:68:366 |
| HLP-00420 | L3 | switch / check | 开启此好友日程与穿搭 · enabled · s.enabled??true | role-config:schedule, role-schedule / settingsBody | public/schedule-ui.js:69:111 |
| HLP-00421 | L3 | switch / check | 获取城市天气 · weatherEnabled · s.weatherEnabled??true | role-config:schedule, role-schedule / settingsBody | public/schedule-ui.js:69:196 |
| HLP-00422 | L3 | switch / check | 每天自动生成日程 · autoGenerate · s.autoGenerate??true | role-config:schedule, role-schedule / settingsBody | public/schedule-ui.js:69:254 |
| HLP-00423 | L3 | input / input | 所在城市 · city · v.city\|\|s.city\|\|'' | role-config:schedule, role-schedule / settingsBody | public/schedule-ui.js:69:310 |
| HLP-00424 | L3 | switch / check | 聊天时感知日程与穿搭 · injectIntoChat · s.injectIntoChat??true | role-config:schedule, role-schedule / settingsBody | public/schedule-ui.js:69:352 |
| HLP-00425 | L3 | switch / check | 生成后同步个性签名 · syncBioStatus · s.syncBioStatus??false | role-config:schedule, role-schedule / settingsBody | public/schedule-ui.js:69:414 |
| HLP-00426 | L3 | input / input | AI 自动新增长期事件概率（0～1） · longEventProbability · s.longEventProbability??0 · number · min="0" max="1" step="0.1" required | role-config:schedule, role-schedule / settingsBody | public/schedule-ui.js:69:563 |
| HLP-00427 | L3 | button / button | v.plan?'重写未来安排':'生成今日日程' · generate ·  · true | role-config:schedule, role-schedule / render | public/schedule-ui.js:70:379 |
| HLP-00428 | L3 | button / button | 更新天气 · refreshWeather | role-config:schedule, role-schedule / render | public/schedule-ui.js:70:433 |
| HLP-00429 | L3 | button / button | 重新生成 · generate | role-config:schedule, role-schedule / render | public/schedule-ui.js:70:652 |
| HLP-00430 | L3 | button / button | 重新读取进度 · retry | role-config:schedule, role-schedule / render | public/schedule-ui.js:70:737 |
| HLP-00431 | L3 | input / input | 查看日期 · day · u.day\|\|v.today\|\|'' · date · required | role-config:schedule, role-schedule / render | public/schedule-ui.js:70:866 |
| HLP-00432 | L3 | button / button | typeof h==='string'?h:h.day · historyDay · ˋdata-day="${E(typeof h==='string'?h:h.day)}"ˋ | role-config:schedule, role-schedule / render | public/schedule-ui.js:70:1060 |
| HLP-00433 | L3 | button / button | 重新读取 · retry | role-config:schedule, role-schedule / render | public/schedule-ui.js:71:632 |
| HLP-00434 | L3 | input / input | 搭配描述 · description · draft.description · textarea · required rows="3" maxlength="2000" | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:90:50 |
| HLP-00435 | L3 | picker / select | 类别 · category · draft.category · [['外出','外出'],['居家','居家'],['睡衣','睡衣'],['运动','运动']] | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:90:146 |
| HLP-00436 | L3 | button / button | 选择穿搭图片 · pickImage | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:90:516 |
| HLP-00437 | L3 | button / button | 识别图片中的穿搭 · describeImage | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:90:547 |
| HLP-00438 | L3 | input / input | 内容 · content · item.content\|\|'' · textarea · required maxlength="400" | role-config:schedule, role-schedule / editMatter | public/schedule-ui.js:153:94 |
| HLP-00439 | L3 | input / input | 日期 · date · item.date\|\|item.day\|\|entry(id).view.today\|\|'' · date · required | role-config:schedule, role-schedule / editMatter | public/schedule-ui.js:153:173 |
| HLP-00440 | L3 | input / input | 时间 · time · item.time\|\|item.dueHm\|\|item.eventHm\|\|'09:00' · time · required | role-config:schedule, role-schedule / editMatter | public/schedule-ui.js:153:258 |
| HLP-00441 | L3 | picker / select | 约定类型 · type · item.type\|\|'tell' · [['tell','到时告诉我'],['do','到时做这件事'],['avoid','避免这件事']] | role-config:schedule, role-schedule / editMatter | public/schedule-ui.js:153:352 |
| HLP-00442 | L3 | input / input | 完成后多久回访（小时） · followUpHours · item.followUpHours??(item.followUpAt&&item.dueAt?(item.followUpAt-item.dueAt)/3600000:2) · number · min="1" max="15" step="1" required | role-config:schedule, role-schedule / editMatter | public/schedule-ui.js:153:445 |
| HLP-00443 | L3 | input / input | 事件内容 · content · event.content\|\|event.title\|\|'' · textarea · required maxlength="400" | role-config:schedule, role-schedule / editEvent | public/schedule-ui.js:161:77 |
| HLP-00444 | L3 | input / input | 开始日期 · startDay · event.startDate\|\|entry(id).view.today\|\|'' · date · required | role-config:schedule, role-schedule / editEvent | public/schedule-ui.js:161:172 |
| HLP-00445 | L3 | input / input | 持续天数 · durationDays · event.startDate&&event.endDate?Math.round((Date.parse(event.endDate)-Date.parse(event.startDate))/86400000)+1:1 · number · min="1" max="7" step="1" required | role-config:schedule, role-schedule / editEvent | public/schedule-ui.js:161:259 |
| HLP-00446 | L3 | input / input | 额外安排与想法（选填） · extra ·  · textarea · rows="3" maxlength="2000" | role-config:schedule, role-schedule / generate | public/schedule-ui.js:166:242 |
| HLP-00447 | L3 | picker / select | 指定外出穿搭（选填） · outfitId ·  · [['','由 TA 自己搭配'],...wardrobe.map(w=>[w.id,w.description])] | role-config:schedule, role-schedule / generate | public/schedule-ui.js:166:315 |
| HLP-00448 | L3 | button / button | view.plan?'重写未来安排':'生成今日日程' · generate | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:181:46 |
| HLP-00449 | L3 | button / button | 更新天气 · refreshWeather | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:181:95 |
| HLP-00450 | L3 | input / input | 查看日期 · day · u.inlineDay\|\|view.today · date · required | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:182:76 |
| HLP-00451 | L3 | collapsible / fold | today · 今天的安排与穿搭 · today | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:132 |
| HLP-00452 | L3 | collapsible / fold | profile · 生活档案 · profileBody({...view,profile:{...view.profile,...profileDraft}},true) | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:165 |
| HLP-00453 | L3 | collapsible / fold | wardrobe · 衣柜 · wardrobeBody(view) | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:260 |
| HLP-00454 | L3 | collapsible / fold | events · 约定与事项 · eventsBody(view) | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:303 |
| HLP-00455 | L3 | collapsible / fold | history · 历史日程 · history | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:345 |
| HLP-00456 | L4 | icon-use / uiIcon | plus | stickers, role-stickers / render | public/stickers.js:8:371 |
| HLP-00457 | L4 | icon-use / uiIcon | close | stickers, role-stickers / render | public/stickers.js:8:711 |
| HLP-00458 | L3 | function toLocaleString() { [native code] } / toLocaleString | zh-CN · {maximumFractionDigits:2} | storage / bytes | public/storage-ui.js:11:168 |
| HLP-00459 | L3 | function toLocaleString() { [native code] } / toLocaleString | zh-CN · {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'} | storage / date | public/storage-ui.js:12:21 |
| HLP-00460 | L3 | picker / date | value.at | storage / cleanup | public/storage-ui.js:24:254 |
| HLP-00461 | L3 | button / row | 图片和语音 · bytes(usage.mediaBytes) | storage / render | public/storage-ui.js:30:100 |
| HLP-00462 | L3 | button / row | 文字数据 · bytes(usage.textBytes) | storage / render | public/storage-ui.js:30:137 |
| HLP-00463 | L3 | button / row | P().isLocalMode?.()?'本机设备剩余空间':'服务器硬盘剩余' · bytes(usage.diskFreeBytes) | storage / render | public/storage-ui.js:30:172 |
| HLP-00464 | L3 | button / row | 图片和语音 · bytes(nativeCache.bytes) | storage / render | public/storage-ui.js:31:151 |
| HLP-00465 | L3 | button / row | 自动清理上限 · bytes(nativeCache.limit) | storage / render | public/storage-ui.js:31:189 |
| HLP-00466 | L3 | button / row | 整理状态 · status | storage / render | public/storage-ui.js:33:131 |
| HLP-00467 | L3 | surface / singleChoiceSheet | 聊天图片和语音保存时长 · choices · String(draft) · (value,form)=>{ draft=value==='forever'?value:Number(value); if(form.isConnected){P().closeModal(false);redraw();requestAnimationFrame(()=>document.querySelector('[data-storage-choose]')?.focus({preventScroll:true}));} } · {name:'storage-retention'} | storage / choose | public/storage-ui.js:37:5 |
| HLP-00468 | L3 | switch / check |  | about, settings / bindSettings | public/updates.js:36:5 |
| HLP-00469 | L3 | function toLocaleString() { [native code] } / toLocaleString | zh-CN · {maximumFractionDigits: 1} | about, settings / mb | public/updates.js:123:31 |
| HLP-00470 | L3 | switch / check | force | about, settings / refresh | public/updates.js:199:22 |
| HLP-00471 | L4 | function toLocaleString() { [native code] } / toLocaleString | zh-CN | engine-usage / format | public/usage-ui.js:22:23 |
| HLP-00472 | L4 | icon-use / icon | success?'success':'error' | engine-usage / statusMark | public/usage-ui.js:28:149 |
| HLP-00473 | L4 | icon-use / icon | down | engine-usage / usageToolbar | public/usage-ui.js:77:168 |
| HLP-00474 | L4 | icon-use / icon | info | engine-usage / usageBody | public/usage-ui.js:159:171 |
| HLP-00475 | L4 | icon-use / icon | search | engine-usage / logsBody | public/usage-ui.js:178:61 |
| HLP-00476 | L4 | icon-use / icon | down | engine-usage / logsBody | public/usage-ui.js:178:305 |
| HLP-00477 | L4 | icon-use / icon | down | engine-usage / logsBody | public/usage-ui.js:178:423 |
| HLP-00478 | L4 | icon-use / icon | refresh | engine-usage / render | public/usage-ui.js:183:335 |
| HLP-00479 | L4 | surface / sheet | 统计说明 · ˋ<div class="usage-info"><p>Token 是模型处理输入、生成回复时使用的计量单位，这里的用量不代表账单金额。</p><p>总用量从已有记录累计，之后持续累加。旧版已经清理的历史记录无法补回。</p><p>今天、7天、15天和一个月分别统计对应范围；一个月按近30天计算。趋势固定显示最近7天，按记录时设置的时区划分。</p><p>成功请求缺少用量时会标注估算。失败请求只计已返回的用量。缓存读写单独列出，不重复累加。明细保留近90天内最新2万条，日志页最多显示最近500条。清理明细不影响累计用量。</p></div>ˋ | engine-usage / info | public/usage-ui.js:191:19 |
| HLP-00480 | L4 | surface / sheet | 调用详情 · ˋ<div class="usage-detail-status">${statusMark(r)}${esc(purposeLabel(r.purpose))}${resultLabel(r)}</div><div class="usage-detail-card">${rows.map(([label,value])=>ˋ<div class="usage-detail-row"><span>${label}</span><span>${esc(value)}</span></div>ˋ).join('')}</div>${worldbook\|\|''}${r.success\|\|r.skipped?'':ˋ<div class="usage-detail-error"><b>失败原因</b>${esc(logReason(r))}</div>ˋ}ˋ | engine-usage / showRecord | public/usage-ui.js:209:5 |
| HLP-00481 | L2 | picker / select | session · modeAt(session, event.clientX, event.clientY) | chat / start | public/voice-hold.js:114:13 |
| HLP-00482 | L2 | picker / select | session · modeAt(session, event.clientX, event.clientY) | chat / start | public/voice-hold.js:119:13 |
| HLP-00483 | L2 | picker / select | active · mode | chat / bind | public/voice-hold.js:206:45 |
| HLP-00484 | L3 | surface / confirmDelete | id | voice-warehouse / el.onclick | public/voice-warehouse.js:876:45 |
| HLP-00485 | L3 | picker / select | categories.map(value=>[value,value]) · row.category · {label:'穿搭类型',variant:'filter',attrs:{'data-wardrobe-category':'','aria-label':'穿搭类型'}} | role-config:wardrobe / addRow | public/wardrobe-import.js:118:109 |
| HLP-00486 | L1 | switch / check | key | global/shared / matchEntry | public/worldbook-patterns.js:243:55 |
| HLP-00487 | L1 | switch / check | key | global/shared / matchEntry | public/worldbook-patterns.js:247:71 |
| HLP-00488 | L1 | switch / check | key | global/shared / matchEntry | public/worldbook-patterns.js:248:72 |
| HLP-00489 | L1 | switch / check | key | global/shared / matchEntry | public/worldbook-patterns.js:249:70 |
| HLP-00490 | L1 | switch / check | key | global/shared / matchEntry | public/worldbook-patterns.js:250:71 |
| HLP-00491 | L1 | picker / select | layer | global/shared / expand | public/worldbook-patterns.js:366:22 |
| HLP-00492 | L1 | picker / select | [...tiers[0],...tiers[1],...tiers[2]] | global/shared / planEntries | public/worldbook-patterns.js:369:14 |
| HLP-00493 | L1 | picker / select | tiers[3] | global/shared / planEntries | public/worldbook-patterns.js:372:33 |
| HLP-00494 | L3 | function toLocaleString() { [native code] } / toLocaleString | zh-CN · {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'} | worldbooks, worldbook-detail / recentHtml | public/worldbooks.js:130:21 |
| HLP-00495 | L3 | picker / select | [...choices,...friendList.map(r=>[r.id,'与 '+roleName(r)+' 聊天'])] · testRoleId · {label:'按朋友模拟',variant:'plain',attrs:{'data-wb-test-role':''}} | worldbooks, worldbook-detail / renderTesterBox | public/worldbooks.js:143:9 |
| HLP-00496 | L3 | shell / heading | 世界书 · rightAction | worldbooks / renderShelf | public/worldbooks.js:167:14 |
| HLP-00497 | L3 | shell / heading | 世界书 · rightAction | worldbooks / renderShelf | public/worldbooks.js:223:12 |
| HLP-00498 | L3 | shell / heading | 世界书 | worldbook-detail / renderBookDetail | public/worldbooks.js:233:23 |
| HLP-00499 | L3 | shell / heading | book.name · rightAction | worldbook-detail / renderBookDetail | public/worldbooks.js:269:12 |
| HLP-00500 | L3 | function toLocaleString() { [native code] } / toLocaleString | zh-CN | worldbooks, worldbook-detail / paintTester | public/worldbooks.js:326:49 |
| HLP-00501 | L3 | picker / select |  | worldbooks, worldbook-detail / btn.onclick | public/worldbooks.js:448:13 |
| HLP-00502 | L3 | avatar / avatar | r · 36 | worldbooks, worldbook-detail / openBookModal | public/worldbooks.js:490:162 |
| HLP-00503 | L3 | picker / select | [['before_recent','最近对话前'],['after_char','角色设定后'],['before_char','角色设定前']] · initialPos · {name:'position',label:'插入位置',variant:'plain'} | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:657:15 |
| HLP-00504 | L3 | picker / select | [['','跟随全局（'+wbSettings().scanDepth+' 条）'],...Array.from({length:12},(_,i)=>[String(i+1),'最近 '+(i+1)+' 条'])] · initialDepth · {name:'scanDepth',label:'单独扫描消息数',variant:'plain'} | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:666:15 |
| HLP-00505 | L3 | picker / select | [['contains','普通包含（推荐中文）'],['whole_word','全词匹配（英文缩写）'],['regex','正则匹配（进阶）']] · initialMatchMode · {name:'matchMode',label:'匹配精度',variant:'plain'} | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:670:15 |
| HLP-00506 | L3 | picker / select | [['none','无'],['not_any','出现任意以下词时不触发（排除词）'],['not_all','同时出现全部以下词时不触发'],['and_any','需同时命中任意以下次级词'],['and_all','需同时命中全部以下次级词']] · initialSecMode · {name:'secondaryMode',label:'防误触条件',variant:'plain',attrs:{'data-wb-sec-mode':''}} | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:678:15 |
| HLP-00507 | L2 | avatar / avatar | r · 40 | chat, chat-search, global-search / render | src/web/app/chat-actions.js:106:154 |
| HLP-00508 | L2 | avatar / avatar | m.sender==='system'?{}:m.sender==='user'?deps.state.profile:r · 40 | chat, chat-search, global-search / render | src/web/app/chat-actions.js:109:120 |
| HLP-00509 | L4 | avatar / avatar | r · 40 | global-search / renderGlobalSearch | src/web/app/chat-actions.js:211:632 |
| HLP-00510 | L2 | shell / header | 查找聊天内容 · {back:true} | chat-search / renderChatSearch | src/web/app/chat-actions.js:215:12 |
| HLP-00511 | L2 | picker / date | date · deps.chatSearchDate · {id:'chat-search-date',label:'按日期筛选聊天记录',variant:'plain',placeholder:'日期'} | chat-search / renderChatSearch | src/web/app/chat-actions.js:215:527 |
| HLP-00512 | L2 | avatar / avatar | r · 40 | chat, chat-search, global-search / forwardMessages | src/web/app/chat-actions.js:512:128 |
| HLP-00513 | L2 | avatar / avatar | role · 40 | chat, profile, stickers / forward.onclick | src/web/app/media-upload.js:384:189 |
| HLP-00514 | L3 | shell / header | 皮肤仓库 · {back:true} | skins / renderSkins | src/web/app/settings-pages.js:77:12 |
| HLP-00515 | L3 | picker / select | id | settings, profile, skins, about, role-config, contact-settings, contact-permissions / selectSkin | src/web/app/settings-pages.js:163:7 |
| HLP-00516 | L3 | input / field | 激活码 · code ·  · 粘贴激活码 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / activateSkin | src/web/app/settings-pages.js:189:9 |
| HLP-00517 | L3 | shell / header | 我的状态 · {back:true} | status / renderStatus | src/web/app/settings-pages.js:220:12 |
| HLP-00518 | L3 | avatar / avatar | deps.state.profile · 64 | status / renderStatus | src/web/app/settings-pages.js:220:120 |
| HLP-00519 | L3 | button / plainCell | current?'修改状态':'设个状态' · edit-status | status / renderStatus | src/web/app/settings-pages.js:220:487 |
| HLP-00520 | L3 | button / plainCell | 历史状态 · status-history | status / renderStatus | src/web/app/settings-pages.js:220:536 |
| HLP-00521 | L3 | shell / header | 历史状态 · {back:true} | status-history / renderStatusHistory | src/web/app/settings-pages.js:224:12 |
| HLP-00522 | L3 | function toLocaleString() { [native code] } / toLocaleString | zh-CN · {hourCycle:'h23'} | status-history / renderStatusHistory | src/web/app/settings-pages.js:224:454 |
| HLP-00523 | L3 | shell / header | 消息提醒 · {back:true} | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:273:85 |
| HLP-00524 | L3 | function toLocaleString() { [native code] } / toLocaleString | zh-CN · {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'} | android-keepalive / checkedAt | src/web/app/settings-pages.js:274:60 |
| HLP-00525 | L3 | shell / header | 消息提醒 · {back:true} | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:313:12 |
| HLP-00526 | L3 | shell / header | 消息提醒 · {back:true} | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:360:14 |
| HLP-00527 | L3 | shell / header | 消息提醒 · {back:true} | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:388:12 |
| HLP-00528 | L3 | shell / header | 设置 · {back:true} | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:12 |
| HLP-00529 | L3 | button / plainCell | 个人资料 · edit-profile | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:102 |
| HLP-00530 | L3 | button / plainCell | 账号与安全 · account-security | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:157 |
| HLP-00531 | L3 | button / plainCell | 消息提醒 · android-keepalive | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:259 |
| HLP-00532 | L3 | button / plainCell | window.__pipiLocalMode?'连接服务器':'服务器连接' · android-settings | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:301 |
| HLP-00533 | L3 | button / plainCell | 时区 · engine-timezone · tz | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:507 |
| HLP-00534 | L3 | button / plainCell | 朋友权限 · friend-permissions | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:544 |
| HLP-00535 | L3 | button / plainCell | 备份与恢复 · backup | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:583 |
| HLP-00536 | L3 | button / plainCell | 存储空间 · storage | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:636 |
| HLP-00537 | L3 | button / plainCell | 关于屁屁机 · about | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:682 |
| HLP-00538 | L3 | shell / header | 存储空间 · {back:true} | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:458:28 |
| HLP-00539 | L3 | shell / header | 账号与安全 · {back:true} | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:459:37 |
| HLP-00540 | L3 | shell / header | 朋友权限 · {back:true} | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:460:39 |
| HLP-00541 | L3 | button / plainCell | 通讯录黑名单 · blacklist | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:460:128 |
| HLP-00542 | L3 | shell / header | 朋友资料 · {back:true} | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:461:82 |
| HLP-00543 | L3 | shell / header | 朋友资料 · {back:true} | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:461:150 |
| HLP-00544 | L3 | button / plainCell | 备注 · contact-remark · r.remark\|\|'未填写' | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:461:239 |
| HLP-00545 | L3 | button / plainCell | 标签 · contact-remark · (r.tags\|\|[]).join('、')\|\|'未填写' | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:461:290 |
| HLP-00546 | L3 | button / plainCell | 电话 · contact-remark · r.phone\|\|'未填写' | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:461:355 |
| HLP-00547 | L3 | button / plainCell | 描述 · contact-remark · r.description\|\|'未填写' | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:461:405 |
| HLP-00548 | L3 | button / plainCell | 朋友权限 · contact-permissions · r.permissions?.onlyChat?'仅聊天':'聊天、朋友圈等' | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:461:529 |
| HLP-00549 | L3 | shell / header | 更多信息 · {back:true} | contact-more / renderContactMore | src/web/app/settings-pages.js:462:76 |
| HLP-00550 | L3 | input / field | 备注名 · remark · r.remark\|\|'' · r.name\|\|'' | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editContactRemark | src/web/app/settings-pages.js:464:16 |
| HLP-00551 | L3 | input / field | 标签 · tags · (r.tags\|\|[]).join('，') · 多个标签用逗号分隔 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editContactRemark | src/web/app/settings-pages.js:464:62 |
| HLP-00552 | L3 | input / field | 电话号码 · phone · r.phone\|\|'' · 添加电话号码 · tel | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editContactRemark | src/web/app/settings-pages.js:464:116 |
| HLP-00553 | L3 | input / field | 描述 · description · r.description\|\|'' · 添加描述 · textarea | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editContactRemark | src/web/app/settings-pages.js:464:165 |
| HLP-00554 | L3 | button / plainCell | 好友配置 · open-role-config | contact-settings / friendConfigSection | src/web/app/settings-pages.js:481:40 |
| HLP-00555 | L3 | button / plainCell | TA 的提醒 · role-reminders | contact-settings / friendConfigSection | src/web/app/settings-pages.js:481:79 |
| HLP-00556 | L3 | shell / header | 好友配置 · {back:true} | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:77 |
| HLP-00557 | L3 | shell / header | 好友配置 · {back:true} | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:269 |
| HLP-00558 | L3 | button / plainCell | 角色资料 · edit-role | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:358 |
| HLP-00559 | L3 | button / plainCell | 共同记忆 · memories · String((deps.state.memories\|\|[]).filter(m=>m.roleId===r.id).length)+' 条' | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:390 |
| HLP-00560 | L3 | button / plainCell | TA 的表情库 · role-stickers · window.PipiStickers.roleSummary(r) | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:494 |
| HLP-00561 | L3 | button / plainCell | 日程与穿搭 · edit-role-schedule · deps.state.engine?.data?.schedule?.days?.[r.id]?.outfit?'已有日程':(r.schedulePrompt?'已设偏好':'未设置') | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:603 |
| HLP-00562 | L3 | button / plainCell | TA 的声音 · edit-role-voice · r.voiceId\|\|'跟随全局' | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:740 |
| HLP-00563 | L3 | button / plainCell | 人物参考图与生图 · edit-role-selfie · imageSummary | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:798 |
| HLP-00564 | L3 | button / plainCell | 日常联系 · edit-role-outreach · deps.phonePaired?'服务器控制 · 未同步':r.outreachEnabled!==false?'已开启':'未开启' | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:854 |
| HLP-00565 | L3 | shell / header | 资料设置 · {back:true} | contact-settings / renderContactSettings | src/web/app/settings-pages.js:484:76 |
| HLP-00566 | L3 | button / plainCell | 设置备注和标签 · contact-remark · (r?.tags\|\|[]).join('、')\|\|r?.remark\|\|'未填写' | contact-settings / renderContactSettings | src/web/app/settings-pages.js:484:189 |
| HLP-00567 | L3 | button / plainCell | 把 TA 推荐给朋友 · coming-contact-card | contact-settings / renderContactSettings | src/web/app/settings-pages.js:484:271 |
| HLP-00568 | L3 | switch / toggleCell | 设为星标朋友 · toggle-star · !!r?.starred | contact-settings / renderContactSettings | src/web/app/settings-pages.js:484:319 |
| HLP-00569 | L3 | button / plainCell | 朋友权限 · contact-permissions | contact-settings / renderContactSettings | src/web/app/settings-pages.js:484:369 |
| HLP-00570 | L3 | switch / toggleCell | 加入黑名单 · toggle-block · !!r?.permissions?.blocked | contact-settings / renderContactSettings | src/web/app/settings-pages.js:484:446 |
| HLP-00571 | L3 | shell / header | 朋友权限 · {back:true} | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:486:51 |
| HLP-00572 | L3 | shell / header | 朋友权限 · {back:true} | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:12 |
| HLP-00573 | L3 | switch / toggleCell | 仅聊天 · permission-onlyChat · !!permissions.onlyChat | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:136 |
| HLP-00574 | L3 | switch / toggleCell | 不让 TA 看我的朋友圈 · permission-hideMyMoments · !!permissions.hideMyMoments | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:317 |
| HLP-00575 | L3 | switch / toggleCell | 不看 TA 的朋友圈 · permission-hideTheirMoments · !!permissions.hideTheirMoments | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:401 |
| HLP-00576 | L3 | switch / toggleCell | 加入黑名单 · toggle-block · !!permissions.blocked | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:524 |
| HLP-00577 | L3 | shell / header | 通讯录黑名单 · {back:true} | blacklist / renderBlacklist | src/web/app/settings-pages.js:492:12 |
| HLP-00578 | L3 | avatar / avatar | r · 44 | blacklist / renderBlacklist | src/web/app/settings-pages.js:492:198 |
| HLP-00579 | L3 | shell / header | 个人信息 · {back:true} | profile / renderProfile | src/web/app/settings-pages.js:495:43 |
| HLP-00580 | L3 | avatar / avatar | p · 60 | profile / renderProfile | src/web/app/settings-pages.js:495:256 |
| HLP-00581 | L3 | button / plainCell | 名字 · profile-name · p.name | profile / renderProfile | src/web/app/settings-pages.js:495:296 |
| HLP-00582 | L3 | button / plainCell | 拍一拍 · profile-pat · p.patText\|\|'' | profile / renderProfile | src/web/app/settings-pages.js:495:336 |
| HLP-00583 | L3 | button / plainCell | 屁屁机号 · profile-wechatId · p.wechatId | profile / renderProfile | src/web/app/settings-pages.js:495:383 |
| HLP-00584 | L3 | button / plainCell | 更多信息 · profile-more | profile / renderProfile | src/web/app/settings-pages.js:495:433 |
| HLP-00585 | L3 | shell / header | 更多信息 · {back:true} | profile-more / renderProfileMore | src/web/app/settings-pages.js:497:70 |
| HLP-00586 | L3 | button / plainCell | 性别 · profile-gender · ({male:'男',female:'女'})[p.gender]\|\|'未填写' | profile-more / renderProfileMore | src/web/app/settings-pages.js:497:159 |
| HLP-00587 | L3 | button / plainCell | 地区 · profile-region · p.region\|\|'未填写' | profile-more / renderProfileMore | src/web/app/settings-pages.js:497:235 |
| HLP-00588 | L3 | button / plainCell | 个性签名 · profile-bio · p.bio\|\|'未填写' | profile-more / renderProfileMore | src/web/app/settings-pages.js:497:286 |
| HLP-00589 | L3 | avatar / avatar | deps.state.profile · 100 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / previewProfileAvatar | src/web/app/settings-pages.js:500:157 |
| HLP-00590 | L3 | input / field | labels[key] · key · p[key]\|\|'' ·  · key==='bio'?'textarea':'text' | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfileField | src/web/app/settings-pages.js:537:13 |
| HLP-00591 | L3 | shell / header | 关于屁屁机 · {back:true} | about / renderAbout | src/web/app/settings-pages.js:618:12 |
| HLP-00592 | L3 | shell / header | 备份与恢复 · {back:true} | backup / renderBackup | src/web/app/settings-pages.js:654:12 |
| HLP-00593 | L3 | picker / select |  | settings, profile, skins, about, role-config, contact-settings, contact-permissions / copyText | src/web/app/settings-pages.js:716:11 |
| HLP-00594 | L3 | avatar / avatar | {...entity,avatar:deps.avatarDraft} · 72 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / avatarForm | src/web/app/settings-pages.js:723:99 |
| HLP-00595 | L3 | avatar / avatar | {...entity,avatar:value} · 72 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / renderDraft | src/web/app/settings-pages.js:755:45 |
| HLP-00596 | L3 | input / field | 名字 · name · profile.name · 怎么称呼你 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfile | src/web/app/settings-pages.js:765:36 |
| HLP-00597 | L3 | input / field | 屁屁机号 · wechatId · profile.wechatId · 设置一个个人标识 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfile | src/web/app/settings-pages.js:765:76 |
| HLP-00598 | L3 | input / field | 个性签名 · bio · profile.bio · 写一点此刻的心情 · textarea | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfile | src/web/app/settings-pages.js:765:129 |
| HLP-00599 | L3 | input / field | 地区 · region · profile.region · 例如 中国 · 杭州 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfile | src/web/app/settings-pages.js:765:183 |
| HLP-00600 | L3 | input / field | 名字 · name · r.name · 给这位朋友起个名字 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:790:16 |
| HLP-00601 | L3 | input / field | 备注 · remark · r.remark · 备注只显示在你的通讯录里 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:791:19 |
| HLP-00602 | L3 | input / field | 屁屁机号 · wechatId · r.wechatId · 为角色设置一个标识 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:791:64 |
| HLP-00603 | L3 | input / field | 个性签名 · bio · r.bio · TA 的一句话介绍 · textarea | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:791:112 |
| HLP-00604 | L3 | avatar / avatar | {...r,avatar:deps.avatarDraft} · 72 · true | settings, profile, skins, about, role-config, contact-settings, contact-permissions / usePersona | src/web/app/settings-pages.js:853:94 |
| HLP-00605 | L3 | picker / select | [['','点击刷新读取已配置账号的音色']] ·  · {id:'role-voice-picker',label:'从音色库选一个声音'} | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:890:361 |
| HLP-00606 | L3 | input / field | 专属音色 ID（留空跟随全局） · voiceId · r.voiceId\|\|'' · 例如 voice_id | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:890:546 |
| HLP-00607 | L3 | picker / date | time · r.quietStart\|\|'01:00' · {name:'quietStart',label:'免打扰开始时间'} | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleOutreach | src/web/app/settings-pages.js:924:405 |
| HLP-00608 | L3 | picker / date | time · r.quietEnd\|\|'07:00' · {name:'quietEnd',label:'免打扰结束时间'} | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleOutreach | src/web/app/settings-pages.js:924:494 |
| HLP-00609 | L3 | input / field | 聊天停下后至少等多久再找你（分钟） · proactiveMinutes · String(r.proactiveMinutes\|\|60) · 默认 60 分钟 · number | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleOutreach | src/web/app/settings-pages.js:924:672 |
| HLP-00610 | L3 | function toString() { [native code] } / toString | 16 | settings, profile, skins, about, role-config, contact-settings, contact-permissions / pickBackup | src/web/app/settings-pages.js:990:77 |

## 引擎动态表单逐字段 schema

schema（字段说明表）来自当前启用模块源码。roleOnly 表示仅在好友设置使用；部分字段由专用页面替代或隐藏，不能按本表行数冒充当前画面控件数。每个模块均需检查默认、已配置、禁用及高级展开分支。

| ID | 模块 / 字段 | 类型 / 标签 | 提示 / 条件 | 源码 |
| --- | --- | --- | --- | --- |
| SCH-0001 | waiting / enabled | boolean / 开启消息防抖与连发合并 |  | lib/engine/modules/waiting.cjs:15:5 |
| SCH-0002 | waiting / cancelOnNewMessage | boolean / 回复中途收到你的新消息时重新组织回答 |  | lib/engine/modules/waiting.cjs:16:5 |
| SCH-0003 | waiting / idleSeconds | number / 停顿缓冲（秒） | 从最近一条消息重新计时，期间有新消息就合并；安静后开始回复。；advanced | lib/engine/modules/waiting.cjs:17:5 |
| SCH-0004 | waiting / draftHoldSeconds | number / 输入框留字停手自动解锁（秒） | 框里打了字但停手没发，超过此秒数自动解锁回复前文，避免干等卡住。；advanced | lib/engine/modules/waiting.cjs:18:5 |
| SCH-0005 | waiting / maxWaitSeconds | number / 最长等待上限（秒） | 从这一轮第一条消息算起；到点直接回复已发内容。；advanced | lib/engine/modules/waiting.cjs:19:5 |
| SCH-0006 | schedule / enabled | boolean / 开启每日日程与穿搭 | ；roleOnly | lib/engine/modules/schedule.cjs:1027:5 |
| SCH-0007 | schedule / sleepProfile | select / 作息类型 | ；roleOnly | lib/engine/modules/schedule.cjs:1028:5 |
| SCH-0008 | schedule / autoGenerate | boolean / 为常聊角色每天自动生成日程 | 符合原有活跃条件的角色按各自业务日起点自动生成。 | lib/engine/modules/schedule.cjs:1029:5 |
| SCH-0009 | schedule / injectIntoChat | boolean / 聊天时同步感知此刻日程、天气与穿搭 |  | lib/engine/modules/schedule.cjs:1030:5 |
| SCH-0010 | schedule / syncBioStatus | boolean / 生成日程后自动同步好友个性签名 |  | lib/engine/modules/schedule.cjs:1031:5 |
| SCH-0011 | schedule / boundary | text / 每日换日时间 |  | lib/engine/modules/schedule.cjs:1032:5 |
| SCH-0012 | schedule / outfitNoRepeatDays | number / 穿搭避免重复天数 |  | lib/engine/modules/schedule.cjs:1033:5 |
| SCH-0013 | schedule / referenceHistoryDays | number / 参考过去几天日程 |  | lib/engine/modules/schedule.cjs:1034:5 |
| SCH-0014 | schedule / surpriseProbability | number / 日间生活小插曲发生概率（0~1） | ；advanced | lib/engine/modules/schedule.cjs:1035:5 |
| SCH-0015 | schedule / routineJitterMinutes | number / 每天起床入睡自然浮动范围（分钟） | ；advanced | lib/engine/modules/schedule.cjs:1036:5 |
| SCH-0016 | schedule / chatChangeEnabled | boolean / 允许聊天内容自动微调今日后续安排 | ；advanced | lib/engine/modules/schedule.cjs:1037:5 |
| SCH-0017 | voice / enabled | boolean / 开启发语音功能 |  | lib/engine/modules/voice.cjs:391:13 |
| SCH-0018 | selfie / enabled | boolean / 开启日常拍照与自拍 |  | lib/engine/modules/selfie.cjs:196:5 |
| SCH-0019 | selfie / autoMomentsPhoto | boolean / 发朋友圈时偶尔附上日常照片 |  | lib/engine/modules/selfie.cjs:197:5 |
| SCH-0020 | selfie / stylePrompt | textarea / 默认画风与拍照质感 |  | lib/engine/modules/selfie.cjs:198:5 |
| SCH-0021 | selfie / defaultSize | select / 默认比例与清晰度 | ；advanced | lib/engine/modules/selfie.cjs:199:5 |
| SCH-0022 | selfie / useScheduleOutfit | boolean / 自动结合今日穿搭与当前场景 | ；advanced | lib/engine/modules/selfie.cjs:206:5 |
| SCH-0023 | selfie / maxGroupCount | number / 单次最多连拍张数 | 填写 1 到 4 的整数。；advanced | lib/engine/modules/selfie.cjs:207:5 |
| SCH-0024 | outreach / enabled | boolean / 主动消息 | ；advanced；roleOnly | lib/engine/modules/outreach.cjs:8:2 |
| SCH-0025 | outreach / mode | select / 主动消息方式 | ；advanced | lib/engine/modules/outreach.cjs:9:2 |
| SCH-0026 | outreach / quietHoursEnabled | boolean / 启用免打扰时段 |  | lib/engine/modules/outreach.cjs:10:2 |
| SCH-0027 | outreach / quietStart | text / 免打扰开始时间 |  | lib/engine/modules/outreach.cjs:11:2 |
| SCH-0028 | outreach / quietEnd | text / 免打扰结束时间 |  | lib/engine/modules/outreach.cjs:12:2 |
| SCH-0029 | outreach / minIdleMinutes | number / 主动联系最短间隔（分钟） |  | lib/engine/modules/outreach.cjs:13:2 |
| SCH-0030 | outreach / maxIdleMinutes | number / 主动联系最长间隔（分钟） |  | lib/engine/modules/outreach.cjs:14:2 |
| SCH-0031 | outreach / holdMinutes | number / 等我忙完后多久问一句（分钟） |  | lib/engine/modules/outreach.cjs:15:2 |
| SCH-0032 | outreach / maxUnanswered | number / 最多未回轮数（0表示不限） |  | lib/engine/modules/outreach.cjs:16:2 |
| SCH-0033 | outreach / dailyMaxPerRole | number / 每日主动联系上限 |  | lib/engine/modules/outreach.cjs:17:2 |
| SCH-0034 | outreach / dailyPhotoMax | number / 每日主动照片上限 |  | lib/engine/modules/outreach.cjs:18:2 |
| SCH-0035 | outreach / voiceEnabled | boolean / 允许主动语音 |  | lib/engine/modules/outreach.cjs:19:2 |
| SCH-0036 | outreach / photoEnabled | boolean / 允许主动照片 |  | lib/engine/modules/outreach.cjs:20:2 |
| SCH-0037 | outreach / historyCount | number / 参考近期消息条数 |  | lib/engine/modules/outreach.cjs:21:2 |
| SCH-0038 | outreach / customPrompt | textarea / 主动联系补充提示词 |  | lib/engine/modules/outreach.cjs:22:2 |
| SCH-0039 | outreach / frequencyPreset | select / 旧联系频率 | ；advanced | lib/engine/modules/outreach.cjs:23:2 |
| SCH-0040 | outreach / cooldownMinutes | number / 旧冷却时间 | ；advanced | lib/engine/modules/outreach.cjs:24:2 |
| SCH-0041 | memory / enabled | boolean / 开启长期记忆 |  | lib/engine/modules/memory.cjs:1013:5 |
| SCH-0042 | memory / detailPreset | select / 记忆细致度 |  | lib/engine/modules/memory.cjs:1014:5 |
| SCH-0043 | memory / autoExtract | boolean / 聊完自动整理新记忆与对你的印象 |  | lib/engine/modules/memory.cjs:1019:5 |
| SCH-0044 | memory / extractEveryRounds | number / 每隔几轮对话自动提炼一次 | ；advanced | lib/engine/modules/memory.cjs:1020:5 |
| SCH-0045 | memory / idleReflectMinutes | number / 停聊多久后补提炼（分钟） | ；advanced | lib/engine/modules/memory.cjs:1021:5 |
| SCH-0046 | memory / maxInjectCount | number / 每次聊天最多注入回忆条数 | ；advanced | lib/engine/modules/memory.cjs:1022:5 |
| SCH-0047 | memory / useEmbedding | boolean / 配置嵌入模型时自动建向量索引 | ；advanced | lib/engine/modules/memory.cjs:1023:5 |
| SCH-0048 | memory / enableDecay | boolean / 温和淡忘久未提及的非重要小事 | ；advanced | lib/engine/modules/memory.cjs:1024:5 |
| SCH-0049 | segments / enabled | boolean / 开启分段回复 |  | lib/engine/modules/segments.cjs:4:3 |
| SCH-0050 | segments / intervalMode | select / 发送间隔 |  | lib/engine/modules/segments.cjs:5:3 |
| SCH-0051 | segments / minSeconds | number / 随机间隔最短（秒） | ；showWhen={"key":"intervalMode","value":"random"} | lib/engine/modules/segments.cjs:6:3 |
| SCH-0052 | segments / maxSeconds | number / 随机间隔最长（秒） | ；showWhen={"key":"intervalMode","value":"random"} | lib/engine/modules/segments.cjs:7:3 |
| SCH-0053 | segments / noSplitAbove | number / 超过字数不分段 | 整条回复超过该字数时直接整条发出，不再拆成多条气泡（与 AstrBot 一致）。 | lib/engine/modules/segments.cjs:8:3 |
| SCH-0054 | segments / maxSegments | number / 单次回复最多气泡数 | 即使短回复按句切出很多条，也会自动合并到不超过该条数，防止刷屏。 | lib/engine/modules/segments.cjs:9:3 |
| SCH-0055 | segments / splitMode | select / 分段方式 |  | lib/engine/modules/segments.cjs:10:3 |
| SCH-0056 | segments / onlyLlmResult | boolean / 仅对模型回复分段 | ；advanced | lib/engine/modules/segments.cjs:11:3 |
| SCH-0057 | segments / logBase | number / 文字长度间隔的对数底数 | ；advanced；showWhen={"key":"intervalMode","value":"length"} | lib/engine/modules/segments.cjs:12:3 |
| SCH-0058 | segments / sentencePattern | text / 断句正则表达式 | ；advanced；showWhen={"key":"splitMode","value":"regex"} | lib/engine/modules/segments.cjs:13:3 |
| SCH-0059 | segments / splitWords | textarea / 分段词列表 | 每行填一个词或标点。分段时移除匹配到的分段词。；advanced；showWhen={"key":"splitMode","value":"words"} | lib/engine/modules/segments.cjs:14:3 |
| SCH-0060 | segments / cleanupPattern | text / 内容清理规则 | 填「，。」可逐个去掉中文逗号、句号，也可填「[，。]」等正则表达式。留空保留原文。仅清理参与分段的回复。；advanced | lib/engine/modules/segments.cjs:15:3 |
| SCH-0061 | actions / allowImages | boolean / 生成和发送图片 | 选好生图模型后可以生成新图。拍生活照还需启用「生图与自拍」。 | lib/engine/modules/actions.cjs:37:5 |
| SCH-0062 | actions / allowStickers | boolean / 发送表情 | 角色根据对话，从已分配且识别完成的表情里挑选。 | lib/engine/modules/actions.cjs:38:5 |
| SCH-0063 | actions / allowQuote | boolean / 引用回复 | 角色可引用你发来的某条消息再回复。 | lib/engine/modules/actions.cjs:39:5 |
| SCH-0064 | actions / allowRecall | boolean / 撤回消息 | 角色可撤回自己在两分钟内发出的消息。 | lib/engine/modules/actions.cjs:40:5 |
| SCH-0065 | actions / allowPat | boolean / 拍一拍 | 角色可以在聊天里拍一拍你。 | lib/engine/modules/actions.cjs:41:5 |
| SCH-0066 | actions / allowMoments | boolean / 朋友圈互动 | 角色可发动态，也可以点赞和评论可见动态。 | lib/engine/modules/actions.cjs:42:5 |
| SCH-0067 | actions / allowProfile | boolean / 修改自己的资料 | 角色可更新自己的名字、头像、签名、拍一拍和封面。 | lib/engine/modules/actions.cjs:43:5 |
| SCH-0068 | actions / allowPayments | boolean / 红包和转账 | 角色可使用屁屁机内的虚拟零钱。 | lib/engine/modules/actions.cjs:44:5 |
| SCH-0069 | actions / allowReminders | boolean / 安排提醒 | 角色可创建、查看、修改和删除与你约好的提醒。 | lib/engine/modules/actions.cjs:45:5 |
| SCH-0070 | actions / maxSteps | number / 连续调用轮数上限 | 模型可以在一轮里调用多个工具，每次回复合计最多调用 8 次。 | lib/engine/modules/actions.cjs:47:3 |
| SCH-0071 | actions / initialBalanceCents | number / 好友初始零钱（元） | 新好友首次开通虚拟零钱时发放。 | lib/engine/modules/actions.cjs:48:3 |
| SCH-0072 | actions / redpacketMaxCents | number / 单个红包上限（元） | 你和好友发红包时都适用。 | lib/engine/modules/actions.cjs:49:3 |
| SCH-0073 | actions / dailyRedpacketLimit | number / 好友每日发红包上限 | 按好友计算，填 0 关闭好友发红包。 | lib/engine/modules/actions.cjs:50:3 |
| SCH-0074 | actions / dailyTransferLimit | number / 好友每日发转账上限 | 按好友计算，填 0 关闭好友发转账。 | lib/engine/modules/actions.cjs:51:3 |
| SCH-0075 | actions / refundHours | number / 超时自动退还（小时） | 收款方超时未处理时，零钱退回发送方。；advanced | lib/engine/modules/actions.cjs:52:3 |
| SCH-0076 | compression / strategy | select / 处理方式 |  | lib/engine/modules/compression.cjs:4:3 |
| SCH-0077 | compression / triggerRatio | number / 触发比例 |  | lib/engine/modules/compression.cjs:5:3 |
| SCH-0078 | compression / keepRecentRatio | number / 保留最近原话比例 | 整理旧聊天时，尽量保留最近 16 轮 | lib/engine/modules/compression.cjs:6:3 |
| SCH-0079 | compression / maxTurns | number / 最多保留轮数 | -1 表示不限，其他值至少为 1。；advanced | lib/engine/modules/compression.cjs:7:3 |
| SCH-0080 | compression / dropTurns | number / 每次裁剪轮数 | ；advanced；showWhen={"key":"strategy","value":"truncate"} | lib/engine/modules/compression.cjs:8:3 |
| SCH-0081 | compression / prompt | textarea / 整理要求 | 留空使用内置的陪伴聊天整理要求。；advanced | lib/engine/modules/compression.cjs:9:3 |
| SCH-0082 | caption / prompt | textarea / 转述要求 | ；advanced | lib/engine/modules/caption.cjs:4:3 |
| SCH-0083 | scheduler / maxJobs | number / 每位好友最多未完成提醒 |  | lib/engine/modules/scheduler.cjs:5:3 |
| SCH-0084 | scheduler / minIntervalHours | number / 重复提醒最短间隔（小时） |  | lib/engine/modules/scheduler.cjs:6:3 |
| SCH-0085 | scheduler / lateGraceHours | number / 停机后允许补发（小时） | ；advanced | lib/engine/modules/scheduler.cjs:7:3 |

## 全部 public/icons 图标与图片资源及使用位置

0 个直接解析使用位置只表示静态 URL/辅助函数不能绑定该文件，资源仍列入验收；动态图标映射必须看后表并在运行时验证。

| ID | 资源 | 类型 / bytes | 已解析使用位置 |
| --- | --- | --- | --- |
| ICO-0001 | public/icons/apple-touch-icon.png | png / 2540 | public/index.html:27:38 |
| ICO-0002 | public/icons/channels.svg | svg / 412 | public/app.js:53:82 |
| ICO-0003 | public/icons/contacts/group-filled.svg | svg / 945 | public/contact-icons.css:16:126; public/contact-icons.css:16:177 |
| ICO-0004 | public/icons/contacts/public-account.svg | svg / 403 | public/contact-icons.css:24:129; public/contact-icons.css:24:182 |
| ICO-0005 | public/icons/contacts/service-account.svg | svg / 324 | public/contact-icons.css:28:136; public/contact-icons.css:28:190 |
| ICO-0006 | public/icons/contacts/tag-filled.svg | svg / 488 | public/contact-icons.css:20:126; public/contact-icons.css:20:175 |
| ICO-0007 | public/icons/emoji-fluent3d.webp | webp / 179818 | public/emoji.js:5:74; public/styles.css:633:65 |
| ICO-0008 | public/icons/emoji-noto.webp | webp / 134720 | public/emoji.js:5:34; public/styles.css:632:95 |
| ICO-0009 | public/icons/live.svg | svg / 282 | 0（可能由动态名称/映射引用） |
| ICO-0010 | public/icons/pipi-192.png | png / 2868 | public/android-page.js:374:63; public/android-page.js:531:171; public/android-page.js:531:199; public/sw.js:157:152; public/sw.js:157:180; public/sw.js:227:58; public/sw.js:239:22; public/sw.js:248:69 |
| ICO-0011 | public/icons/pipi-512.png | png / 10763 | 0（可能由动态名称/映射引用） |
| ICO-0012 | public/icons/pipi.svg | svg / 1715 | public/index.html:25:26 |
| ICO-0013 | public/icons/ui/add-friend-outlined.svg | svg / 921 | public/app.js:56:85; public/app.js:2289:347; public/app.js:2294:31 |
| ICO-0014 | public/icons/ui/add-outlined.svg | svg / 334 | public/global-ui.css:1778:27; public/global-ui.css:1778:73; public/waterdrop-shell.css:31:114; public/waterdrop-shell.css:31:159; public/app.js:2285:384 |
| ICO-0015 | public/icons/ui/add2-outlined.svg | svg / 438 | public/app.js:45:40; public/app.js:2536:266; public/app.js:2542:196; public/engine-ui.js:910:165; public/personas.js:901:30; public/worldbooks.js:235:155 |
| ICO-0016 | public/icons/ui/address-book-filled.svg | svg / 602 | 0（可能由动态名称/映射引用） |
| ICO-0017 | public/icons/ui/address-book-outlined.svg | svg / 903 | public/app.js:44:29; src/web/app/chat-actions.js:382:28 |
| ICO-0018 | public/icons/ui/album-filled.svg | svg / 533 | public/app.js:50:201 |
| ICO-0019 | public/icons/ui/album-outlined.svg | svg / 622 | public/global-ui.css:258:21; public/global-ui.css:259:13; public/storage-ui.css:32:110; public/app.js:47:46; public/life-ui.js:137:143; public/wardrobe-import.js:114:79 |
| ICO-0020 | public/icons/ui/alert.svg | svg / 433 | public/global-ui.css:521:156; public/global-ui.css:521:213 |
| ICO-0021 | public/icons/ui/arrow-outlined.svg | svg / 484 | public/app.js:46:13; public/account-ui.js:14:359; public/account-ui.js:14:899; public/app.js:1163:408; public/app.js:2236:540; public/app.js:2236:900; public/app.js:2239:720; public/app.js:2242:720; public/app.js:2295:325; public/classic-entries.js:44:362; public/engine-ui.js:122:259; public/engine-ui.js:313:13; public/engine-ui.js:391:126; public/model-settings.js:459:142; public/model-settings.js:470:134; public/model-settings.js:1200:271; public/model-settings.js:1215:170; public/model-settings.js:1258:107; public/model-settings.js:1293:15; public/personas.js:67:60; public/personas.js:227:130; public/reminder-ui.js:39:100; public/storage-ui.js:29:316; public/updates.js:51:123; src/web/app/chat-actions.js:132:322; src/web/app/chat-actions.js:781:545; src/web/app/settings-pages.js:224:538; src/web/app/settings-pages.js:229:521; src/web/app/settings-pages.js:455:480; src/web/app/settings-pages.js:478:354; src/web/app/settings-pages.js:492:274; src/web/app/settings-pages.js:495:271; src/web/app/settings-pages.js:616:185; src/web/app/settings-pages.js:617:293; src/web/app/settings-pages.js:630:138; src/web/app/settings-pages.js:654:481 |
| ICO-0022 | public/icons/ui/back-filled.svg | svg / 356 | public/app.js:55:90 |
| ICO-0023 | public/icons/ui/backspace.svg | svg / 386 | public/app.js:2539:192 |
| ICO-0024 | public/icons/ui/camera-filled.svg | svg / 433 | public/app.js:50:239; public/features.js:178:511 |
| ICO-0025 | public/icons/ui/camera-outlined.svg | svg / 521 | public/app.js:47:82; public/app.js:2537:70 |
| ICO-0026 | public/icons/ui/check.svg | svg / 392 | public/classic-settings.css:377:196; public/classic-settings.css:377:253; public/global-ui.css:520:249; public/global-ui.css:520:306; public/features.js:463:447; public/model-settings.js:1430:73 |
| ICO-0027 | public/icons/ui/chevron-left.svg | svg / 382 | public/picker-sheet.js:71:174 |
| ICO-0028 | public/icons/ui/chevron-right.svg | svg / 379 | public/global-ui.css:484:610; public/global-ui.css:484:675; public/global-ui.css:862:164; public/global-ui.css:862:229; public/picker-sheet.js:71:360 |
| ICO-0029 | public/icons/ui/close-outlined.svg | svg / 495 | public/app.js:47:11; public/app.js:2215:361; public/app.js:2296:381; public/life-ui.js:153:31; public/usage-ui.js:189:31; public/worldbooks.js:225:305; src/web/app/chat-actions.js:211:350; src/web/app/chat-actions.js:215:335; src/web/app/chat-actions.js:353:139; src/web/app/media-upload.js:332:298; src/web/app/settings-pages.js:229:233; src/web/app/settings-pages.js:232:166 |
| ICO-0030 | public/icons/ui/close.svg | svg / 528 | public/stickers.js:8:711 |
| ICO-0031 | public/icons/ui/coin-filled.svg | svg / 455 | public/features.js:1249:35 |
| ICO-0032 | public/icons/ui/coin-outlined.svg | svg / 319 | public/features.js:1216:7 |
| ICO-0033 | public/icons/ui/comment-outlined.svg | svg / 508 | public/app.js:54:11; public/features.js:291:84; src/web/app/chat-actions.js:711:100 |
| ICO-0034 | public/icons/ui/discover-filled.svg | svg / 398 | 0（可能由动态名称/映射引用） |
| ICO-0035 | public/icons/ui/discover-outlined.svg | svg / 535 | public/app.js:44:74 |
| ICO-0036 | public/icons/ui/display-mobile-outlined.svg | svg / 384 | public/app.js:55:45 |
| ICO-0037 | public/icons/ui/done-filled.svg | svg / 359 | public/app.js:51:51; public/app.js:1059:102; public/app.js:2502:181; public/engine-ui.js:1532:309; public/engine-ui.js:1603:92; public/life-ui.js:272:129; public/life-ui.js:695:181; public/usage-ui.js:224:163; src/web/app/settings-pages.js:72:75; src/web/app/settings-pages.js:780:347 |
| ICO-0038 | public/icons/ui/done2-outlined.svg | svg / 471 | public/app.js:55:10; src/web/app/chat-actions.js:727:96 |
| ICO-0039 | public/icons/ui/dots.svg | svg / 385 | public/classic-controls.css:78:154; public/classic-controls.css:78:210 |
| ICO-0040 | public/icons/ui/favorites.svg | svg / 417 | public/app.js:50:88; public/app.js:50:167; public/features.js:1581:572; src/web/app/chat-actions.js:714:90 |
| ICO-0041 | public/icons/ui/games.svg | svg / 409 | public/app.js:63:15; public/app.js:63:3 |
| ICO-0042 | public/icons/ui/help-outlined.svg | svg / 746 | public/app.js:53:137 |
| ICO-0043 | public/icons/ui/keyboard-outlined.svg | svg / 517 | public/app.js:48:112 |
| ICO-0044 | public/icons/ui/like-filled.svg | svg / 421 | 0（可能由动态名称/映射引用） |
| ICO-0045 | public/icons/ui/like-outlined.svg | svg / 617 | public/app.js:50:11; public/features.js:290:122; public/features.js:322:48 |
| ICO-0046 | public/icons/ui/mini-program-2-outlined.svg | svg / 304 | public/app.js:64:21; public/app.js:64:3 |
| ICO-0047 | public/icons/ui/moment.svg | svg / 1084 | public/life-ui.css:13:79; public/life-ui.css:13:137; public/app.js:53:13 |
| ICO-0048 | public/icons/ui/more-2-outlined.svg | svg / 471 | public/app.js:52:43; public/app.js:3772:28 |
| ICO-0049 | public/icons/ui/more-filled.svg | svg / 352 | public/features.js:292:74; public/features.js:1670:211 |
| ICO-0050 | public/icons/ui/muted.svg | svg / 782 | public/app.js:1975:1104 |
| ICO-0051 | public/icons/ui/news-outlined.svg | svg / 452 | public/app.js:52:10; public/app.js:2301:588 |
| ICO-0052 | public/icons/ui/pay-cards-outlined.svg | svg / 298 | 0（可能由动态名称/映射引用） |
| ICO-0053 | public/icons/ui/pay-mini-fund-outlined.svg | svg / 400 | 0（可能由动态名称/映射引用） |
| ICO-0054 | public/icons/ui/pay-relative-cards.svg | svg / 376 | 0（可能由动态名称/映射引用） |
| ICO-0055 | public/icons/ui/pay-vendor.svg | svg / 698 | 0（可能由动态名称/映射引用） |
| ICO-0056 | public/icons/ui/paylogo-outlined.svg | svg / 410 | public/app.js:52:82 |
| ICO-0057 | public/icons/ui/people-filled.svg | svg / 544 | public/contact-icons.css:10:125; public/contact-icons.css:10:171; public/index.html:24:30; public/app.js:277:424 |
| ICO-0058 | public/icons/ui/people-outlined.svg | svg / 842 | public/app.js:44:109; public/features.js:274:36; public/features.js:421:214; src/web/app/settings-pages.js:87:78; src/web/app/settings-pages.js:88:87; src/web/app/settings-pages.js:89:78 |
| ICO-0059 | public/icons/ui/plus-circle.svg | svg / 438 | public/app.js:45:10 |
| ICO-0060 | public/icons/ui/plus.svg | svg / 367 | public/app.js:2236:823; public/engine-ui.js:688:125; public/engine-ui.js:699:554; public/engine-ui.js:861:138; public/features.js:510:420; public/features.js:1502:267; public/features.js:1767:122; public/model-settings.js:296:494; public/stickers.js:8:371 |
| ICO-0061 | public/icons/ui/qrcode-outlined.svg | svg / 698 | public/waterdrop-shell.css:41:110; public/waterdrop-shell.css:41:158; public/app.js:56:12; public/app.js:2236:518; public/app.js:2296:977 |
| ICO-0062 | public/icons/ui/scan-outlined.svg | svg / 385 | public/app.js:56:47 |
| ICO-0063 | public/icons/ui/scan.svg | svg / 409 | public/global-ui.css:890:296; public/global-ui.css:890:352 |
| ICO-0064 | public/icons/ui/search-outlined.svg | svg / 375 | public/app.js:45:75; public/features.js:182:95; public/features.js:440:84; public/features.js:1594:139; public/app.js:2091:216; public/app.js:2117:360; public/app.js:2215:138; public/app.js:2289:169; public/app.js:2296:139; public/app.js:2535:67; public/worldbooks.js:225:69; src/web/app/chat-actions.js:211:90; src/web/app/chat-actions.js:215:101 |
| ICO-0065 | public/icons/ui/setting-outlined.svg | svg / 1680 | public/app.js:51:14 |
| ICO-0066 | public/icons/ui/sticker-outlined.svg | svg / 547 | public/app.js:48:150; public/features.js:1381:464 |
| ICO-0067 | public/icons/ui/transfer2-outlined.svg | svg / 558 | public/app.js:54:59; public/features.js:1284:323 |
| ICO-0068 | public/icons/ui/video-call-outlined.svg | svg / 467 | public/app.js:47:118 |
| ICO-0069 | public/icons/ui/voice-outlined.svg | svg / 742 | public/app.js:48:11; public/app.js:48:74; public/features.js:1544:165; src/web/app/chat-actions.js:726:97 |
| ICO-0070 | public/icons/ui/voice.svg | svg / 695 | public/app.js:48:50; src/web/app/chat-actions.js:781:138; src/web/app/voice-session.js:15:100 |
| ICO-0071 | public/icons/ui/wallet-outlined.svg | svg / 382 | public/app.js:50:46; public/features.js:1862:151 |
| ICO-0072 | public/icons/ui/waterdrop-glass.svg | svg / 7081 | public/waterdrop-shell.css:441:21 |
| ICO-0073 | public/icons/ui/wechat.svg | svg / 249 | public/life-preview.html:9:26 |
| ICO-0074 | public/icons/waterdrop-sakura.webp | webp / 383938 | public/global-ui.css:52:250; public/global-ui.css:502:147; public/skins.css:68:41; src/web/styles/tokens.css:51:115 |

### 补充 vendor 原生 SVG（不含 originals）

| 资源 |
| --- |
| public/vendor/native-icons/contact-card.svg |
| public/vendor/native-icons/file.svg |
| public/vendor/native-icons/gift.svg |
| public/vendor/native-icons/group.svg |
| public/vendor/native-icons/location.svg |
| public/vendor/native-icons/music.svg |
| public/vendor/native-icons/mute.svg |
| public/vendor/native-icons/nearby.svg |
| public/vendor/native-icons/redpacket.svg |
| public/vendor/native-icons/shake.svg |
| public/vendor/native-icons/shopping.svg |
| public/vendor/native-icons/tag.svg |
| public/vendor/native-icons/tool-folder-filled.svg |
| public/vendor/native-icons/tool-location-filled.svg |
| public/vendor/native-icons/tool-me-filled.svg |
| public/vendor/native-icons/tool-mike-filled.svg |
| public/vendor/native-icons/tool-video-call-filled.svg |

## 全部图标引用、icons 映射与动态名称

| ID | 类别 / 名称 | 目标资源或表达式 | 上下文 | 源码 |
| --- | --- | --- | --- | --- |
| IUS-0001 | literal-resource-url /  | /icons/pipi-192.png | enabled)throw new Error('请先开启新消息通知'); const title='屁屁机 · 测试通知',options={body:'收到一条测试通知',icon:'/icons/pipi-192.png',tag:'pipi-push-test'}; if(navigator.serviceWorker?.controller){ const registration=await pushTimeout(navigator.serviceWorker. | public/android-page.js:374:63 |
| IUS-0002 | literal-resource-url /  | /icons/pipi-192.png | :'')+messagePreview(message,role):'收到新消息',lang:'zh-CN',icon:value.showName&&value.preview&&avatar\|\|'/icons/pipi-192.png',badge:'/icons/pipi-192.png',tag:'pipi-role-'+role.id,renotify:true,data:{roleId:role.id,messageId:message.id,revision:state.revision,scope: | public/android-page.js:531:171 |
| IUS-0003 | literal-resource-url /  | /icons/pipi-192.png | role):'收到新消息',lang:'zh-CN',icon:value.showName&&value.preview&&avatar\|\|'/icons/pipi-192.png',badge:'/icons/pipi-192.png',tag:'pipi-role-'+role.id,renotify:true,data:{roleId:role.id,messageId:message.id,revision:state.revision,scope:adapter?.sessionScope?.()}}) | public/android-page.js:531:199 |
| IUS-0004 | literal-resource-url /  | /icons/channels.svg | aylogo-outlined'), moments:assetIcon('moment',true),channels:'<img class="icon asset-icon" src="/icons/channels.svg" alt="" aria-hidden="true">', info:assetIcon('help-outlined'), copy:'', quote:assetIcon('comment-outlined'), pin:'', transfer:assetIcon( | public/app.js:53:82 |
| IUS-0005 | literal-resource-url /  | /icons/ui/dots.svg | lock;width:max(14px,1.15em);height:max(14px,1.15em);background-color:currentColor;-webkit-mask:url("/icons/ui/dots.svg") center/contain no-repeat;mask:url("/icons/ui/dots.svg") center/contain no-repeat;position:absolute;top:50%;left:50%;transform:translate(-50 | public/classic-controls.css:78:154 |
| IUS-0006 | literal-resource-url /  | /icons/ui/dots.svg | ground-color:currentColor;-webkit-mask:url("/icons/ui/dots.svg") center/contain no-repeat;mask:url("/icons/ui/dots.svg") center/contain no-repeat;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);color:#747b80;font-size:13px;font-weight:700;let | public/classic-controls.css:78:210 |
| IUS-0007 | literal-resource-url /  | /icons/ui/check.svg | lock;width:max(14px,1.15em);height:max(14px,1.15em);background-color:currentColor;-webkit-mask:url("/icons/ui/check.svg") center/contain no-repeat;mask:url("/icons/ui/check.svg") center/contain no-repeat;position:absolute;top:50%;right:11px;transform:translate | public/classic-settings.css:377:196 |
| IUS-0008 | literal-resource-url /  | /icons/ui/check.svg | round-color:currentColor;-webkit-mask:url("/icons/ui/check.svg") center/contain no-repeat;mask:url("/icons/ui/check.svg") center/contain no-repeat;position:absolute;top:50%;right:11px;transform:translateY(-50%);color:var(--green);font-weight:700} body .pt-prof | public/classic-settings.css:377:253 |
| IUS-0009 | literal-resource-url /  | /icons/ui/people-filled.svg | oute=contacts] .contacts [data-action=new-friends]>.contact-tool>.mask-icon{-webkit-mask-image:url('/icons/ui/people-filled.svg');mask-image:url('/icons/ui/people-filled.svg');transform:translateX(-3px)} #view[data-route=contacts] .contacts [data-action=new-fr | public/contact-icons.css:10:125 |
| IUS-0010 | literal-resource-url /  | /icons/ui/people-filled.svg | nds]>.contact-tool>.mask-icon{-webkit-mask-image:url('/icons/ui/people-filled.svg');mask-image:url('/icons/ui/people-filled.svg');transform:translateX(-3px)} #view[data-route=contacts] .contacts [data-action=new-friends]>.contact-tool:after, .view-stack-layer[ | public/contact-icons.css:10:171 |
| IUS-0011 | literal-resource-url /  | /icons/contacts/group-filled.svg | ute=contacts] .contacts [data-action=coming-group]>.contact-tool>.mask-icon{-webkit-mask-image:url('/icons/contacts/group-filled.svg');mask-image:url('/icons/contacts/group-filled.svg')} #view[data-route=contacts] .contacts [data-action=contact-tags]>.contact- | public/contact-icons.css:16:126 |
| IUS-0012 | literal-resource-url /  | /icons/contacts/group-filled.svg | .contact-tool>.mask-icon{-webkit-mask-image:url('/icons/contacts/group-filled.svg');mask-image:url('/icons/contacts/group-filled.svg')} #view[data-route=contacts] .contacts [data-action=contact-tags]>.contact-tool, .view-stack-layer[data-route=contacts] .conta | public/contact-icons.css:16:177 |
| IUS-0013 | literal-resource-url /  | /icons/contacts/tag-filled.svg | ute=contacts] .contacts [data-action=contact-tags]>.contact-tool>.mask-icon{-webkit-mask-image:url('/icons/contacts/tag-filled.svg');mask-image:url('/icons/contacts/tag-filled.svg')} #view[data-route=contacts] .contacts [data-action=coming-official]>.contact-t | public/contact-icons.css:20:126 |
| IUS-0014 | literal-resource-url /  | /icons/contacts/tag-filled.svg | ]>.contact-tool>.mask-icon{-webkit-mask-image:url('/icons/contacts/tag-filled.svg');mask-image:url('/icons/contacts/tag-filled.svg')} #view[data-route=contacts] .contacts [data-action=coming-official]>.contact-tool, .view-stack-layer[data-route=contacts] .cont | public/contact-icons.css:20:175 |
| IUS-0015 | literal-resource-url /  | /icons/contacts/public-account.svg | =contacts] .contacts [data-action=coming-official]>.contact-tool>.mask-icon{-webkit-mask-image:url('/icons/contacts/public-account.svg');mask-image:url('/icons/contacts/public-account.svg');-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-rep | public/contact-icons.css:24:129 |
| IUS-0016 | literal-resource-url /  | /icons/contacts/public-account.svg | ontact-tool>.mask-icon{-webkit-mask-image:url('/icons/contacts/public-account.svg');mask-image:url('/icons/contacts/public-account.svg');-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:cente | public/contact-icons.css:24:182 |
| IUS-0017 | literal-resource-url /  | /icons/contacts/service-account.svg | ts] .contacts [data-action=coming-service-account]>.contact-tool>.mask-icon{-webkit-mask-image:url('/icons/contacts/service-account.svg');mask-image:url('/icons/contacts/service-account.svg');-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-r | public/contact-icons.css:28:136 |
| IUS-0018 | literal-resource-url /  | /icons/contacts/service-account.svg | ntact-tool>.mask-icon{-webkit-mask-image:url('/icons/contacts/service-account.svg');mask-image:url('/icons/contacts/service-account.svg');-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:cent | public/contact-icons.css:28:190 |
| IUS-0019 | literal-resource-url /  | /icons/emoji-noto.webp | skin emoji sprite: Microsoft Fluent Emoji 3D (MIT). 'use strict'; window.PipiEmojiSprite = {"url":"/icons/emoji-noto.webp","waterdropUrl":"/icons/emoji-fluent3d.webp","size":240}; window.PipiEmoji = Object.freeze([ { "token": "[微笑]", "label": "微笑", | public/emoji.js:5:34 |
| IUS-0020 | literal-resource-url /  | /icons/emoji-fluent3d.webp | ji 3D (MIT). 'use strict'; window.PipiEmojiSprite = {"url":"/icons/emoji-noto.webp","waterdropUrl":"/icons/emoji-fluent3d.webp","size":240}; window.PipiEmoji = Object.freeze([ { "token": "[微笑]", "label": "微笑", "row": 0, "col": 0, "x": 0, | public/emoji.js:5:74 |
| IUS-0021 | literal-resource-url /  | /icons/waterdrop-sakura.webp | paper:rgba(255,255,255,.24); --wd-card-shadow:var(--shadow-card); --waterdrop-sakura-wallpaper:url("/icons/waterdrop-sakura.webp"); } html[data-skin="waterdrop"] { --glass-fixed-filter:blur(8px) saturate(205%); --glass-scroll-filter:blur(4.5px) saturate(205%); | public/global-ui.css:52:250 |
| IUS-0022 | literal-resource-url /  | /icons/ui/album-outlined.svg | { content:"";width:22px;height:22px;background:var(--lb-picker-icon,#495a54); -webkit-mask:url("/icons/ui/album-outlined.svg") center/contain no-repeat; mask:url("/icons/ui/album-outlined.svg") center/contain no-repeat; } .view.pt-basic-view .lb-image-av | public/global-ui.css:258:21 |
| IUS-0023 | literal-resource-url /  | /icons/ui/album-outlined.svg | ,#495a54); -webkit-mask:url("/icons/ui/album-outlined.svg") center/contain no-repeat; mask:url("/icons/ui/album-outlined.svg") center/contain no-repeat; } .view.pt-basic-view .lb-image-avatar .lb-image-picture {overflow:visible} .view.pt-basic-view .lb-ima | public/global-ui.css:259:13 |
| IUS-0024 | literal-resource-url /  | /icons/ui/chevron-right.svg | lock;width:max(14px,1.15em);height:max(14px,1.15em);background-color:currentColor;-webkit-mask:url("/icons/ui/chevron-right.svg") center/contain no-repeat;mask:url("/icons/ui/chevron-right.svg") center/contain no-repeat;color:#b2b2b2;} #view .model-context-det | public/global-ui.css:484:610 |
| IUS-0025 | literal-resource-url /  | /icons/ui/chevron-right.svg | lor:currentColor;-webkit-mask:url("/icons/ui/chevron-right.svg") center/contain no-repeat;mask:url("/icons/ui/chevron-right.svg") center/contain no-repeat;color:#b2b2b2;} #view .model-context-details[open] summary::after, .phone-shell > .view-stack-layer .mode | public/global-ui.css:484:675 |
| IUS-0026 | literal-resource-url /  | /icons/waterdrop-sakura.webp | p"], .phone-shell > .view-stack-layer .skin-sample[data-preview-skin="waterdrop"] { background:url("/icons/waterdrop-sakura.webp") center / cover no-repeat #a8b8b6; } #view .skin-option-caption, .phone-shell > .view-stack-layer .skin-option-caption {align-item | public/global-ui.css:502:147 |
| IUS-0027 | literal-resource-url /  | /icons/ui/check.svg | lock;width:max(14px,1.15em);height:max(14px,1.15em);background-color:currentColor;-webkit-mask:url("/icons/ui/check.svg") center/contain no-repeat;mask:url("/icons/ui/check.svg") center/contain no-repeat;} #toast.toast-error::before {content:"";display:inline- | public/global-ui.css:520:249 |
| IUS-0028 | literal-resource-url /  | /icons/ui/check.svg | round-color:currentColor;-webkit-mask:url("/icons/ui/check.svg") center/contain no-repeat;mask:url("/icons/ui/check.svg") center/contain no-repeat;} #toast.toast-error::before {content:"";display:inline-block;width:max(14px,1.15em);height:max(14px,1.15em);back | public/global-ui.css:520:306 |
| IUS-0029 | literal-resource-url /  | /icons/ui/alert.svg | lock;width:max(14px,1.15em);height:max(14px,1.15em);background-color:currentColor;-webkit-mask:url("/icons/ui/alert.svg") center/contain no-repeat;mask:url("/icons/ui/alert.svg") center/contain no-repeat;} #overlay .sheet-actions .sheet-action {justify-content | public/global-ui.css:521:156 |
| IUS-0030 | literal-resource-url /  | /icons/ui/alert.svg | round-color:currentColor;-webkit-mask:url("/icons/ui/alert.svg") center/contain no-repeat;mask:url("/icons/ui/alert.svg") center/contain no-repeat;} #overlay .sheet-actions .sheet-action {justify-content:center;} #overlay .sheet-actions .sheet-action .icon {di | public/global-ui.css:521:213 |
| IUS-0031 | literal-resource-url /  | /icons/ui/chevron-right.svg | lock;width:max(14px,1.15em);height:max(14px,1.15em);background-color:currentColor;-webkit-mask:url("/icons/ui/chevron-right.svg") center/contain no-repeat;mask:url("/icons/ui/chevron-right.svg") center/contain no-repeat;float:right;} .model-parameters[open] > | public/global-ui.css:862:164 |
| IUS-0032 | literal-resource-url /  | /icons/ui/chevron-right.svg | lor:currentColor;-webkit-mask:url("/icons/ui/chevron-right.svg") center/contain no-repeat;mask:url("/icons/ui/chevron-right.svg") center/contain no-repeat;float:right;} .model-parameters[open] > summary::after {transform:rotate(90deg);} /* Status, conversatio | public/global-ui.css:862:229 |
| IUS-0033 | literal-resource-url /  | /icons/ui/scan.svg | an"] .cell-icon::after {content:"";width:22px;height:22px;background:currentColor;-webkit-mask:url('/icons/ui/scan.svg') center/contain no-repeat;mask:url('/icons/ui/scan.svg') center/contain no-repeat;} #view .classic-chat-filters .filter-label, .phone-shell | public/global-ui.css:890:296 |
| IUS-0034 | literal-resource-url /  | /icons/ui/scan.svg | x;background:currentColor;-webkit-mask:url('/icons/ui/scan.svg') center/contain no-repeat;mask:url('/icons/ui/scan.svg') center/contain no-repeat;} #view .classic-chat-filters .filter-label, .phone-shell > .view-stack-layer .classic-chat-filters .filter-label | public/global-ui.css:890:352 |
| IUS-0035 | literal-resource-url /  | /icons/ui/add-outlined.svg | body .view-stack-layer > .topbar [data-rp-action="create-menu"] > .icon { -webkit-mask-image:url('/icons/ui/add-outlined.svg'); mask-image:url('/icons/ui/add-outlined.svg'); width:21px; height:21px; } html[data-skin="waterdrop"] body #view:not([data-route= | public/global-ui.css:1778:27 |
| IUS-0036 | literal-resource-url /  | /icons/ui/add-outlined.svg | on="create-menu"] > .icon { -webkit-mask-image:url('/icons/ui/add-outlined.svg'); mask-image:url('/icons/ui/add-outlined.svg'); width:21px; height:21px; } html[data-skin="waterdrop"] body #view:not([data-route="chat"]) .cell-title, html[data-skin="waterdro | public/global-ui.css:1778:73 |
| IUS-0037 | literal-resource-url /  | /icons/ui/people-filled.svg | pt> <script src="/local-cache.js?v=1"></script> <title>屁屁机</title> <link rel="prefetch" href="/icons/ui/people-filled.svg?v=0.16.4" as="image" type="image/svg+xml" crossorigin> <link rel="icon" href="/icons/pipi.svg" type="image/svg+xml"> <link rel=" | public/index.html:24:30 |
| IUS-0038 | literal-resource-url /  | /icons/pipi.svg | i/people-filled.svg?v=0.16.4" as="image" type="image/svg+xml" crossorigin> <link rel="icon" href="/icons/pipi.svg" type="image/svg+xml"> <link rel="manifest" href="/manifest.webmanifest"> <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" si | public/index.html:25:26 |
| IUS-0039 | literal-resource-url /  | /icons/apple-touch-icon.png | svg+xml"> <link rel="manifest" href="/manifest.webmanifest"> <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" sizes="180x180"> <link rel="stylesheet" href="/tokens.css"> <link rel="stylesheet" href="/vendor/weui.min.css?v=0.12.0"> <lin | public/index.html:27:38 |
| IUS-0040 | literal-resource-url /  | /icons/ui/wechat.svg | <meta name="color-scheme" content="light"> <title>屁屁机 · 生活隔离验收</title> <link rel="icon" href="/icons/ui/wechat.svg?v=0.16.4" type="image/svg+xml"> <link rel="stylesheet" href="/vendor/weui.min.css?v=0.12.0"> <link rel="stylesheet" href="/styles.css?v | public/life-preview.html:9:26 |
| IUS-0041 | literal-resource-url /  | /icons/ui/moment.svg | dth:17px;height:17px} .life-navigation .life-moments-mark{background:currentColor;-webkit-mask:url('/icons/ui/moment.svg') center/contain no-repeat;mask:url('/icons/ui/moment.svg') center/contain no-repeat} .life-navigation .life-wardrobe-mark{background:curre | public/life-ui.css:13:79 |
| IUS-0042 | literal-resource-url /  | /icons/ui/moment.svg | background:currentColor;-webkit-mask:url('/icons/ui/moment.svg') center/contain no-repeat;mask:url('/icons/ui/moment.svg') center/contain no-repeat} .life-navigation .life-wardrobe-mark{background:currentColor;-webkit-mask:url('/vendor/native-icons/shopping.sv | public/life-ui.css:13:137 |
| IUS-0043 | literal-resource-url /  | /vendor/native-icons/shopping.svg | r/contain no-repeat} .life-navigation .life-wardrobe-mark{background:currentColor;-webkit-mask:url('/vendor/native-icons/shopping.svg') center/contain no-repeat;mask:url('/vendor/native-icons/shopping.svg') center/contain no-repeat} .life-navigation .chat-mark | public/life-ui.css:14:80 |
| IUS-0044 | literal-resource-url /  | /vendor/native-icons/shopping.svg | rrentColor;-webkit-mask:url('/vendor/native-icons/shopping.svg') center/contain no-repeat;mask:url('/vendor/native-icons/shopping.svg') center/contain no-repeat} .life-navigation .chat-mark{fill:none;stroke:currentColor;stroke-width:1.8} .life-card{margin:8px | public/life-ui.css:14:151 |
| IUS-0045 | literal-resource-url /  | /icons/waterdrop-sakura.webp | in-option:not(.skin-option-locked):active{transform:none} } :root{--waterdrop-sakura-wallpaper:url("/icons/waterdrop-sakura.webp")} .skin-sample[data-preview-skin="waterdrop"]{background:#a8b8b6 var(--waterdrop-sakura-wallpaper) center / cover no-repeat;color: | public/skins.css:68:41 |
| IUS-0046 | literal-resource-url /  | /icons/ui/album-outlined.svg | pired-preview.is-placeholder::after{content:"";display:block;width:100%;height:100%;background:url('/icons/ui/album-outlined.svg') center/65% no-repeat;opacity:.55} html[data-skin] body #view[data-route="chat"] .chat-messages .message-row.message-expired .voic | public/storage-ui.css:32:110 |
| IUS-0047 | literal-resource-url /  | /icons/emoji-noto.webp | rse)} .wechat-emoji{display:inline-block;width:24px;height:24px;flex-shrink:0;background-image:url('/icons/emoji-noto.webp');background-size:240px 264px;background-repeat:no-repeat;vertical-align:-5px;transform-origin:center} html[data-skin="waterdrop"] .wecha | public/styles.css:632:95 |
| IUS-0048 | literal-resource-url /  | /icons/emoji-fluent3d.webp | align:-5px;transform-origin:center} html[data-skin="waterdrop"] .wechat-emoji{background-image:url('/icons/emoji-fluent3d.webp')} .wechat-emoji.inline-emoji{transform:scale(.9);margin:0 1px} .emoji-panel button .wechat-emoji{vertical-align:middle} .emoji-panel | public/styles.css:633:65 |
| IUS-0049 | literal-resource-url /  | /icons/pipi-192.png | a?.revision,scope:item.data?.scope,messageId:item.data?.messageId},silent:true,renotify:false,icon:'/icons/pipi-192.png',badge:'/icons/pipi-192.png' }); }catch{item.close();} } } async function setNotificationPrivacy(id,data){ let record=await re | public/sw.js:157:152 |
| IUS-0050 | literal-resource-url /  | /icons/pipi-192.png | .scope,messageId:item.data?.messageId},silent:true,renotify:false,icon:'/icons/pipi-192.png',badge:'/icons/pipi-192.png' }); }catch{item.close();} } } async function setNotificationPrivacy(id,data){ let record=await registry(); const scope=data | public/sw.js:157:180 |
| IUS-0051 | literal-resource-url /  | /icons/pipi-192.png | .registration.showNotification('消息状态已更新',{ tag:'pipi-status',silent:true,renotify:false,icon:'/icons/pipi-192.png',data:{} }); return; } const showName=bound&&record.privacy?.showName===true&&payload.showName===true; const preview=bound&&re | public/sw.js:227:58 |
| IUS-0052 | literal-resource-url /  | /icons/pipi-192.png | /^\/api\/media\/[a-f0-9]{32,64}\.(?:png\|jpe?g\|webp\|gif)$/.test(payload.avatar) ?payload.avatar:'/icons/pipi-192.png'; const roleId=bound&&!test&&typeof payload.roleId==='string'&&payload.roleId.length<=200?payload.roleId:''; const badge=bound&&!older&& | public/sw.js:239:22 |
| IUS-0053 | literal-resource-url /  | /icons/pipi-192.png | ?'pipi-push-test':'pipi-push'), renotify:!duplicate,...(duplicate?{silent:true}:{}),icon,badge:'/icons/pipi-192.png', data:roleId?{roleId,revision:payload.revision,scope:payload.scope,messageId}:{} }),applyBadge(badge)]); } self.addEventListener('pus | public/sw.js:248:69 |
| IUS-0054 | literal-resource-url /  | /icons/ui/add-outlined.svg | n="waterdrop"] .view-stack-layer > .topbar [data-action="new-menu"] > .icon{-webkit-mask-image:url('/icons/ui/add-outlined.svg');mask-image:url('/icons/ui/add-outlined.svg');width:21px;height:21px} html[data-skin="waterdrop"] #overlay .top-menu{right:16px;widt | public/waterdrop-shell.css:31:114 |
| IUS-0055 | literal-resource-url /  | /icons/ui/add-outlined.svg | ata-action="new-menu"] > .icon{-webkit-mask-image:url('/icons/ui/add-outlined.svg');mask-image:url('/icons/ui/add-outlined.svg');width:21px;height:21px} html[data-skin="waterdrop"] #overlay .top-menu{right:16px;width:164px;padding:6px;border:1px solid rgba(255 | public/waterdrop-shell.css:31:159 |
| IUS-0056 | literal-resource-url /  | /icons/ui/qrcode-outlined.svg | -skin="waterdrop"] #overlay .top-menu [data-menu-action="coming-pay"] .icon{-webkit-mask-image:url('/icons/ui/qrcode-outlined.svg');mask-image:url('/icons/ui/qrcode-outlined.svg')} /* Fade only the wallpaper under Android navigation keys, never the controls. * | public/waterdrop-shell.css:41:110 |
| IUS-0057 | literal-resource-url /  | /icons/ui/qrcode-outlined.svg | -action="coming-pay"] .icon{-webkit-mask-image:url('/icons/ui/qrcode-outlined.svg');mask-image:url('/icons/ui/qrcode-outlined.svg')} /* Fade only the wallpaper under Android navigation keys, never the controls. */ html[data-skin="waterdrop"]{--wd-navigation-ca | public/waterdrop-shell.css:41:158 |
| IUS-0058 | literal-resource-url /  | /icons/ui/waterdrop-glass.svg | including in the outgoing view during a swipe. */ html[data-skin="waterdrop"] { --wd-symbols:url("/icons/ui/waterdrop-glass.svg"); } html[data-skin="waterdrop"] .bottom-tabs .tab::before, html[data-skin="waterdrop"] .me-content .cell-icon::before, html[data- | public/waterdrop-shell.css:441:21 |
| IUS-0059 | literal-resource-url /  | /icons/waterdrop-sakura.webp | radial-gradient(circle at 80% 10%, rgba(236, 246, 244, 0.14) 0%, rgba(236, 246, 244, 0) 46%), url("/icons/waterdrop-sakura.webp") center / cover no-repeat #a8b8b6; --search-highlight-bg: rgba(44,91,102,.16); --search-highlight-ink: #204650; --bg-canvas: | src/web/styles/tokens.css:51:115 |
| IUS-0060 | icon-helper-call / assetIcon | /icons/ui/address-book-outlined.svg | <top-level> | public/app.js:44:29 |
| IUS-0061 | icon-helper-call / assetIcon | /icons/ui/discover-outlined.svg | <top-level> | public/app.js:44:74 |
| IUS-0062 | icon-helper-call / assetIcon | /icons/ui/people-outlined.svg | <top-level> | public/app.js:44:109 |
| IUS-0063 | icon-helper-call / assetIcon | /icons/ui/plus-circle.svg | <top-level> | public/app.js:45:10 |
| IUS-0064 | icon-helper-call / assetIcon | /icons/ui/add2-outlined.svg | <top-level> | public/app.js:45:40 |
| IUS-0065 | icon-helper-call / assetIcon | /icons/ui/search-outlined.svg | <top-level> | public/app.js:45:75 |
| IUS-0066 | icon-helper-call / assetIcon | /icons/ui/arrow-outlined.svg | <top-level> | public/app.js:46:13 |
| IUS-0067 | icon-helper-call / assetIcon | /icons/ui/close-outlined.svg | <top-level> | public/app.js:47:11 |
| IUS-0068 | icon-helper-call / assetIcon | /icons/ui/album-outlined.svg | <top-level> | public/app.js:47:46 |
| IUS-0069 | icon-helper-call / assetIcon | /icons/ui/camera-outlined.svg | <top-level> | public/app.js:47:82 |
| IUS-0070 | icon-helper-call / assetIcon | /icons/ui/video-call-outlined.svg | <top-level> | public/app.js:47:118 |
| IUS-0071 | icon-helper-call / assetIcon | /icons/ui/voice-outlined.svg | <top-level> | public/app.js:48:11 |
| IUS-0072 | icon-helper-call / assetIcon | /icons/ui/voice.svg | <top-level> | public/app.js:48:50 |
| IUS-0073 | icon-helper-call / assetIcon | /icons/ui/voice-outlined.svg | <top-level> | public/app.js:48:74 |
| IUS-0074 | icon-helper-call / assetIcon | /icons/ui/keyboard-outlined.svg | <top-level> | public/app.js:48:112 |
| IUS-0075 | icon-helper-call / assetIcon | /icons/ui/sticker-outlined.svg | <top-level> | public/app.js:48:150 |
| IUS-0076 | icon-helper-call / assetIcon | /icons/ui/like-outlined.svg | <top-level> | public/app.js:50:11 |
| IUS-0077 | icon-helper-call / assetIcon | /icons/ui/wallet-outlined.svg | <top-level> | public/app.js:50:46 |
| IUS-0078 | icon-helper-call / assetIcon | /icons/ui/favorites.svg | <top-level> | public/app.js:50:88 |
| IUS-0079 | icon-helper-call / assetIcon | /icons/ui/favorites.svg | <top-level> | public/app.js:50:167 |
| IUS-0080 | icon-helper-call / assetIcon | /icons/ui/album-filled.svg | <top-level> | public/app.js:50:201 |
| IUS-0081 | icon-helper-call / assetIcon | /icons/ui/camera-filled.svg | <top-level> | public/app.js:50:239 |
| IUS-0082 | icon-helper-call / nativeIcon | /vendor/native-icons/tool-me-filled.svg | <top-level> | public/app.js:50:279 |
| IUS-0083 | icon-helper-call / nativeIcon | /vendor/native-icons/tool-video-call-filled.svg | <top-level> | public/app.js:50:369 |
| IUS-0084 | icon-helper-call / nativeIcon | /vendor/native-icons/tool-location-filled.svg | <top-level> | public/app.js:50:420 |
| IUS-0085 | icon-helper-call / nativeIcon | /vendor/native-icons/tool-mike-filled.svg | <top-level> | public/app.js:50:466 |
| IUS-0086 | icon-helper-call / nativeIcon | /vendor/native-icons/tool-folder-filled.svg | <top-level> | public/app.js:50:507 |
| IUS-0087 | icon-helper-call / assetIcon | /icons/ui/setting-outlined.svg | <top-level> | public/app.js:51:14 |
| IUS-0088 | icon-helper-call / assetIcon | /icons/ui/done-filled.svg | <top-level> | public/app.js:51:51 |
| IUS-0089 | icon-helper-call / assetIcon | /icons/ui/news-outlined.svg | <top-level> | public/app.js:52:10 |
| IUS-0090 | icon-helper-call / assetIcon | /icons/ui/more-2-outlined.svg | <top-level> | public/app.js:52:43 |
| IUS-0091 | icon-helper-call / assetIcon | /icons/ui/paylogo-outlined.svg | <top-level> | public/app.js:52:82 |
| IUS-0092 | icon-helper-call / assetIcon | /icons/ui/moment.svg | <top-level> | public/app.js:53:13 |
| IUS-0093 | icon-helper-call / assetIcon | /icons/ui/help-outlined.svg | <top-level> | public/app.js:53:137 |
| IUS-0094 | icon-helper-call / assetIcon | /icons/ui/comment-outlined.svg | <top-level> | public/app.js:54:11 |
| IUS-0095 | icon-helper-call / assetIcon | /icons/ui/transfer2-outlined.svg | <top-level> | public/app.js:54:59 |
| IUS-0096 | icon-helper-call / assetIcon | /icons/ui/done2-outlined.svg | <top-level> | public/app.js:55:10 |
| IUS-0097 | icon-helper-call / assetIcon | /icons/ui/display-mobile-outlined.svg | <top-level> | public/app.js:55:45 |
| IUS-0098 | icon-helper-call / assetIcon | /icons/ui/back-filled.svg | <top-level> | public/app.js:55:90 |
| IUS-0099 | icon-helper-call / assetIcon | /icons/ui/qrcode-outlined.svg | <top-level> | public/app.js:56:12 |
| IUS-0100 | icon-helper-call / assetIcon | /icons/ui/scan-outlined.svg | <top-level> | public/app.js:56:47 |
| IUS-0101 | icon-helper-call / assetIcon | /icons/ui/add-friend-outlined.svg | <top-level> | public/app.js:56:85 |
| IUS-0102 | icon-helper-call / assetIcon | /icons/ui/games.svg | <top-level> | public/app.js:63:15 |
| IUS-0103 | icon-helper-call / assetIcon | /icons/ui/mini-program-2-outlined.svg | <top-level> | public/app.js:64:21 |
| IUS-0104 | icon-helper-call / nativeIcon | name | <top-level> | public/app.js:82:154 |
| IUS-0105 | icon-helper-call / nativeIcon | /vendor/native-icons/contact-card.svg | <top-level> | public/app.js:82:187 |
| IUS-0106 | icon-helper-call / assetIcon | /icons/ui/people-filled.svg | avatar | public/app.js:277:424 |
| IUS-0107 | icon-helper-call / assetIcon | /icons/ui/muted.svg | renderConversation | public/app.js:1975:1104 |
| IUS-0108 | icon-helper-call / uiIcon | /icons/ui/plus.svg | renderMe | public/app.js:2236:823 |
| IUS-0109 | icon-helper-call / assetIcon | /icons/ui/add-outlined.svg | renderChatInfo | public/app.js:2285:384 |
| IUS-0110 | icon-helper-call / assetIcon | /icons/ui/backspace.svg | renderEmojiBoard | public/app.js:2539:192 |
| IUS-0111 | icon-helper-call / uiIcon | /icons/ui/plus.svg | renderRefSlots | public/engine-ui.js:688:125 |
| IUS-0112 | icon-helper-call / uiIcon | /icons/ui/plus.svg | renderRoleReferences | public/engine-ui.js:699:554 |
| IUS-0113 | icon-helper-call / uiIcon | /icons/ui/plus.svg | renderLifeMemories | public/engine-ui.js:861:138 |
| IUS-0114 | icon-helper-call / uiIcon | plus | renderStickers | public/engine-ui.js:919:148 |
| IUS-0115 | icon-helper-call / uiIcon | close | renderStickers | public/engine-ui.js:922:250 |
| IUS-0116 | icon-helper-call / icon | chevron | renderMomentAlbum | public/features.js:116:259 |
| IUS-0117 | icon-helper-call / icon | chevron | renderMomentAlbum | public/features.js:116:459 |
| IUS-0118 | icon-helper-call / icon | chevron | renderMomentAlbum | public/features.js:116:621 |
| IUS-0119 | icon-helper-call / icon | chevron | renderMomentAlbum | public/features.js:119:106 |
| IUS-0120 | icon-helper-call / nativeIcon | /icons/ui/camera-filled.svg | renderOwnTimeline | public/features.js:178:511 |
| IUS-0121 | icon-helper-call / nativeIcon | /icons/ui/search-outlined.svg | searchOwnMoments | public/features.js:182:95 |
| IUS-0122 | icon-helper-call / icon | chevron | unreadBanner | public/features.js:230:86 |
| IUS-0123 | icon-helper-call / nativeIcon | /icons/ui/people-outlined.svg | postVisibilityBadge | public/features.js:274:36 |
| IUS-0124 | icon-helper-call / nativeIcon | /icons/ui/like-outlined.svg | postControls | public/features.js:290:122 |
| IUS-0125 | icon-helper-call / nativeIcon | /icons/ui/comment-outlined.svg | postControls | public/features.js:291:84 |
| IUS-0126 | icon-helper-call / nativeIcon | /icons/ui/more-filled.svg | postControls | public/features.js:292:74 |
| IUS-0127 | icon-helper-call / nativeIcon | /icons/ui/like-outlined.svg | renderMomentReactions | public/features.js:322:48 |
| IUS-0128 | icon-helper-call / icon | tag | pickMomentTags | public/features.js:421:199 |
| IUS-0129 | icon-helper-call / nativeIcon | /icons/ui/people-outlined.svg | pickMomentTags | public/features.js:421:214 |
| IUS-0130 | icon-helper-call / nativeIcon | /icons/ui/search-outlined.svg | pickMomentFriends | public/features.js:440:84 |
| IUS-0131 | icon-helper-call / icon | chevron | pickMomentFriends | public/features.js:440:301 |
| IUS-0132 | icon-helper-call / uiIcon | /icons/ui/check.svg | pickMomentPrivacy | public/features.js:463:447 |
| IUS-0133 | icon-helper-call / icon | chevron | pickMomentPrivacy | public/features.js:463:650 |
| IUS-0134 | icon-helper-call / icon | chevron | pickMomentPrivacy | public/features.js:463:741 |
| IUS-0135 | icon-helper-call / uiIcon | /icons/ui/plus.svg | composeMoment | public/features.js:510:420 |
| IUS-0136 | icon-helper-call / icon | location | composeMoment | public/features.js:510:608 |
| IUS-0137 | icon-helper-call / icon | chevron | composeMoment | public/features.js:510:953 |
| IUS-0138 | icon-helper-call / icon | chevron | composeMoment | public/features.js:510:1169 |
| IUS-0139 | icon-helper-call / icon | close | drawImages | public/features.js:533:379 |
| IUS-0140 | icon-helper-call / icon | back | drawImages | public/features.js:533:560 |
| IUS-0141 | icon-helper-call / icon | chevron | drawImages | public/features.js:533:753 |
| IUS-0142 | icon-helper-call / icon | chevron | composeMoment | public/features.js:565:141 |
| IUS-0143 | icon-helper-call / icon | chevron | manageMoments | public/features.js:591:351 |
| IUS-0144 | icon-helper-call / icon | search | bindMoments | public/features.js:989:155 |
| IUS-0145 | icon-helper-call / icon | more | bindMoments | public/features.js:989:257 |
| IUS-0146 | icon-helper-call / icon | camera | renderLedger | public/features.js:1114:552 |
| IUS-0147 | icon-helper-call / icon | book | renderLedger | public/features.js:1114:1245 |
| IUS-0148 | icon-helper-call / icon | camera | recognizeLedger | public/features.js:1133:102 |
| IUS-0149 | icon-helper-call / nativeIcon | /icons/ui/coin-outlined.svg | renderWallet | public/features.js:1216:7 |
| IUS-0150 | icon-helper-call / icon | chevron | renderWallet | public/features.js:1216:84 |
| IUS-0151 | icon-helper-call / nativeIcon | /icons/ui/coin-filled.svg | walletBalance | public/features.js:1249:35 |
| IUS-0152 | icon-helper-call / icon | redpacket | walletBillRows | public/features.js:1284:303 |
| IUS-0153 | icon-helper-call / nativeIcon | /icons/ui/transfer2-outlined.svg | walletBillRows | public/features.js:1284:323 |
| IUS-0154 | icon-helper-call / icon | transfer | walletTransactionInnerHtml | public/features.js:1302:68 |
| IUS-0155 | icon-helper-call / icon | chevron | walletTransactionInnerHtml | public/features.js:1303:312 |
| IUS-0156 | icon-helper-call / icon | chevron | walletTransfer | public/features.js:1360:235 |
| IUS-0157 | icon-helper-call / nativeIcon | /icons/ui/sticker-outlined.svg | walletTransfer | public/features.js:1381:464 |
| IUS-0158 | icon-helper-call / icon | close | walletTransfer | public/features.js:1381:611 |
| IUS-0159 | icon-helper-call / icon | chevron | walletTransfer | public/features.js:1381:736 |
| IUS-0160 | icon-helper-call / icon | search | walletTransfer | public/features.js:1381:1207 |
| IUS-0161 | icon-helper-call / icon | heart | walletTransfer | public/features.js:1381:1333 |
| IUS-0162 | icon-helper-call / icon | chevron | walletTransfer | public/features.js:1381:1421 |
| IUS-0163 | icon-helper-call / uiIcon | /icons/ui/plus.svg | drawStickers | public/features.js:1502:267 |
| IUS-0164 | icon-helper-call / icon | camera | drawStickers | public/features.js:1503:93 |
| IUS-0165 | icon-helper-call / nativeIcon | /icons/ui/voice-outlined.svg | favoriteBody | public/features.js:1544:165 |
| IUS-0166 | icon-helper-call / nativeIcon | /icons/ui/favorites.svg | html | public/features.js:1581:572 |
| IUS-0167 | icon-helper-call / nativeIcon | /icons/ui/search-outlined.svg | renderFavorites | public/features.js:1594:139 |
| IUS-0168 | icon-helper-call / nativeIcon | /icons/ui/more-filled.svg | paintFavoriteDetail | public/features.js:1670:211 |
| IUS-0169 | icon-helper-call / icon | close | noteTodoFields | public/features.js:1683:285 |
| IUS-0170 | icon-helper-call / icon | close | drawImages | public/features.js:1714:337 |
| IUS-0171 | icon-helper-call / uiIcon | /icons/ui/plus.svg | bindFavorites | public/features.js:1767:122 |
| IUS-0172 | icon-helper-call / nativeIcon | /icons/ui/wallet-outlined.svg | renderServices | public/features.js:1862:151 |
| IUS-0173 | icon-helper-call / icon | book | renderServices | public/features.js:1862:331 |
| IUS-0174 | icon-helper-call / icon | template.icon\|\|'connection' | mark | public/model-settings.js:100:236 |
| IUS-0175 | icon-helper-call / icon | plug | rows | public/model-settings.js:293:126 |
| IUS-0176 | icon-helper-call / icon | settings | rows | public/model-settings.js:294:52 |
| IUS-0177 | icon-helper-call / icon | remove | rows | public/model-settings.js:294:115 |
| IUS-0178 | icon-helper-call / uiIcon | /icons/ui/plus.svg | rows | public/model-settings.js:296:494 |
| IUS-0179 | icon-helper-call / icon | down | sourceCard | public/model-settings.js:348:332 |
| IUS-0180 | icon-helper-call / icon | plug | overview | public/model-settings.js:452:78 |
| IUS-0181 | icon-helper-call / uiIcon | plus | groupBody | public/model-settings.js:458:35 |
| IUS-0182 | icon-helper-call / icon | site | render | public/model-settings.js:469:108 |
| IUS-0183 | icon-helper-call / icon | up | paint | public/model-settings.js:1347:529 |
| IUS-0184 | icon-helper-call / icon | down | paint | public/model-settings.js:1347:701 |
| IUS-0185 | icon-helper-call / uiIcon | /icons/ui/check.svg | paintProbe | public/model-settings.js:1430:73 |
| IUS-0186 | icon-helper-call / uiIcon | /icons/ui/chevron-left.svg | paint | public/picker-sheet.js:71:174 |
| IUS-0187 | icon-helper-call / uiIcon | /icons/ui/chevron-right.svg | paint | public/picker-sheet.js:71:360 |
| IUS-0188 | icon-helper-call / uiIcon | /icons/ui/plus.svg | render | public/stickers.js:8:371 |
| IUS-0189 | icon-helper-call / uiIcon | /icons/ui/close.svg | render | public/stickers.js:8:711 |
| IUS-0190 | icon-helper-call / icon | success?'success':'error' | statusMark | public/usage-ui.js:28:149 |
| IUS-0191 | icon-helper-call / icon | down | usageToolbar | public/usage-ui.js:77:168 |
| IUS-0192 | icon-helper-call / icon | info | usageBody | public/usage-ui.js:159:171 |
| IUS-0193 | icon-helper-call / icon | search | logsBody | public/usage-ui.js:178:61 |
| IUS-0194 | icon-helper-call / icon | down | logsBody | public/usage-ui.js:178:305 |
| IUS-0195 | icon-helper-call / icon | down | logsBody | public/usage-ui.js:178:423 |
| IUS-0196 | icon-helper-call / icon | refresh | render | public/usage-ui.js:183:335 |
| IUS-0197 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | 密码</span>${paired?'<span class="cell-value">请到服务器修改</span>':P().icons.chevron}</button></section><p class="section-title">${paired?'本机登录设备':'登录设备'}</p><section class="section"><div | public/account-ui.js:14:359 |
| IUS-0198 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | value">${account?account.otherSessionCount+' 个':''}</span>${P().icons.chevron}</button></section><p class="page-note">${paired?'仅管理这台手机的登录会话。':'每次登录会建立一个会话。修改密码或退出其他设备后，当前设备保持登录。'} | public/account-ui.js:14:899 |
| IUS-0199 | icon-map-assignment / upload | upload | 2.8 1.5 2.7-4.8L16 3.7a4.1 4.1 0 0 1-8 0Z"/></svg>', }; icons.upload='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap= | public/app.js:58:3 |
| IUS-0200 | icon-map-assignment / scan | scan | e"><path d="M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5"/></svg>'; icons.scan='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="r | public/app.js:59:3 |
| IUS-0201 | icon-map-assignment / games | /icons/ui/games.svg | ('/icons/ui/${name}.svg?v=${iconVersion}')"></span>ˋ; } icons.games=assetIcon('games',true); icons.miniProgram=assetIcon('mini-program-2-outlined'); // Unified Version 4 Po | public/app.js:63:3 |
| IUS-0202 | icon-map-assignment / miniProgram | /icons/ui/mini-program-2-outlined.svg | }')"></span>ˋ; } icons.games=assetIcon('games',true); icons.miniProgram=assetIcon('mini-program-2-outlined'); // Unified Version 4 Porcelain Muted WeChat 5-Color Icon Mothe | public/app.js:64:3 |
| IUS-0203 | icon-map-assignment / moments | moments | Color Icon Mother-Set (24x24, 1.6px round-cap/round-join) icons.moments='<svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.8" stro | public/app.js:66:3 |
| IUS-0204 | icon-map-assignment / discoverModels | discoverModels | 2" r="3.3" stroke="#E5973B" stroke-width="1.45"/></svg>'; icons.discoverModels='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke- | public/app.js:67:3 |
| IUS-0205 | icon-map-assignment / discoverRepository | discoverRepository | -2.05-4.15-4.7-4.7 2.65-.55 4.15-2.05 4.7-4.7Z"/></svg>'; icons.discoverRepository='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" str | public/app.js:68:3 |
| IUS-0206 | icon-map-assignment / discoverCompanion | discoverCompanion | 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/></svg>'; icons.discoverCompanion='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stro | public/app.js:69:3 |
| IUS-0207 | icon-map-assignment / discoverWorldbook | discoverWorldbook | 9.3 12.6c.7 1 1.6 1.45 2.7 1.45s2-.45 2.7-1.45"/></svg>'; icons.discoverWorldbook='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stro | public/app.js:70:3 |
| IUS-0208 | icon-map-assignment / discoverUsage | discoverUsage | 0 0 0-2.2-2.2H13v15.8h5.8a2.2 2.2 0 0 1 2.2 2Z"/></svg>'; icons.discoverUsage='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-l | public/app.js:71:3 |
| IUS-0209 | icon-map-assignment / discoverReminder | discoverReminder | 8"/><path d="M7.3 13.6l2.6-3.1 2.7 2.3 4.1-4.1"/></svg>'; icons.discoverReminder='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" strok | public/app.js:72:3 |
| IUS-0210 | icon-map-assignment / discoverLedger | discoverLedger | ="M12 9.2V13l2.4 1.5M5.2 3.8 3 6M18.8 3.8 21 6"/></svg>'; icons.discoverLedger='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke- | public/app.js:73:3 |
| IUS-0211 | icon-map-assignment / services | services | .8" rx="3.4"/><path d="M8.6 9.6h6.8M8.6 14h4.4"/></svg>'; icons.services='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-lineca | public/app.js:74:3 |
| IUS-0212 | icon-map-assignment / meFavorites | meFavorites | 4.4 1.25Z"/><path d="m8.8 12.3 2.2 2.2 4.4-4.4"/></svg>'; icons.meFavorites='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-li | public/app.js:75:3 |
| IUS-0213 | icon-map-assignment / meAlbum | meAlbum | path d="M19.6 7.8v8.4L12 20.6" stroke="#E46358"/></svg>'; icons.meAlbum='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="#3A96E8" stroke-width="1.6" stroke-linecap="rou | public/app.js:76:3 |
| IUS-0214 | icon-map-assignment / mePersona | mePersona | ath d="m4 15.8 4.8-4.5 3.6 3.4 2.7-2.4 4.9 4.2"/></svg>'; icons.mePersona='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-line | public/app.js:77:3 |
| IUS-0215 | icon-map-assignment / skin | skin | ht="13.2" rx="2.2" fill="none" stroke="#3A96E8"/></svg>'; icons.skin='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="r | public/app.js:78:3 |
| IUS-0216 | icon-map-assignment / voiceWarehouse | voiceWarehouse | .3l2.5 1.4 2.4-4.4L15.8 4a3.8 3.8 0 0 1-7.6 0Z"/></svg>'; icons.voiceWarehouse='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke- | public/app.js:79:3 |
| IUS-0217 | icon-map-assignment / meEmoji | meEmoji | path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/></svg>'; icons.meEmoji='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap | public/app.js:80:3 |
| IUS-0218 | icon-map-assignment / meSettings | meSettings | "10.2" r=".9" fill="currentColor" stroke="none"/></svg>'; icons.meSettings='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-line | public/app.js:81:3 |
| IUS-0219 | icon-map-reference / back | back | data-close aria-label="${isPage ? '返回' : '取消'}">${isPage ? icons.back : '取消'}</button><h3>${esc(title)}</h3>${headerAction}</div><div class="modal-body">${html}</div><div class="m | public/app.js:942:390 |
| IUS-0220 | icon-map-reference / check | /icons/ui/done-filled.svg | ${a.danger?'danger':''}" ${control}${pressed}>${a.selected?icons.check:(a.icon\|\|'')}${esc(a.label)}</button>ˋ; }); overlay.innerHTML = ˋ<div class="overlay-mask" data-clos | public/app.js:1059:102 |
| IUS-0221 | icon-map-reference / icon | icon | ><span class="cell-icon" style="color:${color \|\| '#555'}">${icons[icon] \|\| icons.services}</span><span class="cell-main"><span class="cell-body"><span class="cell-title">${esc(titl | public/app.js:1163:132 |
| IUS-0222 | icon-map-reference / services | services | ell-icon" style="color:${color \|\| '#555'}">${icons[icon] \|\| icons.services}</span><span class="cell-main"><span class="cell-body"><span class="cell-title">${esc(title)}</span>${des | public/app.js:1163:147 |
| IUS-0223 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | ue ? ˋ<span class="cell-value">${esc(value)}</span>ˋ : ''}${icons.chevron}</span></button>ˋ; } function conversationTitle(unread){return unread?ˋ屁屁机 (${unread>99?'99+':unread}) | public/app.js:1163:408 |
| IUS-0224 | icon-map-reference / back | back | utton class="back-btn" data-action="back" aria-label="返回">${icons.back}${otherUnread?ˋ<span class="chat-back-count">${otherUnread>99?'99+':otherUnread}</span>ˋ:ˋ<span>${back === tr | public/app.js:1176:259 |
| IUS-0225 | icon-map-reference / icon | icon | " data-action="${esc(action)}" aria-label="${esc(label)}">${icons[icon] \|\| ''}</button>ˋ; function tabbar(active) { const unread = visibleUnreadCount(); return ˋ<nav clas | public/app.js:1178:131 |
| IUS-0226 | icon-map-reference / chat | chat | ${active===name?'aria-current="page"':''}>${name==='chats'?icons.chat:(active===name?tabIcons[name].in:tabIcons[name].out)}${name==='chats'&&unread ? ˋ<span class="tab-dot">${unre | public/app.js:1181:465 |
| IUS-0227 | icon-map-reference / search | /icons/ui/search-outlined.svg | -entry" data-action="global-search" aria-label="搜索联系人与消息">${icons.search}<span>搜索</span></button></div>${renderChatFilters(visible)}<div class="content"><div class="conversation-li | public/app.js:2091:216 |
| IUS-0228 | icon-map-reference / search | /icons/ui/search-outlined.svg | -entry" data-action="global-search" aria-label="搜索联系人与消息">${icons.search}<span>搜索</span></button></div>ˋ+bar; const tabs=metrics?.tabs\|\|tabbar('chats'); const empty=visible | public/app.js:2117:360 |
| IUS-0229 | icon-map-reference / search | /icons/ui/search-outlined.svg | ˋ<div class="search-bar"><label class="search-input-wrap">${icons.search}<input id="list-search" type="search" value="${esc(searchTerm)}" placeholder="搜索" aria-label="搜索联系人">${sear | public/app.js:2215:138 |
| IUS-0230 | icon-map-reference / close | /icons/ui/close-outlined.svg | -clear" data-action="clear-list-search" aria-label="清除搜索">'+icons.close+'</button>':''}</label></div><div class="content contacts${rail?' contacts-has-index':''}">${!searchTerm?(wa | public/app.js:2215:361 |
| IUS-0231 | icon-map-reference / icon | icon | }"><span class="contact-tool" style="background:${color}">${icons[icon]}</span><span class="cell-body"><span class="cell-title">${title}</span></span></button>ˋ).join('')+(waterdro | public/app.js:2215:679 |
| IUS-0232 | icon-map-reference / qrcode | /icons/ui/qrcode-outlined.svg | file.wechatId\|\|'未设置')}</p></span><span class="profile-qr">${icons.qrcode}</span>${icons.chevron}${legacySkinLayout?'</span>':''}</button><div class="me-status-row"><button class="m | public/app.js:2236:518 |
| IUS-0233 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | </p></span><span class="profile-qr">${icons.qrcode}</span>${icons.chevron}${legacySkinLayout?'</span>':''}</button><div class="me-status-row"><button class="me-status-button ${curr | public/app.js:2236:540 |
| IUS-0234 | icon-map-reference / choice[2 | choice[2 | n-status" aria-label="${current?'查看我的状态':'设置状态'}">${current?icons[choice[2]]:ˋ<span class="status-plus" aria-hidden="true">${uiIcon('plus')}</span>ˋ}<span>${current?esc(choice[1]): | public/app.js:2236:758 |
| IUS-0235 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | span>ˋ}<span>${current?esc(choice[1]):'状态'}</span>${current?icons.chevron:''}</button><button class="me-status-friends" data-unopened disabled aria-label="朋友的状态"></button>${current | public/app.js:2236:900 |
| IUS-0236 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | es\|\|[]).filter(r=>(r.tags\|\|[]).includes(t)).length}</span>${icons.chevron}</button>ˋ).join('')}</section>${!tag&&!tags.length?'<div class="empty"><p>暂无标签</p><p>在朋友资料的「设置备注和标签」中添加。< | public/app.js:2239:720 |
| IUS-0237 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | oin('、')].filter(Boolean).join(' ')\|\|'未填写')}</span></span>${icons.chevron}</button></section><section class="section">${plainCell('朋友圈','contact-moments')}${plainCell('更多信息','conta | public/app.js:2242:720 |
| IUS-0238 | icon-map-reference / chat | chat | d-cell link-cell" data-nav="chat" data-arg="${esc(r.id)}">${icons.chat} 发消息</button><button class="cell centered-cell link-cell role-call" data-unopened disabled><svg class="icon" | public/app.js:2242:985 |
| IUS-0239 | icon-map-reference / search | /icons/ui/search-outlined.svg | " aria-label="搜索屁屁机号或手机号"><span class="search-input-wrap">${icons.search}<span>屁屁机号/手机号</span></span></button><div class="content new-friends">${rows}<button class="cell centered-c | public/app.js:2289:169 |
| IUS-0240 | icon-map-reference / addFriend | /icons/ui/add-friend-outlined.svg | -cell link-cell new-friend-create" data-action="add-role">${icons.addFriend} 创建新朋友</button></div>ˋ; } function renderAddFriend(){ const term=searchTerm.trim().toLowerCase() | public/app.js:2289:347 |
| IUS-0241 | icon-map-reference / addFriend | /icons/ui/add-friend-outlined.svg | \D/g,'').includes(phone)):[]; const createTool=['创建新朋友',icons.addFriend,'add-role','创建一个新的朋友，开始聊天','var(--green)']; const toolRow=([title,icon,action,description,color])=>ˋ | public/app.js:2294:31 |
| IUS-0242 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | /span><span class="cell-desc">${description}</span></span>${icons.chevron}</span></button>ˋ; return header('添加朋友',{back:true})+ˋ<div class="content add-friend-content"><div cla | public/app.js:2295:325 |
| IUS-0243 | icon-map-reference / search | /icons/ui/search-outlined.svg | ><div class="search-bar"><label class="search-input-wrap">${icons.search}<input id="list-search" type="search" placeholder="屁屁机号/手机号" value="${esc(searchTerm)}" aria-label="搜索已有朋友的 | public/app.js:2296:139 |
| IUS-0244 | icon-map-reference / close | /icons/ui/close-outlined.svg | -clear" data-action="clear-list-search" aria-label="清除搜索">'+icons.close+'</button>':''}</label></div>${term?ˋ<section class="section">${toolRow(createTool)}</section><p class="sect | public/app.js:2296:381 |
| IUS-0245 | icon-map-reference / qrcode | /icons/ui/qrcode-outlined.svg | '未设置')} <button data-unopened disabled aria-label="我的二维码">${icons.qrcode}</button></div><section class="section">${toolRow(createTool)}</section>ˋ}</div>ˋ; } function renderMe | public/app.js:2296:977 |
| IUS-0246 | icon-map-reference / book | /icons/ui/news-outlined.svg | ).join('') \|\| ˋ<div class="empty"><div class="empty-icon">${icons.book}</div><h3>记住那些小事</h3><p>一个纪念日、一种习惯，或你希望对方一直记得的约定。</p><button class="primary-btn" data-action="add-memory">添加一 | public/app.js:2301:588 |
| IUS-0247 | icon-map-reference / voiceBubbleWave | voiceBubbleWave | an>ˋ:ˋ<span class="voice-message ${mine?'voice-mine':''}">${icons.voiceBubbleWave}<span>${voiceSeconds}″</span></span>ˋ; if(m.sender==='assistant'&&m.type==='voice'&&m.meta?. | public/app.js:2355:317 |
| IUS-0248 | icon-map-reference / check | /icons/ui/done-filled.svg | es}><span class="payment-receipt-icon" aria-hidden="true">${icons.check}</span><span class="payment-receipt-copy"><strong>${title}</strong></span><strong class="payment-receipt-amo | public/app.js:2502:181 |
| IUS-0249 | icon-map-reference / icon | icon | e':'')+'" data-emoji-tab="'+tab+'" aria-label="'+label+'">'+icons[icon]+'</button>').join('')+'</div>'; let content=''; if(emojiTab==='all')content=(recent.length?'<h3 clas | public/app.js:2532:273 |
| IUS-0250 | icon-map-reference / search | /icons/ui/search-outlined.svg | (emojiTab==='search')content='<label class="emoji-search">'+icons.search+'<input id="emoji-search" type="search" value="'+esc(emojiSearch)+'" placeholder="搜索表情" aria-label="搜索表情">< | public/app.js:2535:67 |
| IUS-0251 | icon-map-reference / add | /icons/ui/add2-outlined.svg | dd-sticker" data-action="add-sticker" aria-label="添加收藏表情">'+icons.add+'</button>'+(state.stickers\|\|[]).filter(s=>safeImage(s.image)).map(s=>'<button type="button" data-sticker="'+e | public/app.js:2536:266 |
| IUS-0252 | icon-map-reference / camera | /icons/ui/camera-outlined.svg | ojiTab==='selfie')content='<div class="emoji-unavailable">'+icons.camera+'<p>自拍表情暂未开放</p></div>'; const board='<section class="emoji-board"'+(emojiExpandedHeight?' style="heigh | public/app.js:2537:70 |
| IUS-0253 | icon-map-reference / add | /icons/ui/add2-outlined.svg | 能" aria-label="更多功能" aria-expanded="'+(panel==='more')+'">'+icons.add+'</button>';} function composeTrailingMode(){ return canSendComposerDraft()\|\|processingImage?.roleId===r | public/app.js:2542:196 |
| IUS-0254 | icon-map-reference / icon | icon | class="panel-icon" data-tool-icon="'+icon+'">'+(mic?micMark:icons[icon])+'</span><span>'+caption+'</span></button>'; }).join(''); const dots=chatToolPages.map((_,i)=>'<butt | public/app.js:2667:76 |
| IUS-0255 | icon-map-reference / choice[2 | choice[2 | );openPage('历史状态',ˋ<div class="status-history-detail"><h3>${icons[choice[2]]}${esc(choice[1])}</h3><p>${esc(item.description\|\|'未填写说明')}</p><time>${esc(new Date(item.startedAt).toLo | public/app.js:2872:261 |
| IUS-0256 | icon-map-reference / voiceBubbleWave | voiceBubbleWave | s="message-bubble"><span class="voice-message voice-mine">${icons.voiceBubbleWave}<span>${Math.ceil(outgoing.durationMs/1000)}″</span></span></div>ˋ:''; // Match the saved row' | public/app.js:3253:107 |
| IUS-0257 | icon-map-reference / edit | /icons/ui/more-2-outlined.svg | } actionSheet(roleName(r),[ {label:'编辑角色资料',icon:icons.edit,run:()=>editRole(r.id)}, {label:r.pinned?'取消置顶聊天':'置顶聊天',icon:icons.pin,run:async()=>{await act('conver | public/app.js:3772:28 |
| IUS-0258 | icon-map-reference / pin | pin | editRole(r.id)}, {label:r.pinned?'取消置顶聊天':'置顶聊天',icon:icons.pin,run:async()=>{await act('conversation.pin',{roleId:r.id,pinned:!r.pinned});refresh();}}, {label:r.hidden | public/app.js:3773:44 |
| IUS-0259 | icon-map-reference / trash | trash | hidden:!r.hidden});refresh();}}, {label:'清空聊天记录',icon:icons.trash,danger:true,run:()=>confirmClearConversation(r,'清空记录')}, {label:'删除联系人',danger:true,run:()=>confirmDia | public/app.js:3775:28 |
| IUS-0260 | icon-map-reference / chat | chat | nerHTML='<div class="auth-content"><div class="auth-logo">'+icons.chat+'</div><h1>本机聊天已退出</h1><p class="auth-subtitle">请在连接设置里切回原服务器，重新登录后再开启「优先在本机聊天」。</p><button type="button" id= | public/app.js:4021:74 |
| IUS-0261 | icon-map-reference / chat | chat | th-content${setup?' is-setup':''}"><div class="auth-logo">${icons.chat}</div><h1${setup?' tabindex="-1"':''}>屁屁机</h1>${setup?'':'<p class="auth-subtitle">熟悉的人和日常，都在这里等你。</p>'}${con | public/app.js:4028:95 |
| IUS-0262 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | small>屁屁机号：${esc(friend.wechatId \|\| '未设置')}</small></span>${P().icons.chevron}</button>ˋ).join('') + '</div>' + (friends.length ? '' : '<p class="classic-entry-note">暂无朋友，可先在通讯录添加。 | public/classic-entries.js:44:362 |
| IUS-0263 | icon-map-reference / back | back | utton class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">${esc(title)}</h2><div class="header-actions">${right}</div></h | public/engine-ui.js:121:223 |
| IUS-0264 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | {value?ˋ<span class="cell-value">${esc(value)}</span>ˋ:''}${P().icons.chevron}</button>ˋ; const section = rows => ˋ<section class="section">${rows}</section>ˋ; const page = (ti | public/engine-ui.js:122:259 |
| IUS-0265 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | ${esc(status.cls)}">${esc(status.label)}</span> ${P().icons.chevron} </button>ˋ; }).join(''); return rows?ˋ<h3 class="section-title fn-group-title">${ | public/engine-ui.js:313:13 |
| IUS-0266 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | >${esc(label)}</span><span class="fn-adv-tag">默认已调好</span>${P().icons.chevron}</summary><div class="fn-adv-body">${body}</div></details>ˋ; } function fnPresetGrid(kind,items,ac | public/engine-ui.js:391:126 |
| IUS-0267 | icon-map-reference / back | back | -tool-heading"><button type="button" data-mem-tab="cards">${P().icons.back} 共同记忆</button><h3>${ui.memTab==='recall'?'测试回忆':'导入与备份'}</h3></div> ${body} </section>ˋ; co | public/engine-ui.js:906:90 |
| IUS-0268 | icon-map-reference / add | /icons/ui/add2-outlined.svg | d-memory" data-role-id="${esc(roleId)}" aria-label="添加记忆">${P().icons.add}</button>ˋ:''; return page(ˋ${r.remark\|\|r.name} · 共同记忆ˋ,tabs+body,rightBtn,true); } function rend | public/engine-ui.js:910:165 |
| IUS-0269 | icon-map-reference / check | /icons/ui/done-filled.svg | )}"><span class="engine-sticker-check" aria-hidden="true">${P().icons.check}</span>${added?'<span class="engine-sticker-added">已添加</span>':''}</span><span class="engine-sticker-nam | public/engine-ui.js:1532:309 |
| IUS-0270 | icon-map-reference / check | /icons/ui/done-filled.svg | ces.map(item=>({label:item.label,icon:item.value===timezone?P().icons.check:'',run:async()=>{if(item.value===timezone)return;const result=await P().api('/api/engine/timezone',{time | public/engine-ui.js:1603:92 |
| IUS-0271 | icon-map-reference / name | name | ? '' : String(value)); const icon = name => (P().icons && P().icons[name]) \|\| ''; // Original pencil mark for the custom ledger's writing action. const ledgerWriteIcon = '<sv | public/features.js:13:38 |
| IUS-0272 | icon-map-reference / image | /icons/ui/album-outlined.svg | {esc(item.image)}" alt="" loading="lazy" decoding="async">ˋ:P().icons.image}</span> <span class="life-wardrobe-name">${esc(item.description)}</span> </button> | public/life-ui.js:137:143 |
| IUS-0273 | icon-map-reference / more | more | eMenu" data-outfit-id="${esc(item.id)}" aria-label="穿搭操作">${P().icons.more}</button> </div> </article>ˋ).join('')}</div>ˋ:ˋ<p class="life-wardrobe-empty">${outfit | public/life-ui.js:142:120 |
| IUS-0274 | icon-map-reference / close | /icons/ui/close-outlined.svg | .modal-header .modal-close'); if(close){close.innerHTML=P().icons.close;close.setAttribute('aria-label','关闭');} if(dialog.querySelector('.life-timeline'))dialog.classList.a | public/life-ui.js:153:31 |
| IUS-0275 | icon-map-reference / check | /icons/ui/done-filled.svg | ${unit}</small><i aria-hidden="true">${month===activeMonth?P().icons.check:''}</i> </button>ˋ).join('')}</div>ˋ); dialog.querySelector('.life-album-month-options').oncli | public/life-ui.js:272:129 |
| IUS-0276 | icon-map-reference / back | back | utton class="back-btn" data-action="back" aria-label="返回">'+P().icons.back+'</button><h2>好友配置</h2></header><div class="content page-content">找不到好友。</div>'; const id=role.id,ui= | public/life-ui.js:475:107 |
| IUS-0277 | icon-map-reference / back | back | utton class="back-btn" data-action="back" aria-label="返回">'+P().icons.back+'</button></div><h2 class="title-centered">好友配置</h2>'+ '<div class="header-actions"></div></header> | public/life-ui.js:491:126 |
| IUS-0278 | icon-map-reference / check | /icons/ui/done-filled.svg | on}季ˋ:'全部季节'}</span><i aria-hidden="true">${option===season?P().icons.check:''}</i></button>ˋ).join('')}</div>ˋ); for(const button of dialog.querySelectorAll('[data-wardrobe- | public/life-ui.js:695:181 |
| IUS-0279 | icon-map-reference / more | more | aria-label="${esc(name)}更多操作" data-provider-menu="${id}">${P().icons.more}</button></div> ${open?ˋ<form id="provider-body-${id}" class="inline-provider-form" data-provider-f | public/model-settings.js:348:452 |
| IUS-0280 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | label}</span><small>向「${item.label}」分组添加服务商</small></span>${P().icons.chevron}</button> <div class="repo-label">${item.use}渠道 · ${list.length}</div> <section class="mod | public/model-settings.js:459:142 |
| IUS-0281 | icon-map-reference / back | back | utton class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">模型仓库</h2><div class="header-actions"></div></header> <div | public/model-settings.js:467:126 |
| IUS-0282 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | o-tag">全分组一键</span><small>一次配置对话、语音、生图与辅助密钥</small></span>${P().icons.chevron}</button> <nav class="repo-tabs" aria-label="模型分类">${tabs}</nav> <div data-repo-group> | public/model-settings.js:470:134 |
| IUS-0283 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | eference-value" title="${esc(value)}">${esc(value)}</span>${P().icons.chevron}</button>ˋ; } function ttsModels(current){return availableModels(current.ai,'tts');} function vo | public/model-settings.js:1200:271 |
| IUS-0284 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | iew"><span>${esc(value\|\|emptyCaptionPrompt)}</span></span>${P().icons.chevron}</summary> <textarea id="caption-prompt" aria-labelledby="caption-prompt-label" name="prompt" | public/model-settings.js:1215:170 |
| IUS-0285 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | e="${esc(info.title\|\|info.text)}">${esc(info.text)}</span>${P().icons.chevron} </button>ˋ; }; const fallbackIds=assign.chatFallbacks\|\|[]; const fallbackNames=fallba | public/model-settings.js:1258:107 |
| IUS-0286 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | ss="mh-row-val">${esc(activeCtxTitle)}</span> ${P().icons.chevron} </summary> <div class="mh-fold-body" aria-labelledby="model-context-heading"> | public/model-settings.js:1293:15 |
| IUS-0287 | icon-map-reference / back | back | utton class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">${esc(title)}</h2><div class="header-actions">${right}</div></h | public/personas.js:15:149 |
| IUS-0288 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | <span class="rp-builtin-more">${saved?'打开设定':'看详情'}${P().icons.chevron\|\|''}</span></span>ˋ; return ˋ<article class="rp-market-card rp-builtin"> ${button(title+ˋ<p | public/personas.js:67:60 |
| IUS-0289 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | alue?'':' is-empty'}">${esc(compact(value)\|\|empty)}</span>${P().icons.chevron\|\|''}ˋ, action,ˋclass="rp-row${stacked?' rp-stacked':''}"ˋ); let pane; if(tab==='setting' | public/personas.js:227:130 |
| IUS-0290 | icon-map-reference / play | play | &window.PipiVoiceWarehouse.icons&&window.PipiVoiceWarehouse.icons.play)\|\|'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg> | public/personas.js:425:104 |
| IUS-0291 | icon-map-reference / stop | stop | &window.PipiVoiceWarehouse.icons&&window.PipiVoiceWarehouse.icons.stop)\|\|'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="1 | public/personas.js:426:104 |
| IUS-0292 | icon-map-reference / loading | loading | &window.PipiVoiceWarehouse.icons&&window.PipiVoiceWarehouse.icons.loading)\|\|'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria | public/personas.js:427:107 |
| IUS-0293 | icon-map-reference / add | /icons/ui/add2-outlined.svg | derMarketBody()}</div>ˋ; } const rightAction=button(P().icons.add,'create-menu','aria-label="新建人设或导入 TXT" class="nav-text"'); return heading(folder?.name\|\|'设定仓库',rightA | public/personas.js:901:30 |
| IUS-0294 | icon-map-reference / more | more | 象参考 ${referenceCount(item)}/6</span></div> ${button(P().icons.more,'menu',ˋ${attrs} class="rp-card-menu" aria-label="${esc(item.name)}的操作"ˋ)} </article>ˋ; }).join | public/personas.js:913:18 |
| IUS-0295 | icon-map-reference / more | more | data-id="${esc(item.id)}" class="rp-folder-open"ˋ)}${button(P().icons.more,'folder-menu',ˋdata-id="${esc(item.id)}" class="rp-folder-menu" aria-label="${esc(item.name)}的文件夹操作"ˋ)}</ | public/personas.js:916:433 |
| IUS-0296 | icon-map-reference / upload | upload | button type="button" id="rp-upload" class="secondary-btn">${P().icons.upload} 上传 TXT</button><input type="file" id="rp-file" accept=".txt,text/plain" hidden></div><textarea name="p | public/personas.js:1089:352 |
| IUS-0297 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | ingCount?ˋ${pendingCount} 条待发ˋ:ˋ${totalCount} 条记录ˋ}</span>${P().icons.chevron} </button>ˋ).join(''); const nav=count>1?ˋ<nav class="model-pagination" aria-label="提醒总览分页"> | public/reminder-ui.js:39:100 |
| IUS-0298 | icon-map-reference / back | back | utton class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">${E(r?.remark\|\|r?.name\|\|'好友')} · 日程与穿搭</h2><div class="header-a | public/schedule-ui.js:71:126 |
| IUS-0299 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | lass="cell-value">${esc(labels.get(String(draft)))}</span>${P().icons.chevron}</button><p class="storage-note">从消息发送时间起计算。升级前的旧消息从完成整理时起计算。</p><p class="storage-note">这里设置聊天图片和语音原件 | public/storage-ui.js:29:316 |
| IUS-0300 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | ><span class="cell-title">网页程序更新</span></span>${window.Pipi.icons.chevron}</summary> <div class="software-update" data-software-update> <p class="software-update-status | public/updates.js:51:123 |
| IUS-0301 | icon-map-reference / back | back | utton class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">用量与日志</h2><div class="header-actions"><button class="icon-btn u | public/usage-ui.js:183:126 |
| IUS-0302 | icon-map-reference / close | /icons/ui/close-outlined.svg | uerySelector('.modal-close'); if(close){close.innerHTML=P().icons.close;close.setAttribute('aria-label','关闭');} } function info(){sheet('统计说明',ˋ<div class="usage-info"><p>T | public/usage-ui.js:189:31 |
| IUS-0303 | icon-map-reference / check | /icons/ui/done-filled.svg | bel:value==='30'?label+'（近30天）':label,icon:value===ui.range?P().icons.check:'',run:()=>reload(value)}))); if(button.dataset.usageAction==='status')pickStatus(); if(butt | public/usage-ui.js:224:163 |
| IUS-0304 | icon-map-reference / back | back | ton class="back-btn" data-action="back" aria-label="返回">' + P().icons.back + '</button></div>' + '<h2 class="title-centered">音色仓库</h2>' + '<div class="header-actions">< | public/voice-warehouse.js:207:102 |
| IUS-0305 | icon-map-reference / image | /icons/ui/album-outlined.svg | ML=ˋ<div class="wardrobe-import-thumb" aria-hidden="true">${P().icons.image}</div> <div class="wardrobe-import-row-main"> <div class="wardrobe-import-row-heading" | public/wardrobe-import.js:114:79 |
| IUS-0306 | icon-map-reference / back | back | utton class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">${esc(title)}</h2><div class="header-actions">${right \|\| ''}</d | public/worldbooks.js:29:161 |
| IUS-0307 | icon-map-reference / more | more | a-id="${esc(book.id)}" aria-label="${esc(book.name)}更多操作">${P().icons.more}</button> </div> </div> </article>ˋ; }).join(''); const pausedBanner = ! | public/worldbooks.js:213:146 |
| IUS-0308 | icon-map-reference / search | /icons/ui/search-outlined.svg | iv class="wb-search-bar"><label class="search-input-wrap">${P().icons.search}<input type="search" id="wb-search" value="${esc(searchTerm)}" placeholder="搜索书名、词条或触发词" aria-label="搜索 | public/worldbooks.js:225:69 |
| IUS-0309 | icon-map-reference / close | /icons/ui/close-outlined.svg | -clear" data-wb-action="clear-search" aria-label="清除搜索">' + P().icons.close + '</button>' : ''}</label></div> ${pausedBanner} ${visible.length ? ˋ<div class="wb-cards"> | public/worldbooks.js:225:305 |
| IUS-0310 | icon-map-reference / add | /icons/ui/add2-outlined.svg | eate-entry" data-book="${esc(book.id)}" aria-label="添加词条">${P().icons.add}</button>ˋ : ''; const rightAction = testAction+add+ˋ<button type="button" class="icon-btn" data-wb-ac | public/worldbooks.js:235:155 |
| IUS-0311 | icon-map-reference / more | more | ="book-menu" data-id="${esc(book.id)}" aria-label="世界书操作">${P().icons.more}</button>ˋ; const constCount = allEntries.filter(e => e.constant).length; const kwCount = allEntr | public/worldbooks.js:236:154 |
| IUS-0312 | icon-map-reference / more | more | -id="${esc(entry.id)}" aria-label="${esc(entry.title)}操作">${P().icons.more}</button> </div> </div> </article>ˋ; }).join(''); return heading(book.na | public/worldbooks.js:263:177 |
| IUS-0313 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | rch-result-copy">'+highlightSearchText(text,term)+'</span>'+icons.chevron+'</button></p>'; panel.onclick=async event=>{ const button=event.target.closest('[data-source-id | src/web/app/chat-actions.js:132:322 |
| IUS-0314 | icon-map-reference / search | /icons/ui/search-outlined.svg | h-bar global-search-bar"><label class="search-input-wrap">${icons.search}<input id="list-search" type="search" placeholder="搜索" value="${esc(deps.globalSearchTerm)}" aria-label="搜索 | src/web/app/chat-actions.js:211:90 |
| IUS-0315 | icon-map-reference / close | /icons/ui/close-outlined.svg | -clear" data-action="clear-list-search" aria-label="清除搜索">'+icons.close+'</button>':''}</label><button class="nav-text" data-action="cancel-global-search">取消</button></div><div cla | src/web/app/chat-actions.js:211:350 |
| IUS-0316 | icon-map-reference / search | /icons/ui/search-outlined.svg | ˋ<div class="search-bar"><label class="search-input-wrap">${icons.search}<input id="chat-search" type="search" value="${esc(deps.chatSearch)}" placeholder="搜索" aria-label="搜索聊天内容"> | src/web/app/chat-actions.js:215:101 |
| IUS-0317 | icon-map-reference / close | /icons/ui/close-outlined.svg | -clear" data-action="clear-chat-search" aria-label="清除搜索">'+icons.close+'</button>':''}</label></div><div class="content"><section class="chat-search-filters" aria-label="筛选聊天记录">< | src/web/app/chat-actions.js:215:335 |
| IUS-0318 | icon-map-reference / close | /icons/ui/close-outlined.svg | type="button" data-action="clear-quote" aria-label="取消引用">${icons.close}</button></div>ˋ; return ˋ<button type="button" class="message-quote ${expired?'quote-expired':''} ${pic | src/web/app/chat-actions.js:353:139 |
| IUS-0319 | icon-map-reference / chat | chat | ed});refresh();}}, {label:markRead?'标为已读':'标为未读',icon:icons.chat,run:async()=>{ if(epoch!==deps.authEpoch)return; const payload={roleId:r.id}; if(mark | src/web/app/chat-actions.js:367:42 |
| IUS-0320 | icon-map-reference / contacts | /icons/ui/address-book-outlined.svg | );toast('已从会话列表隐藏，通讯录中仍可找到');}}, {label:'查看详细资料',icon:icons.contacts,run:()=>showView('role',r.id)} ]);if(deps.pressActive)holdMenuUntilRelease(); } function topMenu( | src/web/app/chat-actions.js:382:28 |
| IUS-0321 | icon-map-reference / icon | icon | ])=>ˋ<button role="menuitem" data-menu-action="${action}">${icons[icon]}<span>${label}</span></button>ˋ).join('')}</div>ˋ;if(deps.pressActive)holdMenuUntilRelease(); const shel | src/web/app/chat-actions.js:389:210 |
| IUS-0322 | icon-map-reference / quote | /icons/ui/comment-outlined.svg | ','forward'].includes(m.type))actions.push({label:'引用',icon:icons.quote,run:()=>{const list=deps.view.querySelector('#chat-messages');if(list){if(!list._vp)resetChatViewportBaselin | src/web/app/chat-actions.js:711:100 |
| IUS-0323 | icon-map-reference / copy | copy | if(ordinary&&m.type==='text')actions.push({label:'复制',icon:icons.copy,needsGesture:true,run:()=>copyText(m.content)}); if(ordinary&&m.status==='sent'&&['text','image','voice', | src/web/app/chat-actions.js:712:64 |
| IUS-0324 | icon-map-reference / messageFavorites | /icons/ui/favorites.svg | ge','voice'].includes(m.type))actions.push({label:'收藏',icon:icons.messageFavorites,run:async()=>{if(deps.state.messages.find(item=>item.id===id)?.meta?.expired){toast('图片或语音已过期，无法收 | src/web/app/chat-actions.js:714:90 |
| IUS-0325 | icon-map-reference / voice | /icons/ui/voice-outlined.svg | assistant'&&m.status!=='demo')actions.push({label:'朗读',icon:icons.voice,run:()=>speakMessage(id)}); if(m.status==='error'&&m.sender==='user'&&!m.meta?.expired)actions.push({lab | src/web/app/chat-actions.js:726:97 |
| IUS-0326 | icon-map-reference / send | /icons/ui/done2-outlined.svg | ==='user'&&!m.meta?.expired)actions.push({label:'重试回复',icon:icons.send,run:()=>confirmRetry(id)}); if(Date.now()-Number(m.createdAt)<=120000&&((m.sender==='user'&&(m.status===' | src/web/app/chat-actions.js:727:96 |
| IUS-0327 | icon-map-reference / trash | trash | ',{destructive:false})}); actions.push({label:'删除',icon:icons.trash,danger:true,run:()=>confirmDialog('删除这条消息？',['redpacket','transfer'].includes(m.type)?'记录删除后无法恢复。未领取的红包和转账仍可 | src/web/app/chat-actions.js:729:35 |
| IUS-0328 | icon-map-reference / voiceWave | /icons/ui/voice.svg | ntry-voice" data-forward-voice="${index}">${expired?'语音已过期':icons.voiceWave} ${Math.max(1,Math.round((entry.meta?.durationMs\|\|1000)/1000))}″</button>${entry.meta?.transcript?ˋ<p>${ | src/web/app/chat-actions.js:781:138 |
| IUS-0329 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | ted="${index}">聊天记录 · ${entry.meta?.entries?.length\|\|0} 条 ${icons.chevron}</button>ˋ:entry.type==='image'?image:ˋ<p>${richText(entry.content)}</p>${image}${expired?.kind==='voice'? | src/web/app/chat-actions.js:781:545 |
| IUS-0330 | icon-map-reference / close | /icons/ui/close-outlined.svg | on type="button" class="lightbox-close" aria-label="关闭图片">${icons.close}</button><span class="image-counter" aria-live="polite"></span><div class="opt-lb-pill" role="group" aria-la | src/web/app/media-upload.js:332:298 |
| IUS-0331 | icon-map-reference / check | /icons/ui/done-filled.svg | on type="button" class="skin-cta-btn is-current" disabled>${icons.check}<span>当前正在使用「${esc(preview.name)}」</span></button>ˋ : previewUnlocked ? ˋ<button type="button" | src/web/app/settings-pages.js:72:75 |
| IUS-0332 | icon-map-reference / back | back | -hidden="true"> <span class="skin-stage-back">${icons.back}</span> <span class="skin-stage-title">试穿预览 · ${esc(preview.name)}</span> <span class | src/web/app/settings-pages.js:82:45 |
| IUS-0333 | icon-map-reference / me | /icons/ui/people-outlined.svg | class="skin-sample-row"><span class="skin-sample-avatar">${icons.me}</span><span class="skin-sample-bubble">早上好！这套皮肤的气泡质感怎么样？</span></span> <span class="skin-sample-ro | src/web/app/settings-pages.js:87:78 |
| IUS-0334 | icon-map-reference / me | /icons/ui/people-outlined.svg | kin-sample-row outgoing"><span class="skin-sample-avatar">${icons.me}</span><span class="skin-sample-bubble">早呀，点下面就能切换或激活～</span></span> <span class="skin-sample-row"> | src/web/app/settings-pages.js:88:87 |
| IUS-0335 | icon-map-reference / me | /icons/ui/people-outlined.svg | class="skin-sample-row"><span class="skin-sample-avatar">${icons.me}</span><span class="skin-sample-bubble">随时可以试穿对比效果</span></span> </div> <div class="skin-st | src/web/app/settings-pages.js:89:78 |
| IUS-0336 | icon-map-reference / choice[2 | choice[2 | ">${esc(deps.state.profile?.name\|\|'我')}</p>${current?ˋ<h3>${icons[choice[2]]}<span>${esc(choice[1])}</span></h3>${current.description?ˋ<p class="status-description">${esc(current.d | src/web/app/settings-pages.js:220:232 |
| IUS-0337 | icon-map-reference / choice[2 | choice[2 | story="${esc(item.id)}"><span class="status-history-icon">${icons[choice[2]]}</span><span class="cell-body"><span class="cell-title">${esc(choice[1])}</span><span class="cell-desc" | src/web/app/settings-pages.js:224:281 |
| IUS-0338 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | .toLocaleString('zh-CN',{hourCycle:'h23'}))}</time></span>${icons.chevron}</button>ˋ;}).join('')}</section>${!history.length?'<div class="empty">暂无历史状态</div>':''}</div>ˋ; } fun | src/web/app/settings-pages.js:224:538 |
| IUS-0339 | icon-map-reference / close | /icons/ui/close-outlined.svg | s" aria-label="取消设置状态" ${deps.statusSaving?'disabled':''}>${icons.close}</button></header><div class="content status-editor"><form id="status-form"><input type="hidden" name="prese | src/web/app/settings-pages.js:229:233 |
| IUS-0340 | icon-map-reference / choice[2 | choice[2 | tton" class="status-selected" data-action="choose-status">${icons[choice[2]]}<span>${esc(choice[1])}</span>${icons.chevron}</button><label class="status-description-field"><span cl | src/web/app/settings-pages.js:229:472 |
| IUS-0341 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | -status">${icons[choice[2]]}<span>${esc(choice[1])}</span>${icons.chevron}</button><label class="status-description-field"><span class="sr-only">说点什么</span><textarea name="descript | src/web/app/settings-pages.js:229:521 |
| IUS-0342 | icon-map-reference / close | /icons/ui/close-outlined.svg | -dismiss" data-action="cancel-status" aria-label="取消设置状态">${icons.close}</button><h2>我的状态</h2><button class="status-history-entry" data-action="status-history">历史</button></header> | src/web/app/settings-pages.js:232:166 |
| IUS-0343 | icon-map-reference / choice[2 | choice[2 | -status-preset="${preset}" aria-label="${esc(choice[1])}">${icons[choice[2]]}<span>${esc(choice[1])}</span></button>ˋ;}).join('')}</div></section>ˋ).join('')}</div></div>ˋ; } f | src/web/app/settings-pages.js:232:632 |
| IUS-0344 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | ifications"><span class="cell-body cell-title">消息提醒</span>'+icons.chevron+'</button>')+plainCell('时区','engine-timezone',tz)+plainCell('朋友权限','friend-permissions')+plainCell('备份与恢复' | src/web/app/settings-pages.js:455:480 |
| IUS-0345 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | terdrop-empty-value':''}">${esc(value)}</span>ˋ:''}${extra\|\|icons.chevron}</button>ˋ;} function toggleCell(title,action,checked=false) {return ˋ<button class="cell plain-cell" da | src/web/app/settings-pages.js:478:354 |
| IUS-0346 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | an class="cell-body cell-title">${esc(roleName(r))}</span>${icons.chevron}</button>ˋ).join('')}</section>${!contacts.length?'<div class="empty ui-empty">暂无黑名单联系人</div>':'<p class=" | src/web/app/settings-pages.js:492:274 |
| IUS-0347 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | span class="cell-body cell-title">头像</span>${avatar(p,60)}${icons.chevron}</button>${plainCell('名字','profile-name',p.name)}${plainCell('拍一拍','profile-pat',p.patText\|\|'')}${plainCel | src/web/app/settings-pages.js:495:271 |
| IUS-0348 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | ell-body"><span class="cell-title">安卓 App 更新</span></span>${icons.chevron}</a></section>ˋ : ''; const sourceRow=ˋ<a class="cell plain-cell" href="${esc(deps.sourceUrl\|\|'https:/ | src/web/app/settings-pages.js:616:185 |
| IUS-0349 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | an class="cell-value">${deps.sourceUrl?'查看':'项目仓库'}</span>${icons.chevron}</a>ˋ; return header('关于屁屁机',{back:true})+ˋ<div class="content page-content about-page"> <div cl | src/web/app/settings-pages.js:617:293 |
| IUS-0350 | icon-map-reference / chat | chat | <div class="about-logo"> <div class="auth-logo">${icons.chat}</div> <h3>屁屁机</h3> <p>v${esc(globalThis.__pipiVersion\|\|'0.16.4')}</p> </div> <di | src/web/app/settings-pages.js:620:34 |
| IUS-0351 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | iagnostics"><span class="cell-body cell-title">连接诊断</span>${icons.chevron}</button></section> <section class="section"> <div class="about-copy"> <h3>使用说明</h | src/web/app/settings-pages.js:630:138 |
| IUS-0352 | icon-map-reference / chevron | /icons/ui/arrow-outlined.svg | ell-title">切换到独立单机模式</span><small>切换后可从备份恢复</small></span>${icons.chevron}</a>ˋ:cell('从备份恢复','backupRestore','restore-backup','','#5382b3','恢复前会再次提示确认')}</section><p class="page-no | src/web/app/settings-pages.js:654:481 |
| IUS-0353 | icon-map-reference / check | /icons/ui/done-filled.svg | hecked':''}><span class="gender-check" aria-hidden="true">${icons.check}</span></label>ˋ).join('')}</section>ˋ,async form=>{ const selected=formValues(form).gender;if(selecte | src/web/app/settings-pages.js:780:347 |
| IUS-0354 | icon-map-reference / voiceWave | /icons/ui/voice.svg | ="message-speech" data-message-speech="${esc(id)}" hidden>${icons.voiceWave}<span class="speech-spinner" aria-hidden="true"></span></button>ˋ; } function renderVoiceTranscript( | src/web/app/voice-session.js:15:100 |

## 全部 JS/HTML 内联 SVG

| ID | 选择器 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- |
| DOM-00017 | svg.icon.chat-mark | global/shared / <top-level> | public/app.js:15:21 |
| DOM-00018 | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:18:12 |
| DOM-00019 | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:19:11 |
| DOM-00020 | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:22:12 |
| DOM-00021 | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:23:11 |
| DOM-00022 | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:26:12 |
| DOM-00023 | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:27:11 |
| DOM-00024 | svg.icon | global/shared / <top-level> | public/app.js:30:28 |
| DOM-00025 | svg.icon | global/shared / <top-level> | public/app.js:33:28 |
| DOM-00026 | svg.icon | global/shared / <top-level> | public/app.js:34:27 |
| DOM-00027 | svg.icon | global/shared / <top-level> | public/app.js:35:23 |
| DOM-00028 | svg.icon | global/shared / <top-level> | public/app.js:36:24 |
| DOM-00029 | svg.icon | global/shared / <top-level> | public/app.js:39:24 |
| DOM-00030 | svg.icon.payment-mark | global/shared / <top-level> | public/app.js:41:27 |
| DOM-00031 | svg.icon.payment-mark | global/shared / <top-level> | public/app.js:42:28 |
| DOM-00032 | svg.icon.nav-back-mark | global/shared / <top-level> | public/app.js:46:64 |
| DOM-00033 | svg.icon.nav-more-mark | global/shared / <top-level> | public/app.js:46:278 |
| DOM-00034 | svg.voice-signal | global/shared / <top-level> | public/app.js:49:22 |
| DOM-00036 | svg.icon | global/shared / <top-level> | public/app.js:56:125 |
| DOM-00037 | svg.icon | global/shared / <top-level> | public/app.js:58:17 |
| DOM-00038 | svg.icon | global/shared / <top-level> | public/app.js:59:15 |
| DOM-00040 | svg.icon | global/shared / <top-level> | public/app.js:66:18 |
| DOM-00041 | svg.icon | global/shared / <top-level> | public/app.js:67:25 |
| DOM-00042 | svg.icon | global/shared / <top-level> | public/app.js:68:29 |
| DOM-00043 | svg.icon | global/shared / <top-level> | public/app.js:69:28 |
| DOM-00044 | svg.icon | global/shared / <top-level> | public/app.js:70:28 |
| DOM-00045 | svg.icon | global/shared / <top-level> | public/app.js:71:24 |
| DOM-00046 | svg.icon | global/shared / <top-level> | public/app.js:72:27 |
| DOM-00047 | svg.icon | global/shared / <top-level> | public/app.js:73:25 |
| DOM-00048 | svg.icon | global/shared / <top-level> | public/app.js:74:19 |
| DOM-00049 | svg.icon | global/shared / <top-level> | public/app.js:75:22 |
| DOM-00050 | svg.icon | global/shared / <top-level> | public/app.js:76:18 |
| DOM-00051 | svg.icon | global/shared / <top-level> | public/app.js:77:20 |
| DOM-00052 | svg.icon | global/shared / <top-level> | public/app.js:78:15 |
| DOM-00053 | svg.icon | global/shared / <top-level> | public/app.js:79:25 |
| DOM-00054 | svg.icon | global/shared / <top-level> | public/app.js:80:18 |
| DOM-00055 | svg.icon | global/shared / <top-level> | public/app.js:81:21 |
| DOM-00056 | svg.icon.status-icon | global/shared / statusSvg | public/app.js:83:26 |
| DOM-00151 | svg.icon | role / renderRole | public/app.js:2242:1087 |
| DOM-00213 | svg.icon | global/shared / <top-level> | public/app.js:2507:18 |
| DOM-00297 | svg | engine-functions, providers / renderFunctionsHub | public/engine-ui.js:310:77 |
| DOM-00468 | svg | moments, moment-album, ledger, wallet, favorites, services / <top-level> | public/features.js:15:28 |
| DOM-00469 | svg | moments, moment-album, ledger, wallet, favorites, services / <top-level> | public/features.js:16:37 |
| DOM-00512 | svg | moments, ledger, favorites, moment-album / momentPrivacyIcon | public/features.js:390:13 |
| DOM-00591 | svg | moments, moment-album, ledger, wallet, favorites, services / key | public/features.js:1374:167 |
| DOM-00681 | svg | boot/global / <top-level> | public/index.html:98:5 |
| DOM-00682 | svg | role-config:basic / image | public/life-basic.js:20:42 |
| DOM-00686 | svg | role-config:basic / image | public/life-basic.js:23:182 |
| DOM-00794 | svg.icon | role-config, life-workbench / categoryButton | public/life-ui.js:481:19 |
| DOM-00809 | svg | engine-home, providers / icon | public/model-settings.js:27:21 |
| DOM-00902 | svg.icon | role-personas, role-persona-detail / <top-level> | public/personas.js:18:21 |
| DOM-00903 | svg.rp-check-icon | role-personas, role-persona-detail / <top-level> | public/personas.js:19:19 |
| DOM-00904 | svg.rp-market-empty-icon | role-personas, role-persona-detail / <top-level> | public/personas.js:20:25 |
| DOM-00939 | svg | role-personas, role-persona-detail / <top-level> | public/personas.js:164:17 |
| DOM-00940 | svg | role-personas, role-persona-detail / <top-level> | public/personas.js:165:17 |
| DOM-00959 | svg | role-personas, role-persona-detail / chooseVoice | public/personas.js:425:118 |
| DOM-00960 | svg | role-personas, role-persona-detail / chooseVoice | public/personas.js:426:118 |
| DOM-00961 | svg | role-personas, role-persona-detail / chooseVoice | public/personas.js:427:124 |
| DOM-00997 | svg | role-personas, role-persona-detail / renderResults | public/personas.js:916:137 |
| DOM-01027 | svg | global/shared / <top-level> | public/picker-sheet.js:8:16 |
| DOM-01028 | svg | global/shared / <top-level> | public/picker-sheet.js:9:16 |
| DOM-01200 | svg | engine-usage / icon | public/usage-ui.js:8:21 |
| DOM-01203 | svg.usage-chart | engine-usage / chart | public/usage-ui.js:67:13 |
| DOM-01237 | svg | voice-warehouse / <top-level> | public/voice-warehouse.js:8:18 |
| DOM-01238 | svg | voice-warehouse / <top-level> | public/voice-warehouse.js:9:18 |
| DOM-01239 | svg | voice-warehouse / <top-level> | public/voice-warehouse.js:10:21 |
| DOM-01240 | svg | voice-warehouse / starSvg | public/voice-warehouse.js:12:13 |
| DOM-01241 | svg | voice-warehouse / <top-level> | public/voice-warehouse.js:14:19 |
| DOM-01242 | svg | voice-warehouse / <top-level> | public/voice-warehouse.js:15:21 |
| DOM-01243 | svg | voice-warehouse / <top-level> | public/voice-warehouse.js:16:19 |
| DOM-01244 | svg | voice-warehouse / <top-level> | public/voice-warehouse.js:17:20 |
| DOM-01325 | svg.wb-emblem-svg | worldbooks, worldbook-detail / <top-level> | public/worldbooks.js:24:26 |
| DOM-01326 | svg.icon | worldbooks, worldbook-detail / <top-level> | public/worldbooks.js:25:24 |
| DOM-01327 | svg.wb-btn-ico | worldbooks, worldbook-detail / <top-level> | public/worldbooks.js:26:22 |
| DOM-01328 | svg.wb-btn-ico | worldbooks, worldbook-detail / <top-level> | public/worldbooks.js:27:20 |
| DOM-01455 | svg.icon | chat, chat-search, global-search / conversationMenu | src/web/app/chat-actions.js:363:22 |
| DOM-01456 | svg.icon | chat, chat-search, global-search / conversationMenu | src/web/app/chat-actions.js:364:23 |
| DOM-01478 | svg | chat, chat-search, global-search / messageMenu | src/web/app/chat-actions.js:734:226 |
| DOM-01498 | svg.skin-lock-icon | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:32:25 |

### 内联 SVG 子图形字符串（每条定义）

| ID | 路由 / 函数 | SVG 内容 | 源码 |
| --- | --- | --- | --- |
| ISF-0001 | global/shared / <top-level> | <circle cx="12" cy="12" r="9"/><path d="M8.2 10.2c.5-.8 1.5-.8 2 0M13.8 10.2c.5-.8 1.5-.8 2 0M8.5 14.2c.9 1.6 2.1 2.3 3.5 2.3s2.6-.7 3.5-2.3"/> | public/app.js:85:27 |
| ISF-0002 | global/shared / <top-level> | <circle cx="12" cy="12.5" r="8.5"/><circle cx="9.2" cy="11.2" r="1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="11.2" r="1" fill="currentColor" stroke="none"/><path d="M9.5 15.2h5"/><circle cx="19.5" cy="4.5" r="1.3"/> | public/app.js:86:26 |
| ISF-0003 | global/shared / <top-level> | <circle cx="12" cy="12" r="9"/><path d="M12.6 7.2 9.4 12.3h4.2l-.8 4.5 3.8-5.3h-4.2Z"/> | public/app.js:87:26 |
| ISF-0004 | global/shared / <top-level> | <path d="M12 6.2C10.2 5 7.5 4.6 4.5 5v12.5c3-.4 5.7 0 7.5 1.3m0-12.6c1.8-1.2 4.5-1.6 7.5-1.2v12.5c-3-.4-5.7 0-7.5 1.3m0-12.6v12.6"/> | public/app.js:88:27 |
| ISF-0005 | global/shared / <top-level> | <path d="M20.5 12c-2.4-3.6-6-5.2-9.8-4.5-2.1.4-3.9 1.6-5.2 3.2L2.5 8.5v7l3-2.2c1.3 1.6 3.1 2.8 5.2 3.2 3.8.7 7.4-.9 9.8-4.5Z"/><circle cx="15.8" cy="10.8" r="1" fill="currentColor" stroke="none"/> | public/app.js:89:26 |
| ISF-0006 | global/shared / <top-level> | <rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5V5.8A1.8 1.8 0 0 1 10.8 4h2.4A1.8 1.8 0 0 1 15 5.8v1.7M3.5 12.5h17"/> | public/app.js:90:26 |
| ISF-0007 | global/shared / <top-level> | <path d="M21 15.5 13.5 11V4.8a1.5 1.5 0 0 0-3 0V11L3 15.5v2l7.5-2.3V19l-2.2 1.5V22l3.7-1 3.7 1v-1.5L13.5 19v-3.8L21 17.5Z"/> | public/app.js:91:28 |
| ISF-0008 | global/shared / <top-level> | <path d="M6.5 7v10M3.8 9v6M17.5 7v10M20.2 9v6M6.5 12h11"/> | public/app.js:92:30 |
| ISF-0009 | global/shared / <top-level> | <path d="M5 9h11v5a5.5 5.5 0 0 1-11 0V9Zm11 1.2h1.8a2.4 2.4 0 0 1 0 4.8H16M4 20h13M8.2 4.5c0 1.2 1 1.4 1 2.5M12.2 4.5c0 1.2 1 1.4 1 2.5"/> | public/app.js:93:28 |
| ISF-0010 | global/shared / <top-level> | <path d="M6 18C6 10.5 11.5 5.5 19.5 5c.5 8-4.5 13.5-12 13.5H6Zm0 0L4 20M6.5 17.5 14 10"/> | public/app.js:94:26 |
| ISF-0011 | global/shared / <top-level> | <path d="M4.5 14v-2a7.5 7.5 0 0 1 15 0v2"/><rect x="3.5" y="13.5" width="3.5" height="6" rx="1.5"/><rect x="17" y="13.5" width="3.5" height="6" rx="1.5"/> | public/app.js:95:27 |
| ISF-0012 | global/shared / <top-level> | <rect x="3" y="7.5" width="18" height="10" rx="4.5"/><path d="M8.5 10.5v4M6.5 12.5h4"/><circle cx="15.2" cy="11.3" r=".9" fill="currentColor" stroke="none"/><circle cx="17.2" cy="13.5" r=".9" fill="currentColor" stroke="none"/> | public/app.js:96:26 |
| ISF-0013 | global/shared / <top-level> | <path d="M18.5 14.8A7.5 7.5 0 0 1 9.2 5.5a7.5 7.5 0 1 0 9.3 9.3Z"/><path d="M16.5 4.5h3l-3 3.5h3" stroke-width="1.5"/> | public/app.js:97:27 |
| ISF-0014 | global/shared / <top-level> | <path d="m12 3.5 2.1 5.6 5.6 2.1-5.6 2.1L12 18.9l-2.1-5.6-5.6-2.1 5.6-2.1Z"/><path d="M18.5 4v3M17 5.5h3" stroke-width="1.5"/> | public/app.js:98:27 |
| ISF-0015 | global/shared / <top-level> | <path d="M12 15V4m0 0-4 4m4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/> | public/app.js:99:28 |
| ISF-0016 | global/shared / <top-level> | <path d="M12 4v11m0 0-4-4m4 4 4-4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/> | public/app.js:100:29 |
| ISF-0017 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/> | public/engine-ui.js:184:12 |
| ISF-0018 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | <circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M5 3L2 6M22 6l-3-3"/> | public/engine-ui.js:189:12 |
| ISF-0019 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/> | public/engine-ui.js:194:12 |
| ISF-0020 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | <path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.8l-6.2 4.5 2.4-7.4L2 9.4h7.6z"/> | public/engine-ui.js:199:12 |
| ISF-0021 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8"/> | public/engine-ui.js:204:12 |
| ISF-0022 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/> | public/engine-ui.js:209:12 |
| ISF-0023 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/> | public/engine-ui.js:214:12 |
| ISF-0024 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/> | public/engine-ui.js:219:12 |
| ISF-0025 | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/> | public/engine-ui.js:224:12 |
| ISF-0026 | moments, ledger, favorites, moment-album / momentPrivacyIcon | <circle cx="12" cy="12" r="8.4"/><ellipse cx="12" cy="12" rx="3.7" ry="8.4"/><path d="M3.6 12h16.8M5.2 7.2h13.6M5.2 16.8h13.6"/> | public/features.js:385:12 |
| ISF-0027 | moments, ledger, favorites, moment-album / momentPrivacyIcon | <rect x="5.5" y="10" width="13" height="10" rx="1.3"/><path d="M8.1 10V6.8a3.9 3.9 0 0 1 7.8 0V10M12 14v2.8"/> | public/features.js:386:13 |
| ISF-0028 | moments, ledger, favorites, moment-album / momentPrivacyIcon | <circle cx="9" cy="7.2" r="3.1"/><path d="M2.9 19v-2.4a6.1 6.1 0 0 1 12.2 0V19M16 4.4a3 3 0 0 1 0 5.8M17.5 12.2a5.3 5.3 0 0 1 3.6 5V19"/> | public/features.js:387:13 |
| ISF-0029 | moments, ledger, favorites, moment-album / momentPrivacyIcon | <circle cx="9" cy="7.2" r="3.1"/><path d="M2.9 19v-2.4a6.1 6.1 0 0 1 12.2 0V19M16 4.4a3 3 0 0 1 0 5.8M17 15h5"/> | public/features.js:388:16 |
| ISF-0030 | role-config, life-workbench / <top-level> | <circle cx="12" cy="7.5" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/> | public/life-ui.js:18:14 |
| ISF-0031 | role-config, life-workbench / <top-level> | <rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M7.5 3v4m9-4v4m-13 3.5h17M8 15h4"/> | public/life-ui.js:19:17 |
| ISF-0032 | role-config, life-workbench / <top-level> | <path d="M20.5 11.5a8.5 8.5 0 0 1-8.5 8.5 9.7 9.7 0 0 1-3.8-.8L3.5 21l1.4-4.4a8.5 8.5 0 1 1 15.6-5.1Z"/><path d="M8 11.5h.01m4 0h.01m4 0h.01"/> | public/life-ui.js:20:20 |
| ISF-0033 | role-config, life-workbench / <top-level> | <rect x="5" y="3" width="15" height="18" rx="2"/><path d="M3 7h4M3 12h4M3 17h4m3-10h6m-6 5h6m-6 5h4"/> | public/life-ui.js:21:15 |
| ISF-0034 | role-config, life-workbench / <top-level> | <circle cx="12" cy="12" r="9"/><path d="M8 14.5a4.5 4.5 0 0 0 8 0M8.5 9h.01m7 0h.01"/> | public/life-ui.js:22:17 |
| ISF-0035 | role-config, life-workbench / <top-level> | <rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="m3 17 5-4 4 3 4-5 5 6"/> | public/life-ui.js:23:14 |
| ISF-0036 | role-config, life-workbench / <top-level> | <path d="M10 6a2 2 0 1 1 3.2 1.6c-.8.5-1.2.9-1.2 1.9v.5L3 16a1.5 1.5 0 0 0 .8 2.8h16.4A1.5 1.5 0 0 0 21 16l-9-6"/> | public/life-ui.js:24:17 |
| ISF-0037 | role-config, life-workbench / <top-level> | <circle cx="12" cy="12" r="9"/><path d="m14.3 8 5.7 9.9M9.7 8h11.4M7.4 12l5.7-9.9M9.7 16 4 6.1M14.3 16H2.9M16.6 12l-5.7 9.9"/> | public/life-ui.js:25:16 |
| ISF-0038 | engine-home, providers / <top-level> | <rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 5h4M11 18h2"/> | public/model-settings.js:25:21 |
| ISF-0039 | engine-home, providers / <top-level> | <path d="m10 13 4-4M8 15l-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0M13 17a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1"/> | public/model-settings.js:25:111 |
| ISF-0040 | engine-home, providers / <top-level> | <g transform="rotate(45 12 12)" fill="currentColor" stroke="none"><path d="M11 1h2v3h3v3a4 4 0 0 1-8 0V4h3V1ZM8 18a4 4 0 0 1 8 0v2h-3v3h-2v-3H8v-2Z"/><path d="M9 10h2v3H9zm4 0h2v3h-2z"/></g> | public/model-settings.js:26:29 |
| ISF-0041 | engine-home, providers / <top-level> | <path d="m10 3-.6 2.3-2 .9-2.1-.7-2 3.4L5 10.5v3l-1.7 1.6 2 3.4 2.1-.7 2 .9L10 21h4l.6-2.3 2-.9 2.1.7 2-3.4-1.7-1.6v-3l1.7-1.6-2-3.4-2.1.7-2-.9L14 3Z"/><circle cx="12" cy="12" r="3"/> | public/model-settings.js:26:231 |
| ISF-0042 | engine-home, providers / <top-level> | <path d="m6 9 6 6 6-6"/> | public/model-settings.js:90:14 |
| ISF-0043 | engine-home, providers / <top-level> | <path d="m6 15 6-6 6 6"/> | public/model-settings.js:91:12 |
| ISF-0044 | engine-home, providers / <top-level> | <path d="M5 7h14M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5"/> | public/model-settings.js:92:16 |
| ISF-0045 | engine-usage / <top-level> | <path d="M20 7v5h-5M4 17v-5h5M6.2 6.2a8 8 0 0 1 13 2L20 12M4 12l.8 3.8a8 8 0 0 0 13 2"/> | public/usage-ui.js:7:25 |
| ISF-0046 | engine-usage / <top-level> | <circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-11v2"/> | public/usage-ui.js:7:121 |
| ISF-0047 | engine-usage / <top-level> | <path d="m5 8 7 7 7-7"/> | public/usage-ui.js:7:187 |
| ISF-0048 | engine-usage / <top-level> | <circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/> | public/usage-ui.js:7:221 |
| ISF-0049 | engine-usage / <top-level> | <path d="m5 12 4 4 10-10"/> | public/usage-ui.js:7:287 |
| ISF-0050 | engine-usage / <top-level> | <path d="m7 7 10 10M17 7 7 17"/> | public/usage-ui.js:7:323 |
| ISF-0051 | voice-warehouse / starSvg | " stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="m12 3.4 2.65 5.37 5.93.86-4.29 4.18 1.01 5.91L12 16.93 6.7 19.72l1.01-5.91-4.29-4.18 5.93-.86L12 3.4Z"/></svg> | public/voice-warehouse.js:12:85 |
| ISF-0052 | chat, chat-search, global-search / conversationMenu | <path d="M3 3l18 18"/> | src/web/app/chat-actions.js:363:243 |
| ISF-0053 | chat, chat-search, global-search / modules.chatActions | <circle cx="12" cy="12" r="8"/><path d="M8 14a4 4 0 0 0 8 0M9 9h.01M15 9h.01"/> | src/web/app/chat-actions.js:707:34 |
| ISF-0054 | chat, chat-search, global-search / modules.chatActions | <path d="M8.500 8.500h10v11h-10z"/><path d="M15.500 8.500v-4h-10v11h3"/> | src/web/app/chat-actions.js:707:122 |
| ISF-0055 | chat, chat-search, global-search / modules.chatActions | <path d="M13.500 5.500 20 11l-6.500 5.500v-3.300c-4.500-.200-7.500 1.300-9.500 4.300.600-5.200 3.800-8.300 9.500-8.700Z"/> | src/web/app/chat-actions.js:707:204 |
| ISF-0056 | chat, chat-search, global-search / modules.chatActions | <path d="m12 3.500 7.500 4.300v8.400L12 20.500l-7.500-4.300V7.800Z"/><path d="M4.500 7.800 12 12l7.500-4.200M12 12v8.500"/> | src/web/app/chat-actions.js:707:336 |
| ISF-0057 | chat, chat-search, global-search / modules.chatActions | <path d="M5 7.500h14M9.500 7.500V5h5v2.500M6.500 7.500l.800 12h9.400l.800-12M10 10.500v6M14 10.500v6"/> | src/web/app/chat-actions.js:707:469 |
| ISF-0058 | chat, chat-search, global-search / modules.chatActions | <path d="M9.500 7h10M9.500 12h10M9.500 17h10"/><path d="m4 6.800 1.200 1.200 2-2.300M4 11.800 5.200 13l2-2.300M4 16.800 5.200 18l2-2.300"/> | src/web/app/chat-actions.js:707:582 |
| ISF-0059 | chat, chat-search, global-search / modules.chatActions | <path d="M5 12.500c0-3.300 1.500-5.500 4.500-6.500M5 12.500h4.500V17H5ZM13.500 12.500c0-3.300 1.500-5.500 4.500-6.500M13.500 12.500H18V17h-4.500Z"/> | src/web/app/chat-actions.js:707:731 |
| ISF-0060 | chat, chat-search, global-search / modules.chatActions | <path d="M9 5.500 4.500 10 9 14.500"/><path d="M4.500 10h9a5.500 5.500 0 0 1 0 11h-5"/> | src/web/app/chat-actions.js:707:889 |
| ISF-0061 | chat, chat-search, global-search / modules.chatActions | <path d="M4.500 9.500h3.500l4.500-4v13l-4.500-4H4.500Z"/><path d="M15.500 9a4.500 4.500 0 0 1 0 6M17.800 6.500a8 8 0 0 1 0 11"/> | src/web/app/chat-actions.js:707:986 |
| ISF-0062 | chat, chat-search, global-search / modules.chatActions | <path d="M4.500 9.500h3.500l4.500-4v13l-4.500-4H4.500Z"/><path d="M15.500 9a4.500 4.500 0 0 1 0 6M17.800 6.500a8 8 0 0 1 0 11"/> | src/web/app/chat-actions.js:707:1126 |
| ISF-0063 | chat, chat-search, global-search / modules.chatActions | <rect x="6" y="6" width="12" height="12" rx="2"/> | src/web/app/chat-actions.js:707:1265 |
| ISF-0064 | chat, chat-search, global-search / modules.chatActions | <path d="M3 5.5h12v10H9l-3.5 3v-3H3zM15 9h6v11h-8v-3m.5-4.5h6m-3-1v1m-1.8.5c.3 2 1.7 3.6 4 4.5m-1-4.5c0 1.8-1.6 3.6-3.6 4.5"/> | src/web/app/chat-actions.js:707:1324 |
| ISF-0065 | chat, chat-search, global-search / modules.chatActions | <path d="M19 12a7 7 0 1 1-2.200-5.100"/><path d="M19.500 4.500v4h-4"/> | src/web/app/chat-actions.js:707:1462 |

### icons 映射的每次定义与覆盖

| ID | 名称 | 定义表达式 | 源码 |
| --- | --- | --- | --- |
| IDE-0001 | chat | chatMark | public/app.js:44:5 |
| IDE-0002 | contacts | assetIcon('address-book-outlined') | public/app.js:44:20 |
| IDE-0003 | discover | assetIcon('discover-outlined') | public/app.js:44:65 |
| IDE-0004 | me | assetIcon('people-outlined') | public/app.js:44:106 |
| IDE-0005 | plus | assetIcon('plus-circle') | public/app.js:45:5 |
| IDE-0006 | add | assetIcon('add2-outlined') | public/app.js:45:36 |
| IDE-0007 | search | assetIcon('search-outlined') | public/app.js:45:68 |
| IDE-0008 | chevron | assetIcon('arrow-outlined',false,'chevron') | public/app.js:46:5 |
| IDE-0009 | back | '<svg class="icon nav-back-mark" viewBox="0 0 10 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.6 1 1 9l7.6 8"/></svg>' | public/app.js:46:58 |
| IDE-0010 | more | '<svg class="icon nav-more-mark" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true"><circle cx="2" cy="9" r="2"/><circle cx="9" cy="9" r="2"/><circle cx="16" cy="9" r="2"/></svg>' | public/app.js:46:272 |
| IDE-0011 | close | assetIcon('close-outlined') | public/app.js:47:5 |
| IDE-0012 | image | assetIcon('album-outlined') | public/app.js:47:40 |
| IDE-0013 | camera | assetIcon('camera-outlined') | public/app.js:47:75 |
| IDE-0014 | video | assetIcon('video-call-outlined') | public/app.js:47:112 |
| IDE-0015 | voice | assetIcon('voice-outlined') | public/app.js:48:5 |
| IDE-0016 | voiceWave | assetIcon('voice') | public/app.js:48:40 |
| IDE-0017 | mic | assetIcon('voice-outlined') | public/app.js:48:70 |
| IDE-0018 | keyboard | assetIcon('keyboard-outlined') | public/app.js:48:103 |
| IDE-0019 | smile | assetIcon('sticker-outlined') | public/app.js:48:144 |
| IDE-0020 | voiceBubbleWave | '<svg class="voice-signal" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><circle cx="3.5" cy="9" r="1.65" fill="currentColor" stroke="none"/><path class="wave-middle" d="M7.9 5.3a5.75 5.75 0 0 1 0 7.4"/><path class="wave-far" d="M12.31 1.6a11.5 11.5 0 0 1 0 14.8"/></svg>' | public/app.js:49:5 |
| IDE-0021 | heart | assetIcon('like-outlined') | public/app.js:50:5 |
| IDE-0022 | wallet | assetIcon('wallet-outlined') | public/app.js:50:39 |
| IDE-0023 | meFavorites | assetIcon('favorites',true) | public/app.js:50:76 |
| IDE-0024 | toolFavorites | chatFavoritesMark | public/app.js:50:117 |
| IDE-0025 | messageFavorites | assetIcon('favorites') | public/app.js:50:150 |
| IDE-0026 | toolImage | assetIcon('album-filled') | public/app.js:50:191 |
| IDE-0027 | toolCamera | assetIcon('camera-filled') | public/app.js:50:228 |
| IDE-0028 | toolContact | nativeIcon('tool-me-filled') | public/app.js:50:267 |
| IDE-0029 | toolCards | toolCardsMark | public/app.js:50:309 |
| IDE-0030 | toolMusic | toolMusicMark | public/app.js:50:334 |
| IDE-0031 | toolVideo | nativeIcon('tool-video-call-filled') | public/app.js:50:359 |
| IDE-0032 | toolLocation | nativeIcon('tool-location-filled') | public/app.js:50:407 |
| IDE-0033 | toolVoice | nativeIcon('tool-mike-filled') | public/app.js:50:456 |
| IDE-0034 | toolFile | nativeIcon('tool-folder-filled') | public/app.js:50:498 |
| IDE-0035 | toolRedpacket | toolRedpacketMark | public/app.js:50:541 |
| IDE-0036 | toolTransfer | toolTransferMark | public/app.js:50:574 |
| IDE-0037 | toolGift | toolGiftMark | public/app.js:50:605 |
| IDE-0038 | settings | assetIcon('setting-outlined') | public/app.js:51:5 |
| IDE-0039 | check | assetIcon('done-filled') | public/app.js:51:45 |
| IDE-0040 | trash | '' | public/app.js:51:77 |
| IDE-0041 | book | assetIcon('news-outlined') | public/app.js:52:5 |
| IDE-0042 | edit | assetIcon('more-2-outlined') | public/app.js:52:38 |
| IDE-0043 | services | assetIcon('paylogo-outlined') | public/app.js:52:73 |
| IDE-0044 | moments | assetIcon('moment',true) | public/app.js:53:5 |
| IDE-0045 | channels | '<img class="icon asset-icon" src="/icons/channels.svg" alt="" aria-hidden="true">' | public/app.js:53:38 |
| IDE-0046 | info | assetIcon('help-outlined') | public/app.js:53:132 |
| IDE-0047 | copy | '' | public/app.js:53:165 |
| IDE-0048 | quote | assetIcon('comment-outlined') | public/app.js:54:5 |
| IDE-0049 | pin | '' | public/app.js:54:42 |
| IDE-0050 | transfer | assetIcon('transfer2-outlined') | public/app.js:54:50 |
| IDE-0051 | send | assetIcon('done2-outlined') | public/app.js:55:5 |
| IDE-0052 | cloud | assetIcon('display-mobile-outlined') | public/app.js:55:39 |
| IDE-0053 | logout | assetIcon('back-filled') | public/app.js:55:83 |
| IDE-0054 | qrcode | assetIcon('qrcode-outlined') | public/app.js:56:5 |
| IDE-0055 | scan | assetIcon('scan-outlined') | public/app.js:56:42 |
| IDE-0056 | addFriend | assetIcon('add-friend-outlined') | public/app.js:56:75 |
| IDE-0057 | skin | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" aria-hidden="true"><path d="m8 3.7-5.7 3.8L5 12.3l2.8-1.5v9.5h8.4v-9.5l2.8 1.5 2.7-4.8L16 3.7a4.1 4.1 0 0 1-8 0Z"/></svg>' | public/app.js:56:119 |
| IDE-0058 | upload | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5"/></svg>' | public/app.js:58:3 |
| IDE-0059 | scan | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8.5V6a2 2 0 0 1 2-2h2.500M15.500 4H18a2 2 0 0 1 2 2v2.500M20 15.500V18a2 2 0 0 1-2 2h-2.500M8.500 20H6a2 2 0 0 1-2-2v-2.500M2.500 12h19"/></svg>' | public/app.js:59:3 |
| IDE-0060 | games | assetIcon('games',true) | public/app.js:63:3 |
| IDE-0061 | miniProgram | assetIcon('mini-program-2-outlined') | public/app.js:64:3 |
| IDE-0062 | moments | '<svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.8" stroke="#3A96E8" stroke-width="1.35"/><path d="M12 3.2a8.8 8.8 0 0 1 7.6 4.4l-4.2 2.4" stroke="#E46358" stroke-width="1.6" stroke-linecap="round"/><path d="M19.6 7.6a8.8 8.8 0 0 1 0 8.8l-4.2-2.4" stroke="#E5973B" stroke-width="1.6" stroke-linecap="round"/><path d="M19.6 16.4a8.8 8.8 0 0 1-7.6 4.4V16" stroke="#13B063" stroke-width="1.6" stroke-linecap="round"/><path d="M12 20.8a8.8 8.8 0 0 1-7.6-4.4l4.2-2.4" stroke="#3A96E8" stroke-width="1.6" stroke-linecap="round"/><path d="M4.4 16.4a8.8 8.8 0 0 1 0-8.8l4.2 2.4" stroke="#7670E0" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="12" r="3.3" stroke="#E5973B" stroke-width="1.45"/></svg>' | public/app.js:66:3 |
| IDE-0063 | discoverModels | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.6"/><path d="M12 7.3c.55 2.65 2.05 4.15 4.7 4.7-2.65.55-4.15 2.05-4.7 4.7-.55-2.65-2.05-4.15-4.7-4.7 2.65-.55 4.15-2.05 4.7-4.7Z"/></svg>' | public/app.js:67:3 |
| IDE-0064 | discoverRepository | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/></svg>' | public/app.js:68:3 |
| IDE-0065 | discoverCompanion | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.2c4.6 0 8.3-3.5 8.3-7.8S16.6 4.6 12 4.6s-8.3 3.5-8.3 7.8c0 1.75.6 3.35 1.65 4.6l-.85 2.95 3.2-.95c1.25.78 2.75 1.2 4.3 1.2Z"/><path d="M9.3 12.6c.7 1 1.6 1.45 2.7 1.45s2-.45 2.7-1.45"/></svg>' | public/app.js:69:3 |
| IDE-0066 | discoverWorldbook | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.8A2.2 2.2 0 0 1 5.2 3.6H11v15.8H5.2A2.2 2.2 0 0 0 3 21.4Z"/><path d="M21 5.8a2.2 2.2 0 0 0-2.2-2.2H13v15.8h5.8a2.2 2.2 0 0 1 2.2 2Z"/></svg>' | public/app.js:70:3 |
| IDE-0067 | discoverUsage | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.6" y="4.6" width="16.8" height="14.8" rx="3.8"/><path d="M7.3 13.6l2.6-3.1 2.7 2.3 4.1-4.1"/></svg>' | public/app.js:71:3 |
| IDE-0068 | discoverReminder | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="7.8"/><path d="M12 9.2V13l2.4 1.5M5.2 3.8 3 6M18.8 3.8 21 6"/></svg>' | public/app.js:72:3 |
| IDE-0069 | discoverLedger | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.2" y="3.6" width="15.6" height="16.8" rx="3.4"/><path d="M8.6 9.6h6.8M8.6 14h4.4"/></svg>' | public/app.js:73:3 |
| IDE-0070 | services | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19.8c4.6 0 8.3-3.3 8.3-7.4S16.6 5 12 5 3.7 8.3 3.7 12.4c0 1.65.6 3.15 1.6 4.35l-.75 2.7 3.05-.9c1.3.78 2.8 1.25 4.4 1.25Z"/><path d="m8.8 12.3 2.2 2.2 4.4-4.4"/></svg>' | public/app.js:74:3 |
| IDE-0071 | meFavorites | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.4 19.6 7.8 12 12.2 4.4 7.8Z" stroke="#3A96E8"/><path d="M4.4 7.8v8.4L12 20.6v-8.4" stroke="#E5973B"/><path d="M19.6 7.8v8.4L12 20.6" stroke="#E46358"/></svg>' | public/app.js:75:3 |
| IDE-0072 | meAlbum | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="#3A96E8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.4" y="4.8" width="17.2" height="14.4" rx="2.8"/><path d="m4 15.8 4.8-4.5 3.6 3.4 2.7-2.4 4.9 4.2"/></svg>' | public/app.js:76:3 |
| IDE-0073 | mePersona | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.2 7V6a2.2 2.2 0 0 1 2.2-2.2h7.2A2.2 2.2 0 0 1 19.8 6v8.8a2.2 2.2 0 0 1-2.2 2.2h-1.8" stroke="#E5973B"/><rect x="4.2" y="7" width="11.6" height="13.2" rx="2.2" fill="none" stroke="#3A96E8"/></svg>' | public/app.js:77:3 |
| IDE-0074 | skin | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8.2 4-5.2 3.5 2.4 4.4 2.5-1.4v9.3h8.2v-9.3l2.5 1.4 2.4-4.4L15.8 4a3.8 3.8 0 0 1-7.6 0Z"/></svg>' | public/app.js:78:3 |
| IDE-0075 | voiceWarehouse | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/></svg>' | public/app.js:79:3 |
| IDE-0076 | meEmoji | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.6"/><path d="M8.6 14.3c.85 1.45 2 2.1 3.4 2.1s2.55-.65 3.4-2.1"/><circle cx="9.2" cy="10.2" r=".9" fill="currentColor" stroke="none"/><circle cx="14.8" cy="10.2" r=".9" fill="currentColor" stroke="none"/></svg>' | public/app.js:80:3 |
| IDE-0077 | meSettings | '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.2 14.8a1.6 1.6 0 0 0 .3 1.75l.06.06a1.9 1.9 0 1 1-2.7 2.7l-.06-.06a1.6 1.6 0 0 0-1.75-.3 1.6 1.6 0 0 0-.96 1.45V20.5a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1-1.45 1.6 1.6 0 0 0-1.75.3l-.06.06a1.9 1.9 0 1 1-2.7-2.7l.06-.06a1.6 1.6 0 0 0 .3-1.75 1.6 1.6 0 0 0-1.45-.96H3.5a1.9 1.9 0 1 1 0-3.8h.1a1.6 1.6 0 0 0 1.45-1 1.6 1.6 0 0 0-.3-1.75l-.06-.06a1.9 1.9 0 1 1 2.7-2.7l.06.06a1.6 1.6 0 0 0 1.75.3h.05a1.6 1.6 0 0 0 .95-1.45V3.5a1.9 1.9 0 1 1 3.8 0v.1a1.6 1.6 0 0 0 .95 1.45 1.6 1.6 0 0 0 1.75-.3l.06-.06a1.9 1.9 0 1 1 2.7 2.7l-.06.06a1.6 1.6 0 0 0-.3 1.75v.05a1.6 1.6 0 0 0 1.45.95h.1a1.9 1.9 0 1 1 0 3.8h-.1a1.6 1.6 0 0 0-1.45.95Z"/></svg>' | public/app.js:81:3 |
| IDE-0078 | location | nativeIcon('location') | public/app.js:82:43 |
| IDE-0079 | file | nativeIcon('file') | public/app.js:82:54 |
| IDE-0080 | music | nativeIcon('music') | public/app.js:82:61 |
| IDE-0081 | shopping | nativeIcon('shopping') | public/app.js:82:69 |
| IDE-0082 | group | nativeIcon('group') | public/app.js:82:80 |
| IDE-0083 | tag | nativeIcon('tag') | public/app.js:82:88 |
| IDE-0084 | mute | nativeIcon('mute') | public/app.js:82:94 |
| IDE-0085 | gift | nativeIcon('gift') | public/app.js:82:101 |
| IDE-0086 | shake | nativeIcon('shake') | public/app.js:82:108 |
| IDE-0087 | nearby | nativeIcon('nearby') | public/app.js:82:116 |
| IDE-0088 | redpacket | nativeIcon('redpacket') | public/app.js:82:125 |
| IDE-0089 | contactCard | nativeIcon('contact-card') | public/app.js:82:175 |
| IDE-0090 | statusHappy | statusSvg('<circle cx="12" cy="12" r="9"/><path d="M8.2 10.2c.5-.8 1.5-.8 2 0M13.8 10.2c.5-.8 1.5-.8 2 0M8.5 14.2c.9 1.6 2.1 2.3 3.5 2.3s2.6-.7 3.5-2.3"/>') | public/app.js:85:5 |
| IDE-0091 | statusDaze | statusSvg('<circle cx="12" cy="12.5" r="8.5"/><circle cx="9.2" cy="11.2" r="1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="11.2" r="1" fill="currentColor" stroke="none"/><path d="M9.5 15.2h5"/><circle cx="19.5" cy="4.5" r="1.3"/>') | public/app.js:86:5 |
| IDE-0092 | statusBusy | statusSvg('<circle cx="12" cy="12" r="9"/><path d="M12.6 7.2 9.4 12.3h4.2l-.8 4.5 3.8-5.3h-4.2Z"/>') | public/app.js:87:5 |
| IDE-0093 | statusFocus | statusSvg('<path d="M12 6.2C10.2 5 7.5 4.6 4.5 5v12.5c3-.4 5.7 0 7.5 1.3m0-12.6c1.8-1.2 4.5-1.6 7.5-1.2v12.5c-3-.4-5.7 0-7.5 1.3m0-12.6v12.6"/>') | public/app.js:88:5 |
| IDE-0094 | statusFish | statusSvg('<path d="M20.5 12c-2.4-3.6-6-5.2-9.8-4.5-2.1.4-3.9 1.6-5.2 3.2L2.5 8.5v7l3-2.2c1.3 1.6 3.1 2.8 5.2 3.2 3.8.7 7.4-.9 9.8-4.5Z"/><circle cx="15.8" cy="10.8" r="1" fill="currentColor" stroke="none"/>') | public/app.js:89:5 |
| IDE-0095 | statusWork | statusSvg('<rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5V5.8A1.8 1.8 0 0 1 10.8 4h2.4A1.8 1.8 0 0 1 15 5.8v1.7M3.5 12.5h17"/>') | public/app.js:90:5 |
| IDE-0096 | statusTravel | statusSvg('<path d="M21 15.5 13.5 11V4.8a1.5 1.5 0 0 0-3 0V11L3 15.5v2l7.5-2.3V19l-2.2 1.5V22l3.7-1 3.7 1v-1.5L13.5 19v-3.8L21 17.5Z"/>') | public/app.js:91:5 |
| IDE-0097 | statusExercise | statusSvg('<path d="M6.5 7v10M3.8 9v6M17.5 7v10M20.2 9v6M6.5 12h11"/>') | public/app.js:92:5 |
| IDE-0098 | statusCoffee | statusSvg('<path d="M5 9h11v5a5.5 5.5 0 0 1-11 0V9Zm11 1.2h1.8a2.4 2.4 0 0 1 0 4.8H16M4 20h13M8.2 4.5c0 1.2 1 1.4 1 2.5M12.2 4.5c0 1.2 1 1.4 1 2.5"/>') | public/app.js:93:5 |
| IDE-0099 | statusRest | statusSvg('<path d="M6 18C6 10.5 11.5 5.5 19.5 5c.5 8-4.5 13.5-12 13.5H6Zm0 0L4 20M6.5 17.5 14 10"/>') | public/app.js:94:5 |
| IDE-0100 | statusMusic | statusSvg('<path d="M4.5 14v-2a7.5 7.5 0 0 1 15 0v2"/><rect x="3.5" y="13.5" width="3.5" height="6" rx="1.5"/><rect x="17" y="13.5" width="3.5" height="6" rx="1.5"/>') | public/app.js:95:5 |
| IDE-0101 | statusGame | statusSvg('<rect x="3" y="7.5" width="18" height="10" rx="4.5"/><path d="M8.5 10.5v4M6.5 12.5h4"/><circle cx="15.2" cy="11.3" r=".9" fill="currentColor" stroke="none"/><circle cx="17.2" cy="13.5" r=".9" fill="currentColor" stroke="none"/>') | public/app.js:96:5 |
| IDE-0102 | statusSleep | statusSvg('<path d="M18.5 14.8A7.5 7.5 0 0 1 9.2 5.5a7.5 7.5 0 1 0 9.3 9.3Z"/><path d="M16.5 4.5h3l-3 3.5h3" stroke-width="1.5"/>') | public/app.js:97:5 |
| IDE-0103 | statusOther | statusSvg('<path d="m12 3.5 2.1 5.6 5.6 2.1-5.6 2.1L12 18.9l-2.1-5.6-5.6-2.1 5.6-2.1Z"/><path d="M18.5 4v3M17 5.5h3" stroke-width="1.5"/>') | public/app.js:98:5 |
| IDE-0104 | backupExport | statusSvg('<path d="M12 15V4m0 0-4 4m4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>') | public/app.js:99:5 |
| IDE-0105 | backupRestore | statusSvg('<path d="M12 4v11m0 0-4-4m4 4 4-4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>') | public/app.js:100:5 |

## 全部头像、角标、状态标签、图像、骨架、横幅与引导

| ID | 级别 | 类型 / 标签 | 选择器 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- | --- | --- |
| DOM-00008 | L3 | p / {动态} | p.page-note | account-security / render | public/account-ui.js:14:1091 |
| DOM-00014 | L1 | img /  | img.icon.asset-icon | chat-info, contacts, me, contact-tags, tag-contacts, role, new-friends, add-friend, chat, chats, auth / assetIcon | public/app.js:12:8 |
| DOM-00015 | L1 | span /  | span.icon.mask-icon | chat-info, contacts, me, contact-tags, tag-contacts, role, new-friends, add-friend, chat, chats, auth / assetIcon | public/app.js:13:8 |
| DOM-00016 | L1 | span /  | span.icon.mask-icon | global/shared / nativeIcon | public/app.js:14:31 |
| DOM-00017 | L1 | svg /  | svg.icon.chat-mark | global/shared / <top-level> | public/app.js:15:21 |
| DOM-00018 | L1 | svg /  | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:18:12 |
| DOM-00019 | L1 | svg / <rect x="15.2" y="14.8" width="3.6" height="1 | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:19:11 |
| DOM-00020 | L1 | svg /  | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:22:12 |
| DOM-00021 | L1 | svg /  | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:23:11 |
| DOM-00022 | L1 | svg /  | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:26:12 |
| DOM-00023 | L1 | svg /  | svg.icon.tab-svg | global/shared / <top-level> | public/app.js:27:11 |
| DOM-00024 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:30:28 |
| DOM-00025 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:33:28 |
| DOM-00026 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:34:27 |
| DOM-00027 | L1 | svg / <path d="M12 11.200c-1.600-2.600-4.800-3.200-4.800-1.300 0 1.900 3.200 1.800 4.800 1.300Zm0 0c1.600-2.600 4.800-3.200 4.800-1.300 0 1.900 | svg.icon | global/shared / <top-level> | public/app.js:35:23 |
| DOM-00028 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:36:24 |
| DOM-00029 | L1 | svg / <path d="M18 4.309L8 6.5v12.7c0 .937-.627 1.85-1.47 2.243-.157.073-1.148.295-1.277.32-1.243.25-2.198-.814-2.25-1.89-.053-1.077.653-1.974 1.472-2.139l1.265-.317c.447-.112.76-.514.76-.975V5.96a1 1 0 01.786-.976l11.607-2.542a.5.5 0 01.607.488v13.61c0 .9 | svg.icon | global/shared / <top-level> | public/app.js:39:24 |
| DOM-00030 | L1 | svg /  | svg.icon.payment-mark | global/shared / <top-level> | public/app.js:41:27 |
| DOM-00031 | L1 | svg /  | svg.icon.payment-mark | global/shared / <top-level> | public/app.js:42:28 |
| DOM-00032 | L1 | svg /  | svg.icon.nav-back-mark | global/shared / <top-level> | public/app.js:46:64 |
| DOM-00033 | L1 | svg /  | svg.icon.nav-more-mark | global/shared / <top-level> | public/app.js:46:278 |
| DOM-00035 | L1 | img /  | img.icon.asset-icon | global/shared / <top-level> | public/app.js:53:48 |
| DOM-00036 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:56:125 |
| DOM-00037 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:58:17 |
| DOM-00038 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:59:15 |
| DOM-00039 | L1 | span /  | span.icon.mask-icon.ui-symbol | me / uiIcon | public/app.js:61:13 |
| DOM-00040 | L1 | svg / <path d="M19.6 7.6a8.8 8.8 0 0 1 0 8.8l-4.2-2.4" stroke="#E5973B" strok | svg.icon | global/shared / <top-level> | public/app.js:66:18 |
| DOM-00041 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:67:25 |
| DOM-00042 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:68:29 |
| DOM-00043 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:69:28 |
| DOM-00044 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:70:28 |
| DOM-00045 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:71:24 |
| DOM-00046 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:72:27 |
| DOM-00047 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:73:25 |
| DOM-00048 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:74:19 |
| DOM-00049 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:75:22 |
| DOM-00050 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:76:18 |
| DOM-00051 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:77:20 |
| DOM-00052 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:78:15 |
| DOM-00053 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:79:25 |
| DOM-00054 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:80:18 |
| DOM-00055 | L1 | svg / <path d="M19.2 14.8a1.6 1.6 0 0 0 .3 1.75l.06.06a1.9 1.9 0 1 1-2.7 2.7l-.06-.06a1.6 1.6 0 0 0-1.75-.3 1.6 1.6 0 0 0-.96 1.45V20.5a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1-1.45 1.6 1.6 0 0 0-1.75.3l-.06.06a1.9 1.9 0 1 1-2 | svg.icon | global/shared / <top-level> | public/app.js:81:21 |
| DOM-00056 | L1 | svg / {动态} | svg.icon.status-icon | global/shared / statusSvg | public/app.js:83:26 |
| DOM-00057 | L1 | span / {动态} | span.avatar | contacts, me, contact-tags, tag-contacts, role, chat-info, new-friends, add-friend, chat, chats, auth / avatar | public/app.js:277:13 |
| DOM-00058 | L1 | img /  | img | contacts, me, contact-tags, tag-contacts, role, chat-info, new-friends, add-friend, chat, chats, auth / avatar | public/app.js:277:139 |
| DOM-00063 | L1 | div /  | div.modal-error | auth / openModal | public/app.js:942:497 |
| DOM-00068 | L1 | div /  | div.modal-error | auth / confirmDialog | public/app.js:1123:355 |
| DOM-00079 | L1 | span / {动态} | span.cell-icon | discover, me / cell | public/app.js:1163:73 |
| DOM-00080 | L1 | span / {动态} | span.chat-retry-status | chats, contacts, discover, stickers, contact-tags, tag-contacts, role, chat-info, new-friends, add-friend, memories, chat, auth / header | public/app.js:1174:75 |
| DOM-00085 | L1 | button / {动态} | button.icon-btn | chats, contacts, role, memories, chat, auth / iconButton | public/app.js:1178:48 |
| DOM-00088 | L1 | span / {动态} | span.tab-dot | chats, contacts, discover, me, auth / tabbar | public/app.js:1181:557 |
| DOM-00091 | L1 | button / {动态} | button.unread-action | chats, auth / renderConversation | public/app.js:1975:140 |
| DOM-00095 | L1 | span / {动态}{动态} | span.conversation-avatar | chats, auth / renderConversation | public/app.js:1975:634 |
| DOM-00096 | L1 | span /  | span.unread-dot | chats, auth / renderConversation | public/app.js:1975:704 |
| DOM-00097 | L1 | span / {动态} | span.unread-badge | chats, auth / renderConversation | public/app.js:1975:739 |
| DOM-00100 | L1 | small / {动态} | small.filter-badge | chats, auth / renderChatFilters | public/app.js:1984:279 |
| DOM-00102 | L1 | div / 请先配置 AI 聊天模型 | div.model-guide | chat, auth / modelGuide | public/app.js:2031:66 |
| DOM-00108 | L1 | p /  | p.classic-filter-empty | chats, auth / renderChats | public/app.js:2091:369 |
| DOM-00112 | L1 | small / {动态} | small.filter-badge | global/shared / renderChatsPreview | public/app.js:2115:235 |
| DOM-00114 | L1 | p / {动态} | p.classic-filter-empty | global/shared / renderChatsPreview | public/app.js:2119:33 |
| DOM-00131 | L1 | div / {动态}{动态} | div.me-status-row | me / renderMe | public/app.js:2236:595 |
| DOM-00132 | L1 | button / {动态}{动态} | button.me-status-button[data-action="open-status"] | me / renderMe | public/app.js:2236:622 |
| DOM-00133 | L1 | span / {动态} | span.status-plus | me / renderMe | public/app.js:2236:776 |
| DOM-00134 | L1 | button /  | button.me-status-friends | me / renderMe | public/app.js:2236:926 |
| DOM-00135 | L1 | span / {动态} | span.me-status-description | me / renderMe | public/app.js:2236:1035 |
| DOM-00151 | L3 | svg /  | svg.icon | role / renderRole | public/app.js:2242:1087 |
| DOM-00166 | L3 | span / 已添加 | span.new-friend-status | new-friends / renderNewFriends | public/app.js:2288:332 |
| DOM-00170 | L3 | span / {动态} | span.cell-icon | add-friend / toolRow | public/app.js:2295:122 |
| DOM-00185 | L4 | div / {动态} | div.empty-icon | memories / renderMemories | public/app.js:2301:562 |
| DOM-00193 | L1 | span /  | span.voice-unread | chat, auth / messageRow | public/app.js:2357:18 |
| DOM-00195 | L1 | img /  | img.redpacket-card-sticker | chat, auth / messageRow | public/app.js:2401:45 |
| DOM-00203 | L1 | button / {动态} | button.message-avatar | chat, auth / messageRow | public/app.js:2411:407 |
| DOM-00208 | L1 | div / {动态} | div.message-avatar | chat, auth / renderChat | public/app.js:2443:109 |
| DOM-00212 | L1 | span / {动态} | span.payment-receipt-icon | chat, auth / renderPaymentReceipt | public/app.js:2502:125 |
| DOM-00213 | L1 | svg /  | svg.icon | global/shared / <top-level> | public/app.js:2507:18 |
| DOM-00222 | L1 | img /  | img | chat, auth / renderEmojiBoard | public/app.js:2536:418 |
| DOM-00227 | L1 | button / {动态} | button.icon-btn.classic-inline-more[data-action="toggle-panel"] | chat, auth / renderComposeMore | public/app.js:2542:40 |
| DOM-00229 | L1 | div / 图片处理中… | div.compose-image-preview | chat, auth / composeImagePreview | public/app.js:2638:15 |
| DOM-00230 | L1 | img / 图片处理中… | img | chat, auth / composeImagePreview | public/app.js:2638:64 |
| DOM-00232 | L1 | img / {动态} | img | chat, auth / composeImagePreview | public/app.js:2640:62 |
| DOM-00235 | L1 | span / {动态} | span.panel-icon | chat, auth / renderChatTools | public/app.js:2667:10 |
| DOM-00241 | L1 | div /  | div.dictation-status | chat, auth / renderComposer | public/app.js:2677:133 |
| DOM-00247 | L1 | div / {动态}{动态} | div.status-history-detail | global/shared / button.onclick | public/app.js:2872:220 |
| DOM-00250 | L1 | img /  | img.message-image.delivery-image | chat, auth / renderPendingSend | public/app.js:3252:118 |
| DOM-00254 | L1 | img / 移除图片 | img.failed-send-preview | global/shared / edit | public/app.js:3696:69 |
| DOM-00266 | L1 | span / 设备过多，请手动重连 | span | auth / paintConnectionMode | public/app.js:3817:32 |
| DOM-00272 | L1 | div /  | div.auth-error | auth / renderAuth | public/app.js:4028:590 |
| DOM-00277 | L1 | p /  | p.classic-entry-status | global/shared / card | public/classic-entries.js:29:180 |
| DOM-00296 | L3 | span / {动态} | span.fn-hub-icon.ic- | engine-functions, providers / renderFunctionsHub | public/engine-ui.js:310:11 |
| DOM-00298 | L3 | span / {动态} | span.fn-hub-status | engine-functions, providers / renderFunctionsHub | public/engine-ui.js:312:11 |
| DOM-00301 | L3 | p / 正在读取设置… | p.page-note | providers / render | public/engine-ui.js:332:58 |
| DOM-00374 | L3 | img / {动态}{动态}<button type="button" class="danger" data-ref-remove="{动态} | img | providers / renderRefSlots | public/engine-ui.js:686:47 |
| DOM-00375 | L3 | span / 主脸锚点 | span.ref-badge | providers / renderRefSlots | public/engine-ui.js:686:142 |
| DOM-00381 | L3 | img / {动态} | img | providers / renderRoleReferences | public/engine-ui.js:699:328 |
| DOM-00387 | L3 | span / 已遗忘 | span.life-memory-badge.is-forgotten | memories, providers / renderLifeMemoryCard | public/engine-ui.js:802:258 |
| DOM-00394 | L3 | div / {动态} | div.lm-feedback | memories, providers / renderLifeMemoryResults | public/engine-ui.js:829:30 |
| DOM-00411 | L3 | div / {动态} | div.lm-feedback | memories, providers / renderMemoryCards | public/engine-ui.js:876:29 |
| DOM-00445 | L3 | button / {动态} | button.icon-btn[data-engine-action="lm-add-memory"] | memories, providers / renderRoleMemories | public/engine-ui.js:910:41 |
| DOM-00448 | L3 | img / {动态} | img | providers / renderStickers | public/engine-ui.js:922:127 |
| DOM-00455 | L3 | p / 正在读取容量… | #model-capacity-status | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:991:106 |
| DOM-00467 | L3 | img / {动态} | img | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / addRoleStickers | public/engine-ui.js:1532:201 |
| DOM-00470 | L4 | span /  | span.fw-feature-icon | wallet, favorites, services, moments, ledger, moment-album / nativeIcon | public/features.js:18:31 |
| DOM-00473 | L4 | img /  | img | moment-album, moments, ledger, favorites / albumPhotoButtons | public/features.js:111:202 |
| DOM-00474 | L4 | div / {动态}{动态} | div.feature-page.moment-media-album.moment-status-album | moment-album / renderMomentAlbum | public/features.js:116:15 |
| DOM-00475 | L4 | button / 当前状态 | #moment-current-status | moment-album / renderMomentAlbum | public/features.js:116:93 |
| DOM-00476 | L4 | button / 历史状态 | #moment-status-history | moment-album / renderMomentAlbum | public/features.js:116:311 |
| DOM-00490 | L4 | img / {动态} | img | moments, ledger, favorites, moment-album / renderOwnTimeline | public/features.js:178:966 |
| DOM-00495 | L4 | div / {动态} | div.moment-unread-wrap | moments / unreadBanner | public/features.js:231:13 |
| DOM-00496 | L4 | button / {动态} | #moment-unread-pill | moments / unreadBanner | public/features.js:231:103 |
| DOM-00497 | L4 | img /  | img | moments / momentCover | public/features.js:238:26 |
| DOM-00501 | L4 | img /  | img.moment-photo | moments, ledger, favorites, moment-album / postGallery | public/features.js:284:22 |
| DOM-00530 | L4 | img /  | img | moments, ledger, favorites, moment-album / drawImages | public/features.js:533:207 |
| DOM-00540 | L4 | img /  | img.feature-full-image | moments, moment-album, ledger, wallet, favorites, services / updatePreview | public/features.js:617:81 |
| DOM-00545 | L4 | img /  | img | moments, moment-album, ledger, wallet, favorites, services / momentNotifications | public/features.js:704:379 |
| DOM-00548 | L4 | button / {动态} | #moment-own-search | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:989:70 |
| DOM-00549 | L4 | button / {动态} | #moment-own-more | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:989:179 |
| DOM-00553 | L4 | span / {动态} | span.ledger-category-icon | ledger / renderLedger | public/features.js:1114:1208 |
| DOM-00561 | L4 | div /  | #receipt-status | moments, moment-album, ledger, wallet, favorites, services / recognizeLedger | public/features.js:1133:342 |
| DOM-00571 | L4 | span / {动态} | span.wallet-transaction-icon | moments, moment-album, ledger, wallet, favorites, services / walletBillRows | public/features.js:1284:169 |
| DOM-00572 | L4 | span / {动态} | span.wallet-bill-status | moments, moment-album, ledger, wallet, favorites, services / walletBillRows | public/features.js:1284:462 |
| DOM-00577 | L4 | img /  | img.redpacket-detail-sticker | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1301:258 |
| DOM-00578 | L4 | p / {动态} | p.wallet-detail-status | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1301:525 |
| DOM-00579 | L4 | p / {动态} | p.wallet-detail-status | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1302:91 |
| DOM-00583 | L4 | p / {动态} | p.wallet-detail-status | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:445 |
| DOM-00585 | L4 | img /  | img.redpacket-detail-sticker | moments, moment-album, ledger, wallet, favorites, services / walletTransactionInnerHtml | public/features.js:1307:591 |
| DOM-00588 | L4 | p / {动态} | p.wallet-payment-notice | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1370:21 |
| DOM-00604 | L4 | img / {动态} | img | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:551 |
| DOM-00617 | L4 | img /  | img | moments, moment-album, ledger, wallet, favorites, services / drawStickers | public/features.js:1502:436 |
| DOM-00621 | L4 | img /  | img.favorite-image | moments, ledger, favorites, moment-album / favoriteBody | public/features.js:1543:82 |
| DOM-00624 | L4 | img /  | img.favorite-image | moments, ledger, favorites, moment-album / favoriteBody | public/features.js:1545:135 |
| DOM-00627 | L4 | img /  | img.favorite-image | moments, ledger, favorites, moment-album / favoriteBody | public/features.js:1545:491 |
| DOM-00652 | L4 | img /  | img | moments, ledger, favorites, moment-album / drawImages | public/features.js:1714:196 |
| DOM-00655 | L4 | span / {动态} | span.services-pay-icon | services / renderServices | public/features.js:1862:117 |
| DOM-00657 | L4 | span / {动态} | span.services-pay-icon | services / renderServices | public/features.js:1862:297 |
| DOM-00670 | L1 | p / 正在查找… | p.search-empty | global/shared / current.paint | public/history-search.js:45:39 |
| DOM-00672 | L1 | div /  | div.boot-screen | boot/global / <top-level> | public/index.html:85:7 |
| DOM-00673 | L1 | div /  | div.pipi-skeleton.pipi-skeleton-conversation | boot/global / <top-level> | public/index.html:86:9 |
| DOM-00674 | L1 | div /  | div.pipi-skeleton.pipi-skeleton-conversation | boot/global / <top-level> | public/index.html:87:9 |
| DOM-00675 | L1 | div /  | div.pipi-skeleton.pipi-skeleton-conversation | boot/global / <top-level> | public/index.html:88:9 |
| DOM-00676 | L1 | div /  | div.pipi-skeleton.pipi-skeleton-conversation | boot/global / <top-level> | public/index.html:89:9 |
| DOM-00677 | L1 | div /  | div.pipi-skeleton.pipi-skeleton-conversation | boot/global / <top-level> | public/index.html:90:9 |
| DOM-00678 | L1 | span / 连接中… | #connection-hint | boot/global / <top-level> | public/index.html:93:5 |
| DOM-00679 | L1 | div /  | #toast | boot/global / <top-level> | public/index.html:95:5 |
| DOM-00683 | L3 | img /  | img | role-config:basic / image | public/life-basic.js:21:27 |
| DOM-00684 | L3 | div / {动态} | div.lb-image.lb-image-avatar | role-config:basic / image | public/life-basic.js:22:51 |
| DOM-00685 | L3 | span /  | span.lb-avatar-camera | role-config:basic / image | public/life-basic.js:23:132 |
| DOM-00717 | L4 | div /  | #toast | /life-preview.html / <top-level> | public/life-preview.html:39:5 |
| DOM-00721 | L3 | img /  | img | role-config, life-workbench / feedImages | public/life-ui.js:61:195 |
| DOM-00740 | L3 | img /  | img | role-config, life-workbench / wardrobeCard | public/life-ui.js:137:72 |
| DOM-00760 | L3 | img /  | img | role-config, life-workbench / photoCard | public/life-ui.js:296:78 |
| DOM-00766 | L3 | p / {动态}重试 | p.life-photo-empty | role-config, life-workbench / photoCard | public/life-ui.js:310:26 |
| DOM-00770 | L3 | img /  | img | role-config, life-workbench / loadPage | public/life-ui.js:357:115 |
| DOM-00771 | L3 | p / {动态}重试 | p | role-config, life-workbench / loadPage | public/life-ui.js:360:66 |
| DOM-00787 | L3 | p / {动态}重试 | p.life-moment-empty | role-config, life-workbench / momentsCard | public/life-ui.js:462:25 |
| DOM-00794 | L3 | svg / {动态} | svg.icon | role-config, life-workbench / categoryButton | public/life-ui.js:481:19 |
| DOM-00800 | L3 | p / {动态} | p.life-error | role-config, life-workbench / render | public/life-ui.js:494:29 |
| DOM-00801 | L3 | p / {动态}重试 | p.life-error | role-config, life-workbench / render | public/life-ui.js:495:22 |
| DOM-00808 | L3 | img /  | img.life-sticker-preview | role-config, life-workbench / showLibrary | public/life-ui.js:789:82 |
| DOM-00812 | L3 | p / {动态} | p.small-note | engine-home, providers / markup | public/model-settings.js:123:362 |
| DOM-00822 | L3 | div / 检测到地址含完整接口路径，建议改为基址 | div.provider-url-fix | engine-home, providers / previewMarkup | public/model-settings.js:313:25 |
| DOM-00840 | L3 | p / {动态} | p.small-note | engine-home, providers / sourceCard | public/model-settings.js:356:9 |
| DOM-00841 | L3 | p / {动态} | p.inline-provider-error | engine-home, providers / sourceCard | public/model-settings.js:357:9 |
| DOM-00849 | L3 | span / {动态} | span.repo-badge | engine-home, providers / render | public/model-settings.js:466:160 |
| DOM-00856 | L3 | p / 未找到匹配的服务商 | p.provider-empty.small-note | engine-home, providers / chooseProvider | public/model-settings.js:580:23 |
| DOM-00861 | L3 | div /  | div.model-test-result | engine-home, providers / testCardModel | public/model-settings.js:654:7 |
| DOM-00893 | L3 | span / {动态} | span.relay-group-badge | engine-home, providers / editRelay | public/model-settings.js:1455:74 |
| DOM-00894 | L3 | p /  | p.relay-probe-status | engine-home, providers / editRelay | public/model-settings.js:1455:318 |
| DOM-00896 | L3 | p /  | p.relay-result-banner | engine-home, providers / editRelay | public/model-settings.js:1457:132 |
| DOM-00902 | L3 | svg /  | svg.icon | role-personas, role-persona-detail / <top-level> | public/personas.js:18:21 |
| DOM-00903 | L3 | svg /  | svg.rp-check-icon | role-personas, role-persona-detail / <top-level> | public/personas.js:19:19 |
| DOM-00904 | L3 | svg /  | svg.rp-market-empty-icon | role-personas, role-persona-detail / <top-level> | public/personas.js:20:25 |
| DOM-00908 | L3 | p / 正在加载设定市场… | p.rp-market-status | role-personas, role-persona-detail / renderMarketBody | public/personas.js:29:44 |
| DOM-00915 | L3 | div / {动态} | div.rp-market-badge-avatar | role-personas, role-persona-detail / renderMarketBody | public/personas.js:50:61 |
| DOM-00919 | L3 | span / {动态} | span.rp-market-pill | role-personas, role-persona-detail / renderMarketBody | public/personas.js:50:272 |
| DOM-00922 | L3 | p / 该分类下暂无设定 | p.rp-market-status | role-personas, role-persona-detail / renderMarketBody | public/personas.js:52:95 |
| DOM-00923 | L3 | img /  | img | role-personas, role-persona-detail / builtinImage | public/personas.js:58:13 |
| DOM-00925 | L3 | span / {动态} | span.rp-mini-avatar | role-personas, role-persona-detail / builtinCard | public/personas.js:63:44 |
| DOM-00927 | L3 | span / 内置 | span.rp-builtin-badge | role-personas, role-persona-detail / builtinCard | public/personas.js:64:83 |
| DOM-00930 | L3 | span / 内置设定 | span.rp-builtin-badge | role-personas, role-persona-detail / builtinDetail | public/personas.js:74:32 |
| DOM-00931 | L3 | p / 正在加载… | p.rp-market-status | role-personas, role-persona-detail / builtinDetail | public/personas.js:77:140 |
| DOM-00938 | L3 | img /  | img | role-personas, role-persona-detail / portrait | public/personas.js:163:47 |
| DOM-00942 | L3 | div / 已绑定好友：{动态} | div.rp-badge | role-personas, role-persona-detail / renderDetail | public/personas.js:219:25 |
| DOM-00946 | L3 | img / {动态} | img | role-personas, role-persona-detail / renderDetail | public/personas.js:239:30 |
| DOM-00963 | L3 | p /  | p.rp-voice-status | role-personas, role-persona-detail / chooseVoice | public/personas.js:435:9 |
| DOM-00968 | L3 | div /  | #rp-manual-error | role-personas, role-persona-detail / chooseVoice | public/personas.js:441:9 |
| DOM-00971 | L3 | button / 全部 | button.vw-pill | role-personas, role-persona-detail / renderFilters | public/personas.js:570:17 |
| DOM-00972 | L3 | button / 收藏 | button.vw-pill | role-personas, role-persona-detail / renderFilters | public/personas.js:571:11 |
| DOM-00973 | L3 | button / {动态} | button.vw-pill | role-personas, role-persona-detail / renderFilters | public/personas.js:574:16 |
| DOM-00977 | L3 | span / 当前已选 | span.vw-badge.is-muted | role-personas, role-persona-detail / draw | public/personas.js:600:101 |
| DOM-00980 | L3 | span / 非当前发语音渠道 | span.vw-badge.is-muted | role-personas, role-persona-detail / draw | public/personas.js:626:36 |
| DOM-00984 | L3 | img /  | img | role-personas, role-persona-detail / picture | public/personas.js:740:58 |
| DOM-00989 | L3 | span / {动态} | span.rp-mini-avatar | role-personas, role-persona-detail / pickForFriend | public/personas.js:823:44 |
| DOM-00994 | L3 | span / {动态} | span.rp-mini-avatar | role-personas, role-persona-detail / renderResults | public/personas.js:911:45 |
| DOM-01013 | L3 | span / 正文将保留原有空白和换行 | #rp-file-status | role-personas, role-persona-detail / edit | public/personas.js:1089:618 |
| DOM-01014 | L3 | p /  | #rp-file-error | role-personas, role-persona-detail / edit | public/personas.js:1089:740 |
| DOM-01038 | L3 | div / 读取提醒总览失败。{动态} | div.reminder-load-error | role-reminders, engine-module:scheduler / overviewRows | public/reminder-ui.js:28:31 |
| DOM-01049 | L3 | span / {动态} | span.reminder-status | role-reminders, engine-module:scheduler / renderJob | public/reminder-ui.js:139:67 |
| DOM-01059 | L3 | div / {动态} | div.reminder-load-error | role-reminders, engine-module:scheduler / render | public/reminder-ui.js:158:25 |
| DOM-01083 | L3 | img /  | img.schedule-outfit-image | role-config:schedule, role-schedule / image | public/schedule-ui.js:39:42 |
| DOM-01085 | L3 | span / {动态} | span.schedule-badge | role-config:schedule, role-schedule / slots | public/schedule-ui.js:55:666 |
| DOM-01113 | L3 | div / 上次生成失败：{动态}{动态} | div.schedule-error | role-config:schedule, role-schedule / render | public/schedule-ui.js:70:569 |
| DOM-01121 | L3 | div / {动态}{动态} | div.schedule-error | role-config:schedule, role-schedule / render | public/schedule-ui.js:71:576 |
| DOM-01122 | L3 | p / 正在处理，请稍候… | p.page-note | role-config:schedule, role-schedule / render | public/schedule-ui.js:71:676 |
| DOM-01127 | L3 | p /  | p.schedule-wardrobe-error | role-config:schedule, role-schedule / openWardrobeModal | public/schedule-ui.js:75:235 |
| DOM-01130 | L3 | p / 识别结果可继续编辑，保存后才加入衣柜。 | #schedule-image-status | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:90:582 |
| DOM-01137 | L3 | p / {动态} | p.life-error | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:73 |
| DOM-01151 | L4 | img /  | img | stickers, role-stickers / render | public/stickers.js:8:559 |
| DOM-01155 | L4 | img / {动态}{动态} | img | stickers, role-stickers / openDetail | public/stickers.js:13:62 |
| DOM-01159 | L4 | p / {动态} | p.sticker-semantic-error | stickers, role-stickers / openDetail | public/stickers.js:13:606 |
| DOM-01172 | L3 | p / {动态} | p.storage-error | storage / render | public/storage-ui.js:29:721 |
| DOM-01182 | L3 | p / {动态} | p.storage-error | storage / render | public/storage-ui.js:31:336 |
| DOM-01195 | L3 | p / 正在检查更新… | p.software-update-status | about, settings / markup | public/updates.js:53:7 |
| DOM-01201 | L4 | span / – | span.usage-status-mark | engine-usage / statusMark | public/usage-ui.js:28:50 |
| DOM-01202 | L4 | span / {动态} | span.usage-status-mark | engine-usage / statusMark | public/usage-ui.js:28:93 |
| DOM-01224 | L4 | button / {动态} | button.icon-btn.usage-refresh | engine-usage / render | public/usage-ui.js:183:221 |
| DOM-01229 | L4 | p / 更新失败：{动态}，当前显示上次成功结果。 | p.usage-empty | engine-usage / render | public/usage-ui.js:183:980 |
| DOM-01231 | L4 | div / {动态}{动态}{动态} | div.usage-detail-status | engine-usage / showRecord | public/usage-ui.js:209:19 |
| DOM-01235 | L2 | i /  | i.vg-cancel-icon | chat / buildSurface | public/voice-hold.js:21:53 |
| DOM-01236 | L2 | span / 松开 发送 | span.vg-release-hint | chat / buildSurface | public/voice-hold.js:25:11 |
| DOM-01245 | L3 | button / 全部渠道 | button.vw-pill | voice-warehouse / renderPillsHtml | public/voice-warehouse.js:104:17 |
| DOM-01246 | L3 | button / {动态} | button.vw-pill | voice-warehouse / renderPillsHtml | public/voice-warehouse.js:107:16 |
| DOM-01249 | L3 | p / 正在加载音色仓库… | p | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:114:63 |
| DOM-01264 | L3 | span / 渠道已删 | span.vw-badge.is-muted | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:184:47 |
| DOM-01265 | L3 | span / {动态} | span.vw-badge | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:185:31 |
| DOM-01267 | L3 | button / {动态} | button.vw-icon-btn | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:191:17 |
| DOM-01268 | L3 | button / {动态} | button.vw-icon-btn.is-del | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:192:17 |
| DOM-01279 | L3 | button / {动态} | button.vw-pill | voice-warehouse / openAddSheet | public/voice-warehouse.js:437:15 |
| DOM-01286 | L3 | span / {动态} | span.vw-refresh-icon | voice-warehouse / openAddSheet | public/voice-warehouse.js:442:198 |
| DOM-01287 | L3 | p / 正在从渠道获取音色… | #vw-fetch-status | voice-warehouse / openAddSheet | public/voice-warehouse.js:447:10 |
| DOM-01295 | L3 | div /  | #vw-add-error | voice-warehouse / openAddSheet | public/voice-warehouse.js:456:10 |
| DOM-01298 | L3 | div /  | div.vw-fetched-skeleton | voice-warehouse / renderFetched | public/voice-warehouse.js:533:50 |
| DOM-01299 | L3 | span /  | span.vw-skeleton-line.is-main | voice-warehouse / renderFetched | public/voice-warehouse.js:533:102 |
| DOM-01300 | L3 | span /  | span.vw-skeleton-line.is-sub | voice-warehouse / renderFetched | public/voice-warehouse.js:533:148 |
| DOM-01301 | L3 | span /  | span.vw-skeleton-dot | voice-warehouse / renderFetched | public/voice-warehouse.js:533:193 |
| DOM-01303 | L3 | button / {动态} | button.vw-icon-btn.is-play | voice-warehouse / renderFetched | public/voice-warehouse.js:565:14 |
| DOM-01304 | L3 | button / {动态} | button.vw-pill | voice-warehouse / openEditSheet | public/voice-warehouse.js:826:15 |
| DOM-01313 | L3 | span / 每次最多 20 张 | span | role-config:wardrobe / open | public/wardrobe-import.js:59:7 |
| DOM-01316 | L3 | p /  | p.wardrobe-import-selection-error | role-config:wardrobe / open | public/wardrobe-import.js:63:5 |
| DOM-01323 | L3 | span /  | span | role-config:wardrobe / addRow | public/wardrobe-import.js:120:51 |
| DOM-01326 | L3 | svg / <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83- | svg.icon | worldbooks, worldbook-detail / <top-level> | public/worldbooks.js:25:24 |
| DOM-01343 | L3 | button /  | button.icon-btn[data-wb-action="settings"] | worldbooks / renderShelf | public/worldbooks.js:160:58 |
| DOM-01361 | L3 | div / 世界书已全局暂停，聊天暂不会注入词条 | div.wb-paused-banner | worldbooks / renderShelf | public/worldbooks.js:220:10 |
| DOM-01368 | L3 | button / {动态} | button.icon-btn[data-wb-action="create-entry"] | worldbook-detail / renderBookDetail | public/worldbooks.js:235:38 |
| DOM-01369 | L3 | button /  | button.icon-btn[data-wb-action="book-menu"] | worldbook-detail / renderBookDetail | public/worldbooks.js:236:41 |
| DOM-01374 | L3 | section / <button type="button" class="wb-scope-pill" data-wb-action= | section.wb-detail-banner | worldbook-detail / renderBookDetail | public/worldbooks.js:270:7 |
| DOM-01375 | L3 | div /  | div.wb-detail-banner-top | worldbook-detail / renderBookDetail | public/worldbooks.js:271:9 |
| DOM-01376 | L3 | button / · 修改范围 | button.wb-scope-pill[data-wb-action="edit-scope"] | worldbook-detail / renderBookDetail | public/worldbooks.js:274:13 |
| DOM-01378 | L3 | p / 这本世界书还未绑定朋友，暂未生效。点「修改范围」选择朋友后才会使用。 | p.page-note | worldbook-detail / renderBookDetail | public/worldbooks.js:279:59 |
| DOM-01420 | L3 | span / {动态} | span.wb-kw-chip | worldbooks, worldbook-detail / paintChips | public/worldbooks.js:773:49 |
| DOM-01449 | L2 | img /  | img.message-image.expired-media-thumb | chat, chat-search, global-search / renderExpiredImage | src/web/app/chat-actions.js:337:150 |
| DOM-01452 | L2 | img /  | img.quote-image | chat, chat-search, global-search / renderMessageQuote | src/web/app/chat-actions.js:351:85 |
| DOM-01455 | L2 | svg / {动态} | svg.icon | chat, chat-search, global-search / conversationMenu | src/web/app/chat-actions.js:363:22 |
| DOM-01456 | L2 | svg /  | svg.icon | chat, chat-search, global-search / conversationMenu | src/web/app/chat-actions.js:364:23 |
| DOM-01481 | L2 | img /  | img | chat, chat-search, global-search / renderForwardEntries | src/web/app/chat-actions.js:780:270 |
| DOM-01486 | L2 | img /  | img.message-image | chat, profile, stickers / chatImageMarkup | src/web/app/media-upload.js:159:13 |
| DOM-01488 | L2 | img /  | img | chat, profile, stickers / lightbox | src/web/app/media-upload.js:332:186 |
| DOM-01490 | L2 | div / 转发 | div.opt-lb-pill | chat, profile, stickers / lightbox | src/web/app/media-upload.js:332:373 |
| DOM-01498 | L3 | svg /  | svg.skin-lock-icon | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:32:25 |
| DOM-01500 | L3 | span / 使用中 | span.skin-swatch-active-badge | skins / renderSkins | src/web/app/settings-pages.js:63:23 |
| DOM-01505 | L3 | span /  | span.skin-sample-avatar | skins / renderSkins | src/web/app/settings-pages.js:87:43 |
| DOM-01507 | L3 | span /  | span.skin-sample-avatar | skins / renderSkins | src/web/app/settings-pages.js:88:52 |
| DOM-01509 | L3 | span /  | span.skin-sample-avatar | skins / renderSkins | src/web/app/settings-pages.js:89:43 |
| DOM-01518 | L3 | div /  | div.content.page-content.status-page | status / renderStatus | src/web/app/settings-pages.js:220:40 |
| DOM-01519 | L3 | section /  | section.status-current | status / renderStatus | src/web/app/settings-pages.js:220:86 |
| DOM-01520 | L3 | p /  | p.status-owner | status / renderStatus | src/web/app/settings-pages.js:220:150 |
| DOM-01521 | L3 | p / {动态} | p.status-description | status / renderStatus | src/web/app/settings-pages.js:220:307 |
| DOM-01522 | L3 | p / 24小时内有效 | p.status-validity | status / renderStatus | src/web/app/settings-pages.js:220:373 |
| DOM-01523 | L3 | p / 当前没有状态 | p.status-ended | status / renderStatus | src/web/app/settings-pages.js:220:414 |
| DOM-01527 | L3 | button / {动态} | button.cell.status-history-row | status-history / renderStatusHistory | src/web/app/settings-pages.js:224:167 |
| DOM-01528 | L3 | span / {动态} | span.status-history-icon | status-history / renderStatusHistory | src/web/app/settings-pages.js:224:245 |
| DOM-01530 | L3 | div / {动态} | div.status-editor-surface | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:13 |
| DOM-01531 | L3 | header / {动态} | header.status-editor-header | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:80 |
| DOM-01532 | L3 | button / {动态} | button.status-dismiss[data-action="cancel-status"] | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:117 |
| DOM-01533 | L3 | div / {动态}{动态} | div.content.status-editor | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:263 |
| DOM-01536 | L3 | button / {动态}{动态} | button.status-selected[data-action="choose-status"] | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:396 |
| DOM-01537 | L3 | label / 说点什么 | label.status-description-field | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:544 |
| DOM-01539 | L3 | p / {动态}/60 | #status-length | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:793 |
| DOM-01540 | L3 | div /  | div.status-error | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:887 |
| DOM-01541 | L3 | footer / 24小时内有效 仅在这部屁屁机中展示 | footer.status-editor-footer | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:932 |
| DOM-01542 | L3 | p / 24小时内有效 仅在这部屁屁机中展示 | #status-note | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:969 |
| DOM-01543 | L3 | button / 就这样 | button.status-save | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:1034 |
| DOM-01544 | L3 | div / {动态} | div.status-picker-surface | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:13 |
| DOM-01545 | L3 | header / {动态} | header.status-picker-header | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:48 |
| DOM-01546 | L3 | button / {动态} | button.status-dismiss[data-action="cancel-status"] | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:85 |
| DOM-01547 | L3 | button / 历史 | button.status-history-entry[data-action="status-history"] | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:200 |
| DOM-01548 | L3 | div / {动态} | div.content.status-picker | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:286 |
| DOM-01549 | L3 | section / {动态} | section.status-group | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:359 |
| DOM-01550 | L3 | div / {动态} | div.status-grid | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:436 |
| DOM-01551 | L3 | button / {动态}{动态} | button.status-tile | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:526 |
| DOM-01553 | L3 | p /  | p | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:273:187 |
| DOM-01558 | L3 | p / {动态} | p.small-note | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:287:15 |
| DOM-01575 | L3 | section / 开启苹果手机锁屏提醒只需 3 步 | section.android-keepalive-card.web-notify-guide-card | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:360:76 |
| DOM-01584 | L3 | p / {动态} | #web-notify-note | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:384:323 |
| DOM-01587 | L3 | p / {动态} | p.page-note | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:385:262 |
| DOM-01626 | L3 | button / 头像 | button.cell.plain-cell.profile-avatar-row[data-action="profile-avatar"] | profile / renderProfile | src/web/app/settings-pages.js:495:130 |
| DOM-01628 | L3 | div / {动态} | div.profile-avatar-preview | settings, profile, skins, about, role-config, contact-settings, contact-permissions / previewProfileAvatar | src/web/app/settings-pages.js:500:22 |
| DOM-01629 | L3 | img /  | img | settings, profile, skins, about, role-config, contact-settings, contact-permissions / previewProfileAvatar | src/web/app/settings-pages.js:500:99 |
| DOM-01654 | L3 | img /  | img | settings, profile, skins, about, role-config, contact-settings, contact-permissions / paint | src/web/app/settings-pages.js:685:67 |
| DOM-01655 | L3 | div / {动态} | div.avatar-picker | settings, profile, skins, about, role-config, contact-settings, contact-permissions / avatarForm | src/web/app/settings-pages.js:723:13 |
| DOM-01667 | L3 | img /  | img | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:794:178 |
| DOM-01670 | L3 | span / {动态} | span.friend-import-icon | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:796:24 |
| DOM-01681 | L3 | img /  | img | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:836:83 |
| DOM-01682 | L3 | span / {动态} | span.avatar.persona-avatar | settings, profile, skins, about, role-config, contact-settings, contact-permissions / usePersona | src/web/app/settings-pages.js:853:38 |
| DOM-01683 | L3 | span / {动态} | span.rp-mini-avatar | settings, profile, skins, about, role-config, contact-settings, contact-permissions / usePersona | src/web/app/settings-pages.js:863:29 |
| DOM-01701 | L2 | span / 语音已过期，无法转文字。 | span.transcript-error | chat / renderVoiceTranscript | src/web/app/voice-session.js:25:13 |
| DOM-01702 | L2 | span / 正在识别… | span.transcript-progress | chat / renderVoiceTranscript | src/web/app/voice-session.js:27:13 |
| DOM-01703 | L2 | span / {动态} | span.transcript-error | chat / renderVoiceTranscript | src/web/app/voice-session.js:29:13 |
| DOM-01706 | L2 | div /  | div.voice-confirm-loading | chat / openVoiceConfirm | src/web/app/voice-session.js:298:281 |
| DOM-01707 | L2 | div /  | div.pipi-skeleton | chat / openVoiceConfirm | src/web/app/voice-session.js:298:330 |
| DOM-01708 | L2 | div /  | div.pipi-skeleton | chat / openVoiceConfirm | src/web/app/voice-session.js:298:363 |
| DOM-01710 | L2 | div /  | div.voice-confirm-error | chat / openVoiceConfirm | src/web/app/voice-session.js:298:503 |

## 全部卡片、消息气泡、空态、图表与视觉容器

| ID | 级别 | 标签 / 内容 | 选择器 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- | --- | --- |
| DOM-00001 | L3 | section / 修改密码 | section.section | account-security / render | public/account-ui.js:14:145 |
| DOM-00003 | L3 | p / {动态} | p.section-title | account-security / render | public/account-ui.js:14:396 |
| DOM-00004 | L3 | section / 有效会话 | section.section | account-security / render | public/account-ui.js:14:450 |
| DOM-00060 | L1 | section / {动态} | section.modal-sheet.page-editor | auth / openModal | public/app.js:942:26 |
| DOM-00061 | L1 | form / {动态} | form.modal-form | auth / openModal | public/app.js:942:208 |
| DOM-00066 | L1 | section / {动态} | section.modal-sheet.pipi-picker-sheet | global/shared / openPickerSheet | public/app.js:1111:86 |
| DOM-00067 | L1 | section / {动态} | section.alert-dialog | auth / confirmDialog | public/app.js:1123:67 |
| DOM-00078 | L1 | button / {动态} | button.cell.list-item | discover, me / cell | public/app.js:1163:13 |
| DOM-00082 | L1 | header / {动态} | header.topbar | chats, contacts, discover, stickers, contact-tags, tag-contacts, role, chat-info, new-friends, add-friend, memories, chat, auth / header | public/app.js:1176:13 |
| DOM-00086 | L1 | nav /  | nav.bottom-tabs | chats, contacts, discover, me, auth / tabbar | public/app.js:1181:13 |
| DOM-00090 | L1 | div / 这个页面暂未开放 | div.empty | auth / renderView | public/app.js:1785:512 |
| DOM-00098 | L1 | nav / {动态} | nav.classic-chat-filters | chats, auth / renderChatFilters | public/app.js:1980:13 |
| DOM-00101 | L1 | section / {动态} | section.waterdrop-conversation-group | chats, auth / renderConversationGroup | public/app.js:1986:57 |
| DOM-00104 | L1 | div / 暂无聊天 | div.empty | chats, auth / renderEmptyChats | public/app.js:2079:13 |
| DOM-00107 | L1 | div /  | div.conversation-list | chats, auth / renderChats | public/app.js:2091:309 |
| DOM-00108 | L1 | p /  | p.classic-filter-empty | chats, auth / renderChats | public/app.js:2091:369 |
| DOM-00109 | L1 | section / {动态} | section.waterdrop-conversation-group | global/shared / renderChatsPreview | public/app.js:2112:34 |
| DOM-00110 | L1 | nav / {动态} | nav.classic-chat-filters | global/shared / renderChatsPreview | public/app.js:2115:16 |
| DOM-00114 | L1 | p / {动态} | p.classic-filter-empty | global/shared / renderChatsPreview | public/app.js:2119:33 |
| DOM-00115 | L1 | div /  | div.conversation-list | global/shared / renderChatsPreview | public/app.js:2120:47 |
| DOM-00116 | L1 | section /  | section.waterdrop-contact-group | contacts / renderContacts | public/app.js:2203:125 |
| DOM-00118 | L1 | nav / ↑ | nav.contact-index-rail | contacts / renderContacts | public/app.js:2211:44 |
| DOM-00123 | L1 | section /  | section.waterdrop-contact-group | contacts / renderContacts | public/app.js:2215:490 |
| DOM-00125 | L1 | section /  | section.section | discover / renderDiscover | public/app.js:2230:56 |
| DOM-00126 | L1 | section /  | section.section | discover / renderDiscover | public/app.js:2230:105 |
| DOM-00127 | L1 | section /  | section.section | discover / renderDiscover | public/app.js:2230:158 |
| DOM-00129 | L1 | span /  | span.profile-card | me / renderMe | public/app.js:2236:244 |
| DOM-00130 | L1 | button /  | button.profile-card[data-nav="profile"] | me / renderMe | public/app.js:2236:274 |
| DOM-00136 | L1 | section / {动态} | section.section | me / renderMe | public/app.js:2236:1122 |
| DOM-00137 | L1 | section / {动态}{动态}{动态}{动态}{动态} | section.section | me / renderMe | public/app.js:2236:1205 |
| DOM-00138 | L1 | section / {动态} | section.section | me / renderMe | public/app.js:2236:1559 |
| DOM-00139 | L1 | section /  | section.section | contact-tags, tag-contacts, auth / renderContactTags | public/app.js:2239:229 |
| DOM-00142 | L1 | div / 暂无标签 | div.empty | contact-tags, tag-contacts, auth / renderContactTags | public/app.js:2239:787 |
| DOM-00144 | L3 | div / 联系人不存在 | div.empty | role / renderRole | public/app.js:2241:75 |
| DOM-00145 | L3 | section / 朋友资料 | section.section | role / renderRole | public/app.js:2242:403 |
| DOM-00147 | L3 | section /  | section.section | role / renderRole | public/app.js:2242:753 |
| DOM-00148 | L3 | section / 发消息 | section.section.role-actions | role / renderRole | public/app.js:2242:860 |
| DOM-00152 | L1 | section / {动态} | section.section.draft-review-card | auth / reviewDrafts | public/app.js:2249:99 |
| DOM-00154 | L1 | button / 放弃草稿 | button.cell.plain-cell.danger.draft-review-discard | auth / reviewDrafts | public/app.js:2251:7 |
| DOM-00160 | L2 | section /  | section.section | chat-info / renderChatInfo | public/app.js:2285:475 |
| DOM-00161 | L2 | section / 强提醒 | section.section | chat-info / renderChatInfo | public/app.js:2285:662 |
| DOM-00163 | L2 | section /  | section.section | chat-info / renderChatInfo | public/app.js:2285:954 |
| DOM-00164 | L2 | section /  | section.section | chat-info / renderChatInfo | public/app.js:2285:1095 |
| DOM-00173 | L3 | section / {动态} | section.section | add-friend / renderAddFriend | public/app.js:2296:430 |
| DOM-00174 | L3 | p / 已有朋友 | p.section-title | add-friend / renderAddFriend | public/app.js:2296:487 |
| DOM-00175 | L3 | section / {动态} | section.section | add-friend / renderAddFriend | public/app.js:2296:520 |
| DOM-00177 | L3 | div / 没有找到已有朋友 | div.empty | add-friend / renderAddFriend | public/app.js:2296:805 |
| DOM-00179 | L3 | section / {动态} | section.section | add-friend / renderAddFriend | public/app.js:2296:1005 |
| DOM-00181 | L4 | article / {动态} | article.memory-card | memories / renderMemories | public/app.js:2301:208 |
| DOM-00184 | L4 | div / {动态} | div.empty | memories / renderMemories | public/app.js:2301:543 |
| DOM-00185 | L4 | div / {动态} | div.empty-icon | memories / renderMemories | public/app.js:2301:562 |
| DOM-00187 | L1 | div / 联系人不存在，请返回通讯录。 | div.empty | chat, auth / renderChat | public/app.js:2306:74 |
| DOM-00191 | L1 | div / 这里保留了用于介绍界面的示例对话，非模型生成。 | div.system-message.demo-notice | chat, auth / renderChat | public/app.js:2336:55 |
| DOM-00195 | L1 | img /  | img.redpacket-card-sticker | chat, auth / messageRow | public/app.js:2401:45 |
| DOM-00196 | L1 | div / {动态} | div.message-bubble | chat, auth / messageRow | public/app.js:2405:64 |
| DOM-00197 | L1 | div / {动态} | div.message-bubble | chat, auth / messageRow | public/app.js:2405:239 |
| DOM-00198 | L1 | div / {动态} | div.message-bubble.image-bubble.expired-media-bubble | chat, auth / messageRow | public/app.js:2406:77 |
| DOM-00199 | L1 | div / {动态} | div.message-bubble.image-bubble | chat, auth / messageRow | public/app.js:2406:307 |
| DOM-00209 | L1 | div / {动态} | div.message-bubble | chat, auth / renderChat | public/app.js:2443:184 |
| DOM-00210 | L1 | div /  | div.chat-notice-slot | chat, auth / renderChat | public/app.js:2447:474 |
| DOM-00218 | L1 | p / 没有找到相关表情 | p.emoji-empty | chat, auth / renderEmojiBoard | public/app.js:2535:302 |
| DOM-00223 | L1 | p / 添加图片到表情，点按即可发送 | p.emoji-empty | chat, auth / renderEmojiBoard | public/app.js:2536:518 |
| DOM-00224 | L1 | section /  | section.emoji-board | chat, auth / renderEmojiBoard | public/app.js:2538:18 |
| DOM-00235 | L1 | span / {动态} | span.panel-icon | chat, auth / renderChatTools | public/app.js:2667:10 |
| DOM-00237 | L1 | div / {动态} | div.compose-panel | chat, auth / renderChatTools | public/app.js:2670:37 |
| DOM-00238 | L1 | div / {动态} | div.panel-dots | chat, auth / renderChatTools | public/app.js:2670:118 |
| DOM-00240 | L1 | footer / {动态} | footer.chat-composer | chat, auth / renderComposer | public/app.js:2677:13 |
| DOM-00244 | L1 | form / {动态}{动态}{动态}<span class="compose-trailing" data-mode=" | #compose-form | chat, auth / renderComposer | public/app.js:2677:387 |
| DOM-00248 | L1 | div / {动态} | div.message-bubble | chat, auth / renderPendingSend | public/app.js:3251:31 |
| DOM-00249 | L1 | div /  | div.message-bubble.image-bubble | chat, auth / renderPendingSend | public/app.js:3252:35 |
| DOM-00251 | L1 | div / {动态}{动态}″ | div.message-bubble | chat, auth / renderPendingSend | public/app.js:3253:38 |
| DOM-00271 | L1 | form / {动态}{动态}{动态} | #auth-form | auth / renderAuth | public/app.js:4028:369 |
| DOM-00274 | L1 | footer / {动态} | footer.auth-bottom | auth / renderAuth | public/app.js:4028:745 |
| DOM-00284 | L3 | header / {动态} | header.topbar | engine-functions, engine-module, memories, providers / heading | public/engine-ui.js:121:57 |
| DOM-00287 | L3 | section / {动态} | section.section | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / section | public/engine-ui.js:123:28 |
| DOM-00299 | L3 | h3 / {动态} | h3.section-title.fn-group-title | engine-functions, providers / renderFunctionsHub | public/engine-ui.js:316:20 |
| DOM-00300 | L3 | section / {动态} | section.section.fn-hub-card | engine-functions, providers / renderFunctionsHub | public/engine-ui.js:316:85 |
| DOM-00317 | L3 | form / 聊天常用互动 | #engine-module-form | engine-module, providers / renderFriendlyModule | public/engine-ui.js:410:37 |
| DOM-00318 | L3 | h3 / 聊天常用互动 | h3.section-title.fn-group-title | engine-module, providers / renderFriendlyModule | public/engine-ui.js:411:9 |
| DOM-00319 | L3 | section /  | section.section.fn-card | engine-module, providers / renderFriendlyModule | public/engine-ui.js:412:9 |
| DOM-00320 | L3 | h3 / 生活与社交 | h3.section-title.fn-group-title | engine-module, providers / renderFriendlyModule | public/engine-ui.js:413:9 |
| DOM-00321 | L3 | section /  | section.section.fn-card | engine-module, providers / renderFriendlyModule | public/engine-ui.js:414:9 |
| DOM-00323 | L3 | form /  | #engine-module-form | engine-module, providers / renderFriendlyModule | public/engine-ui.js:422:37 |
| DOM-00324 | L3 | section /  | section.section.fn-card | engine-module, providers / renderFriendlyModule | public/engine-ui.js:423:9 |
| DOM-00325 | L3 | h3 / 发送节奏 | h3.section-title.fn-group-title | engine-module, providers / renderFriendlyModule | public/engine-ui.js:424:9 |
| DOM-00326 | L3 | section / 气泡之间的停顿速度 | section.section.fn-card | engine-module, providers / renderFriendlyModule | public/engine-ui.js:425:9 |
| DOM-00327 | L3 | div / 气泡之间的停顿速度 | div.fn-card-head | engine-module, providers / renderFriendlyModule | public/engine-ui.js:425:42 |
| DOM-00329 | L3 | form /  | #engine-module-form | engine-module, providers / renderFriendlyModule | public/engine-ui.js:433:37 |
| DOM-00331 | L3 | section /  | section.section.fn-card | engine-module, providers / renderFriendlyModule | public/engine-ui.js:435:9 |
| DOM-00332 | L3 | h3 / 记忆细致度 | h3.section-title.fn-group-title | engine-module, providers / renderFriendlyModule | public/engine-ui.js:439:9 |
| DOM-00333 | L3 | section /  | section.section.fn-card | engine-module, providers / renderFriendlyModule | public/engine-ui.js:440:9 |
| DOM-00334 | L3 | div /  | div.fn-card-head | engine-module, providers / renderFriendlyModule | public/engine-ui.js:440:42 |
| DOM-00337 | L3 | form /  | #engine-module-form | engine-module, providers / renderFriendlyModule | public/engine-ui.js:450:37 |
| DOM-00338 | L3 | section /  | section.section.fn-card | engine-module, providers / renderFriendlyModule | public/engine-ui.js:451:9 |
| DOM-00340 | L3 | form /  | #engine-module-form | engine-module, providers / renderFriendlyModule | public/engine-ui.js:461:37 |
| DOM-00341 | L3 | section /  | section.section.fn-card | engine-module, providers / renderFriendlyModule | public/engine-ui.js:462:9 |
| DOM-00343 | L3 | form / 保存设置 | #engine-module-form | engine-module, providers / renderFriendlyModule | public/engine-ui.js:472:75 |
| DOM-00345 | L3 | form / 开启发语音功能 | #engine-module-form | engine-module, providers / renderModule | public/engine-ui.js:505:52 |
| DOM-00346 | L3 | fieldset / 开启发语音功能 | fieldset | engine-module, providers / renderModule | public/engine-ui.js:506:9 |
| DOM-00347 | L3 | section / 开启发语音功能 | section.pt-settings-group | engine-module, providers / renderModule | public/engine-ui.js:506:51 |
| DOM-00351 | L3 | form / 保存设置 | #engine-module-form | engine-module, providers / renderModule | public/engine-ui.js:533:65 |
| DOM-00359 | L3 | form / 夜间免打扰 | #engine-module-form | engine-module, providers / renderOutreachSettings | public/engine-ui.js:549:80 |
| DOM-00360 | L3 | fieldset / 夜间免打扰 | fieldset | engine-module, providers / renderOutreachSettings | public/engine-ui.js:550:7 |
| DOM-00361 | L3 | h3 / 夜间免打扰 | h3.section-title.fn-group-title | engine-module, providers / renderOutreachSettings | public/engine-ui.js:551:9 |
| DOM-00362 | L3 | section /  | section.section.fn-card | engine-module, providers / renderOutreachSettings | public/engine-ui.js:552:9 |
| DOM-00363 | L3 | h3 / 联系频率（点一下自动配好） | h3.section-title.fn-group-title | engine-module, providers / renderOutreachSettings | public/engine-ui.js:557:9 |
| DOM-00364 | L3 | section / 选择 TA 主动找你的节奏 | section.section.fn-card | engine-module, providers / renderOutreachSettings | public/engine-ui.js:558:9 |
| DOM-00365 | L3 | div / 选择 TA 主动找你的节奏 | div.fn-card-head | engine-module, providers / renderOutreachSettings | public/engine-ui.js:559:11 |
| DOM-00369 | L3 | form / 常用设置 | #schedule-parameters-form | engine-module, providers / renderScheduleSettings | public/engine-ui.js:639:70 |
| DOM-00370 | L3 | fieldset / 常用设置 | fieldset | engine-module, providers / renderScheduleSettings | public/engine-ui.js:639:149 |
| DOM-00371 | L3 | h3 / 常用设置 | h3.section-title.fn-group-title | engine-module, providers / renderScheduleSettings | public/engine-ui.js:640:7 |
| DOM-00372 | L3 | section /  | section.section.fn-card | engine-module, providers / renderScheduleSettings | public/engine-ui.js:641:7 |
| DOM-00383 | L3 | p / 脸部参考图（{动态}/3） | p.section-title | providers / renderRoleReferences | public/engine-ui.js:701:22 |
| DOM-00384 | L3 | p / 全身身材图（{动态}/3，选填） | p.section-title | providers / renderRoleReferences | public/engine-ui.js:702:22 |
| DOM-00385 | L3 | details / {动态} | details.life-memory-card | memories, providers / renderLifeMemoryCard | public/engine-ui.js:800:13 |
| DOM-00388 | L3 | span / {动态} | span.lm-card-body | memories, providers / renderLifeMemoryCard | public/engine-ui.js:803:9 |
| DOM-00396 | L3 | section / {动态} {动态}{动态}条 | section.life-memory-browse | memories, providers / renderLifeMemoryResults | public/engine-ui.js:835:13 |
| DOM-00398 | L3 | nav / 上页 | nav.life-memory-pager | memories, providers / renderLifeMemoryResults | public/engine-ui.js:841:20 |
| DOM-00401 | L3 | div / {动态} | div.life-memory-list | memories, providers / renderLifeMemoryResults | public/engine-ui.js:846:9 |
| DOM-00402 | L3 | div / {动态} | div.life-memory-empty | memories, providers / renderLifeMemoryResults | public/engine-ui.js:848:14 |
| DOM-00404 | L3 | section / 共同记忆 | section.engine-content.life-library-panel.life-memory-panel | memories, providers / renderLifeMemories | public/engine-ui.js:859:13 |
| DOM-00406 | L3 | form / 搜索 | #lm-search-form | memories, providers / renderLifeMemories | public/engine-ui.js:862:9 |
| DOM-00413 | L3 | article / {动态} | article.lm-card | memories, providers / renderMemoryCards | public/engine-ui.js:877:44 |
| DOM-00414 | L3 | div / {动态} | div.lm-card-top | memories, providers / renderMemoryCards | public/engine-ui.js:877:69 |
| DOM-00416 | L3 | div / {动态} | div.lm-card-body | memories, providers / renderMemoryCards | public/engine-ui.js:877:402 |
| DOM-00417 | L3 | div / {动态} | div.lm-card-meta | memories, providers / renderMemoryCards | public/engine-ui.js:877:451 |
| DOM-00421 | L3 | div / {动态} | div.lm-empty | memories, providers / renderMemoryCards | public/engine-ui.js:877:872 |
| DOM-00422 | L3 | article / {动态} | article.lm-card | memories, providers / recallCards | public/engine-ui.js:883:26 |
| DOM-00423 | L3 | div / {动态} | div.lm-card-top | memories, providers / recallCards | public/engine-ui.js:883:51 |
| DOM-00424 | L3 | div / {动态} | div.lm-card-body | memories, providers / recallCards | public/engine-ui.js:883:155 |
| DOM-00425 | L3 | form / 搜索 | #lm-search-form | memories, providers / renderRoleMemories | public/engine-ui.js:891:13 |
| DOM-00430 | L3 | form / {动态}测试回忆 | #lm-recall-form | memories, providers / renderRoleMemories | public/engine-ui.js:894:46 |
| DOM-00433 | L3 | p / 已解析文件：{动态}（共 {动态}条有效记忆） | p.section-title | memories, providers / renderRoleMemories | public/engine-ui.js:901:22 |
| DOM-00434 | L3 | form / {动态} | #lm-import-exec-form | memories, providers / renderRoleMemories | public/engine-ui.js:901:102 |
| DOM-00435 | L3 | div / {动态} | div.section | memories, providers / renderRoleMemories | public/engine-ui.js:901:133 |
| DOM-00436 | L3 | div / 同时导入已归档/旧记忆 | div.form-section | memories, providers / renderRoleMemories | public/engine-ui.js:901:195 |
| DOM-00439 | L3 | div / {动态}{动态} | div.form-section | memories, providers / renderRoleMemories | public/engine-ui.js:903:53 |
| DOM-00441 | L3 | section / {动态}共同记忆 | section.engine-content.life-library-panel.life-memory-panel | memories, providers / renderRoleMemories | public/engine-ui.js:905:23 |
| DOM-00449 | L3 | section / TA 的表情库 {动态} | section.life-library-panel.life-stickers.sticker-manager | providers / renderStickers | public/engine-ui.js:925:15 |
| DOM-00462 | L3 | div /  | div.model-edit-group | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:995:26 |
| DOM-00465 | L3 | div /  | div.model-edit-group | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:995:231 |
| DOM-00471 | L4 | div / {动态} | div.feature-empty.ui-empty | moments, ledger, favorites / empty | public/features.js:26:41 |
| DOM-00477 | L4 | div / 暂无状态 | div.moment-album-empty | moment-album / renderMomentAlbum | public/features.js:116:500 |
| DOM-00480 | L4 | div / 暂无视频和图片 | div.moment-album-empty | moment-album / renderMomentAlbum | public/features.js:120:78 |
| DOM-00485 | L4 | section / {动态} | section.moment-timeline-day | moments, ledger, favorites, moment-album / renderOwnTimeline | public/features.js:178:83 |
| DOM-00488 | L4 | p / 发一条朋友圈 开始记录你的生活 | p.moment-timeline-empty | moments, ledger, favorites, moment-album / renderOwnTimeline | public/features.js:178:694 |
| DOM-00494 | L4 | p / 没有符合条件的朋友圈 | p.moment-selection-empty | moments, moment-album, ledger, wallet, favorites, services / draw | public/features.js:199:50 |
| DOM-00499 | L4 | div /  | div.moment-list | moments / renderMoments | public/features.js:263:20 |
| DOM-00510 | L4 | article / {动态}{动态} | article.moment-card | moments, ledger, favorites, moment-album / renderMomentCard | public/features.js:311:13 |
| DOM-00513 | L4 | div / {动态} | div.moment-tag-list | moments, moment-album, ledger, wallet, favorites, services / pickMomentTags | public/features.js:421:47 |
| DOM-00515 | L4 | p / 暂无标签，可在通讯录的朋友资料中添加标签 | p.moment-selection-empty | moments, moment-album, ledger, wallet, favorites, services / pickMomentTags | public/features.js:421:422 |
| DOM-00518 | L4 | div / {动态} | div.moment-friend-list | moments, moment-album, ledger, wallet, favorites, services / pickMomentFriends | public/features.js:440:326 |
| DOM-00520 | L4 | p / 暂无可选择的朋友 | p.moment-selection-empty | moments, moment-album, ledger, wallet, favorites, services / pickMomentFriends | public/features.js:440:667 |
| DOM-00534 | L4 | div / 将真实调用当前配置的聊天模型，可能产生模型用量。未配置模型时无法生成。 | div.feature-callout | moments, moment-album, ledger, wallet, favorites, services / generateMoment | public/features.js:581:181 |
| DOM-00541 | L4 | div / 尚未设置封面 | div.moment-cover-empty | moments, moment-album, ledger, wallet, favorites, services / updatePreview | public/features.js:617:159 |
| DOM-00542 | L4 | p / 这条朋友圈已无法查看 | p.feature-empty | moments, ledger, favorites, moment-album / refreshMomentDetail | public/features.js:676:27 |
| DOM-00543 | L4 | p / 这条朋友圈已删除 | p.feature-empty | moments, ledger, favorites, moment-album / refreshMomentDetail | public/features.js:681:57 |
| DOM-00562 | L4 | section / 第 {动态}笔草稿 | section.receipt-draft | moments, moment-album, ledger, wallet, favorites, services / recognizeLedger | public/features.js:1170:60 |
| DOM-00564 | L4 | fieldset / {动态} | fieldset | moments, moment-album, ledger, wallet, favorites, services / recognizeLedger | public/features.js:1170:236 |
| DOM-00565 | L4 | div /  | div.wallet-index-group | wallet / renderWallet | public/features.js:1214:8 |
| DOM-00568 | L4 | div /  | div.wallet-balance-card | moments, moment-album, ledger, wallet, favorites, services / walletBalance | public/features.js:1248:8 |
| DOM-00588 | L4 | p / {动态} | p.wallet-payment-notice | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1370:21 |
| DOM-00608 | L4 | section / {动态} | section.redpacket-sticker-panel | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1381:968 |
| DOM-00614 | L4 | div /  | div.redpacket-panel-handle | moments, moment-album, ledger, wallet, favorites, services / drawStickers | public/features.js:1502:63 |
| DOM-00628 | L4 | article / {动态}{动态} | article.favorite-card | moments, moment-album, ledger, wallet, favorites, services / html | public/features.js:1581:15 |
| DOM-00630 | L4 | div / {动态}{动态}{动态} | div.favorite-card-body | moments, moment-album, ledger, wallet, favorites, services / html | public/features.js:1581:376 |
| DOM-00635 | L4 | div / {动态} | div.favorite-list | favorites / renderFavorites | public/features.js:1594:732 |
| DOM-00636 | L4 | div / 没有找到相关收藏 | #favorite-no-results | favorites / renderFavorites | public/features.js:1594:809 |
| DOM-00659 | L4 | div /  | div.notice-shade | first-use-notice / show | public/first-use-notice.js:18:5 |
| DOM-00660 | L4 | dialog / 使用须知 | dialog.first-notice | first-use-notice / show | public/first-use-notice.js:19:5 |
| DOM-00661 | L4 | div / 使用须知 | div.notice-reading | first-use-notice / show | public/first-use-notice.js:20:7 |
| DOM-00662 | L4 | p / 在使用屁屁机前， | p.notice-intro | first-use-notice / show | public/first-use-notice.js:22:9 |
| DOM-00663 | L4 | ol / 我已经满18岁成年 | ol.notice-conditions | first-use-notice / show | public/first-use-notice.js:23:9 |
| DOM-00664 | L4 | div / 屁屁机是一个短暂的落脚点，但不是终点。 | div.notice-letter | first-use-notice / show | public/first-use-notice.js:28:9 |
| DOM-00665 | L4 | p / 屁屁祝大家来日之路光明璀璨 | p.notice-wish | first-use-notice / show | public/first-use-notice.js:32:11 |
| DOM-00666 | L4 | div / 我知道了 | div.notice-actions | first-use-notice / show | public/first-use-notice.js:35:7 |
| DOM-00668 | L1 | p / 仅搜索已加载的聊天记录 | p.search-empty | global/shared / current.paint | public/history-search.js:43:84 |
| DOM-00670 | L1 | p / 正在查找… | p.search-empty | global/shared / current.paint | public/history-search.js:45:39 |
| DOM-00673 | L1 | div /  | div.pipi-skeleton.pipi-skeleton-conversation | boot/global / <top-level> | public/index.html:86:9 |
| DOM-00674 | L1 | div /  | div.pipi-skeleton.pipi-skeleton-conversation | boot/global / <top-level> | public/index.html:87:9 |
| DOM-00675 | L1 | div /  | div.pipi-skeleton.pipi-skeleton-conversation | boot/global / <top-level> | public/index.html:88:9 |
| DOM-00676 | L1 | div /  | div.pipi-skeleton.pipi-skeleton-conversation | boot/global / <top-level> | public/index.html:89:9 |
| DOM-00677 | L1 | div /  | div.pipi-skeleton.pipi-skeleton-conversation | boot/global / <top-level> | public/index.html:90:9 |
| DOM-00697 | L3 | section / 基础资料 | section.lb-profile-card.pt-profile | role-config:basic / render | public/life-basic.js:69:13 |
| DOM-00698 | L3 | div / 基础资料 | div.lb-card-fields | role-config:basic / render | public/life-basic.js:69:81 |
| DOM-00699 | L3 | section / 基础资料 | section.pt-settings-group.pt-basics | role-config:basic / render | public/life-basic.js:70:7 |
| DOM-00700 | L3 | h3 / 基础资料 | h3.pt-group-title | role-config:basic / render | public/life-basic.js:70:52 |
| DOM-00701 | L3 | div / {动态}{动态}{动态} | div.lb-card-head | role-config:basic / render | public/life-basic.js:70:88 |
| DOM-00705 | L3 | section / 语音与天气 | section.pt-settings-group.pt-friend-voice | role-config:basic / render | public/life-basic.js:74:7 |
| DOM-00706 | L3 | h3 / 语音与天气 | h3.pt-group-title | role-config:basic / render | public/life-basic.js:74:58 |
| DOM-00707 | L3 | section / 签名与拍一拍 | section.pt-settings-group | role-config:basic / render | public/life-basic.js:75:7 |
| DOM-00708 | L3 | h3 / 签名与拍一拍 | h3.pt-group-title | role-config:basic / render | public/life-basic.js:75:42 |
| DOM-00709 | L3 | header / {动态} | header.life-crop-header | profile, role-config / pick | public/life-crop.js:81:7 |
| DOM-00711 | L3 | footer / {动态}{动态} | footer.life-crop-footer | profile, role-config / pick | public/life-crop.js:88:7 |
| DOM-00725 | L3 | section / 日程与穿搭{动态} | section.life-card | role-config, life-workbench / scheduleCard | public/life-ui.js:99:13 |
| DOM-00726 | L3 | div / 日程与穿搭{动态} | div.life-field.life-check.life-card-heading | role-config, life-workbench / scheduleCard | public/life-ui.js:100:7 |
| DOM-00728 | L3 | section / 衣柜 {动态}套 | section.life-card.life-wardrobe | role-config, life-workbench / wardrobeCard | public/life-ui.js:117:13 |
| DOM-00734 | L3 | nav / 上页 | nav.life-wardrobe-pager | role-config, life-workbench / wardrobeCard | public/life-ui.js:128:20 |
| DOM-00738 | L3 | article / {动态} | article.life-wardrobe-item | role-config, life-workbench / wardrobeCard | public/life-ui.js:135:9 |
| DOM-00742 | L3 | p / {动态} | p.life-wardrobe-empty | role-config, life-workbench / wardrobeCard | public/life-ui.js:144:40 |
| DOM-00748 | L3 | section / 主动信息{动态} | section.life-card | role-config, life-workbench / interactionCard | public/life-ui.js:237:13 |
| DOM-00749 | L3 | div / 主动信息{动态} | div.life-field.life-check.life-card-heading | role-config, life-workbench / interactionCard | public/life-ui.js:238:7 |
| DOM-00751 | L3 | fieldset / 跟随日程 | fieldset.life-outreach-modes | role-config, life-workbench / interactionCard | public/life-ui.js:242:7 |
| DOM-00754 | L3 | p / 参考消息填 0 不带入聊天原文。人设、摘要和长期记忆仍按设置使用。 | p.section-note | role-config, life-workbench / interactionCard | public/life-ui.js:252:74 |
| DOM-00755 | L3 | nav / 上页 | nav.life-memory-pager.life-album-pager | role-config, life-workbench / albumPager | public/life-ui.js:263:21 |
| DOM-00761 | L3 | p / 还没有照片 | p.life-photo-empty | role-config, life-workbench / photoCard | public/life-ui.js:298:43 |
| DOM-00762 | L3 | section / 生图权限 | section.life-card.life-photo-permissions | role-config, life-workbench / photoCard | public/life-ui.js:299:13 |
| DOM-00764 | L3 | section / 相册{动态} | section.life-card.life-album | role-config, life-workbench / photoCard | public/life-ui.js:304:7 |
| DOM-00766 | L3 | p / {动态}重试 | p.life-photo-empty | role-config, life-workbench / photoCard | public/life-ui.js:310:26 |
| DOM-00768 | L3 | p / 正在读取相册… | p.life-photo-empty | role-config, life-workbench / photoCard | public/life-ui.js:310:166 |
| DOM-00774 | L3 | section / 自动发圈{动态} | section.life-card.life-moment-settings | role-config, life-workbench / momentsCard | public/life-ui.js:413:13 |
| DOM-00775 | L3 | div / 自动发圈{动态} | div.life-field.life-check.life-card-heading | role-config, life-workbench / momentsCard | public/life-ui.js:414:7 |
| DOM-00779 | L3 | section / 朋友圈日常{动态} | section.life-card.life-moment-feed | role-config, life-workbench / momentsCard | public/life-ui.js:428:5 |
| DOM-00781 | L3 | section / {动态}{动态}条 | section.life-moment-day | role-config, life-workbench / momentsCard | public/life-ui.js:434:52 |
| DOM-00786 | L3 | article / {动态} {动态} | article.life-feed | role-config, life-workbench / momentsCard | public/life-ui.js:450:17 |
| DOM-00787 | L3 | p / {动态}重试 | p.life-moment-empty | role-config, life-workbench / momentsCard | public/life-ui.js:462:25 |
| DOM-00789 | L3 | p / 正在读取朋友圈… | p.life-moment-empty | role-config, life-workbench / momentsCard | public/life-ui.js:463:16 |
| DOM-00790 | L3 | p / 当前好友的朋友圈不可见 | p.life-moment-empty | role-config, life-workbench / momentsCard | public/life-ui.js:464:28 |
| DOM-00791 | L3 | p / 还没有发布朋友圈 | p.life-moment-empty | role-config, life-workbench / momentsCard | public/life-ui.js:465:26 |
| DOM-00792 | L3 | header / {动态} | header.topbar | role-config, life-workbench / render | public/life-ui.js:475:22 |
| DOM-00796 | L3 | nav / {动态}{动态} | nav.model-ui.life-navigation.pt-category-group | role-config, life-workbench / render | public/life-ui.js:485:25 |
| DOM-00798 | L3 | header / {动态} | header.topbar | role-config, life-workbench / render | public/life-ui.js:491:13 |
| DOM-00803 | L3 | footer / {动态} | footer.pt-settings-save | role-config, life-workbench / render | public/life-ui.js:495:179 |
| DOM-00814 | L3 | nav / {动态}{动态}/ {动态}页 | nav.model-pagination | engine-home, providers / pageOf | public/model-settings.js:273:76 |
| DOM-00816 | L3 | div / {动态} | div.model-list | engine-home, providers / rows | public/model-settings.js:286:145 |
| DOM-00818 | L3 | div / {动态} | div.empty-state | engine-home, providers / rows | public/model-settings.js:295:19 |
| DOM-00819 | L3 | div / {动态} | div.model-list | engine-home, providers / rows | public/model-settings.js:296:137 |
| DOM-00821 | L3 | div / {动态} | div.empty-state | engine-home, providers / rows | public/model-settings.js:296:550 |
| DOM-00828 | L3 | section / {动态}E | section.source-card | engine-home, providers / sourceCard | public/model-settings.js:347:13 |
| DOM-00831 | L3 | form / 配置 | form.inline-provider-form | engine-home, providers / sourceCard | public/model-settings.js:349:15 |
| DOM-00832 | L3 | fieldset / 配置 | fieldset.inline-provider-fields | engine-home, providers / sourceCard | public/model-settings.js:349:121 |
| DOM-00843 | L3 | section / {动态} | section.repo-pool | engine-home, providers / overview | public/model-settings.js:449:7 |
| DOM-00844 | L3 | div / 在渠道中添加并启用模型后，会显示在这里。 | div.empty-state | engine-home, providers / overview | public/model-settings.js:453:21 |
| DOM-00846 | L3 | section / {动态} | section.model-source-group | engine-home, providers / groupBody | public/model-settings.js:461:7 |
| DOM-00847 | L3 | div / 当前分组还没有渠道 | div.empty-state | engine-home, providers / groupBody | public/model-settings.js:461:104 |
| DOM-00850 | L3 | header / {动态} | header.topbar | engine-home, providers / render | public/model-settings.js:467:13 |
| DOM-00853 | L3 | nav / {动态} | nav.repo-tabs | engine-home, providers / render | public/model-settings.js:471:9 |
| DOM-00856 | L3 | p / 未找到匹配的服务商 | p.provider-empty.small-note | engine-home, providers / chooseProvider | public/model-settings.js:580:23 |
| DOM-00858 | L3 | div / {动态} | div.model-test-panel | engine-home, providers / testCardModel | public/model-settings.js:647:19 |
| DOM-00863 | L3 | form / {动态} | #caption-preferences-form | engine-home, providers / renderCaptionPrompt | public/model-settings.js:1213:13 |
| DOM-00870 | L3 | p / 默认模型 | #model-chat-heading | engine-home, providers / renderPreferences | public/model-settings.js:1269:7 |
| DOM-00871 | L3 | section / {动态} {动态} {动态} {动态} {动态} {动态} {动态} {动态} | section.mh-group.model-preference-group | engine-home, providers / renderPreferences | public/model-settings.js:1270:7 |
| DOM-00873 | L3 | p / 记忆与检索 | #model-retrieval-heading | engine-home, providers / renderPreferences | public/model-settings.js:1281:7 |
| DOM-00874 | L3 | section / {动态} {动态} {动态} | section.mh-group | engine-home, providers / renderPreferences | public/model-settings.js:1282:7 |
| DOM-00875 | L3 | p / 对话策略 | #model-context-heading | engine-home, providers / renderPreferences | public/model-settings.js:1287:7 |
| DOM-00876 | L3 | section / 长对话整理策略 | section.mh-group | engine-home, providers / renderPreferences | public/model-settings.js:1288:7 |
| DOM-00890 | L3 | span / {动态} | span.relay-group-state | engine-home, providers / editRelay | public/model-settings.js:1454:25 |
| DOM-00891 | L3 | div / {动态} | div.relay-key-group | engine-home, providers / editRelay | public/model-settings.js:1455:15 |
| DOM-00892 | L3 | div / {动态} | div.relay-group-head | engine-home, providers / editRelay | public/model-settings.js:1455:44 |
| DOM-00893 | L3 | span / {动态} | span.relay-group-badge | engine-home, providers / editRelay | public/model-settings.js:1455:74 |
| DOM-00895 | L3 | div /  | div.relay-purpose-list | engine-home, providers / editRelay | public/model-settings.js:1455:404 |
| DOM-00898 | L3 | header / {动态} | header.topbar | role-personas, role-persona-detail / heading | public/personas.js:15:36 |
| DOM-00904 | L3 | svg /  | svg.rp-market-empty-icon | role-personas, role-persona-detail / <top-level> | public/personas.js:20:25 |
| DOM-00907 | L3 | div / 正在加载设定市场… | div.rp-market-empty | role-personas, role-persona-detail / renderMarketBody | public/personas.js:29:15 |
| DOM-00909 | L3 | div / {动态}加载失败 | div.rp-market-empty | role-personas, role-persona-detail / renderMarketBody | public/personas.js:32:15 |
| DOM-00910 | L3 | div / {动态} | div.rp-market-empty-actions | role-personas, role-persona-detail / renderMarketBody | public/personas.js:32:101 |
| DOM-00911 | L3 | div / {动态}{动态} | div.rp-market-empty | role-personas, role-persona-detail / renderMarketBody | public/personas.js:36:15 |
| DOM-00912 | L3 | div / {动态} | div.rp-market-empty-actions | role-personas, role-persona-detail / renderMarketBody | public/personas.js:36:202 |
| DOM-00914 | L3 | article / {动态} | article.rp-market-card | role-personas, role-persona-detail / renderMarketBody | public/personas.js:50:15 |
| DOM-00916 | L3 | div / {动态} | div.rp-market-card-body | role-personas, role-persona-detail / renderMarketBody | public/personas.js:50:132 |
| DOM-00917 | L3 | div / {动态} | div.rp-market-card-head | role-personas, role-persona-detail / renderMarketBody | public/personas.js:50:165 |
| DOM-00918 | L3 | div / {动态} | div.rp-market-card-title | role-personas, role-persona-detail / renderMarketBody | public/personas.js:50:198 |
| DOM-00920 | L3 | div / {动态} | div.rp-market-list | role-personas, role-persona-detail / renderMarketBody | public/personas.js:52:24 |
| DOM-00921 | L3 | div / 该分类下暂无设定 | div.rp-market-empty | role-personas, role-persona-detail / renderMarketBody | public/personas.js:52:66 |
| DOM-00924 | L3 | span / {动态} | span.rp-card-top | role-personas, role-persona-detail / builtinCard | public/personas.js:63:18 |
| DOM-00926 | L3 | span / {动态}内置 | span.rp-card-intro | role-personas, role-persona-detail / builtinCard | public/personas.js:64:7 |
| DOM-00928 | L3 | span / {动态} | span.rp-card-bottom | role-personas, role-persona-detail / builtinCard | public/personas.js:66:19 |
| DOM-00929 | L3 | article / {动态} {动态} | article.rp-market-card.rp-builtin | role-personas, role-persona-detail / builtinCard | public/personas.js:68:13 |
| DOM-00932 | L3 | section /  | section.rp-hero | role-personas, role-persona-detail / builtinDetail | public/personas.js:82:7 |
| DOM-00933 | L3 | h3 / 核心人设 | h3.rp-group-label | role-personas, role-persona-detail / builtinDetail | public/personas.js:84:7 |
| DOM-00934 | L3 | section /  | section.rp-group | role-personas, role-persona-detail / builtinDetail | public/personas.js:85:7 |
| DOM-00935 | L3 | h3 / 脸部参考图 / 3 | h3.rp-group-label | role-personas, role-persona-detail / builtinDetail | public/personas.js:87:7 |
| DOM-00936 | L3 | section /  | section.rp-group | role-personas, role-persona-detail / builtinDetail | public/personas.js:88:7 |
| DOM-00937 | L3 | footer /  | footer.rp-footer.rp-preview-footer | role-personas, role-persona-detail / builtinDetail | public/personas.js:89:13 |
| DOM-00941 | L3 | section / {动态} {动态} | section.rp-hero | role-personas, role-persona-detail / renderDetail | public/personas.js:214:17 |
| DOM-00944 | L3 | h3 / {动态} | h3.rp-group-label | role-personas, role-persona-detail / group | public/personas.js:225:32 |
| DOM-00945 | L3 | section / {动态} | section.rp-group | role-personas, role-persona-detail / group | public/personas.js:225:72 |
| DOM-00947 | L3 | span / ＋ | span.rp-empty-slot | role-personas, role-persona-detail / renderDetail | public/personas.js:240:14 |
| DOM-00949 | L3 | footer /  | footer.rp-footer | role-personas, role-persona-detail / renderDetail | public/personas.js:251:7 |
| DOM-00956 | L3 | div /  | div.rp-city-card | role-personas, role-persona-detail / draw | public/personas.js:388:28 |
| DOM-00958 | L3 | div / {动态} | div.rp-city-card | role-personas, role-persona-detail / draw | public/personas.js:397:76 |
| DOM-00962 | L3 | div /  | div.rp-voice-list | role-personas, role-persona-detail / chooseVoice | public/personas.js:434:9 |
| DOM-00990 | L3 | div / {动态}{动态} | div.rp-quick-list | role-personas, role-persona-detail / pickForFriend | public/personas.js:824:34 |
| DOM-00992 | L3 | article / {动态} | article.rp-card | role-personas, role-persona-detail / renderResults | public/personas.js:910:15 |
| DOM-00993 | L3 | span / {动态} | span.rp-card-top | role-personas, role-persona-detail / renderResults | public/personas.js:911:19 |
| DOM-00995 | L3 | span / {动态} | span.rp-card-intro | role-personas, role-persona-detail / renderResults | public/personas.js:911:98 |
| DOM-00996 | L3 | div / {动态}形象参考 {动态}/6 | div.rp-card-bottom | role-personas, role-persona-detail / renderResults | public/personas.js:912:9 |
| DOM-00998 | L3 | div / {动态} | div.rp-cards | role-personas, role-persona-detail / renderResults | public/personas.js:916:710 |
| DOM-00999 | L3 | div / {动态} | div.empty.ui-empty | role-personas, role-persona-detail / renderResults | public/personas.js:916:763 |
| DOM-01020 | L3 | div / {动态} | div.rp-choice-list | role-personas, role-persona-detail / move | public/personas.js:1135:19 |
| DOM-01022 | L3 | div /  | div.rp-friend-list | role-personas, role-persona-detail / bindFriends | public/personas.js:1142:11 |
| DOM-01040 | L3 | p / 正在读取提醒总览… | p.reminder-empty | role-reminders, engine-module:scheduler / overviewRows | public/reminder-ui.js:29:34 |
| DOM-01041 | L3 | p / 暂无好友设置提醒 | p.reminder-empty | role-reminders, engine-module:scheduler / overviewRows | public/reminder-ui.js:30:41 |
| DOM-01043 | L3 | nav / 上页 | nav.model-pagination | role-reminders, engine-module:scheduler / overviewRows | public/reminder-ui.js:41:24 |
| DOM-01046 | L3 | h2 / 提醒总览 | h2.section-title.reminder-section-title | role-reminders, engine-module:scheduler / renderOverview | public/reminder-ui.js:46:13 |
| DOM-01047 | L3 | section / {动态} | section.section.reminder-group | role-reminders, engine-module:scheduler / renderOverview | public/reminder-ui.js:46:71 |
| DOM-01048 | L3 | article / {动态} | article.reminder-item | role-reminders, engine-module:scheduler / renderJob | public/reminder-ui.js:138:13 |
| DOM-01053 | L3 | nav / 上页 | nav.model-pagination | role-reminders, engine-module:scheduler / renderGroup | public/reminder-ui.js:150:28 |
| DOM-01056 | L3 | h2 / {动态} | h2.section-title.reminder-section-title | role-reminders, engine-module:scheduler / renderGroup | public/reminder-ui.js:151:13 |
| DOM-01057 | L3 | section / {动态}{动态} | section.section.reminder-group | role-reminders, engine-module:scheduler / renderGroup | public/reminder-ui.js:151:75 |
| DOM-01058 | L3 | p / {动态} | p.reminder-empty | role-reminders, engine-module:scheduler / renderGroup | public/reminder-ui.js:151:220 |
| DOM-01066 | L3 | fieldset / 重复方式 | fieldset.reminder-repeat | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:189:7 |
| DOM-01068 | L3 | fieldset / 星期 | fieldset.reminder-repeat | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:192:7 |
| DOM-01084 | L3 | section / {动态} | section.section.schedule-slots | role-config:schedule, role-schedule / slots | public/schedule-ui.js:55:25 |
| DOM-01086 | L3 | section / {动态}· {动态} | section.section | role-config:schedule, role-schedule / planBody | public/schedule-ui.js:57:22 |
| DOM-01087 | L3 | section / 昨日回顾 | section.section | role-config:schedule, role-schedule / planBody | public/schedule-ui.js:58:62 |
| DOM-01088 | L3 | section / 当天回顾 | section.section | role-config:schedule, role-schedule / planBody | public/schedule-ui.js:59:31 |
| DOM-01089 | L3 | section / {动态}{动态} | section.section | role-config:schedule, role-schedule / planBody | public/schedule-ui.js:62:50 |
| DOM-01090 | L3 | p / 当天穿搭 | p.section-title | role-config:schedule, role-schedule / planBody | public/schedule-ui.js:62:312 |
| DOM-01091 | L3 | section / {动态} | section.section | role-config:schedule, role-schedule / planBody | public/schedule-ui.js:62:345 |
| DOM-01092 | L3 | p / 调整记录与原因 | p.section-title | role-config:schedule, role-schedule / planBody | public/schedule-ui.js:62:610 |
| DOM-01093 | L3 | section / {动态} | section.section | role-config:schedule, role-schedule / planBody | public/schedule-ui.js:62:657 |
| DOM-01094 | L3 | div / {动态}{动态} | div.form-section | role-config:schedule, role-schedule / profileBody | public/schedule-ui.js:64:135 |
| DOM-01097 | L3 | form / {动态}{动态} | #schedule-profile | role-config:schedule, role-schedule / profileBody | public/schedule-ui.js:64:625 |
| DOM-01099 | L3 | div / {动态}{动态} | div.form-section | role-config:schedule, role-schedule / wardrobeBody | public/schedule-ui.js:65:36 |
| DOM-01100 | L3 | section / {动态} | section.section | role-config:schedule, role-schedule / wardrobeBody | public/schedule-ui.js:65:165 |
| DOM-01101 | L3 | section / {动态} | section.section | role-config:schedule, role-schedule / eventList | public/schedule-ui.js:67:53 |
| DOM-01102 | L3 | p / TA 的约定 | p.section-title | role-config:schedule, role-schedule / eventsBody | public/schedule-ui.js:68:34 |
| DOM-01103 | L3 | div / {动态} | div.form-section | role-config:schedule, role-schedule / eventsBody | public/schedule-ui.js:68:69 |
| DOM-01104 | L3 | p / 我的事项 | p.section-title | role-config:schedule, role-schedule / eventsBody | public/schedule-ui.js:68:169 |
| DOM-01105 | L3 | div / {动态} | div.form-section | role-config:schedule, role-schedule / eventsBody | public/schedule-ui.js:68:202 |
| DOM-01106 | L3 | p / 长期事件 | p.section-title | role-config:schedule, role-schedule / eventsBody | public/schedule-ui.js:68:305 |
| DOM-01107 | L3 | div / {动态}{动态} | div.form-section | role-config:schedule, role-schedule / eventsBody | public/schedule-ui.js:68:338 |
| DOM-01108 | L3 | form / {动态}{动态}{动态}{动态}{动态}{动态} | #schedule-settings | role-config:schedule, role-schedule / settingsBody | public/schedule-ui.js:69:59 |
| DOM-01112 | L3 | div / {动态}{动态}{动态} | div.form-section | role-config:schedule, role-schedule / render | public/schedule-ui.js:70:351 |
| DOM-01114 | L3 | form / {动态}查看日程 | #schedule-history | role-config:schedule, role-schedule / render | public/schedule-ui.js:70:815 |
| DOM-01116 | L3 | header / {动态} | header.topbar | role-config:schedule, role-schedule / render | public/schedule-ui.js:71:13 |
| DOM-01118 | L3 | div / {动态} | div.content.page-content.engine-content.schedule-panel | role-config:schedule, role-schedule / render | public/schedule-ui.js:71:269 |
| DOM-01123 | L3 | form / 取消 | form.schedule-wardrobe-form | role-config:schedule, role-schedule / openWardrobeModal | public/schedule-ui.js:75:23 |
| DOM-01124 | L3 | header / 取消 | header | role-config:schedule, role-schedule / openWardrobeModal | public/schedule-ui.js:75:60 |
| DOM-01128 | L3 | fieldset / 适用季节 | fieldset.schedule-seasons | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:90:235 |
| DOM-01134 | L3 | form / {动态}查看 | #life-schedule-history | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:182:20 |
| DOM-01136 | L3 | div / {动态}{动态}{动态}{动态}{动态} | div.schedule-panel.life-schedule-inline | role-config:schedule, role-schedule / renderInline | public/schedule-ui.js:183:13 |
| DOM-01141 | L3 | section / {动态} | section.life-archive-group | profile / renderProfile | public/schedule-ui.js:203:53 |
| DOM-01143 | L3 | section / 生活档案 | section.life-archive | profile / renderProfile | public/schedule-ui.js:208:13 |
| DOM-01149 | L4 | article /  | article.sticker-library-item | stickers, role-stickers / render | public/stickers.js:8:414 |
| DOM-01153 | L4 | div / 还没有表情 | div.ui-empty | stickers, role-stickers / render | public/stickers.js:8:928 |
| DOM-01165 | L3 | section / 聊天图片和语音 | section.pt-settings-group.storage-group | storage / render | public/storage-ui.js:29:7 |
| DOM-01166 | L3 | h3 / 聊天图片和语音 | h3.pt-group-title | storage / render | public/storage-ui.js:29:56 |
| DOM-01174 | L3 | section / 已用空间 | section.pt-settings-group.storage-group | storage / render | public/storage-ui.js:30:7 |
| DOM-01175 | L3 | h3 / 已用空间 | h3.pt-group-title | storage / render | public/storage-ui.js:30:56 |
| DOM-01178 | L3 | section / 这台手机的缓存 | section.pt-settings-group.storage-group.storage-native-cache | storage / render | public/storage-ui.js:31:28 |
| DOM-01179 | L3 | h3 / 这台手机的缓存 | h3.pt-group-title | storage / render | public/storage-ui.js:31:98 |
| DOM-01185 | L3 | section / 清理记录 | section.pt-settings-group.storage-group | storage / render | public/storage-ui.js:32:7 |
| DOM-01186 | L3 | h3 / 清理记录 | h3.pt-group-title | storage / render | public/storage-ui.js:32:56 |
| DOM-01187 | L3 | section / 旧图片和语音整理 | section.pt-settings-group.storage-group | storage / render | public/storage-ui.js:33:40 |
| DOM-01188 | L3 | h3 / 旧图片和语音整理 | h3.pt-group-title | storage / render | public/storage-ui.js:33:89 |
| DOM-01193 | L3 | details / 网页程序更新 | details.section | about, settings / markup | public/updates.js:50:13 |
| DOM-01203 | L4 | svg / {动态} | svg.usage-chart | engine-usage / chart | public/usage-ui.js:67:13 |
| DOM-01205 | L4 | section / {动态}{动态} | section.usage-card.usage-total-card | engine-usage / usageBody | public/usage-ui.js:159:7 |
| DOM-01207 | L4 | section / 用量趋势 | section.usage-card | engine-usage / usageBody | public/usage-ui.js:160:7 |
| DOM-01208 | L4 | div / 用量趋势 | div.usage-card-header | engine-usage / usageBody | public/usage-ui.js:160:35 |
| DOM-01209 | L4 | section / 模型用量 | section.usage-card | engine-usage / usageBody | public/usage-ui.js:161:7 |
| DOM-01210 | L4 | div / 模型用量 | div.usage-card-header | engine-usage / usageBody | public/usage-ui.js:161:35 |
| DOM-01213 | L4 | p / 这个时间范围还没有调用记录 | p.usage-empty | engine-usage / usageBody | public/usage-ui.js:161:437 |
| DOM-01215 | L4 | div / {动态} | div.usage-log-list | engine-usage / logRows | public/usage-ui.js:175:25 |
| DOM-01217 | L4 | p / {动态} | p.usage-empty | engine-usage / logRows | public/usage-ui.js:175:551 |
| DOM-01222 | L4 | header / {动态} | header.topbar | engine-usage / render | public/usage-ui.js:183:13 |
| DOM-01225 | L4 | nav / 用量 | nav.usage-tabs | engine-usage / render | public/usage-ui.js:183:375 |
| DOM-01229 | L4 | p / 更新失败：{动态}，当前显示上次成功结果。 | p.usage-empty | engine-usage / render | public/usage-ui.js:183:980 |
| DOM-01230 | L4 | p / {动态} | p.usage-empty | engine-usage / render | public/usage-ui.js:183:1151 |
| DOM-01232 | L4 | div / {动态} | div.usage-detail-card | engine-usage / showRecord | public/usage-ui.js:209:122 |
| DOM-01234 | L2 | div / 00:00 | div.vg-bubble | chat / buildSurface | public/voice-hold.js:19:9 |
| DOM-01247 | L3 | div / 正在加载音色仓库… | div.vw-card | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:114:15 |
| DOM-01248 | L3 | div / 正在加载音色仓库… | div.vw-empty-card | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:114:36 |
| DOM-01250 | L3 | div / 加载失败 | div.vw-card | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:117:15 |
| DOM-01251 | L3 | div / 加载失败 | div.vw-empty-card | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:117:36 |
| DOM-01252 | L3 | div / 重新加载 | div.vw-empty-actions | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:117:106 |
| DOM-01254 | L3 | div / 还没有保存音色 | div.vw-card | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:120:15 |
| DOM-01255 | L3 | div / 还没有保存音色 | div.vw-empty-card | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:120:36 |
| DOM-01256 | L3 | div / 添加音色 | div.vw-empty-actions | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:120:118 |
| DOM-01258 | L3 | div / 没有匹配的音色 | div.vw-card | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:133:15 |
| DOM-01259 | L3 | div / 没有匹配的音色 | div.vw-empty-card | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:133:36 |
| DOM-01260 | L3 | div /  | div.vw-group | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:168:15 |
| DOM-01261 | L3 | div / {动态}· {动态} | div.vw-group-label | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:169:15 |
| DOM-01262 | L3 | section /  | section.vw-card | voice-warehouse / renderListBodyHtml | public/voice-warehouse.js:170:15 |
| DOM-01269 | L3 | header / {动态} | header.topbar | voice-warehouse / render | public/voice-warehouse.js:206:13 |
| DOM-01276 | L3 | div / {动态} | #vw-groups | voice-warehouse / render | public/voice-warehouse.js:218:10 |
| DOM-01277 | L3 | div / 还没有发语音渠道 | div.vw-sheet-card.vw-sheet-empty | voice-warehouse / openAddSheet | public/voice-warehouse.js:408:24 |
| DOM-01280 | L3 | div / 1. 所属发语音渠道 | div.vw-sheet-card | voice-warehouse / openAddSheet | public/voice-warehouse.js:440:17 |
| DOM-01281 | L3 | div / 1. 所属发语音渠道 | div.vw-field-group | voice-warehouse / openAddSheet | public/voice-warehouse.js:441:10 |
| DOM-01283 | L3 | div / 2. 从渠道获取音色 | div.vw-field-group | voice-warehouse / openAddSheet | public/voice-warehouse.js:442:10 |
| DOM-01290 | L3 | div /  | #vw-add-fetched | voice-warehouse / openAddSheet | public/voice-warehouse.js:452:10 |
| DOM-01291 | L3 | div / 3. 音色 ID（必填） | div.vw-field-group | voice-warehouse / openAddSheet | public/voice-warehouse.js:454:10 |
| DOM-01293 | L3 | div / 4. 备注名称（选填） | div.vw-field-group | voice-warehouse / openAddSheet | public/voice-warehouse.js:455:10 |
| DOM-01298 | L3 | div /  | div.vw-fetched-skeleton | voice-warehouse / renderFetched | public/voice-warehouse.js:533:50 |
| DOM-01299 | L3 | span /  | span.vw-skeleton-line.is-main | voice-warehouse / renderFetched | public/voice-warehouse.js:533:102 |
| DOM-01300 | L3 | span /  | span.vw-skeleton-line.is-sub | voice-warehouse / renderFetched | public/voice-warehouse.js:533:148 |
| DOM-01301 | L3 | span /  | span.vw-skeleton-dot | voice-warehouse / renderFetched | public/voice-warehouse.js:533:193 |
| DOM-01305 | L3 | div / 所属发语音渠道 | div.vw-sheet-card | voice-warehouse / openEditSheet | public/voice-warehouse.js:828:17 |
| DOM-01306 | L3 | div / 所属发语音渠道 | div.vw-field-group | voice-warehouse / openEditSheet | public/voice-warehouse.js:829:10 |
| DOM-01308 | L3 | div / 音色 ID（必填） | div.vw-field-group | voice-warehouse / openEditSheet | public/voice-warehouse.js:830:10 |
| DOM-01310 | L3 | div / 备注名称（选填） | div.vw-field-group | voice-warehouse / openEditSheet | public/voice-warehouse.js:831:10 |
| DOM-01317 | L3 | div /  | div.wardrobe-import-list | role-config:wardrobe / open | public/wardrobe-import.js:64:5 |
| DOM-01318 | L3 | p / 先选择想放进衣柜的穿搭图片 | p.wardrobe-import-empty | role-config:wardrobe / open | public/wardrobe-import.js:65:5 |
| DOM-01320 | L3 | fieldset / 穿搭描述 | fieldset | role-config:wardrobe / addRow | public/wardrobe-import.js:117:11 |
| DOM-01329 | L3 | header / {动态} | header.topbar.wb-header | worldbooks, worldbook-detail / heading | public/worldbooks.js:29:38 |
| DOM-01331 | L3 | span / 世界书全局开关已关闭 | span.wb-tester-empty | worldbooks, worldbook-detail / diagnosticsHtml | public/worldbooks.js:105:29 |
| DOM-01334 | L3 | div / {动态}{动态} | div.wb-report-list | worldbooks, worldbook-detail / group | public/worldbooks.js:120:130 |
| DOM-01340 | L3 | section / {动态} | section.wb-tester | worldbooks, worldbook-detail / renderTesterBox | public/worldbooks.js:145:13 |
| DOM-01347 | L3 | div /  | div.wb-empty | worldbooks / renderShelf | public/worldbooks.js:168:9 |
| DOM-01348 | L3 | div /  | div.wb-empty-emblem | worldbooks / renderShelf | public/worldbooks.js:169:11 |
| DOM-01349 | L3 | article / {动态} | article.wb-card | worldbooks / renderShelf | public/worldbooks.js:200:15 |
| DOM-01350 | L3 | div / {动态} | div.wb-card-top | worldbooks / renderShelf | public/worldbooks.js:201:9 |
| DOM-01351 | L3 | button / {动态} | button.wb-card-main[data-wb-action="open-book"] | worldbooks / renderShelf | public/worldbooks.js:202:11 |
| DOM-01352 | L3 | h3 / {动态} | h3.wb-card-title | worldbooks / renderShelf | public/worldbooks.js:203:13 |
| DOM-01353 | L3 | p / {动态} | p.wb-card-desc | worldbooks / renderShelf | public/worldbooks.js:204:35 |
| DOM-01355 | L3 | button / {动态} | button.wb-card-tags[data-wb-action="open-book"] | worldbooks / renderShelf | public/worldbooks.js:208:9 |
| DOM-01356 | L3 | div / {动态} | div.wb-card-foot | worldbooks / renderShelf | public/worldbooks.js:209:9 |
| DOM-01357 | L3 | span / {动态} | span.wb-card-scope | worldbooks / renderShelf | public/worldbooks.js:210:11 |
| DOM-01358 | L3 | div / 进入词条 › | div.wb-card-actions | worldbooks / renderShelf | public/worldbooks.js:211:11 |
| DOM-01359 | L3 | button / 进入词条 › | button.wb-card-link[data-wb-action="open-book"] | worldbooks / renderShelf | public/worldbooks.js:212:13 |
| DOM-01360 | L3 | button / {动态} | button.wb-card-more[data-wb-action="book-menu"] | worldbooks / renderShelf | public/worldbooks.js:213:13 |
| DOM-01365 | L3 | div / {动态} | div.wb-cards | worldbooks / renderShelf | public/worldbooks.js:227:27 |
| DOM-01366 | L3 | div / 没有找到匹配的世界书或词条 | div.wb-search-empty | worldbooks / renderShelf | public/worldbooks.js:227:72 |
| DOM-01367 | L3 | div / 这本世界书已删除 | div.empty.ui-empty | worldbook-detail / renderBookDetail | public/worldbooks.js:233:75 |
| DOM-01370 | L3 | article / {动态}<strong | article.wb-entry-card | worldbook-detail / renderBookDetail | public/worldbooks.js:254:15 |
| DOM-01374 | L3 | section / <button type="button" class="wb-scope-pill" data-wb-action= | section.wb-detail-banner | worldbook-detail / renderBookDetail | public/worldbooks.js:270:7 |
| DOM-01383 | L3 | div / 当前分类下还没有词条 | div.wb-search-empty | worldbook-detail / renderBookDetail | public/worldbooks.js:292:14 |
| DOM-01384 | L3 | div / {动态} | div.wb-empty.wb-empty-compact | worldbook-detail / renderBookDetail | public/worldbooks.js:293:12 |
| DOM-01385 | L3 | div / {动态} | div.wb-empty-emblem | worldbook-detail / renderBookDetail | public/worldbooks.js:294:13 |
| DOM-01386 | L3 | button / ＋ 添加词条 | button.primary-btn.wb-empty-cta[data-wb-action="create-entry"] | worldbook-detail / renderBookDetail | public/worldbooks.js:296:13 |
| DOM-01427 | L2 | div / 搜索与这位朋友的聊天记录 | div.empty | chat, chat-search, global-search / bindHistorySearch | src/web/app/chat-actions.js:84:34 |
| DOM-01430 | L2 | div / 没有找到相关聊天记录 | div.empty | chat, chat-search, global-search / render | src/web/app/chat-actions.js:109:514 |
| DOM-01432 | L2 | article / {动态} | article.page-content.memory-source-detail | chat, chat-search, global-search / panel.onclick | src/web/app/chat-actions.js:142:43 |
| DOM-01433 | L2 | section / {动态} | section.memory-detail-card | chat, chat-search, global-search / panel.onclick | src/web/app/chat-actions.js:142:122 |
| DOM-01438 | L4 | section / {动态} | section.section | global-search / renderGlobalSearch | src/web/app/chat-actions.js:211:525 |
| DOM-01440 | L4 | section /  | section.section | global-search / renderGlobalSearch | src/web/app/chat-actions.js:211:771 |
| DOM-01441 | L4 | section /  | section.section | global-search / renderGlobalSearch | src/web/app/chat-actions.js:211:900 |
| DOM-01442 | L4 | p / 没有找到 | p.search-empty | global-search / renderGlobalSearch | src/web/app/chat-actions.js:211:976 |
| DOM-01443 | L4 | p / 搜索联系人、聊天记录、朋友圈、收藏和记忆 | p.search-empty | global-search / renderGlobalSearch | src/web/app/chat-actions.js:211:1034 |
| DOM-01446 | L2 | section / 搜索指定内容 | section.chat-search-filters | chat-search / renderChatSearch | src/web/app/chat-actions.js:215:397 |
| DOM-01459 | L2 | footer / 转发 | footer.message-selection-toolbar | chat, chat-search, global-search / renderMessageSelection | src/web/app/chat-actions.js:488:13 |
| DOM-01464 | L2 | section / 逐条转发 | section.section.forward-mode | chat, chat-search, global-search / forwardMessages | src/web/app/chat-actions.js:514:80 |
| DOM-01467 | L2 | section / {动态} | section.section.forward-recipients | chat, chat-search, global-search / forwardMessages | src/web/app/chat-actions.js:514:360 |
| DOM-01469 | L2 | article / {动态} | article.message-reader | chat, chat-search, global-search / readTextMessage | src/web/app/chat-actions.js:532:22 |
| DOM-01476 | L2 | div / {动态} | div.bubble-menu | chat, chat-search, global-search / messageMenu | src/web/app/chat-actions.js:734:67 |
| DOM-01485 | L2 | article / {动态} | article.forward-entry | chat, chat-search, global-search / renderForwardEntries | src/web/app/chat-actions.js:782:15 |
| DOM-01496 | L2 | section / {动态} | section.section.forward-recipients | chat, profile, stickers / forward.onclick | src/web/app/media-upload.js:385:72 |
| DOM-01506 | L3 | span / 早上好！这套皮肤的气泡质感怎么样？ | span.skin-sample-bubble | skins / renderSkins | src/web/app/settings-pages.js:87:94 |
| DOM-01508 | L3 | span / 早呀，点下面就能切换或激活～ | span.skin-sample-bubble | skins / renderSkins | src/web/app/settings-pages.js:88:103 |
| DOM-01510 | L3 | span / 随时可以试穿对比效果 | span.skin-sample-bubble | skins / renderSkins | src/web/app/settings-pages.js:89:94 |
| DOM-01511 | L3 | section / <button type="button" role="tab" aria-selected=" " class="skin-dock-tab | section.skin-dock | skins / renderSkins | src/web/app/settings-pages.js:97:7 |
| DOM-01519 | L3 | section /  | section.status-current | status / renderStatus | src/web/app/settings-pages.js:220:86 |
| DOM-01524 | L3 | section /  | section.section | status / renderStatus | src/web/app/settings-pages.js:220:460 |
| DOM-01526 | L3 | section /  | section.section | status-history / renderStatusHistory | src/web/app/settings-pages.js:224:74 |
| DOM-01529 | L3 | div / 暂无历史状态 | div.empty | status-history / renderStatusHistory | src/web/app/settings-pages.js:224:604 |
| DOM-01530 | L3 | div / {动态} | div.status-editor-surface | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:13 |
| DOM-01531 | L3 | header / {动态} | header.status-editor-header | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:80 |
| DOM-01534 | L3 | form / {动态}{动态} | #status-form | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:298 |
| DOM-01541 | L3 | footer / 24小时内有效 仅在这部屁屁机中展示 | footer.status-editor-footer | status-editor / renderStatusEditor | src/web/app/settings-pages.js:229:932 |
| DOM-01544 | L3 | div / {动态} | div.status-picker-surface | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:13 |
| DOM-01545 | L3 | header / {动态} | header.status-picker-header | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:48 |
| DOM-01549 | L3 | section / {动态} | section.status-group | status-picker / renderStatusPicker | src/web/app/settings-pages.js:232:359 |
| DOM-01552 | L3 | section /  | section.android-keepalive-card | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:273:147 |
| DOM-01559 | L3 | section / 接收新消息通知 | section.android-keepalive-card | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:290:37 |
| DOM-01568 | L3 | section / 打开应用时 | section.android-keepalive-card | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:298:8 |
| DOM-01570 | L3 | details / 后台运行设置与提醒测试 | details.android-keepalive-card.keepalive-help | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:300:17 |
| DOM-01572 | L3 | section / 通知显示消息详情 | section.android-keepalive-card | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:309:20 |
| DOM-01575 | L3 | section / 开启苹果手机锁屏提醒只需 3 步 | section.android-keepalive-card.web-notify-guide-card | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:360:76 |
| DOM-01582 | L3 | section / 接收新消息通知 | section.section | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:384:20 |
| DOM-01585 | L3 | section / 通知显示消息详情 | section.section | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:385:20 |
| DOM-01588 | L3 | details / 收不到提醒？排查与测试 | details.section.keepalive-help | web-notifications / renderWebNotifications | src/web/app/settings-pages.js:386:17 |
| DOM-01591 | L3 | p / {动态} | p.settings-group-label | settings, web-notifications / group | src/web/app/settings-pages.js:453:32 |
| DOM-01592 | L3 | section / {动态} | section.section.ui-group | settings, web-notifications / group | src/web/app/settings-pages.js:453:76 |
| DOM-01594 | L3 | section / 退出登录 | section.section | settings, web-notifications / renderSettings | src/web/app/settings-pages.js:455:710 |
| DOM-01596 | L3 | section /  | section.section | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:460:101 |
| DOM-01597 | L3 | div / 联系人不存在 | div.empty | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:461:110 |
| DOM-01598 | L3 | section /  | section.section | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:461:212 |
| DOM-01599 | L3 | p / 朋友权限 | p.section-title | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:461:469 |
| DOM-01600 | L3 | section /  | section.section | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:461:502 |
| DOM-01601 | L3 | section /  | section.section.contact-more-info | contact-more / renderContactMore | src/web/app/settings-pages.js:462:138 |
| DOM-01604 | L3 | section / {动态}{动态} | section.section | contact-settings / friendConfigSection | src/web/app/settings-pages.js:481:13 |
| DOM-01605 | L3 | section /  | section.section | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:331 |
| DOM-01606 | L3 | section /  | section.section | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:576 |
| DOM-01607 | L3 | section / 删除角色 | section.section | role-config / renderRoleConfig | src/web/app/settings-pages.js:483:1040 |
| DOM-01609 | L3 | section /  | section.section | contact-settings / renderContactSettings | src/web/app/settings-pages.js:484:162 |
| DOM-01610 | L3 | section /  | section.section | contact-settings / renderContactSettings | src/web/app/settings-pages.js:484:419 |
| DOM-01611 | L3 | section / 删除联系人 | section.section | contact-settings / renderContactSettings | src/web/app/settings-pages.js:484:517 |
| DOM-01613 | L3 | div / 联系人不存在 | div.empty | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:486:79 |
| DOM-01614 | L3 | p / 设置朋友权限 | p.section-title | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:74 |
| DOM-01615 | L3 | section /  | section.section | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:109 |
| DOM-01617 | L3 | p / 朋友圈 | p.section-title | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:258 |
| DOM-01618 | L3 | section /  | section.section | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:290 |
| DOM-01619 | L3 | section /  | section.section | contact-permissions / renderContactPermissions | src/web/app/settings-pages.js:488:497 |
| DOM-01621 | L3 | section /  | section.section | blacklist / renderBlacklist | src/web/app/settings-pages.js:492:76 |
| DOM-01623 | L3 | div / 暂无黑名单联系人 | div.empty.ui-empty | blacklist / renderBlacklist | src/web/app/settings-pages.js:492:339 |
| DOM-01625 | L3 | section / 头像 | section.section | profile / renderProfile | src/web/app/settings-pages.js:495:105 |
| DOM-01627 | L3 | section /  | section.section | profile-more / renderProfileMore | src/web/app/settings-pages.js:497:132 |
| DOM-01636 | L3 | section / 安卓 App 更新 | section.section | about / renderAbout | src/web/app/settings-pages.js:616:10 |
| DOM-01639 | L3 | section / 连接诊断 | section.section.about-updates | about / renderAbout | src/web/app/settings-pages.js:629:7 |
| DOM-01641 | L3 | section / 使用说明 | section.section | about / renderAbout | src/web/app/settings-pages.js:631:7 |
| DOM-01642 | L3 | section /  | section.section.about-links | about / renderAbout | src/web/app/settings-pages.js:639:7 |
| DOM-01643 | L3 | footer / © 2026 Pipi Phone contributors · AGPL-3.0-only · 不提供担保 · 随包许可 | footer.about-legal | about / renderAbout | src/web/app/settings-pages.js:642:7 |
| DOM-01648 | L3 | section /  | section.section | backup / renderBackup | src/web/app/settings-pages.js:654:198 |
| DOM-01659 | L3 | section / {动态} | section.section.gender-picker | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfileGender | src/web/app/settings-pages.js:780:20 |
| DOM-01688 | L3 | fieldset / 刷新音色 | #role-voice-controls | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:890:264 |
| DOM-01705 | L2 | section / 语音转文字 · 可修改错别字 | section.modal-sheet.voice-confirm-card | chat / openVoiceConfirm | src/web/app/voice-session.js:298:74 |
| DOM-01707 | L2 | div /  | div.pipi-skeleton | chat / openVoiceConfirm | src/web/app/voice-session.js:298:330 |
| DOM-01708 | L2 | div /  | div.pipi-skeleton | chat / openVoiceConfirm | src/web/app/voice-session.js:298:363 |

## 代码创建 DOM 与运行期 class 赋值补充

这些位置补足 template 之外的 DOM 构造和状态类；对照原函数确认追加到哪个父节点、是否是用户可见节点。

| ID | 级别 | 类型 | 表达式 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- | --- | --- |
| CLS-00001 | L3 | class-assignment | document.querySelector('#overlay > .page-editor').classList.add('model-sheet') | account-security / password | public/account-ui.js:20:55 |
| CRT-00001 | L4 | dom-construction | document.createElement(tag) | /__android/settings / element | public/android-page.js:687:20 |
| CLS-00002 | L4 | class-assignment | node.className = className | /__android/settings / element | public/android-page.js:688:7 |
| CLS-00003 | L4 | class-assignment | button.dataset.wallpaperTone = 'dark' | /__android/settings / syncTone | public/android-page.js:704:84 |
| CLS-00004 | L4 | class-assignment | button.dataset.friendCount = String(items.length) | /__android/settings / update | public/android-page.js:742:9 |
| CLS-00005 | L4 | class-assignment | button.dataset.roleId = role.id | /__android/settings / update | public/android-page.js:749:9 |
| CLS-00006 | L4 | class-assignment | preview.dataset.count = count+'条' | /__android/settings / update | public/android-page.js:753:24 |
| CLS-00007 | L4 | class-assignment | button.classList.add('android-notice-leaving') | /__android/settings / dismissButton | public/android-page.js:772:7 |
| CLS-00008 | L4 | class-assignment | button.classList.add('android-notice-landed') | /__android/settings / button.onpointerdown | public/android-page.js:787:7 |
| CLS-00009 | L4 | class-assignment | button.classList.add('android-notice-dragging') | /__android/settings / button.onpointerdown | public/android-page.js:789:7 |
| CRT-00002 | L4 | dom-construction | document.createElement('div') | /__android/settings / syncIosInstallBanner | public/android-page.js:927:14 |
| CLS-00010 | L4 | class-assignment | banner.className='ios-a2hs-banner' | /__android/settings / syncIosInstallBanner | public/android-page.js:928:7 |
| CRT-00003 | L4 | dom-construction | document.createElement('div') | /__android/settings / syncIosInstallBanner | public/android-page.js:934:16 |
| CLS-00011 | L4 | class-assignment | body.className='ios-a2hs-copy' | /__android/settings / syncIosInstallBanner | public/android-page.js:934:46 |
| CRT-00004 | L4 | dom-construction | document.createElement('strong') | /__android/settings / syncIosInstallBanner | public/android-page.js:935:17 |
| CRT-00005 | L4 | dom-construction | document.createElement('span') | /__android/settings / syncIosInstallBanner | public/android-page.js:936:16 |
| CRT-00006 | L4 | dom-construction | document.createElement('div') | /__android/settings / syncIosInstallBanner | public/android-page.js:938:19 |
| CLS-00012 | L4 | class-assignment | actions.className='ios-a2hs-actions' | /__android/settings / syncIosInstallBanner | public/android-page.js:938:49 |
| CRT-00007 | L4 | dom-construction | document.createElement('button') | /__android/settings / syncIosInstallBanner | public/android-page.js:946:20 |
| CLS-00013 | L4 | class-assignment | enable.className='ios-a2hs-guide' | /__android/settings / syncIosInstallBanner | public/android-page.js:946:74 |
| CRT-00008 | L4 | dom-construction | document.createElement('button') | /__android/settings / syncIosInstallBanner | public/android-page.js:958:22 |
| CLS-00014 | L4 | class-assignment | guideBtn.className='ios-a2hs-guide' | /__android/settings / syncIosInstallBanner | public/android-page.js:958:78 |
| CRT-00009 | L4 | dom-construction | document.createElement('button') | /__android/settings / syncIosInstallBanner | public/android-page.js:962:20 |
| CLS-00015 | L4 | class-assignment | closeBtn.className='ios-a2hs-close' | /__android/settings / syncIosInstallBanner | public/android-page.js:962:76 |
| CLS-00016 | L4 | class-assignment | document.documentElement.dataset.pipiAndroid = 'true' | /__android/settings / <top-level> | public/android-page.js:973:15 |
| CLS-00017 | L1 | class-assignment | document.documentElement.dataset.legacySkinLayout='true' | global/shared / <top-level> | public/app.js:10:24 |
| CLS-00018 | L1 | class-assignment | img.dataset.thumbnailBound='true' | auth / paintAvatars | public/app.js:267:54 |
| CLS-00019 | L1 | class-assignment | toastEl.classList.toggle('toast-success', icon === 'success') | auth / toast | public/app.js:305:5 |
| CLS-00020 | L1 | class-assignment | toastEl.classList.toggle('toast-error', icon === 'error') | auth / toast | public/app.js:306:5 |
| CLS-00021 | L1 | class-assignment | toastEl.classList.toggle('toast-subtle', subtle) | auth / toast | public/app.js:307:5 |
| CLS-00022 | L1 | class-assignment | toastEl.classList.add('visible') | auth / toast | public/app.js:313:5 |
| CLS-00023 | L1 | class-assignment | view.querySelector(':scope > .topbar h2')?.classList.toggle('is-typing',typing) | global/shared / paintChatProgress | public/app.js:411:5 |
| CLS-00024 | L1 | class-assignment | button.querySelector('.native-switch').classList.toggle('on',on) | auth / paint | public/app.js:666:7 |
| CLS-00025 | L1 | class-assignment | sheet.classList.add('dialog-exiting') | auth / animateExit | public/app.js:768:32 |
| CLS-00026 | L1 | class-assignment | row.classList.toggle('is-selected',Boolean(row.querySelector('input:checked'))) | auth / syncChoiceStates | public/app.js:889:114 |
| CLS-00027 | L1 | class-assignment | node.classList.toggle('is-empty',!node.textContent.trim()\|\|emptySettingsValues.has(node.textContent.trim())) | auth / syncChoiceStates | public/app.js:890:130 |
| CLS-00028 | L1 | class-assignment | value.classList.toggle('waterdrop-empty-value',['未填写','未设置','未配置'].includes(value.textContent.trim())) | auth / syncChoiceStates | public/app.js:891:61 |
| CLS-00029 | L1 | class-assignment | overlay.classList.toggle('pt-settings-overlay',settings) | auth / syncOverlayState | public/app.js:895:5 |
| CLS-00030 | L1 | class-assignment | sheet.classList.toggle('pt-settings-sheet',settings&&!sheet.classList.contains('rp-writer')&&!sheet.classList.contains('pat-page')) | auth / syncOverlayState | public/app.js:897:7 |
| CLS-00031 | L1 | class-assignment | sheet.classList.add('repo-sheet') | auth / syncOverlayState | public/app.js:900:180 |
| CLS-00032 | L1 | class-assignment | overlay.classList.toggle(flag,Boolean(overlay.querySelector(':scope > '+selector))) | auth / syncOverlayState | public/app.js:902:297 |
| CLS-00033 | L1 | class-assignment | view.classList.toggle('pt-settings-view',Boolean(root\|\|settingsRoutes.has(route.name))) | auth / bindViewPresentation | public/app.js:914:5 |
| CLS-00034 | L1 | class-assignment | view.classList.toggle('pt-basic-view',Boolean(root)) | auth / bindViewPresentation | public/app.js:915:5 |
| CLS-00035 | L1 | class-assignment | view.classList.toggle('pt-voice-view',Boolean(voice)) | auth / bindViewPresentation | public/app.js:915:58 |
| CLS-00036 | L1 | class-assignment | view.classList.toggle('has-own-album',ownAlbum) | auth / bindViewPresentation | public/app.js:917:5 |
| CLS-00037 | L1 | class-assignment | view.querySelector('.feature-content')?.classList.toggle('has-own-album',ownAlbum) | auth / bindViewPresentation | public/app.js:917:53 |
| CLS-00038 | L1 | class-assignment | view.querySelector('.content')?.classList.add('pt-config-content') | auth / bindViewPresentation | public/app.js:918:52 |
| CLS-00039 | L1 | class-assignment | node.classList?.add('page-restored') | auth / mountModalParent | public/app.js:1008:36 |
| CRT-00010 | L1 | dom-construction | document.createElement('div') | auth / mountModalParent | public/app.js:1009:20 |
| CLS-00040 | L1 | class-assignment | underlay.className=parent.restoreEditor?'modal-parent-underlay has-draft-editor':'modal-parent-underlay' | auth / mountModalParent | public/app.js:1010:5 |
| CLS-00041 | L1 | class-assignment | node.classList?.add('page-restored') | auth / restoreModalParent | public/app.js:1018:36 |
| CRT-00011 | L1 | dom-construction | document.createElement('input') | global/shared / pickFiles | public/app.js:1031:31 |
| CRT-00012 | L1 | dom-construction | document.createElement('dialog') | global/shared / openPickerSheet | public/app.js:1088:39 |
| CLS-00042 | L1 | class-assignment | dialog.className='modal-sheet pipi-picker-sheet pipi-picker-native' | global/shared / openPickerSheet | public/app.js:1089:7 |
| CLS-00043 | L1 | class-assignment | view.dataset.keepAliveDirty='true' | auth / confirmPageLeave | public/app.js:1201:7 |
| CLS-00044 | L1 | class-assignment | view.dataset.pageKey=JSON.stringify([route.name,id]) | global/shared / savedPersonaRoute | public/app.js:1441:5 |
| CLS-00045 | L1 | class-assignment | view.dataset.pageKey=JSON.stringify([route.name,route.arg]) | auth / refresh | public/app.js:1468:5 |
| CLS-00046 | L1 | class-assignment | el.dataset.shrinkKey=key | auth / shrinkWrapBubbles | public/app.js:1593:7 |
| CLS-00047 | L1 | class-assignment | list.dataset.readingRole=route.arg | auth / observeChatReading | public/app.js:1621:7 |
| CLS-00048 | L1 | class-assignment | list.dataset.pinned='false' | global/shared / restoreAndroidAnchor | public/app.js:1668:251 |
| CLS-00049 | L1 | class-assignment | list.dataset.scrollReady='true' | global/shared / restoreAndroidAnchor | public/app.js:1668:279 |
| CRT-00013 | L1 | dom-construction | document.createElement('span') | auth / renderView | public/app.js:1731:28 |
| CLS-00050 | L1 | class-assignment | badge.className='tab-dot' | auth / renderView | public/app.js:1731:59 |
| CLS-00051 | L1 | class-assignment | view.dataset.route = name | auth / renderView | public/app.js:1769:5 |
| CLS-00052 | L1 | class-assignment | view.dataset.renderedSkin = globalThis.document?.documentElement?.dataset?.skin \|\| '' | auth / renderView | public/app.js:1770:5 |
| CLS-00053 | L1 | class-assignment | view.dataset.contactsTerm=name==='contacts'?searchTerm:'' | auth / renderView | public/app.js:1771:5 |
| CLS-00054 | L1 | class-assignment | view.dataset.chatRole=name==='chat'?route.arg:'' | auth / renderView | public/app.js:1772:5 |
| CLS-00055 | L1 | class-assignment | view.dataset.statusActive=name==='me'&&typeof activeStatus==='function'?String(Boolean(activeStatus())):'' | auth / renderView | public/app.js:1773:5 |
| CLS-00056 | L1 | class-assignment | view.dataset.voiceCount=name==='me'?String(voiceWarehouseCount()\|\|0):'' | auth / renderView | public/app.js:1774:5 |
| CLS-00057 | L1 | class-assignment | view.dataset.route=route.name | auth / renderView | public/app.js:1792:61 |
| CLS-00058 | L1 | class-assignment | button.querySelector('.native-switch').classList.toggle('on',on) | auth / paintMainView | public/app.js:1819:11 |
| CLS-00059 | L1 | class-assignment | button.classList.toggle('active',next.classList.contains('active')) | auth / paintMainView | public/app.js:1833:9 |
| CLS-00060 | L1 | class-assignment | list.dataset.retainVisited='true' | global/shared / measureRows | public/app.js:1904:77 |
| CLS-00061 | L1 | class-assignment | row.querySelector('.conversation').classList.toggle('is-muted',Boolean(friend.muted)) | auth / bindChatFilters | public/app.js:1996:7 |
| CRT-00014 | L1 | dom-construction | document.createElement('template') | auth / patchChats | public/app.js:2147:24 |
| CLS-00062 | L1 | class-assignment | button.classList.toggle('pinned',Boolean(role.pinned)) | auth / patchChats | public/app.js:2150:107 |
| CLS-00063 | L1 | class-assignment | action.dataset.conv=nextAction.dataset.conv | auth / patchChats | public/app.js:2159:109 |
| CRT-00015 | L1 | dom-construction | document.createElement('template') | auth / patchChats | public/app.js:2166:74 |
| CRT-00016 | L1 | dom-construction | list.insertAdjacentHTML('beforeend',renderConversationGroup(pinned,'')) | auth / patchChats | public/app.js:2174:22 |
| CRT-00017 | L1 | dom-construction | document.createElement('template') | auth / patchChats | public/app.js:2182:26 |
| CRT-00018 | L1 | dom-construction | document.createElement('template') | auth / patchChats | public/app.js:2183:60 |
| CRT-00019 | L1 | dom-construction | document.createElement('a') | auth / exportChat | public/app.js:2279:18 |
| CLS-00064 | L1 | class-assignment | sheet.classList.add('model-sheet','chat-export-sheet') | auth / exportChat | public/app.js:2283:15 |
| CRT-00020 | L1 | dom-construction | document.createElement('template') | auth / patchChatRows | public/app.js:2460:22 |
| CRT-00021 | L1 | dom-construction | document.createElement('template') | auth / patchChatRows | public/app.js:2469:24 |
| CLS-00065 | L1 | class-assignment | fresh.classList.add('message-found') | auth / patchChatRows | public/app.js:2471:54 |
| CLS-00066 | L1 | class-assignment | backCount.classList.toggle('chat-back-count',Boolean(unread)) | auth / patchChatRows | public/app.js:2485:133 |
| CLS-00067 | L1 | class-assignment | list.dataset.pinned='true' | auth / patchChatRows | public/app.js:2488:37 |
| CLS-00068 | L1 | class-assignment | list.dataset.pinned='false' | auth / syncChatViewportHeight | public/app.js:2562:7 |
| CLS-00069 | L1 | class-assignment | input.parentElement.classList.toggle('compose-multiline',height>44) | auth / resizeComposeInput | public/app.js:2604:7 |
| CLS-00070 | L1 | class-assignment | trailing.dataset.mode=mode | auth / syncComposerControls | public/app.js:2622:156 |
| CLS-00071 | L1 | class-assignment | send.classList.toggle('has-draft',canSend) | auth / syncComposerControls | public/app.js:2624:39 |
| CRT-00022 | L1 | dom-construction | footer.querySelector('.dictation-status').insertAdjacentHTML('beforebegin',html) | auth / paintImagePreview | public/app.js:2647:14 |
| CRT-00023 | L1 | dom-construction | document.createElement('template') | auth / patchComposer | public/app.js:2701:20 |
| CLS-00072 | L1 | class-assignment | footer.classList.toggle('emoji-open',panel==='emoji') | auth / patchComposer | public/app.js:2703:5 |
| CLS-00073 | L1 | class-assignment | footer.classList.toggle('has-quote',next.classList.contains('has-quote')) | auth / patchComposer | public/app.js:2704:5 |
| CLS-00074 | L1 | class-assignment | anchor.list.dataset.pinned='true' | auth / updateComposer | public/app.js:2740:26 |
| CLS-00075 | L1 | class-assignment | target.classList.add('message-found') | auth / scrollChat | public/app.js:2818:11 |
| CLS-00076 | L1 | class-assignment | list.dataset.scrollReady='true' | auth / scrollChat | public/app.js:2826:7 |
| CLS-00077 | L1 | class-assignment | list.dataset.pinned=String(!messageId&&!chatScrolls.has(route.arg)) | auth / scrollChat | public/app.js:2826:39 |
| CLS-00078 | L1 | class-assignment | rail.classList.toggle('index-scrollable',rail.scrollHeight>rail.clientHeight+1) | auth / syncContactIndex | public/app.js:2838:5 |
| CLS-00079 | L1 | class-assignment | view.dataset.keepAliveDirty='true' | auth / handleAction | public/app.js:2924:28 |
| CLS-00080 | L1 | class-assignment | view.querySelector('.model-guide')?.classList.toggle('chat-tools-open',panel==='more'\|\|panel==='emoji') | auth / bindComposer | public/app.js:3064:5 |
| CLS-00081 | L1 | class-assignment | list.dataset.pinned='true' | auth / showPendingSend | public/app.js:3274:63 |
| CRT-00024 | L1 | dom-construction | list.insertAdjacentHTML('beforeend',renderPendingSend(pending)) | auth / showPendingSend | public/app.js:3274:90 |
| CLS-00082 | L1 | class-assignment | overlay.querySelector(':scope > .page-editor > .modal-form').dataset.confirmDiscard='这次修改还没有发送。放弃后，原消息仍会保留。' | global/shared / edit | public/app.js:3708:7 |
| CRT-00025 | L1 | dom-construction | document.createElement('div') | auth / paintConnectionMode | public/app.js:3808:26 |
| CLS-00083 | L1 | class-assignment | banner.className='offline-banner' | auth / paintConnectionMode | public/app.js:3808:56 |
| CLS-00084 | L1 | class-assignment | banner.className=connecting?'offline-banner reconnecting':'offline-banner' | auth / paintConnectionMode | public/app.js:3809:7 |
| CRT-00026 | L1 | dom-construction | document.createElement('div') | auth / paintConnectionMode | public/app.js:3816:21 |
| CLS-00085 | L1 | class-assignment | limitBanner.className='offline-banner' | auth / paintConnectionMode | public/app.js:3816:81 |
| CLS-00086 | L1 | class-assignment | view.dataset.route='auth' | auth / renderAuth | public/app.js:4019:5 |
| CLS-00087 | L1 | class-assignment | form.classList.toggle('has-password',Boolean(form.elements.password.value)) | auth / syncPassword | public/app.js:4031:28 |
| CLS-00088 | L1 | class-assignment | view.dataset.keepAliveDirty='true' | global/shared / openIncomingChat | public/app.js:4237:11 |
| CLS-00089 | L1 | class-assignment | image.classList.add('unavailable-media') | global/shared / <top-level> | public/app.js:4490:158 |
| CLS-00090 | L1 | class-assignment | image.dataset.availableAlt=image.alt | global/shared / <top-level> | public/app.js:4490:235 |
| CLS-00091 | L1 | class-assignment | root.dataset.pipiImeFallback='true' | global/shared / sizeViewport | public/app.js:4582:17 |
| CLS-00092 | L1 | class-assignment | root.dataset.pipiSoftKeyboard='true' | global/shared / sizeViewport | public/app.js:4592:21 |
| CLS-00093 | L1 | class-assignment | root.dataset.pipiKeyboardCompact='true' | global/shared / sizeViewport | public/app.js:4593:33 |
| CRT-00027 | L1 | dom-construction | document.createElement('label') | auth / confirmClearConversation | public/app.js:4725:48 |
| CRT-00028 | L1 | dom-construction | document.createElement('input') | auth / confirmClearConversation | public/app.js:4725:89 |
| CLS-00094 | L1 | class-assignment | option.className='clear-chat-memory' | auth / confirmClearConversation | public/app.js:4726:5 |
| CRT-00029 | L1 | dom-construction | document.createElement('button') | global/shared / value | public/browser-compat.js:31:24 |
| CRT-00030 | L1 | dom-construction | document.createElement('dialog') | global/shared / <top-level> | public/browser-compat.js:93:14 |
| CLS-00095 | L1 | class-assignment | document.documentElement.dataset.pipiDialogFallback = 'true' | global/shared / <top-level> | public/browser-compat.js:94:5 |
| CRT-00031 | L1 | dom-construction | document.createElement('div') | global/shared / dialog.showModal | public/browser-compat.js:139:19 |
| CLS-00096 | L1 | class-assignment | shade.className = 'dialog-fallback-shade' | global/shared / dialog.showModal | public/browser-compat.js:140:11 |
| CLS-00097 | L1 | class-assignment | rootEl.dataset.pipiInput = 'keyboard' | global/shared / <top-level> | public/browser-compat.js:180:7 |
| CLS-00098 | L1 | class-assignment | root.classList.add('classic-entry-sheet') | global/shared / sheet | public/classic-entries.js:12:5 |
| CRT-00032 | L1 | dom-construction | document.createElement('div') | global/shared / sheet | public/classic-entries.js:13:22 |
| CLS-00099 | L1 | class-assignment | backdrop.className = 'classic-entry-backdrop' | global/shared / sheet | public/classic-entries.js:14:5 |
| CLS-00100 | L3 | class-assignment | btn.classList.toggle('is-active',hit) | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / syncPresetButtons | public/engine-ui.js:577:9 |
| CLS-00101 | L3 | class-assignment | owner.dataset.keepAliveDirty='true' | memories, providers / updateMemoryResults | public/engine-ui.js:711:30 |
| CLS-00102 | L3 | class-assignment | root.classList.add('model-parameter-page') | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:1035:5 |
| CLS-00103 | L3 | class-assignment | root.classList.add('model-sheet','model-ui','provider-model-sheet','repo-sheet') | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:1037:7 |
| CLS-00104 | L3 | class-assignment | btn.classList.toggle('is-active',hit) | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / setActive | public/engine-ui.js:1171:13 |
| CLS-00105 | L3 | class-assignment | document.querySelector('#overlay .sheet-actions').classList.add('life-memory-month-picker') | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / moreMonths.onclick | public/engine-ui.js:1361:9 |
| CRT-00033 | L3 | dom-construction | document.createElement('p') | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / showError | public/engine-ui.js:1485:22 |
| CLS-00106 | L3 | class-assignment | notice.className='lm-import-error' | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / showError | public/engine-ui.js:1486:9 |
| CRT-00034 | L3 | dom-construction | document.createElement('button') | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / addRoleStickers | public/engine-ui.js:1543:21 |
| CLS-00107 | L3 | class-assignment | control.className='secondary-btn block-btn' | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / addRoleStickers | public/engine-ui.js:1543:76 |
| CRT-00035 | L3 | dom-construction | document.createElement('a') | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / action | public/engine-ui.js:1593:68 |
| CLS-00108 | L3 | class-assignment | sheet.classList.add('engine-timezone-sheet') | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / pickTimezone | public/engine-ui.js:1604:69 |
| CRT-00036 | L3 | dom-construction | document.createElement('div') | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / pickTimezone | public/engine-ui.js:1605:16 |
| CLS-00109 | L3 | class-assignment | list.className='engine-timezone-options' | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / pickTimezone | public/engine-ui.js:1605:46 |
| CLS-00110 | L4 | class-assignment | document.querySelector('#overlay > .page-editor').classList.add(...classes) | moments, moment-album, ledger, wallet, favorites, services / detailPage | public/features.js:39:25 |
| CLS-00111 | L4 | class-assignment | button.classList.add('feature-header-action') | moments, moment-album, ledger, wallet, favorites, services / detailHeaderAction | public/features.js:46:5 |
| CRT-00037 | L4 | dom-construction | document.createElement('template') | moments, ledger, favorites, moment-album / append | public/features.js:144:20 |
| CLS-00112 | L4 | class-assignment | title.classList.add('moment-album-title') | moments, moment-album, ledger, wallet, favorites, services / bindMomentAlbum | public/features.js:163:5 |
| CRT-00038 | L4 | dom-construction | results.insertAdjacentHTML('beforeend',rows+more) | moments, ledger, favorites, moment-album / append | public/features.js:193:7 |
| CRT-00039 | L4 | dom-construction | document.createElement('template') | moments, ledger, favorites, moment-album / patchMomentReactions | public/features.js:343:27 |
| CRT-00040 | L4 | dom-construction | document.createElement('template') | moments, moment-album, ledger, wallet, favorites, services / patchMoments | public/features.js:356:22 |
| CLS-00113 | L4 | class-assignment | section.classList.add('moment-selection-page') | moments, moment-album, ledger, wallet, favorites, services / momentSelectionPage | public/features.js:403:5 |
| CLS-00114 | L4 | class-assignment | section.dataset.navigation = 'cancel' | moments, moment-album, ledger, wallet, favorites, services / momentSelectionPage | public/features.js:405:7 |
| CLS-00115 | L4 | class-assignment | form.parentElement.classList.add('moment-compose-page') | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:524:5 |
| CLS-00116 | L4 | class-assignment | row.classList.add('is-notification-target') | moments, ledger, favorites, moment-album / momentDetail | public/features.js:667:7 |
| CRT-00041 | L4 | dom-construction | document.createElement('form') | moments, ledger, favorites, moment-album / commentMoment | public/features.js:814:17 |
| CLS-00117 | L4 | class-assignment | bar.className = 'moment-comment-bar' | moments, ledger, favorites, moment-album / commentMoment | public/features.js:815:5 |
| CLS-00118 | L4 | class-assignment | bar.classList.add('in-phone-shell') | moments, ledger, favorites, moment-album / commentMoment | public/features.js:816:16 |
| CLS-00119 | L4 | class-assignment | bar.classList.toggle('is-reply', Boolean(reply)) | moments, ledger, favorites, moment-album / commentMoment | public/features.js:819:5 |
| CLS-00120 | L4 | class-assignment | area?.classList.add('has-comment-bar') | moments, ledger, favorites, moment-album / commentMoment | public/features.js:823:5 |
| CLS-00121 | L4 | class-assignment | bar.classList.toggle('keyboard-open', keyboardOpen) | moments, ledger, favorites, moment-album / position | public/features.js:882:7 |
| CLS-00122 | L4 | class-assignment | topbar.classList.toggle('is-scrolled',scrolled) | moments, moment-album, ledger, wallet, favorites, services / updateHeader | public/features.js:981:9 |
| CLS-00123 | L4 | class-assignment | topbar.classList.add('moment-own-topbar') | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:988:7 |
| CRT-00042 | L4 | dom-construction | document.createElement('template') | moments, ledger, favorites, moment-album / append | public/features.js:1023:117 |
| CLS-00124 | L4 | class-assignment | root.dataset.momentLimit=String(end) | moments, ledger, favorites, moment-album / append | public/features.js:1037:7 |
| CLS-00125 | L4 | class-assignment | button.previousElementSibling.classList.toggle('is-collapsed', !expanded) | moments, ledger, favorites, moment-album / setMomentExpanded | public/features.js:1044:5 |
| CRT-00043 | L4 | dom-construction | card.insertAdjacentHTML('beforeend', '<p class="receipt-saved">已入账</p>') | moments, moment-album, ledger, wallet, favorites, services / recognizeLedger | public/features.js:1150:101 |
| CLS-00126 | L4 | class-assignment | display.classList.toggle('wallet-large-amount', text.length > 10) | moments, moment-album, ledger, wallet, favorites, services / walletBalance | public/features.js:1265:7 |
| CLS-00127 | L4 | class-assignment | existing.dataset.paymentStatus = paymentStatus | moments, moment-album, ledger, wallet, favorites, services / walletTransaction | public/features.js:1337:7 |
| CLS-00128 | L4 | class-assignment | form.dataset.paymentForm = type | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1407:5 |
| CLS-00129 | L4 | class-assignment | form.dataset.leavePolicy='discard' | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1407:37 |
| CLS-00130 | L4 | class-assignment | editor.classList.toggle('has-note',!!form.elements.note.value) | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1417:61 |
| CLS-00131 | L4 | class-assignment | editor.classList.toggle('has-note', !!form.elements.note.value) | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1427:9 |
| CLS-00132 | L4 | class-assignment | shown.classList.toggle('pay-amount-long', value.length >= 7) | moments, moment-album, ledger, wallet, favorites, services / updateAmount | public/features.js:1446:9 |
| CLS-00133 | L4 | class-assignment | shown.classList.toggle('pay-amount-xlong', value.length >= 9) | moments, moment-album, ledger, wallet, favorites, services / updateAmount | public/features.js:1447:9 |
| CLS-00134 | L4 | class-assignment | amountRow?.classList.toggle('is-empty', !value) | moments, moment-album, ledger, wallet, favorites, services / updateAmount | public/features.js:1450:7 |
| CLS-00135 | L4 | class-assignment | form.classList.toggle('keypad-open', mode === 'amount') | moments, moment-album, ledger, wallet, favorites, services / setInputMode | public/features.js:1459:7 |
| CLS-00136 | L4 | class-assignment | form.dataset.payInput = mode | moments, moment-album, ledger, wallet, favorites, services / setInputMode | public/features.js:1461:7 |
| CLS-00137 | L4 | class-assignment | form.querySelector('.is-redpacket').classList.toggle('has-selected-sticker',Boolean(value)) | moments, moment-album, ledger, wallet, favorites, services / selectSticker | public/features.js:1492:7 |
| CRT-00044 | L4 | dom-construction | document.createElement('button') | moments, ledger, favorites, moment-album / paintFavoriteDetail | public/features.js:1670:20 |
| CLS-00138 | L4 | class-assignment | button.className = 'feature-header-action' | moments, ledger, favorites, moment-album / paintFavoriteDetail | public/features.js:1670:107 |
| CRT-00045 | L4 | dom-construction | document.createElement('div') | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1735:55 |
| CLS-00139 | L4 | class-assignment | row.dataset.noteTodo = requestId() | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1735:86 |
| CRT-00046 | L4 | dom-construction | document.createElement('button') | moments, moment-album, ledger, wallet, favorites, services / bindFavorites | public/features.js:1767:19 |
| CLS-00140 | L4 | class-assignment | add.className = 'nav-text' | moments, moment-album, ledger, wallet, favorites, services / bindFavorites | public/features.js:1767:78 |
| CLS-00141 | L4 | class-assignment | card.classList.toggle('is-selected', checked) | moments, ledger, favorites, moment-album / updateSelected | public/features.js:1784:9 |
| CRT-00047 | L4 | dom-construction | document.createElement('template') | moments, ledger, favorites, moment-album / appendBatch | public/features.js:1830:24 |
| CRT-00048 | L4 | dom-construction | view.insertAdjacentHTML('beforeend', ˋ <div class="notice-shade" aria-hidden="true"></div> <dialog class="first-notice" aria-labelledby="notice-title"> <div class="notice-reading"  | first-use-notice / show | public/first-use-notice.js:17:5 |
| CRT-00049 | L1 | dom-construction | document.createElement('p') | global/shared / current.paint | public/history-search.js:48:38 |
| CLS-00142 | L1 | class-assignment | notice.className='search-empty' | global/shared / current.paint | public/history-search.js:48:66 |
| CLS-00143 | L3 | class-assignment | target.parentElement.dataset.text=target.value | role-config:basic / root.oninput | public/life-basic.js:108:21 |
| CLS-00144 | L3 | class-assignment | heading.classList.toggle('is-empty',!name) | role-config:basic / root.oninput | public/life-basic.js:116:45 |
| CLS-00145 | L3 | class-assignment | subline.classList.toggle('is-empty',!id) | role-config:basic / root.oninput | public/life-basic.js:117:55 |
| CRT-00050 | L3 | dom-construction | document.createElement('dialog') | profile, role-config / pick | public/life-crop.js:107:22 |
| CLS-00146 | L3 | class-assignment | dialog.className = 'life-crop-dialog' | profile, role-config / pick | public/life-crop.js:108:7 |
| CRT-00051 | L3 | dom-construction | document.createElement('canvas') | profile, role-config / exportCropped | public/life-crop.js:298:21 |
| CLS-00147 | L3 | class-assignment | dialog.classList.add('life-view-dialog') | role-config, life-workbench / openLifeView | public/life-ui.js:151:5 |
| CLS-00148 | L3 | class-assignment | dialog.classList.add('life-timeline-dialog') | role-config, life-workbench / openLifeView | public/life-ui.js:154:47 |
| CRT-00052 | L3 | dom-construction | document.createElement('div') | role-config, life-workbench / openLifeView | public/life-ui.js:155:16 |
| CLS-00149 | L3 | class-assignment | mask.className='overlay-mask' | role-config, life-workbench / openLifeView | public/life-ui.js:156:5 |
| CLS-00150 | L3 | class-assignment | root.dataset.ptCategory=ui.category | role-config, life-workbench / button.onclick | public/life-ui.js:794:7 |
| CLS-00151 | L3 | class-assignment | item.classList.toggle('active',selected) | role-config, life-workbench / button.onclick | public/life-ui.js:798:9 |
| CLS-00152 | L3 | class-assignment | preview.classList.toggle('is-empty',!el.value.trim()) | role-config, life-workbench / el.oninput | public/life-ui.js:878:147 |
| CLS-00153 | L3 | class-assignment | root.classList.add('model-sheet','model-ui') | engine-home, providers / sheet | public/model-settings.js:118:5 |
| CLS-00154 | L3 | class-assignment | root.classList.add('repo-sheet') | engine-home, providers / sheet | public/model-settings.js:119:94 |
| CLS-00155 | L3 | class-assignment | root.classList.add('model-instant') | engine-home, providers / singleChoiceSheet | public/model-settings.js:141:7 |
| CLS-00156 | L3 | class-assignment | root.classList.add('model-test-sheet') | engine-home, providers / testCardModel | public/model-settings.js:658:5 |
| CLS-00157 | L3 | class-assignment | resultBox.dataset.tone=tone | engine-home, providers / showPlainResult | public/model-settings.js:677:7 |
| CRT-00053 | L3 | dom-construction | document.createElement('p') | engine-home, providers / showPlainResult | public/model-settings.js:679:21 |
| CLS-00158 | L3 | class-assignment | heading.className='model-test-result-title' | engine-home, providers / showPlainResult | public/model-settings.js:680:7 |
| CRT-00054 | L3 | dom-construction | document.createElement('p') | engine-home, providers / showPlainResult | public/model-settings.js:684:20 |
| CLS-00159 | L3 | class-assignment | body.className='model-test-result-detail' | engine-home, providers / showPlainResult | public/model-settings.js:685:9 |
| CRT-00055 | L3 | dom-construction | document.createElement('audio') | engine-home, providers / execute | public/model-settings.js:707:27 |
| CLS-00160 | L3 | class-assignment | audio.className='model-test-audio' | engine-home, providers / execute | public/model-settings.js:708:15 |
| CRT-00056 | L3 | dom-construction | document.createElement('audio') | engine-home, providers / execute | public/model-settings.js:715:27 |
| CLS-00161 | L3 | class-assignment | audio.className='model-test-audio' | engine-home, providers / execute | public/model-settings.js:716:15 |
| CRT-00057 | L3 | dom-construction | document.createElement('img') | engine-home, providers / execute | public/model-settings.js:725:25 |
| CLS-00162 | L3 | class-assignment | img.className='model-test-thumb' | engine-home, providers / execute | public/model-settings.js:726:15 |
| CRT-00058 | L3 | dom-construction | document.createElement('p') | engine-home, providers / execute | public/model-settings.js:741:25 |
| CLS-00163 | L3 | class-assignment | row.className='model-test-kv' | engine-home, providers / execute | public/model-settings.js:742:15 |
| CRT-00059 | L3 | dom-construction | document.createElement('strong') | engine-home, providers / execute | public/model-settings.js:743:28 |
| CLS-00164 | L3 | class-assignment | preview.classList.toggle('is-empty',!input.value) | engine-home, providers / input.oninput | public/model-settings.js:1394:7 |
| CLS-00165 | L3 | class-assignment | status.dataset.status=result?.status\|\|'' | engine-home, providers / paintProbe | public/model-settings.js:1428:9 |
| CRT-00060 | L3 | dom-construction | status.insertAdjacentHTML('afterbegin',window.Pipi.uiIcon('check')+' ') | engine-home, providers / paintProbe | public/model-settings.js:1430:34 |
| CLS-00166 | L3 | class-assignment | badge.classList.toggle('is-set',Boolean(src?.keySet)) | engine-home, providers / editRelay | public/model-settings.js:1500:63 |
| CLS-00167 | L3 | class-assignment | root.classList.add('model-sheet','repo-sheet','rp-sheet') | role-personas, role-persona-detail / sheet | public/personas.js:270:5 |
| CLS-00168 | L3 | class-assignment | root.classList.add('rp-city-sheet') | role-personas, role-persona-detail / chooseCity | public/personas.js:369:5 |
| CLS-00169 | L3 | class-assignment | root.classList.add('model-sheet','repo-sheet','rp-sheet','rp-voice-sheet') | role-personas, role-persona-detail / chooseVoice | public/personas.js:449:5 |
| CRT-00061 | L3 | dom-construction | document.createElement('button') | role-personas, role-persona-detail / chooseVoice | public/personas.js:452:21 |
| CLS-00170 | L3 | class-assignment | manageBtn.className='rp-voice-manage' | role-personas, role-persona-detail / chooseVoice | public/personas.js:454:7 |
| CLS-00171 | L3 | class-assignment | root.classList.add('rp-lightbox') | role-personas, role-persona-detail / picture | public/personas.js:742:5 |
| CLS-00172 | L3 | class-assignment | root.classList.add('rp-writer') | role-personas, role-persona-detail / writePrompt | public/personas.js:771:5 |
| CRT-00062 | L3 | dom-construction | document.createElement('button') | role-personas, role-persona-detail / writePrompt | public/personas.js:778:18 |
| CLS-00173 | L3 | class-assignment | sheet.classList.add('model-sheet','skin-activation-sheet') | role-personas, role-persona-detail / openMarketActivation | public/personas.js:1006:7 |
| CRT-00063 | L3 | dom-construction | document.createElement('dialog') | role-personas, role-persona-detail / file.onchange | public/personas.js:1110:24 |
| CLS-00174 | L3 | class-assignment | dialog.className='rp-replace-dialog' | role-personas, role-persona-detail / file.onchange | public/personas.js:1110:57 |
| CLS-00175 | L3 | class-assignment | document.querySelector('#overlay > .page-editor').classList.add('model-sheet','repo-sheet','rp-sheet') | role-personas, role-persona-detail / bindFriends | public/personas.js:1158:5 |
| CLS-00176 | L3 | class-assignment | form.classList.add('role-prompt-editor') | role-personas, role-persona-detail / editRolePrompt | public/personas.js:1170:5 |
| CLS-00177 | L3 | class-assignment | form.dataset.confirmDiscard='角色人设还没有保存。' | role-personas, role-persona-detail / editRolePrompt | public/personas.js:1171:5 |
| CRT-00064 | L1 | dom-construction | document.createElement('span') | global/shared / <top-level> | public/phone-frame.js:53:17 |
| CLS-00178 | L1 | class-assignment | probe.className = 'phone-safe-probe' | global/shared / <top-level> | public/phone-frame.js:54:3 |
| CLS-00179 | L1 | class-assignment | shell.classList.toggle('phone-desktop-preview', desktopPreview) | global/shared / update | public/phone-frame.js:126:9 |
| CLS-00180 | L1 | class-assignment | view.classList.toggle('phone-frame-leaf', leaf) | global/shared / update | public/phone-frame.js:128:9 |
| CLS-00181 | L1 | class-assignment | view.classList.toggle('phone-frame-leaf', leaf) | global/shared / pageChanged | public/phone-frame.js:202:7 |
| CLS-00182 | L1 | class-assignment | input.dataset.pickerOptions=JSON.stringify(options) | global/shared / setOptions | public/picker-sheet.js:29:5 |
| CLS-00183 | L1 | class-assignment | sheet.classList.add('pipi-picker-select') | global/shared / open | public/picker-sheet.js:50:9 |
| CLS-00184 | L3 | class-assignment | sheet.classList.add('model-sheet','reminder-sheet') | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:210:5 |
| CRT-00065 | L3 | dom-construction | document.createElement('dialog') | role-config:schedule, role-schedule / openWardrobeModal | public/schedule-ui.js:73:18 |
| CLS-00185 | L3 | class-assignment | dialog.className='schedule-wardrobe-dialog' | role-config:schedule, role-schedule / openWardrobeModal | public/schedule-ui.js:74:5 |
| CLS-00186 | L1 | class-assignment | root.dataset.glass = 'full' | global/shared / applyGlass | public/skins.js:29:5 |
| CLS-00187 | L1 | class-assignment | root.dataset.skin = next.id | global/shared / apply | public/skins.js:44:5 |
| CLS-00188 | L4 | class-assignment | form.dataset.semanticId=id | stickers, role-stickers / openDetail | public/stickers.js:17:5 |
| CLS-00189 | L4 | class-assignment | form.dataset.semanticDirty='true' | stickers, role-stickers / openDetail | public/stickers.js:17:67 |
| CRT-00066 | L4 | dom-construction | document.createElement('canvas') | stickers, role-stickers / animationFrames | public/stickers.js:48:185 |
| CLS-00190 | L3 | class-assignment | document.querySelector('#overlay > .model-sheet')?.classList.add('storage-retention-sheet') | storage / choose | public/storage-ui.js:41:5 |
| CLS-00191 | L3 | class-assignment | document.querySelector('#overlay > .page-editor').classList.add('model-sheet') | storage / confirm | public/storage-ui.js:52:5 |
| CRT-00067 | L3 | dom-construction | document.createElement('span') | about, settings / bindSettings | public/updates.js:40:21 |
| CLS-00192 | L3 | class-assignment | value.className = 'cell-value update-badge' | about, settings / bindSettings | public/updates.js:41:7 |
| CLS-00193 | L4 | class-assignment | dialog.classList.add('usage-sheet') | engine-usage / sheet | public/usage-ui.js:187:47 |
| CRT-00068 | L2 | dom-construction | document.createElement('div') | chat / buildSurface | public/voice-hold.js:14:21 |
| CLS-00194 | L2 | class-assignment | surface.className = 'vg-surface' | chat / buildSurface | public/voice-hold.js:15:5 |
| CLS-00195 | L2 | class-assignment | surface.dataset.mode = 'voice' | chat / buildSurface | public/voice-hold.js:16:5 |
| CRT-00069 | L2 | dom-construction | document.createElement('i') | chat / buildSurface | public/voice-hold.js:30:19 |
| CLS-00196 | L2 | class-assignment | button.classList.add('vg-hold') | chat / bind | public/voice-hold.js:42:5 |
| CLS-00197 | L2 | class-assignment | session.surface.dataset.mode = mode | chat / select | public/voice-hold.js:53:7 |
| CLS-00198 | L2 | class-assignment | target.classList.add('vg-unavailable') | chat / start | public/voice-hold.js:149:43 |
| CLS-00199 | L2 | class-assignment | timer.classList.toggle('is-ending',seconds>=50) | chat / session.paintTime | public/voice-hold.js:150:269 |
| CLS-00200 | L2 | class-assignment | wave.classList.add('vg-wave-live') | chat / start | public/voice-hold.js:155:11 |
| CLS-00201 | L3 | class-assignment | emptySheet.classList.add('model-sheet', 'repo-sheet', 'vw-sheet') | voice-warehouse / openAddSheet | public/voice-warehouse.js:415:23 |
| CLS-00202 | L3 | class-assignment | root.classList.add('model-sheet', 'repo-sheet', 'vw-sheet') | voice-warehouse / openAddSheet | public/voice-warehouse.js:467:5 |
| CLS-00203 | L3 | class-assignment | fetchBoxEl.classList.toggle('is-loading', fetchState === 'loading') | voice-warehouse / renderFetched | public/voice-warehouse.js:514:9 |
| CLS-00204 | L3 | class-assignment | fetchBoxEl.classList.toggle('is-error', fetchState === 'error') | voice-warehouse / renderFetched | public/voice-warehouse.js:515:9 |
| CLS-00205 | L3 | class-assignment | fetchBoxEl.classList.toggle('is-empty', fetchState === 'empty') | voice-warehouse / renderFetched | public/voice-warehouse.js:516:9 |
| CLS-00206 | L3 | class-assignment | fetchBoxEl.classList.toggle('is-ready', fetchState === 'ready') | voice-warehouse / renderFetched | public/voice-warehouse.js:517:9 |
| CLS-00207 | L3 | class-assignment | refreshBtn.classList.toggle('is-loading', loading) | voice-warehouse / renderFetched | public/voice-warehouse.js:523:9 |
| CLS-00208 | L3 | class-assignment | other.classList.toggle('is-active', other.dataset.vwAddSource === selectedSourceId) | voice-warehouse / btn.onclick | public/voice-warehouse.js:701:11 |
| CLS-00209 | L3 | class-assignment | root.classList.add('model-sheet', 'repo-sheet', 'vw-sheet') | voice-warehouse / openEditSheet | public/voice-warehouse.js:847:5 |
| CLS-00210 | L3 | class-assignment | other.classList.toggle('is-active', other.dataset.vwEditSource === selectedSourceId) | voice-warehouse / btn.onclick | public/voice-warehouse.js:852:11 |
| CRT-00070 | L3 | dom-construction | document.createElement('canvas') | role-config:wardrobe / compress | public/wardrobe-import.js:25:20 |
| CLS-00211 | L3 | class-assignment | root.classList.add('wardrobe-import-dialog') | role-config:wardrobe / open | public/wardrobe-import.js:82:5 |
| CLS-00212 | L3 | class-assignment | node.querySelector('[data-wardrobe-status]').classList.toggle('has-error',row.status==='failed') | role-config:wardrobe / updateRow | public/wardrobe-import.js:101:7 |
| CRT-00071 | L3 | dom-construction | document.createElement('img') | role-config:wardrobe / updateRow | public/wardrobe-import.js:104:21 |
| CRT-00072 | L3 | dom-construction | document.createElement('article') | role-config:wardrobe / addRow | public/wardrobe-import.js:112:18 |
| CLS-00213 | L3 | class-assignment | node.className='wardrobe-import-row' | role-config:wardrobe / addRow | public/wardrobe-import.js:113:7 |
| CLS-00214 | L3 | class-assignment | node.dataset.wardrobeRow=row.id | role-config:wardrobe / addRow | public/wardrobe-import.js:113:44 |
| CLS-00215 | L2 | class-assignment | view.dataset.wallpaperUrl = url | chat / adaptWallpaper | public/waterdrop-chat.js:18:46 |
| CRT-00073 | L2 | dom-construction | document.createElement('canvas') | chat / image.onload | public/waterdrop-chat.js:27:26 |
| CLS-00216 | L2 | class-assignment | view.dataset.wallpaperTone = tone | chat / adaptWallpaper | public/waterdrop-chat.js:64:80 |
| CRT-00074 | L2 | dom-construction | document.createElement('span') | chat / paintWaiting | public/waterdrop-chat.js:93:19 |
| CLS-00217 | L2 | class-assignment | label.className = 'waterdrop-waiting' | chat / paintWaiting | public/waterdrop-chat.js:94:5 |
| CLS-00218 | L2 | class-assignment | title.classList.toggle('waterdrop-awaiting', typing) | chat / updateTyping | public/waterdrop-chat.js:105:16 |
| CLS-00219 | L2 | class-assignment | view.classList.toggle('has-custom-wallpaper', Boolean(list?.style.backgroundImage)) | chat / decorate | public/waterdrop-chat.js:120:9 |
| CLS-00220 | L2 | class-assignment | view.classList.toggle('has-custom-wallpaper', hasCustomWallpaper) | chat / decorate | public/waterdrop-chat.js:134:5 |
| CLS-00221 | L3 | class-assignment | recentEl.dataset.loaded='1' | worldbooks, worldbook-detail / paintTester | public/worldbooks.js:331:7 |
| CLS-00222 | L3 | class-assignment | root.classList?.add('model-sheet','wb-preview-sheet') | worldbooks, worldbook-detail / openTester | public/worldbooks.js:345:5 |
| CLS-00223 | L3 | class-assignment | inp.nextElementSibling.classList.toggle('on', inp.checked) | worldbooks, worldbook-detail / inp.onchange | public/worldbooks.js:424:32 |
| CLS-00224 | L3 | class-assignment | hanEl.classList.toggle('is-error', !valid) | worldbooks, worldbook-detail / syncPresetActive | public/worldbooks.js:434:9 |
| CLS-00225 | L3 | class-assignment | el.classList.toggle('is-active', hit) | worldbooks, worldbook-detail / syncPresetActive | public/worldbooks.js:438:11 |
| CLS-00226 | L3 | class-assignment | el.classList.toggle('is-active', el === btn) | worldbooks, worldbook-detail / btn.onclick | public/worldbooks.js:565:67 |
| CLS-00227 | L3 | class-assignment | el.classList.toggle('is-active', el === btn) | worldbooks, worldbook-detail / btn.onclick | public/worldbooks.js:572:77 |
| CLS-00228 | L3 | class-assignment | root.classList.add('rp-writer','wb-writer') | worldbooks, worldbook-detail / openWriter | public/worldbooks.js:591:5 |
| CLS-00229 | L3 | class-assignment | el.classList.toggle('is-active',el===btn) | worldbooks, worldbook-detail / btn.onclick | public/worldbooks.js:838:13 |
| CLS-00230 | L3 | class-assignment | inp.nextElementSibling.classList.toggle('on', inp.checked) | worldbooks, worldbook-detail / inp.onchange | public/worldbooks.js:856:32 |
| CRT-00075 | L3 | dom-construction | document.createElement('a') | worldbooks, worldbook-detail / exportBookJson | public/worldbooks.js:932:15 |
| CLS-00231 | L3 | class-assignment | el.classList.toggle('is-active', el === btn) | worldbooks, worldbook-detail / btn.onclick | public/worldbooks.js:1009:80 |
| CLS-00232 | L2 | class-assignment | panel.dataset.bound=term | chat, chat-search, global-search / bindExtraSearch | src/web/app/chat-actions.js:129:5 |
| CLS-00233 | L2 | class-assignment | panel.dataset.loading='true' | chat, chat-search, global-search / bindExtraSearch | src/web/app/chat-actions.js:129:31 |
| CRT-00076 | L2 | dom-construction | section.insertAdjacentHTML('beforeend',rows.slice(start,start+40).join('')) | chat, chat-search, global-search / more | src/web/app/chat-actions.js:150:9 |
| CRT-00077 | L2 | dom-construction | document.createElement('button') | chat, chat-search, global-search / more | src/web/app/chat-actions.js:153:24 |
| CLS-00234 | L2 | class-assignment | button.className='search-result' | chat, chat-search, global-search / more | src/web/app/chat-actions.js:154:32 |
| CLS-00235 | L2 | class-assignment | panel.dataset.loading='false' | chat, chat-search, global-search / bindExtraSearch | src/web/app/chat-actions.js:166:71 |
| CRT-00078 | L2 | dom-construction | document.createElement('button') | chat, chat-search, global-search / action | src/web/app/chat-actions.js:176:22 |
| CLS-00236 | L2 | class-assignment | button.className='search-result' | chat, chat-search, global-search / action | src/web/app/chat-actions.js:177:30 |
| CLS-00237 | L2 | class-assignment | panel.dataset.loading='true' | chat, chat-search, global-search / load | src/web/app/chat-actions.js:182:9 |
| CRT-00079 | L2 | dom-construction | memory.insertAdjacentHTML('beforeend',rows.join('')) | chat, chat-search, global-search / load | src/web/app/chat-actions.js:194:11 |
| CRT-00080 | L2 | dom-construction | memory.insertAdjacentHTML('beforeend','<p class="page-note">部分记忆无法读取，已显示其他结果</p>') | chat, chat-search, global-search / load | src/web/app/chat-actions.js:195:29 |
| CLS-00238 | L2 | class-assignment | panel.dataset.loading='false' | chat, chat-search, global-search / load | src/web/app/chat-actions.js:199:31 |
| CLS-00239 | L2 | class-assignment | el.classList.toggle('swiped',swiped) | chat, chat-search, global-search / setConversationSwiped | src/web/app/chat-actions.js:400:7 |
| CLS-00240 | L2 | class-assignment | wrap.classList.toggle('conversation-swiped',swiped) | chat, chat-search, global-search / setConversationSwiped | src/web/app/chat-actions.js:401:7 |
| CLS-00241 | L2 | class-assignment | el.parentElement.classList.add('conversation-dragging') | chat, chat-search, global-search / bindConversations | src/web/app/chat-actions.js:435:33 |
| CLS-00242 | L2 | class-assignment | overlay.querySelector('.page-editor').classList.add('text-reader-page') | chat, chat-search, global-search / readTextMessage | src/web/app/chat-actions.js:533:5 |
| CLS-00243 | L2 | class-assignment | chatList.dataset.pinned='false' | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:576:79 |
| CLS-00244 | L2 | class-assignment | chatList.dataset.pinned='true' | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:577:46 |
| CLS-00245 | L2 | class-assignment | chatList.dataset.pinned='true' | chat, chat-search, global-search / newMessageNotice.onclick | src/web/app/chat-actions.js:587:120 |
| CRT-00081 | L2 | dom-construction | document.createElement('span') | chat, chat-search, global-search / measureSafeInsets | src/web/app/chat-actions.js:705:49 |
| CLS-00246 | L2 | class-assignment | menu.dataset.count=String(actions.length) | chat, chat-search, global-search / messageMenu | src/web/app/chat-actions.js:736:5 |
| CLS-00247 | L2 | class-assignment | menu.dataset.placement=below?'below':'above' | chat, chat-search, global-search / position | src/web/app/chat-actions.js:752:281 |
| CLS-00248 | L2 | class-assignment | menu.dataset.tip=Math.abs(top-requested)>1?'hidden':'visible' | chat, chat-search, global-search / position | src/web/app/chat-actions.js:752:326 |
| CRT-00082 | L2 | dom-construction | document.createElement('canvas') | chat, profile, stickers / imageVariant | src/web/app/media-upload.js:41:151 |
| CLS-00249 | L2 | class-assignment | img.dataset.thumbnailBound='true' | chat, profile, stickers / bindImageThumbnails | src/web/app/media-upload.js:50:104 |
| CRT-00083 | L2 | dom-construction | document.createElement('canvas') | chat, profile, stickers / thumbnailFormat | src/web/app/media-upload.js:68:21 |
| CRT-00084 | L2 | dom-construction | document.createElement('canvas') | chat, profile, stickers / checkStoredThumbnail | src/web/app/media-upload.js:72:18 |
| CLS-00250 | L2 | class-assignment | img.dataset.thumbnailQueued='true' | chat, profile, stickers / queueChatThumbnail | src/web/app/media-upload.js:145:5 |
| CLS-00251 | L2 | class-assignment | img.dataset.mediaPreview='original' | chat, profile, stickers / useOriginal | src/web/app/media-upload.js:195:9 |
| CRT-00085 | L2 | dom-construction | document.createElement('input') | chat, profile, stickers / chooseComposerFiles | src/web/app/media-upload.js:237:20 |
| CLS-00252 | L2 | class-assignment | picker.dataset.androidChatPhoto = origin.arg | chat, profile, stickers / chooseComposerFiles | src/web/app/media-upload.js:256:66 |
| CRT-00086 | L2 | dom-construction | document.createElement('span') | chat, profile, stickers / lightbox | src/web/app/media-upload.js:337:19 |
| CLS-00253 | L2 | class-assignment | loading.className='image-loading-label' | chat, profile, stickers / lightbox | src/web/app/media-upload.js:338:5 |
| CLS-00254 | L2 | class-assignment | stage.classList.toggle('media-expired',expired) | chat, profile, stickers / paint | src/web/app/media-upload.js:354:7 |
| CRT-00087 | L2 | dom-construction | document.createElement('img') | chat, profile, stickers / paint | src/web/app/media-upload.js:356:23 |
| CLS-00255 | L2 | class-assignment | stage.classList.add('media-unavailable') | chat, profile, stickers / nextImage.onerror | src/web/app/media-upload.js:369:29 |
| CRT-00088 | L2 | dom-construction | document.createElement('span') | chat, profile, stickers / nextImage.onerror | src/web/app/media-upload.js:370:21 |
| CLS-00256 | L2 | class-assignment | label.className='unavailable-viewer-label' | chat, profile, stickers / nextImage.onerror | src/web/app/media-upload.js:370:52 |
| CRT-00089 | L2 | dom-construction | document.createElement('span') | chat, profile, stickers / paint | src/web/app/media-upload.js:373:45 |
| CLS-00257 | L2 | class-assignment | expiryLabel.className='expired-viewer-label' | chat, profile, stickers / paint | src/web/app/media-upload.js:373:76 |
| CRT-00090 | L2 | dom-construction | document.createElement('a') | chat, profile, stickers / save.onclick | src/web/app/media-upload.js:380:617 |
| CLS-00258 | L2 | class-assignment | pill.classList.toggle('is-hidden',hidden) | chat, profile, stickers / stage.onclick | src/web/app/media-upload.js:404:139 |
| CLS-00259 | L2 | class-assignment | box.classList.add('is-dragging') | chat, profile, stickers / stage.onpointermove | src/web/app/media-upload.js:432:150 |
| CLS-00260 | L2 | class-assignment | box.classList.add('is-dismissing') | chat, profile, stickers / stage.onpointerup | src/web/app/media-upload.js:441:22 |
| CRT-00091 | L2 | dom-construction | document.createElement('canvas') | chat, profile, stickers / readImage | src/web/app/media-upload.js:484:87 |
| CRT-00092 | L2 | dom-construction | document.createElement('canvas') | chat, profile, stickers / supportsWebpEncode | src/web/app/media-upload.js:502:20 |
| CRT-00093 | L2 | dom-construction | document.createElement('canvas') | chat, profile, stickers / repairJpegTrailer | src/web/app/media-upload.js:595:82 |
| CLS-00261 | L3 | class-assignment | sheet.classList.add('model-sheet', 'skin-activation-sheet') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / activateSkin | src/web/app/settings-pages.js:203:5 |
| CLS-00262 | L3 | class-assignment | error.dataset.kind='length' | settings, profile, skins, about, role-config, contact-settings, contact-permissions / form.onsubmit | src/web/app/settings-pages.js:250:62 |
| CLS-00263 | L3 | class-assignment | overlay.querySelector('.modal-sheet')?.classList.add('contact-remark-editor') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editContactRemark | src/web/app/settings-pages.js:475:5 |
| CLS-00264 | L3 | class-assignment | overlay.classList.add('has-contact-remark') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editContactRemark | src/web/app/settings-pages.js:476:5 |
| CLS-00265 | L3 | class-assignment | pat.form.dataset.confirmDiscard='拍一拍的修改还没有完成。' | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfileField | src/web/app/settings-pages.js:547:28 |
| CRT-00094 | L3 | dom-construction | document.createElement('a') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / license.onclick | src/web/app/settings-pages.js:593:20 |
| CLS-00266 | L3 | class-assignment | overlay.querySelector('.page-editor').classList.add('chat-background-editor') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editChatBackground | src/web/app/settings-pages.js:679:5 |
| CLS-00267 | L3 | class-assignment | overlay.classList.add('has-chat-background') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editChatBackground | src/web/app/settings-pages.js:680:5 |
| CRT-00095 | L3 | dom-construction | document.createElement('textarea') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / copyText | src/web/app/settings-pages.js:714:19 |
| CRT-00096 | L3 | dom-construction | document.createElement('button') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / renderDraft | src/web/app/settings-pages.js:758:26 |
| CLS-00268 | L3 | class-assignment | remove.className='text-btn' | settings, profile, skins, about, role-config, contact-settings, contact-permissions / renderDraft | src/web/app/settings-pages.js:758:106 |
| CLS-00269 | L3 | class-assignment | overlay.querySelector('.page-editor').classList.add('gender-picker-modal') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfileGender | src/web/app/settings-pages.js:784:5 |
| CLS-00270 | L3 | class-assignment | picker.classList.toggle('uses-persona',!!item) | settings, profile, skins, about, role-config, contact-settings, contact-permissions / usePersona | src/web/app/settings-pages.js:850:9 |
| CRT-00097 | L3 | dom-construction | document.createElement('a') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / downloadBackup | src/web/app/settings-pages.js:946:20 |
| CRT-00098 | L3 | dom-construction | document.createElement('a') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / downloadBackup | src/web/app/settings-pages.js:954:114 |
| CLS-00271 | L3 | class-assignment | overlay.querySelector(':scope > .page-editor').classList.add('model-sheet') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / pickBackup | src/web/app/settings-pages.js:1017:9 |
| CRT-00099 | L2 | dom-construction | next.insertAdjacentHTML('beforebegin',html) | chat / paintTranscript | src/web/app/voice-session.js:42:15 |
| CRT-00100 | L2 | dom-construction | body.insertAdjacentHTML('beforeend',html) | chat / paintTranscript | src/web/app/voice-session.js:42:64 |
| CLS-00272 | L2 | class-assignment | voice.classList.toggle('voice-playing',playing) | chat / paintSpeech | src/web/app/voice-session.js:78:7 |
| CLS-00273 | L2 | class-assignment | voice.dataset.voiceState=phase | chat / paintSpeech | src/web/app/voice-session.js:80:7 |
| CLS-00274 | L2 | class-assignment | button.dataset.phase=phase | chat / paintSpeech | src/web/app/voice-session.js:84:5 |
| CLS-00275 | L2 | class-assignment | hold.classList.toggle('recording',deps.recordingSession?.mode==='hold'&&deps.recordingSession.phase==='recording') | chat / syncDictationState | src/web/app/voice-session.js:242:7 |
| CLS-00276 | L2 | class-assignment | button.classList.toggle('recording',phase==='recording') | chat / syncDictationState | src/web/app/voice-session.js:245:16 |
| CLS-00277 | L2 | class-assignment | button.classList.toggle('transcribing',!!deps.dictationBusy) | chat / syncDictationState | src/web/app/voice-session.js:245:73 |
| CLS-00278 | L2 | class-assignment | button.classList.toggle('requesting',phase==='requesting') | chat / syncDictationState | src/web/app/voice-session.js:245:134 |
| CLS-00279 | L2 | class-assignment | original.classList.toggle('is-primary',failed) | chat / paintVoiceConfirm | src/web/app/voice-session.js:288:64 |
| CLS-00280 | L1 | class-assignment | root.dataset.pipiKeyboardOpen = String(value.open === true) | global/shared / applyInsets | src/web/core/native-bridge.js:38:5 |
| CLS-00281 | L1 | class-assignment | root.dataset.pipiImeHeight = String(Math.round(ime)) | global/shared / applyInsets | src/web/core/native-bridge.js:40:5 |
| CLS-00282 | L1 | class-assignment | initial.classList.add('view-stack-layer') | global/shared / create | src/web/core/view-stack.js:20:5 |
| CLS-00283 | L1 | class-assignment | node.classList.add('view-stack-layer') | global/shared / reveal | src/web/core/view-stack.js:58:7 |
| CRT-00101 | L1 | dom-construction | document.createElement('div') | global/shared / activate | src/web/core/view-stack.js:88:33 |
| CLS-00284 | L1 | class-assignment | current.className = 'view view-stack-layer' | global/shared / activate | src/web/core/view-stack.js:88:64 |
| CLS-00285 | L1 | class-assignment | outgoing.classList.add('view-stack-underlay') | global/shared / activate | src/web/core/view-stack.js:93:26 |
| CLS-00286 | L1 | class-assignment | under.classList.add('view-stack-underlay') | global/shared / play | src/web/core/view-stack.js:106:54 |
| CLS-00287 | L1 | class-assignment | top.classList.add('view-stack-sliding') | global/shared / play | src/web/core/view-stack.js:107:9 |
| CLS-00288 | L1 | class-assignment | under.classList.add('view-stack-sliding') | global/shared / play | src/web/core/view-stack.js:107:50 |
| CLS-00289 | L1 | class-assignment | under.classList.add('view-stack-layer', 'view-stack-underlay', 'view-stack-sliding') | global/shared / back | src/web/core/view-stack.js:163:11 |
| CLS-00290 | L1 | class-assignment | target.classList.add('view-stack-dragging') | global/shared / back | src/web/core/view-stack.js:168:9 |
| CLS-00291 | L1 | class-assignment | node.dataset.keepAliveDirty = 'true' | global/shared / invalidate | src/web/core/view-stack.js:272:50 |
| CLS-00292 | L1 | class-assignment | button.classList.add('avatar-patting') | global/shared / patAvatar | src/web/core/view-stack.js:338:5 |
| CLS-00293 | L1 | class-assignment | view.classList.toggle('is-content-scrolled', scrolled) | global/shared / decorateView | src/web/core/view-stack.js:378:70 |

## 全部交互事件绑定位置

覆盖显式 onclick/oninput/onchange/ontoggle 等属性、addEventListener 及 on(selector,event) 辅助绑定。列表卡片、头像、画布、长按/拖动等可能不使用 button 标签；此表用事件目标补足这些入口。动态目标表达式保留原文，不伪造唯一CSS选择器。

| ID | 级别 | 事件 / 类型 | 选择器或目标表达式 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- | --- | --- |
| EVT-0001 | L3 | click / event-listener | document.querySelector('[data-account-password]') | account-security / bind | public/account-ui.js:23:19 |
| EVT-0002 | L3 | click / event-listener | document.querySelector('[data-account-revoke]') | account-security / bind | public/account-ui.js:23:105 |
| EVT-0003 | L3 | click / event-listener | document.querySelector('[data-account-retry]') | account-security / bind | public/account-ui.js:23:187 |
| EVT-0004 | L4 | click / event-property | desktop | /__android/settings / deliver | public/android-page.js:558:9 |
| EVT-0005 | L4 | pointerdown / event-property | button | /__android/settings / createBanner | public/android-page.js:784:5 |
| EVT-0006 | L4 | pointermove / event-property | button | /__android/settings / createBanner | public/android-page.js:791:5 |
| EVT-0007 | L4 | pointerup / event-property | button | /__android/settings / createBanner | public/android-page.js:826:5 |
| EVT-0008 | L4 | click / event-property | button | /__android/settings / createBanner | public/android-page.js:829:5 |
| EVT-0009 | L4 | keydown / event-property | button | /__android/settings / createBanner | public/android-page.js:837:5 |
| EVT-0010 | L4 | keydown / event-listener | document | /__android/settings / <top-level> | public/android-page.js:845:3 |
| EVT-0011 | L4 | click / event-property | enable | /__android/settings / syncIosInstallBanner | public/android-page.js:947:7 |
| EVT-0012 | L4 | click / event-property | guideBtn | /__android/settings / syncIosInstallBanner | public/android-page.js:959:7 |
| EVT-0013 | L4 | click / event-property | closeBtn | /__android/settings / syncIosInstallBanner | public/android-page.js:964:5 |
| EVT-0014 | L4 | input / event-listener | document | /__android/settings / <top-level> | public/android-page.js:1337:3 |
| EVT-0015 | L1 | click / event-property | toastEl | auth / toast | public/app.js:315:5 |
| EVT-0016 | L1 | pointerdown / event-listener | dialog | global/shared / openChildDialog | public/app.js:716:5 |
| EVT-0017 | L1 | click / event-listener | dialog | global/shared / openChildDialog | public/app.js:718:5 |
| EVT-0018 | L1 | pointerdown / event-listener | overlay | global/shared / bindSheetBackdrop | public/app.js:869:5 |
| EVT-0019 | L1 | click / event-listener | overlay | global/shared / bindSheetBackdrop | public/app.js:875:5 |
| EVT-0020 | L1 | change / event-listener | document | global/shared / <top-level> | public/app.js:921:3 |
| EVT-0021 | L1 | click / event-listener | el | auth / openModal | public/app.js:943:60 |
| EVT-0022 | L1 | submit / event-listener | form | auth / openModal | public/app.js:945:5 |
| EVT-0023 | L1 | change / event-property | input | auth / cleanup | public/app.js:1037:7 |
| EVT-0024 | L1 | change / event-property | input | global/shared / pickFiles | public/app.js:1041:5 |
| EVT-0025 | L1 | click / event-property | el | global/shared / actionSheet | public/app.js:1063:107 |
| EVT-0026 | L1 | click / event-property | el | global/shared / actionSheet | public/app.js:1065:84 |
| EVT-0027 | L1 | pointerdown / event-listener | dialog | global/shared / openPickerSheet | public/app.js:1100:25 |
| EVT-0028 | L1 | click / event-listener | dialog | global/shared / openPickerSheet | public/app.js:1102:7 |
| EVT-0029 | L1 | click / event-property | overlay.querySelector(':scope > .pipi-picker-mask') | global/shared / openPickerSheet | public/app.js:1113:7 |
| EVT-0030 | L1 | click / event-property | button | global/shared / openPickerSheet | public/app.js:1115:60 |
| EVT-0031 | L1 | click / event-property | el | auth / confirmDialog | public/app.js:1129:7 |
| EVT-0032 | L1 | click / event-property | button | auth / confirmDialog | public/app.js:1131:5 |
| EVT-0033 | L1 | touchstart / event-listener | document | global/shared / <top-level> | public/app.js:1360:5 |
| EVT-0034 | L1 | pointerdown / event-listener | window | global/shared / <top-level> | public/app.js:1400:3 |
| EVT-0035 | L1 | pointerup / event-listener | window | global/shared / holdMenuUntilRelease | public/app.js:1406:5 |
| EVT-0036 | L1 | click / event-property | button | auth / bindChatFilters | public/app.js:2004:7 |
| EVT-0037 | L1 | click / event-property | button | auth / reviewDrafts | public/app.js:2252:83 |
| EVT-0038 | L1 | pointerdown / event-listener | document | global/shared / <top-level> | public/app.js:2694:3 |
| EVT-0039 | L1 | click / event-listener | document | global/shared / <top-level> | public/app.js:2696:3 |
| EVT-0040 | L1 | input / event-property | input | auth / bindFilterInput | public/app.js:2835:5 |
| EVT-0041 | L1 | click / event-property | button | auth / bindContactIndex | public/app.js:2851:67 |
| EVT-0042 | L1 | pointerdown / event-property | rail | auth / bindContactIndex | public/app.js:2853:5 |
| EVT-0043 | L1 | pointermove / event-property | rail | auth / bindContactIndex | public/app.js:2853:220 |
| EVT-0044 | L1 | change / event-property | view.querySelector('.skin-picker') | auth / bindMain | public/app.js:2866:7 |
| EVT-0045 | L1 | click / event-property | button | auth / bindMain | public/app.js:2871:67 |
| EVT-0046 | L1 | click / event-property | button | auth / bindMain | public/app.js:2872:68 |
| EVT-0047 | L1 | click / event-property | el | auth / bindMain | public/app.js:2873:53 |
| EVT-0048 | L1 | click / event-property | el | auth / bindMain | public/app.js:2874:61 |
| EVT-0049 | L1 | click / event-property | el | auth / bindMain | public/app.js:2875:63 |
| EVT-0050 | L1 | click / event-property | el | auth / bindMain | public/app.js:2885:68 |
| EVT-0051 | L1 | change / event-property | chatDate | auth / bindMain | public/app.js:2886:72 |
| EVT-0052 | L1 | click / event-property | clearChatDate | auth / bindMain | public/app.js:2887:89 |
| EVT-0053 | L1 | click / event-property | el | auth / bindMain | public/app.js:2890:64 |
| EVT-0054 | L1 | change / event-property | file | auth / bindMain | public/app.js:2893:119 |
| EVT-0055 | L1 | click / event-listener | el | auth / bindActionButtons | public/app.js:2895:144 |
| EVT-0056 | L1 | touchstart / event-listener | footer | auth / bindComposer | public/app.js:3086:7 |
| EVT-0057 | L1 | touchend / event-listener | footer | auth / bindComposer | public/app.js:3097:7 |
| EVT-0058 | L1 | submit / event-property | form | auth / bindComposer | public/app.js:3106:5 |
| EVT-0059 | L1 | pointerdown / event-property | input | auth / bindComposer | public/app.js:3120:7 |
| EVT-0060 | L1 | keyup / event-property | input | auth / bindComposer | public/app.js:3121:40 |
| EVT-0061 | L1 | click / event-property | input | auth / bindComposer | public/app.js:3121:72 |
| EVT-0062 | L1 | input / event-property | input | auth / bindComposer | public/app.js:3126:7 |
| EVT-0063 | L1 | keydown / event-property | input | auth / bindComposer | public/app.js:3129:7 |
| EVT-0064 | L1 | click / event-listener | removeEmoji | auth / bindComposer | public/app.js:3156:7 |
| EVT-0065 | L1 | pointerdown / event-listener | removeEmoji | auth / bindComposer | public/app.js:3157:7 |
| EVT-0066 | L1 | pointermove / event-listener | removeEmoji | auth / bindComposer | public/app.js:3168:9 |
| EVT-0067 | L1 | contextmenu / event-listener | removeEmoji | auth / bindComposer | public/app.js:3169:9 |
| EVT-0068 | L1 | click / event-property | el | auth / bindComposer | public/app.js:3173:60 |
| EVT-0069 | L1 | click / event-property | el | auth / bindComposer | public/app.js:3174:55 |
| EVT-0070 | L1 | click / event-property | el | auth / bindComposer | public/app.js:3175:59 |
| EVT-0071 | L1 | click / event-property | el | auth / bindComposer | public/app.js:3177:57 |
| EVT-0072 | L1 | change / event-property | stickerFile | auth / bindComposer | public/app.js:3178:74 |
| EVT-0073 | L1 | pointerdown / event-property | drag | auth / bindComposer | public/app.js:3179:384 |
| EVT-0074 | L1 | pointermove / event-property | drag | auth / bindComposer | public/app.js:3179:573 |
| EVT-0075 | L1 | keydown / event-property | drag | auth / bindComposer | public/app.js:3179:662 |
| EVT-0076 | L1 | change / event-property | file | auth / bindComposer | public/app.js:3181:13 |
| EVT-0077 | L1 | pointerdown / event-listener | el | auth / bindComposer | public/app.js:3236:7 |
| EVT-0078 | L1 | pointermove / event-listener | window | auth / bindComposer | public/app.js:3240:9 |
| EVT-0079 | L1 | pointerup / event-listener | window | auth / bindComposer | public/app.js:3241:9 |
| EVT-0080 | L1 | click / event-listener | el | auth / bindComposer | public/app.js:3244:7 |
| EVT-0081 | L1 | click / event-property | banner.querySelector('button') | auth / paintConnectionMode | public/app.js:3811:7 |
| EVT-0082 | L1 | click / event-property | limitBanner.querySelector('button') | auth / paintConnectionMode | public/app.js:3818:9 |
| EVT-0083 | L1 | click / event-property | view.querySelector('#phone-login-settings') | auth / renderAuth | public/app.js:4022:7 |
| EVT-0084 | L1 | click / event-listener | view.querySelector('#retry-boot') | auth / renderAuth | public/app.js:4029:5 |
| EVT-0085 | L1 | input / event-listener | form | auth / renderAuth | public/app.js:4032:5 |
| EVT-0086 | L1 | submit / event-property | form | auth / renderAuth | public/app.js:4042:5 |
| EVT-0087 | L1 | keydown / event-listener | document | global/shared / <top-level> | public/app.js:4492:3 |
| EVT-0088 | L1 | change / event-listener | navigator.connection | global/shared / <top-level> | public/app.js:4680:3 |
| EVT-0089 | L1 | keydown / event-listener | document | global/shared / <top-level> | public/browser-compat.js:106:5 |
| EVT-0090 | L1 | pointerdown / event-property | shade | global/shared / dialog.showModal | public/browser-compat.js:144:11 |
| EVT-0091 | L1 | click / event-property | shade | global/shared / dialog.showModal | public/browser-compat.js:146:11 |
| EVT-0092 | L1 | keydown / event-listener | document | global/shared / <top-level> | public/browser-compat.js:176:3 |
| EVT-0093 | L1 | pointerdown / event-property | backdrop | global/shared / sheet | public/classic-entries.js:17:5 |
| EVT-0094 | L1 | click / event-property | backdrop | global/shared / sheet | public/classic-entries.js:19:5 |
| EVT-0095 | L1 | click / event-property | copy | global/shared / card | public/classic-entries.js:31:5 |
| EVT-0096 | L1 | click / event-property | button | global/shared / cards | public/classic-entries.js:46:7 |
| EVT-0097 | L3 | click / event-property | retry | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / readPageConfig | public/engine-ui.js:164:7 |
| EVT-0098 | L3 | click / event-property | btn | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindOutreachSettings | public/engine-ui.js:589:93 |
| EVT-0099 | L3 | input / event-property | form | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindOutreachSettings | public/engine-ui.js:597:5 |
| EVT-0100 | L3 | submit / event-property | form | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindOutreachSettings | public/engine-ui.js:603:5 |
| EVT-0101 | L3 | input / event-property | form | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindScheduleSettings | public/engine-ui.js:650:5 |
| EVT-0102 | L3 | submit / event-property | form | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindScheduleSettings | public/engine-ui.js:657:5 |
| EVT-0103 | L3 | change / event-property | input | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:1103:67 |
| EVT-0104 | L3 | change / event-property | nameInput | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:1109:5 |
| EVT-0105 | L3 | input / event-property | capacityInput | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:1109:48 |
| EVT-0106 | L3 | change / event-property | protocolInput | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:1109:94 |
| EVT-0107 | L3 | change / event-property | form.elements.enabled | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindVoiceSettings | public/engine-ui.js:1114:5 |
| EVT-0108 | L3 | submit / event-property | form | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindVoiceSettings | public/engine-ui.js:1119:5 |
| EVT-0109 | L3 | click / event-listener | trigger | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bind | public/engine-ui.js:1159:9 |
| EVT-0110 | L3 | change / event-listener | moduleForm | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bind | public/engine-ui.js:1161:7 |
| EVT-0111 | L3 | input / event-listener | moduleForm.elements.maxInjectCount | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bind | public/engine-ui.js:1183:28 |
| EVT-0112 | L3 | click / event-property | btn | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bind | public/engine-ui.js:1184:73 |
| EVT-0113 | L3 | input / event-listener | moduleForm | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bind | public/engine-ui.js:1202:30 |
| EVT-0114 | L3 | submit / event-property | moduleForm | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bind | public/engine-ui.js:1206:7 |
| EVT-0115 | L3 | click / event-property | control | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindEngineActions | public/engine-ui.js:1241:68 |
| EVT-0116 | L3 | click / event-property | edit | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindRoleStickers | public/engine-ui.js:1245:13 |
| EVT-0117 | L3 | click / event-property | control | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindRoleStickers | public/engine-ui.js:1250:67 |
| EVT-0118 | L3 | click / event-property | btn | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindReferences | public/engine-ui.js:1309:61 |
| EVT-0119 | L3 | change / event-property | input | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindReferences | public/engine-ui.js:1313:14 |
| EVT-0120 | L3 | click / event-property | btn | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindReferences | public/engine-ui.js:1325:21 |
| EVT-0121 | L3 | click / event-property | btn | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindReferences | public/engine-ui.js:1326:25 |
| EVT-0122 | L3 | click / event-property | btn | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindReferences | public/engine-ui.js:1327:12 |
| EVT-0123 | L3 | click / event-property | retry | memories, providers / bindMemoryResults | public/engine-ui.js:1338:14 |
| EVT-0124 | L3 | toggle / event-property | card | memories, providers / bindMemoryResults | public/engine-ui.js:1339:66 |
| EVT-0125 | L3 | click / event-property | btn | memories, providers / bindMemoryResults | public/engine-ui.js:1350:61 |
| EVT-0126 | L3 | click / event-property | btn | memories, providers / bindMemoryResults | public/engine-ui.js:1351:62 |
| EVT-0127 | L3 | click / event-property | moreMonths | memories, providers / bindMemoryResults | public/engine-ui.js:1357:21 |
| EVT-0128 | L3 | click / event-property | btn | memories, providers / bindMemoryResults | public/engine-ui.js:1364:61 |
| EVT-0129 | L3 | click / event-property | btn | memories, providers / bindMemoryResults | public/engine-ui.js:1372:7 |
| EVT-0130 | L3 | click / event-property | btn | memories, providers / bindMemoryResults | public/engine-ui.js:1379:58 |
| EVT-0131 | L3 | click / event-property | btn | memories, providers / bindMemoryResults | public/engine-ui.js:1389:60 |
| EVT-0132 | L3 | input / event-property | input | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindRecall | public/engine-ui.js:1405:5 |
| EVT-0133 | L3 | submit / event-property | form | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindRecall | public/engine-ui.js:1406:5 |
| EVT-0134 | L3 | click / event-property | btn | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindMemories | public/engine-ui.js:1432:58 |
| EVT-0135 | L3 | click / event-property | manage | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindMemories | public/engine-ui.js:1434:15 |
| EVT-0136 | L3 | submit / event-property | searchForm | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindMemories | public/engine-ui.js:1450:19 |
| EVT-0137 | L3 | input / event-property | search | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindMemories | public/engine-ui.js:1452:21 |
| EVT-0138 | L3 | click / event-property | btn | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindMemories | public/engine-ui.js:1453:61 |
| EVT-0139 | L3 | change / event-property | fileInput | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindMemories | public/engine-ui.js:1482:18 |
| EVT-0140 | L3 | submit / event-property | impForm | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / bindMemories | public/engine-ui.js:1507:16 |
| EVT-0141 | L3 | change / event-listener | form | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / addRoleStickers | public/engine-ui.js:1541:7 |
| EVT-0142 | L3 | click / event-property | control | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / addRoleStickers | public/engine-ui.js:1544:7 |
| EVT-0143 | L4 | click / event-listener | grid | moments, moment-album, ledger, wallet, favorites, services / bindAlbumPhotos | public/features.js:127:5 |
| EVT-0144 | L4 | click / event-listener | more | moments, moment-album, ledger, wallet, favorites, services / bindAlbumPhotos | public/features.js:157:5 |
| EVT-0145 | L4 | click / selector-helper | [data-album-tab] | moments, moment-album, ledger, wallet, favorites, services / bindMomentAlbum | public/features.js:164:5 |
| EVT-0146 | L4 | click / selector-helper | #moment-album-timeline | moments, moment-album, ledger, wallet, favorites, services / bindMomentAlbum | public/features.js:165:5 |
| EVT-0147 | L4 | click / event-listener | results | moments, moment-album, ledger, wallet, favorites, services / searchOwnMoments | public/features.js:203:5 |
| EVT-0148 | L4 | input / selector-helper | #moment-own-query | moments, moment-album, ledger, wallet, favorites, services / searchOwnMoments | public/features.js:211:5 |
| EVT-0149 | L4 | click / event-property | fresh.querySelector('button') | moments, moment-album, ledger, wallet, favorites, services / patchMoments | public/features.js:358:138 |
| EVT-0150 | L4 | change / selector-helper | [data-moment-tag] | moments, moment-album, ledger, wallet, favorites, services / pickMomentTags | public/features.js:429:5 |
| EVT-0151 | L4 | change / selector-helper | [data-moment-choice] | moments, moment-album, ledger, wallet, favorites, services / pickMomentFriends | public/features.js:445:5 |
| EVT-0152 | L4 | input / selector-helper | #moment-picker-query | moments, moment-album, ledger, wallet, favorites, services / pickMomentFriends | public/features.js:451:5 |
| EVT-0153 | L4 | click / selector-helper | #moment-picker-tags | moments, moment-album, ledger, wallet, favorites, services / pickMomentFriends | public/features.js:458:5 |
| EVT-0154 | L4 | click / selector-helper | [data-moment-privacy] | moments, moment-album, ledger, wallet, favorites, services / pickMomentPrivacy | public/features.js:471:5 |
| EVT-0155 | L4 | click / selector-helper | #moment-privacy-contacts | moments, moment-album, ledger, wallet, favorites, services / pickMomentPrivacy | public/features.js:472:5 |
| EVT-0156 | L4 | click / selector-helper | #moment-privacy-tags | moments, moment-album, ledger, wallet, favorites, services / pickMomentPrivacy | public/features.js:473:5 |
| EVT-0157 | L4 | input / event-listener | input | moments, ledger, favorites, moment-album / fitWritingArea | public/features.js:490:5 |
| EVT-0158 | L4 | input / event-listener | postText | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:531:5 |
| EVT-0159 | L4 | click / selector-helper | [data-preview-image] | moments, ledger, favorites, moment-album / drawImages | public/features.js:536:7 |
| EVT-0160 | L4 | click / selector-helper | [data-remove-image] | moments, ledger, favorites, moment-album / drawImages | public/features.js:537:7 |
| EVT-0161 | L4 | click / selector-helper | [data-move-image] | moments, ledger, favorites, moment-album / drawImages | public/features.js:538:7 |
| EVT-0162 | L4 | change / selector-helper | #moment-image-input | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:541:5 |
| EVT-0163 | L4 | click / selector-helper | #moment-visibility | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:560:5 |
| EVT-0164 | L4 | click / selector-helper | #moment-mention | moments, moment-album, ledger, wallet, favorites, services / composeMoment | public/features.js:573:5 |
| EVT-0165 | L4 | change / selector-helper | #moment-role-filter | moments, moment-album, ledger, wallet, favorites, services / manageMoments | public/features.js:592:5 |
| EVT-0166 | L4 | click / selector-helper | #moment-generate | moments, moment-album, ledger, wallet, favorites, services / manageMoments | public/features.js:599:5 |
| EVT-0167 | L4 | click / selector-helper | #moment-cover-full | moments, moment-album, ledger, wallet, favorites, services / updatePreview | public/features.js:618:7 |
| EVT-0168 | L4 | click / event-property | change | moments, moment-album, ledger, wallet, favorites, services / previewCover | public/features.js:640:5 |
| EVT-0169 | L4 | change / event-property | input | moments, moment-album, ledger, wallet, favorites, services / previewCover | public/features.js:645:5 |
| EVT-0170 | L4 | click / selector-helper | [data-notification-moment] | moments, moment-album, ledger, wallet, favorites, services / momentNotifications | public/features.js:707:5 |
| EVT-0171 | L4 | click / event-listener | document | moments, ledger, favorites, moment-album / commentMoment | public/features.js:911:5 |
| EVT-0172 | L4 | input / event-listener | input | moments, ledger, favorites, moment-album / commentMoment | public/features.js:912:5 |
| EVT-0173 | L4 | keydown / event-listener | bar | moments, ledger, favorites, moment-album / commentMoment | public/features.js:913:5 |
| EVT-0174 | L4 | submit / event-listener | bar | moments, ledger, favorites, moment-album / commentMoment | public/features.js:926:5 |
| EVT-0175 | L4 | pointerdown / event-listener | camera | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:961:7 |
| EVT-0176 | L4 | pointermove / event-listener | camera | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:966:7 |
| EVT-0177 | L4 | pointerup / event-listener | camera | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:969:7 |
| EVT-0178 | L4 | touchend / event-listener | camera | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:972:7 |
| EVT-0179 | L4 | contextmenu / event-listener | camera | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:973:7 |
| EVT-0180 | L4 | click / event-listener | camera | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:974:7 |
| EVT-0181 | L4 | click / selector-helper | #moment-own-search | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:990:7 |
| EVT-0182 | L4 | click / selector-helper | #moment-own-more | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:991:7 |
| EVT-0183 | L4 | click / selector-helper | #moment-publish-public | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:996:7 |
| EVT-0184 | L4 | click / selector-helper | #moment-publish-private | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:997:7 |
| EVT-0185 | L4 | pointerdown / event-listener | document | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:1000:5 |
| EVT-0186 | L4 | click / selector-helper | #moment-cover | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:1003:5 |
| EVT-0187 | L4 | click / selector-helper | #moment-unread-pill | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:1004:5 |
| EVT-0188 | L4 | click / event-listener | profile | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:1011:7 |
| EVT-0189 | L4 | keydown / event-listener | profile | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:1012:7 |
| EVT-0190 | L4 | click / selector-helper | [data-album-moment] | moments, moment-album, ledger, wallet, favorites, services / bindMoments | public/features.js:1014:5 |
| EVT-0191 | L4 | click / selector-helper | [data-album-moment] | moments, ledger, favorites, moment-album / append | public/features.js:1027:9 |
| EVT-0192 | L4 | click / event-listener | button | moments, moment-album, ledger, wallet, favorites, services / bindMomentPaging | public/features.js:1040:5 |
| EVT-0193 | L4 | pointerdown / event-listener | node | moments, ledger, favorites, moment-album / bindMomentCards | public/features.js:1068:9 |
| EVT-0194 | L4 | pointermove / event-listener | node | moments, ledger, favorites, moment-album / bindMomentCards | public/features.js:1069:9 |
| EVT-0195 | L4 | contextmenu / event-listener | node | moments, ledger, favorites, moment-album / bindMomentCards | public/features.js:1071:9 |
| EVT-0196 | L4 | click / event-listener | node | moments, ledger, favorites, moment-album / bindMomentCards | public/features.js:1072:9 |
| EVT-0197 | L4 | keydown / event-listener | node | moments, ledger, favorites, moment-album / bindMomentCards | public/features.js:1073:9 |
| EVT-0198 | L4 | click / selector-helper | .moment-expand | moments, ledger, favorites, moment-album / bindMomentCards | public/features.js:1077:5 |
| EVT-0199 | L4 | toggle / selector-helper | .moment-actions | moments, ledger, favorites, moment-album / bindMomentCards | public/features.js:1078:5 |
| EVT-0200 | L4 | click / selector-helper | [data-like] | moments, ledger, favorites, moment-album / bindMomentCards | public/features.js:1079:5 |
| EVT-0201 | L4 | click / selector-helper | [data-delete-moment] | moments, ledger, favorites, moment-album / bindMomentCards | public/features.js:1088:5 |
| EVT-0202 | L4 | click / selector-helper | [data-photo] | moments, ledger, favorites, moment-album / bindMomentCards | public/features.js:1089:5 |
| EVT-0203 | L4 | click / selector-helper | [data-comment] | moments, ledger, favorites, moment-album / bindMomentComments | public/features.js:1092:5 |
| EVT-0204 | L4 | click / selector-helper | #ledger-delete | moments, moment-album, ledger, wallet, favorites, services / editLedger | public/features.js:1128:5 |
| EVT-0205 | L4 | change / selector-helper | #receipt-file | moments, moment-album, ledger, wallet, favorites, services / recognizeLedger | public/features.js:1156:5 |
| EVT-0206 | L4 | change / event-listener | checkbox | moments, moment-album, ledger, wallet, favorites, services / recognizeLedger | public/features.js:1171:78 |
| EVT-0207 | L4 | click / selector-helper | #ledger-add | moments, moment-album, ledger, wallet, favorites, services / bindLedger | public/features.js:1200:5 |
| EVT-0208 | L4 | click / selector-helper | #ledger-recognize | moments, moment-album, ledger, wallet, favorites, services / bindLedger | public/features.js:1200:53 |
| EVT-0209 | L4 | click / selector-helper | [data-ledger] | moments, moment-album, ledger, wallet, favorites, services / bindLedger | public/features.js:1201:5 |
| EVT-0210 | L4 | change / selector-helper | #ledger-month | moments, moment-album, ledger, wallet, favorites, services / bindLedger | public/features.js:1202:5 |
| EVT-0211 | L4 | change / selector-helper | #ledger-category | moments, moment-album, ledger, wallet, favorites, services / bindLedger | public/features.js:1203:5 |
| EVT-0212 | L4 | change / selector-helper | #ledger-flow | moments, moment-album, ledger, wallet, favorites, services / bindLedger | public/features.js:1204:5 |
| EVT-0213 | L4 | click / selector-helper | #wallet-details | moments, moment-album, ledger, wallet, favorites, services / walletBalance | public/features.js:1258:5 |
| EVT-0214 | L4 | click / selector-helper | [data-wallet-transaction] | moments, moment-album, ledger, wallet, favorites, services / bind | public/features.js:1290:103 |
| EVT-0215 | L4 | click / selector-helper | #payment-detail-bill | moments, moment-album, ledger, wallet, favorites, services / bindWalletTransaction | public/features.js:1313:5 |
| EVT-0216 | L4 | click / selector-helper | [data-payment-handle] | moments, moment-album, ledger, wallet, favorites, services / bindWalletTransaction | public/features.js:1324:5 |
| EVT-0217 | L4 | click / selector-helper | [data-wallet-person] | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1361:7 |
| EVT-0218 | L4 | click / selector-helper | #transfer-note-editor | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1418:7 |
| EVT-0219 | L4 | click / selector-helper | [data-note-cancel] | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1423:7 |
| EVT-0220 | L4 | click / selector-helper | #transfer-note-save | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1424:7 |
| EVT-0221 | L4 | keydown / event-listener | noteDialog | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1432:7 |
| EVT-0222 | L4 | input / event-listener | form?.elements.amount | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1453:5 |
| EVT-0223 | L4 | click / event-listener | pad | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1463:5 |
| EVT-0224 | L4 | click / selector-helper | [data-pay-focus] | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1476:5 |
| EVT-0225 | L4 | click / selector-helper | #redpacket-cover | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1478:5 |
| EVT-0226 | L4 | keydown / event-listener | form | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1479:5 |
| EVT-0227 | L4 | click / event-listener | form.querySelector('.wallet-pay-page') | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1486:5 |
| EVT-0228 | L4 | click / event-listener | preview.querySelector('button') | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1497:5 |
| EVT-0229 | L4 | input / event-listener | contentBox.querySelector('input') | moments, moment-album, ledger, wallet, favorites, services / drawStickers | public/features.js:1510:9 |
| EVT-0230 | L4 | click / selector-helper | #redpacket-emoji | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1513:5 |
| EVT-0231 | L4 | click / event-listener | stickerPanel | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1514:5 |
| EVT-0232 | L4 | change / selector-helper | [data-packet-upload] | moments, moment-album, ledger, wallet, favorites, services / walletTransfer | public/features.js:1526:5 |
| EVT-0233 | L4 | click / selector-helper | #wallet-balance | moments, moment-album, ledger, wallet, favorites, services / bindWallet | public/features.js:1535:5 |
| EVT-0234 | L4 | click / selector-helper | [data-favorite-audio] | moments, ledger, favorites, moment-album / bindFavoriteMedia | public/features.js:1611:5 |
| EVT-0235 | L4 | click / selector-helper | .favorite-image-button | moments, ledger, favorites, moment-album / bindFavoriteMedia | public/features.js:1652:5 |
| EVT-0236 | L4 | click / event-property | button | moments, ledger, favorites, moment-album / paintFavoriteDetail | public/features.js:1673:5 |
| EVT-0237 | L4 | input / event-listener | form | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1712:5 |
| EVT-0238 | L4 | click / selector-helper | [data-note-preview] | moments, ledger, favorites, moment-album / drawImages | public/features.js:1715:7 |
| EVT-0239 | L4 | click / selector-helper | [data-note-remove] | moments, ledger, favorites, moment-album / drawImages | public/features.js:1716:7 |
| EVT-0240 | L4 | change / selector-helper | #note-image-input | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1721:5 |
| EVT-0241 | L4 | click / selector-helper | #note-add-todo | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1735:5 |
| EVT-0242 | L4 | click / event-listener | form.querySelector('#note-todos') | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1736:5 |
| EVT-0243 | L4 | click / event-property | add | moments, moment-album, ledger, wallet, favorites, services / bindFavorites | public/features.js:1767:243 |
| EVT-0244 | L4 | click / selector-helper | #favorite-select | moments, moment-album, ledger, wallet, favorites, services / bindFavorites | public/features.js:1788:5 |
| EVT-0245 | L4 | click / selector-helper | #favorite-select-all | moments, moment-album, ledger, wallet, favorites, services / bindFavorites | public/features.js:1789:5 |
| EVT-0246 | L4 | click / selector-helper | #favorite-delete-selected | moments, moment-album, ledger, wallet, favorites, services / bindFavorites | public/features.js:1795:5 |
| EVT-0247 | L4 | keydown / event-listener | card | moments, ledger, favorites, moment-album / bindCards | public/features.js:1802:9 |
| EVT-0248 | L4 | click / event-listener | card | moments, ledger, favorites, moment-album / bindCards | public/features.js:1807:26 |
| EVT-0249 | L4 | pointerdown / event-listener | card | moments, ledger, favorites, moment-album / bindCards | public/features.js:1815:9 |
| EVT-0250 | L4 | pointermove / event-listener | card | moments, ledger, favorites, moment-album / bindCards | public/features.js:1816:9 |
| EVT-0251 | L4 | pointerup / event-listener | card | moments, ledger, favorites, moment-album / bindCards | public/features.js:1817:9 |
| EVT-0252 | L4 | touchend / event-listener | card | moments, ledger, favorites, moment-album / bindCards | public/features.js:1821:9 |
| EVT-0253 | L4 | contextmenu / event-listener | card | moments, ledger, favorites, moment-album / bindCards | public/features.js:1822:9 |
| EVT-0254 | L4 | click / event-listener | card | moments, ledger, favorites, moment-album / bindCards | public/features.js:1823:9 |
| EVT-0255 | L4 | click / event-listener | card | moments, ledger, favorites, moment-album / bindCards | public/features.js:1824:9 |
| EVT-0256 | L4 | input / selector-helper | #favorite-search | moments, moment-album, ledger, wallet, favorites, services / bindFavorites | public/features.js:1855:5 |
| EVT-0257 | L4 | click / selector-helper | [data-favorite-kind] | moments, moment-album, ledger, wallet, favorites, services / bindFavorites | public/features.js:1856:5 |
| EVT-0258 | L4 | click / selector-helper | [data-feature-view] | moments, moment-album, ledger, wallet, favorites, services / bindCommon | public/features.js:1866:5 |
| EVT-0259 | L4 | click / selector-helper | [data-coming] | moments, moment-album, ledger, wallet, favorites, services / bindCommon | public/features.js:1867:5 |
| EVT-0260 | L4 | click / event-listener | notice.querySelector('#dismiss-notice') | first-use-notice / show | public/first-use-notice.js:72:5 |
| EVT-0261 | L4 | pointerdown / event-listener | notice | first-use-notice / show | public/first-use-notice.js:77:5 |
| EVT-0262 | L4 | click / event-listener | notice | first-use-notice / show | public/first-use-notice.js:78:5 |
| EVT-0263 | L4 | pointerdown / event-listener | shade | first-use-notice / present | public/first-use-notice.js:93:9 |
| EVT-0264 | L4 | click / event-listener | shade | first-use-notice / present | public/first-use-notice.js:95:9 |
| EVT-0265 | L1 | click / event-property | area | global/shared / bind | public/history-search.js:54:5 |
| EVT-0266 | L3 | click / event-property | edit | role-config:basic / bind | public/life-basic.js:81:13 |
| EVT-0267 | L3 | click / event-property | prompt | role-config:basic / bind | public/life-basic.js:83:15 |
| EVT-0268 | L3 | click / event-property | library | role-config:basic / bind | public/life-basic.js:84:16 |
| EVT-0269 | L3 | click / event-property | clear | role-config:basic / bind | public/life-basic.js:94:7 |
| EVT-0270 | L3 | input / event-property | root | role-config:basic / bind | public/life-basic.js:106:5 |
| EVT-0271 | L3 | change / event-property | root.querySelector('[data-basic-voice-toggle]') | role-config:basic / bind | public/life-basic.js:121:5 |
| EVT-0272 | L3 | keydown / event-listener | dialog | profile, role-config / pick | public/life-crop.js:336:7 |
| EVT-0273 | L3 | click / event-property | cancelBtn | profile, role-config / pick | public/life-crop.js:337:7 |
| EVT-0274 | L3 | click / event-property | resetBtn | profile, role-config / pick | public/life-crop.js:338:7 |
| EVT-0275 | L3 | click / event-property | confirmBtn | profile, role-config / pick | public/life-crop.js:346:7 |
| EVT-0276 | L3 | click / event-property | originalBtn | profile, role-config / pick | public/life-crop.js:363:9 |
| EVT-0277 | L3 | input / event-property | range | profile, role-config / pick | public/life-crop.js:378:7 |
| EVT-0278 | L3 | pointerdown / event-property | canvas | profile, role-config / pick | public/life-crop.js:395:7 |
| EVT-0279 | L3 | pointermove / event-property | canvas | profile, role-config / pick | public/life-crop.js:411:7 |
| EVT-0280 | L3 | pointerup / event-property | canvas | profile, role-config / pick | public/life-crop.js:451:7 |
| EVT-0281 | L3 | keydown / event-property | canvas | profile, role-config / pick | public/life-crop.js:461:7 |
| EVT-0282 | L3 | click / event-property | mask | role-config, life-workbench / openLifeView | public/life-ui.js:158:5 |
| EVT-0283 | L3 | click / event-property | dialog.querySelector('.life-album-month-options') | role-config, life-workbench / monthPicker | public/life-ui.js:274:5 |
| EVT-0284 | L3 | click / event-property | body | role-config, life-workbench / openAlbumDay | public/life-ui.js:363:5 |
| EVT-0285 | L3 | click / event-property | el | role-config, life-workbench / repaintSchedule | public/life-ui.js:518:7 |
| EVT-0286 | L3 | click / event-property | button | role-config, life-workbench / perform | public/life-ui.js:696:77 |
| EVT-0287 | L3 | submit / event-listener | dialog.querySelector('form') | role-config, life-workbench / perform | public/life-ui.js:707:7 |
| EVT-0288 | L3 | click / event-property | button | role-config, life-workbench / bind | public/life-ui.js:791:41 |
| EVT-0289 | L3 | click / event-property | el | role-config, life-workbench / bind | public/life-ui.js:810:60 |
| EVT-0290 | L3 | click / event-property | el | role-config, life-workbench / bind | public/life-ui.js:811:61 |
| EVT-0291 | L3 | click / event-property | el | role-config, life-workbench / bind | public/life-ui.js:815:65 |
| EVT-0292 | L3 | click / event-property | pick | role-config, life-workbench / bind | public/life-ui.js:820:7 |
| EVT-0293 | L3 | change / event-property | input | role-config, life-workbench / bind | public/life-ui.js:821:7 |
| EVT-0294 | L3 | change / event-property | el | role-config, life-workbench / bind | public/life-ui.js:847:71 |
| EVT-0295 | L3 | change / event-property | el | role-config, life-workbench / bind | public/life-ui.js:851:79 |
| EVT-0296 | L3 | input / event-property | el | role-config, life-workbench / bind | public/life-ui.js:866:60 |
| EVT-0297 | L3 | input / event-property | el | role-config, life-workbench / bind | public/life-ui.js:881:57 |
| EVT-0298 | L3 | click / event-property | button | role-config, life-workbench / bind | public/life-ui.js:892:9 |
| EVT-0299 | L3 | toggle / event-property | el | role-config, life-workbench / bind | public/life-ui.js:898:61 |
| EVT-0300 | L3 | click / event-property | input | engine-home, providers / bindImmediate | public/model-settings.js:124:78 |
| EVT-0301 | L3 | click / event-property | input | engine-home, providers / singleChoiceSheet | public/model-settings.js:142:57 |
| EVT-0302 | L3 | click / event-property | button | engine-home, providers / bind | public/model-settings.js:544:68 |
| EVT-0303 | L3 | click / event-property | pool | engine-home, providers / bind | public/model-settings.js:548:13 |
| EVT-0304 | L3 | click / event-property | addBtn | engine-home, providers / bind | public/model-settings.js:556:15 |
| EVT-0305 | L3 | click / event-property | button | engine-home, providers / bind | public/model-settings.js:557:69 |
| EVT-0306 | L3 | click / event-property | button | engine-home, providers / bind | public/model-settings.js:561:67 |
| EVT-0307 | L3 | click / event-property | view.querySelector('#model-relay') | engine-home, providers / bind | public/model-settings.js:569:5 |
| EVT-0308 | L3 | input / event-property | root.querySelector('#model-provider-search') | engine-home, providers / chooseProvider | public/model-settings.js:583:5 |
| EVT-0309 | L3 | click / event-property | button | engine-home, providers / chooseProvider | public/model-settings.js:588:62 |
| EVT-0310 | L3 | click / event-property | btn | engine-home, providers / testCardModel | public/model-settings.js:766:63 |
| EVT-0311 | L3 | click / event-property | cancelBtn | engine-home, providers / testCardModel | public/model-settings.js:771:18 |
| EVT-0312 | L3 | click / event-property | runBtn | engine-home, providers / testCardModel | public/model-settings.js:772:15 |
| EVT-0313 | L3 | click / event-property | confirmBtn | engine-home, providers / runBtn.onclick | public/model-settings.js:783:11 |
| EVT-0314 | L3 | click / event-property | discard | engine-home, providers / bindCard | public/model-settings.js:844:5 |
| EVT-0315 | L3 | toggle / event-listener | options | engine-home, providers / bindCard | public/model-settings.js:852:5 |
| EVT-0316 | L3 | click / event-property | previewBox | engine-home, providers / bindCard | public/model-settings.js:875:19 |
| EVT-0317 | L3 | click / event-property | btn | engine-home, providers / bindLocalConfirm | public/model-settings.js:884:7 |
| EVT-0318 | L3 | input / event-property | form | engine-home, providers / bindCard | public/model-settings.js:900:5 |
| EVT-0319 | L3 | click / event-property | fetchButton | engine-home, providers / bindCard | public/model-settings.js:929:5 |
| EVT-0320 | L3 | click / event-property | form.querySelector('[data-provider-manual]') | engine-home, providers / bindCard | public/model-settings.js:958:5 |
| EVT-0321 | L3 | click / event-property | body | engine-home, providers / bindCard | public/model-settings.js:959:5 |
| EVT-0322 | L3 | change / event-property | form | engine-home, providers / bindCard | public/model-settings.js:1117:5 |
| EVT-0323 | L3 | submit / event-property | form | engine-home, providers / bindCard | public/model-settings.js:1119:5 |
| EVT-0324 | L3 | change / event-property | input | engine-home, providers / paint | public/model-settings.js:1350:70 |
| EVT-0325 | L3 | click / event-property | control | engine-home, providers / paint | public/model-settings.js:1351:70 |
| EVT-0326 | L3 | toggle / event-property | advFold | engine-home, providers / bindPreferences | public/model-settings.js:1369:78 |
| EVT-0327 | L3 | toggle / event-property | details | engine-home, providers / bindPreferences | public/model-settings.js:1370:79 |
| EVT-0328 | L3 | click / event-property | control | engine-home, providers / bindPreferences | public/model-settings.js:1371:69 |
| EVT-0329 | L3 | click / event-property | btn | engine-home, providers / bindPreferences | public/model-settings.js:1372:65 |
| EVT-0330 | L3 | click / event-property | form.querySelector('summary') | engine-home, providers / bindPreferences | public/model-settings.js:1384:5 |
| EVT-0331 | L3 | input / event-property | input | engine-home, providers / bindPreferences | public/model-settings.js:1390:5 |
| EVT-0332 | L3 | submit / event-property | form | engine-home, providers / bindPreferences | public/model-settings.js:1397:5 |
| EVT-0333 | L3 | click / event-property | warningButton | engine-home, providers / editRelay | public/model-settings.js:1544:5 |
| EVT-0334 | L3 | input / event-property | root | engine-home, providers / editRelay | public/model-settings.js:1548:5 |
| EVT-0335 | L3 | click / event-property | results | role-personas, role-persona-detail / chooseCity | public/personas.js:399:5 |
| EVT-0336 | L3 | input / event-property | field | role-personas, role-persona-detail / chooseCity | public/personas.js:403:5 |
| EVT-0337 | L3 | keydown / event-property | field | role-personas, role-persona-detail / chooseCity | public/personas.js:404:5 |
| EVT-0338 | L3 | click / event-property | clear | role-personas, role-persona-detail / chooseCity | public/personas.js:409:5 |
| EVT-0339 | L3 | click / event-property | manageBtn | role-personas, role-persona-detail / chooseVoice | public/personas.js:456:7 |
| EVT-0340 | L3 | click / event-property | btn | role-personas, role-persona-detail / renderFilters | public/personas.js:579:9 |
| EVT-0341 | L3 | click / event-property | defRow | role-personas, role-persona-detail / draw | public/personas.js:636:9 |
| EVT-0342 | L3 | click / event-property | legacyRow | role-personas, role-persona-detail / draw | public/personas.js:640:9 |
| EVT-0343 | L3 | click / event-property | row | role-personas, role-persona-detail / draw | public/personas.js:646:9 |
| EVT-0344 | L3 | click / event-property | btn | role-personas, role-persona-detail / draw | public/personas.js:652:9 |
| EVT-0345 | L3 | click / event-property | manualPreviewBtn | role-personas, role-persona-detail / chooseVoice | public/personas.js:660:5 |
| EVT-0346 | L3 | click / event-property | manualApplyBtn | role-personas, role-persona-detail / chooseVoice | public/personas.js:677:5 |
| EVT-0347 | L3 | click / event-property | root.querySelector('[data-primary]') | role-personas, role-persona-detail / picture | public/personas.js:743:14 |
| EVT-0348 | L3 | click / event-property | root.querySelector('[data-change]') | role-personas, role-persona-detail / picture | public/personas.js:744:5 |
| EVT-0349 | L3 | click / event-property | root.querySelector('[data-remove]') | role-personas, role-persona-detail / picture | public/personas.js:745:5 |
| EVT-0350 | L3 | input / event-property | field | role-personas, role-persona-detail / writePrompt | public/personas.js:777:13 |
| EVT-0351 | L3 | click / event-property | upload | role-personas, role-persona-detail / writePrompt | public/personas.js:781:5 |
| EVT-0352 | L3 | click / event-property | el | role-personas, role-persona-detail / pickForFriend | public/personas.js:825:58 |
| EVT-0353 | L3 | click / event-property | copyBtn | role-personas, role-persona-detail / openMarketActivation | public/personas.js:1008:18 |
| EVT-0354 | L3 | click / event-property | el | role-personas, role-persona-detail / wire | public/personas.js:1024:76 |
| EVT-0355 | L3 | input / event-property | input | role-personas, role-persona-detail / bind | public/personas.js:1074:7 |
| EVT-0356 | L3 | input / event-property | name | role-personas, role-persona-detail / edit | public/personas.js:1097:5 |
| EVT-0357 | L3 | input / event-property | prompt | role-personas, role-persona-detail / edit | public/personas.js:1098:5 |
| EVT-0358 | L3 | click / event-property | upload | role-personas, role-persona-detail / edit | public/personas.js:1099:5 |
| EVT-0359 | L3 | change / event-property | file | role-personas, role-persona-detail / edit | public/personas.js:1100:5 |
| EVT-0360 | L3 | click / event-property | dialog.querySelector('[data-cancel]') | role-personas, role-persona-detail / file.onchange | public/personas.js:1111:11 |
| EVT-0361 | L3 | click / event-property | dialog.querySelector('[data-replace]') | role-personas, role-persona-detail / file.onchange | public/personas.js:1112:11 |
| EVT-0362 | L3 | change / event-property | form.elements.rolePersonaId | role-personas, role-persona-detail / editRolePrompt | public/personas.js:1172:5 |
| EVT-0363 | L1 | keydown / event-listener | window | global/shared / <top-level> | public/phone-frame.js:45:5 |
| EVT-0364 | L1 | change / event-listener | desktopPointer | global/shared / <top-level> | public/phone-frame.js:226:3 |
| EVT-0365 | L1 | click / event-property | button | global/shared / open | public/picker-sheet.js:55:72 |
| EVT-0366 | L1 | click / event-property | calendar.querySelector('[data-picker-prev]') | global/shared / paint | public/picker-sheet.js:79:9 |
| EVT-0367 | L1 | click / event-property | calendar.querySelector('[data-picker-next]') | global/shared / paint | public/picker-sheet.js:80:9 |
| EVT-0368 | L1 | click / event-property | button | global/shared / paint | public/picker-sheet.js:81:74 |
| EVT-0369 | L1 | click / event-property | button | global/shared / openTime | public/picker-sheet.js:93:68 |
| EVT-0370 | L1 | click / event-property | button | global/shared / openTime | public/picker-sheet.js:94:70 |
| EVT-0371 | L1 | click / event-property | confirm | global/shared / openTime | public/picker-sheet.js:95:7 |
| EVT-0372 | L1 | click / event-listener | document | global/shared / <top-level> | public/picker-sheet.js:99:3 |
| EVT-0373 | L3 | click / event-property | region | role-reminders, engine-module:scheduler / bindOverview | public/reminder-ui.js:83:5 |
| EVT-0374 | L3 | change / event-property | option | role-reminders, engine-module:scheduler / openEditor | public/reminder-ui.js:219:64 |
| EVT-0375 | L3 | click / event-property | button | role-reminders, engine-module:scheduler / bind | public/reminder-ui.js:225:83 |
| EVT-0376 | L3 | click / event-property | button | role-config:schedule, role-schedule / bindSleepProfile | public/schedule-ui.js:17:67 |
| EVT-0377 | L3 | click / event-property | dialog.querySelector('[data-wardrobe-cancel]') | role-config:schedule, role-schedule / openWardrobeModal | public/schedule-ui.js:79:5 |
| EVT-0378 | L3 | submit / event-property | dialog.querySelector('form') | role-config:schedule, role-schedule / openWardrobeModal | public/schedule-ui.js:80:5 |
| EVT-0379 | L3 | click / event-property | pick | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:120:5 |
| EVT-0380 | L3 | change / event-property | file | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:121:5 |
| EVT-0381 | L3 | click / event-property | recognize | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:135:5 |
| EVT-0382 | L3 | click / event-property | b | role-config:schedule, role-schedule / bind | public/schedule-ui.js:167:181 |
| EVT-0383 | L3 | click / event-property | b | role-config:schedule, role-schedule / bind | public/schedule-ui.js:167:561 |
| EVT-0384 | L3 | input / event-property | day | role-config:schedule, role-schedule / bind | public/schedule-ui.js:173:7 |
| EVT-0385 | L3 | submit / event-property | history | role-config:schedule, role-schedule / bind | public/schedule-ui.js:174:7 |
| EVT-0386 | L3 | submit / event-property | profile | role-config:schedule, role-schedule / bind | public/schedule-ui.js:176:70 |
| EVT-0387 | L3 | submit / event-property | settings | role-config:schedule, role-schedule / bind | public/schedule-ui.js:176:335 |
| EVT-0388 | L3 | input / event-property | form.elements.day | role-config:schedule, role-schedule / bindInline | public/schedule-ui.js:189:5 |
| EVT-0389 | L3 | submit / event-property | form | role-config:schedule, role-schedule / bindInline | public/schedule-ui.js:190:5 |
| EVT-0390 | L4 | input / event-listener | form | stickers, role-stickers / openDetail | public/stickers.js:17:32 |
| EVT-0391 | L4 | click / event-property | button | stickers, role-stickers / openDetail | public/stickers.js:18:15 |
| EVT-0392 | L4 | click / event-property | button | stickers, role-stickers / bind | public/stickers.js:67:68 |
| EVT-0393 | L4 | click / event-property | complete | stickers, role-stickers / bind | public/stickers.js:69:17 |
| EVT-0394 | L3 | click / event-listener | document.querySelector('[data-storage-choose]') | storage / bind | public/storage-ui.js:67:19 |
| EVT-0395 | L3 | click / event-listener | document.querySelector('[data-storage-save]') | storage / bind | public/storage-ui.js:67:101 |
| EVT-0396 | L3 | click / event-listener | document.querySelector('[data-storage-retry]') | storage / bind | public/storage-ui.js:67:179 |
| EVT-0397 | L3 | click / event-listener | document.querySelector('[data-native-cache-clear]') | storage / bind | public/storage-ui.js:67:269 |
| EVT-0398 | L3 | click / event-listener | document.querySelector('[data-native-cache-retry]') | storage / bind | public/storage-ui.js:67:365 |
| EVT-0399 | L3 | click / event-listener | summary | about, settings / bindAbout | public/updates.js:74:7 |
| EVT-0400 | L3 | click / event-property | checkButton | about, settings / bindAbout | public/updates.js:207:5 |
| EVT-0401 | L3 | click / event-property | reloadButton | about, settings / bindAbout | public/updates.js:208:5 |
| EVT-0402 | L3 | click / event-property | installButton | about, settings / bindAbout | public/updates.js:209:5 |
| EVT-0403 | L3 | toggle / event-property | entry | about, settings / bindAbout | public/updates.js:234:5 |
| EVT-0404 | L4 | click / event-property | button | engine-usage / bindRecords | public/usage-ui.js:211:91 |
| EVT-0405 | L4 | click / event-property | button | engine-usage / bind | public/usage-ui.js:219:67 |
| EVT-0406 | L4 | click / event-property | button | engine-usage / bind | public/usage-ui.js:220:70 |
| EVT-0407 | L4 | toggle / event-property | details | engine-usage / bind | public/usage-ui.js:228:54 |
| EVT-0408 | L4 | input / event-property | search | engine-usage / bind | public/usage-ui.js:229:48 |
| EVT-0409 | L2 | keydown / event-listener | document | chat / start | public/voice-hold.js:107:7 |
| EVT-0410 | L2 | pointermove / event-listener | window | chat / start | public/voice-hold.js:112:9 |
| EVT-0411 | L2 | pointerup / event-listener | window | chat / start | public/voice-hold.js:117:9 |
| EVT-0412 | L2 | pointerdown / event-listener | button | chat / bind | public/voice-hold.js:194:5 |
| EVT-0413 | L2 | contextmenu / event-listener | button | chat / bind | public/voice-hold.js:199:5 |
| EVT-0414 | L2 | keydown / event-listener | button | chat / bind | public/voice-hold.js:200:5 |
| EVT-0415 | L2 | keyup / event-listener | button | chat / bind | public/voice-hold.js:209:5 |
| EVT-0416 | L3 | click / event-property | goBtn | voice-warehouse / openAddSheet | public/voice-warehouse.js:418:9 |
| EVT-0417 | L3 | click / event-property | fetchActionEl | voice-warehouse / renderFetched | public/voice-warehouse.js:529:89 |
| EVT-0418 | L3 | click / event-property | fetchActionEl | voice-warehouse / renderFetched | public/voice-warehouse.js:542:101 |
| EVT-0419 | L3 | click / event-property | playBtn | voice-warehouse / renderFetched | public/voice-warehouse.js:569:9 |
| EVT-0420 | L3 | click / event-property | row | voice-warehouse / renderFetched | public/voice-warehouse.js:575:9 |
| EVT-0421 | L3 | click / event-property | btn | voice-warehouse / openAddSheet | public/voice-warehouse.js:695:7 |
| EVT-0422 | L3 | click / event-property | refreshBtn | voice-warehouse / openAddSheet | public/voice-warehouse.js:707:21 |
| EVT-0423 | L3 | input / event-listener | idInput | voice-warehouse / openAddSheet | public/voice-warehouse.js:713:18 |
| EVT-0424 | L3 | click / event-property | previewBtn | voice-warehouse / openAddSheet | public/voice-warehouse.js:716:5 |
| EVT-0425 | L3 | click / event-property | saveBtn | voice-warehouse / openAddSheet | public/voice-warehouse.js:771:5 |
| EVT-0426 | L3 | click / event-property | btn | voice-warehouse / openEditSheet | public/voice-warehouse.js:849:7 |
| EVT-0427 | L3 | click / event-property | btn | voice-warehouse / wirePills | public/voice-warehouse.js:860:7 |
| EVT-0428 | L3 | click / event-property | el | voice-warehouse / wireList | public/voice-warehouse.js:869:7 |
| EVT-0429 | L3 | click / event-property | addBtn | voice-warehouse / bind | public/voice-warehouse.js:887:17 |
| EVT-0430 | L3 | click / event-property | btn | voice-warehouse / bind | public/voice-warehouse.js:889:7 |
| EVT-0431 | L3 | input / event-property | searchInput | voice-warehouse / bind | public/voice-warehouse.js:903:7 |
| EVT-0432 | L3 | click / event-property | node.querySelector('[data-wardrobe-remove]') | role-config:wardrobe / addRow | public/wardrobe-import.js:123:7 |
| EVT-0433 | L3 | click / event-property | node.querySelector('[data-wardrobe-retry]') | role-config:wardrobe / addRow | public/wardrobe-import.js:126:7 |
| EVT-0434 | L3 | input / event-property | node.querySelector('fieldset') | role-config:wardrobe / addRow | public/wardrobe-import.js:127:7 |
| EVT-0435 | L3 | change / event-property | node.querySelector('fieldset') | role-config:wardrobe / addRow | public/wardrobe-import.js:127:46 |
| EVT-0436 | L3 | click / event-property | root.querySelector('[data-wardrobe-pick]') | role-config:wardrobe / open | public/wardrobe-import.js:163:5 |
| EVT-0437 | L3 | change / event-property | file | role-config:wardrobe / open | public/wardrobe-import.js:164:5 |
| EVT-0438 | L3 | change / event-property | inp | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:424:9 |
| EVT-0439 | L3 | click / event-property | btn | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:443:9 |
| EVT-0440 | L3 | input / event-property | budgetInput | worldbooks, worldbook-detail / openGlobalSettings | public/worldbooks.js:456:7 |
| EVT-0441 | L3 | click / event-property | btn | worldbooks, worldbook-detail / openBookModal | public/worldbooks.js:564:9 |
| EVT-0442 | L3 | click / event-property | btn | worldbooks, worldbook-detail / openBookModal | public/worldbooks.js:570:9 |
| EVT-0443 | L3 | input / event-property | field | worldbooks, worldbook-detail / openWriter | public/worldbooks.js:594:5 |
| EVT-0444 | L3 | input / event-property | keysInput | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:784:7 |
| EVT-0445 | L3 | click / event-property | chipsWrap | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:786:7 |
| EVT-0446 | L3 | input / event-property | matchSelect | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:814:7 |
| EVT-0447 | L3 | change / event-property | matchSelect | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:814:27 |
| EVT-0448 | L3 | input / event-property | order | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:816:7 |
| EVT-0449 | L3 | change / event-property | posInput | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:817:7 |
| EVT-0450 | L3 | click / event-property | form.querySelector('[data-wb-write]') | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:830:7 |
| EVT-0451 | L3 | input / event-property | contentEl | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:831:7 |
| EVT-0452 | L3 | click / event-property | btn | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:835:9 |
| EVT-0453 | L3 | change / event-property | secSel | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:853:7 |
| EVT-0454 | L3 | change / event-property | inp | worldbooks, worldbook-detail / openEntryModal | public/worldbooks.js:856:9 |
| EVT-0455 | L3 | click / event-property | btn | worldbooks, worldbook-detail / handleImportFile | public/worldbooks.js:1008:9 |
| EVT-0456 | L3 | click / event-property | el | worldbooks, worldbook-detail / bind | public/worldbooks.js:1022:7 |
| EVT-0457 | L3 | input / event-property | searchInput | worldbooks, worldbook-detail / bind | public/worldbooks.js:1105:7 |
| EVT-0458 | L3 | change / event-property | importFile | worldbooks, worldbook-detail / bind | public/worldbooks.js:1111:7 |
| EVT-0459 | L3 | input / event-property | testInp | worldbooks, worldbook-detail / bindTester | public/worldbooks.js:1124:7 |
| EVT-0460 | L3 | input / event-property | roleSel | worldbooks, worldbook-detail / bindTester | public/worldbooks.js:1132:7 |
| EVT-0461 | L3 | change / event-property | roleSel | worldbooks, worldbook-detail / bindTester | public/worldbooks.js:1132:25 |
| EVT-0462 | L2 | click / event-property | panel | chat, chat-search, global-search / bindExtraSearch | src/web/app/chat-actions.js:133:5 |
| EVT-0463 | L2 | click / event-property | button | chat, chat-search, global-search / more | src/web/app/chat-actions.js:155:11 |
| EVT-0464 | L2 | click / event-property | button | chat, chat-search, global-search / action | src/web/app/chat-actions.js:178:9 |
| EVT-0465 | L2 | click / event-property | overlay.querySelector('[data-close]') | chat, chat-search, global-search / topMenu | src/web/app/chat-actions.js:392:5 |
| EVT-0466 | L2 | click / event-property | el | chat, chat-search, global-search / topMenu | src/web/app/chat-actions.js:393:64 |
| EVT-0467 | L2 | click / event-listener | el | chat, chat-search, global-search / bindConversations | src/web/app/chat-actions.js:414:7 |
| EVT-0468 | L2 | contextmenu / event-listener | el | chat, chat-search, global-search / bindConversations | src/web/app/chat-actions.js:415:7 |
| EVT-0469 | L2 | keydown / event-listener | el | chat, chat-search, global-search / bindConversations | src/web/app/chat-actions.js:416:7 |
| EVT-0470 | L2 | pointerdown / event-listener | el | chat, chat-search, global-search / bindConversations | src/web/app/chat-actions.js:421:7 |
| EVT-0471 | L2 | pointermove / event-listener | el | chat, chat-search, global-search / bindConversations | src/web/app/chat-actions.js:428:7 |
| EVT-0472 | L2 | pointerup / event-listener | el | chat, chat-search, global-search / bindConversations | src/web/app/chat-actions.js:456:7 |
| EVT-0473 | L2 | keydown / event-listener | actions | chat, chat-search, global-search / bindConversations | src/web/app/chat-actions.js:462:7 |
| EVT-0474 | L2 | click / event-property | el | chat, chat-search, global-search / bindConversations | src/web/app/chat-actions.js:470:54 |
| EVT-0475 | L2 | click / event-property | overlay.querySelector('.message-reader') | chat, chat-search, global-search / readTextMessage | src/web/app/chat-actions.js:534:5 |
| EVT-0476 | L2 | click / event-property | button | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:542:69 |
| EVT-0477 | L2 | click / event-property | older | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:543:66 |
| EVT-0478 | L2 | click / event-property | retry | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:544:71 |
| EVT-0479 | L2 | click / event-property | newer | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:545:66 |
| EVT-0480 | L2 | click / event-property | latest | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:546:69 |
| EVT-0481 | L2 | click / event-property | cancelReply | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:547:79 |
| EVT-0482 | L2 | click / event-property | button | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:549:7 |
| EVT-0483 | L2 | click / event-property | newMessageNotice | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:587:7 |
| EVT-0484 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:589:62 |
| EVT-0485 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:590:56 |
| EVT-0486 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:591:60 |
| EVT-0487 | L2 | pointerdown / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:598:7 |
| EVT-0488 | L2 | pointermove / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:599:7 |
| EVT-0489 | L2 | pointerup / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:600:7 |
| EVT-0490 | L2 | contextmenu / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:602:7 |
| EVT-0491 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:603:7 |
| EVT-0492 | L2 | dblclick / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:612:7 |
| EVT-0493 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:614:64 |
| EVT-0494 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:615:63 |
| EVT-0495 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:619:65 |
| EVT-0496 | L2 | pointerdown / event-property | list | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:624:7 |
| EVT-0497 | L2 | pointermove / event-property | list | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:625:7 |
| EVT-0498 | L2 | click / event-property | list | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:627:7 |
| EVT-0499 | L2 | contextmenu / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:639:7 |
| EVT-0500 | L2 | pointerdown / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:640:7 |
| EVT-0501 | L2 | pointermove / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:641:7 |
| EVT-0502 | L2 | pointerup / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:642:7 |
| EVT-0503 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:643:7 |
| EVT-0504 | L2 | dblclick / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:644:7 |
| EVT-0505 | L2 | keydown / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:645:7 |
| EVT-0506 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:647:62 |
| EVT-0507 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:648:55 |
| EVT-0508 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:655:62 |
| EVT-0509 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:659:55 |
| EVT-0510 | L2 | click / event-property | el | chat, chat-search, global-search / bindChat | src/web/app/chat-actions.js:660:54 |
| EVT-0511 | L2 | click / event-property | overlay.querySelector('[data-close]') | chat, chat-search, global-search / messageMenu | src/web/app/chat-actions.js:760:5 |
| EVT-0512 | L2 | click / event-property | el | chat, chat-search, global-search / messageMenu | src/web/app/chat-actions.js:761:66 |
| EVT-0513 | L2 | click / event-property | el | chat, chat-search, global-search / bindForwardDetails | src/web/app/chat-actions.js:786:63 |
| EVT-0514 | L2 | click / event-property | el | chat, chat-search, global-search / bindForwardDetails | src/web/app/chat-actions.js:787:63 |
| EVT-0515 | L2 | click / event-property | el | chat, chat-search, global-search / bindForwardDetails | src/web/app/chat-actions.js:788:64 |
| EVT-0516 | L2 | change / event-listener | picker | chat, profile, stickers / chooseComposerFiles | src/web/app/media-upload.js:252:5 |
| EVT-0517 | L2 | click / event-property | save | chat, profile, stickers / lightbox | src/web/app/media-upload.js:380:5 |
| EVT-0518 | L2 | click / event-property | forward | chat, profile, stickers / lightbox | src/web/app/media-upload.js:381:5 |
| EVT-0519 | L2 | click / event-property | favorite | chat, profile, stickers / lightbox | src/web/app/media-upload.js:389:5 |
| EVT-0520 | L2 | click / event-property | box.querySelector('.lightbox-close') | chat, profile, stickers / lightbox | src/web/app/media-upload.js:396:5 |
| EVT-0521 | L2 | click / event-property | stage | chat, profile, stickers / lightbox | src/web/app/media-upload.js:398:5 |
| EVT-0522 | L2 | dblclick / event-property | stage | chat, profile, stickers / lightbox | src/web/app/media-upload.js:406:5 |
| EVT-0523 | L2 | keydown / event-property | box | chat, profile, stickers / lightbox | src/web/app/media-upload.js:407:5 |
| EVT-0524 | L2 | pointerdown / event-property | stage | chat, profile, stickers / lightbox | src/web/app/media-upload.js:418:5 |
| EVT-0525 | L2 | pointermove / event-property | stage | chat, profile, stickers / lightbox | src/web/app/media-upload.js:425:5 |
| EVT-0526 | L2 | pointerup / event-property | stage | chat, profile, stickers / lightbox | src/web/app/media-upload.js:435:5 |
| EVT-0527 | L3 | click / event-property | sheet.querySelector('[data-copy-installation]') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / activateSkin | src/web/app/settings-pages.js:204:5 |
| EVT-0528 | L3 | input / event-property | form | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindStatusEditor | src/web/app/settings-pages.js:246:5 |
| EVT-0529 | L3 | change / event-property | form | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindStatusEditor | src/web/app/settings-pages.js:246:26 |
| EVT-0530 | L3 | submit / event-property | form | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindStatusEditor | src/web/app/settings-pages.js:247:5 |
| EVT-0531 | L3 | click / event-property | testNotice | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindAndroidKeepalive | src/web/app/settings-pages.js:317:19 |
| EVT-0532 | L3 | click / event-listener | deps.view.querySelector('[data-keepalive-refresh]') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindAndroidKeepalive | src/web/app/settings-pages.js:324:5 |
| EVT-0533 | L3 | click / event-property | button | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindAndroidKeepalive | src/web/app/settings-pages.js:325:77 |
| EVT-0534 | L3 | change / event-property | runtimeSwitch | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindAndroidKeepalive | src/web/app/settings-pages.js:326:100 |
| EVT-0535 | L3 | change / event-property | details | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindAndroidKeepalive | src/web/app/settings-pages.js:328:16 |
| EVT-0536 | L3 | change / event-property | control | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindAndroidKeepalive | src/web/app/settings-pages.js:345:80 |
| EVT-0537 | L3 | click / event-property | testBtn | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindWebNotifications | src/web/app/settings-pages.js:394:7 |
| EVT-0538 | L3 | change / event-property | enabled | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindWebNotifications | src/web/app/settings-pages.js:410:7 |
| EVT-0539 | L3 | change / event-property | preview | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindWebNotifications | src/web/app/settings-pages.js:449:16 |
| EVT-0540 | L3 | click / event-property | retry | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindWebNotifications | src/web/app/settings-pages.js:450:14 |
| EVT-0541 | L3 | click / event-property | choose | settings, profile, skins, about, role-config, contact-settings, contact-permissions / previewProfileAvatar | src/web/app/settings-pages.js:503:5 |
| EVT-0542 | L3 | change / event-property | file | settings, profile, skins, about, role-config, contact-settings, contact-permissions / previewProfileAvatar | src/web/app/settings-pages.js:504:5 |
| EVT-0543 | L3 | click / event-property | form.querySelector('[data-avatar-remove]') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / previewProfileAvatar | src/web/app/settings-pages.js:523:5 |
| EVT-0544 | L3 | input / event-property | pat | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfileField | src/web/app/settings-pages.js:549:7 |
| EVT-0545 | L3 | click / event-property | overlay.querySelector('[data-copy-checkup]') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / openConnectionDiagnostics | src/web/app/settings-pages.js:555:5 |
| EVT-0546 | L3 | click / event-property | license | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindAboutCredits | src/web/app/settings-pages.js:573:5 |
| EVT-0547 | L3 | click / event-property | pick | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editChatBackground | src/web/app/settings-pages.js:690:5 |
| EVT-0548 | L3 | click / event-property | overlay.querySelector('#clear-chat-background') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editChatBackground | src/web/app/settings-pages.js:691:5 |
| EVT-0549 | L3 | change / event-property | file | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editChatBackground | src/web/app/settings-pages.js:692:5 |
| EVT-0550 | L3 | click / event-property | pick | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindProfileImage | src/web/app/settings-pages.js:727:5 |
| EVT-0551 | L3 | change / event-property | file | settings, profile, skins, about, role-config, contact-settings, contact-permissions / bindProfileImage | src/web/app/settings-pages.js:728:5 |
| EVT-0552 | L3 | click / event-property | remove | settings, profile, skins, about, role-config, contact-settings, contact-permissions / renderDraft | src/web/app/settings-pages.js:759:7 |
| EVT-0553 | L3 | input / event-property | pat | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:833:5 |
| EVT-0554 | L3 | input / event-property | roleNameInput | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:833:17 |
| EVT-0555 | L3 | input / event-property | remark | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:833:39 |
| EVT-0556 | L3 | click / event-property | choose | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:872:7 |
| EVT-0557 | L3 | click / event-property | clear | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRole | src/web/app/settings-pages.js:875:7 |
| EVT-0558 | L3 | change / event-property | overlay.querySelector('[name=voiceEnabled]') | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:897:5 |
| EVT-0559 | L3 | change / event-property | picker | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:898:24 |
| EVT-0560 | L3 | click / event-property | btn | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editRoleVoice | src/web/app/settings-pages.js:914:12 |
| EVT-0561 | L2 | click / event-property | retry | chat / paintTranscript | src/web/app/voice-session.js:43:68 |
| EVT-0562 | L2 | click / event-property | button | chat / openVoiceConfirm | src/web/app/voice-session.js:300:69 |
| EVT-0563 | L2 | click / event-property | card.querySelector('[data-voice-original]') | chat / openVoiceConfirm | src/web/app/voice-session.js:301:5 |
| EVT-0564 | L2 | click / event-property | card.querySelector('[data-voice-confirm]') | chat / openVoiceConfirm | src/web/app/voice-session.js:302:5 |
| EVT-0565 | L2 | input / event-property | card.querySelector('textarea') | chat / openVoiceConfirm | src/web/app/voice-session.js:303:5 |
| EVT-0566 | L1 | touchstart / event-listener | shell | global/shared / create | src/web/core/view-stack.js:190:7 |
| EVT-0567 | L1 | touchend / event-listener | shell | global/shared / create | src/web/core/view-stack.js:205:7 |
| EVT-0568 | L1 | click / event-listener | shell | global/shared / create | src/web/core/view-stack.js:213:7 |
| EVT-0569 | L1 | touchstart / event-listener | shell | global/shared / create | src/web/core/view-stack.js:243:7 |
| EVT-0570 | L1 | touchend / event-listener | shell | global/shared / create | src/web/core/view-stack.js:253:7 |

## 有限数据循环的逐项枚举

| ID | 实例数 | 每项值 | 路由 / 函数 | 源码 |
| --- | --- | --- | --- | --- |
| ENU-0001 | 1 | ["<expression>"] | /__android/settings / observeState | public/android-page.js:672:47 |
| ENU-0002 | 11 | ["location","file","music","shopping","group","tag","mute","gift","shake","nearby","redpacket"] | global/shared / <top-level> | public/app.js:82:42 |
| ENU-0003 | 1 | ["<expression>"] | auth / act | public/app.js:647:62 |
| ENU-0004 | 4 | [["chats","chat","消息"],["contacts","contacts","通讯录"],["discover","discover","发现"],["me","me","我"]] | chats, contacts, discover, me, auth / tabbar | public/app.js:1181:211 |
| ENU-0005 | 1 | ["<expression>"] | auth / capturePagePosition | public/app.js:1481:75 |
| ENU-0006 | 1 | ["<expression>"] | auth / rememberChatReading | public/app.js:1531:67 |
| ENU-0007 | 1 | ["<expression>"] | global/shared / captureAndroidPage | public/app.js:1636:23 |
| ENU-0008 | 3 | [["all","全部",0,"条未读消息"],["unread","未读","<expression>","个未读会话"],["pinned","置顶",0,"个置顶会话"]] | chats, auth / renderChatFilters | public/app.js:1980:67 |
| ENU-0009 | 2 | [true,false] | chats, auth / renderConversationGroups | public/app.js:1989:12 |
| ENU-0010 | 1 | ["<expression>"] | auth / seedConversationStates | public/app.js:2138:24 |
| ENU-0011 | 1 | ["<expression>"] | auth / patchChats | public/app.js:2142:71 |
| ENU-0012 | 2 | ["开始日期","结束日期"] | auth / exportChat | public/app.js:2264:24 |
| ENU-0013 | 1 | ["<expression>"] | auth / patchChatRows | public/app.js:2452:25 |
| ENU-0014 | 1 | ["<expression>"] | chat, auth / renderEmojiBoard | public/app.js:2529:18 |
| ENU-0015 | 1 | ["<expression>"] | auth / editableFormState | public/app.js:4194:18 |
| ENU-0016 | 3 | [0,1,2] | providers / renderRefSlots | public/engine-ui.js:683:17 |
| ENU-0017 | 2 | [["脸部参考图","<expression>","faceReferences"],["全身身材图","<expression>","bodyReferences"]] | providers / renderRoleReferences | public/engine-ui.js:698:49 |
| ENU-0018 | 2 | [["active","当前记忆"],["archived","已归档"]] | memories, providers / renderLifeMemories | public/engine-ui.js:858:19 |
| ENU-0019 | 2 | [["active","有效"],["archived","已归档"]] | memories, providers / renderRoleMemories | public/engine-ui.js:891:296 |
| ENU-0020 | 3 | [["cards","记忆卡片"],["recall","测试回忆"],["migrate","导入与备份"]] | memories, providers / renderRoleMemories | public/engine-ui.js:909:80 |
| ENU-0021 | 4 | [["text","文本"],["image","识图"],["audio","音频"],["tool_use","工具使用"]] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:988:96 |
| ENU-0022 | 1 | ["<expression>"] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / editModel | public/engine-ui.js:1019:50 |
| ENU-0023 | 1 | ["<expression>"] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / impForm.onsubmit | public/engine-ui.js:1510:28 |
| ENU-0024 | 1 | ["<expression>"] | moments, ledger, favorites, moment-album / renderOwnTimeline | public/features.js:178:48 |
| ENU-0025 | 1 | ["<expression>"] | moments, moment-album, ledger, wallet, favorites, services / ledgerFields | public/features.js:1118:433 |
| ENU-0026 | 1 | ["<expression>"] | moments, ledger, favorites, moment-album / editFavorite | public/features.js:1695:21 |
| ENU-0027 | 5 | ["全部","外出","居家","睡衣","运动"] | role-config, life-workbench / wardrobeCard | public/life-ui.js:124:93 |
| ENU-0028 | 1 | ["<expression>"] | role-config, life-workbench / momentsCard | public/life-ui.js:434:9 |
| ENU-0029 | 5 | ["","春","夏","秋","冬"] | role-config, life-workbench / perform | public/life-ui.js:694:110 |
| ENU-0030 | 1 | ["<expression>"] | global/shared / revision.onsuccess | public/local-cache.js:308:26 |
| ENU-0031 | 1 | ["<expression>"] | global/shared / checkpoint | public/message-pages.js:172:14 |
| ENU-0032 | 28 | [["compatible","OpenAI 兼容","","<expression>"],["pipi","屁屁自己的站","https://choupi.tech/v1","<expression>",{"builtin":true}],["choupi","屁屁云站","https://choupi.tech/v1","<expression>"],["deepseek","DeepSeek","https://api.deepseek.com/v1"],["openai","OpenAI","https://api.openai.com/v1","<expression>",{"protocols":["<expression>","<expression>"]}],["gemini","Gemini","https://generativelanguage.googleapis.com/v1beta/openai",["chat","embedding","stt"],{"sttProtocol":"audio-chat"}],["groq","Groq","https://api.groq.com/openai/v1",["chat","stt"],{"sttProtocol":"transcription"}],["gemini-native","Google Gemini","https://generativelanguage.googleapis.com/v1beta",["chat","image"],{"protocol":"<expression>"}],["qwen","通义千问","https://dashscope.aliyuncs.com/compatible-mode/v1",["chat","tts","stt","embedding"],{"bases":{"tts":"https://dashscope.aliyuncs.com/api/v1"}}],["wanx","通义万相","https://dashscope.aliyuncs.com/api/v1",["image"],{"imageProtocol":"async-task"}],["silicon","硅基流动","https://api.siliconflow.cn/v1","<expression>"],["anthropic","Anthropic Claude","https://api.anthropic.com/v1",["chat"],{"protocol":"<expression>"}],["ark","火山方舟（豆包）","https://ark.cn-beijing.volces.com/api/v3",["chat","image","embedding"]],["glm","智谱 GLM","https://open.bigmodel.cn/api/paas/v4",["chat","image","embedding"]],["moonshot","Moonshot Kimi","https://api.moonshot.cn/v1"],["minimax","MiniMax","https://api.minimax.cn/v1",["chat","tts"]],["openrouter","OpenRouter","https://openrouter.ai/api/v1",["chat","image","embedding"],{"imageProtocol":"chat-image"}],["gitee","Gitee AI（模力方舟）","https://ai.gitee.com/v1",["chat","image","embedding","rerank"]],["ollama","Ollama","http://127.0.0.1:11434/v1",["chat","embedding"],{"allowNoKey":true}],["mimo","小米 MiMo","https://api.xiaomimimo.com/v1",["stt"]],["breezeblue","BreezeBlue","https://api.breeze.blue/v1",["tts"]],["fish-audio","Fish Audio","https://api.fish.audio/v1",["tts"]],["volcengine-tts","火山引擎语音","https://openspeech.bytedance.com/api/v1",["tts"],{"description":"在额外参数中填写 app.appid 和 app.cluster，API Key 填访问令牌。"}],["gpt-sovits","GPT-SoVITS","http://127.0.0.1:9880",["tts"],{"allowNoKey":true,"description":"音色 ID 填服务端参考音频路径。免密需运行端授权。"}],["elevenlabs","ElevenLabs","https://api.elevenlabs.io/v1",["tts"]],["azure-tts","Azure 语音","https://eastasia.tts.speech.microsoft.com",["tts"],{"description":"按资源所在区域修改地址。若使用自建兼容 Edge 语音网关请选 OpenAI 兼容或自定义 HTTP。"}],["custom-http","自定义 HTTP","",["tts"],{"description":"通过额外参数 path 指定相对路径，fields 映射文字、音色和模型字段。"}],["rerank-api","自定义重排序","",["rerank"]]] | global/shared / <top-level> | public/model-protocols.js:10:19 |
| ENU-0033 | 1 | ["<expression>"] | engine-home, providers / captureDrafts | public/model-settings.js:1555:12 |
| ENU-0034 | 3 | [["setting","设定"],["visual","形象参考"],["voice","声音与模型"]] | role-personas, role-persona-detail / renderDetail | public/personas.js:223:76 |
| ENU-0035 | 2 | [{"id":"","name":"全部设定"},"<expression>"] | role-personas, role-persona-detail / move | public/personas.js:1135:49 |
| ENU-0036 | 3 | [1,3,5] | global/shared / rgb | public/phone-frame.js:71:41 |
| ENU-0037 | 1 | ["<expression>"] | role-reminders, engine-module:scheduler / readSchedule | public/reminder-ui.js:171:79 |
| ENU-0038 | 4 | ["春","夏","秋","冬"] | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:90:293 |
| ENU-0039 | 1 | ["<expression>"] | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:92:21 |
| ENU-0040 | 3 | [["all","全部状态"],["success","成功"],["error","失败"]] | engine-usage / pickStatus | public/usage-ui.js:216:48 |
| ENU-0041 | 2 | [["all","全部用途"],"<expression>"] | engine-usage / pickPurpose | public/usage-ui.js:217:49 |
| ENU-0042 | 1 | ["<expression>"] | engine-usage / pickPurpose | public/usage-ui.js:217:68 |
| ENU-0043 | 1 | ["<expression>"] | role-config:wardrobe / node.querySelector('fieldset').onchange | public/wardrobe-import.js:130:21 |
| ENU-0044 | 3 | ["朋友圈","收藏","记忆"] | global-search / renderGlobalSearch | src/web/app/chat-actions.js:211:852 |
| ENU-0045 | 5 | [["image","图片"],["link","链接"],["voice","语音"],["payment","交易"],["forward","合并转发"]] | chat-search / renderChatSearch | src/web/app/chat-actions.js:215:655 |
| ENU-0046 | 2 | [["foregroundSound","新消息提示音"],["foregroundVibration","振动"]] | android-keepalive / renderAndroidKeepalive | src/web/app/settings-pages.js:298:64 |
| ENU-0047 | 3 | [["地区","<expression>"],["个性签名","<expression>"],["来源","由你添加"]] | contact-more / renderContactMore | src/web/app/settings-pages.js:462:183 |
| ENU-0048 | 2 | [["male","男"],["female","女"]] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / editProfileGender | src/web/app/settings-pages.js:780:95 |
| ENU-0049 | 1 | ["<expression>"] | global/shared / captureScroll | src/web/core/view-stack.js:43:31 |
| ENU-0050 | 1 | ["<expression>"] | global/shared / deactivateIds | src/web/core/view-stack.js:50:27 |
| ENU-0051 | 2 | ["<expression>","<expression>"] | global/shared / activate | src/web/core/view-stack.js:95:28 |
| ENU-0052 | 3 | [["currentPassword","当前密码","current-password"],["newPassword","新密码","new-password"],["confirmPassword","再次输入新密码","new-password"]] | account-security / password | public/account-ui.js:16:11 |
| ENU-0053 | 3 | [["all","全部",0],["unread","未读","<expression>"],["pinned","置顶",0]] | global/shared / renderChatsPreview | public/app.js:2114:11 |
| ENU-0054 | 1 | ["<expression>"] | global/shared / renderContacts | public/app.js:2210:11 |
| ENU-0055 | 3 | [["search","search","搜索表情"],["all","smile","所有表情"],["favorites","heart","收藏表情"]] | global/shared / renderEmojiBoard | public/app.js:2531:11 |
| ENU-0056 | 2 | ["<expression>","<expression>"] | global/shared / searchable | public/chat-text.js:8:11 |
| ENU-0057 | 6 | [{"key":"boundary","label":"日程换日时间","type":"time","hint":"按屁屁机设置的时区。格式如 07:00。"},{"key":"routineJitterMinutes","label":"起床和入睡浮动","unit":"分钟","hint":"每天略有变化，填 0 则不浮动。"},{"key":"surpriseProbability","label":"生活小插曲概率","unit":"%","hint":"日程有合适空档时，角色有机会临时改变安排。"},{"key":"chatChangeEnabled","label":"聊天可调整日程","type":"checkbox","hint":"比如聊着说好早点睡，角色可以调整晚上的安排。"},{"key":"outfitNoRepeatDays","label":"穿搭避重复","unit":"天","hint":"衣柜有合适的备选时，优先选最近没穿过的。"},{"key":"referenceHistoryDays","label":"参考过去的日程","unit":"天","hint":"生成时参考最近的日程记录，延续之前的安排。"}] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | public/engine-ui.js:23:9 |
| ENU-0058 | 3 | [{"title":"陪伴与互动","items":["outreach","scheduler","schedule","actions"]},{"title":"声音、拍照与记忆","items":["voice","selfie","memory"]},{"title":"聊天手感","items":["waiting","segments"]}] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | public/engine-ui.js:176:9 |
| ENU-0059 | 3 | [{"id":"quiet","title":"安静少打扰","sub":"2~4小时\n每日最多2次","minIdleMinutes":120,"maxIdleMinutes":240,"dailyMaxPerRole":2},{"id":"normal","title":"适中推荐","sub":"1~1.5小时\n每日最多5次","minIdleMinutes":60,"maxIdleMinutes":90,"dailyMaxPerRole":5},{"id":"lively","title":"热情黏人","sub":"25~45分钟\n每日最多10次","minIdleMinutes":25,"maxIdleMinutes":45,"dailyMaxPerRole":10}] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | public/engine-ui.js:228:9 |
| ENU-0060 | 3 | [{"id":"fast","title":"稍快","sub":"0.6~1.5 秒","minSeconds":0.6,"maxSeconds":1.5},{"id":"normal","title":"自然适中","sub":"1.5~3.5 秒","minSeconds":1.5,"maxSeconds":3.5},{"id":"slow","title":"慢一点","sub":"3.0~6.0 秒","minSeconds":3,"maxSeconds":6}] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | public/engine-ui.js:233:9 |
| ENU-0061 | 3 | [{"value":"light","count":5,"title":"精简省流","sub":"最多 5 条"},{"value":"balanced","count":8,"title":"均衡推荐","sub":"最多 8 条"},{"value":"deep","count":12,"title":"细腻详尽","sub":"最多 12 条"}] | engine-home, providers, engine-functions, engine-module, role-stickers, role-reminders, role-references, role-schedule, memories / <top-level> | public/engine-ui.js:238:9 |
| ENU-0062 | 9 | ["餐饮","购物","交通","居家","娱乐","医疗","学习","工资","其他"] | moments, moment-album, ledger, wallet, favorites, services / <top-level> | public/features.js:7:9 |
| ENU-0063 | 1 | ["<expression>"] | moments, moment-album, ledger, wallet, favorites, services / renderLedger | public/features.js:1110:11 |
| ENU-0064 | 6 | [["name","名字","给这位朋友起个名字"],["wechatId","屁屁机号","填写屁屁机号"],["voiceMode","启用语音"],["region"],["bio","个性签名","TA 的一句话介绍"],["patText","拍一拍"]] | role-config:basic / <top-level> | public/life-basic.js:6:9 |
| ENU-0065 | 8 | [{"key":"basic","label":"基础配置","icon":"me","render":"<expression>"},{"key":"schedule","label":"日程","icon":"calendar","render":"<expression>"},{"key":"interaction","label":"主动信息","icon":"chat","render":"<expression>"},{"key":"memory","label":"记忆","icon":"book"},{"key":"stickers","label":"表情包","icon":"smile"},{"key":"photo","label":"照片","icon":"image","render":"<expression>"},{"key":"wardrobe","label":"衣柜","icon":"wardrobe","render":"<expression>"},{"key":"moments","label":"朋友圈","icon":"moments","render":"<expression>"}] | role-config, life-workbench / <top-level> | public/life-ui.js:7:9 |
| ENU-0066 | 6 | [{"id":"chat","label":"对话","use":"对话模型"},{"id":"tts","label":"发语音","use":"发语音模型"},{"id":"image","label":"生图","use":"生图模型"},{"id":"stt","label":"语音转文字","use":"语音转文字模型"},{"id":"embedding","label":"嵌入","use":"嵌入模型"},{"id":"rerank","label":"重排序","use":"重排序模型"}] | engine-home, providers / <top-level> | public/model-settings.js:17:9 |
| ENU-0067 | 4 | [{"id":"compatible","name":"OpenAI 兼容","base":"","kinds":["chat","image","tts","stt","embedding","rerank"],"protocol":"openai-compatible"},{"id":"deepseek","name":"DeepSeek","base":"https://api.deepseek.com/v1","kinds":["chat"],"protocol":"openai-compatible"},{"id":"openai","name":"OpenAI","base":"https://api.openai.com/v1","kinds":["chat","image"],"protocol":"openai-compatible","protocols":["openai-compatible","openai-responses"]},{"id":"silicon","name":"硅基流动","base":"https://api.siliconflow.cn/v1","kinds":["chat","stt","embedding","rerank"],"protocol":"openai-compatible"}] | engine-home, providers / <top-level> | public/model-settings.js:65:9 |
| ENU-0068 | 4 | [{"id":"pipi","label":"对话模型"},{"id":"pipi-voice","label":"语音模型"},{"id":"pipi-image","label":"GPT画图模型"},{"id":"pipi-auxiliary","label":"辅助模型"}] | engine-home, providers / <top-level> | public/model-settings.js:93:9 |
| ENU-0069 | 6 | ["image","audio","tools","maxContextTokens","maxInputTokens","maxOutputTokens"] | engine-home, providers / mergeDeclarations | public/model-settings.js:178:11 |
| ENU-0070 | 3 | [{"id":"light","title":"省流模式","sub":"更省额度","strategy":"summary","triggerRatio":0.55,"keepRecentRatio":0.25},{"id":"balanced","title":"均衡推荐","sub":"默认推荐","strategy":"summary","triggerRatio":0.7,"keepRecentRatio":0.3},{"id":"long","title":"长记忆","sub":"留更多原话","strategy":"summary","triggerRatio":0.85,"keepRecentRatio":0.4}] | engine-home, providers / <top-level> | public/model-settings.js:1183:9 |
| ENU-0071 | 6 | [["today","今天"],["history","历史"],["profile","生活档案"],["wardrobe","衣柜"],["events","事项"],["settings","设置"]] | role-config:schedule, role-schedule / <top-level> | public/schedule-ui.js:11:9 |
| ENU-0072 | 4 | [{"value":"follow_persona","label":"跟随人设","detail":"顺应人设的作息与世界观，不强制固定睡眠时间"},{"value":"day_normal","label":"正常","detail":"22:00–01:30入睡，06:30–10:00起床"},{"value":"night_owl","label":"夜猫子","detail":"01:30–04:00入睡，09:30–12:30起床"},{"value":"free","label":"自由","detail":"按人设安排，可夜班或白天睡觉"}] | role-config:schedule, role-schedule / <top-level> | public/schedule-ui.js:12:9 |
| ENU-0073 | 10 | [["identity","身份与生活背景"],["living","居住环境"],["routineWorkday","工作日习惯"],["routineRestday","休息日习惯"],["weeklyFixed","每周固定安排"],["periodic","周期性安排"],["vacations","假期与休假"],["socialCircle","社交圈"],["hobbiesPlaces","爱好与常去场所"],["phoneHabits","使用手机的习惯"]] | role-config:schedule, role-schedule / <top-level> | public/schedule-ui.js:25:9 |
| ENU-0074 | 3 | [["生活背景",["identity","living"]],["作息与安排",["routineWorkday","routineRestday","phoneHabits","weeklyFixed","periodic","vacations"]],["社交与兴趣",["socialCircle","hobbiesPlaces"]]] | role-config:schedule, role-schedule / <top-level> | public/schedule-ui.js:26:9 |
| ENU-0075 | 1 | ["<expression>"] | role-config:schedule, role-schedule / editWardrobe | public/schedule-ui.js:109:48 |
| ENU-0076 | 1 | [{"value":"full","label":"完整"}] | global/shared / <top-level> | public/skins.js:24:9 |
| ENU-0077 | 4 | [{"value":"7","label":"7 天"},{"value":"30","label":"30 天"},{"value":"90","label":"90 天"},{"value":"forever","label":"永久"}] | storage / <top-level> | public/storage-ui.js:5:9 |
| ENU-0078 | 5 | [["all","总用量"],["1","今天"],["7","7天"],["15","15天"],["30","一个月"]] | engine-usage / <top-level> | public/usage-ui.js:5:9 |
| ENU-0079 | 4 | ["外出","居家","睡衣","运动"] | role-config:wardrobe / <top-level> | public/wardrobe-import.js:4:9 |
| ENU-0080 | 4 | ["春","夏","秋","冬"] | role-config:wardrobe / <top-level> | public/wardrobe-import.js:4:42 |
| ENU-0081 | 14 | [["happy","美滋滋","statusHappy"],["daze","发呆","statusDaze"],["busy","忙","statusBusy"],["focus","学习","statusFocus"],["fish","摸鱼","statusFish"],["work","搬砖","statusWork"],["travel","出差","statusTravel"],["exercise","运动","statusExercise"],["coffee","喝咖啡","statusCoffee"],["rest","休息","statusRest"],["music","听歌","statusMusic"],["game","玩游戏","statusGame"],["sleep","睡觉","statusSleep"],["other","其他","statusOther"]] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:15:9 |
| ENU-0082 | 5 | [["心情想法",["happy","daze"]],["工作学习",["busy","focus","fish","work","travel"]],["活动",["exercise","coffee"]],["休息",["rest","music","game","sleep"]],["其他",["other"]]] | settings, profile, skins, about, role-config, contact-settings, contact-permissions / modules.settingsPages | src/web/app/settings-pages.js:16:9 |

## L1–L4 新皮肤完整验收跑单

所有唯一记录都按优先级列入以下跑单；JSON 可按 priority 筛选实际 ID。每行均检查水滴与经典，390×844 与 320×640；按钮需点按，表单需输入长中文与空值，折叠需展开，浮层需关闭/返回并检查父层恢复。触控区 ≥44×44；文字对比度 ≥4.5:1，图标/关键边框 ≥3:1。

| 优先级 | 范围 | 唯一源码记录数 | 额外必测状态 |
| --- | --- | --- | --- |
| L1 | 全局壳层、认证、底栏、四个主 Tab | 594 | loading/离线/空态/未读99+/搜索/一级返回 |
| L2 | 聊天、信息、搜索、语音与消息菜单 | 262 | 文本/语音/图片/表情/引用/转发/转账/红包；录音三态；语音确认卡；长按/多选 |
| L3 | 全站表单、模型、好友配置、世界书、设定、设置 | 1876 | 字段帮助/错误/禁用；select/picker；全部 details；嵌套编辑器；每个分页 |
| L4 | 朋友圈、钱包、记账、用量、提醒、特殊页 | 447 | 空/已有数据/错误/加载；分页/筛选；上传/撤销/弹层层级 |

### 每一项的验收记录字段

`registryId, route, routeArg, trigger, skin, viewport, wallpaper, state, screenshot, bounds, computedStyle, interactionResult, verdict, reason`。verdict 只能由真实截图/量测写 PASS 或 FAIL；没打开就是 NOT_RUN，平台/服务条件欠缺就是 BLOCKED。

### 明确尚需运行绑定的覆盖缺口

1. 所有 records 当前状态是 STATIC_ONLY；本清单没有把静态枚举写成视觉验收通过。
2. 417 个模板位置包含动态属性；19 个图标引用含动态名称/索引，需要运行时绑定具体值。
3. 引擎模块真实 ID：waiting, schedule, voice, selfie, outreach, life-moments, memory, segments, actions, compression, caption, scheduler。其中 caption 进入 engine-module 时重定向 engine-home；life-moments/compression 等是否出现在功能入口取决于 registry 的 page 元数据，不能只凭模块存在断言访客能进入。
4. 好友配置分页：basic、schedule、interaction、memory、stickers、photo、wardrobe、moments；关联世界书是独立选择弹层。实际 roleId 必须取运行夹具 state.roles[].id，禁止凭空填 1/2 后落回主屏误报通过。
5. CSS 伪元素、系统原生媒体/文件选择界面、原生 Android 设置 UI 不能只靠模板列举证明显示效果；需平台运行。Android 已打包副本本轮不计入 Web 源码总数。

## CSS 皮肤覆盖静态漏洞扫描（水滴液态玻璃防漏网红线）

本节由扫描脚本自动从全站 CSS 规则反查生成：发现 **57** 条非水滴 CSS 的经典不透明白/灰底色规则尚未在水滴皮肤中显式覆盖，**3** 处水滴卡片规则仍挂载 `--ui-card-filter`（none）而未启用单层雾感。

| 文件与行号 | 目标选择器 Token | 经典底色声明 | 规则片段 |
| --- | --- | --- | --- |
| public/android-page.css:4 | .reconnecting | background:var(--bg,#f5f5f5) | .offline-banner.reconnecting |
| public/android-page.css:13 | .android-offline-chat | background:var(--card,#fff) | .android-offline-chat |
| public/android-page.css:14 | .android-offline-message | background:var(--card,#fff) | .android-offline-message |
| public/classic-chat.css:259 | .classic-inline-more | background:#f2f3f5 | body #view[data-route="chat"] .classic-inline-more:hover |
| public/classic-chat.css:259 | .classic-inline-more | background:#f2f3f5 | body .view-stack-layer[data-route="chat"] .classic-inline-more:hover |
| public/classic-entries.css:27 | .classic-entry-person | background:#f4f5f5 | body #overlay .classic-entry-person:active |
| public/classic-settings.css:231 | .add-sticker | background:#fafbfb | body .pt-basic-root .life-stickers .sticker-grid .add-sticker |
| public/engine.css:372 | .lm-import-error | background:#fff3ed | .engine-content .lm-import-error |
| public/global-ui.css:329 | .empty-state | background:linear-gradient(#c8ccd3,#c8ccd3) 50% 38% / 24px 2px no-repeat,linear-gradient(#c8ccd3,#c8ccd3) 40% 60% / 14px 2px no-repeat | #view .empty-state::before |
| public/global-ui.css:329 | .empty-state | background:linear-gradient(#c8ccd3,#c8ccd3) 50% 38% / 24px 2px no-repeat,linear-gradient(#c8ccd3,#c8ccd3) 40% 60% / 14px 2px no-repeat | .phone-shell > .view-stack-layer .empty-state::before |
| public/global-ui.css:2464 | .receipt-file-label | background:var(--bg-pressed,#e0e8e6) | #overlay .receipt-file-label:active |
| public/life-ui.css:121 | .life-error | background:#fff0ef | .life-error |
| public/life-ui.css:360 | .add-sticker | background:#fafafa | .life-stickers .sticker-grid .add-sticker |
| public/model-settings.css:498 | .edit-field-select | background:var(--repo-field,#f5f6f8) | .model-ui .edit-field-select select |
| public/model-settings.css:551 | .model-test-thumb | background:#fff | .model-test-thumb |
| public/moon-controls.css:129 | .life-crop-confirm | background:#d6dfc8 | html[data-skin="moon"] .life-crop-dialog .life-crop-confirm |
| public/native.css:172 | .voice-record | background:#fff | #view .voice-record |
| public/native.css:172 | .voice-record | background:#fff | .view-stack-layer .voice-record |
| public/native.css:468 | .new-friend-accept | background:#f2f2f2 | #view .new-friend-accept |
| public/native.css:468 | .new-friend-accept | background:#f2f2f2 | .view-stack-layer .new-friend-accept |
| public/native.css:516 | .form-button | background-color:#ececec | #view button:not(:disabled):active.form-button |
| public/native.css:516 | .panel-item | background-color:#ececec | #view button:not(:disabled):active.panel-item |
| public/native.css:516 | .emoji-tab | background-color:#ececec | #view button:not(:disabled):active.emoji-tab |
| public/native.css:516 | .role-tool | background-color:#ececec | #view button:not(:disabled):active.role-tool |
| public/native.css:516 | .form-button | background-color:#ececec | .view-stack-layer button:not(:disabled):active.form-button |
| public/native.css:516 | .panel-item | background-color:#ececec | .view-stack-layer button:not(:disabled):active.panel-item |
| public/native.css:516 | .emoji-tab | background-color:#ececec | .view-stack-layer button:not(:disabled):active.emoji-tab |
| public/native.css:516 | .role-tool | background-color:#ececec | .view-stack-layer button:not(:disabled):active.role-tool |
| public/native.css:516 | .form-button | background-color:#ececec | #overlay button:not(:disabled):active.form-button |
| public/native.css:516 | .panel-item | background-color:#ececec | #overlay button:not(:disabled):active.panel-item |
| public/native.css:516 | .emoji-tab | background-color:#ececec | #overlay button:not(:disabled):active.emoji-tab |
| public/native.css:516 | .role-tool | background-color:#ececec | #overlay button:not(:disabled):active.role-tool |
| public/personas.css:161 | .rp-city-sheet | background:#f5f6f6 | html body #overlay > .page-editor.rp-city-sheet |
| public/personas.css:165 | .rp-city-sheet | background:#f6f3e9 | html[data-skin=moon] body #overlay > .page-editor.rp-city-sheet |
| public/personas.css:225 | .rp-writer | background:#fff | html body #overlay .page-editor.rp-writer |
| public/schedule-ui.css:39 | .schedule-error | background:#fff3f2 | .schedule-panel .schedule-error |
| public/storage-ui.css:46 | .media-expired | background:#d9dcde | .image-stage.media-expired |
| public/styles.css:144 | .btn-danger | background:var(--bg-surface) | .btn-danger |
| public/styles.css:144 | .danger-btn | background:var(--bg-surface) | .danger-btn |
| public/styles.css:252 | .message-select | background:var(--bg-surface) | .message-select |
| public/styles.css:286 | .compose-input | background:#fff | .compose-input |
| public/styles.css:304 | .voice-record | background:#fff | .voice-record |
| public/styles.css:305 | .recording | background:#fff0f0 | .voice-record.recording |
| public/styles.css:325 | .pipi-skeleton | background:#eceef1 | .pipi-skeleton |
| public/styles.css:380 | .tap-feedback | background-color:#ececec | .tap-feedback:active |
| public/styles.css:537 | .voice-record | background:#f7f7f7 | .voice-record |
| public/styles.css:538 | .recording | background:#dedede | .voice-record.recording |
| public/styles.css:695 | .emoji-grid | background:#ddd | .emoji-grid button:active |
| public/styles.css:939 | .unavailable-media | background:#e1e3e5 | .unavailable-media |
| public/voice-hold.css:6 | .vg-hold | background:#dedede | .vg-hold[aria-pressed="true"] |
| public/voice-warehouse.css:341 | .vw-sheet-error | background:var(--danger-soft, #fff0f0) | .vw-sheet-error |
| public/voice-warehouse.css:895 | .vw-fetch-action | background:var(--accent-soft, #e8f8ef) | .vw-fetch-action |
| public/worldbooks.css:78 | .wb-tester-input | background:var(--pt-card,#fff) | #overlay .wb-preview-sheet .wb-tester-input |
| public/worldbooks.css:82 | .wb-preview-sheet | background:#fffdf6 | html[data-skin=moon] body #overlay>.page-editor.wb-preview-sheet |
| public/worldbooks.css:91 | .wb-tester-select | background:#f7f7f7 | .wb-tester-select |
| public/worldbooks.css:92 | .wb-tester-input | background:#f7f7f7 | .wb-tester-input |
| public/worldbooks.css:195 | .wb-writer | background:#fffdf4 | html[data-skin=moon] body #overlay > .page-editor.wb-writer |

### 仍挂载 `--ui-card-filter`（无雾感）的水滴卡片区块

| 文件与行号 | 代码片段 |
| --- | --- |
| public/android-page.css:54 | html[data-skin="waterdrop"] .android-keepalive-card |
| public/skins.css:145 | html[data-skin="waterdrop"] .skin-dock |
| public/waterdrop-settings.css:50 | html[data-skin="waterdrop"] body .pt-profile .lb-image-cover .lb-image-action |

## 扫描文件对账

| 文件 | bytes | 唯一源码记录数 | SHA-256 |
| --- | --- | --- | --- |
| public/acceptance.css | 9457 | 0 | 218440d14ca47cacf251bd561c12d38c7239cab7e4680166b060425d4a8726f2 |
| public/account-ui.js | 4275 | 18 | 5ce93e2841c475d1bf9fae181052d6135b8a91e19f4c13a62d94808f7f91eddf |
| public/android-page.css | 17332 | 0 | ec23157f92b38b0bee2a2e2418f6bc3ec5aaac2160cc7c4d885538d47001ad40 |
| public/android-page.js | 75601 | 27 | 994b99097fc5b2fcaca82737eedfc866623c8e5adb3c09c6605fdf891313bd93 |
| public/app.js | 389905 | 554 | dd9ad2ac6de48a12be6b784bfdd5fc0fa51b77f575cf3c36fd271e5a620f5878 |
| public/audio-input.js | 8316 | 0 | f15e9dbcfcc247709c9134181435ff6e9c0a937b4bb280647550c7122b6435f7 |
| public/browser-compat.js | 11068 | 7 | 76c542ad6c35c9e6bf323c7c566ee54282115bca19eecbe8b846b2948f22449c |
| public/chat-details.css | 6450 | 0 | 00c3de8f981e66a945aa12360932b069e29e6a4b81aeedd908343ee19477ca30 |
| public/chat-readiness.js | 5305 | 0 | 2cfdcb3277e8c70a0f58bd7b883cac7865eb6f7ea14c1b42df9f5668583121fb |
| public/chat-text.js | 670 | 0 | c37ec64be9781567222cb877c293931c5165e5eb6994410466f9e27ba104b117 |
| public/classic-chat.css | 36972 | 0 | e4b6d9b72bddd2769779ff8f81dd32bcd6f31698a0adb794b7f36450b49e7966 |
| public/classic-controls.css | 8076 | 0 | 773b1b5576a03d77af88967176bbcaaafd8f56585753b6d504a5ea417311d314 |
| public/classic-entries.css | 3123 | 0 | 1b17763af7dd1cb15ae53ac3b6e10438c0bdae09c6af3c611e129c08d27dd6ff |
| public/classic-entries.js | 4667 | 19 | 98e3c4c5c42e43b4619431ea418e9ea5f700cad7f2cd10a6fcebecca8cd13f86 |
| public/classic-payments.css | 33950 | 0 | 2ddb530f98d0271b41eb0709378eecc5801700f8bd69e61305d0d56d2a6ab539 |
| public/classic-settings.css | 73599 | 0 | fd49d4f40f51240bb64d87445b3905533fa2f1481a3e1ab6f8dec18c6467f6bd |
| public/classic-social.css | 23307 | 0 | 8134539c85672ec92dbfb92678904a8d72e72f5d8caea3e5365fd71093c2f760 |
| public/client-protocol.js | 2110 | 0 | aa4cb6a5810cb1efc49a9e3a5d72aafb7a0191d4baa26159ab8423211c53d9e6 |
| public/composer.css | 4673 | 0 | 42f0e434b3a9b3ba6ee563eba7a824204358df84f9480da96458b2f649722d6c |
| public/connection-state.js | 14859 | 0 | a3a7a0fc4b8d544a549205dd44ecc3c32626517f904a7b98a112253cffdbbd4a |
| public/contact-icons.css | 4047 | 0 | a714f34dd71f86f89ec81e5aff49640b88e3dd7acb7a72f988bfc6f2bdf54e1f |
| public/device-cache.js | 3215 | 0 | 8dc3c2611c01980f16662f1f85a33b98c287a2c6ae28e93ade34f963d69fd536 |
| public/emoji.js | 12560 | 0 | 79e34843964ab4f12b6217d47ee3f6641e7773a0c4b72bbddb87c5aedc54a854 |
| public/engine-ui.js | 130869 | 297 | bd47e742a856bbbd5e4607dc6b2df10139658fa3cc2c231e32ce10ffee164f76 |
| public/engine.css | 29938 | 0 | 61223b1cef6b95743d4eb5d1e9d25c95ba20eb18b04762651aec69904370015b |
| public/features.css | 67327 | 0 | dcf1346ae07a9b794257a39b347fc74b315d734d9e7494e35ddeea7760150751 |
| public/features.js | 149880 | 386 | 17dbff253ce526353755f3d6547a05460d281e6e8896efb848da548fdca2248c |
| public/first-use-notice.css | 2880 | 0 | 10dec046eae8f18b4b3a07d2886a78d3eaec492586f003653b1efea5b71855c3 |
| public/first-use-notice.js | 4505 | 10 | 59e22affe7279eb9c9ed9108d0f5b51e1860d7ff274f2e33cf01df7f61e45c25 |
| public/global-ui.css | 232803 | 0 | 0fa695dec193aa7ee5f75e5c0d5c305eeae8c242f51ce2a530bd9beb2afe903e |
| public/history-search.js | 5537 | 6 | 6bbb231d6f9e00d2302bab8117a20682481b0406a81211c37771a915143b8164 |
| public/index.html | 8968 | 10 | f64eb9cd64338457d7cc5da45c87b46ba8581d972520bfb826c81bcdeffc01e7 |
| public/interaction-compat.css | 1597 | 0 | 2d2cc4f3a9b247d49a916bcc8167d3e3b11845b8308cdef212acdc0d171ac4d5 |
| public/life-basic.css | 7959 | 0 | 7582a22f543504279de6e538c8349e47fb0754c1b8355b749bf62ee7231f6751 |
| public/life-basic.js | 9190 | 31 | d9a335e0fce9f203d065aeed9671851ce7e21ef25874e2eb5033e27a4610d60a |
| public/life-crop.css | 2838 | 0 | ee01ee74652723d2cadbadb0e57484ddb0b7372ff5c780449e70216a67efe5c1 |
| public/life-crop.js | 19770 | 15 | 1b29b824cc7953fdfdc95ef6a10ac0cd514b13086b5fe30473fe7e2acec1ebe0 |
| public/life-preview.html | 3398 | 1 | 41f3c94e034602a6b83ddedd157dd0a1cbe0ee7843135f86f1497e89fe822370 |
| public/life-timeline.css | 3030 | 0 | 95f6fa631f5c1183a388854021935475d31b509cda01cd0b5ad49b5dd14919c1 |
| public/life-ui.css | 28750 | 0 | bd828ad422d137ef343fc0948db9c3f4bd553acab51a347b06bf167ee9f500cd |
| public/life-ui.js | 57859 | 124 | dd68f021c9ee872d5b22333905d6d75ede0251ddfb1b499462b46c1ae7e6c015 |
| public/local-cache.js | 49508 | 7 | 6bce3b0ff84c89117e161b41df2e685a471720a59ddb83bed4e9f386dcb96df4 |
| public/message-limit.js | 914 | 1 | 76f3ea07c033cea218799af4032b661a25b9ab3e56cdcf99600aa9f17ef7d8dd |
| public/message-pages.js | 10405 | 0 | 0233170430d6ff06b0b47edb4819293f89796e358d82025aeb4f7e6f721876bd |
| public/model-protocols.js | 10074 | 0 | cc6be9bc700cd32105300906114b6467a8b13e25073698f5fb14ec4c49eb0627 |
| public/model-settings.css | 44658 | 0 | 2d62df0aa7cfaad6364eefedfcd4719861bd81ba4b1bf8154080ed0a0ae2ab67 |
| public/model-settings.js | 105955 | 171 | 33452b5e323053da8142f61886bf716779355da7ba273074149f0228cf6b3ef3 |
| public/moment-visibility.js | 700 | 0 | b30a11f2977bb1ff45449788f45b67c65f11b225cafc8e7ebbf6a702d71c8f82 |
| public/moon-chat.css | 55799 | 0 | a10fe4cde0fd867c0929ea5c1cc666054b4bf89516d17ec3e70b1a6082997e8a |
| public/moon-controls.css | 15504 | 0 | 9736d586dbb6c57a7b890268075d9e87abc369c6d8523008247a282a0a13071b |
| public/moon-features.css | 31504 | 0 | 3302b8796bc492e418ed82f26602af7d6a2db2881687fde997eafbb3280cb99c |
| public/moon-settings.css | 60156 | 0 | d30e2d6d5b6d9fb3451a83ff7215f714d42c7bbd3a8cd45914abec9730bfdc21 |
| public/moon-shell.css | 20332 | 0 | 6c3889953c4586d2310d2624bedab7e2c079042e89fe479204c5d20bfc0c701c |
| public/moon.css | 10233 | 0 | 734b92dcad5d520abe6537d62783b578a30cb46525436f71a99eed726ce916ea |
| public/native.css | 41866 | 0 | 3af50c70469daa52c9731eb027baebbfeab586e7a8e9603db6bcd6fb290e9031 |
| public/navigation.css | 1314 | 0 | 871d782383677313215137fa6e1a0f9edef3f52476b66a8a34dc36ff806f0d57 |
| public/network-request.js | 9369 | 0 | 9a31243118937cd7d94615411aba5dd0cd492e2a6db2673b852d206cbfd8a1df |
| public/personas.css | 26550 | 0 | a16c26c95754f264201f5db4e42586d171147cf12f94d4cda5b926520e0540df |
| public/personas.js | 76138 | 228 | a6e8edde70670af6cef6d9a7849b24055283721a5ed348ec4d5c7d9847580534 |
| public/phone-frame.css | 4673 | 0 | a42c97d7e5552f950c89af9a36d9c35d7eedad8a14a4fe2f3bd4e8bdc5f38cb4 |
| public/phone-frame.js | 13324 | 5 | fdee753425c7abad82bc39ceaf132dc5fa4c17d2d87b0104ab8594027570455c |
| public/picker-sheet.css | 8851 | 0 | e62621f905d0b39d5f84edd0f5a9c70d98424aaef7b23a71b5b3a70b8b5d6432 |
| public/picker-sheet.js | 10728 | 20 | 1e5e515fb12d128b87325f875636e0a1e734bde06bdeefc5e92787cea0395713 |
| public/redpacket.css | 6816 | 0 | 3e8513d01a434a9618f791852e434c56363e503f00f7f8e043cbddc0b074bed7 |
| public/reminder-ui.js | 15554 | 42 | 7e3a6ffd7aced0d8dd63177758188f14bfd4330c7a3ff01fff26249d187d5cf2 |
| public/schedule-ui.css | 6753 | 0 | 374458f070a9949fdd99dc26eb74b7cd003e1d9a0a77fca3b07f10912afd42f3 |
| public/schedule-ui.js | 34516 | 149 | b4546c7d707902f0a7182cd253bfe4ec86d210bb76b4f08faa546b9d7b363c17 |
| public/skins.css | 15372 | 0 | ea8c919296f811d51544c49b32771f742f14812d646a94f74058be547abbff57 |
| public/skins.js | 5635 | 2 | d561ff1d658e7ae1b92b79f0850362ce5671b5fc219518ef8e9fc147ab4f49de |
| public/state-sync.js | 24794 | 0 | b8c9ab9ad6a85429996f4f0c13f4f82ef9192bfa29d2deb75c4c5c0cd50b7e2d |
| public/status.css | 7846 | 0 | 4750129196ff35ccde5e869be7df36bdb98a93ad9ae29cb3526da0f0f9dd106b |
| public/stickers.css | 1914 | 0 | c24509745f4431ca2b6ec3dd4f1fc6ac36c7dedf7683ecb40fa726e3f446faef |
| public/stickers.js | 7850 | 23 | 2f7cefa23fa3b5af3e2829cca2d351732d5936bb444a7642377f1e2fa592216c |
| public/storage-ui.css | 5718 | 0 | 2e477cc21cc720ad34ebd602d1fbd1355171b7eb9c3e465b77cb04a59625c728 |
| public/storage-ui.js | 10650 | 47 | 775b86b4b087a75ebaf4c1d578ac4ceab961531f80f09c32b8357b83f2b354e2 |
| public/styles.css | 79558 | 0 | 19cf8cc097a0175306a7fa6094c1a61e1d614b8f1033b7778e90b6404e89ff70 |
| public/sw.js | 22756 | 0 | adbdba6be7d6e316e20ad3977b0a80d70f61804f912116131dc21adc8ebd3ed4 |
| public/updates.css | 1304 | 0 | d823c9700178b9ab3125f146bd67ca630d3a046dd7c9e077141e8c610f008fa2 |
| public/updates.js | 10961 | 13 | f49ae5d7e2f0ec6933413fb6ffea83d2fcdd42ab68428f62fdab47fc1c08ed7c |
| public/usage-ui.js | 23162 | 51 | ee899269a044985c7100843d4bd1f3624eb6ddf1e1852006fa956ab375a4cf00 |
| public/usage.css | 10691 | 0 | ac760d9459fd1a3feaca0c887f9fa24faf99778254abda8b4ab6d0affa34d9a1 |
| public/voice-hold.css | 13145 | 0 | 002174a5a3a6d22a6cc6bfcc517e108716bee74f470ef3bb69be416c7cc20372 |
| public/voice-hold.js | 9164 | 15 | 7f6527471fa89aed1e80e7de186dcd1a6120ee7fa34944e5b2e3f907e2824a91 |
| public/voice-warehouse.css | 26390 | 0 | 6c54fd4384275df86827722a5865f050716d012f4edeb1066d8cacba2a302617 |
| public/voice-warehouse.js | 42894 | 100 | d34cc085dd1443466cf7567f784cc7ef1edebd0e84bdc7684800ad9d7ec70473 |
| public/wardrobe-import.css | 4728 | 0 | 09b4a1aa5421744e3a56ffc99292c3dd2108c0f23068c9af63ad0e9c3d76d5f1 |
| public/wardrobe-import.js | 11008 | 22 | 162685f338c74fb15382a27ebd5c3fa2a6c2932b8ef056ba7975262b19cfa180 |
| public/waterdrop-chat.css | 50261 | 0 | 856d655f59d3d47b8d96ea597bfdf8584fe0c7be65baecc36ccca9575e09496b |
| public/waterdrop-chat.js | 7923 | 8 | ad982d3037c5f577a931e1334c426c7ce5223116699763fe872451e209296cab |
| public/waterdrop-features.css | 33651 | 0 | c53b4f3b725351d5a65089c17774e4c1f5d7d816e9ccea6559e90b486e863a8d |
| public/waterdrop-settings.css | 100351 | 0 | 28464c30825a1019ec714227fded22d0125363f09d860fc7c8f44ab0205fe02d |
| public/waterdrop-shell.css | 55106 | 0 | 0e13afa78317d09fb7e328cb4a39e35782a2407e129edd342f28ad237c818722 |
| public/worldbook-patterns.js | 22544 | 8 | 04872024f4d170d6ecc3793f556ea059faf9fddfdc52da9037675231b7260afe |
| public/worldbooks.css | 25112 | 0 | 247ac83165fe6f2a16a05f07c361d9c5f55e217a7290f951cfff93a91e8fc71a |
| public/worldbooks.js | 65159 | 153 | f7e6e948e3cc28a076d67cb0e0553154cc447b2d0f33ed18d56b0f3b8e2c2994 |
| src/web/app/chat-actions.js | 72792 | 124 | a1dcfbc98022e6d2add4d5ca90c80d32be5956ac7e96deb8c637d13763a8b36d |
| src/web/app/media-upload.js | 47425 | 59 | c6eb1cebac5fb4dde9d48828b2d99c185520e3af339bbd9dce0c884f6d57ba22 |
| src/web/app/settings-pages.js | 86520 | 363 | 7588be28e4a31b9199728669dc48675dd5d4353b1c3fa16476ce3694d0d0df98 |
| src/web/app/voice-session.js | 35892 | 48 | 1181980febce7bcc229cfeb8d946948d1d02db6b0fef2d20463fcfb1970dd102 |
| src/web/core/native-bridge.js | 6737 | 2 | 26d78031e4483d940fcba83296963b8026a13d30162ae5f2c5a5dfc20807594c |
| src/web/core/overlay-stack.js | 650 | 0 | 52f1c7c78f6288c9d0042a6e7c75f6c36eb7324dafc901465205c84aa5ba58cb |
| src/web/core/view-stack.js | 20884 | 13 | 417b8a67d4e1e89896427d215ce38133c2bed6ddb3f8f48bcd3386b8367542fd |
| src/web/styles/tokens.css | 5778 | 0 | d806ee0adfde7284ada5351f939f2cb58c233a92653f66bf8a07526d45d04ccb |
