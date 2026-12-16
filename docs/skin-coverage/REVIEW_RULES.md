# 小手机界面与功能验收规则

## 先列入口，再走路径

把确认次数、上级页面、返回后保留的内容写清楚，再决定测试方式。开发新皮肤、引入共享组件、调整路由、修改模型配置都使用这套流程。没有对应操作证据时在记录里写“未验证”。

1. 每次改动先用隔离数据复现原问题，保存屏幕、入口、预期、实际行为和失败断言。禁用真实业务账号、外发和真实付费动作。
2. 核对 `UI_SKIN_COVERAGE_REGISTRY.json`、路由、控件、动态模板、函数调用点、原生入口和测试计划的差异。逐项给新增入口补正常、空白、加载、失败、取消和返回用例。遇到改名、合并、删除要核实旧路径是否仍能触发。
3. 批量打开页面只检验布局。关键功能要从用户能看到的入口触发，确认目标、数据和最终效果。要验证输入、粘贴、清空、保存与重开，退出时的未保存提示、取消和放弃，键盘弹出与收起，点击遮罩、手势、中断、连续点击、服务失败和重新进入。先给出操作预期，再测实际结果。
4. 同时检查当前皮肤与其他皮肤。核对背景衔接、字体、对比度、分隔线、是否实际可点、文本截断、滚动、触点遮挡、底部手势和三键区域。覆盖正常动画和减少动态效果。首帧、动画中、稳定后分开检查。
5. 完成后交给未参与开发的复审者。在相同版本上独立重走路径，补至少一个原用例未覆盖的反例。原反例应能让修复前失败，修复后通过。新发现的问题加入自动测试，重新生成证据。

## 本地复跑

项目根目录需要 Node 24、项目依赖、Playwright 的 Chromium 和 WebKit。可用 `PIPI_PLAYWRIGHT_MODULE` 和 `PIPI_BROWSER_EXECUTABLE` 指定模块和 Chrome。检查脚本只连接临时应用与本机模拟服务。复用固定目录，复查已有结果时直接使用下方的 `--check`。开始新一轮前保留所需证据，确认本轮输出目录为空。

```powershell
if (Test-Path -LiteralPath '.\artifacts\audit-local\qa.ps1') { . .\artifacts\audit-local\qa.ps1 }
$out = 'artifacts/audit-local/current/review'
if ((Test-Path -LiteralPath $out) -and (Get-ChildItem -LiteralPath $out -Force)) { throw '请先核对上轮验收记录，避免混用或覆盖。' }
node scripts/build-assets.cjs --prebuild
node docs/skin-coverage/capture-library.cjs "$out/library"
node docs/skin-coverage/build-ui-registry.cjs
node docs/skin-coverage/build-library.cjs
node docs/skin-coverage/check-library.cjs
node tests/acceptance-gate.cjs --plan "$out/plan"
git diff --no-index tests/fixtures/ui-review-plan.json "$out/plan/candidate.json"
```

有差异时查对应源码和页面，补场景与断言，确认每项变动有用例或明确未验证原因，再更新已核对的计划。严禁自动用候选覆盖计划。默认单测会核对源码、登记表和计划。共用分支只有经典和水滴，包含月白的分支还会执行三皮肤专有的深层界面测试。

```powershell
node --test --test-concurrency=4 tests/*.test.cjs
node tests/acceptance-gate.cjs --run "$out/browser"
node tests/acceptance-gate.cjs --check "$out/browser"
```

先看 `index.html` 的截图、黄色提示和控件记录，再核对 `overlay-inventory.json` 中的静态调用点。程序校验源码指纹、预期组合、截图、状态记录、控件、弹窗像素、真实返回步骤与工具配置。测试中途改源码、遗漏引擎、缺记录、同一父页显示错误子分区、变更结果文件，均需重新运行。只有通过的整轮可以用 `--check` 复核。输出目录须为空。模拟器和真机记录另存，不能混用旧版本截图。

### 验证拦截规则本身

在单独的新目录设置 `PIPI_SKIN_AUDIT_OUT`，令 `PIPI_PROVE_AUDIT=1`，运行 `node tests/dialog-states-browser.cjs`。三皮肤版应在月白 390 宽的故意注入用例中报告异常白条并以非零退出。恢复该变量后再正常跑。常规单测另含缺步骤、错页、错分区、错误表单、空控件、错误弹窗及错误返回的负例。

## 已纳入回归的真实问题

| 入口 | 必须实际检查的结果 |
|---|---|
| 服务商与密钥 → 展开 → 修改 → 返回 | 有未保存的修改，空错误区占高为零。真实报错能换行。正文与按钮之间无额外白带 |
| 继续编辑、放弃、再返回 | 继续保留草稿，放弃只收当前分类这张卡，仍能看到原服务商。下一次才回上级。从聊天引导进入要正确返回聊天 |
| 顶部返回、浏览器历史、安卓返回接口、侧滑 | 页面、历史栈、弹窗层数、未保存状态逐步一致。关闭子层、取消手势、重复返回分别验证 |
| 好友配置和功能模块 | 逐个触摸分区，核对选中标签与实际面板。核对功能模块地址和显示表单 |
| 模型列表 → 选择 → 保存 → 刷新 | 只获取列表，验证已知型号、仅 ID、别名、改名改回、手动覆盖、目录稍后返回和实际请求体 |
| 聊天、上下文和工具 | 短消息、历史异常、独立输入输出上限、K/M 单位、低容量、已执行工具、参数错误、备用模型。核对发出的次数、内容与实际回执 |
| 底栏与安全区 | 切换底部高度时抽查更新当帧及稳定后，安卓用包含系统栏的整屏截图 |
| 红包详情与返回 | 三皮肤分支另跑 `node tests/payment-navigation0133-browser.cjs`，核对标题、返回、弧形色块与实际返回路径 |

## 结论的边界

单元测试、页面显示、控件命中、用户路径执行、模拟器、真机分别列出。共享确认框按调用点渲染不代表调用点的业务动作都已执行。浏览器 WebKit 无法证明 iOS 主屏幕安装、系统通知、键盘、边缘返回均通过。安卓应记录 APK 哈希、系统、WebView 版本、导航模式与设备。新装、覆盖、离线、联网、服务切换、弱网、前后台、低内存和 2 核 2 GB 服务器在交付范围内时须单独给证据。

每轮记录版本、入口路径、皮肤、平台与宽度、初始数据、动作、期望、实际、截图或日志、结果、未测原因、独立复核。未跑、跳过、没有断言、没有证据的项目不能标为通过。未解决的阻断项停止正式发布。测试包和群测包分开标识，免激活改动不得进入普通源码。

## 方法依据

浏览器截图采用固定环境，参考 [Playwright 视觉比较](https://playwright.dev/docs/test-snapshots)。排查瞬时状态可用 [Trace Viewer](https://playwright.dev/docs/trace-viewer-intro)。[axe-core](https://github.com/dequelabs/axe-core) 可辅助无障碍审查，仍需实际验证操作。

模型上下文参考 [AstrBot 上下文处理](https://github.com/AstrBotDevs/AstrBot/blob/master/astrbot/core/agent/context/manager.py) 和 [麦麦上下文处理](https://github.com/Mai-with-u/MaiBot/blob/efa9bdfd15db291ffd4d1b861fa9b8bcd3f65b9c/src/maisaka/context/post_processor.py#L58-L63)。模型能力字段参考 [OpenRouter](https://openrouter.ai/docs/guides/overview/models) 与 [models.dev](https://github.com/anomalyco/models.dev/blob/dev/README.md)。服务商只给 ID 时无法确定真实容量，保留手动覆盖。
