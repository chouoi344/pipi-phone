# 小手机授权与第三方来源核查

最新检查见[商用与交付复核](商用与交付复核.md)，包括许可原文入口、素材与依赖核对和源码比对方法。

> 本页是修改前的历史快照。项目方随后明确基础程序免费开源，现已沿用原公开版 AGPL-3.0-only，未加入新的商用限制。请先看[当前版本的处理结果与验证](当前版本.md)。

2026-12-11 · 本地工作区 · SV-14 / 第 8 项 · [第三方说明](../../THIRD_PARTY_NOTICES.md)

**来源核查和已确认的声明补漏已完成。当前版本仍缺少把整套产品改成方案 C 的权利依据。** 现阶段可以继续内部开发。若近期只需要他人免费提供软件并收取代搭建服务费，原有 AGPL 条款本身允许收费服务。若还要禁止其他人未经同意商用，则需另行处理下面的权利问题。

> 方案 C 仅记录产品目标，尚未生效。个人自用免费。软件免费提供、仅收代搭建服务费时无需事先授权。其他商业用途须提前取得授权。

## 决策和优先级

| 事项 | 目前能确定的情况 | 建议处理 |
| --- | --- | --- |
| 旧版用户 | 公开版 v0.15.1 的组合应用为 AGPL-3.0-only。较早的 MIT 及第三方声明仍保留 | 对已经按相应许可取得软件、遵守条件的用户，继续尊重原有权利。不能通过改文件头、仓库权限或更新弹窗追溯限制 |
| 后续沿用已有许可 | 可允许个人使用、收费部署及其他合规商用，不能只允许代搭建这类商业行为 | 若选此路线，统一根许可、包元数据及文件头，保留第三方条件，按实际发布版本提供对应源码。仍要处理来源不清的内容和接口使用条件 |
| 后续采用 C | 需有权就相应代码、素材和授权范围作出新许可安排 | 只覆盖有权重新授权的新版本及自有内容。先取得许可或独立替换下表中的项目，列清第三方例外，最后统一文字。限制商业用途的版本不应宣传为符合开放源代码定义 |
| 收费皮肤、激活与服务 | 激活机制、版权、商标及第三方服务是不同问题 | 自有皮肤资源须有独立来源记录。不能用激活声明覆盖历史开源副本。商业服务、托管天气和第三方模型分别按相应条款核对 |

