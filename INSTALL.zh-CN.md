# 屁屁机 0.16.3 安装与升级

首次打开默认使用微信经典版。进入「我 → 皮肤仓库」选中皮肤，点「激活」复制本机设备码。月白定价 5.20 元，在[终逢中转站的小手机商城](https://choupi.tech/shop)购买后，在「我的购买」绑定设备码，再把激活码粘贴回小手机。首次绑定后可换绑一次。水滴仅向原内测股东提供，请向皮肤提供者获取对应激活码。

同一台服务器上的网页、iOS 主屏幕和安卓连接模式共用激活资格，每个客户端可单独选择外观。安卓本地离线模式是独立安装，设备码不同。购买前请核对实际使用的设备码。

正在编辑资料或消息时请先保存草稿。

激活状态随原数据目录保留。将业务备份导入另一套独立安装时，需要与新设备码匹配的激活码。

聊天修订 r2 沿用 0.12.0 的数据格式。升级时继续挂载原数据卷，直接运行新版即可。原有聊天、引用和撤回状态可随备份恢复。全新安装使用空白数据目录。

新版角色配置已接入普通首页。从好友的「聊天信息 → 角色配置」进入，发现页「功能」管理角色动作的总开关。全局语音模型从模型设置选择，实际合成使用每位好友单独选的音色。人物脸部参考图和全身身材图在该好友的「照片」中配置。

这是服务器部署程序，手机通过网页访问。包内包含程序源码、字体、许可与 Docker Compose 配置；不含用户聊天记录、登录密码、媒体上传或 API 密钥。

2026-11-18 完整审查版：聊天语音点按播放、再点停止。头像和朋友圈背景图共用图片格式识别。模型回复中的内部消息编号会自动过滤，已有消息的引用仍可定位。角色配置一次保存全部修改，用量页保留本次打开时选择的筛选。全新安装从空白账号开始，站点一键配置需填入自己的 API Key。

逐项验收版更新：在聊天里明确让好友把新图发过来时，生成成功后可直接发送并保存进相册。从添加朋友页可以搜索已保存的手机号。关闭收藏语音详情会停止播放。转账说明支持用 Escape 返回转账表单。分段回复支持保存默认小数，表情批量补全在没有图片转述模型时会提示配置方法。

2026-11-17 表情库更新：角色配置 → TA 的表情库 → 从我的表情包库添加；聊天表情与普通图片分开标注，不自动扩充角色图库。图库可多选上传 PNG、JPG/JPEG、WebP、GIF、BMP、AVIF，静态图在手机或电脑浏览器上传前自动压缩，结果保存到部署服务器；GIF/APNG/动态WebP保留原图。用户图库及每位好友的表情库上限200张；HEIC/HEIF 暂不支持。旧图库、角色资料、消息和配置保留。表情含义在用户表情库查看/编辑，角色配置只展示图片；自动标注复用图片转述模型，未配置可手填。共享标注随业务备份保存，动图分析帧存放在data/media中，升级时保留整个data目录。

模型编辑沿用添加时的服务商和分类，其他参数按用途折叠展示。聊天容量填0自动读取型号资料，支持中转别名匹配；页面显示识别到的型号和容量，实际聊天与压缩使用同一结果。手填正数优先；无法识别时明确标示暂用容量，具体变体不明确时列出候选。已有模型、密钥和隐藏参数保留。连接测试仅保留模型卡片旁的插头图标，参数为齿轮图标；成功提示显示模型名和整次请求耗时；图片生成不提供测试，其他类别发出固定的简短真实请求，失败明确显示，语音合成结果可试听。模型配置隐藏音色输入并保留原值。小手机首页集中主对话模型、回退顺序、图片转述和上下文管理；支持总结与按轮次裁剪，原配置默认继续总结，裁剪不删除聊天记录。

## 已有实例升级

### 启用网页下载进度

新安装 v0.13.28 已包含进度上报。旧服务器先在网页升到 v0.13.28，再在阿里云服务器的 root 终端执行一次下面的命令。它从已安装的镜像取出更新程序，之后仍在网页点「立即更新」。

```bash
(
  set -euo pipefail
  cd /opt/pipi-phone
  image=$(docker inspect -f '{{.Image}}' "$(docker compose -f compose.yaml ps -q pipi-phone)")
  test "$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.version"}}' "$image")" = 0.13.28
  stage=$(mktemp -d /run/pipi-progress.XXXXXXXX)
  docker run --rm --pull=never --network none --read-only --cap-drop ALL --entrypoint tar "$image" \
    -C /opt/pipi-install -cf - package.json scripts lib | tar --no-same-owner -xf - -C "$stage"
  python3 "$stage/scripts/install-https.py" --upgrade-from-release /opt/pipi-phone
)
```

下一次下载时，打开「我 → 设置 → 关于屁屁机 → 网页程序更新」即可查看进度。已经打开的旧版页面在本次升级完成后刷新即可。

### 旧服务器首次接入阿里云镜像

网页更新需要同时升级服务器上的更新服务和小手机容器。已经用标准 HTTPS 安装器启用网页更新的服务器，可在 root 终端执行以下命令。请把 `tag` 设为已经正式发布、包含 `--upgrade-from-release` 入口的版本。这里以 v0.13.28 为例。原部署目录可以是解压得到的目录。

```sh
(
  set -eu
  tag=v0.13.28
  source_dir=$(mktemp -d)
  git -c http.version=HTTP/1.1 clone --depth 1 --branch "$tag" \
    https://github.com/chouoi344/pipi-phone.git "$source_dir"
  python3 "$source_dir/scripts/install-https.py" --upgrade-from-release /opt/pipi-phone
)
```

命令沿用现有地址、证书、资料卷和更新任务。已有更新任务时，请等任务结束。以后从「我 → 设置 → 关于屁屁机 → 网页程序更新」操作。服务器会按自身架构选择 GitHub 官方发布中的那一份镜像，例如杭州 x86 服务器会显示「正在从阿里云下载官方新版镜像（amd64）」。国内下载失败或缺少对应架构时，会从 GitHub 按同一份正式发布的指纹拉取。升级成功后，可在原目录用以下命令核对运行中的来源和版本：

```sh
cd /opt/pipi-phone &&
docker inspect --format '{{.Config.Image}}' "$(docker compose ps -q pipi-phone)" &&
docker compose exec -T pipi-phone node -p "require('./package.json').version"
```

从阿里云下载并成功切换后，第一行是包含 `.personal.cr.aliyuncs.com/chouoi344/pipi-phone@sha256:` 的地址；第二行是服务器实际运行的版本。

### v0.13.24 的 GitHub 下载修复

如果旧版提示「发现更新版本：无法连接 GitHub」，而服务器仍能从 Git 仓库获取源码，标准 HTTPS 安装可以用下面的命令手动升至 v0.13.24。先从「我 → 设置 → 聊天记录管理」导出备份，等待运行中的更新任务结束。在原部署目录通过管理员终端执行：

```sh
cd /opt/pipi-phone &&
git -c http.version=HTTP/1.1 fetch --depth=1 origin tag v0.13.24 &&
git show v0.13.24:scripts/install-update-fix-0.13.24.sh | bash
```

命令使用原更新服务校验正式版本、下载镜像并备份资料。安装期间会短暂重启。刷新原网址，到「关于屁屁机」核对服务器版本。容器镜像下载仍需要服务器能访问 GHCR。

使用公网 HTTPS 安装的服务器，请打开「我 → 设置 → 关于屁屁机 → 网页程序更新」，点「检查更新 → 立即更新」。若旧服务器显示「未启用一键更新」，请在原部署目录执行一次[旧版 HTTPS 启用命令](docs/WEB-UPDATE.zh-CN.md#旧版公网-https-安装)。这条路径会沿用原来的资料卷和证书。下面的手动替换步骤仅适用于自行管理程序和数据卷的部署。

0.13.21 的新网页兼容旧宿主更新服务。旧宿主的独立复核仍依赖原来的匿名 API；要完整使用新的官方更新目录，需要在没有更新任务进行或等待处理时，停止原更新服务，备份并同步原部署目录的 `scripts/compose-updater.cjs` 和 `lib/updates.cjs`，再启动同一个服务。网页容器升级不会替换这两个文件。保留原 `.env.updates`、`.pipi-updater/` 和 `.pipi-update-channel/`，继续使用原项目名、端口和资料卷。单独重跑 `install-https.py --enable-updates` 不会下载新版宿主脚本，也不会重启正在运行的旧服务。

先从原程序导出备份，并保留原数据目录或数据卷。0.13.0 启动时会先保存迁移前的备份，再把旧内嵌图音频整理成文件。目录、空间要求和旧版本恢复见[0.13.0 升级说明](升级说明_0.13.0.md)。使用 Docker Compose 的用户仍可按[网页更新说明](docs/WEB-UPDATE.zh-CN.md)启用网页更新。

真机反馈版可直接解压安装。升级时沿用原数据目录或 Docker 数据卷，重启后刷新网页。聊天备份恢复仅在确实丢失某项存储密钥时提示重新填写，具体缺失的模型可在模型页查看。

升级继续使用原数据目录。日程、生活档案、衣柜、相册、共同记忆、音色和原模型配置沿用已有记录。连续 72 小时没有用户消息的好友暂停排新日程。主动信息和提醒使用好友已有设定，新自定义默认在用户忙完 60 分钟后询问，最多连续 4 轮未回。自己配置在睡眠期间先等，醒后最多补一条。用户要求的准点提醒照常发。

业务备份使用 TAR 导出，可携带引用的图片、语音和完整共同记忆，包括已归档的记忆与画像。恢复到另一实例后可重新打开备份携带的图片。旧 JSON 文件可照常导入，其中缺失的附件需要从原实例另外备份。导出默认包含模型 API Key 和媒体，可按需要取消相应选项，登录会话由各实例独立管理。

本轮上下文调整不需要迁移资料或重新配置模型。保持“先按轮数裁剪，再按容量判断总结”的顺序；只剩当前轮仍超估算容量时交给上游处理，不在本地直接拦截。已有阈值、轮数和摘要保留。

本轮底层可靠性更新沿用已有数据目录。新增聊天工具历史随业务备份恢复，旧备份仍兼容；更新前未保存的完整工具过程不会凭空补写。分段回复遇到服务重启后，点击原消息旁的失败标记重试，只续发剩余缓存。已有主模型和备用模型选择保持原样，未设置备用时只进行当前模型的有限次重试。

1. 在原程序的「我 → 设置 → 聊天记录管理」进入备份与恢复，导出备份。迁移模型密钥时勾选「包含模型 API Key」。停止原程序后可另存原数据目录或数据卷快照，完整数据快照（`/app/data`）可保留 `pipi.sqlite`、`livingmemory.sqlite`、`media/`、`audio-cache/` 与密钥状态。
2. 解压本包，把程序文件更新到**原部署目录**。保留原有 `.env`、数据目录/数据卷及域名、端口配置；如需启用 `choupi.tech` 默认环境变量，可参考包内 [compose.yaml](compose.yaml)。
3. 如果原实例使用 Docker Compose，在原目录、沿用原项目名执行：

   ```sh
   docker compose up -d --build
   ```

   原来用过 `-p 项目名` 的，继续带相同的 `-p`。Compose 会更新同一服务并保留 `/app/data` 原卷（`pipi-data`）；不要在每个版本的新目录里另起一套，也不要执行 `down -v`。
4. 如果原实例直接运行 Node，保留原数据目录（`DATA_DIR`）和环境变量，停止旧进程后按原启动方式重启。

安装本版后打开「我 → 设置 → 关于屁屁机」，图标下方应显示网页版本 v0.16.3。本源码对应安卓 App 0.1.32（安装编号 34），已安装的 App 版本可在同一页的「安卓 App 更新」查看。沿用原来的 /app/data 数据卷即可继续查看已有聊天和照片。

- `pipi.sqlite`：主业务数据、消息、好友与设置
- `livingmemory.sqlite`：长期记忆卡片与角色人物画像独立侧库
- `media/`：人物正脸/全身参考图与生成的自拍原图（经 `/api/media/*` 安全读写）
- `audio-cache/`：语音合成 MP3 7 天缓存

用过安卓 0.1.10 测试包（编号 11）的手机也需要点一次「安卓 App 更新」。0.1.10 的历史正式包（编号 12）已修复部分手机无法点选 JPG/JPEG 照片的问题，当前正式包继续保留此修复。

若需迁入原 AstrBot LivingMemory 插件记忆，请进入对应好友的「角色配置 → 共同记忆与迁移 → 迁移与备份」，上传 `livingmemory-export-*.json` 或 `.csv` 文件（最大支持 `128 MB`），按分组勾选导入。

好友人设在“我 → 我的人设”创建、导入和维护，再通过人设卡片的三点菜单绑定朋友。文件夹右侧的三点菜单可删除文件夹，其中的人设移回首页，好友绑定保持不变。绑定后以人设正文为准，不再叠加旧独立设定、关系和用户身份；解除绑定后沿用保留的旧设定。旧资料和绑定均随业务备份保存，原“我的身份”编辑入口已移除。所有好友统一使用设置中的全局聊天模型。

升级后确认“小手机 → 模型”的用途、好友单独模型和“小手机 → 时区”。此前版本的备份导入同样执行模型转换。若需要退回旧程序，应恢复升级前完整数据快照；旧程序不认识本版新增的引擎数据。

### 从 Git 下载的标准 Docker 安装

如果第一次用 `git clone --branch` 下载的正式版装在 `/opt/pipi-phone`，可以在原目录运行下面的命令，切到当时的最新正式版。它适用于只使用仓库默认 Compose 文件的部署；已启用网页一键更新的实例，请直接在「关于屁屁机」更新。

```sh
cd /opt/pipi-phone
tag=$(basename "$(curl --http1.1 -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/chouoi344/pipi-phone/releases/latest)")
git -c http.version=HTTP/1.1 fetch --depth 1 origin tag "$tag" &&
git switch --detach "$tag" && docker compose up -d --build
```

## 首次安装

新 Ubuntu 公网服务器需要 Python 3、curl、Docker 和 Compose 2.24.4 或更新版本。在云安全组和服务器防火墙放行 TCP 80 和 443，然后在管理员终端进入解压出的 `pipi-phone` 目录运行：

```sh
python3 scripts/install-https.py
```

脚本会识别公网 IP，下载小手机和 Caddy 网关所需的镜像。Caddy 负责在 80 端口完成证书验证，在 443 端口提供加密网页。浏览器通过 `http://公网IP/` 进入时会自动转到 HTTPS。看到终端显示「小手机已就绪」，即可按下文读取一次性令牌，在显示的网址上设置名字和访问密码。安卓 App 里粘贴同一条完整的 `https://` 网址。原来的 18766 端口仅供服务器本机使用。

每台服务器独立向 Let's Encrypt 申请免费的短期 IP 证书。Caddy 会提前续期并自动使用新证书。请持续对公网开放验证端口 80，保留证书数据卷 `pipi-certificates` 和业务资料卷 `pipi-data`。[公网 IP 证书说明](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability) · [Caddy 自动续期说明](https://caddyserver.com/docs/automatic-https)

- 提示「尚未取得手机可信的证书」时，检查安全组是否对公网开放 80/443，以及终端显示的 IP 是否与云控制台一致。多公网 IP 或出口与入口 IP 不同时，使用 `PIPI_PUBLIC_IP=实际入口IP python3 scripts/install-https.py`。修好后在原目录重跑即可。
- 如果 80/443 已由其他网站或面板使用，请在原面板将自己的 HTTPS 网址代理到 `http://127.0.0.1:18766`，保留现有网站。已启用网页一键更新或自定义 Compose 的实例，也请在原部署中配置代理。详见[反向代理和大备份](#反向代理和大备份)。
- 新装后在原目录使用普通 `docker compose` 命令，安装脚本创建的 `compose.override.yaml` 会自动加载 HTTPS 配置。`.env.https` 记录证书对应的 IP。若 Docker 报网段重叠，请在原目录 `.env` 设置 `PIPI_HTTPS_PREFIX` 为该服务器空闲的私网前三段，例如 `172.29.187`，再重跑安装。
- 只在电脑本机试用，无需公网证书。在未启用上述 HTTPS 配置的源码目录执行 `docker compose up -d --build`，打开 `http://127.0.0.1:18766/`。

Compose 新装默认使用项目名 `pipi-phone`。请在安装完成后立即打开网页，填写名字、访问密码并再次确认密码。首次设置完成前，其他能访问网址的人也可以先创建账号。如条件允许，首次设置期间请仅允许自己访问。升级已有实例时请使用 `-p 原项目名` 或 `COMPOSE_PROJECT_NAME` 沿用原资料卷，继续使用原密码登录。

公网 HTTP 连接会以明文传输密码和聊天内容。使用聊天里的麦克风录音或听写时，公网浏览器需要 HTTPS。

如果已有部署只希望通过本机或同机反向代理访问，请在更新部署文件前，在原目录的 `.env` 设置 `PIPI_HOST_BIND=127.0.0.1`。原来显式配置的监听地址和 `PIPI_PORT` 端口继续生效。只在网页中更新服务器镜像时，端口仍按服务器上原有的 Compose 文件发布。

首次安装从空白通讯录和聊天记录开始。在聊天首页点“创建新朋友”即可添加角色。

也可安装 Node.js 24 或更新版本后，依次执行 `npm ci`、`npm run build:web` 和 `node server.cjs`。Windows 可双击 `start.cmd`，Linux / macOS 可执行 `./start.sh`，脚本会在需要时安装锁定版本的图片处理和页面构建依赖。Docker 镜像已包含运行依赖和构建好的页面资源。

## 模型和屁屁自己的站（choupi.tech）

打开“我 → 设置 → 小手机 → 模型”，顶部保留“屁屁自己的站”一键配置入口；“＋ 添加服务商”可单独添加 DeepSeek、OpenAI、Gemini、通义千问、小米 MiMo、硅基流动或自定义 OpenAI 兼容服务商。分类列表不再重复显示“屁屁云站”，已保存的服务商和密钥继续保留。

“语音转文字”下分别选择“录完后转文字”和“语音条理解”。前者用于聊天时右滑转文字发送，也用于聊天「＋ → 语音转文字」的草稿听写，可选 `mimo-v2.5-asr`。后者用于直接发出的语音条，可选 `qwen3.8-omni-flash`，转写原话并分别理解内容情绪和实际语气。普通转写模型也可用于语音条，但不会推测声音情绪。录完后由浏览器转成 16kHz 单声道 WAV 再上传，不边录边传、不在服务器运行语音模型；旧聊天音频保持原样。

各分类在服务商的“管理模型 → 获取模型”中都可多选添加，不改变已选用途。返回后点“选择模型”指定实际使用项：聊天候选1～4个，其余每个用途1个。获取成功仅显示服务商返回的型号；获取失败或空列表不会删除旧配置。聊天型号的文本、识图、音频、工具使用按已知资料填入，未知型号默认全开；开启选项不代表上游已经通过实测。编辑时可以手动调整。

小米官方地址自动填入 `https://api.xiaomimimo.com/v1`。MiMo 使用 `/chat/completions` 的 `input_audio`，Omni 使用同一路径的流式响应，普通 OpenAI 转写使用 `/audio/transcriptions`。模型参数中的“调用方式”可覆盖自动识别，以适配中转站自定义型号。BreezeBlue 新建服务商使用官方 `https://api.breeze.blue/v1`，既有地址保留，`breeze-tts` 自动使用专用语音接口；合成前仍需配置音色 ID。`jev` 判断模型自动使用 `/systemone`，重排序使用 `/rerank`。

Docker 和直接运行 Node 都内置 `https://choupi.tech/v1` 与下列分组模型推荐和预设。

- 对话推荐型号为 `gemini-3.8-flash-按次`。在服务商卡片里添加型号后，到「小手机 → 对话设置」手动选择主模型和图片转述模型。
- 语音：`breeze-tts-2`。好友音色在角色基础配置中选择。
- 画图：`gpt-image-2.5-sunburst`。
- 辅助：`mimo-v2.5-asr` 用于输入框转写，`qwen3.8-omni-flash` 用于语音条理解，另含 `jev-latest`、`Qwen/Qwen3-VL-Embedding-8B` 与 `Qwen/Qwen3-VL-Reranker-8B`。

使用其他站点时，可以设置对应的 `PIPI_*_SOURCE_URL` 和 `PIPI_*_MODEL` 环境变量。Docker 可通过同目录 `.env` 设置。直接运行 Node 时，在启动前设置环境变量。环境变量指定的地址只在运行时生效，移除后使用数据库原有地址。首次切换到其他地址时，请填写该地址对应的 API Key。

默认拒绝连接本机、私网及保留地址。`ALLOW_PRIVATE_PROVIDERS=1` 仅用于有明确隔离边界的本地模拟测试，正常生产部署不应开启。

## 日程天气与使用范围

网页、iOS 主屏幕版和直连服务器的安卓使用服务器配置。Docker 在本项目的私有 `.env` 中设置，直接运行 Node 时使用进程环境变量。更改后需让服务进程重新读取配置。公开源码、安卓包和可分享的配置样例中不要填写密钥。

| `PIPI_WEATHER_MODE` | 适用情况 | 运行结果 |
| --- | --- | --- |
| `metno`（默认） | 个人或商业使用，免密钥 | 根据本地城市坐标获取 MET Norway 预报，查不到的地名直接用季节模拟 |
| `personal`（旧配置） | 无密钥时自动按 `metno` 处理 | 不再请求 Open-Meteo 免费服务 |
| `commercial` | 已获 Open-Meteo 商业接口使用权 | 另设 `PIPI_OPEN_METEO_API_KEY`，预报与地名查询仅走客户接口 |
| `offline` | 禁止天气联网 | 聊天、日程和衣柜继续使用季节或 AI 模拟天气 |

留空按默认值处理。模式误拼、客户密钥缺失或格式错误、其他模式误填密钥均暂停天气联网。关闭好友的「获取天气」也会停用该好友的查询。商业接口故障不会切回免费服务。配置不会购买套餐，实际使用权限以 [Open-Meteo 服务条款](https://open-meteo.com/en/terms)为准。

MET Norway 的 [开放数据](https://www.met.no/en/free-meteorological-data/Licensing-and-crediting)按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用，允许商用。程序翻译预报并按当地日期归纳温度，署名见「关于屁屁机 → 随包许可」。客户端不向外发送人设或地名。提供方会看到发起请求的服务器或单机设备的 IP 地址和城市坐标（最多四位小数）。同一坐标至少缓存 3 小时，若上游指定更晚的到期时间则继续沿用。网络异常时先用同日缓存，无缓存就按季节模拟。

服务器可设置 `PIPI_WEATHER_USER_AGENT` 补充可联系的公开网址或邮箱，例如 `weather@example.org`。程序自动附上名称与版本，留空或无效时使用项目地址。遵守 [MET Norway 接口条款](https://developer.yr.no/doc/TermsOfService/)，访问量按整个应用合计。大规模部署需统一代理、缓存及限流，超过每秒 20 个请求前须与提供方另行约定。

安卓单机及「优先在本机聊天」使用本机服务，默认也是 `metno`，不复制服务器密钥或天气模式。可选择[离线天气构建](android/README.md#本地构建)。使用 Open-Meteo 客户服务时请直连已配置的服务器。

## 内置组件与面向小白的参数布局

打开“发现 → 功能”可独立开关与调节各组件；数字、权重等底层微调项折叠在“专业微调”内。模型与时区在“我 → 设置 → 小手机”，“用量与日志”在设置首页。用量默认累计，可筛选今天、7天、15天和一个月（近30天），趋势固定近一周；日志仅保留简洁记录，可搜索、筛选和查看失败详情。已有资料与模型配置保留：
- **消息防抖 / 日程与穿搭 / 发语音 / 生图与自拍 / 主动信息 / 长期记忆 / 分段回复 / 工具调用 / 定时提醒**。
- 在“通讯录 → 好友资料 → 角色配置”可针对每位好友单独设置 **共同记忆与迁移**、**日程与穿搭**（含今日作息、TA 的衣柜与城市天气设定）、**TA 的声音**、**人物参考图与自拍**（正脸 1–3 张 + 全身 1–3 张）及 **日常联系**。

## 可选的设定市场与安卓推送

设定市场使用 `PIPI_PRESET_MARKET_URL`。可在 Compose 项目的 `.env` 中填写自己的市场地址。留空时显示未配置，不影响本机设定和聊天。

普通版无需配置 Google 推送。若使用可选的推送版本，按 [安卓推送说明](android/FCM.md) 设置服务器环境变量 `PIPI_FCM_SERVICE_ACCOUNT_FILE`，值为服务账号文件在宿主机上的绝对路径。手动运行 Compose 时一并加载 `compose.fcm.yaml`。安装器和一键更新会沿用现有标准只读挂载。若发现路径不同、文件缺失或挂载可写，请先核对原来的配置，勿把凭据放入镜像、公开目录或安装包。

开发版安卓可选择[优先在本机聊天](docs/PHONE-FIRST.zh-CN.md)。首次开启需要手机和服务器均已支持此功能，且使用 HTTPS 登录。已发布的旧版本不会自动获得这一功能。

## 提醒、时间与备份

首次登录读取浏览器时区，可在“小手机 → 时区”修改。聊天时间、免打扰、作息周期、定时提醒、模型用量和每日联系上限使用该设置。服务器需要保持运行。使用浏览器时，关闭网页后可在下次打开时查看新消息。安卓 App 可以在「App 连接设置」开启后台通知，并在系统中允许通知。

备份入口为「我 → 设置 → 聊天记录管理」。新版导出 `.tar`，默认包含 API 密钥、图片和语音。导入支持新版 `.tar` 和 88 MB 以内的旧版 `.json`。恢复会替换业务资料，目标实例继续使用自己的登录密码和会话。密钥只恢复给匹配的服务商及原地址。备份未加密，请保管好含密钥的文件。独立记忆卡片与画像仍可从「共同记忆与迁移 → 迁移与备份」导出。

图片和语音独立存放在 `DATA_DIR/media/`。新安装的聊天图片和语音默认保留 30 天，已有安装保留已保存的期限；旧资料或旧备份没有期限字段时仍按 7 天处理。当前生效期限与磁盘使用情况可在「我 → 设置 → 存储空间」查看，点「保存时长」修改后需点「保存」生效。磁盘保留空间约为总空间的 5%，最低 500 MB，最高 2 GB。空间不足时会优先处理最旧的聊天附件；收藏及相册里的独立副本继续保留。聊天消息上限为 50,000 条。

## 反向代理和大备份

登录会话最长闲置 30 天。认证成功且距离上次续期满 24 小时时，服务器延长原会话并更新同一个 Cookie（浏览器保存的登录凭据）；实时连接会跟随新的失效时间。撤销其他设备或修改密码仍会立即使其他会话失效。旧版仍有效的七天会话会在下次认证成功时就地续期，已失效会话不会复活。

直接访问小手机时，保持 `TRUST_PROXY` 未设置。同一台机器、同一网络环境内的 Nginx 或 Caddy 可设 `TRUST_PROXY=loopback`。程序和代理分开运行时，填应用实际接收到请求的代理 IP 或必要的最小网段，例如 `172.30.44.2` 或 `172.30.44.2/32`。可信代理报告 HTTPS 时，程序会自动给登录 Cookie 加 `Secure`。否则如需强制仅通过 HTTPS 携带登录凭证，可设置 `COOKIE_SECURE=1`。

代理应覆盖或追加真实连接地址。应用只接受受信任的上一跳，沿 `X-Forwarded-For` 从右往左判断客户端。将公网来源或共享网段误设为信任范围会让外部请求伪造来源地址。在部署目录的 `.env` 中按需填写变量，然后执行 `docker compose up -d` 重建服务。例：

```dotenv
TRUST_PROXY=172.30.44.2
COOKIE_SECURE=1
```

上面的 IP 要换成实际连接应用的代理地址。代理在宿主机、应用在 Docker 容器时，容器看到的地址可能是网桥网关，可按实际连接地址配置。`COOKIE_SECURE=1` 适用于浏览器使用 HTTPS 的部署。

Nginx 可在小手机站点的反代位置使用下面的设置。`client_max_body_size 0` 取消 Nginx 请求体上限，关闭代理缓冲让较大的备份逐步传输。应用本身会在连续两分钟没有传输时断开。[Nginx 请求体设置](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size) · [Nginx 代理模块](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_request_buffering)

Nginx 1.25.1 及以上版本在开启 TLS 的 `server` 中使用 [http2 on](https://nginx.org/en/docs/http/ngx_http_v2_module.html#http2)。浏览器与 Nginx 之间可用 HTTP/2，Nginx 到本机应用保留 HTTP/1.1。可参考 `deploy/nginx-https.conf`。

```nginx
http2 on;
location / {
    proxy_pass http://127.0.0.1:18766;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 0;
    client_body_timeout 180s;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_read_timeout 180s;
    proxy_send_timeout 180s;
}
```

用 Caddy 时，保留 `reverse_proxy` 的默认逐步转发。站点不配置 `request_body max_size` 上限，也不启用把备份读进缓冲区的 `request_buffers`。如全局配置了读写超时，确认它允许备份请求持续传输。[Caddy 反代文档](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) · [Caddy 请求体文档](https://caddyserver.com/docs/caddyfile/directives/request_body)

```caddyfile
pipi.example.com {
    reverse_proxy 127.0.0.1:18766
}
```

Cloudflare Tunnel 可将源服务设为 `http://127.0.0.1:18766`。在同一网络环境直接转发时，应用设 `TRUST_PROXY=loopback`，按需在 `ALLOWED_HOSTS` 中列出允许的域名（用逗号分隔）。留空时接受合法域名，反向代理需保留原始 Host。使用容器或再接一级代理时，按实际上一跳配置可信来源。Cloudflare 域名自身有请求体上限。超限的大备份可在服务器本机或通过自己的内网入口恢复。[Cloudflare 上传限制](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/)

```yaml
ingress:
  - hostname: pipi.example.com
    service: http://127.0.0.1:18766
  - service: http_status:404
```

## 忘记访问密码

如仍记得当前密码，请在「账号与安全」中修改。忘记密码或旧版密码重置中断时，由服务器管理员在部署目录运行以下命令。

```sh
docker compose exec pipi-phone node lib/password-reset.cjs
```

直接用 Node 运行的用户，在项目目录执行 `node lib/password-reset.cjs`，确保使用原服务的 `DATA_DIR`。根据终端提示输入两次新密码，输入时不会显示字符。成功后旧登录会话失效，资料保留。重新打开原网址，用新密码登录即可。请勿把密码写入命令或配置文件。

## 关于页源码入口

`SOURCE_URL` 是启动时传入的源码地址。填写与当前运行版本对应的完整源码仓库或源码包下载地址，允许 HTTP/HTTPS，不允许地址中包含用户名密码。未配置时，“源代码”显示“项目仓库”并指向 [GitHub 首页](https://github.com/chouoi344/pipi-phone)，该链接只能用于浏览公开项目，不能说明与部署版本一致。非法地址会阻止启动并给出明确错误。

- 新包的 Docker Compose 已读取同目录 `.env` 中的 `SOURCE_URL`。升级时保留原 Compose；如原文件未传入此变量，在该服务的 `environment` 下加入 `SOURCE_URL: "${SOURCE_URL:-}"`。
- 直接运行 Node 时，先在当前终端设置环境变量再启动（PowerShell：`$env:SOURCE_URL = 'https://example.org/your-source'`）。未准备地址时不要设置。
- 地址只控制源码入口，不写入业务备份，不改变模型服务配置。修改后重启生效。

准备对外提供源码时，用这个具体版本的源码构建。在原构建目录执行 `node scripts/build-license-notices.cjs --check`，再执行 `node scripts/check-source-match.cjs "另一份解压后的源码目录"` 检查页面、运行逻辑、安卓工程、声明及主要构建文件是否相符。请另行检查下载地址能否免费打开、依赖的对应源码及重建条件。不要打包运行数据、私钥或本地凭据。详见[商用与交付复核](docs/license-audit/商用与交付复核.md)。

本项目沿用 [AGPL-3.0-only](LICENSE)。提供受第 13 条约束的修改版网络服务时，应向远程交互用户显著提供免费获取对应源码的途径。未配置入口或指向不匹配的版本不能完成源码交付。另见[授权与服务边界](docs/license-audit/当前版本.md)。

## 版本检查来源

关于页默认检查官方仓库 `chouoi344/pipi-phone` 的正式 Release，环境变量 `PIPI_UPDATE_REPOSITORY` 可覆盖来源。默认 Compose 只启用版本检查，一键安装需按 [网页更新说明](docs/WEB-UPDATE.zh-CN.md) 配置宿主机更新服务。
## 网页网络等待与恢复（P0-4）

普通网页接口最多等待 20 秒；日程、记忆、朗读、转写等模型接口等待 180 秒。上传、备份准备和恢复以连续 60 秒无进度为中止条件，持续传输不会因总时长超过一分钟而中断。浏览器原生备份下载仍由下载列表管理。

出现「网络超时，请重试」后，同步队列会继续运行；切回前台或重新联网会取消尚未结束的旧同步并立即补收。修改资料、聊天和上传不会因为同步重连而被自动重发。

朗读和语音转文字也支持 `sync-v1` 增量协商，新网页合并消息变化后照常播放音频、显示文字；未启用增量的旧客户端保持完整资料响应。此项不改变语音模型配置（P1-5）。
