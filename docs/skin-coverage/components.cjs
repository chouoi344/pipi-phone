// SPDX-License-Identifier: AGPL-3.0-only
// 主选择器出现在采集页面上，其余项作为联动样式的检索入口。用空格分隔。
'use strict';
const parts=[
 ['底部导航','导航与列表','chats','.bottom-tabs .tab .tab-label .waterdrop-dock-slider','消息、通讯录、发现、我共享。要一起核对选中态、未读角标和底部安全区。'],
 ['标题与右上角按钮','导航与列表','chats','.topbar .header-leading .header-actions .icon-btn','标题居中不随两边按钮宽度移动，图形和可点击区域分别调整。'],
 ['搜索框','导航与列表','chats','.search-bar .search-input-wrap .search-entry','核对聚焦、清空和取消。通讯录搜索结果不应继续为隐藏的字母栏留位。'],
 ['全部 · 未读 · 置顶','导航与列表','chats','.classic-chat-filters .filter-label','切换时要保留选中线、文字与实际点击区域。'],
 ['会话列表卡片','卡片与资料','chats','.conversation .conversation-wrap .conversation-copy .conversation-avatar','改外观时比较普通、置顶、未读、侧滑和无聊天状态。主页不重复配置提醒。'],
 ['通讯录入口卡片','卡片与资料','contacts','.cell .contact-tool .waterdrop-contact-group .contacts .contacts-count','新朋友和标签共用。空列表、搜索和有好友三种状态都要与搜索框对齐。'],
 ['通讯录字母栏','导航与列表','contacts','.contact-index-rail .contacts-index .contacts-has-index','字母热区与文字分开留位。检查滚动和同字母的多名好友。'],
 ['发现功能列表','卡片与资料','discover','.section .cell-icon .cell-body .list-item','注意左侧图标、分隔线、尾箭头和未开放的灰色图文。'],
 ['我的状态','卡片与资料','me','.me-status-row .me-status-button .me-status-friends','对比无状态与已设置状态。未开放的朋友状态保持原交互。'],
 ['头像与资料行','卡片与资料','profile','.profile-avatar-row .avatar .cell-value','圆角与图片裁切界限要一致，检查占位头像和长名称。'],
 ['好友名片','卡片与资料','role','.role-hero .role-actions .friend-profile-cell','检查备注、个性签名、长名字和底部操作。'],
 ['聊天信息与开关','表单与设置','chat-info','.native-switch .chat-members .member-add','注意开和关的对比度，不能通过换肤改变开关值。'],
 ['模型配置提醒','聊天与动态','chat','.model-guide','未配置模型时在会话内给出去配置入口。不要在消息列表再放一次。'],
 ['消息气泡','聊天与动态','chat','.message-bubble .message-row .mine .message-body .message-quote .quote-author .quote-image','检查左右气泡、长文字、表情和深浅背景。引用短昵称完整可见，图片可定位，转发快照保留作者。'],
 ['红包消息卡片','卡片与资料','chat','.payment-card .payment-redpacket .payment-footer .payment-mark','核对待领取、已领取、过期。颜色变化不能混淆金额和领取状态。'],
 ['聊天输入栏','聊天与动态','chat','.chat-composer .compose-field .compose-input .compose-trailing .composer-quote .composer-quote-copy','语音、加号、表情和发送键一起看。引用位于输入框下方，核对多行输入、待发图片、键盘和展开的面板。'],
 ['朋友圈封面','聊天与动态','moments','.moments-cover .moments-profile .moments-sheet','检查头像、昵称、封面和动态列表交界，不能遮挡首条动态。'],
 ['发表朋友圈','聊天与动态','post','.moment-compose .moment-compose-text .moment-compose-photos .moment-compose-cell','空白起步、正文增长、图片排列和可见范围共同决定高度。'],
 ['收藏分类','导航与列表','favorites','.favorites-tabs .favorites-search .ui-empty','切换分类保持搜索交互，检查无数据和有内容的留白。'],
 ['新建与编辑笔记','表单与设置','note','.favorite-note-editor .note-editor-tools #note-add-todo','空白时按钮跟在正文下方。多行、待办、图片和保存重开分别检查。'],
 ['编辑页标题栏','浮层与提示','note','.modal-header .modal-submit .modal-close','取消和保存按钮不能挤偏标题。观察禁用、提交中和失败状态。'],
 ['通用设置列表','表单与设置','settings','.section .plain-cell .settings-content .ui-group','小标题、卡片和全宽行分别核对，避免子容器再次添加外边距。'],
 ['账号与安全','表单与设置','account-security','.section .account-content .section-title','和相邻设置页对齐，表单不应贴住屏幕两边。'],
 ['导出与恢复入口','表单与设置','backup','.section .page-note .status-icon','说明文字的透明容器与实际可见的卡片分开测量。'],
 ['通知设置','表单与设置','web-notifications','.switch .web-notify-content .page-note','保留系统权限、浏览器能力和开关之间的逻辑。'],
 ['好友配置分类','表单与设置','role-config','.category-tabs .category-tab .pt-category-group .pt-basic-root','顶部分组和资料卡的边缘要对齐。检查切换页签后的滚动位置。'],
 ['好友配置表单','表单与设置','role-config','.pt-field-grid .pt-identity .lb-field .life-field .pt-settings-save','检查空值、已填值、清空、长文本与底部保存。'],
 ['好友拍一拍','表单与设置','friend-pat','.lb-pat .lb-pat-preview .lb-pat-input .lb-pat-help','与个性签名同页填写。检查名字、后缀和预览联动，清空后保留焦点，保存好友配置后重开。'],
 ['模型设置卡片','表单与设置','engine-home','.mh-group .mh-row .mh-row-copy .mh-row-val','检查尚未设置、已有模型、折叠项以及备用模型。'],
 ['陪伴功能入口','卡片与资料','engine-functions','.fn-hub-card .fn-hub-row .fn-hub-icon .fn-hub-title','共用功能图标与状态标识，检查关闭状态和长标题。'],
 ['世界书卡片','卡片与资料','worldbooks','.wb-card .wb-card-title .wb-switch-btn','长标题不能盖住右侧启用开关。'],
 ['状态按钮与更多','卡片与资料','me','.me-status-button .me-status-friends .me-status-row','检查胶囊与相邻圆点的可视高度。保留 44 像素热区，分别测试空状态和已设置状态。'],
 ['红包详情标题栏','浮层与提示','receipt','.modal-header .redpacket-detail-modal .modal-back .payment-detail-cover .payment-detail-summary','聊天中的红包进入详情，标题和返回键不能各自铺红底。经典和月白的顶栏要接上弧线，水滴保留透明玻璃。'],
 ['零钱明细','卡片与资料','bills','.wallet-transaction .wallet-bills-page .wallet-detail-summary .feature-bottom-note','从红包和钱包分别进入，核对条目、金额、单号、底部说明和逐层返回。'],
 ['朋友圈管理','浮层与提示','management','.moment-management .moment-management-modal .moment-management-cell .pipi-picker-trigger','从朋友圈右上角进入。检查整页背景、筛选、长名单滚动与邀请入口。'],
 ['邀请发动态','浮层与提示','invite','.moment-invite .feature-callout .feature-note','检查前后两层抽屉及错误状态。验收用本地假模型。'],
 ['一键配置','浮层与提示','relay','.relay-key-group .relay-group-badge .relay-group-state #relay-auto','小屏滚到最后一组，确认没有系统滚动条占宽，仍可滑动和提交。'],
 ['搜索服务商','浮层与提示','provider','#model-provider-search .search-wrap .provider-grid .provider-choice','查看正常列表、无结果、清空、选中后模型搜索行和键盘焦点。'],
 ['设定市场内置卡','卡片与资料','market','.rp-builtin .rp-builtin-import .rp-builtin-faces .rp-snippet','核对原文开头、头像、三张参考图和导入入口。另测已导入、删除重导、远程超时。'],
 ['内置设定详情','卡片与资料','market-detail','.rp-preview .rp-preview-prompt .rp-gallery .rp-preview-footer','查看原文并滚动到底，核对图片顺序、只读状态、返回和一键导入。'],
 ['设定市场空状态','卡片与资料','market-empty','.rp-market-empty .rp-market-empty-actions .rp-market-empty-icon','隔离空清单检查未连接时的背景和刷新键。'],
 ['钱包入口','卡片与资料','wallet','.wallet-index-group .wallet-index-row .wallet-footer','金额、图标和底部提示都要有足够对比度。'],
 ['皮肤选择栏','表单与设置','skins','.skin-dock .skin-swatch .skin-cta-btn','使用中和正在预览是两种状态。新样式也要提供单独的预览。'],
 ['右上角加号菜单','浮层与提示','menu','.top-menu .menu-dismiss','浅深背景下都要读得清，遮罩不能穿透。'],
 ['底部操作菜单','浮层与提示','sheet','.sheet-actions .sheet-action .sheet-caption','操作、危险项和取消分开处理，保留安全区。'],
 ['确认对话框','浮层与提示','confirm','.alert-dialog .alert-actions #alert-confirm','确认、取消、危险按钮和长内容都需要可读，避免在玻璃上再叠模糊。'],
 ['保存提示','浮层与提示','toast','#toast .toast-success .toast','图标和文字应紧凑排列，短提示不会撑满，长提示能换行。']
];
const names={
 discoverRepository:'模型仓库',
 chat:'消息',contacts:'通讯录',discover:'发现',me:'我',plus:'加号菜单',add:'添加',search:'搜索',chevron:'进入',back:'返回',more:'更多 三点',close:'关闭',image:'照片',camera:'拍摄',video:'视频',voice:'语音',voiceWave:'语音波形',mic:'麦克风',keyboard:'键盘',smile:'表情 笑脸',voiceBubbleWave:'语音气泡',heart:'点赞',wallet:'钱包',meFavorites:'我的收藏',toolFavorites:'工具收藏',messageFavorites:'消息收藏',toolImage:'相册',toolCamera:'拍摄',toolContact:'个人名片',toolCards:'卡券',toolMusic:'音乐',toolVideo:'视频通话',toolLocation:'位置',toolVoice:'语音',toolFile:'文件',toolRedpacket:'红包',toolTransfer:'转账',toolGift:'礼物',settings:'设置',check:'勾选',book:'书本',edit:'编辑',services:'服务',moments:'朋友圈',channels:'视频号',info:'详情',quote:'引用',transfer:'转账',send:'发送',cloud:'云端',logout:'退出',qrcode:'二维码',scan:'扫一扫',addFriend:'添加朋友',skin:'皮肤',upload:'上传',games:'游戏',miniProgram:'小程序',discoverModels:'模型配置',discoverCompanion:'陪伴功能',discoverWorldbook:'世界书',discoverUsage:'用量与日志',discoverReminder:'提醒',discoverLedger:'记账本',meAlbum:'相册',mePersona:'设定仓库',meEmoji:'我的表情',meSettings:'我的设置',location:'位置',file:'文件',music:'音乐',shopping:'购物',group:'群组',tag:'标签',mute:'免打扰',gift:'礼物',shake:'摇一摇',nearby:'附近',redpacket:'红包',contactCard:'名片',backupExport:'导出',backupRestore:'恢复',
 statusHappy:'开心',statusDaze:'发呆',statusBusy:'忙碌',statusFocus:'专注',statusFish:'摸鱼',statusWork:'工作',statusTravel:'出行',statusExercise:'运动',statusCoffee:'咖啡',statusRest:'休息',statusMusic:'听歌',statusGame:'游戏',statusSleep:'睡觉',statusOther:'其他状态'
};
const tiles=[
 '消息','通讯录','发现','我','消息 · 选中','通讯录 · 选中','发现 · 选中','我 · 选中',
 '朋友圈','模型配置','陪伴功能','世界书','用量与日志','新的朋友','标签','红包表情 笑脸',
 '服务','收藏 · 动作','相册 · 识图','设定仓库','皮肤','设置','定时与等待','日程',
 '个人信息','账号与安全','消息提醒','时区','朋友权限','备份与恢复','存储空间','关于',
 '语音','图片 · 自拍','记忆','分段','模型列表','模型选项','备用模型','应用连接'
];
module.exports={parts,names,tiles};