依据为 [AGPLv3 第 2、4、6、10、13 条](https://opensource.org/license/agpl-3-0)、[GPLv3 第 6、10、13 条](https://opensource.org/license/gpl-3-0)、[MIT 条款](https://opensource.org/license/mit)及[开放源代码定义第 6 条](https://opensource.org/osd)。GPLv3 与 AGPLv3 第 13 条允许特定组合，GPL 部分保留自身条件。对受 AGPLv3 第 13 条约束且支持网络交互的修改版，要显著向远程交互用户提供免费取得该版本对应源码的途径。分发二进制时还要看第 6 条。仅有一个指向其他版本的链接、未配置的入口或许可全文都不能证明已经履行。这里是工程核查和建议，不裁定具体作品权属或侵权。

## 已核实的历史

- 基线为 `d6be9f9f8f78b03f384f3a36523f7e9a4f2b9ea3`。本地可达 305 个提交，其中 289 个源码提交全部有同一 AGPLv3 文本、AGPL-3.0-only 包标识、早期 MIT 和 fake-world 的 GPL 文本。其余 16 个属于更新目录。能直接核到的最初源码版本为 0.12.1。自 0.5.1 使用 AGPL 的说法来自旧版说明，未找到足以逐文件划分更早 MIT 范围的独立版本。
- [公开发行记录](https://github.com/chouoi344/pipi-phone/releases)中 43 条均匹配本地同名标签，涉及 34 个提交。30 条列出网页更新清单，19 条列出 APK，6 条两者都有。50 个本地标签中另有 7 个未在公开快照中找到。见[版本与附件交叉表](附件与标签交叉表.csv)、[公开版 v0.15.1 许可](https://github.com/chouoi344/pipi-phone/blob/v0.15.1/LICENSE)和[安卓发行示例](https://github.com/chouoi344/pipi-phone/releases/tag/android-v0.1.28)。没有从清单推断安装人数、旧附件内部文件或用户收到源码的情况。
- 源码有 7 组作者字段组合，对应 5 个不同显示名。未发现常见的贡献者授权文件或签署记录。这些字段不能证明自然人人数、职务作品关系、共同创作情况或是否另有合同。未对外披露邮箱。
- 核查开始时工作区根 `LICENSE` 是专有声明，`package.json:6` 是 UNLICENSED，`package-lock.json:10` 仍写 AGPL-3.0-only。README 和安装说明已改为区分历史和开发状态。保留主授权段、早期 MIT 和两份包元数据，本轮只纠正根许可末尾对第三方及旧授权的说明。这组冲突**尚未解决**。
- [文件标识变化表](文件许可标识变化.csv)按基线 889 份、工作区 876 份候选源码文件的前 2048 字符筛出 562 个带过 SPDX 的路径，排除构建副本和审计工具目录。161 份原 AGPL、11 份原 GPL 文件移除了标识，另有 4 份原 GPL 图标改成项目名。77 份原 AGPL 文件除标识行及首尾空白外没有变化。其余有改动的文件也不能由此认定已独立重写。表中包含测试和运维代码，未标注文件也未被推定为可自由使用。

## 采用 C 前需要处理的具体内容

| 优先级 | 证据和范围 | 可核验的处理结果 |
| --- | --- | --- |
| 高 · 项目权属 | 最早导入、历史 MIT 范围、多个作者字段、现存 GPL 与 AGPL 文件 | 记录作者与权利人、具体文件及提交范围、可否商用、改编、再分发和重新授权。无法取得依据的部分应保留兼容条款或独立重新实现。若确实全为一人原创，可用创作记录归并身份 |
| 高 · 应用图形 | [fake-world 固定版气泡](https://github.com/LiangNiang/fake-world/blob/de336cfc469772bccdf00ef1f91bfbf8d3953d08/packages/web/src/assets/wechat.svg#L2) 与 `public/icons/pipi.svg:28`、安卓 `ic_launcher_foreground.xml:4`、`ic_first_connection_chat.xml:10` 的路径一致。旧目录已移除 | 获取覆盖该用途的授权，或从独立草图重做，同步核对 PWA、iOS、安卓自适应图标、首次连接、通知、气泡、固定快捷方式和内嵌 chatMark。三张 PNG 及通知轮廓高度相似，单列为线索。图形是否受保护另判 |
| 高 · 旧前端改编 | 历史明确记录导航、列表、消息、表情面板、朋友圈、钱包改编。钱包行模板与旧本地实现相同，部分评论样式也延续 | 逐块区分功能要求、公用几何、独立实现与原表达。保留许可证或以独立规格和测试重写需替换部分。不凭单行相似要求整页重做 |
| 高 · 生活引擎 | [上游固定版与分组件说明](https://github.com/chouoi344/astrbot_plugin_life/blob/43003a9796acbdefeade677ce169fc97a262da44/NOTICE)及 `lib/engine/schedule-weather.cjs:1` 的改编说明。日程提示词最长连续 109 字符相同，生图人物提示词 58 字符。主动聊天、分享与语音存在相同正则 | 日程、衣橱、主动聊天、生图、分享按具体来源分别复核。语音子模块单独保留 MIT。接口字段、常用正则和相同功能不能单独证明权属。无须据此认定整套 Python 插件已被引入 |
| 高 · 生图二级来源 | [生图 NOTICE](https://github.com/chouoi344/astrbot_plugin_life/blob/43003a9796acbdefeade677ce169fc97a262da44/components/photo/NOTICE.md)提到对其他插件的联动授权。[参考版本](https://github.com/muyouzhi6/astrbot_plugin_gitee_aiimg/blob/be729e255e6e2df432a9727f7d269ab4cee34496/core/face_lock.py#L21-L26)与本地 `photo-core.cjs:135、142` 有 22 和 12 字符重合 | 核实对应授权是否覆盖本产品和再分发，或重新撰写有关提示词。重合片段有嵌套，尚不能确定直接来源或复制方向 |
| 高 · 皮肤及图标 | 水滴背景 `public/icons/waterdrop-sakura.webp` 与基线不同，缺原始来源。新增 coin-filled、favorites、games、moment 未在本轮库中匹配。另有 8 枚历史小图标、两张表情合图及自绘图集 | 补原图、创作文件、来源或采购条款和适用范围。表情合图保存逐项输入版本与转换记录。4 枚自绘图形 channels、live、public-account、service-account 的原 GPL 文件头变为项目名，图形正文未变。核清后使用有效许可标识 |
| 对外使用前 · 数据 | [Open-Meteo 数据许可](https://open-meteo.com/en/license)与[托管 API 条款](https://open-meteo.com/en/terms)各自适用。免费接口限非商业使用。当前代码直连免费天气和地名接口 | 付费代搭建与商业托管要按实际调用方和用途区分。商业调用需另获服务许可、改用合适的数据源或停用该接口。未购买服务或改动用户开关 |
| 对外使用前 · 节气与品牌 | [香港天文台声明](https://www.hko.gov.hk/sc/readme/readme.htm)及[非商业使用条件](https://www.hko.gov.hk/sc/appweb/applink.htm)。2025 至 2030 年节气参考表格。旧版服务商品牌目录已移除 | 分清日期事实与表格表达。涉及商业转载时确认条件，或独立计算并交叉校验。单独核对品牌、背景及界面参照授权，避免暗示厂商背书 |

[图片与图标逐件表](前端图片与图标.csv)覆盖 public 下 107 份图片。与现有隔离 APK 核对，SVG 统一换行后全部一致。其中 WeUI 66 份、MDI 6 份、Lucide 10 份，包含原件与显示版。路径相同只说明几何一致。现有 16 份原生图标清单的原始 Git blob 和显示路径均匹配。另做内嵌 SVG、安卓图形与文本对照，三个固定上游 439 个代码文件对本地 248 个文件，复核了 624 个片段位置。大量是公共样式，不能当成 624 个问题。详见[图形和代码来源证据](../../artifacts/audit-local/licenses/provenance/来源核查.md)。

## 本轮处理和验证

- [第三方说明](../../THIRD_PARTY_NOTICES.md)已补回历史改编、分组件许可和数据来源。在 [legal](../../legal/) 保留 23 份原文，各自对照原始 Git 对象、上游文本、AAR 或本地同版本依赖。[原文与摘要](随附许可原文校验.csv)
- “我 → 设置 → 关于屁屁机”保留独立源码入口。未配置时仅链接公开项目仓库。第三方声明默认收起，展开后可在同页按四类切换，通过页脚的“随包许可”保存完整文本。天气旁以短链接注明 Open-Meteo 和 CC BY 4.0，AI 或季节模拟天气不显示该署名。以下为历史截图。[收起](../../artifacts/audit-local/licenses/web/credits/chromium/waterdrop-390-about.png) · [展开](../../artifacts/audit-local/licenses/web/credits/chromium/waterdrop-390-about-0.png) · [经典皮肤](../../artifacts/audit-local/licenses/web/credits/chromium/classic-320-about-1.png)
- 既有安卓隔离包 SHA-256 为 `547800b98e63829377ea2bce9687f64f55d7508d1ad4286238bbe407a6b72067`。两种架构的运行库匹配 Javet Node i18n 5.0.11 AAR。原包有其他组件使用的相同 Apache 文本，未发现独立的 Node 和 V8 许可原文。已补三份原文，在隔离目录离线运行 Gradle 的 syncPhoneLegal，18 份同步结果的 SHA-256 全部相符。[同步清单](../../artifacts/audit-local/licenses/gradle-check/synced.txt)。旧包没有被改写。
- Dockerfile 已补公共和服务器声明。核对 npm 锁中 59 个非根条目，包含跨平台候选。sharp 0.35.5、Caddy 2.11.9 与其依赖要分开看。sharp-libvips 1.3.4 带有 LGPL 等不同条款。实际分发镜像仍需核对构建结果、对应源码、可替换共享库和调试条件，参见 [LGPLv3 第 4 条](https://opensource.org/license/lgpl-3-0)。可选 FCM 分支核了主组件及 21 个直接依赖 POM，其中 7 个声明 Android SDK 条款。未验证最终 FCM 包和实际镜像。
- [26 项本地测试](../../artifacts/audit-local/licenses/tests.tap)全部通过。Chrome 两套皮肤在 [320、390 像素](../../artifacts/audit-local/licenses/web/credits/chromium/checks.json)与[桌面 1280 像素](../../artifacts/audit-local/licenses/web/desktop/chromium/checks.json)下共核对 48 个界面状态，含展开、切换、收起、今日及历史日程与好友配置。天气用本地样例，检查了链接目标与点击位置，没有联网调用天气、模型或推送服务。
- 本次未改发布设置，未推送或部署，未执行旧版升级、回滚、自动化收尾、正式打包和真机验收。只读查看了公开发行资料和已有测试包。下次正式交付应按当时实际版本重新核对声明、二进制和源码是否对应。

### 本地核查底稿

[历史与贡献汇总](../../artifacts/audit-local/licenses/history/历史与公开发布核对.md) · [公开记录快照](../../artifacts/audit-local/licenses/web/public-releases.json) · [安卓和服务器依赖](../../artifacts/audit-local/licenses/runtime/README.md) · [最初审查](../review-2026-12/README.md#第-8-项核对记录)

四张 CSV 和本报告保存在 docs/license-audit。原始核查脚本、快照和截图保留在本机 artifacts/audit-local/licenses，未加入正式包。
