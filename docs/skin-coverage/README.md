# 屁屁机皮肤组件库

直接打开 [皮肤组件库](index.html)，无需登录，也不需要启动应用。页面、图标、样式和脚本使用仓库相对路径，请连同所在项目一起保留。这里的素材不会进入正式网页和 APK。

新增皮肤请先看 [逐层验收与复跑](SURFACE_CHECKS.md)。组件库可以切换经典、水滴、月白，同一控件的详情保留三套对照。

## 从想改的地方查起

| 想做什么 | 在组件库里怎么找 | 从哪里开始改 |
| --- | --- | --- |
| 改聊天输入栏、气泡、红包卡片 | 「组件实样」搜“聊天输入栏”或“红包”，打开卡片，对照三套实图、主选择器和规则位置 | [聊天模板](../../public/app.js)、[输入栏](../../public/composer.css)、[水滴聊天](../../public/waterdrop-chat.css) |
| 改通讯录卡片、搜索和底栏 | 搜“通讯录”“底部导航”。整页图可看它与上下组件的关系 | [导航和卡片](../../public/waterdrop-shell.css)、[通用样式](../../public/global-ui.css) |
| 改保存、弹层、选项和编辑器 | 搜“提示”“确认”“笔记”。模板与调用中可搜按钮上的文字或函数名 | [弹层与共用控件](../../public/app.js)、[选项面板](../../public/picker-sheet.js)、[笔记和朋友圈](../../public/features.js) |
| 改设置与资料卡 | 先搜页面名，再点对应实样和源码候选 | [好友配置](../../public/life-ui.js)、[设置](../../src/web/app/settings-pages.js)、[水滴设置](../../public/waterdrop-settings.css) |
| 换图标 | 搜中文或调用名，分别查看当前映射、单独文件、合图格位 | [图标映射](../../public/app.js)、[水滴合图](../../public/icons/ui/waterdrop-glass.svg)、[原项目署名](../../THIRD_PARTY_NOTICES.md) |
| 从头定颜色、圆角和阴影 | 「样式变量」查中文、变量名、色值。「新皮肤」中调色、试圆角、导出独立草稿 | [共用设计变量](../../src/web/styles/tokens.css)、[已安装皮肤](../../public/skins.js) |
| 查安卓独有界面 | 「页面与源码 → 安卓原生」 | [原生界面目录](../../android/app/src/main/java/com/pipiphone/app/) |

## 新增皮肤建议步骤

1. **确认皮肤标识和基准素材。** 先定名字、主色、背景和图标风格。不要重用已有的 classic 或 waterdrop 标识。组件库中的配色预览只展示基本色块和半径。导出的 CSS 是起点，没有自动注册或解锁新皮肤。
2. **先用已有变量。** 搜索 --bg-canvas、--bg-surface、--ink-primary、--accent、--radius-card 和 --shadow-card。变量页显示来自 tokens.css 的声明和引用位置。遇到局部覆盖，按组件详情里列出的加载顺序查后续规则、条件及父级。按钮、顶栏、卡片和底部输入栏的样式可以分开覆盖。当前网页依赖真实层叠顺序，不能单靠替换变量完成所有页面。
3. **给新外观独立作用域。** 页面样式限定到 html[data-skin="新标识"]，选肤示例限定到 [data-preview-skin="新标识"]。将新文件加入 [网页入口](../../public/index.html) 的样式表列表，检查末尾 global-ui.css。参考 [现有预览](../../public/skins.css)。在 skins.js 的 installed、apply、isUnlocked、缓存恢复和首屏脚本中检查新标识及回退。预览、已选和有权使用为三个不同状态。保持现有授权逻辑。
4. **先查图标覆盖层。** 常用图标用 Pipi.icons，直接 SVG、mask、图片各有不同着色方式。底栏还有 tabIcons 的选中与普通形状。水滴用 .tab::before、.cell-icon::before 等替换部分图形。合图每格 24 单位，8 列 5 行，列和行从 0 起算，位置百分比分别为列 / 7、行 / 4。按原来的命名和坐标换图，保留点击区。应用调用、素材文件和合图格位有交集，不能加总为独立原创图标数。不要替换或删掉第三方标识和署名。
5. **检查相同组件的不同状态。** 先看空资料和有资料，再看长名称、未读、置顶、禁用、错误和加载。通讯录要测空列表、搜索与字母栏。笔记和动态要测输入前后、清空、长文、选图、排序、键盘、保存重开。详情弹窗需能点遮罩取消，确认后不穿透。单层玻璃尽量放在容器，子控件用边缘和底色。再看深浅聊天壁纸。未开放入口保留原状态。
6. **检查安卓边界。** 内置网页复用 Web 资源，重新构建并核对包内资源。首次启动、连接表单、系统通知和部分原生对话框属于 Java 或 Android 资源，网页 CSS 无法统一更改。主入口见 [MainActivity](../../android/app/src/main/java/com/pipiphone/app/MainActivity.java)。在模拟器检查返回、键盘、输入焦点和恢复，真机另行验证。

## 更新目录

在项目根目录运行。沿用项目 Node 24、sharp 和 esbuild，实样和浏览器自检需要 Playwright Chromium。若 Playwright 不在默认搜索路径，可用 PIPI_PLAYWRIGHT_MODULE 指向模块，PIPI_BROWSER_EXECUTABLE 指向 Chrome。脚本使用临时应用资料与测试签名，阻止页面访问外部资源。

```sh
node docs/skin-coverage/capture-library.cjs
node docs/skin-coverage/build-ui-registry.cjs
node docs/skin-coverage/build-library.cjs
node docs/skin-coverage/build-library.cjs --check
node docs/skin-coverage/check-library.cjs
```

- [采集脚本](capture-library.cjs) 使用同一套虚构好友、红包和笔记场景。底部操作表、确认和保存提示调用应用已有组件，文案用于测试。样本保存在 samples/，不会抓取个人浏览器或真实用户资料。
- [组件映射表](components.cjs) 每项依次记录名称、分类、场景、主选择器及关联选择器、核查要点。新增实样时先给采集脚本补场景。新增图标时给 names 补中文名。仅调整描述时只需重跑 build-library 和自检。
- [生成器](build-library.cjs) 从 [源码扫描](build-ui-registry.cjs) 和采样结果生成 library-data.js。源文件指纹变化、找不到已登记组件或静态图标、合图坐标重复时会提示。--check 检查索引是否与当前输入一致。静态检查无法推断任意运行时拼接的地址。
- [完整清单](UI_SKIN_COVERAGE_REGISTRY.md) 和 [机器清单](UI_SKIN_COVERAGE_REGISTRY.json) 可用于自动化核查。页面与源码提供候选入口、调用或声明行。一个共享函数可能有多个候选页面。行号指向声明或规则起点，浏览器打开本地源码时可能仍需编辑器跳行。实样为可复用的代表性状态，静态登记不能证明所有数据组合已验收。
- [验收手册](SKIN_ACCEPTANCE_PLAYBOOK.md) 记录详细验收范围。将实际做过的设备、操作和证据单独留档。
