# 第三方组件、素材与历史许可说明

本清单区分来源、改动、平台和曾经发布的版本。它不授予新的许可，不替代上游许可，也不授予品牌、肖像或商标权。源码路径以仓库根目录为基准。安卓包的公共声明位于 assets/legal，网页目录对应 assets/phone。服务端与安卓端按各自使用的组件附带文件。

## 版本与改编来源

- Copyright (c) 2026 Pipi Phone contributors. 早期原创代码的 MIT 文本保留在 [LICENSE-MIT.txt](LICENSE-MIT.txt)。历史记录称从 0.5.1 起组合应用按 AGPL-3.0-only 分发。本次能直接核对的仓库源码从 0.12.1 开始。[v0.15.1 许可](https://github.com/chouoi344/pipi-phone/blob/v0.15.1/LICENSE)及[历史 AGPLv3 文本](legal/common/AGPL-3.0.txt)仍予保留。本地开发版沿用 [AGPL-3.0-only](LICENSE)，既有各组件的许可继续有效。
- [LiangNiang/fake-world](https://github.com/LiangNiang/fake-world/tree/de336cfc469772bccdf00ef1f91bfbf8d3953d08) 固定版，历史项目说明标为 GPL-3.0-only，见[原许可](legal/common/fake-world-GPL-3.0.txt)。应用将导航、头像、聊天、表情面板、红包、转账、朋友圈及钱包等布局按本地 DOM、交互和数据接口改写。旧版还用过 SVG、蒙版和表情图。旧版使用过 [wechat.svg](https://github.com/LiangNiang/fake-world/blob/de336cfc469772bccdf00ef1f91bfbf8d3953d08/packages/web/src/assets/wechat.svg) 的路径。现有应用、网页和通知图标改用项目重绘的气泡轮廓，原图在 `public/icons/pipi.svg`。朋友圈互动区、钱包和零钱页也于 2026-12-11 局部重写，保留此前的改编说明和许可。
- [chouoi344/astrbot_plugin_life v1.4.4](https://github.com/chouoi344/astrbot_plugin_life/tree/43003a9796acbdefeade677ce169fc97a262da44) 的 metadata.yaml 标注 GPL-3.0-or-later，见[许可](legal/common/astrbot_plugin_life-GPL-3.0.txt)。本项目将天气逻辑改写为 Node 实现，并参考日程、衣柜、联系、生图、语音和空间分享功能，使用本地角色、模型及朋友圈接口。2026-12-11 按本地业务规则重写了日程与生图的部分提示词、主动联系和分享筛选。未将整个 Python 插件作为运行时引入。
- 上一项各子目录另有来源说明。见[原项目署名](legal/common/life-NOTICE.txt)和[生图声明](legal/common/life-photo-NOTICE.md)。保留[日程上游 MIT 声明](legal/common/life-schedule-NOTICES.md)、[空间模块 GPLv3](legal/common/life-qzone-GPL-3.0.txt)及[空间模块声明](legal/common/life-qzone-NOTICES.md)、[语音模块 MIT](legal/common/life-voice-MIT.txt)。其中的 QQ 协议、插件安装和运行时说明仅描述上游。另见木有知的 [life_scheduler](https://github.com/muyouzhi6/astrbot_plugin_life_scheduler/blob/d75d22df3198b54db1fe36b25e817d5ad8ef8c0e/LICENSE)。旧照片组件曾记录 astrbot_plugin_life_scheduler_plus（GPLv3）的生活照片编排及组照衔接。屁屁机现行生图提示词、参考图编排、尺寸选择和拍摄执行逻辑按本项目需求独立原创重写。

日程的衣物关键词、状态选项、语音标签和过滤规则参考或改编自拟人生活插件的 `components/schedule`、`components/common/text.py` 与 `components/voice/core/text.py`，分别保留上面的 GPL 和语音 MIT 声明。2026-12-12 的本地修改包括重写生图历史提示识别、增加应用内许可阅读器、修正图标引用及界面布局。

## 界面与素材

- [Tencent/WeUI](https://github.com/Tencent/weui/tree/7a6f8ad7700d0d6f1361dbe5e2942b4b129e7a7e) MIT。Copyright (C) 2017 THL A29 Limited, a Tencent company. 旧基线 dist/style/weui.min.css 的 Git blob 为 b720103283a16415726cee71598572b7d215ac0c。现有 `public/vendor/weui.min.css` 为调整后的样式。保留 `public/vendor/WeUI-LICENSE.txt`。
- [weui/weui-icon 1.0.2](https://github.com/weui/weui-icon/tree/c9dc64ea1a9c4ba87c018bed214eb8731e6e2e04) MIT，Copyright 2021 Tencent, Inc. 用于通讯录、聊天和操作图标。保留 `public/vendor/native-icons/WeUI-package.json`、文件内声明及上述 MIT 文本。部分图标改为单色或调整默认填充用于 CSS 蒙版。
- [Material Design Icons](https://github.com/Templarian/MaterialDesign/tree/2424e748e0cc63ab7b9c095a099b9fe239b737c0/svg) 的礼物、振动及多地点标记等 SVG 按 Apache-2.0 使用。gift、shake、nearby 的显示文件与原件逐字节一致。见 `public/vendor/native-icons/MDI-LICENSE` 和 `public/vendor/native-icons/APACHE-2.0.txt`。这组及上述 WeUI 的 16 份原图路径与哈希见 `public/vendor/native-icons/assets-manifest.json`，原件见 `public/vendor/native-icons/originals/`，显示版在 `public/vendor/native-icons/`。
- [Lucide 0.469.0](https://github.com/lucide-icons/lucide/tree/0.469.0) 使用 ISC，部分图形来自 Feather。界面线性图标在 `public/icons/ui/`，调整了笔画、颜色和 SVG 包装。见 `public/icons/ui/LUCIDE-LICENSE.txt` 和 [Feather MIT](legal/common/Feather-MIT.txt)。
- WeUI Icon 1.0.2 的 done-filled、arrow-outlined、close-outlined、more-filled、add-outlined 分别用于 check、左右 chevron、close、dots、plus。箭头置中，左箭头水平翻转。安卓快捷方式 ic_settings 采用 setting-outlined 的原路径及奇偶填充。scan 沿用 Lucide 0.469.0 的 scan-line 细线版，alert 为 lucide-static@0.469.0 的 circle-alert 原图。逐项依据见 [素材台账](docs/license-audit/visual-assets.json)。
- 音色仓库新增的 9 处内嵌 SVG 使用项目内的简单几何图形。app.js 的音量柱 1 处，personas.js 的播放、停止、加载回退图形 3 处，voice-warehouse.js 的播放、停止、加载、星形及删除 5 处。沿用项目许可。
- [Google Noto Emoji](https://github.com/googlefonts/noto-emoji/blob/v2.047/README.md#license) 经典表情合图 `public/icons/emoji-noto.webp`。Copyright Google LLC. The sprite uses v2.047 PNG image resources under Apache-2.0. No SIL OFL font files are included in this sprite. 见 `public/icons/EMOJI-NOTO-APACHE-2.0.txt`。
- [Microsoft Fluent Emoji](https://github.com/microsoft/fluentui-emoji/tree/1ffb34c752ecf5d402f04cfb4b392c77f57c54bc) 的 3D 表情转为水滴皮肤合图 `public/icons/emoji-fluent3d.webp`，见 `public/icons/EMOJI-FLUENT-MIT.txt`。
- 按历史文件头，`public/icons/channels.svg`、`public/icons/live.svg`、`public/icons/contacts/public-account.svg`、`public/icons/contacts/service-account.svg` 为项目绘制、原标 GPL-3.0-only 的图形，沿用 [GPLv3 文本](legal/common/fake-world-GPL-3.0.txt)。`public/vendor/native-icons/redpacket.svg` 的旧声明为项目原创 MIT。项目方说明水滴背景及自绘图标由其使用 AI 制作。已识别的外部图形继续按各自许可署名。
- [alexiscn/WeChatSwift](https://github.com/alexiscn/WeChatSwift/tree/75d83cd281cd7cf2f9a7153292ab3fca260293bd) 和 [CoderMikeHe/WeChat](https://github.com/CoderMikeHe/WeChat/tree/52e0aad54c3252bf855eb43866971e51b30bc6c4) 用作交互与尺寸参考，代码的 MIT 声明见 `public/vendor/wechat-swift/LICENSE` 和 `public/vendor/mike-wechat/LICENSE`。上述许可不代表获得微信或模型服务商的品牌、界面、截图、字体等权利。[AstrBot v4.29.0](https://github.com/AstrBotDevs/AstrBot/tree/v4.29.0) 为历史设计参考，与实际改编来源分列。

## 数据与服务

- [Astronomy Engine 的 MIT 声明](legal/common/astronomy-engine-MIT.txt)取自计算节气时使用的 2.1.19 JavaScript 发行文件。

- [Models.dev](https://github.com/anomalyco/models.dev/blob/dev/LICENSE)（Copyright (c) 2025 models.dev，[MIT](legal/common/models.dev-MIT.txt)）。在线查询模型能力，目录许可不包括各模型服务的使用授权。

- 默认天气使用 [MET Norway（挪威气象研究所）](https://www.met.no/en/free-meteorological-data/Licensing-and-crediting)。Data from MET Norway (Norwegian Meteorological Institute) · CC BY 4.0 / NLOD 2.0。依据 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 翻译天气符号、换算当地时间、汇总温度并缓存，见[随包说明](legal/common/met-norway-CC-BY-4.0.txt)与[接口条款](https://developer.yr.no/doc/TermsOfService/)。
- 仅在服务端显式启用 commercial 并提供有权使用的客户密钥时使用 [Open-Meteo 商业预报](https://open-meteo.com/en/pricing) 和[地名搜索](https://open-meteo.com/en/docs/geocoding-api)（含 [GeoNames](https://www.geonames.org/) 数据）。天气数据按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 归纳、翻译和缓存，[接口使用条款](https://open-meteo.com/en/terms)另行适用。季节和 AI 模拟天气均单独标明。
- 城市坐标及行政区数据按本地逻辑整理。lib/engine/china-city-coordinates.json 保留两个来源及输入摘要。见 [pyecharts/geo-region-coords](https://github.com/pyecharts/geo-region-coords) 的 [MIT](legal/common/pyecharts-coordinates-MIT.txt) 和 [modood/Administrative-divisions-of-China](https://github.com/modood/Administrative-divisions-of-China) 的 [WTFPL 2.0](legal/common/modood-WTFPL-2.0.txt)。
- 2025 至 2030 年节气采用 [Astronomy Engine 2.1.19](https://github.com/cosinekitty/astronomy)（Don Cross，MIT）在开发时计算太阳黄经交点，按 UTC+8 取日。运行时使用时刻数据和 ICU，未引入计算库。历史版本参考过[香港天文台历表](https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2026c.txt)，保留[出处声明](https://www.hko.gov.hk/sc/readme/readme.htm)。

## 按平台随附的运行环境

服务器图片库的 [Linux x64 / arm64 来源与许可](legal/server/sharp-libvips-1.3.4-SOURCES-AND-LICENSES.txt)随包提供。This software is based in part on the work of the Independent JPEG Group. This software is based in part on the work of the FreeType Project (https://freetype.org/).

网页的“关于屁屁机 → 开源与第三方声明”可选读本项目和各平台的许可。收录某个平台的声明不表示当前设备运行了该平台的组件。服务器镜像中的 Caddy 另附 [Go 运行时](legal/server/Go-LICENSE)、[Go 专利声明](legal/server/Go-PATENTS)与 [Caddy 2.11.9 编入的模块及其声明](legal/server/caddy-2.11.9-MODULE-NOTICES.txt)。

- 网页离线缓存使用 [Dexie 4.4.7](https://www.npmjs.com/package/dexie/v/4.4.7)，随附 [Apache-2.0](legal/common/dexie-4.4.7-LICENSE) 和 [NOTICE](legal/common/dexie-4.4.7-NOTICE)。
- 服务器的网页推送使用 [web-push 3.6.7 源码](https://registry.npmjs.org/web-push/-/web-push-3.6.7.tgz)，随附 [MPL-2.0 声明](legal/server/web-push-3.6.7-LICENSE) 和 [依赖许可](legal/server/web-push-3.6.7-DEPENDENCY-NOTICES.txt)。
- 安卓本机模式使用 [Javet 5.0.11](https://github.com/caoccao/Javet) 的 javet-node-android-i18n。随附 [Apache-2.0](legal/android/javet-5.0.11/LICENSE)、[Node.js v24.19.0 和依赖](legal/android/javet-5.0.11/LICENSE.node)、[V8](legal/android/javet-5.0.11/LICENSE.v8) 的原始声明。可选 Firebase Cloud Messaging 构建在 assets/legal/android/fcm/notices.json 另附组件清单与开源声明，可在「关于屁屁机 → 开源与第三方声明 → 组件」中查看。使用可选版另需核对 [Google SDK 条款](https://developer.android.com/studio/terms) 和 [Firebase 条款](https://firebase.google.com/terms)。普通版不含该推送 SDK。
- 服务器镜像使用 Node 24 系列与其 SQLite、系统组件及 [Caddy 2.11.9](https://github.com/caddyserver/caddy/tree/v2.11.9)。保留运行环境自带声明及 [Caddy Apache-2.0](legal/server/caddy-2.11.9-LICENSE)。服务器图片处理用 [sharp 0.35.5](https://github.com/lovell/sharp/tree/v0.35.5)，见[许可](legal/server/sharp-0.35.5-LICENSE)、[平台库及编解码器清单](legal/server/sharp-libvips-1.3.4-THIRD-PARTY-NOTICES.md)、[LGPLv3](legal/server/LGPL-3.0.txt)和[GPLv3](legal/server/GPL-3.0.txt)。实际二进制对应源码及替换库条件按交付版本核实。
- 辅助依赖保留 [@img/colour](legal/server/@img-colour-1.1.0-LICENSE.md)、[detect-libc](legal/server/detect-libc-2.1.2-LICENSE)、[semver](legal/server/semver-7.8.6-LICENSE)。锁文件包含跨平台候选与开发工具，仅凭锁文件不能判定某个成品实际包含哪些组件。
