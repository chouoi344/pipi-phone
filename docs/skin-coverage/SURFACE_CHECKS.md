# 三套皮肤逐层验收

## 每次换肤都要留的记录

在 [组件库](index.html) 查已有组件、图标、变量和页面。每条记录写明皮肤、屏宽、入口路径、数据前提、控件、操作、预期、实际、截图和未验证原因。同一组件在页面、抽屉和下一层弹窗里分别记录。同一个按钮分开记录可见、可以点到、点击后的结果和提交后重新进入的结果。保留失败样例便于复测。

1. 对照最新生成的源码清单确认路由与模板。每个新路由增加可运行样例。工具页、安卓连接、首次使用和登录有独立入口。
2. 用隔离数据走到最后一层，检查空列表、长名字、多条、禁用、加载、失败、重试与返回后的状态。横向列表、左滑、长按、图片大图和隐藏在更多菜单中的动作单列。
3. 每个编辑项检查空值、填入、长值、清空、失焦、粘贴、取消、保存、重开。上传项用本地样图检查选择、裁剪、替换、移除和失败。确认遮罩、底部工具、软键盘不会挡住主要操作，极短屏优先保留焦点和错误。
4. 比较普通界面和带壁纸界面。检查父层、中间容器、控件、伪元素的最终颜色。按钮外形可以小于点击区。禁用项保留产品原本的能力边界。
5. 对每一个未命中项注明条件、适用平台和原因。源码命名相同、被隐藏、未挂载、可点与实际完成业务是不同情况。先查发现页、资料、消息和设置，再按清单逐项补齐。补测后替换该项证据。发现回归先修复，再全量复跑。最后由未参与实现的人独立核对清单和真实画面。

## 跨版本对照

登记表的 DOM、HLP、OVL 编号按当次源码顺序排列。插入新模板之后，原编号可能指向另一个按钮。用 JSON 记录的 reviewKey 对照文件、函数和源码片段，只有新旧 reviewKeyCount 都等于 1 才能自动关联位置。重复项要核对所属页面和数据状态，未匹配项重新登记。即使模板没变，父层和主题样式也可能改变，旧截图不能代替本轮实测。

## 容易漏掉的界面

|路径|验收点|可复跑的脚本|
|---|---|---|
|聊天 → 红包 → 详情 → 零钱明细 → 记录|系统顶栏、标题、返回和弧线连续，金额和状态清楚。聊天与账本两个来源均验，覆盖收取、退还、重试、返回|payment-navigation0133-browser.cjs|
|我 → 状态与更多|比较伪元素的可见轮廓，按键高度和圆点对齐。进入状态、取消和保存分别验证|skin-surfaces-browser.cjs、status-save-browser.cjs|
|服务商与密钥 → 一键配置、添加、搜索模型|四组名称、搜索无结果、清空、选中、输入焦点、长错误和末尾提交键。桌面启用真实滚动条再测|station-probe-browser.cjs、skin-surfaces-browser.cjs|
|朋友圈 → 管理 → 筛选、邀请|顶层和下一级的背景、按钮与选中项。长列表取消始终可见。检查未选、部分可见、消息、搜索及发动态失败|skin-surfaces-browser.cjs、picker-sheet-browser.cjs、moment-replies-browser.cjs|
|聊天 → 看原图 → 转发 → 取消|原图叉号和操作条不能压在收件人页，返回后原图操作恢复。遮罩不能穿透|step5-lightbox-browser.cjs、transfer-portrait-browser.cjs|
|设定仓库 → 设定市场、好友配置 → 角色人设 → 仓库|空白、加载失败和父层还原，列表与弹窗逐层比色|skin-surfaces-browser.cjs、persona-leave-browser.cjs|
|收藏 → 新笔记、表情库 → 含义、衣柜 → 批量导入|空笔记留白、待办边缘热区、表情说明、输入深浅、缩略图和失败操作|writing-areas-browser.cjs、step4-ui-browser.cjs|
|我 → 设置 → 通知，首次连接 → 地址 → 密码|安卓 10 起，键盘展开和出错后验证焦点、滚动与返回。独立应用的系统设置单列|offline-settings-browser.cjs、模拟器与真机|

## 复跑

在项目根目录使用现有 Node 和 Playwright 环境。可通过 PIPI_PLAYWRIGHT_MODULE 和 PIPI_BROWSER_EXECUTABLE 指定本机驱动。PIPI_SKIN_AUDIT_OUT 指向独立证据目录后，页面扫描和细节用例会输出截图及控件记录。使用合成数据，禁止将个人聊天或真实密钥放入证据。WebKit 复核时为 skin-surfaces-browser.cjs 设置 PIPI_TEST_ENGINE=webkit。引擎测试不替代手机系统键盘与安装测试。

```text
node docs/skin-coverage/capture-library.cjs
node docs/skin-coverage/build-ui-registry.cjs
node docs/skin-coverage/build-library.cjs
node docs/skin-coverage/build-library.cjs --check
node docs/skin-coverage/check-library.cjs
node tests/ui-page-audit-browser.cjs
node tests/skin-surfaces-browser.cjs
node tests/payment-navigation0133-browser.cjs
node tests/station-probe-browser.cjs
node tests/chat-details-browser.cjs
```

新增皮肤时把新皮肤加入捕获、组件索引、详情对照和验证循环。检查生成器的资源指纹与实际代码一致。三套皮肤的对照实样可用于找入口，不应拿来代表其他屏宽、原生系统或其他数据状态。

### 选完文件后再验一次

共同记忆的导入页第一次打开时没有分组。用临时 JSON 文件打开解析结果，检查超长文件名和分组名能换行，整行点选和恢复，示例文字、归档选项与提交区在三套皮肤中保持同样的卡片边距。对笔记附图、世界书文件和衣柜导入执行相同检查。只打开入口不计为文件预览通过。
