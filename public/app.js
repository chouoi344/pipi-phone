'use strict';
(() => {
  let view = document.getElementById('view');
  const overlay = document.getElementById('overlay');
  const toastEl = document.getElementById('toast');
  // Adapted from LiangNiang/fake-world, GPL-3.0-only, commit
  // de336cfc469772bccdf00ef1f91bfbf8d3953d08. Source: packages/web/src/assets,
  // wechatComponents/{BottomNavbar,List,User/UserAvatar}, and conversation header/footer.
  // Plain DOM implementation retains this application's server-backed business actions.
  // Native layout/interaction reference: alexiscn/WeChatSwift (MIT code),
  // Commit 75d83cd281cd7cf2f9a7153292ab3fca260293bd; Screenshots/01-03; SessionCellNode (48px avatar, 72px row, 76px separator),
  // SessionMoreMenuFloatView (160px x 56px rows), ChatRoomToolPanelNode
  // (4 x 2 paging, 64px buttons), ChatRoomContactInfoViewController (8px groups).
  // Reference artwork/fonts are not copied; this app reuses the GPL icon set below.
  // Masks are rendering derivatives: the upstream React SVG root fill is resolved
  // to black while original licensed SVG bytes remain intact in /icons.
  const iconVersion = '0.13.13';
  const assetIcon = (name, color = false, cls = '') => color
    ? `<img class="icon asset-icon ${cls}" src="/vendor/fake-world/icons/${name}.svg?v=${iconVersion}" alt="" aria-hidden="true">`
    : `<span class="icon mask-icon ${cls}" style="--icon-url:url('/vendor/fake-world/masks/${name}.svg?v=${iconVersion}')" aria-hidden="true"></span>`;
  const nativeIcon = name => `<span class="icon mask-icon" style="--icon-url:url('/vendor/native-icons/${name}.svg?v=${iconVersion}')" aria-hidden="true"></span>`;
  // The upstream chat mark uses a white fill / dark stroke when inactive. Keep its
  // licensed path unchanged so both states follow BottomNavbar, rather than drawing a substitute.
  const chatMark = `<svg class="icon chat-mark" viewBox="0 0 29 28" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M14.875 23.3333C21.3184 23.3333 26.5417 18.8935 26.5417 13.4167C26.5417 7.93984 21.3184 3.5 14.875 3.5C8.43172 3.5 3.20837 7.93984 3.20837 13.4167C3.20837 16.3758 4.73321 19.0322 7.15142 20.8492L6.79898 23.8812C6.76178 24.2012 6.99104 24.4908 7.31105 24.528C7.42049 24.5407 7.53129 24.5222 7.63063 24.4746L11.1107 22.8058C12.2917 23.1478 13.5579 23.3333 14.875 23.3333Z"/></svg>`;
  // GPL-3.0-only rendering adaptation of fake-world favorites.svg's cube geometry.
  // The three filled faces are separated by transparent Y-shaped gaps. This is
  // a secondary-reference approximation, not copied proprietary WeChat artwork.
  const chatFavoritesMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 2.2 9 5.25-9 5.2-9-5.2Zm-9 6.65 8.4 4.85v8.5L3 17.3Zm18 0v8.45l-8.4 4.9v-8.5Z"/></svg>';
  // Original common geometric tool symbols (GPL-3.0-only). Filled subjects
  // follow the accepted secondary sample; they do not certify 8.0.80 artwork.
  const toolRedpacketMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4.5" y="2.5" width="15" height="19" rx="1"/><path d="M4.5 7c3.8 4.4 11.2 4.4 15 0" fill="none" stroke="#fff" stroke-width="1.2"/><circle cx="12" cy="10.5" r="1.6" fill="#fff"/></svg>';
  const toolTransferMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14.6 4.2 20.4 9.6v1.5H3.6V9.3h12.3V5.6Zm-5.200 15.600L3.600 14.400v-1.500h16.800v1.800H8.100v3.700Z"/></svg>';
  const toolGiftMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4.500 5h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10.500l-3.500 2.800V18H4.500a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/><path d="M12 11.200c-1.600-2.600-4.800-3.200-4.800-1.300 0 1.900 3.200 1.800 4.800 1.300Zm0 0c1.600-2.600 4.800-3.200 4.800-1.300 0 1.900-3.200 1.800-4.800 1.300Zm0 0-2.600 3.400m2.600-3.400 2.600 3.400M3 11.200h18" fill="none" stroke="#fff" stroke-width="1.100" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // Filled adaptation of the existing GPL fake-world cards.svg geometry,
  // scoped to the chat tool panel.
  const toolCardsMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 5.9 20.2 3.5a.7.7 0 0 1 .8.7v2.7L3 4.6Zm1 .1 17.2 2.3a1 1 0 0 1 .8 1v10.6a.8.8 0 0 1-1 .8L3.8 18.5a1 1 0 0 1-.8-1V6.9a.8.8 0 0 1 1-.9Z"/><path d="m5 10 15 2v1.6L5 11.6Z" fill="#fff"/></svg>';
  // WeUI Icon v1.0.2, Copyright 2021 Tencent, Inc., MIT. Filled music.svg
  // at weui/weui-icon c9dc64ea1a9c4ba87c018bed214eb8731e6e2e04.
  const toolMusicMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18 4.309L8 6.5v12.7c0 .937-.627 1.85-1.47 2.243-.157.073-1.148.295-1.277.32-1.243.25-2.198-.814-2.25-1.89-.053-1.077.653-1.974 1.472-2.139l1.265-.317c.447-.112.76-.514.76-.975V5.96a1 1 0 01.786-.976l11.607-2.542a.5.5 0 01.607.488v13.61c0 .937-.633 1.85-1.483 2.243-.158.073-1.158.295-1.288.32-1.253.25-2.217-.814-2.27-1.89-.053-1.077.66-1.974 1.485-2.139l1.292-.32c.449-.11.764-.513.764-.975v-9.47z" fill-rule="evenodd" fill-opacity=".9"/></svg>';
  // Original geometric marks for the payment cards (GPL-3.0-only): a ringed exchange symbol and a plain envelope.
  const transferCardMark='<svg class="icon payment-mark" viewBox="0 0 42 42" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="21" cy="21" r="19.8" stroke-width="2"/><path d="M12.5 17.5h17l-5-4.5M29.5 24.5h-17l5 4.5" stroke-width="2"/></svg>';
  const redpacketCardMark='<svg class="icon payment-mark" viewBox="0 0 34 42" aria-hidden="true"><rect x="1" y="1" width="32" height="40" rx="3" fill="#e0584b"/><path d="M1 4a3 3 0 0 1 3-3h26a3 3 0 0 1 3 3v9.5C24 19 10 19 1 13.5Z" fill="#ef6f5e"/><circle cx="17" cy="17.5" r="5" fill="#fbd284"/></svg>';
  const icons = {
    chat:chatMark, contacts:assetIcon('address-book-outlined'), discover:assetIcon('discover-outlined'), me:assetIcon('people-outlined'),
    plus:assetIcon('plus-circle'), add:assetIcon('add2-outlined'), search:assetIcon('search-outlined'),
    chevron:assetIcon('arrow-outlined',false,'chevron'), back:'<svg class="icon nav-back-mark" viewBox="0 0 10 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.6 1 1 9l7.6 8"/></svg>', more:'<svg class="icon nav-more-mark" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true"><circle cx="2" cy="9" r="2"/><circle cx="9" cy="9" r="2"/><circle cx="16" cy="9" r="2"/></svg>',
    close:assetIcon('close-outlined'), image:assetIcon('album-outlined'), camera:assetIcon('camera-outlined'), video:assetIcon('video-call-outlined'), location:assetIcon('location-outlined'), redpacket:assetIcon('redpacket-outlined'), file:assetIcon('folder-outlined'), music:assetIcon('music-outlined'), gift:assetIcon('gift-outlined'),
    voice:assetIcon('voice-outlined'), voiceWave:assetIcon('voice'), mic:assetIcon('voice-outlined'), keyboard:assetIcon('keyboard-outlined'), smile:assetIcon('sticker-outlined'),
    voiceBubbleWave:'<svg class="voice-signal" viewBox="0 0 18 22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 10q1 1 0 2"/><path class="wave-middle" d="M7 7.6q3 3.4 0 6.8"/><path class="wave-far" d="M10.5 4.6q5.5 6.4 0 12.8"/></svg>',
    heart:assetIcon('like-outlined'), wallet:assetIcon('wallet-outlined'), meFavorites:assetIcon('favorites',true), toolFavorites:chatFavoritesMark, messageFavorites:assetIcon('favorites'), toolImage:assetIcon('album-filled'), toolCamera:assetIcon('camera-filled'), toolContact:nativeIcon('tool-me-filled'), toolCards:toolCardsMark, toolMusic:toolMusicMark, toolVideo:nativeIcon('tool-video-call-filled'), toolLocation:nativeIcon('tool-location-filled'), toolVoice:nativeIcon('tool-mike-filled'), toolFile:nativeIcon('tool-folder-filled'), toolRedpacket:toolRedpacketMark, toolTransfer:toolTransferMark, toolGift:toolGiftMark,
    settings:assetIcon('setting-outlined'), check:assetIcon('done-filled'), trash:'',
    book:assetIcon('news-outlined'), edit:assetIcon('more-2-outlined'), farm:assetIcon('games',true), services:assetIcon('paylogo-outlined'),
    moments:assetIcon('moment',true),channels:'<img class="icon asset-icon" src="/icons/channels.svg" alt="" aria-hidden="true">', info:assetIcon('help-outlined'), copy:'',
    quote:assetIcon('comment-outlined'), pin:'', transfer:assetIcon('transfer2-outlined'),
    send:assetIcon('done2-outlined'), cloud:assetIcon('display-mobile-outlined'), logout:assetIcon('back-filled'),
    qrcode:assetIcon('qrcode-outlined'), scan:assetIcon('scan-outlined'), addFriend:assetIcon('add-friend-outlined'), skin:'<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" aria-hidden="true"><path d="m8 3.7-5.7 3.8L5 12.3l2.8-1.5v9.5h8.4v-9.5l2.8 1.5 2.7-4.8L16 3.7a4.1 4.1 0 0 1-8 0Z"/></svg>',
  };
  icons.scan='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8.5V6a2 2 0 0 1 2-2h2.500M15.500 4H18a2 2 0 0 1 2 2v2.500M20 15.500V18a2 2 0 0 1-2 2h-2.500M8.500 20H6a2 2 0 0 1-2-2v-2.500M2.500 12h19"/></svg>';
  function uiIcon(name) {
    return `<span class="icon mask-icon ui-symbol" aria-hidden="true" style="--icon-url:url('/icons/ui/${name}.svg')"></span>`;
  }
  icons.games=assetIcon('games',true);
  icons.farm='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="#07c160" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21v-9M12 14.500C12 10 9 7.500 4 7.500c0 4.500 3 7 8 7ZM12 12c0-4.500 2.800-7.500 8-8 .3 5-2.800 8-8 8ZM6 21h12"/></svg>';
  icons.miniProgram=assetIcon('mini-program-2-outlined');
  icons.meAlbum='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="#1485ee" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><rect x="2.7" y="4.7" width="18.6" height="14.6" rx="1.2"/><path d="m3 16.2 5.2-5 4 3.8 2.8-2.6 6 5.2"/></svg>';
  icons.mePersona='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.8h11.700v12.200" stroke="#2f6fd6"/><path d="M6.300 5.900h11.800v12.300" stroke="#f5a33c"/><rect x="2.800" y="9" width="12.200" height="12.200" rx=".8" stroke="#35a8f5"/></svg>';
  Object.assign(icons,Object.fromEntries(['location','file','music','shopping','group','tag','mute','gift','shake','nearby','redpacket'].map(name=>[name,nativeIcon(name)])),{contactCard:nativeIcon('contact-card')});
  const statusSvg=body=>`<svg class="icon status-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  Object.assign(icons,{
    statusHappy:statusSvg('<circle cx="12" cy="12" r="9"/><path d="M8.2 10.2c.5-.8 1.5-.8 2 0M13.8 10.2c.5-.8 1.5-.8 2 0M8.5 14.2c.9 1.6 2.1 2.3 3.5 2.3s2.6-.7 3.5-2.3"/>'),
    statusDaze:statusSvg('<circle cx="12" cy="12.5" r="8.5"/><circle cx="9.2" cy="11.2" r="1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="11.2" r="1" fill="currentColor" stroke="none"/><path d="M9.5 15.2h5"/><circle cx="19.5" cy="4.5" r="1.3"/>'),
    statusBusy:statusSvg('<circle cx="12" cy="12" r="9"/><path d="M12.6 7.2 9.4 12.3h4.2l-.8 4.5 3.8-5.3h-4.2Z"/>'),
    statusFocus:statusSvg('<path d="M12 6.2C10.2 5 7.5 4.6 4.5 5v12.5c3-.4 5.7 0 7.5 1.3m0-12.6c1.8-1.2 4.5-1.6 7.5-1.2v12.5c-3-.4-5.7 0-7.5 1.3m0-12.6v12.6"/>'),
    statusFish:statusSvg('<path d="M20.5 12c-2.4-3.6-6-5.2-9.8-4.5-2.1.4-3.9 1.6-5.2 3.2L2.5 8.5v7l3-2.2c1.3 1.6 3.1 2.8 5.2 3.2 3.8.7 7.4-.9 9.8-4.5Z"/><circle cx="15.8" cy="10.8" r="1" fill="currentColor" stroke="none"/>'),
    statusWork:statusSvg('<rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5V5.8A1.8 1.8 0 0 1 10.8 4h2.4A1.8 1.8 0 0 1 15 5.8v1.7M3.5 12.5h17"/>'),
    statusTravel:statusSvg('<path d="M21 15.5 13.5 11V4.8a1.5 1.5 0 0 0-3 0V11L3 15.5v2l7.5-2.3V19l-2.2 1.5V22l3.7-1 3.7 1v-1.5L13.5 19v-3.8L21 17.5Z"/>'),
    statusExercise:statusSvg('<path d="M6.5 7v10M3.8 9v6M17.5 7v10M20.2 9v6M6.5 12h11"/>'),
    statusCoffee:statusSvg('<path d="M5 9h11v5a5.5 5.5 0 0 1-11 0V9Zm11 1.2h1.8a2.4 2.4 0 0 1 0 4.8H16M4 20h13M8.2 4.5c0 1.2 1 1.4 1 2.5M12.2 4.5c0 1.2 1 1.4 1 2.5"/>'),
    statusRest:statusSvg('<path d="M6 18C6 10.5 11.5 5.5 19.5 5c.5 8-4.5 13.5-12 13.5H6Zm0 0L4 20M6.5 17.5 14 10"/>'),
    statusMusic:statusSvg('<path d="M4.5 14v-2a7.5 7.5 0 0 1 15 0v2"/><rect x="3.5" y="13.5" width="3.5" height="6" rx="1.5"/><rect x="17" y="13.5" width="3.5" height="6" rx="1.5"/>'),
    statusGame:statusSvg('<rect x="3" y="7.5" width="18" height="10" rx="4.5"/><path d="M8.5 10.5v4M6.5 12.5h4"/><circle cx="15.2" cy="11.3" r=".9" fill="currentColor" stroke="none"/><circle cx="17.2" cy="13.5" r=".9" fill="currentColor" stroke="none"/>'),
    statusSleep:statusSvg('<path d="M18.5 14.8A7.5 7.5 0 0 1 9.2 5.5a7.5 7.5 0 1 0 9.3 9.3Z"/><path d="M16.5 4.5h3l-3 3.5h3" stroke-width="1.5"/>'),
    statusOther:statusSvg('<path d="m12 3.5 2.1 5.6 5.6 2.1-5.6 2.1L12 18.9l-2.1-5.6-5.6-2.1 5.6-2.1Z"/><path d="M18.5 4v3M17 5.5h3" stroke-width="1.5"/>'),
    backupExport:statusSvg('<path d="M12 15V4m0 0-4 4m4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>'),
    backupRestore:statusSvg('<path d="M12 4v11m0 0-4-4m4 4 4-4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>')
  });
  const initialView=document.body.dataset.initialView==='life-workbench'?'life-workbench':'chats';
  const browserPositionKey='pipi.browser-position';
  let rolePanelAvailable=false;
  const androidInboxEntry=Boolean(window.PipiAndroidPage && new URLSearchParams(location.search).get('android_entry')==='chats');
  if(androidInboxEntry){
    const url=new URL(location.href);
    url.searchParams.delete('android_entry');
    history.replaceState(null,'',url);
  }
  const restoredPage=history.state?.pipi&&typeof history.state.route?.name==='string'?history.state:null;
  let state = null, csrf = '', authEpoch = 0, route = restoredPage?{...restoredPage.route}:{name:initialView,arg:null}, authSetup = false, modalOpen = false, searchTerm = '', searchOpen = false;
  let sessionScope='',sessionConfirmed=false,localMode='checking',lastStatus=null,localUiRestored=false,connectionReason='';
  const logoutPendingKey='pipi.logout-pending';
  const sessionWritable=()=>sessionConfirmed&&(localMode==='online'||localMode==='suspect');
  let bootRetryTimer,retryPaintTimer,retryUntil=0,bootProblem='',bootBlocked=false;
  let bootAttemptId=0,lastWakeAt=0,reconnectStep=0,reconnectWake=false,reconnectScheduling=false;
  let shellUpdateReady=false,shellUpdateHinted=false,shellUpdateTimer;
  const connection=window.PipiConnection.create({
    getSseReadyState:()=>window.PipiEngine?.sseReadyState?.()??null,
    onChange:info=>setConnectionMode(info.state,info.reason),
    onReachable:handleReachable
  });
  function recordConnectionIssue(reason,error){connection.record(reason.endsWith('-observer')?'observer-error':reason==='boot-error'?'boot':'error',{reason,error});}
  let mediaWasBound=true,mediaClearActive=false,mediaClearPending=Promise.resolve(true);
  function bindMedia(scope){
    const epoch=authEpoch,bind=()=>{if(epoch!==authEpoch)return false;mediaWasBound=true;return window.PipiDeviceCache?.bind(scope);};
    return mediaClearActive?mediaClearPending.then(bind):bind();
  }
  function clearMedia(){
    if(mediaClearActive||!mediaWasBound)return mediaClearPending;
    mediaWasBound=false;mediaClearActive=true;
    mediaClearPending=Promise.resolve(window.PipiDeviceCache?.clear()).finally(()=>{mediaClearActive=false;});return mediaClearPending;
  }
  function whenLocalCleared(){return Promise.all([window.PipiPageState?.clearPending(),mediaClearPending]).then(results=>results.every(result=>result!==false));}
  let sourceUrl = '',binaryMedia=false,imageVariants=false,mediaThumbnails=false,storageMaintenance=false,streamingBackup=false,accountSecurity=false,setupTokenRequired=false,momentExclusions=false;
  let composeText = '', composeImage = '', composeImageMeta=null, composeStickerId = '', quoteId = '', panel = '', avatarDraft = '', toastTimer, pendingRender = false, modalReturnFocus = null;
  let recordingSession=null,dictationBusy=false,composeComposing=false,searchComposing=false,deferredComposerUpdate=false;
  const routes = new Map();
  const navStack = restoredPage?.stack?.slice()||[], drafts = new Map(), chatScrolls = new Map();
  const viewStack = window.PipiViewStack.create(view);
  let reuseViewLayer = false;
  const chatHistoryPageSize=120, chatHistoryWindows=new Map();
  let chatPageTask=null,chatJump=null;
  const androidReadings=new Map();
  const deferredReadings=new Map();
  const newChatMessageIds=new Set();
  let speechSession=null,syncImageViewer=null;
  const forwardDetails=new Map();
  let slowReplyRole='',chatProgressSequence=0,activeChatProgress=null,chatProgressTimer=0;
  const composerHistories=new Map();
  const composerPointers=new Map();
  const pendingSends=new Map(),pendingStickers=new Set(),retryingMessages=new Set();
  const optimisticEdits=new Map();
  const patRequests=new Set();
  const avatarTaps=new Map();
  const readRequests=new Set();
  let composerPointerSettling=false,composerPointerFrame=0,pointerComposerUpdatePending=false,pointerViewRefreshPending=false;
  let focusMessageId = '', forceBottomRole='', composerSelection = {start:0,end:0};
  let composerScroll={input:0,emoji:0};
  let chatImageSequence=0, processingImage=null, systemFilePicker, stickerUploadEpoch=-1;
  let morePage=0, emojiPage=0, chatSearch='',chatSearchFilter='all',chatSearchDate='';
  let emojiTab='all',emojiSearch='',emojiExpandedHeight=0;
  let composerPanelFrom=null;
  let modalCloseCallback=null,modalSaveInProgress=false;
  let statusDraft=null,statusSaving=false,statusExpiryTimer;
  let chatSelection=null;
  let globalSearchTerm='';
  let contactsReturn=null,chatsReturn=0;
  const rootTabScrolls=new Map();
  const transcriptViews=new Map(),thumbnailAttempts=new Set(),thumbnailQueue=[],chatImageSizes=new Map(),chatPreviewStatus=new Map();
  const chatRowHTML=new Map();
  let previewWarmupTimer=0;
  const chatDraftKey='pipi.chat-drafts',failedSends=new Map(),pressTimers=new Set(),avatarSources=new Map(),avatarKeys=new Map(),profileAvatarImages=new Map();
  const roleRoutes=new Set(['chat','role','memories','role-memories','role-schedule','role-references','chat-info','role-config','contact-settings','contact-more','contact-permissions','chat-search','friend-profile','role-stickers','role-reminders']);
  let avatarSequence=0,renderTimer=0,bootStale=Boolean(restoredPage&&(restoredPage.overlay||restoredPage.chatSelection||restoredPage.childDialog||restoredPage.featureSelection));
  let overlayBackPending=false,overlayCloseQueued=false,queuedView=null,queuedBack=false,overlayBackTimer=0,overlayBackTargetDepth=0,queuedNestedDepth=0;
  let childDialog=null,childDialogSequence=0;
  const overlayBackWaiters=[];
  const afterOverlayBack=()=>overlayBackPending?new Promise(resolve=>overlayBackWaiters.push(resolve)):Promise.resolve();
  const featureNames = new Set(['moments','moment-album','ledger','wallet','farm','favorites','services']);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safeImage = value => typeof value === 'string' && ((/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=\s]+$/i.test(value.trim()) && value.length <= 4*Math.ceil(64*1024*1024/3)+128) || /^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpg|jpeg|webp|gif)$/i.test(value.trim()));
  const safeAudio = value => typeof value === 'string' && (/^\/api\/media\/[a-f0-9]{32,64}\.(?:webm|ogg|mp3|m4a|mp4|wav|aac|flac)$/i.test(value.trim())||/^data:audio\/(?:mpeg|mp3|wav|x-wav|ogg|webm|mp4|m4a|x-m4a|aac|flac|x-flac)(?:\s*;\s*codecs=[^;]+)?;base64,[a-zA-Z0-9+/=\s]+$/i.test(value.trim()));
  // Reuse the licensed sprite and token renderer above. A real editing host lets
  // the browser place the caret around atomic pictures, including wrapped lines;
  // the server and drafts continue to receive the existing plain token format.
  function composerDOM(input){
    let text='';const units=[],boundaries=new Map(),tokens=compiledEmoji().map;
    const visit=node=>{
      if(node.nodeType===Node.TEXT_NODE){const value=node.data.replace(/\u200b/g,'').replace(/\u00a0/g,' '),start=text.length;text+=value;units.push({node,start,end:text.length});return;}
      if(node.nodeType!==Node.ELEMENT_NODE)return;
      const token=node.dataset.composeToken;
      if(token&&tokens.has(token)){const start=text.length;text+=token;units.push({node,start,end:text.length,atomic:true});return;}
      if(node.tagName==='BR'){if(!(node.parentNode===input&&input.childNodes.length===1)){const start=text.length;text+='\n';units.push({node,start,end:text.length,atomic:true});}return;}
      const points=[];boundaries.set(node,points);let previousBlock=false;
      [...node.childNodes].forEach((child,index)=>{const block=child.nodeType===1&&/^(DIV|P|LI)$/.test(child.tagName);if((block||previousBlock)&&text&&!text.endsWith('\n'))text+='\n';points[index]=text.length;visit(child);previousBlock=block;});points[node.childNodes.length]=text.length;
    };visit(input);
    const offset=(node,index)=>{const unit=units.find(item=>item.node===node);if(unit)return unit.atomic?(index?unit.end:unit.start):unit.start+node.data.slice(0,index).replace(/\u200b/g,'').length;return boundaries.get(node)?.[index];};
    const point=value=>{value=Math.max(0,Math.min(text.length,value));for(const unit of units){if(value<=unit.end){if(!unit.atomic){let index=0,count=0;while(index<unit.node.length&&(count<value-unit.start||unit.node.data[index]==='\u200b')){if(unit.node.data[index]!=='\u200b')count++;index++;}return [unit.node,index];}if(value===unit.end&&unit.node.nextSibling?.nodeType===Node.TEXT_NODE&&unit.node.nextSibling.data.startsWith('\u200b'))return [unit.node.nextSibling,1];const parent=unit.node.parentNode,index=[...parent.childNodes].indexOf(unit.node);return [parent,index+(value>unit.start?1:0)];}}return [input,input.childNodes.length];};
    return {text,offset,point};
  }
  function readComposerSelection(input){const selection=getSelection();if(!selection?.rangeCount)return composerSelection;const range=selection.getRangeAt(0);if(!input.contains(range.startContainer)||!input.contains(range.endContainer))return composerSelection;const model=composerDOM(input),start=model.offset(range.startContainer,range.startOffset),end=model.offset(range.endContainer,range.endOffset);return Number.isFinite(start)&&Number.isFinite(end)?{start,end}:composerSelection;}
  function setComposerSelection(input,start,end=start){if(!input)return;const model=composerDOM(input),range=document.createRange(),a=model.point(start),b=model.point(end);range.setStart(...a);range.setEnd(...b);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);composerSelection={start:model.offset(...a)??0,end:model.offset(...b)??model.text.length};}
  function readComposerText(input){return input?.isContentEditable||input?.hasAttribute('contenteditable')?composerDOM(input).text:input?.value||'';}
  function paintComposer(input,restoreSelection=false){if(!input)return;const html=richText(composeText,true);if(input.innerHTML!==html)input.innerHTML=html;if(restoreSelection)setComposerSelection(input,composerSelection.start,composerSelection.end);}
  function rememberComposerEdit(text=composeText,selection=composerSelection){if(route.name!=='chat')return;let history=composerHistories.get(route.arg);if(!history){history={undo:[],redo:[]};composerHistories.set(route.arg,history);}const previous=history.undo.at(-1);if(!previous||previous.text!==text)history.undo.push({text,selection:{...selection}});if(history.undo.length>100)history.undo.shift();history.redo.length=0;}
  function restoreComposerEdit(redo=false){if(composeComposing)return;const history=composerHistories.get(route.arg),from=history?.[redo?'redo':'undo'],to=history?.[redo?'undo':'redo'];if(!from?.length)return;const next=from.pop();to.push({text:composeText,selection:{...composerSelection}});composeText=next.text;composerSelection={...next.selection};syncComposerDraft();}
  const roleById = id => state?displayRole(window.PipiStateSync.index(state).rolesById.get(id)):undefined;
  const messagesForRole = id => window.PipiStateSync.index(state).messagesByRole.get(id)||[];
  const messageById = id => window.PipiStateSync.index(state).messagesById.get(id);
  const transactionById = id => window.PipiStateSync.index(state).transactionsById.get(id);
  const roleName = r => r?.remark || r?.name || '联系人';
  function avatarKey(src){if(typeof src!=='string'||!src)return '';let key=avatarKeys.get(src);if(key===undefined){if(!safeImage(src))return '';key=String(++avatarSequence);}else avatarKeys.delete(src);avatarKeys.set(src,key);avatarSources.set(key,src);if(avatarKeys.size>512){const [oldSrc,oldKey]=avatarKeys.entries().next().value;avatarKeys.delete(oldSrc);avatarSources.delete(oldKey);}return key;}
  // A redrawn page reuses the avatar pictures it already showed, so going
  // back to a refreshed page never blanks and re-decodes them.
  let avatarDonors=null;
  function keepAvatarDonors(root){
    const donors=new Map();
    for(const img of root?.querySelectorAll?.('img[data-avatar-key]')||[]){
      if(!img.complete||!img.naturalWidth)continue;
      const list=donors.get(img.dataset.avatarKey);if(list)list.push(img);else donors.set(img.dataset.avatarKey,[img]);
    }
    avatarDonors=donors.size?donors:null;
    if(avatarDonors){const held=avatarDonors;setTimeout(()=>{if(avatarDonors===held)avatarDonors=null;},1500);}
  }
  function avatarThumbSizes(size){return Number(size)>64?[320,640]:[128,320];}
  function avatarSrcset(src,size){
    const [base,hi]=avatarThumbSizes(size),low=imageThumbnail(src,base),high=imageThumbnail(src,hi);
    return low!==src&&high!==src?`${low} 1x, ${high} 2x`:'';
  }
  function paintAvatars(root){
    if(root?.nodeType!==1)return;
    if(root.tagName==='IMG'||root.dataset?.avatarKey){if(!root.dataset?.avatarKey)return;}
    else if(!root.firstElementChild)return;
    for(let img of root.matches('img[data-avatar-key]')?[root]:root.querySelectorAll('img[data-avatar-key]')){
      const key=img.dataset.avatarKey,src=avatarSources.get(key);if(!src)continue;
      const declaredSize=Number(img.getAttribute?.('width'))||48;
      const donors=avatarDonors?.get(key),donorIndex=donors?donors.findIndex(old=>!old.isConnected&&(Number(old.getAttribute('width'))||48)===declaredSize):-1;
      if(donorIndex>=0){const donor=donors.splice(donorIndex,1)[0];donor.alt=img.alt;donor.loading=img.loading;img.replaceWith(donor);img=donor;}
      if(img.loading==='eager'&&!img.closest('.view-stack-underlay')){
        const previous=profileAvatarImages.get(key);
        if(previous&&previous!==img&&!previous.isConnected){
          const prevSize=Number(previous.getAttribute('width'))||48;
          previous.setAttribute('width',String(declaredSize));previous.setAttribute('height',String(declaredSize));previous.alt=img.alt;
          if((prevSize>64)!==(declaredSize>64)){const nextSrcset=avatarSrcset(src,declaredSize);if(nextSrcset)previous.srcset=nextSrcset;else previous.removeAttribute('srcset');previous.src=imageThumbnail(src,avatarThumbSizes(declaredSize)[0]);}
          img.replaceWith(previous);img=previous;
        }
        else profileAvatarImages.set(key,img);
        if(profileAvatarImages.size>4)profileAvatarImages.delete(profileAvatarImages.keys().next().value);
      }
      const [base]=avatarThumbSizes(declaredSize),preview=imageThumbnail(src,base),srcset=avatarSrcset(src,declaredSize);
      if(preview!==src&&!img.dataset.thumbnailBound){img.dataset.thumbnailBound='true';img.addEventListener('error',()=>{img.removeAttribute('srcset');img.src=src;},{once:true});}
      if(!img.hasAttribute('srcset')&&srcset)img.srcset=srcset;
      if(!img.hasAttribute('src'))img.src=preview;
    }
  }
  new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)paintAvatars(node);}).observe(document.body,{childList:true,subtree:true});
  function avatar(entity = {}, size = 48, eager = false) {
    eager = eager || entity===state?.profile&&['me','profile'].includes(route.name);
    const name = String(entity.name || entity.remark || '我'), key = avatarKey(entity.avatar);
    const [base] = avatarThumbSizes(size), srcUrl = key ? imageThumbnail(entity.avatar, base) : '', srcset = key ? avatarSrcset(entity.avatar, size) : '';
    return `<span class="avatar ${key?'':'avatar-empty'}" style="--avatar-size:${Math.max(20,Math.min(100,Number(size)||48))}px">${key ? `<img data-avatar-key="${key}"${eager||!entity.avatar.startsWith('data:')?` src="${esc(srcUrl)}"${srcset?` srcset="${esc(srcset)}"`:''}`:''}${eager?' fetchpriority="high"':''} alt="${esc(name)}的头像" width="${size}" height="${size}" loading="${eager?'eager':'lazy'}" decoding="async">` : assetIcon('people-filled')}</span>`;
  }
  function isLocalMode(){return lastStatus?.localMode===true||window.__pipiLocalMode===true;}
  function blockServerOnly(event){event?.preventDefault();event?.stopPropagation();toast('该功能需要连接服务器后使用');}
  function localModeRouteFallback(name,arg){
    if(!isLocalMode())return null;
    if(name==='moments')return {name:'discover',arg:undefined};
    if(name==='moment-album')return {name:'me',arg:undefined};
    if(name==='role-reminders')return {name:'contacts',arg:undefined};
    if(name==='android-keepalive')return {name:'settings',arg:undefined};
    if(name==='engine-module'&&['outreach','scheduler'].includes(arg))return {name:'engine-functions',arg:undefined};
    return null;
  }
  function restoreLocalModeNavigation(){
    if(!isLocalMode())return false;
    const safeStack=navStack.filter(page=>!localModeRouteFallback(page.name,page.arg));
    const fallback=localModeRouteFallback(route.name,route.arg);
    const changed=Boolean(fallback)||safeStack.length!==navStack.length;
    if(!changed)return false;
    navStack.splice(0,navStack.length,...safeStack);
    if(fallback)route=fallback;
    history.replaceState({pipi:true,route:{...route},stack:[...navStack]},'');
    return true;
  }
  function toast(text, subtle = false, icon = '') {
    clearTimeout(toastTimer);
    const changedPosition = toastEl.classList.contains('visible') && toastEl.classList.contains('toast-subtle') !== subtle;
    if (changedPosition) toastEl.classList.remove('visible');
    toastEl.textContent = String(text);
    toastEl.classList.toggle('toast-success', icon === 'success');
    toastEl.classList.toggle('toast-error', icon === 'error');
    toastEl.classList.toggle('toast-subtle', subtle);
    if (subtle) {
      const toolbar = modalOpen ? null : view.querySelector(':scope > .bottom-tabs, :scope > .chat-composer');
      toastEl.style.setProperty('--toast-lift', `${toolbar ? toolbar.offsetHeight + 12 : 0}px`);
    } else toastEl.style.removeProperty('--toast-lift');
    if (changedPosition) void toastEl.offsetWidth;
    toastEl.classList.add('visible');
    const dismiss = () => { clearTimeout(toastTimer); toastEl.classList.remove('visible'); };
    toastEl.onclick = dismiss;
    const duration = Array.from(String(text).trim()).length > 30 ? 3000 : subtle ? 1200 : 2000;
    toastTimer = setTimeout(dismiss, duration);
  }
  function showShellUpdateHint(){
    clearTimeout(shellUpdateTimer);
    if(!shellUpdateReady||shellUpdateHinted||document.hidden)return;
    const busy=!state||!sessionWritable()||modalOpen||childDialog||recordingSession||dictationBusy||composeComposing||searchComposing||composeText||composeImage||composeStickerId||quoteId||processingImage||pendingSends.size||view.querySelector('form:not(#compose-form)')||document.activeElement?.matches('input,textarea,[contenteditable="true"]')||state.messages.some(message=>message.sender==='user'&&message.status==='pending')||state.roles.some(role=>window.PipiEngine?.isTyping(role.id));
    if(busy||toastEl.classList.contains('visible')){shellUpdateTimer=setTimeout(showShellUpdateHint,1500);return;}
    shellUpdateHinted=true;toast('有新版界面，刷新后生效',true);
  }
  function setState(next) { if (next && typeof next === 'object') {if(state&&next.revision<state.revision&&!globalThis.window?.PipiStateSync?.replaces(next))return;const foreign=state&&next.revision>state.revision+1;const sync=globalThis.window?.PipiStateSync,live=sync?.newMessages?.(next);
    if(sessionConfirmed&&(!sync?.isHistory?.(next)||live?.length)){
      const candidates=live??next.messages;
      const observe=(reason,run)=>{try{run();}catch(error){recordConnectionIssue(reason,error);}};
      observe('skin-observer',()=>globalThis.window?.WaterdropChat?.observeState(state,next,view,candidates));
      observe('motion-observer',()=>globalThis.window?.PipiViewStack?.observeChatState(state,next,view,candidates));
      observe('notice-observer',()=>globalThis.window?.PipiChatNotice?.observeState(state,next,candidates));
      observe('message-observer',()=>trackNewChatMessages(state,next,candidates));
    }else if(!state||sync?.replaces(next)){try{globalThis.window?.PipiChatNotice?.rebase(next);}catch(error){recordConnectionIssue('notice-observer',error);}}

    if(state&&pendingSends.size){
      const ids=new Set(state.messages.map(m=>m.id));
      for(const message of next.messages){
        if(message.sender!=='user'||ids.has(message.id))continue;
        for(const pending of pendingSends.values()){
          if(pending.observed||pending.roleId!==message.roleId||pending.text!==(message.type==='text'?message.content:'')||(pending.uploadedImage||'')!==(message.type==='image'?message.content:message.meta?.image||'')||(pending.quote||'')!==(message.meta?.quote?.messageId||'')||(pending.stickerId||'')!==(message.meta?.stickerId||'')||(pending.durationMs||0)!==(message.type==='voice'?message.meta?.durationMs:0))continue;
          pending.observed=true;view.querySelector('[data-pending-id="'+pending.requestId+'"]')?.remove();break;
        }
      }
    }
    state = next;globalThis.window?.PipiStateSync?.observe(next);globalThis.window?.PipiMessageLimit?.check(state);if(sessionWritable()){globalThis.window?.PipiStickers?.syncDetail();globalThis.window?.PipiExpiry?.sync();syncVisibleChatRead();globalThis.window?.PipiEngine?.start();globalThis.window?.PipiChatNotice?.syncWebPush?.();}globalThis.window?.dispatchEvent?.(new CustomEvent('pipi:state-change',{detail:next}));if(foreign)scheduleRender();} }
  function onStateChange(listener){const handler=event=>listener(event.detail);window.addEventListener('pipi:state-change',handler);return()=>window.removeEventListener('pipi:state-change',handler);}
  function receiveState(next) {
    const sync=globalThis.window?.PipiStateSync,currentProjection=state&&next.revision===state.revision&&next.messages!==state.messages&&sync?.isCurrent?.(next);
    if(!state||next.revision<=state.revision&&!sync?.replaces(next)&&!currentProjection)return;
    setState(next);pendingRender=true;flushRender(true);
  }
  // A revision gap means a response also carried changes made elsewhere; draw them
  // even when the caller only updates its own part of the page.
  function scheduleRender(){pendingRender=true;clearTimeout(renderTimer);renderTimer=setTimeout(flushRender);}
  // Every deferred redraw leaves through here: composer text, caret and scroll survive.
  function flushRender(force=false){
    if(!pendingRender||!state||document.hidden||modalOpen||searchComposing||(!force&&route.name==='providers'))return;
    if(route.name==='moments'&&document.querySelector('.moment-comment-bar'))return;
    if(route.name==='chat'&&view.dataset?.chatRole===route.arg&&!chatSelection&&!focusMessageId&&roleById(route.arg)&&view.querySelector('#chat-messages')&&!view.querySelector('.chat-selecting')){
      refresh();syncVisibleChatRead();globalThis.window?.PipiChatNotice?.navigated();return;
    }
    if(composeComposing||recordingSession)return;
    const active=document.activeElement,input=view.querySelector('#compose-text');
    if(active&&active!==input&&(active.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)))return;
    if(roleRoutes.has(route.name)&&!roleById(route.arg)){showView(route.name==='chat'?'chats':'contacts');return;}
    const focused=!!input&&active===input,anchor=captureChatLayout();
    if(input){composeText=readComposerText(input);composerSelection=readComposerSelection(input);composerScroll.input=input.scrollTop;}
    refresh();restoreChatLayout(anchor);
    syncVisibleChatRead();globalThis.window?.PipiChatNotice?.navigated();
    if(focused){const nextInput=view.querySelector('#compose-text');if(nextInput){nextInput.focus({preventScroll:true});setComposerSelection(nextInput,composerSelection.start,composerSelection.end);}}
  }
  function chatProgressLabel(progress){
    if(!progress?.phase)return '';
    const label={queued:'正在等待回复',preparing:'正在整理对话',model:'正在生成回复',reasoning:'正在整理回复',tool:'正在处理操作',media:progress.operation==='voice'?'正在生成语音':progress.operation==='image'?'正在生成图片':'正在准备媒体',delivering:'正在发送回复'}[progress.phase];
    if(!label)return '';
    const at=progress.phase==='queued'?progress.enqueuedAt:progress.startedAt;
    if(!Number.isFinite(at))return label;
    const seconds=Math.max(0,Math.floor((Date.now()-at)/1000));
    return label+' · '+(seconds<60?seconds+'秒':Math.floor(seconds/60)+'分'+seconds%60+'秒');
  }
  function paintChatProgress(roleId){
    if(route.name!=='chat'||route.arg!==roleId)return;
    const slow=slowReplyRole===roleId,progress=activeChatProgress?.roleId===roleId?activeChatProgress:null;
    const title=view.querySelector('[data-chat-title]'),status=view.querySelector('.chat-retry-status'),typing=Boolean(window.PipiEngine?.isTyping(roleId));
    if(title)title.textContent=typing?'对方正在输入…':roleName(roleById(roleId));
    view.querySelector(':scope > .topbar h2')?.classList.toggle('is-typing',typing);
    if(status){
      status.hidden=!slow&&(!progress?.phase||progress.phase==='writing');
      const text=status.querySelector('[data-chat-progress-text]');if(text)text.textContent=slow?'对方回复较慢，正在重试…':chatProgressLabel(progress);
      const cancel=status.querySelector('[data-chat-cancel]');if(cancel)cancel.hidden=!slow;
    }
    window.WaterdropChat?.updateTyping(view);
  }
  function updateTyping(roleId=route.arg,slow=false,progress) {
    if(route.name==='chats'){const list=view.querySelector('.conversation-list');if(list)patchChats(list);}
    if(progress===null||progress?.phase===null&&activeChatProgress?.roleId===roleId){activeChatProgress=null;clearInterval(chatProgressTimer);chatProgressTimer=0;}
    if(progress===null){chatProgressSequence++;slowReplyRole='';if(route.name==='chat')paintChatProgress(route.arg);return;}
    if(route.name!=='chat'||route.arg!==roleId)return;
    chatProgressSequence++;slowReplyRole=slow?roleId:'';
    if(progress!==undefined)activeChatProgress=progress.phase?{...progress,roleId}:null;
    clearInterval(chatProgressTimer);chatProgressTimer=0;paintChatProgress(roleId);
    if(activeChatProgress?.roleId===roleId&&activeChatProgress.phase&&activeChatProgress.phase!=='writing'){
      const timer=setInterval(()=>{
        if(route.name!=='chat'||route.arg!==roleId||!view.querySelector('.chat-retry-status')){clearInterval(timer);if(chatProgressTimer===timer)chatProgressTimer=0;return;}
        if(!document.hidden)paintChatProgress(roleId);
      },1000);chatProgressTimer=timer;
    }
  }
  async function syncChatProgress(){
    if(!sessionWritable()||route.name!=='chat'||!roleById(route.arg))return;
    const roleId=route.arg,sequence=++chatProgressSequence;
    try{
      const status=await api('/api/engine/chat-progress?roleId='+encodeURIComponent(roleId));
      if(sequence===chatProgressSequence)window.PipiEngine?.setChatProgress({...status,roleId});
    }catch(error){if(error.status!==401&&!error.stale)console.debug('查询聊天进度失败');}
  }
  async function cancelChatReply(button){
    const roleId=route.arg;button.disabled=true;
    try{
      const result=await api('/api/engine/chat-cancel',{roleId});
      if(result.state)receiveState(result.state);
      await syncChatProgress();
    }catch(error){if(button.isConnected)toast(error.message);}
    finally{button.disabled=false;}
  }
  function syncVisibleChatRead(){
    if(!sessionWritable()||typeof document.hasFocus==='function'&&!document.hasFocus()&&!window.PipiAndroidPage)return;
    const roleId=route.name==='chat'&&!document.hidden&&!modalOpen&&!childDialog?route.arg:null;
    if(!roleId||!roleById(roleId)?.unread||readRequests.has(roleId))return;
    const friend=roleById(roleId),unread=friend.unread;
    friend.unread=0;
    readRequests.add(roleId);
    act('conversation.read',{roleId}).then(()=>{readRequests.delete(roleId);pendingRender=true;flushRender(true);syncVisibleChatRead();}).catch(err=>{readRequests.delete(roleId);if(roleById(roleId)===friend)friend.unread=unread;pendingRender=true;toast(err.message);});
  }
  async function api(path, body, method, internal=false,requestOptions={}) {
    const requestEpoch=authEpoch,verb = method || (body === undefined ? 'GET' : 'POST');
    if(verb!=='GET'&&!['/api/status','/api/login','/api/setup','/api/logout'].includes(path)&&!sessionWritable()){hintOfflineWrite();throw Object.assign(new Error('当前为离线只读模式，文字草稿会保存在本机；联网后请再点击发送或保存。'),{code:'OFFLINE_READ_ONLY'});}
    const sync=internal?null:globalThis.window?.PipiStateSync?.client;
    if(sync&&verb==='GET'&&/^\/api\/state(?:\?|$)/.test(path))return sync.refresh(state?.revision??null);
    const headers={...(body!==undefined?{'Content-Type':'application/json'}:{}),...(verb!=='GET'&&csrf?{'X-CSRF-Token':csrf}:{}),...(sync?sync.headers():{})};
    if(path==='/api/engine/models')headers['X-Pipi-Model-Page']='card-save';
    const requestStamp=window.PipiLocalCache?.ticket?.(),networkRequest=()=>window.PipiNetwork.request(path,{method:verb,credentials:'same-origin',headers,...(body===undefined?{}:{body:JSON.stringify(body)}),...requestOptions});
    const earlyStatus=path==='/api/status'&&verb==='GET'?window.PipiLocalCache?.takeStatus?.():null;
    let response,statusRetried=false;
    const retryClearedStatus=error=>earlyStatus&&!statusRetried&&!requestOptions.signal?.aborted&&requestEpoch===authEpoch&&(error.code==='NETWORK_TIMEOUT'||error.name==='AbortError'||requestStamp!==window.PipiLocalCache?.ticket?.()&&error.stale);
    try{
      try{response=await(earlyStatus||networkRequest());}
      catch(error){if(!retryClearedStatus(error))throw error;statusRetried=true;response=await networkRequest();}
    }catch(cause){if(requestEpoch===authEpoch&&!cause.stale&&cause.name!=='AbortError')connection.failure(path,cause);if(cause.stale||cause.code==='NETWORK_TIMEOUT'||cause.name==='AbortError')throw cause;throw Object.assign(new Error('网络连接失败，请检查网络后重试',{cause}),{code:'NETWORK_ERROR'});}
    if(requestEpoch===authEpoch)connection.response(path,response);
    let result;
    try{result=await response.json();}
    catch(error){
      if(retryClearedStatus(error)){statusRetried=true;response=await networkRequest();result=await response.json();}
      else{if(error.code==='NETWORK_TIMEOUT'&&requestEpoch===authEpoch)connection.failure(path,error);if(error.stale||error.code==='NETWORK_TIMEOUT'||error.name==='AbortError')throw error;throw Object.assign(new Error('服务器返回了无法读取的响应，请稍后重试'),{status:response.status,retryAfter:Number(response.headers?.get?.('Retry-After'))||undefined});}
    }
    if(requestEpoch!==authEpoch){const error=new Error('登录状态已变化，请重新操作');error.stale=true;throw error;}
    if (result.csrfToken) csrf = result.csrfToken;
    if(response.ok&&result.appSessionScope)bindMedia(result.appSessionScope);
    if(sync&&response.status!==401)result=await sync.accept(result);
    if(requestEpoch!==authEpoch){const error=new Error('登录状态已变化，请重新操作');error.stale=true;throw error;}
    if (!response.ok) {
      if (result.state) setState(result.state);
      if (response.status === 401 && !['/api/login','/api/setup'].includes(path) && !(path==='/api/account/password'&&result.code==='INVALID_PASSWORD')) { globalThis.window?.PipiStateSync?.reset();csrf = ''; state = null; window.PipiEngine?.stop(); closeModal(false); renderAuth(false); }
      const error = new Error(result.error || `请求失败（${response.status}）`); error.status = response.status; error.state = result.state;
      error.code = result.code;
      if (Array.isArray(result.probeResults)) error.probeResults = result.probeResults;
      error.retryAfter = result.retryAfter||Number(response.headers?.get?.('Retry-After'))||undefined;
      if (result.code === 'PROVIDER_KEY_CHANGED') error.keyRevisions = result.keyRevisions;
      throw error;
    }
    if(path==='/api/logout')globalThis.window?.PipiStateSync?.reset();
    return result;
  }
  async function apiRaw(path, body, contentType='application/octet-stream', method='POST') {
    if(!sessionWritable()){hintOfflineWrite();throw Object.assign(new Error('当前为离线只读模式，联网后请再上传或发送。'),{code:'OFFLINE_READ_ONLY'});}
    const requestEpoch=authEpoch;
    const sync=globalThis.window?.PipiStateSync?.client;
    let response;try{response=await window.PipiNetwork.request(path, {method,credentials:'same-origin',headers:{'Content-Type':contentType,...(csrf?{'X-CSRF-Token':csrf}:{}),...(sync?sync.headers():{})},body});}catch(cause){if(requestEpoch===authEpoch&&!cause.stale&&cause.name!=='AbortError')connection.failure(path,cause);if(cause.code==='NETWORK_TIMEOUT'||cause.name==='AbortError')throw cause;throw Object.assign(new Error('网络连接失败，请检查网络后重试',{cause}),{code:'NETWORK_ERROR'});}
    if(requestEpoch===authEpoch)connection.response(path,response);
    let result;
    try { result = await response.json(); }
    catch (error) {
      if(error.code==='NETWORK_TIMEOUT'&&requestEpoch===authEpoch)connection.failure(path,error);
      if(error.code==='NETWORK_TIMEOUT'||error.name==='AbortError')throw error;
      if (response.status === 413) throw Object.assign(new Error('上传文件超过服务器或反向代理大小限制（HTTP 413），请缩小文件或调大代理体积上限'), {status: 413});
      throw new Error('服务器返回了无法读取的响应，请稍后重试');
    }
    if(requestEpoch!==authEpoch){const error=new Error('登录状态已变化，请重新操作');error.stale=true;throw error;}
    if (result.csrfToken) csrf = result.csrfToken;
    if(sync&&response.status!==401)result=await sync.accept(result);
    if(requestEpoch!==authEpoch){const error=new Error('登录状态已变化，请重新操作');error.stale=true;throw error;}
    if (!response.ok) {
      if (result.state) setState(result.state);
      if (response.status === 401) { globalThis.window?.PipiStateSync?.reset();csrf = ''; state = null; window.PipiEngine?.stop(); closeModal(false); renderAuth(false); }
      const error = new Error(result.error || `请求失败（${response.status}）`); error.status = response.status; throw error;
    }
    return result;
  }
  let nativePickedImage=null;
  function displayRole(role){
    for(const edit of optimisticEdits.values())if(edit.roleId===role?.id&&edit.role)role={...role,...edit.role};
    return role;
  }
  function displayMessages(rows){
    if(!optimisticEdits.size)return rows;
    for(const edit of optimisticEdits.values()){
      if(edit.deleted)rows=rows.filter(row=>!edit.deleted.has(row.id));
      if(edit.recalled)rows=rows.map(row=>row.id===edit.recalled.id?edit.recalled:row);
    }
    return rows;
  }
  function displayState(){
    if(!state||!optimisticEdits.size)return state;
    const favorites=[...state.favorites];
    for(const {favorite} of optimisticEdits.values())if(favorite&&!favorites.some(item=>item.messageId===favorite.messageId))favorites.push(favorite);
    return {...state,roles:state.roles.map(displayRole),messages:displayMessages(state.messages),favorites};
  }
  function optimisticEdit(type,payload){
    switch(type){
      case 'conversation.pin':return {roleId:payload.roleId,role:{pinned:payload.pinned}};
      case 'conversation.mute':return {roleId:payload.roleId,role:{muted:payload.muted}};
      case 'conversation.read':return {roleId:payload.roleId,role:{unread:0}};
      case 'conversation.unread':return {roleId:payload.roleId,role:{unread:1}};
      case 'message.delete':return {deleted:new Set([payload.id])};
      case 'message.deleteMany':return {deleted:new Set(payload.ids)};
      case 'message.recall':{
        const row=state.messages.find(message=>message.id===payload.id);
        if(!row)return;
        const ownPat=row.meta?.kind==='pat';
        return {recalled:{...row,sender:'system',type:'text',content:ownPat?'你撤回了一次拍一拍':'你撤回了一条消息',status:'sent',meta:{kind:'recalled'}}};
      }
      case 'message.favorite':{
        const row=state.messages.find(message=>message.id===payload.id);
        if(row)return {favorite:{...row,id:'saving-'+row.id,messageId:row.id}};
      }
    }
  }
  async function act(type,payload={},paint=refresh){
    const key=type+':'+(payload.id||payload.roleId||''),running=optimisticEdits.get(key);
    if(running)return running.request;
    const edit=sessionWritable()?optimisticEdit(type,payload):null;
    const request=api('/api/action',{type,payload});
    if(edit){optimisticEdits.set(key,{...edit,request});paint();}
    try{
      const result=await request;
      if(result.state)setState(result.state);
      if(type==='sticker.add'){const images=payload.images||[payload.image];window.PipiStickers?.analyze(state.stickers.filter(s=>images.includes(s.image))).catch(error=>toast(error.message));}
      return result;
    }finally{
      if(edit&&optimisticEdits.get(key)?.request===request){optimisticEdits.delete(key);if(state)paint();}
    }
  }
  async function setRoleSwitch(button,role,type,payload,checked){
    const paint=()=>{
      const current=roleById(role.id);
      if(!current||!button.isConnected)return;
      const on=Boolean(checked(current));
      button.setAttribute('aria-checked',String(on));
      button.querySelector('.native-switch').classList.toggle('on',on);
    };
    button.disabled=true;
    try{await act(type,payload,paint);}finally{paint();button.disabled=false;}
  }
  function beginOverlayBack(delta=-1){
    overlayBackPending=true;overlayBackTargetDepth=Math.max(0,(history.state?.overlayDepth||0)+(history.state?.childDialog?1:0)+delta);
    clearTimeout(overlayBackTimer);
    overlayBackTimer=setTimeout(()=>{if(overlayBackPending)settleOverlayBack(true);},1000);
    if(delta===-1)history.back();else history.go(delta);
  }
  function settleOverlayBack(timedOut=false){
    clearTimeout(overlayBackTimer);overlayBackTimer=0;overlayBackPending=false;
    if(timedOut){
      recordConnectionIssue('overlay-back-timeout');overlayCloseQueued=false;
      if(queuedView&&modalOpen)closeModal(false,true);
      if(queuedBack&&modalOpen&&!queuedNestedDepth){queuedBack=false;closeModal(true,true);overlayBackTargetDepth=Math.max(0,overlayBackTargetDepth-1);}
      const current={pipi:true,route:{...route},stack:[...navStack]};
      if(modalOpen)Object.assign(current,{overlay:true,overlayDepth:Math.max(1,overlayBackTargetDepth)});
      if(chatSelection)current.chatSelection=true;
      history.replaceState(current,'');
    }
    const nestedDepth=queuedNestedDepth;queuedNestedDepth=0;
    if(modalOpen&&nestedDepth){
      trackModalHistory();
      for(let i=0;i<nestedDepth;i++)trackModalHistory(true);
    }
    if(overlayCloseQueued){const discardAll=overlayCloseQueued==='all';overlayCloseQueued=false;if(history.state?.overlay){beginOverlayBack(discardAll?-(history.state.overlayDepth||1):-1);return;}}if(queuedView){const next=queuedView;queuedView=null;queuedBack=false;if(modalOpen&&history.state?.overlay){closeModal(false);queuedView=next;return;}if(modalOpen)closeModal(false,true);showView(next.name,next.arg,next.fromBack,next.replace);}else if(queuedBack){queuedBack=false;goBack();}else if(modalOpen)trackModalHistory();
    if(!overlayBackPending&&!modalOpen)window.PipiFeatures?.handleBack?.('history');
    if(!overlayBackPending){
      window.Pipi?.syncNativeChrome?.();
      overlayBackWaiters.splice(0).forEach(resolve=>resolve());
    }
  }
  function trackModalHistory(nested=false){if((nested||!history.state?.overlay)&&!overlayBackPending)history.pushState({pipi:true,route:{...route},stack:[...navStack],overlay:true,overlayDepth:nested?(history.state?.overlayDepth||1)+1:1},'');}
  // A native dialog within a page owns one history entry, just like other
  // nested overlays. Back dismisses this layer before touching its parent.
  function openChildDialog(dialog){
    if(overlayBackPending||childDialog||!dialog?.isConnected)return false;
    dialog.showModal();
    const entry={dialog,id:++childDialogSequence,controller:new AbortController()};childDialog=entry;
    history.pushState({...history.state,childDialog:entry.id},'');
    dialog.addEventListener('cancel',event=>{if(childDialog!==entry)return;event.preventDefault();closeChildDialog();},{signal:entry.controller.signal});
    dialog.addEventListener('close',()=>{if(childDialog===entry)closeChildDialog();},{signal:entry.controller.signal});
    let pressedOutside=false;
    const outside=event=>{const box=dialog.getBoundingClientRect();return event.target===dialog&&(event.clientX<box.left||event.clientX>=box.right||event.clientY<box.top||event.clientY>=box.bottom);};
    dialog.addEventListener('pointerdown',event=>{pressedOutside=outside(event);},{signal:entry.controller.signal});
    dialog.addEventListener('pointercancel',()=>{pressedOutside=false;},{signal:entry.controller.signal});
    dialog.addEventListener('click',event=>{if(pressedOutside&&outside(event)&&!dialog.querySelector('[type="submit"]:disabled'))closeChildDialog();pressedOutside=false;},{signal:entry.controller.signal});
    return true;
  }
  function closeChildDialog(fromHistory=false){
    if(!childDialog)return false;
    const entry=childDialog;childDialog=null;entry.controller.abort();
    if(entry.dialog.open)entry.dialog.close();
    if(!fromHistory&&history.state?.childDialog===entry.id&&!overlayBackPending){beginOverlayBack();}
    return true;
  }
  // Successful discard also consumes retained parent entries; Cancel restores
  // the parent's existing DOM and consumes only the top layer.
  function closeModal(notifyClose=true,fromHistory=false) {
    if(notifyClose!==false&&(modalSaveInProgress||overlay.querySelector?.(':scope > .alert-dialog #alert-confirm')?.disabled)){if(fromHistory)trackModalHistory(Boolean(history.state?.overlay));return;}
    const hadModal=modalOpen,callback=modalCloseCallback,childDepth=childDialog&&history.state?.childDialog===childDialog.id?1:0;closeChildDialog(true);modalCloseCallback=null;overlay.classList.remove('has-contact-remark','has-chat-background');overlay.replaceChildren();syncOverlayState(); modalOpen = false; if(modalReturnFocus?.isConnected)modalReturnFocus.focus({preventScroll:true}); modalReturnFocus=null;if(hadModal&&!fromHistory&&history.state?.overlay){if(overlayBackPending){if(queuedNestedDepth&&notifyClose!==false)queuedNestedDepth--;else{queuedNestedDepth=0;overlayCloseQueued=notifyClose===false?'all':true;}}else{const depth=(notifyClose===false?(history.state.overlayDepth||1):1)+childDepth;beginOverlayBack(-depth);}}if(notifyClose!==false&&typeof callback==='function')callback();if(hadModal&&state)scheduleRender();globalThis.window?.PipiExpiry?.sync();
  }
  function bindSheetBackdrop() {
    let pressedSheet=null,pressedOutside=null;
    overlay.addEventListener('pointerdown',event=>{
      const sheets = ':scope > .model-sheet,:scope > .usage-sheet,:scope > .contact-remark-editor,:scope > .chat-background-editor,:scope > .pt-settings-sheet';
      pressedSheet=event.target===overlay?overlay.querySelector(sheets):null;
      pressedOutside=event.target===overlay||event.target.matches('.overlay-mask')?event.target:null;
    },true);
    overlay.addEventListener('pointercancel',()=>{pressedSheet=null;pressedOutside=null;},true);
    overlay.addEventListener('click',event=>{
      const sheet=pressedSheet;
      pressedSheet=null;
      const outside=event.target===overlay||event.target.matches('.overlay-mask'),valid=event.target===pressedOutside;pressedOutside=null;
      if(overlay.classList.contains('pt-settings-overlay')&&outside&&(!valid||modalSaveInProgress||overlay.querySelector('.modal-form[aria-busy="true"]'))){event.stopImmediatePropagation();return;}
      if(event.target===overlay&&sheet?.parentElement===overlay)closeModal();
    },true);
  }
  const settingsRoutes=new Set(['storage','account-security','engine-home','providers','engine-functions','engine-module','engine-usage','role-config','life-workbench','role-stickers','role-reminders','role-references','role-schedule','memories','role-personas','role-persona-detail','stickers']);
  const emptySettingsValues=new Set(['待补充','选择音色','未选择','未设置','未填写','点击填写转述要求']);
  function syncChoiceStates(root){
    for(const row of root.querySelectorAll('.skin-option,.pt-model-option,.choice-row,.rp-choice,.lm-scope-row,.farm-seed-options label'))row.classList.toggle('is-selected',Boolean(row.querySelector('input:checked')));
    for(const node of root.querySelectorAll('.life-archive-preview,[data-voice-name],.caption-prompt-preview,.preference-value'))node.classList.toggle('is-empty',!node.textContent.trim()||emptySettingsValues.has(node.textContent.trim()));
    for(const value of root.querySelectorAll('.cell-value'))value.classList.toggle('waterdrop-empty-value',['未填写','未设置','未配置'].includes(value.textContent.trim()));
  }
  function syncOverlayState(){
    const settings=view.classList.contains('pt-settings-view');
    overlay.classList.toggle('pt-settings-overlay',settings);
    for(const sheet of overlay.querySelectorAll(':scope > .page-editor,:scope > .sheet-actions,:scope > .alert-dialog'))sheet.classList.toggle('pt-settings-sheet',settings);
    for(const [flag,selector]of [['has-model-sheet','.model-sheet'],['has-usage-sheet','.usage-sheet'],['has-contact-remark','.contact-remark-editor'],['has-chat-background','.chat-background-editor'],['has-overlay-mask','.overlay-mask'],['has-settings-editor','.pt-settings-sheet.page-editor']])overlay.classList.toggle(flag,Boolean(overlay.querySelector(':scope > '+selector)));
    syncChoiceStates(overlay);
  }
  function positionSettingsFrame(){
    const frame=document.querySelector('.phone-shell'),outer=frame.getBoundingClientRect(),left=outer.left+frame.clientLeft,top=outer.top+frame.clientTop;
    for(const [key,value]of Object.entries({left,top,right:innerWidth-left-frame.clientWidth,bottom:innerHeight-top-frame.clientHeight,width:frame.clientWidth,height:frame.clientHeight}))document.body.style.setProperty('--pt-dialog-'+key,value+'px');
  }
  function bindViewPresentation(){
    const root=view.querySelector('[data-life-root]'),voice=view.querySelector('#engine-module-form[data-module="voice"]');
    view.classList.toggle('pt-settings-view',Boolean(root||settingsRoutes.has(route.name)));
    view.classList.toggle('pt-basic-view',Boolean(root));view.classList.toggle('pt-voice-view',Boolean(voice));
    const ownAlbum=Boolean(view.querySelector('.own-album-page'));
    view.classList.toggle('has-own-album',ownAlbum);view.querySelector('.feature-content')?.classList.toggle('has-own-album',ownAlbum);
    if(view.classList.contains('pt-settings-view'))view.querySelector('.content')?.classList.add('pt-config-content');
    syncChoiceStates(view);positionSettingsFrame();syncOverlayState();
  }
  document.addEventListener('change',event=>{const row=event.target.closest('.skin-option,.pt-model-option,.choice-row,.rp-choice,.lm-scope-row,.farm-seed-options label');if(row)syncChoiceStates(row.parentElement);});
  window.addEventListener('pipi:skin-change',()=>{
    if(!state)return;
    const top=view.querySelector('.content')?.scrollTop||0;
    delete view.dataset.route;refresh();
    const content=view.querySelector('.content');if(content)content.scrollTop=top;
  });
  window.addEventListener('resize',positionSettingsFrame);
  if(window.ResizeObserver)new ResizeObserver(positionSettingsFrame).observe(document.querySelector('.phone-shell'));
  function openModal(title, html, onSubmit, submitLabel = '保存', onClose, navigation = 'cancel', {lockWhileSaving=false,animate=true}={}) {
    modalCloseCallback=typeof onClose==='function'?onClose:null;
    modalReturnFocus=document.activeElement;modalOpen = true;
    overlay.classList.remove('has-contact-remark','has-chat-background');
    trackModalHistory();
    const isPage = navigation === 'back';
    const headerAction = onSubmit && submitLabel !== null
      ? `<button type="submit" class="primary-btn modal-submit">${esc(submitLabel)}</button>`
      : '<span></span>';
    overlay.innerHTML = `<section class="modal-sheet page-editor${animate ? '' : ' page-restored'}" data-navigation="${isPage ? 'back' : 'cancel'}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><form class="modal-form"><div class="modal-header"><button type="button" class="modal-close${isPage ? ' modal-back' : ''}" data-close aria-label="${isPage ? '返回' : '取消'}">${isPage ? icons.back : '取消'}</button><h3>${esc(title)}</h3>${headerAction}</div><div class="modal-body">${html}</div><div class="modal-error" role="alert"></div></form></section>`;
    overlay.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', closeModal));
    const form = overlay.querySelector('form');
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (!onSubmit) return;
      const button = form.querySelector('[type=submit]'); if (button.disabled) return;
      const closeButton=lockWhileSaving?form.querySelector('[data-close]'):null;
      if(closeButton){modalSaveInProgress=true;closeButton.disabled=true;form.setAttribute('aria-busy','true');}
      button.disabled = true; const oldText = button.textContent; button.textContent = lockWhileSaving?'保存中':'处理中';const body=form.querySelector('.modal-body');if(body)body.inert=true;
      try { form.querySelector('.modal-error').textContent = ''; window.PipiPicker.validate(form); await onSubmit(form); }
      catch (err) { if (form.isConnected) form.querySelector('.modal-error').textContent = err.message; else toast(err.message); }
      finally {
        if(closeButton){modalSaveInProgress=false;closeButton.disabled=false;form.removeAttribute('aria-busy');}
        button.disabled = false; button.textContent = oldText;if(body)body.inert=false;
      }
    });
    // Some editors move their header controls after opening. Keep keyboard
    // focus in this sheet, including when an inactive parent remains underneath.
    const sheet = form.parentElement;
    sheet.tabIndex = -1;
    queueMicrotask(() => {
      syncOverlayState();
      if(onSubmit&&form.isConnected)form.initialEditState=editableFormState(form);
      if (sheet.parentElement !== overlay || sheet.contains(document.activeElement)) return;
      form.querySelector('[data-close]')?.focus({preventScroll:true});
      if (!sheet.contains(document.activeElement)) sheet.focus({preventScroll:true});
    });
  }
  // Pushed pages share the form shell, but their leading control means Back.
  // Keep openModal's Cancel default for composition and decision dialogs.
  function openPage(title, html, onSubmit, submitLabel, onClose, options) {
    return openModal(title, html, onSubmit, submitLabel, onClose, 'back', options);
  }
  function openNestedPage(title,html,onSubmit,submitLabel,onClose,options){
    const parent=captureModalParent();if(!parent)return openPage(title,html,onSubmit,submitLabel,onClose,options);
    openPage(title,html,onSubmit,submitLabel,()=>{restoreModalParent(parent);onClose?.();},options);
    if(overlayBackPending)queuedNestedDepth++;
    else trackModalHistory(true);
    mountModalParent(parent);
  }
  function captureModalParent(){return modalOpen&&overlay.querySelector('.modal-sheet,.image-viewer')?{nodes:[...overlay.childNodes],focus:modalReturnFocus,active:document.activeElement,close:modalCloseCallback}:null;}
  function mountModalParent(parent){if(!parent)return;for(const node of parent.nodes)node.classList?.add('page-restored');const underlay=document.createElement('div');underlay.className='modal-parent-underlay';underlay.style.cssText='position:absolute;top:0;right:0;bottom:0;left:0;display:flex;align-items:flex-end;justify-content:center;pointer-events:none';underlay.inert=true;underlay.setAttribute('aria-hidden','true');underlay.append(...parent.nodes);overlay.prepend(underlay);}
  function restoreModalParent(parent){for(const node of parent.nodes)node.classList?.add('page-restored');overlay.replaceChildren(...parent.nodes);syncOverlayState();modalOpen=true;modalReturnFocus=parent.focus;modalCloseCallback=parent.close;if(parent.active?.isConnected)parent.active.focus({preventScroll:true});else overlay.querySelector('button,input,textarea,select')?.focus({preventScroll:true});}
  function actionSheet(caption, actions) {
    const parent=captureModalParent();modalCloseCallback=parent?()=>restoreModalParent(parent):null;
    modalReturnFocus=document.activeElement;modalOpen = true;
    trackModalHistory(!!parent);
    overlay.innerHTML = `<div class="overlay-mask" data-close></div><div class="sheet-actions" role="dialog" aria-modal="true" aria-label="操作菜单">${caption ? `<div class="sheet-caption">${esc(caption)}</div>` : ''}${actions.map((a,i) => `<button class="sheet-action ${a.danger?'danger':''}" data-sheet="${i}">${a.icon || ''}${esc(a.label)}</button>`).join('')}<button class="sheet-action" data-close>取消</button></div>`;
    mountModalParent(parent);syncOverlayState();
    overlay.querySelectorAll(':scope > [data-close], :scope > .sheet-actions [data-close]').forEach(el => el.onclick = closeModal);
    queueMicrotask(()=>overlay.querySelector(':scope > .sheet-actions .sheet-action')?.focus({preventScroll:true}));
    overlay.querySelectorAll(':scope > .sheet-actions [data-sheet]').forEach(el => el.onclick = async () => { const action = actions[Number(el.dataset.sheet)]; closeModal(); await afterOverlayBack(); try { await action.run(); } catch (err) { toast(err.message,false,'error'); } });
  }
  function openPickerSheet(title,content,bind){
    const focus=document.activeElement,markup=`<div class="pipi-picker-handle" aria-hidden="true"></div><h3 class="pipi-picker-title">${esc(title)}</h3>${content}`;
    let sheet;
    if(focus?.closest('dialog[open]')){
      const parent=childDialog,dialog=document.createElement('dialog'),entry={dialog,id:++childDialogSequence,controller:new AbortController()};
      dialog.className='modal-sheet pipi-picker-sheet pipi-picker-native';dialog.setAttribute('aria-label',title);dialog.innerHTML=markup;overlay.append(dialog);childDialog=entry;
      history.pushState({...history.state,childDialog:entry.id},'');dialog.showModal();
      dialog.addEventListener('cancel',event=>{if(childDialog===entry){event.preventDefault();closeChildDialog();}},{signal:entry.controller.signal});
      dialog.addEventListener('close',()=>{if(childDialog===entry)closeChildDialog();childDialog=parent?.dialog.isConnected&&parent.dialog.open?parent:null;dialog.remove();if(focus?.isConnected)focus.focus({preventScroll:true});},{once:true});
      let outside=false;dialog.addEventListener('pointerdown',event=>{const box=dialog.getBoundingClientRect();outside=event.target===dialog&&(event.clientX<box.left||event.clientX>=box.right||event.clientY<box.top||event.clientY>=box.bottom);},{signal:entry.controller.signal});
      dialog.addEventListener('click',event=>{if(outside&&event.target===dialog)closeChildDialog();outside=false;},{signal:entry.controller.signal});
      sheet=dialog;sheet.closePicker=()=>closeChildDialog();
    }else{
      const parent=captureModalParent();modalCloseCallback=parent?()=>restoreModalParent(parent):null;modalReturnFocus=focus;modalOpen=true;trackModalHistory(!!parent);
      overlay.innerHTML=`<div class="overlay-mask pipi-picker-mask" data-close></div><section class="modal-sheet pipi-picker-sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">${markup}</section>`;
      mountModalParent(parent);syncOverlayState();sheet=overlay.querySelector(':scope > .pipi-picker-sheet');sheet.closePicker=()=>closeModal();
      overlay.querySelector(':scope > .pipi-picker-mask').onclick=sheet.closePicker;
    }
    sheet.querySelectorAll('[data-close]').forEach(button=>button.onclick=sheet.closePicker);bind(sheet);
    queueMicrotask(()=>{if(!sheet.isConnected)return;(sheet.querySelector('[aria-selected="true"]:not(:disabled),[aria-pressed="true"]:not(:disabled)')||sheet.querySelector('button:not(:disabled)')||sheet).focus({preventScroll:true});});
    return sheet;
  }
  function confirmDialog(title, description, callback, label = '确认', {destructive=true,keepParent=false,cancelLabel='取消'}={}) {
    const parent=captureModalParent();modalCloseCallback=parent?()=>restoreModalParent(parent):null;
    modalReturnFocus=document.activeElement;modalOpen=true;
    trackModalHistory(!!parent);
    overlay.innerHTML=`<div class="overlay-mask" data-close></div><section class="alert-dialog" role="alertdialog" aria-modal="true" aria-labelledby="alert-title" aria-describedby="alert-description"><h3 id="alert-title">${esc(title.replace(/\?/g,'？'))}</h3><p id="alert-description">${esc(description)}</p><div class="modal-error" role="alert"></div><div class="alert-actions"><button data-close>${esc(cancelLabel)}</button><button class="${destructive?'danger ':''}modal-submit" id="alert-confirm">${esc(label)}</button></div></section>`;syncOverlayState();
    mountModalParent(parent);
    const button=overlay.querySelector(':scope > .alert-dialog #alert-confirm');
    const cancel=overlay.querySelector(':scope > .alert-dialog .alert-actions [data-close]');
    const isCurrent=()=>button.isConnected&&overlay.querySelector(':scope > .alert-dialog #alert-confirm')===button;
    overlay.querySelectorAll(':scope > [data-close], :scope > .alert-dialog [data-close]').forEach(el=>{
      el.onclick=()=>{if(!button.disabled)closeModal();};
    });
    button.onclick=async()=>{
      if(button.disabled)return;
      button.disabled=cancel.disabled=true;
      try{
        await callback(isCurrent);
        if(isCurrent()){if(keepParent)button.disabled=cancel.disabled=false;closeModal(keepParent);if(keepParent)await afterOverlayBack();refresh();}
      }catch(err){
        if(isCurrent())overlay.querySelector(':scope > .alert-dialog .modal-error').textContent=err.message;
        else toast(err.message);
      }finally{button.disabled=cancel.disabled=false;}
    };
    cancel.focus({preventScroll:true});
  }
  async function ensureInteractionMetadata(){
    const sync=window.PipiStateSync;if(!sync?.needsMetadata?.()||!sessionWritable())return true;
    const epoch=authEpoch,opened=route,parent=overlay.querySelector(':scope > .page-editor');
    try{const result=await sync.ensureMetadata();if(epoch!==authEpoch||route!==opened||parent&&!parent.isConnected)return false;if(result.state)receiveState(result.state);return epoch===authEpoch&&route===opened;}
    catch(error){if(epoch===authEpoch&&!error.stale)toast(error.message);return false;}
  }
  function field(label, name, value = '', placeholder = '', type = 'text', help = '') {
    const attrs = `name="${esc(name)}" ${type==='password'?'autocomplete="new-password"':'autocomplete="off"'} placeholder="${esc(placeholder)}"${name==='wechatId'?' autocapitalize="none" spellcheck="false"':''}`;
    if(name==='wechatId')help='不支持中文';
    return `<label class="form-field${type === 'textarea' ? ' form-field-textarea' : ''}"><span class="field-label">${esc(label)}</span>${type === 'textarea' ? `<textarea ${attrs} maxlength="20000">${esc(value)}</textarea>` : `<input type="${esc(type)}" ${attrs} value="${esc(value)}" ${type === 'number'?'step="1"':''}>`}${help ? `<span class="field-help">${esc(help)}</span>` : ''}</label>`;
  }
  function selectField(label, name, selected, options, help = '') {
    return `<div class="form-field">${window.PipiPicker.select(options.map(option=>[option.value,option.label]),selected,{name,label})}${help ? `<span class="field-help">${esc(help)}</span>` : ''}</div>`;
  }
  const formValues = form => Object.fromEntries(new FormData(form));
  function changedFields(original, values) {
    return Object.fromEntries(Object.entries(values).filter(([key, value]) => original[key] !== value));
  }
  function cell(title, icon, action, value = '', color = '', description = '') {
    return `<button class="cell list-item" data-action="${esc(action)}"><span class="cell-icon" style="color:${color || '#555'}">${icons[icon] || icons.services}</span><span class="cell-main"><span class="cell-body"><span class="cell-title">${esc(title)}</span>${description ? `<span class="cell-desc">${esc(description)}</span>` : ''}</span>${value ? `<span class="cell-value">${esc(value)}</span>` : ''}${icons.chevron}</span></button>`;
  }
  function conversationTitle(unread){return unread?`微信 (${unread>99?'99+':unread})`:'微信';}
  function visibleUnreadCount(exceptRoleId) {
    return (state?.roles || []).map(displayRole).reduce((total, role) =>
      role.hidden || role.muted || role.id === exceptRoleId ? total : total + (Number(role.unread) || 0), 0);
  }
  function header(title, {back = false, right = '', centered = true} = {}) {
    const otherUnread=route.name==='chat'?visibleUnreadCount(route.arg):0;
    const chatProgress=route.name==='chat'&&!chatSelection;
    const progress=activeChatProgress?.roleId===route.arg?activeChatProgress:null,slow=slowReplyRole===route.arg;
    const heading=chatProgress?`<span data-chat-title>${esc(title)}</span><span class="chat-retry-status" ${slow||progress?.phase?'':'hidden'}><span data-chat-progress-text>${esc(slow?'对方回复较慢，正在重试…':chatProgressLabel(progress))}</span><button type="button" data-chat-cancel ${slow?'':'hidden'}>取消</button></span>`:esc(title);
    const barClass=route.name==='moments'?'moments-topbar':route.name==='chat'&&chatSelection?'chat-selection-head':'';
    return `<header class="topbar ${barClass}"><div class="header-leading">${route.name==='chat'&&chatSelection?'<button class="nav-text" data-action="back" aria-label="取消多选">取消</button>':back ? `<button class="back-btn" data-action="back" aria-label="返回">${icons.back}${otherUnread?`<span class="chat-back-count">${otherUnread>99?'99+':otherUnread}</span>`:`<span>${back === true ? '' : esc(back)}</span>`}</button>` : ''}</div><h2 class="${centered?'title-centered':''}">${heading}</h2><div class="header-actions">${right}</div></header>`;
  }
  const iconButton = (icon, action, label) => `<button class="icon-btn" data-action="${esc(action)}" aria-label="${esc(label)}">${icons[icon] || ''}</button>`;
  function tabbar(active) {
    const unread = visibleUnreadCount();
    return `<nav class="bottom-tabs" aria-label="主要导航"><span class="waterdrop-dock-slider" aria-hidden="true" style="transform:translateX(${['chats','contacts','discover','me'].indexOf(active)*100}%)"></span>${[['chats','chat','消息'],['contacts','contacts','通讯录'],['discover','discover','发现'],['me','me','我']].map(([name,icon,label]) => `<button class="tab ${active===name?'active':''}" data-nav="${name}" ${active===name?'aria-current="page"':''}>${name==='chats'?icons.chat:assetIcon(({contacts:'address-book',discover:'discover',me:'people'})[name]+(active===name?'-filled':'-outlined'))}${name==='chats'&&unread ? `<span class="tab-dot">${unread>99?'99+':unread}</span>`:''}<span class="tab-label">${label}</span></button>`).join('')}</nav>`;
  }
  const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');
  function showView(name, arg, fromBack=false, replace=false) {
    if(modalSaveInProgress)return;
    const blockedRoute=window.Pipi?.localModeRouteFallback?.(name,arg);
    if(blockedRoute){blockServerOnly();name=blockedRoute.name;arg=blockedRoute.arg;fromBack=false;replace=true;}
    nativePickedImage=null;
    if(state&&window.PipiStateSync?.needsMetadata?.()&&!['chat','chats','contacts','discover','me','global-search','chat-search','android-keepalive','web-notifications'].includes(name)&&(sessionWritable()||!['settings','about'].includes(name))){
      if(!sessionWritable()){toast('这项资料需要联网后查看；已保存的聊天和草稿仍可使用。');return;}
      const epoch=authEpoch;void window.PipiStateSync.ensureMetadata().then(result=>{if(epoch!==authEpoch)return;setState(result.state);showView(name,arg,fromBack,replace);}).catch(error=>{if(!error.stale)toast(error.message);});return;
    }
    if(name==='sticker-store')name='stickers';
    if(name==='android-keepalive'&&!keepaliveAvailable())name='settings';
    if(name==='account-security'&&!accountSecurity)name='settings';
    if(name==='account-security'&&route.name!=='account-security')window.PipiAccount.enter();
    if(name==='storage'&&!storageMaintenance)name='settings';
    if(name==='storage'&&route.name!=='storage')window.PipiStorage.enter();
    if(state&&roleRoutes.has(name)&&!roleById(arg?.roleId||arg?.id||arg)){if(fromBack&&navStack.length){history.back();return;}const list=name==='chat'?'chats':'contacts';if(fromBack)history.replaceState({pipi:true,route:{name:list,arg:null},stack:[]},'');name=list;arg=undefined;navStack.length=0;}
    if(overlayBackPending){queuedView={name,arg,fromBack,replace};return;}
    if(chatSelection&&(name!=='chat'||(arg?.roleId||arg?.id||arg)!==chatSelection.roleId)){finishMessageSelection();if(overlayBackPending){queuedView={name,arg,fromBack,replace};return;}}
    if(modalOpen&&history.state?.overlay&&!fromBack){closeModal(false);queuedView={name,arg,fromBack,replace};return;}
    globalThis.window?.PipiPageState?.leaving(route);
    resetComposerPointerState();
    composerPanelFrom=null;
    if(composeComposing){const input=view.querySelector('#compose-text');if(input)composeText=readComposerText(input);composeComposing=false;deferredComposerUpdate=false;}
    searchComposing=false;
    if (recordingSession) stopRecording(true);
    closeModal(false);
    if(route.name==='chat'){
      const input=view.querySelector('#compose-text'),emoji=view.querySelector('.emoji-scroll');
      if(input){composeText=readComposerText(input);composerSelection=readComposerSelection(input);composerScroll.input=input.scrollTop;}
      if(emoji)composerScroll.emoji=emoji.scrollTop;
      drafts.set(route.arg,{text:composeText,image:composeImage,imageMeta:composeImageMeta,stickerId:composeStickerId,quote:quoteId,panel,selection:{...composerSelection},scroll:{...composerScroll},morePage,emojiPage,emojiTab,emojiSearch,emojiExpandedHeight});
      const list=view.querySelector('#chat-messages');if(list?.dataset.scrollReady==='true'){if(list.dataset.pinned==='true')chatScrolls.delete(route.arg);else chatScrolls.set(route.arg,list.scrollTop);}
    }
    persistChatDrafts();
    if(['chats','contacts','discover','me'].includes(route.name))rootTabScrolls.set(route.name,view.querySelector('.content')?.scrollTop||0);
    if(route.name==='chats')chatsReturn=view.querySelector('.content')?.scrollTop||0;
    if(route.name==='contacts'){const content=view.querySelector('.content.contacts');contactsReturn={top:content?.scrollTop||0,term:searchTerm};}
    if(route.name==='settings'){
      route.scrollTop=view.querySelector('.settings-content')?.scrollTop||0;
      if(!fromBack)history.replaceState({...history.state,route:{...route}},'');
    }
    if(route.name==='moments'&&!fromBack){
      const content=view.querySelector('.moments-content');
      if(content)history.replaceState({...history.state,route:{...route,momentsPosition:capturePagePosition(content)}},'');
    }
    if(route.name==='farm'&&!fromBack){
      const content=view.querySelector('.content');
      if(content)history.replaceState({...history.state,route:{...route,farmPosition:capturePagePosition(content)}},'');
    }
    const nextArg=['chat','role','memories','role-memories','role-schedule','role-references','chat-info','role-config','contact-settings','contact-more','contact-permissions','chat-search'].includes(name)?(arg?.roleId||arg?.id||arg):arg;
    if(route.name!==name||route.arg!==nextArg){
      newChatMessageIds.clear();stopSpeech();
      slowReplyRole='';chatProgressSequence++;
    }
    const samePage=route.name===name&&(route.arg??null)===(nextArg??null);
    const isRootTab=['chats','contacts','discover','me'].includes(name);
    if(name==='chat'&&!fromBack&&arg?.scroll==='bottom')forceBottomRole=nextArg;
    if(!fromBack&&!replace){if(isRootTab)navStack.length=0;else if(route.name!==name||route.arg!==nextArg)navStack.push({...route});}
    if(name!=='chat'||route.name!=='chat'||route.arg!==nextArg){
      const draft=name==='chat'?drafts.get(nextArg):null;
      composeText=draft?.text||'';composeImage=draft?.image||'';composeImageMeta=draft?.imageMeta||null;composeStickerId=draft?.stickerId||'';quoteId=draft?.quote||'';
      composerSelection=draft?.selection?{...draft.selection}:{start:composeText.length,end:composeText.length};composerScroll=draft?.scroll?{...draft.scroll}:{input:0,emoji:0};
      const returningFromPayment=fromBack&&route.name==='wallet'&&route.arg?.roleId===nextArg&&['transfer','redpacket'].includes(route.arg?.mode);
      panel=draft?.panel==='voice'?'voice':returningFromPayment&&draft?.panel==='more'?'more':'';morePage=draft?.morePage||0;emojiPage=draft?.emojiPage||0;emojiTab=draft?.emojiTab||'all';emojiSearch=draft?.emojiSearch||'';emojiExpandedHeight=draft?.emojiExpandedHeight||0;
    }
    route = {name,arg:nextArg,...(name==='settings'&&fromBack?{scrollTop:history.state?.route?.scrollTop||0}:{})};
    const transition=viewStack.activate(route,navStack,fromBack);
    view=transition.element;reuseViewLayer=transition.reused&&!view.dataset.keepAliveDirty;
    if(name==='chat'&&transition.reused){const list=view.querySelector('#chat-messages');if(list?.dataset.scrollReady==='true')resetChatViewportBaseline(list);}
    delete view.dataset.keepAliveDirty;
    if(!fromBack&&isRootTab)globalSearchTerm='';
    if(!fromBack)history[replace||samePage||isRootTab?'replaceState':'pushState']({pipi:true,route:{...route},stack:[...navStack]},'');
    searchOpen = false; searchTerm = name==='contacts'&&fromBack?contactsReturn?.term||'':'';if(name==='contacts'&&!fromBack&&contactsReturn?.term)contactsReturn=null;
    const momentsPosition=name==='moments'&&fromBack?history.state?.route?.momentsPosition:null;
    const farmPosition=name==='farm'&&fromBack?history.state?.route?.farmPosition:null;
    refresh({resetScroll:Boolean(momentsPosition||farmPosition)});
    if(momentsPosition)restorePagePosition(view.querySelector('.moments-content'),momentsPosition);
    if(farmPosition)restorePagePosition(view.querySelector('.content'),farmPosition);
    transition.play();
    if(name==='skins')refreshSkinActivation();
    activateChatPages();
    if(name==='chat'){syncVisibleChatRead();syncChatProgress();}
    window.dispatchEvent(new CustomEvent('pipi:route-change',{detail:{name,arg:nextArg,fromBack}}));
    globalThis.window?.PipiAndroidPage?.navigated();
    globalThis.window?.PipiChatNotice?.navigated();
  }
  // A long-press menu opens while the finger is still down. The release must not
  // count as a tap on the backdrop, otherwise the menu closes the moment it appears.
  let pressActive=false;
  // Lock root viewport rubber-banding on iOS when dragging short non-scrollable
  // pages (e.g. a 1-chat inbox) or fixed chrome (headers, search bar, bottom tabs),
  // while preserving inner scrolling, horizontal swipes, pinch-zoom and text editing.
  let rootTouch=null;
  function scrollableAncestor(target){
    let y=null,x=null;
    for(let node=target?.nodeType===1?target:target?.parentElement;node&&node!==document.body&&node!==document.documentElement;node=node.parentElement){
      if(node.classList?.contains('phone-shell'))break;
      const style=typeof getComputedStyle==='function'?getComputedStyle(node):null;
      if(!style)break;
      if(!y&&/(auto|scroll|overlay)/.test(style.overflowY)&&node.scrollHeight>node.clientHeight+1)y=node;
      if(!x&&/(auto|scroll|overlay)/.test(style.overflowX)&&node.scrollWidth>node.clientWidth+1)x=node;
      if(y&&x)break;
    }
    return {y,x};
  }
  function skipRootTouchLock(target){
    const el=target?.nodeType===1?target:target?.parentElement;
    return Boolean(el?.closest?.('input,textarea,select,[contenteditable="true"],[contenteditable=""],.image-viewer,.life-crop-dialog,.vg-surface,.contact-index-rail,.emoji-drag-handle,.android-chat-notice'));
  }
  document.addEventListener('touchstart',event=>{
    if(event.touches.length!==1||skipRootTouchLock(event.target)){rootTouch=null;return;}
    const finger=event.touches[0];
    // Preserve native iOS/mobile edge-swipe back/forward gestures.
    if(finger.clientX<=28||(window.innerWidth>0&&finger.clientX>=window.innerWidth-28)){rootTouch=null;return;}
    const found=scrollableAncestor(event.target);
    rootTouch={x:finger.clientX,y:finger.clientY,lastY:finger.clientY,axis:'',scrollerY:found.y,scrollerX:found.x};
  },{passive:true});
  document.addEventListener('touchmove',event=>{
    if(!rootTouch||event.defaultPrevented||event.touches.length!==1)return;
    const finger=event.touches[0],dx=finger.clientX-rootTouch.x,dy=finger.clientY-rootTouch.y,stepY=finger.clientY-rootTouch.lastY;
    rootTouch.lastY=finger.clientY;
    if(Math.abs(dx)<1&&Math.abs(dy)<1)return;
    if(!rootTouch.axis&&(Math.abs(dx)>4||Math.abs(dy)>4))rootTouch.axis=Math.abs(dx)>Math.abs(dy)?'x':'y';
    if(rootTouch.axis==='x'||(!rootTouch.axis&&Math.abs(dx)>Math.abs(dy)))return;
    const scroller=rootTouch.scrollerY;
    if(!scroller){event.preventDefault();return;}
    const atTop=scroller.scrollTop<=0,atBottom=scroller.scrollTop+scroller.clientHeight>=scroller.scrollHeight-1;
    if((atTop&&stepY>0)||(atBottom&&stepY<0))event.preventDefault();
  },{passive:false});
  for(const name of ['touchend','touchcancel'])document.addEventListener(name,()=>{rootTouch=null;},{passive:true});
  // iOS standalone PWA can leave the outer document scrolled or keep a stale
  // viewport height after dismissing the keyboard, exposing a bottom blank bar.
  function settleViewportAfterKeyboard(){
    const el=document.activeElement;
    if(el&&(el.isContentEditable||el.tagName==='INPUT'||el.tagName==='TEXTAREA'||el.tagName==='SELECT'))return;
    if(typeof sizeViewport==='function')sizeViewport();
    if(document.documentElement.dataset.pipiSoftKeyboard==='true')return;
    if(typeof window.scrollTo==='function'&&(window.scrollY||window.scrollX))window.scrollTo(0,0);
    if(document.documentElement.style.getPropertyValue('--viewport-top')!=='0px')document.documentElement.style.setProperty('--viewport-top','0px');
    window.PipiPhoneFrame?.refresh?.();
  }
  document.addEventListener('focusout',event=>{
    if(!skipRootTouchLock(event.target))return;
    for(const delay of [80,260,500])setTimeout(settleViewportAfterKeyboard,delay);
  });
  window.addEventListener('pointerdown',()=>{pressActive=true;},true);
  for(const name of ['pointerup','pointercancel'])window.addEventListener(name,()=>{pressActive=false;},true);
  function holdMenuUntilRelease(){
    const backdrop=overlay.querySelector('.menu-dismiss,[data-close]');if(!backdrop)return;
    backdrop.style.pointerEvents='none';
    const release=()=>{window.removeEventListener('pointerup',release,true);window.removeEventListener('pointercancel',release,true);setTimeout(()=>{backdrop.style.pointerEvents='';},350);};
    window.addEventListener('pointerup',release,true);window.addEventListener('pointercancel',release,true);
  }
  // Leaving the status picker/editor returns to the page that opened the flow
  // (for example 我 or 我的状态) as a real history step, so the transition runs
  // backwards and the system back button does not reopen the editor.
  const overlayStack=window.PipiOverlayStack.create([
    {close:()=>window.PipiFeatures?.closeCommentBar?.()},
    {close:()=>{if(!childDialog)return false;closeChildDialog();return true;}},
    {close:()=>{if(!modalOpen)return false;closeModal();return true;}},
    {close:()=>window.PipiLifeBasic?.closeVoiceMenu?.()},
    {close:()=>window.PipiFeatures?.handleBack?.('button')},
    {close:()=>{if(!chatSelection)return false;finishMessageSelection();return true;}},
    {close:closeChatPanel}
  ]);
  function closeChatPanel(){
    if(route.name!=='chat'||!['more','emoji'].includes(panel))return false;
    changeComposerMode('');return true;
  }
  function goBack(){if(overlayBackPending){queuedBack=true;return;}if(overlayStack.back())return;if(navStack.length){history.back();}else if(!['chats','contacts','discover','me'].includes(route.name))showView('chats',undefined,true);}
  function refresh({resetScroll=false}={}) {
    const pageKey=JSON.stringify([route.name,route.arg]);
    const preserve=!resetScroll&&!['chat','contacts','settings','role-config','life-workbench'].includes(route.name)&&view.dataset.pageKey===pageKey;
    const content=preserve?view.querySelector('.content'):null;
    const position=content?capturePagePosition(content):null;
    const active=document.activeElement;
    const conversation = view.contains(active) ? active.closest('.conversation-wrap')?.querySelector('[data-open-chat]') : null;
    let focusSelector='';
    if(view.dataset.pageKey===pageKey&&view.contains(active)&&active.matches('button,a[href],summary')){
      if(conversation)focusSelector='[data-open-chat="'+CSS.escape(conversation.dataset.openChat)+'"]';
      else if(active.id)focusSelector='#'+CSS.escape(active.id);
      else{
        const attributes=[...active.attributes].filter(a=>a.name.startsWith('data-')||a.name==='aria-label');
        if(attributes.length)focusSelector=active.localName+attributes.map(a=>'['+CSS.escape(a.name)+'='+(a.value?CSS.escape(a.value):'""')+']').join('');
      }
      if(focusSelector&&view.querySelectorAll(focusSelector).length!==1)focusSelector='';
    }
    renderView();
    viewStack.rendered(route);
    paintConnectionMode();
    view.dataset.pageKey=JSON.stringify([route.name,route.arg]);
    if(position&&view.dataset.pageKey===pageKey)restorePagePosition(view.querySelector('.content'),position);
    if(focusSelector&&document.activeElement===document.body&&view.dataset.pageKey===pageKey){
      const targets=view.querySelectorAll(focusSelector);
      if(conversation && (!targets.length || targets[0].closest('[hidden]'))){
        view.querySelector('.classic-chat-filters [aria-pressed="true"]')?.focus({preventScroll:true});
      }else if(targets.length===1)targets[0].focus({preventScroll:true});
    }
    globalThis.window?.PipiViewStack?.decorateView(view,route);
  }
  function capturePagePosition(content){
    const position={top:content.scrollTop,left:content.scrollLeft,details:[...content.querySelectorAll('details.engine-details,details.model-context-details')].map(node=>node.open)};
    const caption=content.querySelector('.caption-prompt-details');if(caption)position.captionOpen=caption.open;
    if(route.name==='moments')position.expandedMoments=window.PipiFeatures.captureMomentExpansion(content);
    return position;
  }
  function restorePagePosition(content,position){
    if(!content||!position)return;
    content.querySelectorAll('details.engine-details,details.model-context-details').forEach((node,index)=>{if(index<position.details.length)node.open=position.details[index];});
    const caption=content.querySelector('.caption-prompt-details');if(caption)caption.open=position.captionOpen===true;
    if(position.expandedMoments)window.PipiFeatures.restoreMomentExpansion(content,position.expandedMoments);
    content.scrollTop=position.top;
    content.scrollLeft=position.left;
  }
  function saveBrowserPosition(){
    if(!state||view.dataset.route!==route.name)return;
    if(['chat','chats','contacts'].includes(route.name)){void window.PipiPageState?.flush();return;}
    const content=view.querySelector(route.name==='chat'?'#chat-messages':'.content');
    if(!content)return;
    const position=capturePagePosition(content);
    if(route.name==='providers'){
      position.modelCategory=window.PipiModels.getCategory();
      position.modelProvider=window.PipiModels.getExpanded();
      position.modelAdvanced=content.querySelector('.inline-provider-options')?.open;
    }
    if(route.name==='engine-usage')position.usage=window.PipiUsage.getView();
    try{sessionStorage.setItem(browserPositionKey,JSON.stringify({route:[route.name,route.arg],position,modelDrafts:window.PipiModels?.captureDrafts()}));}catch{}
  }
  function persistChatDrafts(){
    if(!state||route.name!=='chat')return;
    const prev=drafts.get(route.arg);
    if(!prev&&!composeText&&!quoteId)return;
    const same=prev&&prev.text===composeText&&prev.quote===quoteId
      &&(prev.selection?.start??0)===composerSelection.start&&(prev.selection?.end??0)===composerSelection.end
      &&(prev.scroll?.input??0)===composerScroll.input&&(prev.scroll?.emoji??0)===composerScroll.emoji;
    if(same)return;
    drafts.set(route.arg,{...prev,text:composeText,quote:quoteId,selection:{...composerSelection},scroll:{...composerScroll}});
    window.PipiPageState?.schedule();
  }
  let legacyDraftsLoaded=false;
  function restoreChatDrafts(){
    if(!legacyDraftsLoaded){
      legacyDraftsLoaded=true;let saved;try{saved=JSON.parse(sessionStorage.getItem(chatDraftKey)||'{}');}catch(error){console.warn('旧文字草稿无法读取',error);saved={};}
      for(const [roleId,draft] of Object.entries(saved||{}))if(roleById(roleId)&&typeof draft?.text==='string'&&!drafts.has(roleId))drafts.set(roleId,{text:draft.text.slice(0,20000),quote:typeof draft.quote==='string'?draft.quote.slice(0,200):''});
    }
    const draft=route.name==='chat'?drafts.get(route.arg):null;
    if(draft&&!composeText&&!quoteId){composeText=draft.text;quoteId=draft.quote;composerSelection=draft.selection?{...draft.selection}:{start:composeText.length,end:composeText.length};composerScroll=draft.scroll?{...draft.scroll}:{input:0,emoji:0};}
  }
  function rememberChatReading(list){
    const roleId=list.dataset.readingRole;if(!roleId||!roleById(roleId)||list.dataset.scrollReady!=='true')return;
    if(deferredReadings.has(roleId))return;
    const top=list.scrollTop,height=list.readingHeight||0,visible=[...(list.readingRows?.values()||[])].map(row=>({...row,top:row.top+row.scroll-top,bottom:row.bottom+row.scroll-top})).filter(row=>row.bottom>0&&row.top<height).sort((a,b)=>a.top-b.top),anchor=visible[0],historyWindow=chatHistoryWindows.get(roleId),old=androidReadings.get(roleId);
    androidReadings.delete(roleId);androidReadings.set(roleId,{roleId,name:roleName(roleById(roleId)),top,bottom:list.dataset.pinned==='true'&&!historyWindow?.endId,anchor:anchor?.id||old?.anchor||'',afterAnchor:visible.at(-1)?.id||old?.afterAnchor||'',offset:anchor?.top??old?.offset??0,limit:historyWindow?.limit||chatHistoryPageSize,endId:historyWindow?.endId||''});
    if(androidReadings.size>50)androidReadings.delete(androidReadings.keys().next().value);
  }
  function observeChatReading(list){
    if(!list||typeof IntersectionObserver!=='function')return;
    if(!list.readingObserver){
      list.dataset.readingRole=route.arg;list.readingRows=new Map();list.readingObserved=new WeakSet();
      list.readingObserver=new IntersectionObserver(entries=>{
        if(!list.isConnected)return;
        for(const entry of entries){const id=entry.target.dataset.message;if(!entry.target.isConnected||!entry.isIntersecting){if(list.readingRows.get(id)?.node===entry.target)list.readingRows.delete(id);continue;}list.readingHeight=entry.rootBounds.height;list.readingRows.set(id,{id,node:entry.target,top:entry.boundingClientRect.top-entry.rootBounds.top,bottom:entry.boundingClientRect.bottom-entry.rootBounds.top,scroll:list.scrollTop});}
        rememberChatReading(list);
      },{root:list,threshold:[0,1]});
    }
    for(const row of list.querySelectorAll('[data-message]'))if(!list.readingObserved.has(row)){list.readingObserved.add(row);list.readingObserver.observe(row);}
  }
  function captureAndroidPage(){
    if(route.name==='chat'&&view.dataset.chatRole===route.arg){
      const list=view.querySelector('#chat-messages');if(list)rememberChatReading(list);
    }
    const savedDrafts=[...drafts].map(([roleId,draft])=>({roleId,text:draft.text||'',quote:draft.quote||'',selection:draft.selection,scroll:draft.scroll})).filter(draft=>draft.roleId!==route.arg||route.name!=='chat');
    if(route.name==='chat')savedDrafts.push({roleId:route.arg,text:composeText,quote:quoteId,selection:composerSelection,scroll:composerScroll});
    const chats=[...androidReadings.values()].filter(chat=>roleById(chat.roleId)).map(({messages,...chat})=>({...chat,name:roleName(roleById(chat.roleId))}));
    return {route,stack:navStack,drafts:savedDrafts.filter(draft=>roleById(draft.roleId)),chats,skin:globalThis.window?.PipiSkins?.checkpoint?.(),mediaThumbnails,chatsTop:route.name==='chats'?view.querySelector('.content')?.scrollTop||0:chatsReturn,contactsTop:route.name==='contacts'?view.querySelector('.content')?.scrollTop||0:contactsReturn?.top||0};
  }
  function restoreAndroidPage(){
    const saved=window.PipiPageState?.restore();if(!saved)return null;
    if(!sessionConfirmed)mediaThumbnails=saved.mediaThumbnails===true;
    legacyDraftsLoaded=true;
    sessionStorage.removeItem(chatDraftKey);
    for(const draft of drafts.values()){draft.text='';draft.quote='';}
    composeText='';quoteId='';
    for(const draft of saved.drafts)if(roleById(draft.roleId)){drafts.set(draft.roleId,{text:draft.text,quote:draft.quote||'',selection:draft.selection,scroll:draft.scroll});}
    for(const {messages,...chat} of saved.chats)if(roleById(chat.roleId)){
      androidReadings.set(chat.roleId,chat);
      const paging=window.PipiStateSync?.client?.paging;
      if(!chat.bottom&&chat.anchor&&paging&&!paging.rows(chat.roleId).some(row=>row.id===chat.anchor)){deferredReadings.set(chat.roleId,chat);chatScrolls.delete(chat.roleId);chatHistoryWindows.delete(chat.roleId);}
      else if(!chat.bottom){chatScrolls.set(chat.roleId,chat.top);chatHistoryWindows.set(chat.roleId,{limit:chat.limit,endId:chat.endId});}
    }
    chatsReturn=saved.chatsTop;contactsReturn={top:saved.contactsTop,term:''};
    if(!restoredPage&&!androidInboxEntry){
      route=localModeRouteFallback(saved.route.name,saved.route.arg)||saved.route;navStack.splice(0,navStack.length,...saved.stack.filter(page=>!localModeRouteFallback(page.name,page.arg)));if(route.name==='chat'&&!navStack.length)navStack.push({name:'chats',arg:null});
      const pages=[...navStack,route];pages.forEach((page,index)=>{const entry={pipi:true,route:{...page},stack:pages.slice(0,index)};if(index)history.pushState(entry,'');else history.replaceState(entry,'');});
    }
    const draft=route.name==='chat'?drafts.get(route.arg):null;
    if(draft&&!composeText){composeText=draft.text;quoteId=draft.quote||'';composerSelection=draft.selection?{...draft.selection}:{start:composeText.length,end:composeText.length};composerScroll=draft.scroll?{...draft.scroll}:{input:0,emoji:0};}
    persistChatDrafts();
    return route.name==='chat'?androidReadings.get(route.arg):null;
  }
  function restoreAndroidAnchor(reading){
    if(!reading||reading.bottom)return;
    requestAnimationFrame(()=>{const list=view.querySelector('#chat-messages');if(route.name!=='chat'||route.arg!==reading.roleId||!list)return;const anchor=[...list.querySelectorAll('[data-message]')].find(row=>row.dataset.message===reading.anchor);list.dataset.pinned='false';list.dataset.scrollReady='true';if(anchor)list.scrollTop+=anchor.getBoundingClientRect().top-list.getBoundingClientRect().top-reading.offset;chatScrolls.set(reading.roleId,list.scrollTop);resetChatViewportBaseline(list);});
  }
  async function restoreBrowserPage(){
    const androidReading=restoreAndroidPage();
    restoreLocalModeNavigation();
    if(roleRoutes.has(route.name)&&!roleById(route.arg)){route={name:route.name==='chat'?'chats':'contacts',arg:null};navStack.length=0;history.replaceState({pipi:true,route:{...route},stack:[]},'');}
    restoreChatDrafts();
    if(route.name==='account-security'){if(accountSecurity)window.PipiAccount.enter();else route={name:'settings',arg:null};}
    if(route.name==='storage'){if(storageMaintenance)window.PipiStorage.enter();else route={name:'settings',arg:null};}
    let saved=null,snapshot=null;
    try{saved=sessionStorage.getItem(browserPositionKey);sessionStorage.removeItem(browserPositionKey);}catch{}
    try{snapshot=saved?JSON.parse(saved):null;}catch{snapshot=null;}
    const position=restoredPage&&JSON.stringify(snapshot?.route)===JSON.stringify([route.name,route.arg])?snapshot.position:null;
    if(snapshot?.modelDrafts)window.PipiModels?.restoreDrafts(snapshot.modelDrafts);
    if(sessionWritable()&&['engine-home','providers','engine-functions','engine-module'].includes(route.name))await window.PipiEngine.refreshConfig();
    if(route.name==='providers'&&position?.modelCategory)window.PipiModels.restoreCategory(position.modelCategory,position.modelProvider);
    if(sessionWritable()&&route.name==='engine-usage')await window.PipiUsage.restoreView(position?.usage);
    if(position&&route.name==='chat'&&!position.bottom){
      chatScrolls.set(route.arg,position.top);
      if(Number.isSafeInteger(position.chatHistoryWindow?.limit)&&position.chatHistoryWindow.limit>=chatHistoryPageSize)chatHistoryWindows.set(route.arg,position.chatHistoryWindow);
    }
    refresh();
    if(route.name==='providers'&&position?.modelAdvanced){const details=view.querySelector('.inline-provider-options');if(details)details.open=true;}
    if(position&&route.name===restoredPage.route.name&&route.name!=='chat'&&route.name!=='role-config'){
      restorePagePosition(view.querySelector('.content'),position);
    }
    const reading=androidReading||position?.anchor&&{roleId:route.arg,anchor:position.anchor,afterAnchor:position.afterAnchor,offset:position.offset,bottom:false};
    const paging=window.PipiStateSync?.client?.paging;
    if(paging&&route.name==='chat'&&!paging.info(route.arg).loaded){
      const epoch=authEpoch,roleId=route.arg;
      await requestChatPage('enter',roleId);
      if(epoch!==authEpoch||route.name!=='chat'||route.arg!==roleId)return;
      if(reading?.anchor&&!reading.bottom&&paging.rows(roleId).some(row=>row.id===reading.anchor)){
        deferredReadings.delete(roleId);shiftPagedWindow(paging,roleId,reading.anchor);refresh();
      }
    }
    if(sessionWritable()&&paging&&route.name==='chat'&&reading?.anchor&&!reading.bottom){paging.setActive(route.arg);await requestChatPage('restore',route.arg,reading.anchor,reading);}
    else{await activateChatPages();restoreAndroidAnchor(reading);}
    window.PipiPageState?.ready();
  }
  function pressTimer(run,delay){const id=setTimeout(()=>{pressTimers.delete(id);run();},delay);pressTimers.add(id);return id;}
  function renderView() {
    if (!state) return;
    const retained=reuseViewLayer;reuseViewLayer=false;
    if(retained&&!['chats','chat','web-notifications'].includes(route.name)){pendingRender=false;return;}
    if(route.name==='chats'&&view.dataset.route==='chats'&&view.querySelector('.conversation-list')){pendingRender=false;patchChats(view.querySelector('.conversation-list'));return;}
    if(route.name==='moments'&&view.dataset.route==='moments'&&view.dataset.pageKey===JSON.stringify([route.name,route.arg])&&window.PipiFeatures?.patchMoments(view.querySelector('.moments-page'),route.arg)){pendingRender=false;return;}
    const list=view.querySelector('#chat-messages');
    if(route.name==='chat'&&view.dataset.route==='chat'&&view.dataset.chatRole===route.arg&&list&&roleById(route.arg)&&!focusMessageId&&!chatSelection&&!list.classList.contains('chat-selecting')){
      pendingRender=false;patchChatRows(list);return;
    }
    if(route.name==='chat'&&view.dataset.route==='chat'&&composerPointerBusy()){pointerViewRefreshPending=true;pendingRender=true;return;}
    if(recordingSession?.mode==='hold'){pendingRender=true;return;}
    if(searchComposing||(route.name==='chat'&&composeComposing&&view.dataset.route==='chat')){pendingRender=true;return;}
    for(const timer of pressTimers)clearTimeout(timer);pressTimers.clear();
    const previousInput=view.querySelector('#compose-text'),previousEmoji=view.querySelector('.emoji-scroll');
    if(route.name==='chat'&&view.dataset.chatRole===route.arg){if(previousInput)composerScroll.input=previousInput.scrollTop;if(previousEmoji)composerScroll.emoji=previousEmoji.scrollTop;}
    window.PipiFeatures?.cleanup?.();
    const previousContacts=route.name==='contacts'&&view.dataset.route==='contacts'?view.querySelector('.content.contacts'):null;
    if(previousContacts)contactsReturn={top:view.dataset.contactsTerm===searchTerm?previousContacts.scrollTop:0,term:searchTerm};
    if(route.name==='settings'&&view.dataset.route==='settings')route.scrollTop=view.querySelector('.settings-content').scrollTop;
    const previousChat=view.querySelector('#chat-messages');
    for(const list of view.querySelectorAll('.content,#chat-messages')){list.rowVisibility?.disconnect();list.readingObserver?.disconnect();}
    previousChat?.rowObserver?.disconnect();previousChat?.rowMutations?.disconnect();
    if(previousChat?.dataset.scrollReady==='true'&&view.dataset.chatRole===route.arg&&route.name==='chat'&&forceBottomRole!==route.arg){if(!chatHistoryWindows.get(route.arg)?.endId&&previousChat.dataset.pinned==='true')chatScrolls.delete(route.arg);else chatScrolls.set(route.arg,previousChat.scrollTop);}
    pendingRender = false;
    keepAvatarDonors(view);
    const name = route.name;
    view.dataset.route = name;
    view.dataset.contactsTerm=name==='contacts'?searchTerm:'';
    view.dataset.chatRole=name==='chat'?route.arg:'';
    const personaPage=window.PipiPersonas?.render(name,route.arg);
    if(personaPage!==null&&personaPage!==undefined){view.innerHTML=personaPage;bindMain();window.PipiPersonas.bind(name,route.arg);return;}
    const enginePage=window.PipiEngine?.render(name,route.arg);
    if(enginePage!==null&&enginePage!==undefined){view.innerHTML=enginePage;bindMain();window.PipiEngine.bind(name,route.arg);return;}
    if (featureNames.has(name)) {
      const titles = {moments:'朋友圈','moment-album':'相册',ledger:'记账本',wallet:'钱包',farm:'小农场',favorites:'收藏',services:'服务'};
      view.innerHTML = header(titles[name],{back:true,right:name==='moments'&&(!route.arg?.roleId||route.arg?.roleId==='me')?iconButton('camera','compose-moment','发表朋友圈')+iconButton('more','moments-settings','朋友圈管理'):name==='moments'?iconButton('more','moments-settings','朋友圈管理'):name==='wallet'?'<button class="nav-text" data-action="wallet-bills">账单</button>':''}) + `<div class="content page-content feature-content ${name==='moments'?'moments-content':''}">${window.PipiFeatures?.render(name,route.arg) || '<div class="empty">这个页面暂未开放</div>'}</div>`;
      window.PipiFeatures?.bind(name,route.arg); bindMain(); return;
    }
    if (routes.has(name)) { view.innerHTML=routes.get(name)(route.arg); bindMain(); return; }
    if(name==='contact-more'){view.innerHTML=renderContactMore();bindMain();return;}
    if(['stickers','contact-tags','tag-contacts'].includes(name)){view.innerHTML=name==='stickers'?renderStickers():renderContactTags();bindMain();return;}
    const renderers = {chats:renderChats,'global-search':renderGlobalSearch,contacts:renderContacts,discover:renderDiscover,me:renderMe,skins:renderSkins,chat:renderChat,role:renderRole,settings:renderSettings,memories:renderMemories,profile:renderProfile,about:renderAbout,backup:renderBackup,'chat-info':renderChatInfo,'role-config':renderRoleConfig,'contact-settings':renderContactSettings,'contact-permissions':renderContactPermissions,blacklist:renderBlacklist,'chat-search':renderChatSearch,'new-friends':renderNewFriends,'add-friend':renderAddFriend,'android-keepalive':renderAndroidKeepalive,'profile-more':renderProfileMore,'status':renderStatus,'status-history':renderStatusHistory,'status-picker':renderStatusPicker,'status-editor':renderStatusEditor};
    if (!renderers[name]) { route = {name:'chats',arg:null}; }
    paintMainView((renderers[route.name] || renderChats)()); bindMain();
    if (route.name === 'chat') { bindChat(); scrollChat(focusMessageId); }
    if (route.name === 'chats' || route.name==='contacts') bindConversations();
    if(route.name==='chats')view.querySelector('.content').scrollTop=chatsReturn;
    if(route.name==='contacts'&&contactsReturn&&searchTerm===contactsReturn.term)view.querySelector('.content.contacts').scrollTop=contactsReturn.top;
    if(route.name==='discover'||route.name==='me')view.querySelector('.content').scrollTop=rootTabScrolls.get(route.name)||0;
    if(route.name==='settings'){
      view.querySelector('.settings-content').scrollTop=route.scrollTop||0;
      if(globalThis.__pipiUpdatesEnabled)window.PipiUpdates?.bindSettings(view);
    }
    if(route.name==='about'&&(globalThis.__pipiUpdatesEnabled||isLocalMode()))window.PipiUpdates?.bindAbout(view);
  }
  function paintMainView(html) {
    if(['chat-info','contact-settings','contact-permissions'].includes(route.name)){
      const withoutSwitches=html.replace(/aria-checked="(?:true|false)"/g,'aria-checked').replace(/class="native-switch (?:on)?"/g,'class="native-switch"');
      if(view.switchPageMarkup===withoutSwitches){
        const friend=roleById(route.arg);
        for(const button of view.querySelectorAll('[role="switch"][data-action]')){
          const action=button.dataset.action;
          const on=Boolean(action.startsWith('permission-')?friend.permissions?.[action.slice(11)]:{
            'toggle-block':friend.permissions?.blocked,'toggle-pin':friend.pinned,'toggle-star':friend.starred,'toggle-mute':friend.muted
          }[action]);
          button.setAttribute('aria-checked',String(on));
          button.querySelector('.native-switch').classList.toggle('on',on);
        }
        return;
      }
      view.switchPageMarkup=withoutSwitches;
    }else delete view.switchPageMarkup;
    const tabs=view.querySelector(':scope > .bottom-tabs');
    view.innerHTML=html;
    const nextTabs=view.querySelector(':scope > .bottom-tabs');
    if(tabs&&nextTabs){
      const slider=tabs.querySelector('.waterdrop-dock-slider');
      if(slider)slider.style.transform=nextTabs.querySelector('.waterdrop-dock-slider').style.transform;
      for(const next of nextTabs.querySelectorAll('[data-nav]')){
        const button=tabs.querySelector(`[data-nav="${next.dataset.nav}"]`);
        button.classList.toggle('active',next.classList.contains('active'));
        if(next.hasAttribute('aria-current'))button.setAttribute('aria-current','page');
        else button.removeAttribute('aria-current');
        const icon=button.querySelector('.mask-icon'),nextIcon=next.querySelector('.mask-icon');
        if(icon&&icon.style.cssText!==nextIcon.style.cssText)icon.style.cssText=nextIcon.style.cssText;
        const dot=button.querySelector('.tab-dot'),nextDot=next.querySelector('.tab-dot');
        if(nextDot){if(dot)dot.textContent=nextDot.textContent;else button.append(nextDot);}
        else dot?.remove();
      }
      nextTabs.replaceWith(tabs);
    }
    paintAvatars(view);
  }
  const containedRows=new WeakSet();
  const contentVisibilitySupported=Boolean(globalThis.CSS?.supports?.('content-visibility','auto')&&globalThis.CSS.supports('contain-intrinsic-size','auto 72px')&&typeof IntersectionObserver==='function');
  let containedWidth=0,containedSkin=document.documentElement.dataset.skin;
  function invalidateListRows(){
    if(!contentVisibilitySupported)return;
    for(const list of view.querySelectorAll('.content,#chat-messages')){list.rowVisibility?.disconnect();list.rowVisibility=null;}
    for(const row of view.querySelectorAll('.message-row,.conversation-wrap,.moment-card,.contact-group .cell,.contacts .cell[data-nav="role"],.moment-timeline-entry,[data-album-photo],.life-album-day,.life-photo-grid > button,.favorite-card')){row.style.removeProperty('content-visibility');row.style.removeProperty('contain-intrinsic-size');containedRows.delete(row);}
    optimizeListRows(view);
  }
  if(contentVisibilitySupported){
    new MutationObserver(()=>{const skin=document.documentElement.dataset.skin;if(skin!==containedSkin){containedSkin=skin;invalidateListRows();}}).observe(document.documentElement,{attributes:true,attributeFilter:['data-skin']});
    window.addEventListener('resize',()=>{if(view.clientWidth!==containedWidth)invalidateListRows();});
  }
  function observeListRows(list,rows){
    if(!list.rowVisibility){
      // Chat paging caps the live window at 120 messages. Visit each skipped row once;
      // retaining its paint avoids rebuilding glass layers on every scroll reversal.
      const retainVisited=list.id==='chat-messages'||list.dataset.retainVisited==='true',observer=new IntersectionObserver(entries=>{
        if(!list.isConnected){observer.disconnect();return;}
        if(list.rowVisibility!==observer)return;
        for(const entry of entries){
          if(entry.isIntersecting){if(entry.target.style.contentVisibility!=='visible')entry.target.style.contentVisibility='visible';if(retainVisited)observer.unobserve(entry.target);}
          else if(!retainVisited&&entry.target.style.contentVisibility!=='auto')entry.target.style.contentVisibility='auto';
        }
      },{root:list,rootMargin:Math.max(list.clientHeight,400)+'px 0px'});
      list.rowVisibility=observer;
    }
    for(const row of rows)if(!containedRows.has(row)){list.rowVisibility.observe(row);containedRows.add(row);}
  }
  function optimizeListRows(root){
    if(root===view&&route.name==='chats'){
      const list=root.querySelector(':scope > .content'),rows=list?[...list.querySelectorAll('.conversation-wrap')]:[];if(!rows.length)return;
      const same=chatsPreviewMetrics?.epoch===authEpoch&&chatsPreviewMetrics.skin===document.documentElement.dataset.skin&&chatsPreviewMetrics.width===(containedWidth||view.clientWidth),known=same?chatsPreviewMetrics.heights.values().next().value:0;
      if(contentVisibilitySupported){for(const row of rows)if(!row.style.containIntrinsicSize){row.style.containIntrinsicSize='auto '+(known||72)+'px';row.style.contentVisibility='auto';}}
      requestAnimationFrame(()=>{
        if(!list.isConnected||route.name!=='chats')return;containedWidth=view.clientWidth;
        const first=rows.find(row=>!row.hidden);if(!first)return;
        if(contentVisibilitySupported)first.style.contentVisibility='visible';
        const height=known||first.getBoundingClientRect().height;
        if(contentVisibilitySupported){const value='auto '+height+'px';for(const row of rows)if(row.style.containIntrinsicSize!==value)row.style.containIntrinsicSize=value;observeListRows(list,rows);}
        if(!list.previewPending){list.previewPending=true;const save=()=>{list.previewPending=false;if(list.isConnected&&route.name==='chats')rememberChatsPreview(height);};if(window.requestIdleCallback)window.requestIdleCallback(save,{timeout:500});else setTimeout(save,50);}
      });
      return;
    }
    if(!contentVisibilitySupported)return;
    requestAnimationFrame(()=>{
      if(!root.isConnected)return;
      containedWidth=view.clientWidth;
      const groups=new Map(),chat=root.querySelector('#chat-messages');if(chat)groups.set(chat,[...chat.querySelectorAll('.message-row')]);
      for(const row of root.querySelectorAll('.moment-list > .moment-card,.contacts .cell[data-nav="role"],.moment-timeline-entry,[data-album-photo],.life-album-day,.life-photo-grid > button,.favorite-card')){
        const list=row.closest('.content,.modal-body,[data-life-root]');if(!list)continue;
        if(!groups.has(list))groups.set(list,[]);groups.get(list).push(row);list.dataset.retainVisited='true';
      }
      for(const [list,rows]of groups){
        const sizes=rows.filter(row=>!containedRows.has(row)&&!row.hidden).map(row=>{
          const style=getComputedStyle(row),height=parseFloat(style.height)-(style.boxSizing==='border-box'?parseFloat(style.paddingTop)+parseFloat(style.paddingBottom)+parseFloat(style.borderTopWidth)+parseFloat(style.borderBottomWidth):0);
          return {row,height,rect:row.getBoundingClientRect()};
        }).filter(item=>item.height>0);
        if(!sizes.length)continue;
        const viewport=list.getBoundingClientRect(),margin=list.clientHeight;
        for(const {row,height,rect}of sizes){row.style.containIntrinsicSize='auto '+height+'px';row.style.contentVisibility=rect.bottom>=viewport.top-margin&&rect.top<=viewport.bottom+margin?'visible':'auto';}
        observeListRows(list,sizes.map(item=>item.row));
      }
    });
  }
  const clockFormat=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
  function shortTime(value, inChat = false) {
    const date = new Date(value); if (!Number.isFinite(date.getTime())) return '';
    const today = new Date(), age = Math.floor((new Date(today.getFullYear(),today.getMonth(),today.getDate()) - new Date(date.getFullYear(),date.getMonth(),date.getDate())) / 86400000);
    const clock = clockFormat.format(date), weekday = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][date.getDay()];
    if (age===0) return clock;
    if (age===1) return '昨天 '+clock;
    if (age<7) return inChat ? weekday+' '+clock : weekday;
    if (date.getFullYear()===today.getFullYear()) return inChat ? `${date.getMonth()+1}月${date.getDate()}日 ${clock}` : `${date.getMonth()+1}/${date.getDate()}`;
    return inChat ? `${date.getFullYear()}年${date.getMonth()+1}月${date.getDate()}日 ${clock}` : `${date.getFullYear()}/${date.getMonth()+1}/${date.getDate()}`;
  }
  function preview(message) {
    if (!message) return '点击开始聊天';
    if(message.meta?.expired&&message.type!=='text')return message.meta.expired.kind==='voice'?'[语音已过期]':'[图片已过期]';
    if(message.type==='image'&&message.meta?.stickerId)return '[表情]';
    const text = ({image:'[图片]',voice:'[语音]',forward:'[聊天记录]',transfer:'[转账]',redpacket:'[红包]'})[message.type] || String(message.content || '');
    return text;
  }
  function conversationOrder(){
    const lastMessages=new Map();
    for(const [id,rows]of window.PipiStateSync.index(state).messagesByRole)lastMessages.set(id,displayMessages(rows).at(-1));
    const visible = (state.roles||[]).map(displayRole).filter(r=>!r.hidden).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned) || new Date(lastMessages.get(b.id)?.createdAt || 0)-new Date(lastMessages.get(a.id)?.createdAt || 0));
    return {visible,lastMessages};
  }
  function conversationPreview(role,message){
    const draft=drafts.get(role.id),text=draft?.text?.trim();
    if(text||draft?.image||draft?.stickerId||draft?.quote)return '<span class="preview-draft">[草稿]</span>'+esc(text||(draft.stickerId?'[表情]':draft.image?'[图片]':'[引用]'));
    if(window.PipiEngine?.isTyping(role.id))return '<span class="preview-typing">对方正在输入…</span>';
    return (message?.status==='error'?'<span class="failed">!</span>':'')+(role.muted&&role.unread>1?'['+role.unread+'条] ':'')+esc(preview(message));
  }
  function renderConversation(r,msg,containment=''){
    return `<div class="conversation-wrap"${containment?` style="${containment}"`:""}><div class="conversation-actions" aria-hidden="true"><button type="button" tabindex="-1" class="unread-action" data-conv="${r.unread?'read':'unread'}" data-role="${esc(r.id)}">${r.unread?'标为已读':'标为未读'}</button><button type="button" tabindex="-1" class="hide-action" data-conv="hide" data-role="${esc(r.id)}">不显示</button><button type="button" tabindex="-1" class="delete-action" data-conv="delete" data-role="${esc(r.id)}">删除</button></div><button class="conversation ${r.pinned?'pinned':''}" data-role="${esc(r.id)}" data-open-chat="${esc(r.id)}"><span class="conversation-avatar">${avatar(r,48)}${r.unread?(r.muted?'<span class="unread-dot"></span>':`<span class="unread-badge">${r.unread>99?'99+':r.unread}</span>`):''}</span><span class="conversation-copy"><span class="conversation-line"><span class="conversation-name">${esc(roleName(r))}</span><time class="conversation-time">${esc(shortTime(msg?.createdAt))}</time></span><span class="conversation-preview">${conversationPreview(r,msg)}</span></span>${r.muted?assetIcon('muted',false,'conversation-muted'):''}</button></div>`;
  }
  let chatFilter='all';
  const chatFilterMatches=role=>chatFilter==='all'||chatFilter==='unread'&&role.unread>0||chatFilter==='pinned'&&role.pinned;
  function renderChatFilters(roles){
    return `<nav class="classic-chat-filters" aria-label="筛选聊天">${[
      ['all','全部',0,'条未读消息'],
      ['unread','未读',roles.filter(role=>role.unread>0).length,'个未读会话'],
      ['pinned','置顶',0,'个置顶会话']
    ].map(([key,label,count,unit])=>{const description=label+(count?'，'+(count>99?'99 以上':count)+unit:'');return `<button type="button" data-filter="${key}" aria-pressed="${key===chatFilter}" aria-label="${description}" title="${description}"><span class="filter-label">${label}<small class="filter-badge" aria-hidden="true"${count?'':' hidden'}>${count>99?'99+':count||''}</small></span></button>`;}).join('')}</nav>`;
  }
  function renderConversationGroup(pinned,rows){return `<section class="waterdrop-conversation-group" data-pinned="${pinned}" aria-label="${pinned?'置顶聊天':'其他聊天'}">${rows}</section>`;}
  function renderConversationGroups(roles,render){
    if(document.documentElement.dataset.skin!=='waterdrop')return roles.map(render).join('');
    return [true,false].map(pinned=>{const group=roles.filter(role=>Boolean(role.pinned)===pinned);return group.length?renderConversationGroup(pinned,group.map(render).join('')):'';}).join('');
  }
  function bindChatFilters(){
    const list=view.querySelector('.conversation-list'),bar=view.querySelector('.classic-chat-filters');
    for(const row of list.querySelectorAll('.conversation-wrap')){
      const friend=roleById(row.querySelector('[data-open-chat]').dataset.openChat);
      row.hidden=!chatFilterMatches(friend);
      row.querySelector('.conversation').classList.toggle('is-muted',Boolean(friend.muted));
    }
    for(const group of list.querySelectorAll('.waterdrop-conversation-group'))group.hidden=!group.querySelector('.conversation-wrap:not([hidden])');
    const empty=list.querySelector('.classic-filter-empty');
    empty.textContent=chatFilter==='unread'?'暂时没有未读消息':'还没有置顶聊天';
    empty.hidden=!list.querySelector('.conversation-wrap')||Boolean(list.querySelector('.conversation-wrap:not([hidden])'));
    for(const button of bar.querySelectorAll('[data-filter]')){
      button.setAttribute('aria-pressed',String(button.dataset.filter===chatFilter));
      button.onclick=()=>{chatFilter=button.dataset.filter;bindChatFilters();list.parentElement.scrollTop=0;};
    }
  }
  function renderChats() {
    const unread=visibleUnreadCount(),{visible,lastMessages}=conversationOrder();
    const same=chatsPreviewMetrics?.epoch===authEpoch&&chatsPreviewMetrics.skin===document.documentElement.dataset.skin&&chatsPreviewMetrics.width===(containedWidth||view.clientWidth),metrics=same?chatsPreviewMetrics:null;
    const height=metrics?.heights.values().next().value||72,screen=metrics?.viewportHeight||innerHeight,filter=chatFilter;let offset=0;
    const rows=renderConversationGroups(visible,role=>{
      const selected=filter==='all'||filter==='unread'&&role.unread>0||filter==='pinned'&&role.pinned,near=selected&&offset+height>=Math.max(0,chatsReturn-screen)&&offset<=chatsReturn+screen*2;
      const style=contentVisibilitySupported?'contain-intrinsic-size:auto '+height+'px;content-visibility:'+(near?'visible':'auto'):'';
      if(selected)offset+=height;return renderConversation(role,lastMessages.get(role.id),style);
    });
    scheduleChatPreviewWarmup(visible.slice(0,2).map(role=>role.id));
    return header(conversationTitle(unread), {right:iconButton('plus','new-menu','添加')}) + `<div class="search-bar"><button class="search-input-wrap search-entry" data-action="global-search" aria-label="搜索联系人与消息">${icons.search}<span>搜索</span></button></div>${renderChatFilters(visible)}<div class="content"><div class="conversation-list">${rows || `<div class="empty"><h3>暂无聊天</h3><p>创建朋友后，就可以开始聊天。</p><button class="primary-btn" data-action="add-role">创建新朋友</button></div>`}<p class="classic-filter-empty" role="status" hidden></p></div></div>${tabbar('chats')}`;
  }
  let chatsPreviewMetrics;
  function rememberChatsPreview(height){
    const content=view.querySelector(':scope > .content'),list=content?.querySelector('.conversation-list');if(!list)return;
    const same=chatsPreviewMetrics?.epoch===authEpoch&&chatsPreviewMetrics.skin===document.documentElement.dataset.skin&&chatsPreviewMetrics.width===view.clientWidth;
    const heights=new Map(same?chatsPreviewMetrics.heights:[]);for(const row of list.querySelectorAll('.conversation-wrap'))heights.set(row.querySelector('[data-open-chat]').dataset.openChat,height);
    const groupExtra=[...list.querySelectorAll('.waterdrop-conversation-group')].reduce((sum,group)=>{const style=getComputedStyle(group);return sum+parseFloat(style.marginTop)+parseFloat(style.marginBottom)+parseFloat(style.paddingTop)+parseFloat(style.paddingBottom)+parseFloat(style.borderTopWidth)+parseFloat(style.borderBottomWidth);},0);
    chatsPreviewMetrics={epoch:authEpoch,skin:document.documentElement.dataset.skin,width:view.clientWidth,viewportHeight:content.clientHeight,heights,groupExtra,
      chrome:[...view.children].filter(node=>!node.classList.contains('content')&&!node.classList.contains('bottom-tabs')).map(node=>node.outerHTML).join(''),tabs:view.querySelector('.bottom-tabs').outerHTML};
  }
  function renderChatsPreview(top,height){
    const skin=document.documentElement.dataset.skin,metrics=chatsPreviewMetrics?.epoch===authEpoch&&chatsPreviewMetrics.skin===skin&&chatsPreviewMetrics.width===view.clientWidth?chatsPreviewMetrics:null;
    const scrollTop=metrics?Math.max(0,top):0,{visible,lastMessages}=conversationOrder(),filter=chatFilter;
    const filtered=visible.filter(role=>filter==='all'||filter==='unread'&&role.unread>0||filter==='pinned'&&role.pinned),groups=skin==='waterdrop'?[filtered.filter(role=>role.pinned),filtered.filter(role=>!role.pinned)]:[filtered];
    const low=Math.max(0,scrollTop-height),high=scrollTop+height*2,estimated=metrics?.heights.values().next().value||72;let position=0,rowCount=0;
    const spacer=pixels=>pixels>0?`<div aria-hidden="true" data-preview-spacer style="height:${pixels}px;pointer-events:none"></div>`:'';
    const body=groups.filter(group=>group.length).map(group=>{
      let before=0,after=0,rows='';
      for(const role of group){const size=metrics?.heights.get(role.id)||estimated,next=position+size;if(next>=low&&position<=high){rows+=renderConversation(role,lastMessages.get(role.id));rowCount++;}else if(position<low)before+=size;else after+=size;position=next;}
      const html=spacer(before)+rows+spacer(after);position+=(metrics?.groupExtra||0)/groups.filter(group=>group.length).length;
      return skin==='waterdrop'?`<section class="waterdrop-conversation-group" aria-label="${group[0].pinned?'置顶聊天':'其他聊天'}">${html}</section>`:html;
    }).join('');
    const filters=[['all','全部',0],['unread','未读',visible.filter(role=>role.unread>0).length],['pinned','置顶',0]];
    const bar=`<nav class="classic-chat-filters" aria-label="筛选聊天">${filters.map(([key,label,count])=>`<button type="button" data-filter="${key}" aria-pressed="${key===filter}" aria-label="${label}"><span class="filter-label">${label}<small class="filter-badge" aria-hidden="true"${count?'':' hidden'}>${count>99?'99+':count||''}</small></span></button>`).join('')}</nav>`;
    const previewTitle=conversationTitle(filters[0][2]);
    const chrome=metrics?.chrome?metrics.chrome.replace(/(<h2[^>]*>)[^<]*(<\/h2>)/,'$1'+previewTitle+'$2').replace(/<nav class="classic-chat-filters"[\s\S]*?<\/nav>/,bar):header(previewTitle,{right:iconButton('plus','new-menu','添加')})+`<div class="search-bar"><button class="search-input-wrap search-entry" data-action="global-search" aria-label="搜索联系人与消息">${icons.search}<span>搜索</span></button></div>`+bar;
    const tabs=metrics?.tabs||tabbar('chats');
    const empty=visible.length?`<p class="classic-filter-empty" role="status">${filter==='unread'?'暂时没有未读消息':'还没有置顶聊天'}</p>`:'<div class="empty"><h3>暂无聊天</h3><p>创建朋友后，就可以开始聊天。</p><button class="primary-btn" data-action="add-role">创建新朋友</button></div>';
    return {html:chrome+`<div class="content"><div class="conversation-list">${body||empty}</div></div>`+tabs,scrollTop,rowCount};
  }
  const conversationStates=new WeakMap();
  const conversationSignature=(role,message)=>[role.name,role.remark,role.avatar,role.pinned,role.muted,role.unread,message,shortTime(message?.createdAt),conversationPreview(role,message)];
  function patchChats(list){
    const {visible,lastMessages}=conversationOrder(),previous=new Map([...list.querySelectorAll('.conversation-wrap')].map(row=>[row.querySelector('[data-open-chat]').dataset.openChat,row])),ordered=[];
    for(const role of visible){
      const message=lastMessages.get(role.id),sig=conversationSignature(role,message);let row=previous.get(role.id);previous.delete(role.id);
      const cached=row&&conversationStates.get(row);
      if(!cached||!sig.every((value,index)=>value===cached[index])){
        const template=document.createElement('template');template.innerHTML=renderConversation(role,message);const fresh=template.content.firstElementChild;
        if(!row){row=fresh;bindConversations(template.content);}
        else{
          const button=row.querySelector('[data-open-chat]'),next=fresh.querySelector('[data-open-chat]');button.classList.toggle('pinned',Boolean(role.pinned));
          for(const selector of ['.conversation-name','.conversation-time']){const target=button.querySelector(selector),source=next.querySelector(selector);if(target.textContent!==source.textContent)target.textContent=source.textContent;}
          const preview=button.querySelector('.conversation-preview'),nextPreview=next.querySelector('.conversation-preview');if(preview.innerHTML!==nextPreview.innerHTML)preview.innerHTML=nextPreview.innerHTML;
          const avatar=button.querySelector('.conversation-avatar > .avatar'),nextAvatar=next.querySelector('.conversation-avatar > .avatar'),image=avatar.querySelector('img'),nextImage=nextAvatar.querySelector('img');
          if(image?.dataset.avatarKey!==nextImage?.dataset.avatarKey||avatar.className!==nextAvatar.className)avatar.replaceWith(nextAvatar);else if(image&&image.alt!==nextImage.alt)image.alt=nextImage.alt;
          for(const selector of ['.unread-badge,.unread-dot','.conversation-muted']){
            const target=button.querySelector(selector),source=next.querySelector(selector);
            if(source){if(!target)(selector.includes('unread')?button.querySelector('.conversation-avatar'):button).append(source);else if(target.outerHTML!==source.outerHTML)target.replaceWith(source);}else target?.remove();
          }
          const action=row.querySelector('.unread-action'),nextAction=fresh.querySelector('.unread-action');action.dataset.conv=nextAction.dataset.conv;if(action.textContent!==nextAction.textContent)action.textContent=nextAction.textContent;
        }
        conversationStates.set(row,sig);
      }
      ordered.push(row);
    }
    for(const row of previous.values()){list.closest('.content').rowVisibility?.unobserve(row);row.remove();}
    if(!ordered.length){if(!list.querySelector('.empty')){const template=document.createElement('template');template.innerHTML=renderChats();list.replaceChildren(...template.content.querySelector('.conversation-list').childNodes);bindActionButtons(list);}}
    else{
      list.querySelector('.empty')?.remove();
      if(document.documentElement.dataset.skin==='waterdrop'){
        for(const pinned of [true,false]){
          const selected=ordered.filter(row=>row.querySelector('.conversation').classList.contains('pinned')===pinned);
          let group=list.querySelector('.waterdrop-conversation-group[data-pinned="'+pinned+'"]');
          if(!selected.length){group?.remove();continue;}
          if(!group){list.insertAdjacentHTML('beforeend',renderConversationGroup(pinned,''));group=list.lastElementChild;}
          let cursor=group.firstElementChild;for(const row of selected){if(row!==cursor)group.insertBefore(row,cursor);cursor=row.nextElementSibling;}
        }
        const pinned=list.querySelector('[data-pinned="true"]');if(pinned&&pinned!==list.firstElementChild)list.prepend(pinned);
      }else{let cursor=list.firstElementChild;for(const row of ordered){if(row!==cursor)list.insertBefore(row,cursor);cursor=row.nextElementSibling;}}
    }
    const title=view.querySelector('.topbar h2'),label=conversationTitle(visibleUnreadCount());
    if(title&&title.textContent!==label)title.textContent=label;
    const filterTemplate=document.createElement('template');filterTemplate.innerHTML=renderChatFilters(visible);view.querySelector('.classic-chat-filters').replaceWith(filterTemplate.content.firstElementChild);bindChatFilters();
    const tabs=view.querySelector('.bottom-tabs'),template=document.createElement('template');template.innerHTML=tabbar('chats');
    for(const next of template.content.querySelectorAll('[data-nav]')){const button=tabs?.querySelector('[data-nav="'+next.dataset.nav+'"]'),dot=button?.querySelector('.tab-dot'),nextDot=next.querySelector('.tab-dot');if(nextDot){if(dot){if(dot.textContent!==nextDot.textContent)dot.textContent=nextDot.textContent;}else button?.append(nextDot);}else dot?.remove();}
    optimizeListRows(view);paintAvatars(view);scheduleChatPreviewWarmup(visible.slice(0,2).map(role=>role.id));
  }
  function contactInitial(name) {
    const first=Array.from(String(name||''))[0]||'';
    if(/^[a-z]$/i.test(first))return first.toUpperCase();
    if(!/^[\u3400-\u9fff]$/.test(first))return '#';
    const bounds=[['A','阿'],['B','芭'],['C','擦'],['D','搭'],['E','蛾'],['F','发'],['G','噶'],['H','哈'],['J','击'],['K','喀'],['L','垃'],['M','妈'],['N','拿'],['O','哦'],['P','啪'],['Q','期'],['R','然'],['S','撒'],['T','塌'],['W','挖'],['X','昔'],['Y','压'],['Z','匝']];
    let group='A';for(const [letter,char] of bounds){if(first.localeCompare(char,'zh-CN-u-co-pinyin')>=0)group=letter;else break;}return group;
  }
  function renderContacts() {
    const contacts=(state.roles||[]).filter(r=>!searchTerm||`${r.name} ${r.remark||''}`.toLowerCase().includes(searchTerm.toLowerCase())).sort((a,b)=>{const letters='ABCDEFGHIJKLMNOPQRSTUVWXYZ#',group=letters.indexOf(contactInitial(roleName(a)))-letters.indexOf(contactInitial(roleName(b)));return group||roleName(a).localeCompare(roleName(b),'zh-CN-u-co-pinyin',{numeric:true});});
    const ordered=searchTerm?contacts:[...contacts.filter(r=>r.starred),...contacts.filter(r=>!r.starred)];
    const waterdrop=document.documentElement.dataset.skin==='waterdrop';
    let previous='',rows='';
    for(const r of ordered){
      const letter=!searchTerm&&r.starred?'star':contactInitial(roleName(r));
      if(letter!==previous){
        if(previous&&waterdrop)rows+='</section>';
        rows+=`<div class="contacts-index" id="contact-group-${letter}">${letter==='star'?'星标朋友':letter}</div>`+(waterdrop?'<section class="waterdrop-contact-group">':'');
      }
      previous=letter;
      rows+=`<button class="cell" data-nav="role" data-arg="${esc(r.id)}">${avatar(r,40)}<span class="cell-body"><span class="cell-title">${esc(roleName(r))}</span></span></button>`;
    }
    if(previous&&waterdrop)rows+='</section>';
    const tools=[['新的朋友','addFriend','new-friends','#fa9d3b'],['群聊','group','coming-group','#07c160'],['标签','tag','contact-tags','#2782d7'],['公众号','book','coming-official','#2782d7'],['服务号','services','coming-service-account','#2782d7']];
    const groups=[...new Set(ordered.map(r=>!searchTerm&&r.starred?'star':contactInitial(roleName(r))))];
    const rail=!searchTerm&&groups.length?'<nav class="contact-index-rail" aria-label="通讯录字母索引"><button type="button" data-contact-index="top" aria-label="通讯录顶部">↑</button>'+groups.map(letter=>'<button type="button" data-contact-index="'+letter+'" aria-label="跳到'+(letter==='star'?'星标朋友':letter)+'">'+(letter==='star'?'★':letter)+'</button>').join('')+'</nav>':'';
    return header('通讯录',{right:iconButton('addFriend','add-friend','添加朋友')})+`<div class="search-bar"><label class="search-input-wrap">${icons.search}<input id="list-search" type="search" value="${esc(searchTerm)}" placeholder="搜索" aria-label="搜索联系人">${searchTerm?'<button type="button" class="search-clear" data-action="clear-list-search" aria-label="清除搜索">'+icons.close+'</button>':''}</label></div><div class="content contacts${rail?' contacts-has-index':''}">${!searchTerm?(waterdrop?'<section class="waterdrop-contact-group">':'')+tools.map(([title,icon,action,color])=>`<button class="cell" data-action="${action}"><span class="contact-tool" style="background:${color}">${icons[icon]}</span><span class="cell-body"><span class="cell-title">${title}</span></span></button>`).join('')+(waterdrop?'</section>':''):''}${rows}<div class="contacts-count">${contacts.length}个朋友</div></div>${rail}${tabbar('contacts')}`;
  }
  function renderDiscover() {
    const unreadMoments=!isLocalMode()&&(state.momentNotifications||[]).some(n=>{const p=roleById(n.actorId)?.permissions||{};return !n.read&&!p.blocked&&!p.onlyChat&&!p.hideTheirMoments;});
    const momentsCell=unreadMoments?cell('朋友圈','moments','moments').replace('</span><span class="cell-main">','<span class="discover-dot" aria-hidden="true"></span></span><span class="cell-main">'):cell('朋友圈','moments','moments');
    return header('发现')+`<div class="content discover"><section class="section">${momentsCell}</section><section class="section">${cell('小农场','farm','farm')}${cell('功能','settings','engine-functions','','#1485e5')}</section><section class="section">${cell('扫一扫','scan','coming-scan','','#1485e5')}${cell('听一听','music','coming-listen','','#fa5151')}</section><section class="section">${cell('看一看','book','coming-news','','#f3ac32')}${cell('搜一搜','search','coming-search','','#fa5151')}</section><section class="section">${cell('附近','nearby','coming-nearby','','#1485e5')}</section><section class="section">${cell('购物','shopping','coming-shopping','','#fa5151')}${cell('游戏','games','coming-games')}</section><section class="section">${cell('小程序','miniProgram','coming-mini','','#7d7eea')}</section></div>${tabbar('discover')}`;
  }
  function renderMe() {
    const profile=state.profile||{};
    const current=activeStatus(),choice=statusChoice(current?.preset);
    return `<div class="content me-content"><div class="me-topspace"></div><div class="me-profile-block"><button class="profile-card" data-nav="profile" style="width:100%;text-align:left">${avatar(profile,64)}<span class="profile-copy"><h3>${esc(profile.name||'我')}</h3><p>微信号：${esc(profile.wechatId||'未设置')}</p></span><span class="profile-qr">${icons.qrcode}</span>${icons.chevron}</button><div class="me-status-row"><button class="me-status-button ${current?'has-status':''}" data-action="open-status" aria-label="${current?'查看我的状态':'设置状态'}">${current?icons[choice[2]]:`<span class="status-plus" aria-hidden="true">${uiIcon('plus')}</span>`}<span>${current?esc(choice[1]):'状态'}</span>${current?icons.chevron:''}</button><button class="me-status-friends" data-action="coming-friend-status" aria-label="朋友的状态"></button>${current?.description?`<span class="me-status-description">${esc(current.description)}</span>`:''}</div></div><section class="section">${cell('服务','services','services','','#07a865')}</section><section class="section">${cell('收藏','meFavorites','favorites')}${cell('朋友圈','meAlbum','my-moments')}${cell('我的人设','mePersona','role-personas')}${cell('皮肤','skin','skins','','#1485ee')}${cell('表情','smile','manage-stickers','','#f3ac32')}</section><section class="section">${cell('设置','settings','settings','','#1485e5')}</section></div>${tabbar('me')}`;
  }
  function renderStickers(){return header('表情库',{back:true})+window.PipiStickers.render(state.stickers||[]);}
  function renderContactTags(){const tag=route.name==='tag-contacts'?String(route.arg||''):null,tags=[...new Set((state.roles||[]).flatMap(r=>r.tags||[]))];return header(tag||'标签',{back:true})+`<div class="content page-content"><section class="section">${tag?(state.roles||[]).filter(r=>(r.tags||[]).includes(tag)).map(r=>`<button class="cell" data-nav="role" data-arg="${esc(r.id)}">${avatar(r,40)}<span class="cell-body cell-title">${esc(roleName(r))}</span></button>`).join(''):tags.map(t=>`<button class="cell plain-cell" data-nav="tag-contacts" data-arg="${esc(t)}"><span class="cell-body cell-title">${esc(t)}</span><span class="cell-value">${(state.roles||[]).filter(r=>(r.tags||[]).includes(t)).length}</span>${icons.chevron}</button>`).join('')}</section>${!tag&&!tags.length?'<div class="empty"><p>暂无标签</p><p>在朋友资料的「设置备注和标签」中添加。</p></div>':''}</div>`;}
  function renderRole() {
    const r=roleById(route.arg); if(!r)return header('详细资料',{back:true})+'<div class="empty">联系人不存在</div>';
    return header('',{back:true,right:iconButton('more','role-menu','资料设置')})+`<div class="content page-content"><div class="role-hero">${avatar(r,66)}<div><h3>${esc(roleName(r))}</h3>${r.remark?`<p>昵称：${esc(r.name)}</p>`:''}<p>微信号：${esc(r.wechatId||'未设置')}</p>${r.region?`<p>地区：${esc(r.region)}</p>`:''}${r.bio?`<p class="classic-friend-bio">${esc(r.bio)}</p>`:''}</div></div>${friendConfigSection()}<section class="section"><button class="cell plain-cell friend-profile-cell" data-action="friend-profile"><span class="cell-body"><span class="cell-title">朋友资料</span><span class="cell-desc">${esc([r.remark&&'备注：'+r.remark,(r.tags||[]).length&&'标签：'+r.tags.join('、')].filter(Boolean).join('　')||'未填写')}</span></span>${icons.chevron}</button></section><section class="section">${plainCell('朋友圈','contact-moments')}${plainCell('更多信息','contact-more')}</section><section class="section role-actions"><button class="cell centered-cell link-cell" data-nav="chat" data-arg="${esc(r.id)}">${icons.chat} 发消息</button><button class="cell centered-cell link-cell role-call" data-action="coming-call"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-4v12l-6-4"/></svg> 音视频通话</button></section></div>`;
  }
  function renderChatInfo(){const r=roleById(route.arg);if(!r)return header('聊天信息',{back:true});return header('聊天信息',{back:true})+`<div class="content page-content chat-info"><div class="chat-members"><button data-nav="role" data-arg="${esc(r.id)}">${avatar(r,54)}<span>${esc(roleName(r))}</span></button><button data-action="coming-group" aria-label="添加聊天成员"><span class="member-add">${assetIcon('add-outlined')}</span><span>&nbsp;</span></button></div>${friendConfigSection()}<section class="section">${plainCell('查找聊天内容','chat-search')}</section><section class="section">${toggleCell('消息免打扰','toggle-mute',!!r.muted)}${toggleCell('置顶聊天','toggle-pin',!!r.pinned)}${toggleCell('强提醒','coming-strong-alert',false)}</section><section class="section">${plainCell('设置当前聊天背景','chat-background',r.chatBackground?'自选图片':window.PipiSkins?.wallpaperName||'经典浅灰')}</section><section class="section">${plainCell('清空聊天记录','clear-conversation')}</section></div>`;}
  function renderNewFriends(){
    const rows=(state.roles||[]).map(r=>`<button class="cell new-friend-row" data-nav="role" data-arg="${esc(r.id)}">${avatar(r,44)}<span class="cell-body"><span class="cell-title">${esc(roleName(r))}</span><span class="cell-desc">${esc(r.bio||(r.wechatId?'微信号：'+r.wechatId:''))}</span></span><span class="new-friend-status">已添加</span></button>`).join('');
    return header('新的朋友',{back:true})+`<button class="search-bar new-friends-search" data-action="add-friend" aria-label="搜索微信号或手机号"><span class="search-input-wrap">${icons.search}<span>微信号/手机号</span></span></button><div class="content new-friends">${rows}<button class="cell centered-cell link-cell new-friend-create" data-action="add-role">${icons.addFriend} 创建新朋友</button></div>`;
  }
  function renderAddFriend(){
    const term=searchTerm.trim().toLowerCase(),phone= /^[+()\d\s-]+$/.test(term)?term.replace(/\D/g,''):'';
    const matches=term?(state.roles||[]).filter(r=>`${r.name||''} ${r.remark||''} ${r.wechatId||''}`.toLowerCase().includes(term)||phone&&(r.phone||'').replace(/\D/g,'').includes(phone)):[];
    const radar='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1" fill="currentColor"/><path d="M12 12 19 5"/></svg>';
    const tools=[['雷达加朋友',radar,'coming-radar','添加身边的朋友','#07c160'],['面对面建群',icons.group,'coming-group','与身边的朋友进入同一个群聊','#07c160'],['扫一扫',icons.scan,'coming-scan','扫描二维码名片添加朋友','#1485e5'],['手机联系人',icons.contacts,'coming-phone-contacts','添加通讯录中的朋友','#1485e5'],['公众号',icons.book,'coming-official','获取更多资讯和服务','#1485e5'],['企业微信联系人',icons.contacts,'coming-work-contacts','通过手机号搜索企业微信用户','#1485e5']];
    return header('添加朋友',{back:true})+`<div class="content add-friend-content"><div class="search-bar"><label class="search-input-wrap">${icons.search}<input id="list-search" type="search" placeholder="微信号/手机号" value="${esc(searchTerm)}" aria-label="搜索已有朋友的名字、微信号或手机号">${searchTerm?'<button type="button" class="search-clear" data-action="clear-list-search" aria-label="清除搜索">'+icons.close+'</button>':''}</label></div><section class="section">${plainCell('创建新朋友','add-role')}</section>${term?`<p class="section-title">已有朋友</p><section class="section">${matches.map(r=>`<button class="cell" data-nav="role" data-arg="${esc(r.id)}">${avatar(r,40)}<span class="cell-body"><span class="cell-title">${esc(roleName(r))}</span><span class="cell-desc">微信号：${esc(r.wechatId||'未设置')}</span></span></button>`).join('')||'<div class="empty">没有找到已有朋友<br>外部微信号和手机号搜索暂未开放</div>'}</section>`:`<div class="my-wechat-id">我的微信号：${esc(state.profile?.wechatId||'未设置')} <button data-action="coming-profile-qr" aria-label="我的二维码">${icons.qrcode}</button></div><section class="section">${tools.map(([title,icon,action,description,color])=>`<button class="cell add-friend-tool" data-action="${action}"><span class="cell-icon" style="color:${color}">${icon}</span><span class="cell-main"><span class="cell-body"><span class="cell-title">${title}</span><span class="cell-desc">${description}</span></span>${icons.chevron}</span></button>`).join('')}</section>`}</div>`;
  }

  function renderMemories() {
    const r=roleById(route.arg); const records=(state.memories||[]).filter(m=>m.roleId===route.arg);
    return header('共同记忆',{back:true,right:iconButton('plus','add-memory','添加记忆')})+`<div class="content page-content"><p class="page-note">与 ${esc(roleName(r))} 的明确记忆。这些内容会随该角色的对话提供给模型。</p>${records.map(m=>`<article class="memory-card"><p>${esc(m.content)}</p><div class="memory-meta"><span>${esc(shortTime(m.createdAt))}</span><span class="memory-tools"><button data-edit-memory="${esc(m.id)}">编辑</button><button data-delete-memory="${esc(m.id)}" class="danger">删除</button></span></div></article>`).join('') || `<div class="empty"><div class="empty-icon">${icons.book}</div><h3>记住那些小事</h3><p>一个纪念日、一种习惯，或你希望对方一直记得的约定。</p><button class="primary-btn" data-action="add-memory">添加一条记忆</button></div>`}</div>`;
  }
  let lastBackupAt=null;
  function renderChat(rowsOnly=false) {
    if(!rowsOnly)chatRowHTML.clear();
    const r=roleById(route.arg); if(!r) return header('聊天',{back:true})+'<div class="empty">联系人不存在，请返回通讯录。</div>';
    const paging=globalThis.window?.PipiStateSync?.client?.paging,info=paging?.info(r.id);
    const history=displayMessages(info?.endId?paging.rows(r.id):paging&&!info.loaded?(sessionWritable()?[]:messagesForRole(r.id)):messagesForRole(r.id));
    if(forceBottomRole===r.id)chatHistoryWindows.delete(r.id);
    const historyWindow=chatHistoryWindows.get(r.id);
    let limit=historyWindow?.limit||chatHistoryPageSize;
    let end=historyWindow?.endId?history.findIndex(message=>message.id===historyWindow.endId)+1:history.length;
    if(!end&&history.length){end=history.length;chatHistoryWindows.delete(r.id);}
    if(focusMessageId){
      const target=history.findIndex(message=>message.id===focusMessageId);
      if(target>=0&&(target<end-limit||target>=end)){
        // Keep a small window around a search or quote target, even in old conversations.
        limit=chatHistoryPageSize;
        end=Math.min(history.length,target+Math.floor(limit/2)+1);
        chatHistoryWindows.set(r.id,{limit,endId:end<history.length?history[end-1].id:''});
      }
    }
    const start=Math.max(0,end-limit),messages=history.slice(start,end);
    const task=paging&&chatPageTask?.roleId===r.id?chatPageTask:null;
    const older=start>0||info?.hasMore?'<button type="button" data-chat-older class="chat-history-more">查看更早消息</button>':'';
    const latest=end<history.length||info?.endId?'<button type="button" data-chat-latest class="chat-history-more">回到最新消息</button>':'';
    const prioritizeLatest=!latest&&!focusMessageId&&(!chatScrolls.has(r.id)||forceBottomRole===r.id);
    let previousDate='',previousTimestamp=0;
    const entries=[];
    const add=(key,html)=>{if(html)entries.push([key,html.replace(/^<([a-z]+)/,(_tag,tag)=>'<'+tag+' data-chat-key="'+esc(key)+'"')]);};
    if(paging&&!info.loaded&&!sessionWritable())add('page-status','<div class="system-message">本机仅保存了这段聊天的最近预览，更多记录请联网后查看。</div>');
    else if(task||paging&&!info.loaded){
      const label=task?.error?'读取失败，点击重试':task?.kind==='around'?'正在定位原消息…':'正在读取聊天记录…';
      add('page-status','<button type="button" class="chat-history-more" '+(task?.error?'data-chat-page-retry':'disabled aria-busy="true"')+'>'+label+'</button>');
    }else add('older',older);
    if(history.some(m=>m.status==='demo'))add('demo','<div class="system-message demo-notice">这里保留了用于介绍界面的示例对话，非模型生成。</div>');
    function messageRow(m,index){
      const prioritize=prioritizeLatest&&index>=messages.length-4;
      if(m.meta?.kind==='payment-receipt') return renderPaymentReceipt(m,r);
      if(m.sender==='system'){
        const kind=m.meta?.kind||'',isPat=kind==='pat',isIncomingPat=isPat&&Boolean(m.meta.author)&&m.meta.author!=='me';
        const sysClass='system-message'+(isPat?' system-message--pat'+(isIncomingPat?' is-incoming-pat':''):'')+(kind==='recalled'?' system-message--recalled':'');
        return `<div class="${sysClass}" data-message="${esc(m.id)}" ${isPat?'role="button" tabindex="0" data-bubble="'+esc(m.id)+'"':''}>${esc(m.content)}${canReeditMessage(m)?` <button class="recall-edit" data-reedit="${esc(m.id)}">重新编辑</button>`:''}</div>`;
      }
      const mine=m.sender==='user', entity=mine?state.profile:r;
      const voiceSeconds=Math.max(1,Math.round((Number(m.meta?.durationMs)||1000)/1000));
      const voiceWidth=Math.min(190,Math.max(m.meta?.expired?.kind==='voice'?132:67,67+voiceSeconds*2.2));
      let bubble=m.type==='text'?linkedMessageText(m.content):richText(m.content), imageClass='', transferClass='', paymentLabel='';
      if(m.type==='image'){
        const sticker=Boolean(m.meta?.stickerId);
        imageClass=sticker?'image-bubble sticker-bubble':'image-bubble';
        if(m.meta?.expired?.kind==='image')imageClass+=' expired-media-bubble';
        bubble=m.meta?.expired?.kind==='image'?renderExpiredImage(m.meta.thumb):safeImage(m.content)?chatImageMarkup(m,m.content,sticker?'聊天表情':'聊天图片',sticker,prioritize):'[无法显示的图片]';
      }
      if(m.type==='voice') bubble=m.meta?.expired?.kind==='voice'?`<span class="voice-message expired-voice"><span>${voiceSeconds}″</span><small>语音已过期</small></span>`:`<span class="voice-message ${mine?'voice-mine':''}">${icons.voiceBubbleWave}<span>${voiceSeconds}″</span></span>`;
      if(m.type==='forward'){transferClass='forward-card';bubble=`<span class="forward-title">聊天记录</span><span class="forward-summary">${(m.meta?.entries||[]).slice(0,3).map(entry=>`<span>${esc(entry.senderName)}：${esc(preview(entry))}</span>`).join('')}</span><span class="forward-footer">聊天记录 · ${(m.meta?.entries||[]).length} 条</span>`;}
      if(m.type==='transfer'||m.type==='redpacket') {
        const transaction = transactionById(m.meta?.transactionId);
        const packet = m.type === 'redpacket';
        const paymentName = packet ? '红包' : '转账';
        const note = transaction?.note ?? m.meta?.note;
        const blessing = note || '恭喜发财，大吉大利';
        const cents = Number(transaction?.amountCents ?? m.meta?.amountCents);
        const amount = Number.isFinite(cents) && cents > 0 ? (cents / 100).toFixed(2) : '';
        const status = transaction?.status || m.meta?.status || (transaction ? 'received' : 'unknown');
        const receiver = mine ? '对方' : '你';
        const verb = packet ? '领取' : '收款';
        let footerState, spokenState, detail;
        if (!transaction) {
          footerState = '历史记录';
          spokenState = '历史记录，详情未保留';
          detail = '旧记录已保留';
        } else if (status === 'pending') {
          footerState = '待' + verb;
          spokenState = '待' + receiver + verb;
          detail = packet ? (mine ? '等待对方打开' : '点开领取') : (mine ? '查看转账详情' : '请收款');
        } else if (status === 'returned') {
          footerState = spokenState = '已退还';
          detail = '查看退还详情';
        } else {
          footerState = packet ? '已领取' : mine ? '已被接收' : '已收款';
          spokenState = receiver + '已' + verb;
          detail = '查看' + paymentName + '详情';
        }
        const sticker = m.meta?.stickerImage || transaction?.stickerImage;
        const senderText = mine ? '你发给' + roleName(r) + '的' : roleName(r) + '发给你的';
        paymentLabel = senderText + paymentName + '，' + (amount ? amount + '元' : '金额未记录') + '，' + spokenState;
        if (packet || note) paymentLabel += packet ? '，祝福：' + blessing : '，备注：' + note;
        if (transaction) paymentLabel += '，点按查看' + paymentName + '详情';
        const stateClass = ['pending','received','returned'].includes(status) ? status : 'unknown';
        transferClass = 'message-transfer payment-card payment-' + m.type + ' payment-state-' + stateClass;
        if (status !== 'pending') transferClass += ' payment-resolved';
        if (!transaction) transferClass += ' payment-history';
        bubble = `<span class="payment-main">${packet ? redpacketCardMark : transferCardMark}
          <span class="${packet ? 'payment-packet-mark' : 'payment-crystal-mark'}" hidden aria-hidden="true"><i></i>${packet ? '' : '<i></i><i></i>'}</span>
          <span class="payment-copy"><span class="payment-title">${packet ? esc(blessing) : amount ? '¥' + amount : '转账'}</span><span class="payment-note">${esc(!packet && note ? note : detail)}</span></span>
          ${packet && safeImage(sticker) ? `<img class="redpacket-card-sticker" src="${esc(sticker)}" alt="红包表情">` : ''}
        </span><span class="payment-footer"><span>${packet ? '微信红包' : '微信转账'}</span><span class="payment-footer-state">${footerState}</span></span>`;
      }
      const chunks=null;
      const bubbles=chunks&&chunks.length>1?chunks.map(chunk=>`<div class="message-bubble" role="button" tabindex="0" data-bubble="${esc(m.id)}" aria-label="${esc(chunk.slice(0,80))}，长按或右键操作">${linkedMessageText(chunk)}</div>`).join(''):`<div class="message-bubble ${imageClass} ${transferClass}" role="button" tabindex="0" data-bubble="${esc(m.id)}" aria-label="${m.type==='image'?(m.meta?.stickerId?'表情':'图片'):m.type==='voice'?`语音消息，${voiceSeconds}秒`:m.type==='forward'?'聊天记录':paymentLabel?esc(paymentLabel):esc(String(m.content).slice(0,80))}，长按或右键操作">${bubble}</div>`;
      const attachedImage=m.type==='text'&&m.meta?.expired?.kind==='image'?`<div class="message-bubble image-bubble expired-media-bubble" role="button" tabindex="0" data-bubble="${esc(m.id)}">${renderExpiredImage(m.meta.thumb)}</div>`:m.type==='text'&&safeImage(m.meta?.image)?`<div class="message-bubble image-bubble" role="button" tabindex="0" data-bubble="${esc(m.id)}">${chatImageMarkup(m,m.meta.image,'附带的聊天图片',false,prioritize)}</div>`:'';
      return `<div class="message-row ${mine?'mine':''} ${m.meta?.expired?'message-expired':''} ${chatSelection?.ids.has(m.id)?'message-selected':''}" data-message="${esc(m.id)}">${chatSelection?`<button class="message-select" data-select-message="${esc(m.id)}" aria-label="选择消息" aria-pressed="${chatSelection.ids.has(m.id)}">${chatSelection.ids.has(m.id)?'✓':''}</button>`:''}<button class="message-avatar" data-chat-avatar="${mine?'self':'contact'}" aria-label="${mine?'我的头像':'朋友头像'}：单击查看资料，双击拍一拍">${avatar(entity,43)}</button><div class="message-body ${m.type==='voice'?'voice-body':''}" ${m.type==='voice'?`style="--voice-width:${voiceWidth}px"`:''}>${bubbles}${attachedImage}${m.type==='text'&&m.meta?.expired?.kind==='voice'?'<p class="expired-voice-note">语音已过期</p>':''}${m.type==='text'&&m.sender==='assistant'&&m.status!=='demo'&&!chatSelection&&!m.meta?.expired?speechIndicator(m.id):''}${m.meta?.quote?renderMessageQuote(m.meta.quote,r):''}${m.type==='voice'?renderVoiceTranscript(m):''}${chatSelection?`<button class="message-range" data-select-range="${esc(m.id)}">选择到这里</button>`:''}${m.status==='error'?`<button class="message-failure" data-retry="${esc(m.id)}" ${retryingMessages.has(m.id)?'disabled aria-label="正在重新发送"':'aria-label="发送失败，点击重试"'}>${retryingMessages.has(m.id)?'…':'!'}</button>`:''}</div></div>`;
    }
    const renderedIds=new Set();
    messages.forEach((m,index)=>{
      const date=new Date(m.createdAt),day=Number.isFinite(date.getTime())?`${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`:'';
      const timeLabel=day!==previousDate||date.getTime()-previousTimestamp>=300000?`<div class="message-date">${esc(shortTime(m.createdAt,true))}</div>`:'';previousDate=day;previousTimestamp=date.getTime();
      add('date:'+m.id,timeLabel);
      const transcript=transcriptViews.get(m.id),transaction=transactionById(m.meta?.transactionId);
      const sig=[m,transaction,transaction?.status,transaction?.note,transaction?.amountCents,transaction?.stickerImage,m.meta?.quote?.messageId&&messageById(m.meta.quote.messageId),
        r.name,r.remark,r.avatar,state.profile.name,state.profile.avatar,Boolean(chatSelection),chatSelection?.ids.has(m.id),
        transcript?.expanded,transcript?.phase,transcript?.error,transcript?.demo,retryingMessages.has(m.id),m.meta?.kind==='recalled'&&canReeditMessage(m),window.PipiEmoji];
      let cached=chatRowHTML.get(m.id);
      if(!cached||!sig.every((value,position)=>value===cached.sig[position])){cached={sig,html:messageRow(m,index)};chatRowHTML.set(m.id,cached);}
      renderedIds.add(m.id);add(m.id,cached.html);
    });
    for(const id of chatRowHTML.keys())if(!renderedIds.has(id))chatRowHTML.delete(id);
    if(paging&&end<history.length)add('newer','<button type="button" data-chat-newer class="chat-history-more">查看后续消息</button>');
    add('latest',latest);
    for(const pending of pendingSends.values())if(pending.roleId===r.id&&!pending.observed)add('pending:'+pending.requestId,renderPendingSend(pending));
    if(rowsOnly)return entries;
    renderChat.entries=new Map(entries);
    return header(chatSelection?`已选 ${chatSelection.ids.size} 条`:window.PipiEngine?.isTyping(r.id)?'对方正在输入…':roleName(r),{back:true,right:chatSelection?'':iconButton('more','chat-details','聊天信息')})+`<div class="chat-messages ${chatSelection?'chat-selecting':''}" id="chat-messages" ${safeImage(r.chatBackground)?`style="background-image:url('${esc(r.chatBackground)}')"`:''}>${entries.map(entry=>entry[1]).join('')}</div>${chatSelection?'':'<div class="chat-notice-slot"><button type="button" class="chat-new-messages" hidden></button></div>'}${chatSelection?renderMessageSelection():renderComposer()}`;
  }
  function patchChatRows(list){
    syncChatViewportHeight(list);
    const entries=renderChat(true),previous=renderChat.entries||new Map();
    const nodes=new Map([...list.children].map(row=>[row.dataset.chatKey||'pending:'+row.dataset.pendingId,row]));
    const reading=chatHistoryWindows.get(route.arg)?.endId||list.dataset.pinned==='false';
    const anchor=reading&&[...list.querySelectorAll('[data-message]')].find(node=>node.getBoundingClientRect().bottom>list.getBoundingClientRect().top);
    const top=anchor&&anchor.getBoundingClientRect().top;
    let cursor=list.firstElementChild,changed=false;
    for(const [key,html] of entries){
      let node=nodes.get(key);nodes.delete(key);
      if(!node||previous.get(key)!==html){
        const template=document.createElement('template');template.innerHTML=html;
        const fresh=template.content.firstElementChild;bindChat(template.content);
        if(node){if(cursor===node)cursor=fresh;node.replaceWith(fresh);list.rowObserver?.unobserve(node);list.rowVisibility?.unobserve(node);list.readingObserver?.unobserve(node);list.readingRows?.delete(node.dataset.message);}else list.insertBefore(fresh,cursor);
        node=fresh;list.rowObserver?.observe(node);changed=true;
      }
      if(node!==cursor&&node.nextElementSibling!==cursor){list.insertBefore(node,cursor);changed=true;}
      cursor=node.nextElementSibling;
    }
    for(const node of nodes.values()){list.rowObserver?.unobserve(node);list.rowVisibility?.unobserve(node);list.readingObserver?.unobserve(node);list.readingRows?.delete(node.dataset.message);node.remove();changed=true;}
    renderChat.entries=new Map(entries);
    const role=roleById(route.arg),wallpaper=safeImage(role.chatBackground)?role.chatBackground:'';
    if(list.pipiWallpaper!==wallpaper){list.pipiWallpaper=wallpaper;list.style.backgroundImage=wallpaper?'url("'+wallpaper+'")':'';changed=true;}
    const title=view.querySelector('[data-chat-title]'),label=window.PipiEngine?.isTyping(route.arg)?'对方正在输入…':roleName(role);
    if(title&&title.textContent!==label)title.textContent=label;
    const backCount=view.querySelector('.back-btn span:last-child'),unread=visibleUnreadCount(route.arg);
    if(backCount){const count=unread>99?'99+':unread?String(unread):'';if(backCount.textContent!==count)backCount.textContent=count;backCount.classList.toggle('chat-back-count',Boolean(unread));}
    if(changed){window.WaterdropChat?.decorate(view);window.PipiViewStack?.decorateView(view,route);if(speechSession)paintSpeech(speechSession.id);}
    optimizeListRows(view);
    observeChatReading(list);
    if(forceBottomRole===route.arg){list.dataset.pinned='true';forceBottomRole='';}
    if(!reading||list.dataset.pinned==='true')list.scrollTop=list.scrollHeight;
    else if(changed&&anchor){const next=list.querySelector('[data-message="'+CSS.escape(anchor.dataset.message)+'"]');if(next)list.scrollTop+=next.getBoundingClientRect().top-top;}
    if(list._vp)list._vp.top=list.scrollTop;
    paintNewChatNotice();syncReeditButtons();
  }
  function renderPaymentReceipt(message,role){
    const {transactionId,paymentType,amountCents}=message.meta;
    const packet=paymentType==='redpacket', title=packet?'已领取红包':'已收款';
    const candidate=transactionById(transactionId),transaction=candidate?.roleId===role.id?candidate:undefined;
    const interactive=transaction&&!chatSelection;
    const tag=interactive?'button':'div';
    const attributes=interactive?` type="button" data-receipt-payment="${esc(transactionId)}"`:'';
    return `<div class="payment-receipt-row" data-message="${esc(message.id)}"><${tag} class="payment-receipt"${attributes}><span class="payment-receipt-icon" aria-hidden="true">${icons.check}</span><span class="payment-receipt-copy"><strong>${title}</strong></span><strong class="payment-receipt-amount">¥${(amountCents/100).toFixed(2)}</strong></${tag}></div>`;
  }
  // Adapted from fake-world ConversationFooter/{BottomPopup,EmojiPanel,EmojiList,FloatingButtons}
  // at the GPL revision above; seven-column scrolling follows the supplied iPhone reference.
  const micMark='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="8" y="3" width="8" height="12" rx="4"/><path d="M5.5 11v2a6.5 6.5 0 0 0 13 0v-2M12 19.5V21"/></svg>';
  function emojiEntries(){return window.PipiEmoji||[];}
  let queuedEmojiRecents=[],emojiRecentTimer=0,emojiRecentsSaving=false;
  function recordEmojiUse(token){
    queuedEmojiRecents=[token,...queuedEmojiRecents.filter(value=>value!==token)].slice(0,24);
    clearTimeout(emojiRecentTimer);
    emojiRecentTimer=setTimeout(saveEmojiRecents,250);
  }
  async function saveEmojiRecents(){
    if(emojiRecentsSaving||!state||!queuedEmojiRecents.length)return;
    const epoch=authEpoch,tokens=queuedEmojiRecents;
    queuedEmojiRecents=[];
    emojiRecentsSaving=true;
    try{await act('emoji.use',{tokens});}
    catch(error){if(authEpoch===epoch)console.debug('Recent emoji sync unavailable',error.message);}
    finally{
      if(authEpoch===epoch){emojiRecentsSaving=false;if(queuedEmojiRecents.length)void saveEmojiRecents();}
    }
  }
  function renderEmojiBoard(){
    const entries=emojiEntries(),term=emojiSearch.trim().toLowerCase(),matches=entries.filter(e=>!term||(e.label+' '+e.token).toLowerCase().includes(term));
    const emojiButtons=items=>items.map(e=>'<button type="button" data-emoji="'+esc(e.token)+'" aria-label="'+esc(e.label||e.token)+'">'+emojiSprite(e)+'</button>').join('');
    const recent=[...new Set([...queuedEmojiRecents,...(state.emojiRecents||[])])].map(token=>entries.find(e=>e.token===token)).filter(Boolean).slice(0,7);
    const tabs=[['search','search','搜索表情'],['all','smile','所有表情'],['favorites','heart','收藏表情'],['selfie','','自拍表情']];
    const toolbar='<div class="emoji-toolbar" role="tablist" aria-label="表情分类">'+tabs.map(([tab,icon,label])=>'<button type="button" role="tab" aria-selected="'+(emojiTab===tab)+'" class="'+(emojiTab===tab?'active':'')+'" data-emoji-tab="'+tab+'" aria-label="'+label+'">'+(tab==='selfie'?'<img src="/vendor/fake-world/selfie-expression.png" alt="">':icons[icon])+'</button>').join('')+'</div>';
    let content='';
    if(emojiTab==='all')content=(recent.length?'<h3 class="recent-emoji-heading">最近使用</h3><div class="emoji-grid recent-emojis">'+emojiButtons(recent)+'</div>':'')+'<h3>所有表情</h3><div class="emoji-grid">'+emojiButtons(entries)+'</div>';
    if(emojiTab==='search')content='<label class="emoji-search">'+icons.search+'<input id="emoji-search" type="search" value="'+esc(emojiSearch)+'" placeholder="搜索表情" aria-label="搜索表情"></label><h3>'+(term?'搜索结果':'所有表情')+'</h3><div class="emoji-grid">'+emojiButtons(matches)+'</div>'+(!matches.length?'<p class="emoji-empty">没有找到相关表情</p>':'');
    if(emojiTab==='favorites')content='<div class="sticker-heading"><h3>表情库</h3><button type="button" data-action="manage-stickers">整理</button></div><div class="sticker-grid"><button type="button" class="add-sticker" data-action="add-sticker" aria-label="添加收藏表情">'+icons.add+'</button>'+(state.stickers||[]).filter(s=>safeImage(s.image)).map(s=>'<button type="button" data-sticker="'+esc(s.id)+'" aria-label="发送收藏表情"><img src="'+esc(s.image)+'" alt="收藏表情"></button>').join('')+'</div>'+(!(state.stickers||[]).length?'<p class="emoji-empty">添加图片到表情，点按即可发送</p>':'');
    if(emojiTab==='selfie')content='<div class="emoji-unavailable">'+icons.camera+'<p>自拍表情暂未开放</p></div>';
    return toolbar+'<section class="emoji-board"'+(emojiExpandedHeight?' style="height:'+emojiExpandedHeight+'px"':'')+' aria-label="表情面板"><div class="emoji-drag-handle" role="separator" aria-label="调整表情面板高度" aria-orientation="horizontal" tabindex="0"><span></span></div><div class="emoji-scroll">'+content+'</div>'+(['all','search'].includes(emojiTab)?'<div class="emoji-action-backdrop" aria-hidden="true"></div><div class="emoji-floating"><button type="button" data-action="emoji-delete" aria-label="删除上一个表情或文字" '+(!composeText?'disabled':'')+'>'+assetIcon('backspace')+'</button><button type="button" data-action="emoji-send" '+(!canSendComposerDraft()?'disabled':'')+'>发送</button></div>':'')+'</section>';
  }
  function renderComposeMore(){return '<button type="button" class="icon-btn classic-inline-more" data-action="toggle-panel" title="更多功能" aria-label="展开更多功能">'+icons.add+'</button>';}
  function composeTrailingMode(){
    return canSendComposerDraft()?'send':'more';
  }
  function renderComposeTrailing(){
    const mode=composeTrailingMode();
    if(mode==='more')return renderComposeMore();
    return '<button type="submit" class="classic-chat-send has-draft" aria-label="发送消息">发送</button>';
  }
  function resetChatViewportBaseline(list){
    if(!list?.isConnected||list.clientHeight<40||list.closest('.view-stack-underlay, [aria-hidden="true"]'))return;
    list._vp={height:list.clientHeight,top:list.scrollTop,kbShift:0,quoteTargetId:''};
  }
  function syncChatViewportHeight(list){
    if(!list?.isConnected||list.clientHeight<40||list.dataset.scrollReady!=='true'||list.closest('.view-stack-underlay, [aria-hidden="true"]'))return;
    if(!list._vp){resetChatViewportBaseline(list);return false;}
    const vp=list._vp,nextHeight=list.clientHeight,deltaH=vp.height-nextHeight,prevTop=vp.top;
    if(!deltaH){vp.top=list.scrollTop;return false;}
    if(list.dataset.pinned==='true'&&!chatHistoryWindows.get(route.arg)?.endId){
      list.scrollTop=list.scrollHeight;vp.kbShift=0;
    }else if(deltaH>0){
      const maxScroll=Math.max(0,list.scrollHeight-nextHeight);
      let shift=Math.min(deltaH,Math.max(0,maxScroll-prevTop));
      const target=vp.quoteTargetId&&list.querySelector('[data-message="'+CSS.escape(vp.quoteTargetId)+'"]');
      if(target){const bubble=target.querySelector('[data-bubble]')||target;shift=Math.min(shift,Math.max(0,bubble.getBoundingClientRect().top-list.getBoundingClientRect().top-12));}
      list.scrollTop=prevTop+shift;vp.kbShift+=shift;
    }else if(vp.kbShift>0){
      const back=Math.min(-deltaH,vp.kbShift);list.scrollTop=Math.max(0,prevTop-back);vp.kbShift-=back;
    }else list.scrollTop=Math.max(0,prevTop+deltaH);
    vp.height=nextHeight;vp.top=list.scrollTop;
    return true;
  }
  function captureChatLayout(){
    const list=view.querySelector('#chat-messages');
    if(route.name!=='chat'||list?.dataset.scrollReady!=='true')return null;
    syncChatViewportHeight(list);
    return {list,roleId:route.arg,top:list.scrollTop,height:list.clientHeight,bottom:list.dataset.pinned==='true'&&!chatHistoryWindows.get(route.arg)?.endId};
  }
  function restoreChatLayout(snapshot){
    if(!snapshot||!snapshot.list.isConnected||route.name!=='chat'||route.arg!==snapshot.roleId)return;
    const list=snapshot.list,resized=syncChatViewportHeight(list);
    if(resized===undefined)return;
    if(snapshot.bottom){list.scrollTop=list.scrollHeight;chatScrolls.delete(snapshot.roleId);}
    else{if(!resized&&snapshot.height===list.clientHeight)list.scrollTop=snapshot.top;chatScrolls.set(snapshot.roleId,list.scrollTop);}
    list._vp.top=list.scrollTop;
  }
  function resizeComposeInput(input){
    if(!input||input.pipiResizePending)return;
    input.pipiResizePending=true;
    requestAnimationFrame(()=>{
      input.pipiResizePending=false;
      if(!input.isConnected)return;
      const anchor=captureChatLayout(),scroll=input.scrollTop;
      input.style.height='40px';
      const height=Math.min(112,input.scrollHeight);
      input.style.height=height+'px';input.scrollTop=scroll;
      input.parentElement.classList.toggle('compose-multiline',height>44);
      const selection=getSelection();
      if(document.activeElement===input&&selection?.rangeCount&&selection.isCollapsed&&input.contains(selection.anchorNode)){
        const caret=selection.getRangeAt(0).getBoundingClientRect(),box=input.getBoundingClientRect();
        if(caret.height){if(caret.bottom>box.bottom-8)input.scrollTop+=caret.bottom-box.bottom+8;else if(caret.top<box.top+8)input.scrollTop-=box.top+8-caret.top;}
      }
      restoreChatLayout(anchor);
    });
  }
  let stopComposerDeleteHold=()=>{};
  function canSendComposerDraft(){return panel!=='voice'&&!recordingSession&&Boolean(composeText.trim()||composeImage);}
  function syncComposerControls(){
    const anchor=captureChatLayout();let changed=false;
    const trailing=view.querySelector('.compose-trailing'),mode=composeTrailingMode();
    const canSend=canSendComposerDraft();
    const remove=view.querySelector('[data-action=emoji-delete]'),emojiSend=view.querySelector('[data-action=emoji-send]');
    const emojiOwnsSend=mode==='waterdrop'&&panel==='emoji'&&Boolean(emojiSend);
    if(trailing){
      if(trailing.dataset.mode!==mode){trailing.innerHTML=renderComposeTrailing();trailing.dataset.mode=mode;bindActionButtons(trailing);changed=true;}
      const send=trailing.querySelector('[type=submit]');
      if(send){send.disabled=!canSend;send.classList.toggle('has-draft',canSend);send.hidden=emojiOwnsSend;}
      trailing.hidden=emojiOwnsSend;
    }
    if(remove)remove.disabled=!composeText||composeComposing;
    if(emojiSend)emojiSend.disabled=!canSend;
    syncDictationState();
    if(changed)resizeComposeInput(view.querySelector('#compose-text'));restoreChatLayout(anchor);
  }
  function syncComposerDraft(){
    persistChatDrafts();if(route.name==='chat')window.PipiEngine?.activity(route.arg);const input=view.querySelector('#compose-text');if(input&&!composeComposing){paintComposer(input,document.activeElement===input);resizeComposeInput(input);syncComposerControls();}else updateComposer();
  }
  function quotedMessage(id,roleId=route.arg){const m=id?state?.messages?.find(item=>item.id===id):null;return m&&m.roleId===roleId&&m.meta?.kind!=='recalled'?m:null;}
  function composeImagePreview(){
    if(processingImage&&route.name==='chat'&&processingImage.roleId===route.arg&&processingImage.epoch===authEpoch){
      return '<div class="compose-image-preview" role="status"><img src="'+esc(processingImage.url)+'" alt="选中的图片"><span>图片处理中…</span><button type="button" data-action="clear-image">取消</button></div>';
    }
    return (composeImage?'<div class="compose-image-preview"><img src="'+esc(composeImage)+'" alt="待发送的图片"><span>'+(composeStickerId?'表情已选择':'图片已选择')+'</span><button type="button" data-action="clear-image">移除</button></div>':'');
  }
  function paintImagePreview(){
    const footer=view.querySelector('.chat-composer');if(!footer)return;
    const old=footer.querySelector('.compose-image-preview'),html=composeImagePreview();
    if(old)old.remove();
    if(html){footer.querySelector('.dictation-status').insertAdjacentHTML('beforebegin',html);bindActionButtons(footer);}
  }
  function renderComposer() {
    const quote=quotedMessage(quoteId);
    const tools=[['toolImage','upload-chat-image','照片'],['toolCamera','coming-camera','拍摄'],['toolVideo','coming-video',['视频','通话']],['toolLocation','coming-location','位置'],['toolRedpacket','chat-redpacket','红包'],['mic','dictation',['语音','转文字']],['toolTransfer','chat-transfer','转账'],['toolFavorites','favorites','收藏'],['toolGift','coming-gift','礼物'],['toolContact','coming-contact-card',['个人','名片']],['toolFile','coming-file','文件'],['toolCards','coming-cards','卡券'],['toolMusic','coming-music','音乐']];
    const more=panel==='more'?'<div class="more-pages"><div class="compose-panel">'+tools.slice(morePage*8,morePage*8+8).map(([icon,action,label])=>'<button type="button" data-action="'+action+'"'+(action==='dictation'?' class="compose-dictation" aria-label="语音转文字" aria-pressed="false"':'')+'><span class="panel-icon">'+(action==='dictation'?micMark:icons[icon]||'')+'</span><span>'+(Array.isArray(label)?label.map(word=>'<span class="tool-word">'+word+'</span>').join('<wbr>'):label)+'</span></button>').join('')+'</div></div><div class="panel-dots">'+[0,1].map(i=>'<button type="button" class="'+(morePage===i?'active':'')+'" data-action="more-'+(i?'next':'prev')+'" aria-label="第'+(i+1)+'页" aria-current="'+(morePage===i?'page':'false')+'"></button>').join('')+'</div>':'';
    const textField='<div class="compose-field"><div id="compose-text" class="compose-input" '+(panel==='voice'?'hidden':'')+' contenteditable="true" role="textbox" enterkeyhint="send" aria-multiline="true" aria-disabled="false" inputmode="'+(panel==='emoji'?'none':'text')+'" aria-label="输入消息" data-placeholder="发消息…" aria-placeholder="发消息…" spellcheck="false">'+richText(composeText,true)+'</div>'+(panel==='voice'?'<button type="button" class="voice-record" data-record aria-label="按住说话；左上滑取消，右上滑转文字">按住 说话</button>':'')+'</div>';
    return '<footer class="chat-composer '+(panel==='emoji'?'emoji-open':'')+'">'+(quote?'<div class="composer-quote"><span>引用 '+esc(quote.sender==='user'?state.profile?.name:roleName(roleById(route.arg)))+'：'+esc(preview(quote))+'</span><button type="button" data-action="clear-quote" aria-label="取消引用">'+icons.close+'</button></div>':'')+composeImagePreview()+'<div class="dictation-status" role="status" aria-live="polite" hidden><span></span><div class="dictation-actions"><button type="button" data-action="finish-dictation">完成</button><button type="button" data-action="cancel-dictation">取消</button></div></div><form id="compose-form" class="compose-row classic-compose-row">'+iconButton(panel==='voice'?'keyboard':'voice','toggle-voice',panel==='voice'?'切换到键盘输入':'切换到按住说话')+textField+iconButton(panel==='emoji'?'keyboard':'smile','toggle-emoji',panel==='emoji'?'切换到键盘输入':'选择表情')+'<span class="compose-trailing" data-mode="'+composeTrailingMode()+'">'+renderComposeTrailing()+'</span></form>'+(panel==='emoji'||panel==='more'?'<div class="composer-extras">'+(panel==='emoji'?renderEmojiBoard():more)+'</div>':'')+'<input type="file" id="chat-image-file" accept="image/*" hidden><input type="file" id="sticker-file" multiple accept="image/*" hidden></footer>';
  }
  function composerPointerBusy(){return composerPointers.size>0||composerPointerSettling;}
  function resetComposerPointerState(){for(const timer of composerPointers.values())clearTimeout(timer);composerPointers.clear();composerPointerSettling=false;pointerComposerUpdatePending=false;pointerViewRefreshPending=false;if(composerPointerFrame)cancelAnimationFrame(composerPointerFrame);composerPointerFrame=0;}
  function settleComposerPointer(){
    // Keep the guard through pointerup's ensuing click. A microtask here can
    // detach the pressed node before the browser dispatches that click.
    composerPointerSettling=true;if(composerPointerFrame)return;
    const roleId=route.arg,footer=view.querySelector('.chat-composer');
    composerPointerFrame=requestAnimationFrame(()=>{
      composerPointerFrame=0;if(composerPointers.size)return;composerPointerSettling=false;
      if(route.name!=='chat'||route.arg!==roleId||footer!==view.querySelector('.chat-composer')){pointerComposerUpdatePending=false;pointerViewRefreshPending=false;return;}
      const render=pointerViewRefreshPending,compose=pointerComposerUpdatePending;pointerViewRefreshPending=false;pointerComposerUpdatePending=false;
      if(render)flushRender(true);else if(compose)updateComposer();
    });
  }
  function releaseComposerPointer(event){if(!composerPointers.has(event.pointerId))return;clearTimeout(composerPointers.get(event.pointerId));composerPointers.delete(event.pointerId);if(!composerPointers.size)settleComposerPointer();}
  document.addEventListener('pointerdown',event=>{const footer=view.querySelector('.chat-composer');if(route.name==='chat'&&footer?.contains(event.target)){const id=event.pointerId;clearTimeout(composerPointers.get(id));composerPointers.set(id,setTimeout(()=>releaseComposerPointer({pointerId:id}),5000));}},true);
  for(const type of ['pointerup','pointercancel','lostpointercapture'])document.addEventListener(type,releaseComposerPointer,true);
  document.addEventListener('click',event=>{if(!composerPointers.size&&composerPointerSettling&&view.querySelector('.chat-composer')?.contains(event.target))composerPointerSettling=false;},true);
  const releaseAllComposerPointers=()=>{if(!composerPointerBusy())return;for(const timer of composerPointers.values())clearTimeout(timer);composerPointers.clear();settleComposerPointer();};
  window.addEventListener('blur',releaseAllComposerPointers);
  document.addEventListener('visibilitychange',()=>{if(document.hidden){composeComposing=false;releaseAllComposerPointers();}});
  function patchComposer(footer){
    const template=document.createElement('template');template.innerHTML=renderComposer();
    const next=template.content.firstElementChild,form=footer.querySelector('#compose-form');
    footer.classList.toggle('emoji-open',panel==='emoji');
    const input=form.querySelector('#compose-text'),target=next.querySelector('#compose-text');
    if(input.hidden!==target.hidden)input.hidden=target.hidden;
    if(input.inputMode!==target.inputMode)input.inputMode=target.inputMode;
    if(!composeComposing&&readComposerText(input)!==composeText)paintComposer(input,document.activeElement===input);
    for(const selector of ['[data-action=toggle-voice]','[data-action=toggle-emoji]']){
      const old=form.querySelector(selector),fresh=next.querySelector(selector);
      if(old.getAttribute('aria-label')!==fresh.getAttribute('aria-label')){
        old.setAttribute('aria-label',fresh.getAttribute('aria-label'));old.innerHTML=fresh.innerHTML;
      }
    }
    for(const selector of ['.composer-quote','.compose-image-preview','.composer-extras','[data-record]']){
      const old=footer.querySelector(selector),fresh=next.querySelector(selector);
      if(!fresh){if(old&&old!==pendingKeyboardPanel?.extras)old.remove();continue;}
      const html=fresh.outerHTML;if(old&&(old.pipiMarkup||old.outerHTML)===html)continue;
      fresh.pipiMarkup=html;
      if(old)old.replaceWith(fresh);
      else if(selector==='[data-record]')input.after(fresh);
      else if(selector==='.composer-extras')form.after(fresh);
      else if(selector==='.composer-quote')footer.prepend(fresh);
      else footer.querySelector('.dictation-status').before(fresh);
    }
  }
  function updateComposer() {
    stopComposerDeleteHold();
    persistChatDrafts();
    if(composerPointerBusy()){pointerComposerUpdatePending=true;return;}
    if(recordingSession?.mode==='hold')return;
    pointerComposerUpdatePending=false;
    if(composeComposing||searchComposing){deferredComposerUpdate=true;syncComposerControls();return;}
    deferredComposerUpdate=false;
    const old=view.querySelector('.chat-composer');if(!old)return;
    const anchor=captureChatLayout();
    const active=old.contains(document.activeElement)?document.activeElement:null,wasInput=active?.id==='compose-text',wasSearch=active?.id==='emoji-search',searchCursor=active?.selectionStart;
    const previousInput=old.querySelector('#compose-text'),previousEmoji=old.querySelector('.emoji-scroll');
    if(previousInput)composerScroll.input=previousInput.scrollTop;if(previousEmoji)composerScroll.emoji=previousEmoji.scrollTop;
    if(wasInput)composerSelection=readComposerSelection(active);
    patchComposer(old);bindComposer();bindActionButtons(old);
    const from=composerPanelFrom;composerPanelFrom=null;
    if(from!==null)animateComposerPanel(from,anchor);
    globalThis.window?.PipiViewStack?.decorateView(view,route);
    const input=view.querySelector('#compose-text');if(input&&wasInput&&document.activeElement!==input){input.focus({preventScroll:true});setComposerSelection(input,composerSelection.start,composerSelection.end);}
    if(input)input.scrollTop=composerScroll.input;
    if(wasSearch){const search=view.querySelector('#emoji-search');search?.focus({preventScroll:true});search?.setSelectionRange(searchCursor,searchCursor);}
    restoreChatLayout(anchor);
  }
  function animateComposerPanel(from,anchor){
    const extras=view.querySelector('.composer-extras');
    if(!extras||reduceMotion.matches||typeof extras.animate!=='function')return;
    const height=extras.getBoundingClientRect().height;
    if(Math.abs(height-from)<1)return;
    const animation=extras.animate([{height:from+'px'},{height:height+'px'}],{duration:240,easing:'cubic-bezier(0.32,0.72,0,1)'});
    if(!anchor?.bottom)return;
    const pin=()=>{
      if(extras.isConnected&&anchor.list.isConnected){
        anchor.list.scrollTop=anchor.list.scrollHeight;
        if(animation.playState==='running')requestAnimationFrame(pin);
      }
    };
    requestAnimationFrame(pin);
  }
  let pendingKeyboardPanel=null;
  function useComposerKeyboard(input,afterInput=false){
    if(panel!=='emoji'&&panel!=='more')return;
    const touch=matchMedia('(pointer: coarse)').matches||navigator.maxTouchPoints>0;
    const extras=view.querySelector('.composer-extras');
    panel='';input.inputMode='text';syncComposerControls();
    if(touch&&extras){
      const viewport=window.visualViewport,startHeight=Math.min(innerHeight,viewport?.height||innerHeight);
      let timer,frame=0;
      const finish=()=>{
        clearTimeout(timer);cancelAnimationFrame(frame);
        viewport?.removeEventListener('resize',resized);window.removeEventListener('resize',resized);
        extras.remove();if(pendingKeyboardPanel?.extras===extras)pendingKeyboardPanel=null;
      };
      const resized=()=>{if(Math.min(innerHeight,viewport?.height||innerHeight)<startHeight-1&&!frame)frame=requestAnimationFrame(finish);};
      pendingKeyboardPanel={extras,finish};
      viewport?.addEventListener('resize',resized);window.addEventListener('resize',resized);
      timer=setTimeout(finish,140);
    }else extras?.remove();
    if(afterInput)requestAnimationFrame(()=>{if(input.isConnected)updateComposer();});else updateComposer();
  }
  function changeComposerMode(next,focusInput=false){
    pendingKeyboardPanel?.finish();
    composerPanelFrom=next==='more'||next==='emoji'?(view.querySelector('.composer-extras')?.getBoundingClientRect().height||0):null;
    const input=view.querySelector('#compose-text');if(input)composerSelection=readComposerSelection(input);
    document.activeElement?.blur();panel=next;updateComposer();
    if(focusInput){const editor=view.querySelector('#compose-text');if(editor){editor.focus({preventScroll:true});setComposerSelection(editor,composerSelection.start,composerSelection.end);editor.scrollTop=composerScroll.input;}}
  }
  function insertComposerText(text){if(composeComposing)return;const start=Math.min(composeText.length,composerSelection.start),end=Math.min(composeText.length,composerSelection.end);rememberComposerEdit();composeText=composeText.slice(0,start)+text+composeText.slice(end);composerSelection={start:start+text.length,end:start+text.length};syncComposerDraft();}
  function deleteComposerText(){
    if(composeComposing)return;
    rememberComposerEdit();
    let {start,end}=composerSelection;start=Math.min(start,composeText.length);end=Math.min(end,composeText.length);
    if(start===end&&start>0){const before=composeText.slice(0,start),token=emojiEntries().map(e=>e.token).find(t=>before.endsWith(t));if(token)start-=token.length;else {const segments=typeof Intl.Segmenter==='function'?[...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(before)]:Array.from(before).map(segment=>({segment}));start-=segments.at(-1)?.segment.length||1;}}
    composeText=composeText.slice(0,start)+composeText.slice(end);composerSelection={start,end:start};syncComposerDraft();
  }
  function scrollChat(messageId='') { const list=document.getElementById('chat-messages'); if(list) requestAnimationFrame(()=>{if(!list.isConnected||list!==view.querySelector('#chat-messages'))return;if(chatPageTask?.kind==='restore'&&chatPageTask.roleId===route.arg)return;if(messageId){const target=[...list.querySelectorAll('[data-message]')].find(el=>el.dataset.message===messageId);if(target){target.scrollIntoView({block:'center'});target.classList.add('message-found');setTimeout(()=>target.classList.remove('message-found'),1800);}focusMessageId='';}else if(forceBottomRole===route.arg){list.scrollTop=list.scrollHeight;chatScrolls.delete(route.arg);forceBottomRole='';}else list.scrollTop=chatScrolls.has(route.arg)?chatScrolls.get(route.arg):list.scrollHeight;list.dataset.scrollReady='true';list.dataset.pinned=String(!messageId&&!chatScrolls.has(route.arg));resetChatViewportBaseline(list);paintNewChatNotice();}); }
  function bindFilterInput(input,setValue,render=refresh){
    let composing=false,scheduled=false;
    const update=()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;if(composing||!input.isConnected)return;const cursor=input.selectionStart,id=input.id;setValue(input.value);render();const next=view.querySelector('#'+id);next?.focus({preventScroll:true});try{next?.setSelectionRange(cursor,cursor);}catch{}});};
    input.addEventListener('compositionstart',()=>{composing=true;searchComposing=true;});
    input.addEventListener('compositionend',()=>{composing=false;searchComposing=false;if(input.isConnected){setValue(input.value);update();flushRender();}});
    input.oninput=event=>{if(event.isComposing){composing=true;searchComposing=true;}setValue(input.value);if(!composing&&!event.isComposing)update();};
  }
  function syncContactIndex(rail){
    rail.classList.toggle('index-scrollable',rail.scrollHeight>rail.clientHeight+1);
  }
  function bindContactIndex(){
    const rail=view.querySelector('.contact-index-rail'),content=view.querySelector('.content.contacts');if(!rail||!content)return;
    syncContactIndex(rail);
    const jump=letter=>{if(letter==='top'){content.scrollTop=0;return;}const group=document.getElementById('contact-group-'+letter);if(group&&content.contains(group))content.scrollTop+=group.getBoundingClientRect().top-content.getBoundingClientRect().top;};
    rail.querySelectorAll('[data-contact-index]').forEach(button=>button.onclick=()=>jump(button.dataset.contactIndex));
    const follow=event=>{const button=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-contact-index]');if(button&&rail.contains(button))jump(button.dataset.contactIndex);};
    rail.onpointerdown=event=>{if(event.button!==0||rail.classList.contains('index-scrollable'))return;event.preventDefault();rail.setPointerCapture(event.pointerId);follow(event);};rail.onpointermove=event=>{if(rail.hasPointerCapture(event.pointerId))follow(event);};
  }
  function bindMain() {
    if(route.name==='android-keepalive')bindAndroidKeepalive();
    if(route.name==='web-notifications')bindWebNotifications();
    bindViewPresentation();
    if(route.name==='chats')bindChatFilters();
    window.WaterdropChat?.decorate(view);
    globalThis.window?.PipiViewStack?.decorateView(view,route);
    optimizeListRows(view);
    bindActionButtons(view);
    bindImageThumbnails(view);
    if (route.name === 'skins') {
      view.querySelector('.skin-picker').onchange = event => {
        if (event.target.name === 'appearance-skin') selectSkin(event.target.value);
      };
    }
    if(route.name==='status-editor')bindStatusEditor();
    view.querySelectorAll('[data-status-preset]').forEach(button=>button.onclick=()=>{statusDraft={preset:button.dataset.statusPreset,description:statusDraft?.description||''};showView('status-editor');});
    view.querySelectorAll('[data-status-history]').forEach(button=>button.onclick=()=>{const item=state.statusHistory.find(item=>item.id===button.dataset.statusHistory),choice=statusChoice(item.preset);openPage('历史状态',`<div class="status-history-detail"><h3>${icons[choice[2]]}${esc(choice[1])}</h3><p>${esc(item.description||'未填写说明')}</p><time>${esc(new Date(item.startedAt).toLocaleString('zh-CN',{hour12:false}))}</time><p>已结束</p></div>`,null);});
    view.querySelectorAll('[data-nav]').forEach(el=>el.onclick=()=>showView(el.dataset.nav,el.dataset.arg||undefined));
    view.querySelectorAll('[data-edit-memory]').forEach(el=>el.onclick=()=>editMemory(el.dataset.editMemory));
    view.querySelectorAll('[data-delete-memory]').forEach(el=>el.onclick=()=>confirmDialog('删除这条记忆？','删除后将不再向角色提供这条记忆。',()=>act('memory.delete',{id:el.dataset.deleteMemory}),'删除'));
    const search=view.querySelector('#list-search');
    if(search)bindFilterInput(search,value=>{if(route.name==='global-search')globalSearchTerm=value;else searchTerm=value;});
    const chatInput=view.querySelector('#chat-search');if(chatInput)bindFilterInput(chatInput,value=>{chatSearch=value;});
    view.querySelectorAll('[data-chat-search-filter]').forEach(el=>el.onclick=()=>{chatSearchFilter=el.dataset.chatSearchFilter;refresh({resetScroll:true});});
    const chatDate=view.querySelector('#chat-search-date');if(chatDate)chatDate.onchange=()=>{chatSearchDate=chatDate.value;refresh({resetScroll:true});};
    const clearChatDate=view.querySelector('[data-chat-search-reset]');if(clearChatDate)clearChatDate.onclick=()=>{chatSearchDate='';chatSearchFilter='all';refresh({resetScroll:true});};
    bindContactIndex();
    bindHistorySearch();
    view.querySelectorAll('[data-remove-sticker]').forEach(el=>el.onclick=()=>confirmDialog('移除这个表情？','移除后可重新添加，聊天记录中的图片不受影响。',()=>act('sticker.delete',{id:el.dataset.removeSticker}),'移除'));
    if(route.name==='storage')window.PipiStorage.bind();
    if(route.name==='account-security')window.PipiAccount.bind();
    if(route.name==='stickers'){window.PipiStickers.bind(view);const file=view.querySelector('#sticker-file');if(file)file.onchange=()=>uploadStickers([...file.files],route,authEpoch);}
  }
  function bindActionButtons(root) { root?.querySelectorAll('[data-action]').forEach(el=>{if(el.pipiActionBound)return;el.pipiActionBound=true;el.addEventListener('click',event=>{event.preventDefault(); Promise.resolve(handleAction(el.dataset.action,el)).catch(err=>toast(err.message));});}); }
  async function handleAction(action,trigger) {
    if(window.Pipi?.isLocalMode?.()&&(['moments','my-moments','contact-moments','moments-settings','role-reminders','android-keepalive','edit-role-outreach'].includes(action)||['permission-onlyChat','permission-hideMyMoments','permission-hideTheirMoments'].includes(action))){window.Pipi.blockServerOnly();return;}
    if(window.PipiStateSync?.needsMetadata?.()&&/^(?:edit-|add-role|new-role|open-status|choose-status|engine-|permission-|delete-role|restore-role)/.test(action)){
      if(!sessionWritable()){hintOfflineWrite();toast('当前为离线只读模式，联网后可编辑资料。');return;}
      const epoch=authEpoch,result=await window.PipiStateSync.ensureMetadata();if(epoch!==authEpoch)return;setState(result.state);
    }
    const r=roleById(route.arg);
    if(action.startsWith('permission-')&&r){const key=action.slice('permission-'.length);await setRoleSwitch(trigger,r,'role.save',{id:r.id,permissions:{[key]:!r.permissions?.[key]}},role=>role.permissions?.[key]);return;}
    if(action==='engine-usage'){await window.PipiUsage.open();return;}
    if(action==='engine-home'||action==='engine-functions'){window.PipiEngine.openSettings(action);return;}
    if(action==='role-stickers'||action==='role-reminders'){if(r){if(action==='role-reminders')window.PipiEngine?.invalidateJobs(r.id);showView(action,r.id);}return;}
    if(action==='connection-diagnostics'){openConnectionDiagnostics();return;}
    if(action==='activate-waterdrop')return activateWaterdrop(trigger);
    if (['skins','settings','providers','role-personas','about','backup','moments','ledger','farm','favorites','services','wallet'].includes(action)) { showView(action); return; }
    if(action==='friend-permissions'){showView(action);return;}
    if(action==='friend-profile'&&r){showView(action,r.id);return;}
    if(action.startsWith('coming-')) { if(window.ClassicEntries?.open(action,{route,state,trigger}))return;toast(({ 'coming-channels':'视频号内容暂未开放','coming-scan':'扫一扫暂未开放','coming-group':'群聊暂未开放','coming-camera':'拍摄暂未开放，可使用「照片」上传图片','coming-call':'音视频通话暂未开放','coming-more':'更多扩展暂未开放','coming-strong-alert':'强提醒暂未开放','coming-pay':'收付款暂未开放','coming-video':'视频通话暂未开放','coming-location':'位置暂未开放','coming-contact-card':'个人名片发送暂未开放','coming-file':'文件发送暂未开放','coming-cards':'卡券暂未开放','coming-music':'音乐暂未开放','coming-gift':'礼物暂未开放','coming-radar':'雷达加朋友暂未开放','coming-phone-contacts':'手机联系人暂未开放','coming-work-contacts':'企业微信联系人暂未开放' })[action] || '此功能暂未开放', true); return; }
    switch(action) {
      case 'open-status':if(activeStatus())showView('status');else{statusDraft={preset:'',description:''};showView('status-picker');}break;
      case 'edit-status':{const current=activeStatus();statusDraft={preset:current?.preset||'',description:current?.description||''};showView(current?'status-editor':'status-picker');break;}
      case 'choose-status':showView('status-picker');break;
      case 'status-history':{
        showView('status-history');
        // The server archives a status that expired since the last state update.
        if(state.profile.status&&state.profile.status.expiresAt<=Date.now()){
          const opened=route;
          return api('/api/state').then(result=>{
            if(route===opened){setState(result.state||result);refresh();}
          },error=>{if(route===opened)toast(error.message);});
        }
        break;
      }
      case 'cancel-status':statusDraft=null;leaveStatusFlow();break;
      case 'end-status':confirmDialog('结束状态？','结束后将不再展示当前状态。',async isCurrent=>{await act('status.end');if(isCurrent()){closeModal(false);await afterOverlayBack();leaveStatusFlow(true);}},'结束状态');break;
      case 'storage': showView('storage');break;
      case 'account-security': showView('account-security');break;
      case 'android-settings': if(window.PipiAndroidPage)location.href='/__android/settings';break;
      case 'android-keepalive': showView('android-keepalive');break;
      case 'back': goBack(); break;
      case 'search': searchOpen=!searchOpen; searchTerm=''; refresh(); view.querySelector('#list-search')?.focus(); break;
      case 'global-search':globalSearchTerm='';showView('global-search');break;
      case 'cancel-global-search':globalSearchTerm='';goBack();break;
      case 'clear-list-search': if(route.name==='global-search')globalSearchTerm='';else searchTerm='';refresh();view.querySelector('#list-search')?.focus();break;
      case 'clear-chat-search': chatSearch='';refresh();view.querySelector('#chat-search')?.focus();break;
      case 'new-menu': topMenu(); break;
      case 'new-friends': showView('new-friends'); break;
      case 'add-friend': showView('add-friend');break;
      case 'open-role-config': if(r) showView('role-config', r.id); break;
      case 'moments-settings': window.PipiFeatures?.manageMoments?.(); break;
      case 'my-moments':showView('moment-album');break;
      case 'wallet-bills':window.PipiFeatures?.walletBills?.();break;
      case 'contact-remark': if(r)editContactRemark(r);break;
      case 'contact-moments': showView('moments',{roleId:r?.id});break;
      case 'contact-more': if(r)showView('contact-more',r.id);break;
      case 'contact-permissions':if(r)showView('contact-permissions',r.id);break;
      case 'blacklist':showView('blacklist');break;
      case 'toggle-block':if(r){if(r.permissions?.blocked){await setRoleSwitch(trigger,r,'role.save',{id:r.id,permissions:{blocked:false}},role=>role.permissions?.blocked);}else confirmDialog('加入黑名单？','加入后停止与这位朋友收发消息及主动活动。',async()=>{await setRoleSwitch(trigger,r,'role.save',{id:r.id,permissions:{blocked:true}},role=>role.permissions?.blocked);},'加入黑名单');}break;
      case 'toggle-pin': if(r){await setRoleSwitch(trigger,r,'conversation.pin',{roleId:r.id,pinned:!r.pinned},role=>role.pinned);}break;
      case 'toggle-mute': if(r){await setRoleSwitch(trigger,r,'conversation.mute',{roleId:r.id,muted:!r.muted},role=>role.muted);}break;
      case 'toggle-star':if(r){await setRoleSwitch(trigger,r,'role.save',{id:r.id,starred:!r.starred},role=>role.starred);}break;
      case 'clear-conversation': if(r)confirmDialog('清空聊天记录？',`将删除与 ${roleName(r)} 的全部消息，保留联系人和共同记忆。未领取的红包和转账会自动退回，款项记录保留在零钱明细里。`,()=>act('conversation.clear',{roleId:r.id}),'清空');break;
      case 'delete-role': if(r)confirmDialog('删除这位联系人？','将删除聊天记录、共同记忆、TA 的朋友圈和点赞评论、农场记录及提醒。转账和红包记录保留在零钱明细里，未领取的款项会自动退回，收藏保留快照。',async isCurrent=>{await act('role.delete',{id:r.id});if(isCurrent()){closeModal(false);await afterOverlayBack();showView('contacts');}},'删除');break;
      case 'chat-search': chatSearch='';chatSearchFilter='all';chatSearchDate='';showView('chat-search',r?.id);break;
      case 'compose-moment': window.PipiFeatures?.openMomentCamera?.(); break;
      case 'add-role': editRole(); break;
      case 'edit-role': editRole(r?.id); break;
      case 'edit-role-schedule':if(r)editRoleSchedule(r);break;
      case 'edit-role-voice':if(r)editRoleVoice(r);break;
      case 'edit-role-selfie':if(r)editRoleSelfie(r);break;
      case 'edit-role-outreach':if(r)editRoleOutreach(r);break;
      case 'edit-profile': showView('profile'); break;
      case 'profile-avatar': previewProfileAvatar();break;
      case 'profile-gender':editProfileGender();break;
      case 'profile-name': editProfileField('name');break;
      case 'profile-wechatId': editProfileField('wechatId');break;
      case 'profile-region': editProfileField('region');break;
      case 'profile-bio': editProfileField('bio');break;
      case 'profile-pat':editProfileField('patText');break;
      case 'profile-more': showView('profile-more');break;
      case 'memories': if(r) showView('memories',r.id); break;
      case 'add-memory': editMemory(); break;
      case 'chat-details': if(r) showView('chat-info',r.id); break;
      case 'chat-background':if(r)editChatBackground(r);break;
      case 'forward-selected':if(chatSelection)await forwardMessages([...chatSelection.ids]);break;
      case 'delete-selected':if(chatSelection){const selected=chatSelection;confirmDialog('删除选中的消息？',`将删除 ${selected.ids.size} 条聊天记录。`,async isCurrent=>{await act('message.deleteMany',{roleId:selected.roleId,ids:[...selected.ids]});if(isCurrent()){closeModal(false);await afterOverlayBack();}if(chatSelection===selected)finishMessageSelection();},'删除');}break;
      case 'role-menu': if(r) showView('contact-settings',r.id); break;
      case 'toggle-emoji': {const opened=route,opening=panel!=='emoji';if(opening&&window.PipiStateSync?.needsMetadata?.()&&sessionWritable()){if(!await ensureInteractionMetadata()||route!==opened)break;}if(opening){emojiTab='all';emojiSearch='';emojiExpandedHeight=0;composerScroll.emoji=0;}changeComposerMode(opening?'emoji':'',!opening);break;}
      case 'toggle-panel': morePage=0;changeComposerMode(panel==='more'?'':'more');break;
      case 'toggle-voice': {if(recordingSession?.mode==='dictation'||recordingSession?.mode==='hold')stopRecording(true);const opening=panel!=='voice';changeComposerMode(opening?'voice':'',!opening);break;}
      case 'dictation': if(recordingSession?.mode==='dictation'){stopRecording(recordingSession.phase!=='recording');}else if(!recordingSession&&!dictationBusy&&!composeComposing){await startRecording('dictation');}break;
      case 'finish-dictation':if(recordingSession?.mode==='dictation'&&recordingSession.phase==='recording')stopRecording(false);break;
      case 'cancel-dictation':if(recordingSession?.mode==='dictation')stopRecording(true);break;
      case 'record': break;
      case 'more-prev': morePage=0;updateComposer();break;
      case 'more-next': morePage=1;updateComposer();break;
      case 'emoji-prev': emojiPage=0;updateComposer();break;
      case 'emoji-next': emojiPage=1;updateComposer();break;
      case 'emoji-delete':deleteComposerText();break;
      case 'emoji-send':await sendMessage(true,true);break;
      case 'manage-stickers':showView('stickers');break;
      case 'contact-tags':showView('contact-tags');break;
      case 'add-sticker': chooseComposerFiles('#sticker-file', uploadStickers); break;
      case 'clear-quote': quoteId=''; updateComposer(); break;
      case 'clear-image': ++chatImageSequence;processingImage=null;composeImage='';composeImageMeta=null;composeStickerId=''; updateComposer(); break;
      case 'upload-chat-image': chooseComposerFiles('#chat-image-file', useChatImage); break;
      case 'chat-transfer': window.PipiFeatures.transfer('transfer',r?.id,{fromChat:true}); break;
      case 'chat-redpacket': window.PipiFeatures.transfer('redpacket',r?.id,{fromChat:true}); break;
      case 'chat-pat': if(r)await patChat(r.id,'contact');break;
      case 'logout': confirmDialog('退出登录？',isLocalMode()?'本机保存的聊天副本和草稿会清除，本机聊天记录保留。':'本机保存的聊天副本和草稿会清除，服务器上的数据保留。',logout,'退出登录'); break;
      case 'download-backup': downloadBackup(); break;
      case 'restore-backup': pickBackup(); break;
    }
  }
  function chatNearBottom(list){return list.scrollHeight-list.scrollTop-list.clientHeight<=80;}
  function trackNewChatMessages(previous,next,candidates=next.messages){
    const list=view.querySelector('#chat-messages');
    if(!previous||route.name!=='chat'||list?.dataset.scrollReady!=='true')return;
    if(!chatHistoryWindows.get(route.arg)?.endId&&list.dataset.pinned==='true')return;
    const previousIds=new Set(previous.messages.map(message=>message.id));
    for(const message of candidates){
      if(message.roleId===route.arg&&message.sender!=='user'&&message.meta?.author!=='me'&&!previousIds.has(message.id))newChatMessageIds.add(message.id);
    }
    paintNewChatNotice();
  }
  function paintNewChatNotice(){
    const button=view.querySelector('.chat-new-messages');
    const list=view.querySelector('#chat-messages');
    if(button&&list){button.hidden=!(chatHistoryWindows.get(route.arg)?.endId||list.scrollHeight-list.scrollTop-list.clientHeight>360);button.textContent=newChatMessageIds.size?'↓ '+newChatMessageIds.size+' 条新消息':'↓ 回到最新消息';}
  }
  function bindComposer() {
    const form=view.querySelector('#compose-form'); if(!form)return;
    if(!view.desktopPhotoEvents){
      const chatView=view;chatView.desktopPhotoEvents=true;
      const active=()=>chatView===view&&route.name==='chat'&&!modalOpen&&matchMedia('(pointer: fine)').matches;
      chatView.addEventListener('dragover',event=>{
        if(active()&&event.dataTransfer?.types.includes('Files'))event.preventDefault();
      });
      for(const type of ['paste','drop'])chatView.addEventListener(type,event=>{
        if(!active())return;
        const data=event.clipboardData||event.dataTransfer,files=transferredImages(data);
        if(!files.length){if(type==='drop'&&data?.types.includes('Files'))event.preventDefault();return;}
        event.preventDefault();event.stopPropagation();
        if(!composeComposing&&!recordingSession)void sendDesktopImages(files,route.arg,authEpoch);
      },true);
    }
    if(!form.pipiMouseBound){
      form.pipiMouseBound=true;
      const footer=form.closest('.chat-composer'),selector='[type=submit],[data-emoji],[data-action=emoji-send],[data-action=clear-quote],[data-action=clear-image]';
      let touch=null;
      for(const eventName of ['mousedown','pointerdown'])footer?.addEventListener(eventName,event=>{
        if(document.activeElement?.id==='compose-text'&&event.target.closest(selector))event.preventDefault();
      });
      footer?.addEventListener('touchstart',event=>{
        const button=event.target.closest(selector);
        if(!button||button.disabled||document.activeElement?.id!=='compose-text'||event.touches.length!==1){touch=null;return;}
        const finger=event.changedTouches[0];
        touch={button,id:finger.identifier,x:finger.clientX,y:finger.clientY};event.preventDefault();
      },{passive:false});
      footer?.addEventListener('touchmove',event=>{
        if(!touch)return;
        for(const finger of Array.from(event.changedTouches))if(finger.identifier===touch.id&&Math.hypot(finger.clientX-touch.x,finger.clientY-touch.y)>12)touch=null;
      },{passive:true});
      footer?.addEventListener('touchcancel',()=>{touch=null;});
      footer?.addEventListener('touchend',event=>{
        if(!touch)return;
        const saved=touch;touch=null;
        const finger=Array.from(event.changedTouches).find(item=>item.identifier===saved.id);
        event.preventDefault();
        if(finger&&saved.button.isConnected&&Math.hypot(finger.clientX-saved.x,finger.clientY-saved.y)<=12)saved.button.click();
      },{passive:false});
    }
    form.querySelectorAll('button:not([type])').forEach(button=>button.type='button');
    form.onsubmit=event=>{event.preventDefault();sendMessage(false,true);};
    const input=view.querySelector('#compose-text');
    if(input&&!input.pipiBound){
      input.pipiBound=true;
      // Keep the small plain-value interface used by dictation and local checks;
      // the visible editor and Selection/Range remain the single editing surface.
      Object.defineProperties(input,{value:{get:()=>readComposerText(input),set:value=>{input.innerHTML=richText(String(value??''),true);composerSelection={start:String(value??'').length,end:String(value??'').length};if(document.activeElement===input)setComposerSelection(input,composerSelection.start,composerSelection.end);}},selectionStart:{get:()=>readComposerSelection(input).start},selectionEnd:{get:()=>readComposerSelection(input).end}});
      input.setSelectionRange=(start,end=start)=>setComposerSelection(input,start,end);
      // Empty editors already have their CSS height. Measuring them here
      // forces the newly inserted message list through layout before binding.
      if(composeText)resizeComposeInput(input);
      if(composerScroll.input)input.scrollTop=composerScroll.input;
      const rememberSelection=()=>{composerSelection=readComposerSelection(input);};
      const useKeyboard=(afterInput=false)=>useComposerKeyboard(input,afterInput);
      input.onpointerdown=()=>useKeyboard();
      input.onselect=rememberSelection;input.onkeyup=rememberSelection;input.onclick=()=>{rememberSelection();useKeyboard();};input.onblur=()=>{rememberSelection();if(composeComposing){composeComposing=false;composeText=readComposerText(input);syncComposerControls();persistChatDrafts();}};
      const acceptInput=()=>{composeText=readComposerText(input);rememberSelection();if(!composeComposing){
        const tokens=compiledEmoji(),needsEmoji=tokens.expression&&[...input.childNodes].some(node=>node.nodeType===Node.TEXT_NODE&&node.data.split(tokens.expression).some(part=>tokens.map.has(part)));
        if(needsEmoji||[...input.children].some(node=>node.tagName!=='BR'&&!node.dataset.composeToken))paintComposer(input,document.activeElement===input);
      }resizeComposeInput(input);syncComposerControls();persistChatDrafts();};
      input.oninput=event=>{if(!input.isConnected)return;if(event.isComposing)composeComposing=true;acceptInput();if(composeComposing||composeText.trim())window.PipiEngine?.activity(route.arg);else window.PipiEngine?.stopActivity?.(route.arg);useKeyboard();};
      input.addEventListener('compositionstart',()=>{rememberSelection();rememberComposerEdit();composeComposing=true;window.PipiEngine?.activity(route.arg);syncComposerControls();});
      input.addEventListener('compositionend',()=>{composeComposing=false;if(!input.isConnected)return;composeText=readComposerText(input);rememberSelection();resizeComposeInput(input);syncComposerControls();requestAnimationFrame(()=>{if(composeComposing||!input.isConnected)return;acceptInput();if(recordingSession?.transcript)applyDictationTranscript(recordingSession);if(deferredComposerUpdate){deferredComposerUpdate=false;updateComposer();}flushRender();});});
      input.onkeydown=event=>{
        if(event.isComposing||composeComposing||event.keyCode===229)return;
        const key=event.key?.toLowerCase();
        if((event.ctrlKey||event.metaKey)&&!event.altKey&&(key==='z'||key==='y')){event.preventDefault();rememberSelection();useKeyboard(true);restoreComposerEdit(key==='y'||event.shiftKey);return;}
        if(event.key==='Enter'){event.preventDefault();rememberSelection();if(event.shiftKey){useKeyboard(true);insertComposerText('\n');}else sendMessage();}
      };
      input.addEventListener('beforeinput',event=>{
        if(event.isComposing||composeComposing||!event.cancelable)return;
        rememberSelection();
        if(/^(insert|delete|history)/.test(event.inputType||''))useKeyboard(true);
        if(event.inputType==='historyUndo'||event.inputType==='historyRedo'){event.preventDefault();restoreComposerEdit(event.inputType==='historyRedo');return;}
        if(event.inputType?.startsWith('format')){event.preventDefault();return;}
        if(event.inputType==='insertParagraph'||event.inputType==='insertLineBreak'){event.preventDefault();if(event.inputType==='insertLineBreak')insertComposerText('\n');else sendMessage();return;}
        const {start,end}=composerSelection;
        if(start===end&&(event.inputType==='deleteContentBackward'||event.inputType==='deleteContentForward')){
          const backwards=event.inputType==='deleteContentBackward',token=emojiEntries().map(e=>e.token).find(t=>backwards?composeText.slice(0,start).endsWith(t):composeText.slice(end).startsWith(t));
          if(token){event.preventDefault();if(!backwards)composerSelection={start,end:end+token.length};deleteComposerText();return;}
        }
        if(/^(insert|delete)/.test(event.inputType||''))rememberComposerEdit();
      });
      input.addEventListener('paste',event=>{event.preventDefault();if(composeComposing)return;rememberSelection();useKeyboard(true);insertComposerText((event.clipboardData?.getData('text/plain')||'').replace(/\r\n?/g,'\n'));});
      input.addEventListener('drop',event=>{event.preventDefault();if(composeComposing)return;rememberSelection();useKeyboard(true);insertComposerText((event.dataTransfer?.getData('text/plain')||'').replace(/\r\n?/g,'\n'));});
      for(const type of ['copy','cut'])input.addEventListener(type,event=>{const selection=readComposerSelection(input);if(selection.start===selection.end)return;event.preventDefault();event.clipboardData?.setData('text/plain',readComposerText(input).slice(selection.start,selection.end));if(type==='cut'&&!composeComposing){composerSelection=selection;useKeyboard(true);insertComposerText('');}});
    }
    const removeEmoji=view.querySelector('[data-action=emoji-delete]');
    if(removeEmoji&&!removeEmoji.pipiBound){
      removeEmoji.pipiBound=true;
      removeEmoji.addEventListener('click',event=>{if(event.detail){event.preventDefault();event.stopImmediatePropagation();}},true);
      removeEmoji.addEventListener('pointerdown',event=>{
        if(event.button!==0||removeEmoji.disabled)return;
        event.preventDefault();stopComposerDeleteHold();
        if(input)composerSelection=readComposerSelection(input);
        const controller=new AbortController(),origin=route;let timer;
        const stop=()=>{clearTimeout(timer);controller.abort();stopComposerDeleteHold=()=>{};};stopComposerDeleteHold=stop;
        const tick=()=>{if(!removeEmoji.isConnected||removeEmoji.disabled||route!==origin||panel!=='emoji'||document.hidden){stop();return;}deleteComposerText();timer=setTimeout(tick,70);};
        deleteComposerText();timer=setTimeout(tick,450);
        for(const type of ['pointerup','pointercancel','blur'])window.addEventListener(type,stop,{signal:controller.signal});
        document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();},{signal:controller.signal});
        removeEmoji.addEventListener('pointerleave',stop,{signal:controller.signal});
        removeEmoji.addEventListener('pointermove',e=>{const box=removeEmoji.getBoundingClientRect();if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)stop();},{signal:controller.signal});
        removeEmoji.addEventListener('contextmenu',e=>e.preventDefault(),{signal:controller.signal});
      });
    }
    const emojiScroll=view.querySelector('.emoji-scroll');if(emojiScroll)emojiScroll.scrollTop=composerScroll.emoji;
    view.querySelectorAll('[data-emoji-page]').forEach(el=>el.onclick=()=>{emojiPage=Number(el.dataset.emojiPage);updateComposer();});
    view.querySelectorAll('[data-emoji]').forEach(el=>el.onclick=()=>{const token=el.dataset.emoji;insertComposerText(token);recordEmojiUse(token);});
    view.querySelectorAll('[data-emoji-tab]').forEach(el=>el.onclick=()=>{emojiTab=el.dataset.emojiTab;updateComposer();if(emojiTab==='search')view.querySelector('#emoji-search')?.focus();});
    const emojiInput=view.querySelector('#emoji-search');if(emojiInput&&!emojiInput.pipiBound){emojiInput.pipiBound=true;bindFilterInput(emojiInput,value=>{emojiSearch=value;},updateComposer);}
    view.querySelectorAll('[data-sticker]').forEach(el=>el.onclick=()=>{const sticker=state.stickers?.find(s=>s.id===el.dataset.sticker);if(sticker&&safeImage(sticker.image)){sendSticker(sticker);}});
    const stickerFile=view.querySelector('#sticker-file');if(stickerFile)stickerFile.onchange=()=>uploadStickers([...stickerFile.files],route,authEpoch);
    const drag=view.querySelector('.emoji-drag-handle');if(drag){let startY=0,height=0;const resize=delta=>{const max=Math.max(220,document.querySelector('.phone-shell').clientHeight-180);emojiExpandedHeight=Math.max(220,Math.min(max,height+delta));const anchor=captureChatLayout();view.querySelector('.emoji-board').style.height=emojiExpandedHeight+'px';restoreChatLayout(anchor);};drag.onpointerdown=e=>{startY=e.clientY;height=view.querySelector('.emoji-board').clientHeight;drag.setPointerCapture(e.pointerId);};drag.onpointermove=e=>{if(drag.hasPointerCapture(e.pointerId))resize(startY-e.clientY);};drag.onkeydown=e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();height=view.querySelector('.emoji-board').clientHeight;resize(e.key==='ArrowUp'?30:-30);}};}
    const file=view.querySelector('#chat-image-file');
    if(file)file.onchange=()=>{const files=[...file.files];file.value='';void useChatImage(files,route,authEpoch);};
    const record=view.querySelector('[data-record]');
    if(record&&!record.pipiBound){record.pipiBound=true;window.PipiVoiceHold.bind({button:record,host:view.closest('.phone-shell'),
      begin:controls=>startRecording('hold',controls),onError:error=>toast(error.message)});}
    view.querySelectorAll('.more-pages,.emoji-pages').forEach(el=>{let x=0,y=0;el.onpointerdown=e=>{x=e.clientX;y=e.clientY;};el.onpointerup=e=>{if(Math.abs(e.clientX-x)>45&&Math.abs(e.clientY-y)<40){if(el.classList.contains('more-pages'))morePage=e.clientX<x?1:0;else emojiPage=Math.max(0,Math.min(Math.ceil((window.PipiEmoji?.length||48)/24)-1,emojiPage+(e.clientX<x?1:-1)));updateComposer();}};});
    syncComposerControls();
  }
  function renderPendingSend(outgoing){return `<div class="message-row mine" data-pending-id="${esc(outgoing.requestId)}"><span>${avatar(state.profile,43)}</span><div class="message-body">${outgoing.image?`<div class="message-bubble image-bubble"><img class="message-image" src="${esc(outgoing.image)}" alt="正在发送的图片"></div>`:''}${outgoing.text?`<div class="message-bubble">${esc(outgoing.text)}</div>`:''}${outgoing.durationMs?`<div class="message-bubble">${icons.voiceBubbleWave} ${Math.ceil(outgoing.durationMs/1000)}″</div>`:''}<div class="message-label" style="text-align:right;margin-top:5px">发送中…</div></div></div>`;}
  function showPendingSend(pending){
    pendingSends.set(pending.requestId,pending);
    const list=view.querySelector('#chat-messages');
    if(route.name==='chat'&&route.arg===pending.roleId&&list){list.dataset.pinned='true';list.insertAdjacentHTML('beforeend',renderPendingSend(pending));list.scrollTop=list.scrollHeight;}
  }
  function removePendingSend(requestId){
    pendingSends.delete(requestId);
    view.querySelector('[data-pending-id="'+requestId+'"]')?.remove();
  }
  async function sendMessage(keepEmoji=false,explicit=false) {
    if(!sessionWritable()||globalThis.navigator?.onLine===false){persistChatDrafts();hintOfflineWrite();toast('消息未发送，联网后请再点发送。');return;}
    if(composeComposing){
      if(!explicit)return;
      const editor=view.querySelector('#compose-text');if(!editor)return;
      const current=readComposerText(editor);
      editor.blur();editor.focus({preventScroll:true});composeComposing=false;
      composeText=readComposerText(editor)||current;
    }
    if(!canSendComposerDraft())return;
    const r=roleById(route.arg);if(!r)return;
    const epoch=authEpoch,draft={text:composeText,image:composeImage,imageMeta:composeImageMeta,stickerId:composeStickerId,quote:quoteId},text=draft.text.trim(),image=draft.image,quote=quotedMessage(draft.quote),failed=failedSends.get(r.id);
    if(text.length>16000){toast('这条消息超出长度限制，可以分成几条发送');return;}
    // Resending an unchanged failed draft reuses its requestId, so a request that did reach the server is not stored twice.
    const requestId=failed&&failed.text===text&&failed.image===image&&failed.stickerId===draft.stickerId&&failed.quote===(quote?.id||'')&&JSON.stringify(failed.imageMeta||{})===JSON.stringify(draft.imageMeta||{})?failed.requestId:crypto.randomUUID();
    const same=item=>item.roleId===r.id&&item.text===text&&item.image===image&&item.quote===(quote?.id||'')&&item.stickerId===draft.stickerId;
    if([...pendingSends.values()].some(same)){toast('正在发送…',true);return;}
    const pending={roleId:r.id,text,image,quote:quote?.id||'',stickerId:draft.stickerId,requestId};
    const input=view.querySelector('#compose-text');
    if(input){input.textContent='';if(document.activeElement===input)setComposerSelection(input,0);}
    const restoreEmoji=keepEmoji&&panel==='emoji';
    window.PipiEngine?.resetActivity(r.id);
    composeText='';composeImage='';composeImageMeta=null;composeStickerId='';quoteId='';composerSelection={start:0,end:0};drafts.delete(r.id);composerHistories.delete(r.id);window.PipiPageState?.schedule();
    panel=restoreEmoji?'emoji':'';if(image&&view.querySelector('.compose-image-preview'))paintImagePreview();forceBottomRole=r.id;chatScrolls.delete(r.id);updateComposer();
    showPendingSend(pending);
    try {
      const uploadedImage=image?await uploadImageData(image):'';
      if(epoch!==authEpoch)return;
      pending.uploadedImage=uploadedImage;
      const result=await api('/api/chat',{roleId:r.id,text,image:uploadedImage||undefined,stickerId:draft.stickerId||undefined,quoteId:quote?.id,requestId,...(imageVariants?draft.imageMeta:{})});if(failedSends.get(r.id)?.requestId===requestId)failedSends.delete(r.id);receiveState(result.state);if(result.notice)toast(result.notice);
    } catch(err) {
      if(epoch!==authEpoch||err.stale)return;
      toast(err.message);
      failedSends.set(r.id,{text,image,imageMeta:draft.imageMeta,stickerId:draft.stickerId,quote:quote?.id||'',requestId});
      restoreFailedDraft(r.id,draft);persistChatDrafts();void window.PipiPageState?.flush();
      if(err.state)refresh();
    }finally{removePendingSend(requestId);}
  }
  // The failed text goes back in front of anything typed since; the newer input is never replaced.
  function mergeDraft(current={},failed){const text=failed.text?(current.text?failed.text+'\n'+current.text:failed.text):current.text||'',shift=text.length-(current.text||'').length;return {...current,text,image:current.image||failed.image||'',imageMeta:current.image?current.imageMeta:failed.imageMeta,stickerId:current.image?current.stickerId:failed.stickerId||'',quote:current.quote||failed.quote||'',selection:current.selection?{start:current.selection.start+shift,end:current.selection.end+shift}:undefined};}
  function restoreFailedDraft(roleId,draft,epoch=authEpoch){
    if(epoch!==authEpoch)return;
    if(route.name!=='chat'||route.arg!==roleId){drafts.set(roleId,drafts.has(roleId)?mergeDraft(drafts.get(roleId),draft):draft);window.PipiPageState?.schedule();return;}
    if(composeComposing){setTimeout(()=>restoreFailedDraft(roleId,draft,epoch),300);return;}
    if(!composeText&&!composeImage){composeText=draft.text;composeImage=draft.image;composeImageMeta=draft.imageMeta||null;composeStickerId=draft.stickerId;quoteId=draft.quote;composerSelection={start:draft.text.length,end:draft.text.length};updateComposer();return;}
    const input=view.querySelector('#compose-text');if(input&&document.activeElement===input)composerSelection=readComposerSelection(input);
    const before=[composeImage,quoteId],merged=mergeDraft({text:composeText,image:composeImage,imageMeta:composeImageMeta,stickerId:composeStickerId,quote:quoteId,selection:composerSelection},draft);
    rememberComposerEdit();composeText=merged.text;composeImage=merged.image;composeImageMeta=merged.imageMeta||null;composeStickerId=merged.stickerId;quoteId=merged.quote;composerSelection=merged.selection;syncComposerDraft();
    if(before[0]!==composeImage||before[1]!==quoteId)updateComposer();
  }
  // A sticker tapped beside a draft is sent on its own; the draft text and picture stay put.
  async function sendSticker(sticker){
    if(!sessionWritable()){hintOfflineWrite();toast('当前为离线只读模式，联网后请再次点击发送。');return;}
    if(composeComposing||recordingSession)return;
    const r=roleById(route.arg);if(!r)return;
    const key=r.id+':'+sticker.id;if(pendingStickers.has(key)){toast('正在发送…',true);return;}pendingStickers.add(key);
    window.PipiEngine?.resetActivity(r.id);forceBottomRole=r.id;chatScrolls.delete(r.id);
    const requestId=crypto.randomUUID(),pending={roleId:r.id,text:'',image:sticker.image,stickerId:sticker.id,requestId};
    showPendingSend(pending);
    try{const image=await uploadImageData(sticker.image);pending.uploadedImage=image;const result=await api('/api/chat',{roleId:r.id,text:'',image,stickerId:sticker.id,requestId});receiveState(result.state);}catch(err){toast(err.message);}finally{pendingStickers.delete(key);removePendingSend(requestId);}
  }
  async function retryMessage(messageId) {
    const message=state.messages?.find(m=>m.id===messageId);
    if(!message||retryingMessages.has(messageId))return;
    if(message.meta?.expired&&message.type!=='text'){toast('图片或语音已过期，无法重新发送。');return;}
    retryingMessages.add(messageId);
    const button=view.querySelector('[data-retry="'+CSS.escape(messageId)+'"]');
    if(button){button.disabled=true;button.textContent='…';button.setAttribute('aria-label','正在重新发送');}
    try{const result=await api('/api/chat/retry',{messageId});receiveState(result.state);}
    catch(err){
      toast(err.message);
      if(err.state){pendingRender=true;flushRender(true);}
      else if(!err.stale&&err.status!==401)await resumeStateSync();
    }finally{
      retryingMessages.delete(messageId);
      const current=view.querySelector('[data-retry="'+CSS.escape(messageId)+'"]');
      if(current){current.disabled=false;current.textContent='!';current.setAttribute('aria-label','发送失败，点击重试');}
    }
  }
  function editMemory(id) {
    const m=(state.memories||[]).find(x=>x.id===id)||{}, roleId=m.roleId||route.arg;
    openModal(id?'编辑记忆':'添加一条记忆',field('记忆内容','content',m.content,'例如：我们第一次见面是在秋天，我最喜欢热拿铁。','textarea')+'<p class="page-note" style="padding-left:0">保存后，下次聊天会将这条明确记忆提供给角色。</p>',async form=>{const content=formValues(form).content.trim();if(!content)throw new Error('写下一点想记住的事吧');await act('memory.save',{...(id?{id}:{}),roleId,content});if(form.isConnected){closeModal();refresh();}toast('记忆已保存');});
  }
  function roleMenu(r) {
    if(window.PipiStateSync?.needsMetadata?.()){
      if(!sessionWritable()){hintOfflineWrite();toast('当前为离线只读模式，联网后可编辑联系人资料。');return;}
      const epoch=authEpoch;void window.PipiStateSync.ensureMetadata().then(result=>{if(epoch!==authEpoch)return;setState(result.state);const role=roleById(r.id);if(role)roleMenu(role);}).catch(error=>{if(!error.stale)toast(error.message);});return;
    }
    actionSheet(roleName(r),[
      {label:'编辑角色资料',icon:icons.edit,run:()=>editRole(r.id)},
      {label:r.pinned?'取消置顶聊天':'置顶聊天',icon:icons.pin,run:async()=>{await act('conversation.pin',{roleId:r.id,pinned:!r.pinned});refresh();}},
      {label:r.hidden?'重新显示此聊天':'不显示此聊天',run:async()=>{await act('conversation.hide',{roleId:r.id,hidden:!r.hidden});refresh();}},
      {label:'清空聊天记录',icon:icons.trash,danger:true,run:()=>confirmDialog('清空聊天记录？',`将删除与 ${roleName(r)} 的全部消息，保留角色资料与共同记忆。未领取的红包和转账会自动退回，款项记录保留在零钱明细里。`,()=>act('conversation.clear',{roleId:r.id}),'清空记录')},
      {label:'删除联系人',danger:true,run:()=>confirmDialog('删除这位联系人？',`将删除与 ${roleName(r)} 的聊天记录、共同记忆、TA 的朋友圈和点赞评论、农场记录及提醒。转账和红包记录保留在零钱明细里，未领取的款项会自动退回，收藏保留快照。`,async isCurrent=>{await act('role.delete',{id:r.id});if(isCurrent()){closeModal(false);await afterOverlayBack();showView('contacts');}},'删除联系人')}
    ]);
  }
  function hintOfflineWrite(){if(!sessionWritable()&&!bootBlocked)void connection.probe('write');}
  function retryConnection(){
    clearTimeout(bootRetryTimer);clearTimeout(retryPaintTimer);
    bootBlocked=false;retryUntil=Date.now()+400;connection.resume();
    paintConnectionMode();
    retryPaintTimer=setTimeout(()=>{retryUntil=0;paintConnectionMode();},400);
    if(!state&&window.PipiLocalCache?.peekScope?.())return boot();
    return connection.probe('retry',{restart:true});
  }
  function paintConnectionMode(){
    const retrying=retryUntil>Date.now(),show=Boolean(state)&&!sessionWritable()&&!bootBlocked&&(localMode==='offline'||Boolean(bootProblem));
    const description=navigator.onLine===false?'当前无网络连接，已缓存的记录仍可查看':'暂时连不上你的小手机服务器，请检查服务器状态（已缓存的记录仍可查看）';
    const buttonText=retrying?'正在重试…':'重试';
    const authRetry=view.querySelector('#retry-boot');if(authRetry)authRetry.textContent=retrying?buttonText:'重新连接';
    let banner=view.querySelector('.offline-banner');
    if(show){
      if(!banner){banner=document.createElement('div');banner.className='offline-banner';banner.setAttribute('role','status');view.querySelector(':scope > .topbar')?.after(banner);}
      banner.innerHTML='<span data-local-status>'+esc(description)+'</span><button type="button" data-offline-retry>'+buttonText+'</button>';
      banner.querySelector('button').onclick=retryConnection;
    }else banner?.remove();
  }
  function scheduleConnectionRecovery({reset=false}={}){
    if(reconnectScheduling)return;
    if(sessionWritable()){reconnectStep=0;return;}
    if(!state&&!bootProblem)return;
    const info=connection.getState();
    if(bootBlocked||document.hidden){if(info.retryAt!==null)connection.pause();return;}
    if(boot.running||info.probing||info.retryAt!==null&&!reset)return;
    if(reset)reconnectStep=0;
    if(!reconnectStep)reconnectWake=lastWakeAt>0&&Date.now()-lastWakeAt<=3000;
    const delays=[5000,10000,20000,30000],base=reconnectWake&&!reconnectStep?1500:delays[Math.min(reconnectStep-(reconnectWake?1:0),delays.length-1)];
    const delay=base===1500?base:Math.round(base*(1+Math.random()*.2));
    reconnectStep++;reconnectScheduling=true;
    try{connection.resume();connection.retryLater('retry',delay);}finally{reconnectScheduling=false;}
  }
  function setConnectionMode(mode,reason=''){
    localMode=mode;connectionReason=reason;
    if(mode==='offline'){window.PipiEngine?.pause?.();window.PipiPageState?.setFeedHealthy(false);}
    paintConnectionMode();
    scheduleConnectionRecovery();
  }
  async function bindSessionCache(scope,ticket){
    try{return await window.PipiLocalCache?.bind(scope,ticket);}
    catch(error){if(error.stale)throw error;recordConnectionIssue('cache-open',error);return null;}
  }
  function handleReachable({status,data,passive,retryAfter}){
    if(boot.running||bootBlocked)return;
    const epoch=authEpoch;
    if(!passive){
      if(status===429||status>=500){showBootError(Object.assign(Error(),{status,retryAfter:data?.retryAfter||retryAfter}));return;}
      if(!data||typeof data.authenticated!=='boolean'){
        if(state||bootProblem)bootAfterReset();return;
      }
      if(!data.authenticated||data.appSessionScope!==sessionScope||!state){
        if(state&&(!data.authenticated||!data.appSessionScope||data.appSessionScope!==sessionScope))renderAuth(false);
        bootAfterReset();return;
      }
    }else if(status===401||!state||!sessionConfirmed){
      if(status!==401&&state&&!sessionConfirmed)Promise.resolve().then(()=>{if(epoch===authEpoch&&!boot.running&&!bootBlocked)void connection.probe('probe');});
      return;
    }
    Promise.resolve().then(async()=>{
      if(epoch!==authEpoch||boot.running||bootBlocked)return;
      const reconnecting=!sessionConfirmed;
      if(!sessionConfirmed){
        if(!data||data.appSessionScope!==sessionScope)return;
        await window.PipiClientProtocol?.validate(data);
        const scope=sessionScope;await bindSessionCache(scope);
        if(epoch!==authEpoch||scope!==sessionScope)return;
        lastStatus=data;configurePublicStatus(data);
        window.PipiStateSync?.configure(data,syncOptions());sessionConfirmed=true;
        window.PipiPageState?.beginSession(scope);window.PipiSkins.configure(data.appearance);
      }
      if(data?.csrfToken)csrf=data.csrfToken;
      if(reconnecting){const result=await api('/api/state');if(epoch!==authEpoch)return;receiveState(result.state||result);}
      bootProblem='';reconnectStep=0;connection.setOnline('session-confirmed');window.PipiEngine?.start();
      window.PipiPageState?.verifyNativeProtocol?.();paintConnectionMode();
      await resumeStateSync();
    }).catch(error=>{if(epoch===authEpoch&&!error.stale&&error.name!=='AbortError')showBootError(error);});
  }
  function showBootError(error){
    const status=error.status,network=['NETWORK_TIMEOUT','BOOT_TIMEOUT','NETWORK_ERROR'].includes(error.code)||error.name==='AbortError';
    bootBlocked=error.code==='CLIENT_PROTOCOL';
    const seconds=Math.max(1,Number(error.retryAfter)||15);
    const message=bootBlocked?'版本需要更新':status===429?'请求过多，'+seconds+' 秒后自动重试':status>=500?'服务器异常（HTTP '+status+'）':network?(navigator.onLine===false?'手机无网络':'服务器无响应'):'连接未完成，请重试';
    if(!state)renderAuth(false,message);else window.PipiPageState?.ready();
    bootProblem=message;bootBlocked=error.code==='CLIENT_PROTOCOL';
    if(state)sessionConfirmed=false;
    recordConnectionIssue('boot-error',error);
    if(bootBlocked)connection.pause();
    else{connection.resume();if(status===429)connection.retryLater('rate-limit',seconds*1000);else scheduleConnectionRecovery();}
    paintConnectionMode();
  }
  function clearSessionMemory({preserveCache=false}={}){
    nativePickedImage=null;lastBackupAt=null;
    bootBlocked=false;bootProblem='';reconnectStep=0;connection.stop();clearTimeout(bootRetryTimer);
    sessionConfirmed=false;sessionScope='';localUiRestored=false;localMode='checking';
    window.PipiStateSync?.reset();viewStack.reset();
    window.PipiPageState?.clearSession({preserveCache});if(!preserveCache)void clearMedia();
    if(recordingSession)stopRecording(true);resetComposerPointerState();
    for(const timer of pressTimers)clearTimeout(timer);pressTimers.clear();clearTimeout(previewWarmupTimer);clearTimeout(renderTimer);clearTimeout(statusExpiryTimer);
    composeComposing=false;searchComposing=false;dictationBusy=false;deferredComposerUpdate=false;processingImage=null;chatImageSequence++;stickerUploadEpoch=-1;pendingRender=false;
    window.PipiFeatures?.reset?.();window.PipiPersonas?.reset?.();window.PipiLife?.reset?.();
    drafts.clear();chatScrolls.clear();androidReadings.clear();deferredReadings.clear();chatHistoryWindows.clear();chatRowHTML.clear();renderChat.entries=null;chatsPreviewMetrics=null;
    composerHistories.clear();composerPointers.clear();failedSends.clear();pendingSends.clear();pendingStickers.clear();retryingMessages.clear();newChatMessageIds.clear();optimisticEdits.clear();
    avatarSources.clear();avatarKeys.clear();profileAvatarImages.clear();previewWarmups.clear();chatImageSizes.clear();chatPreviewStatus.clear();transcriptViews.clear();forwardDetails.clear();
    thumbnailAttempts.clear();thumbnailQueue.length=0;readRequests.clear();patRequests.clear();cancelAvatarTaps();
    composeText='';composeImage='';composeImageMeta=null;composeStickerId='';quoteId='';panel='';composerSelection={start:0,end:0};composerScroll={input:0,emoji:0};
    chatsReturn=0;contactsReturn=null;rootTabScrolls.clear();chatPageTask=null;chatJump=null;chatSelection=null;chatSearch='';globalSearchTerm='';if(!preserveCache){navStack.length=0;route={name:initialView,arg:null};}
    closeModal(false,true);overlay.replaceChildren();modalOpen=false;modalSaveInProgress=false;avatarDraft='';statusDraft=null;statusSaving=false;
    queuedView=null;queuedBack=false;queuedNestedDepth=0;overlayCloseQueued=false;overlayBackPending=false;clearTimeout(overlayBackTimer);overlayBackTimer=0;
    for(const list of view.querySelectorAll('#chat-messages,.content')){list.readingObserver?.disconnect();list.rowVisibility?.disconnect();list.rowObserver?.disconnect();list.rowMutations?.disconnect();}
    view.replaceChildren();delete view.dataset.chatRole;delete view.dataset.pageKey;
    try{sessionStorage.removeItem(chatDraftKey);sessionStorage.removeItem(browserPositionKey);}catch(error){console.warn('旧页面恢复信息清理失败',error);}
    history.replaceState({pipi:true,route:{...route},stack:[]},'');
  }
  async function logout(){
    const token=csrf,originalScope=sessionScope;
    localStorage.setItem(logoutPendingKey,originalScope);
    renderAuth(false,'本机内容已清除，正在向服务器退出登录…');
    try{
      await api('/api/logout',{},'POST',true,{headers:{'Content-Type':'application/json','X-CSRF-Token':token}});
      if(localStorage.getItem(logoutPendingKey)===originalScope)localStorage.removeItem(logoutPendingKey);renderAuth(false);
    }catch(error){if(error.status===403||error.code==='SESSION_CHANGED'){await boot();return;}renderAuth(false,'本机内容已清除；服务器注销尚未完成。请联网后点“重新连接”重试。');}
  }
  async function reconcilePendingLogout(status){
    const originalScope=localStorage.getItem(logoutPendingKey);if(!originalScope)return status;
    const clear=()=>{if(localStorage.getItem(logoutPendingKey)===originalScope)localStorage.removeItem(logoutPendingKey);};
    if(!status.authenticated||status.appSessionScope!==originalScope){clear();return status;}
    try{
      await api('/api/logout',{},'POST',true,{headers:{'Content-Type':'application/json','X-CSRF-Token':status.csrfToken}});
      clear();return {...status,authenticated:false};
    }catch(error){
      if(error.status!==403&&error.code!=='SESSION_CHANGED')throw error;
      const current=await api('/api/status',undefined,'GET',true);
      if(!current.authenticated||current.appSessionScope!==originalScope)clear();
      else throw error;
      return current;
    }
  }
  function renderAuth(setup, connectionError = '') {
    authEpoch++;
    const preserveCache=Boolean(connectionError)&&!localStorage.getItem(logoutPendingKey);
    authSetup=setup;csrf='';state=null;
    viewStack.reset();
    clearSessionMemory({preserveCache});
    window.PipiChatNotice?.clear();
    if(!preserveCache)window.PipiSkins.configure(null);
    window.PipiHistorySearch.reset();
    stopSpeech();window.PipiEngine?.stop();
    window.PipiAccount?.reset();window.PipiStorage?.reset();
    profileAvatarImages.clear();previewWarmups.clear();chatImageSizes.clear();chatPreviewStatus.clear();
    chatHistoryWindows.clear();chatPageTask=null;chatJump=null;
    clearTimeout(emojiRecentTimer);queuedEmojiRecents=[];emojiRecentsSaving=false;
    systemFilePicker?.remove();systemFilePicker=null;
    view.dataset.route='auth';
    const footer=(setup
      ? '<div>一个账号 · 一部独立小手机</div><div>请保存好密码，当前版本不提供邮箱找回</div>'
      : isLocalMode()?'<div>你的数据保存在本机手机</div><div>密码仅用于访问这部小手机</div>':'<div>你的数据保存在当前服务器</div><div>密码仅用于访问这部小手机</div>')
      + '<div>屁屁机为开源 · 非售卖小手机</div>';
    view.innerHTML=`<div class="auth-content${setup?' is-setup':''}"><div class="auth-logo">${icons.chat}</div><h1${setup?' tabindex="-1"':''}>屁屁机</h1>${setup?'':'<p class="auth-subtitle">熟悉的人和日常，都在这里等你。</p>'}${connectionError?`<div class="inline-note">${esc(connectionError)}</div><button class="primary-btn weui-btn weui-btn_primary" id="retry-boot">重新连接</button>`:`<form id="auth-form">${setup?field('你的名字','displayName','','怎么称呼你'):''}${field(setup?'设置访问密码':'访问密码','password','',setup?'至少 8 个字符':'请输入访问密码','password')}${setup?field('再次输入密码','confirmPassword','','再输入一次','password')+(setupTokenRequired?field('设置令牌','setupToken','','请输入服务器提供的设置令牌','password'):''):''}<div class="auth-error" role="alert"></div><button type="submit" class="primary-btn weui-btn weui-btn_primary">${setup?'开启我的小手机':'进入小手机'}</button></form>`}<footer class="auth-bottom">${footer}</footer></div>`;
    view.querySelector('#retry-boot')?.addEventListener('click',retryConnection);
    const form=view.querySelector('#auth-form');if(!form)return;
    const syncPassword=()=>form.classList.toggle('has-password',Boolean(form.elements.password.value));
    form.addEventListener('input',syncPassword);syncPassword();
    form.querySelector('[name=password]').autocomplete=setup?'new-password':'current-password';if(setup&&setupTokenRequired)form.querySelector('[name=setupToken]').required=true;
    let retryUntil=0;
    const updateRetry=()=>{
      if(!form.isConnected)return;
      const remaining=Math.max(0,Math.ceil((retryUntil-Date.now())/1000)),button=form.querySelector('[type=submit]');
      button.disabled=remaining>0;button.textContent=remaining?`${remaining} 秒后重试`:setup?'开启我的小手机':'进入小手机';
      if(remaining){form.querySelector('.auth-error').textContent=`请求过多，请 ${remaining} 秒后重试`;setTimeout(updateRetry,1000);}
      else if(retryUntil)form.querySelector('.auth-error').textContent='现在可以重新输入密码';
    };
    form.onsubmit=async event=>{
      event.preventDefault();const values=formValues(form),button=form.querySelector('[type=submit]'),error=form.querySelector('.auth-error');if(button.disabled)return;
      if(!values.password||(setup&&values.password.length<8)){error.textContent=setup?'请设置至少 8 个字符的密码':'请输入访问密码';return;}
      if(setup&&values.password!==values.confirmPassword){error.textContent='两次输入的密码不一致';return;}
      retryUntil=0;
      button.disabled=true;error.textContent='';button.textContent='正在进入…';
      try{
        const result=await api(setup?'/api/setup':'/api/login',{password:values.password,...(setup?{displayName:values.displayName,setupToken:values.setupToken}:{})});
        const status={...lastStatus,authenticated:true,appSessionScope:result.appSessionScope,appearance:result.appearance};
        await window.PipiClientProtocol?.validate(status);configurePublicStatus(status);
        await whenLocalCleared();
        await bindSessionCache(result.appSessionScope);
        sessionScope=result.appSessionScope||'';sessionConfirmed=true;connection.resume();connection.setOnline('login');
        window.PipiStateSync?.configure(status,syncOptions());window.PipiPageState?.beginSession(sessionScope);window.PipiSkins.configure(result.appearance);
        setState(result.state);if(!state){const next=await api('/api/state');setState(next.state||next);}restoreChatDrafts();showView(initialView);window.PipiPageState?.ready();
      }
      catch(err){error.textContent=err.message;if(err.retryAfter)retryUntil=Date.now()+err.retryAfter*1000;}
      finally{updateRetry();}
    };
    if(setup)window.PipiFirstUseNotice?.show(view);
  }
  function configurePublicStatus(status){
    lastStatus=status;window.__pipiLocalMode=status.localMode===true;
    lastBackupAt=status.lastBackupAt??null;
    sourceUrl=status.sourceUrl;binaryMedia=status.binaryMedia===true;configureMediaLimits(status);imageVariants=binaryMedia&&status.imageVariants===true;mediaThumbnails=binaryMedia&&status.mediaThumbnails===true;storageMaintenance=status.storageMaintenance===true;streamingBackup=status.streamingBackup===true;accountSecurity=status.accountSecurity===true;setupTokenRequired=status.setupTokenRequired===true;momentExclusions=status.momentExclusions===true;
    window.PipiMessageLimit?.configure(status.messageLimit);rolePanelAvailable=status.rolePanel===true;globalThis.__pipiVersion=status.version;globalThis.__pipiUpdatesEnabled=status.softwareUpdates===true;window.PipiHistorySearch.configure(status);
  }
  async function requestSync(path,options){
    if(!sessionScope||!lastStatus?.scopedStartupSync||!/^\/api\/sync(?:\?|$)/.test(path))return api(path,undefined,'GET',true,options);
    const scope=sessionScope,epoch=authEpoch;
    if(path==='/api/sync'&&options.headers?.['X-Pipi-Message-Coverage']==='pages'){
      const first=await window.PipiLocalCache?.takeStartupSync?.(scope,options.signal);
      if(first&&epoch===authEpoch&&!options.signal.aborted)return first;
    }
    try{return await api(path,undefined,'GET',true,{...options,headers:{...options.headers,'X-Pipi-For-Session':scope}});}
    catch(error){
      if(error.code==='SESSION_CHANGED'&&epoch===authEpoch){renderAuth(false);bootAfterReset();}
      throw error;
    }
  }
  const syncOptions=()=>({request:requestSync,getEpoch:()=>authEpoch});
  async function restoreLocalSession(epoch,gate){
    const cache=window.PipiLocalCache;if(!cache)return false;
    const scope=cache.peekScope?.(),nativeScope=document.querySelector('meta[name="pipi-offline-scope"]'),media=scope&&(!nativeScope||nativeScope.content===scope)?Promise.resolve(bindMedia(scope)):Promise.resolve();
    const stored=await cache.preload();
    performance.mark?.('pipi:checkpoint-read');
    if(!stored?.checkpoint||epoch!==authEpoch||gate.cancelled||state||localStorage.getItem(logoutPendingKey)||gate.scope&&gate.scope!==stored.scope)return false;
    if(nativeScope&&nativeScope.content!==stored.scope)return false;
    await media;
    if(epoch!==authEpoch||gate.cancelled||state||gate.scope&&gate.scope!==stored.scope)return false;
    if(scope!==stored.scope)await bindMedia(stored.scope);
    const restored=window.PipiStateSync?.restoreCached(stored.checkpoint,syncOptions());
    if(!restored)return false;
    sessionScope=stored.scope;sessionConfirmed=false;localMode='checking';
    window.PipiPageState?.hydrate(stored.scope,stored.ui);window.PipiPageState?.beginSession(stored.scope,{cached:true});
    await window.PipiSkins.restoreCached?.(stored.ui?.skin);
    if(epoch!==authEpoch||gate.cancelled)return false;
    performance.mark?.('pipi:cached-skin-ready');
    setState(restored);await restoreBrowserPage();localUiRestored=true;paintConnectionMode();
    performance.mark?.('pipi:cached-view-ready');
    return true;
  }
  async function boot() {
    if(boot.running)return boot.running;
    const epoch=authEpoch,attemptId=++bootAttemptId,gate={scope:'',controller:new AbortController(),cancelled:false};
    connection.resume();clearTimeout(bootRetryTimer);bootBlocked=false;
    let timer;
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{
      if(epoch!==authEpoch||attemptId!==bootAttemptId){reject(Object.assign(Error('会话已变化'),{stale:true}));return;}
      gate.cancelled=true;gate.controller.abort();window.PipiNetwork?.abortSync?.();
      reject(Object.assign(Error('启动连接超时'),{code:'BOOT_TIMEOUT'}));
    },30000);});
    const task=Promise.race([startSession(epoch,gate),deadline]).catch(error=>{
      if(!gate.cancelled&&epoch!==authEpoch)return;
      if(error.stale){renderAuth(false);return;}
      showBootError(error);
    }).finally(()=>{clearTimeout(timer);if(boot.running===task){boot.running=null;if(bootProblem)scheduleConnectionRecovery();}});
    boot.running=task;return task;
  }
  async function startSession(epoch,gate){
    const ticket=window.PipiLocalCache?.ticket?.();
    if(!performance.getEntriesByName('pipi:local-cache-start').length)performance.mark('pipi:local-cache-start');
    const local=!state&&!localStorage.getItem(logoutPendingKey)?restoreLocalSession(epoch,gate).catch(error=>{console.warn('本机聊天副本无法读取',error);return false;}):Promise.resolve(false);
    const remote=api('/api/status',undefined,'GET',true,{signal:gate.controller.signal});
    let status;
    try{status=await remote;}catch(error){await local;throw error;}
      if(epoch!==authEpoch||gate.cancelled)return;
      gate.scope=status.appSessionScope||'';
      configurePublicStatus(status);lastStatus=status;restoreLocalModeNavigation();
      if(!status.authenticated){localStorage.removeItem(logoutPendingKey);renderAuth(status.setupRequired);return;}
      status=await reconcilePendingLogout(status);
      if(epoch!==authEpoch||gate.cancelled)return;
      if(!status.authenticated){renderAuth(status.setupRequired);return;}
      gate.scope=status.appSessionScope||'';lastStatus=status;configurePublicStatus(status);
      if(sessionScope&&sessionScope!==status.appSessionScope){renderAuth(false);return void bootAfterReset();}
      await window.PipiClientProtocol?.validate(status);
      await local;
      if(epoch!==authEpoch||gate.cancelled)return;
      if(sessionScope&&sessionScope!==status.appSessionScope){renderAuth(false);return void bootAfterReset();}
      const ui=await bindSessionCache(status.appSessionScope,ticket);
      if(epoch!==authEpoch||gate.cancelled)return;
      window.PipiStateSync?.configure(status,syncOptions());
      sessionScope=status.appSessionScope||'';sessionConfirmed=true;bootProblem='';connection.setOnline('session-confirmed');
      if(!localUiRestored&&ui?.ui){
        window.PipiPageState?.hydrate(sessionScope,ui.ui);
        if(ui.scope===sessionScope&&ui.checkpoint&&(ui.ui.skin?.id!=='waterdrop'||status.appearance?.waterdropActivated)){
          await window.PipiSkins.restoreCached?.(ui.ui.skin);
          if(epoch!==authEpoch||gate.cancelled)return;
        }
      }
      window.PipiPageState?.beginSession(sessionScope);window.PipiSkins.configure(status.appearance);
      let result;
      try{result=await api('/api/state');}catch(error){if(epoch===authEpoch&&!gate.cancelled&&state)sessionConfirmed=false;throw error;}
      if(epoch!==authEpoch||gate.cancelled)return;setState(result.state||result);
      if(localUiRestored){
        refresh();
        if(route.name==='chat'&&deferredReadings.has(route.arg)){const reading=deferredReadings.get(route.arg);await requestChatPage('restore',route.arg,reading.anchor,reading);}
        else if(route.name==='chat'&&window.PipiStateSync?.client?.paging&&chatPageNeedsLoad(window.PipiStateSync.client.paging,route.arg))await activateChatPages();
        window.PipiPageState?.ready();
      }else{await restoreBrowserPage();localUiRestored=true;}
      paintConnectionMode();
  }
  function bootAfterReset(){clearTimeout(bootRetryTimer);bootRetryTimer=setTimeout(boot,Math.max(0,retryUntil-Date.now()));}
  function editableFormState(form){
    const fields=[...form.elements].filter(field=>field.name&&!field.readOnly&&!['search','submit','button','file'].includes(field.type));
    const values=fields.map(field=>[field.name,field.type==='checkbox'||field.type==='radio'?field.checked:field.value]);
    const images=[...form.querySelectorAll('.avatar-picker img,.image-preview img,[data-remove-image]')].map(node=>node.getAttribute('src')||node.dataset.removeImage);
    return JSON.stringify([values,images]);
  }
  function openIncomingChat(roleId,options={}) {
    if(!roleById(roleId))return false;
    if(modalSaveInProgress||overlay.querySelector('.modal-form .modal-body[inert],[aria-busy=true]')||view.querySelector('.inline-provider-fields:disabled,form[inert],[aria-busy=true]')){toast('正在保存，请完成后再打开消息');return false;}
    if(recordingSession||dictationBusy){toast('请先完成或取消录音，再打开消息');return false;}
    const root=modalOpen?overlay:view,forms=[...root.querySelectorAll('form')].filter(form=>form.id!=='compose-form');
    if(forms.some(form=>form.dataset.leavePolicy==='block')){toast('请完成当前操作后再打开消息');return false;}
    const editedWorkbench=route.name==='role-config'&&window.PipiLife?.hasUnsavedDraft?.(route.arg);
    const editedModels=route.name==='providers'&&window.PipiModels?.hasUnsavedDraft?.();
    const editedForm=forms.some(form=>{
      if((form.dataset.leavePolicy||(form.dataset.paymentForm?'discard':'confirm'))==='discard')return false;
      if(form.hasUnsavedDraft?.())return true;
      if(!form.querySelector('[type=submit]'))return false;
      if(form.initialEditState!==undefined)return editableFormState(form)!==form.initialEditState;
      return [...form.elements].some(field=>{
        if(!field.name||field.disabled||field.readOnly||field.type==='search')return false;
        if(field.type==='checkbox'||field.type==='radio')return field.checked!==field.defaultChecked;
        if(field.tagName==='SELECT'){
          const defaults=[...field.options].filter(option=>option.defaultSelected);
          if(!defaults.length&&!field.multiple)return field.selectedIndex!==0;
          return [...field.options].some(option=>option.selected!==option.defaultSelected);
        }
        return typeof field.defaultValue==='string'&&field.value!==field.defaultValue;
      });
    });
    if(editedWorkbench||editedModels||editedForm){
      const epoch=authEpoch,opened=route;
      confirmDialog('有未保存的修改','放弃当前修改并查看消息？',async isCurrent=>{
        if(epoch!==authEpoch||!isCurrent())return;
        closeModal(false);await afterOverlayBack();
        if(epoch===authEpoch&&route===opened&&roleById(roleId)){if(editedWorkbench)window.PipiLife?.discardDraft?.(opened.arg);if(editedModels)window.PipiModels?.reset?.();view.dataset.keepAliveDirty='true';enterIncomingChat(roleId,options);}
      },'放弃并查看消息',{destructive:false,cancelLabel:'继续编辑'});
      return true;
    }
    for(const form of forms)if(form.dataset.paymentForm)form.savePaymentDraft?.();
    enterIncomingChat(roleId,options);return true;
  }
  function enterIncomingChat(roleId,{cold=false}={}){
    overlayStack.prepareNavigation();
    if(cold){navStack.length=0;showView('chats',undefined,false,true);}
    const replace=route.name==='chat';
    showView('chat',roleId,false,replace);
  }
  window.PipiChatNotice?.connect({
    visibleChat:roleId=>route.name==='chat'&&route.arg===roleId&&!modalOpen&&!childDialog,
    openChat:openIncomingChat,
    api,
    isSessionWritable:()=>sessionConfirmed&&sessionWritable(),
    isLocalMode
  });
  const {
    previewWarmups, readBlobData, mediaLimits, configureMediaLimits, uploadMedia,
    uploadImageData, uploadImage, uploadProfileImage, imageThumbnail, bindImageThumbnails,
    chatImageMarkup, scheduleChatPreviewWarmup, bindChatThumbnails, chooseComposerFiles, useChatImage,
    transferredImages, sendDesktopImages, syncExpiredMedia, lightbox, readImage,
    supportsWebpEncode, encodeCanvas, decodeImageSource, sniffImageMime, detectAnimatedImage,
    profileImageAccept, readProfileImage, uploadStickers
  } = window.PipiAppModules.mediaUpload({
    overlay, icons, sessionWritable, forwardDetails, thumbnailAttempts,
    thumbnailQueue, chatImageSizes, chatPreviewStatus, esc, safeImage,
    readComposerSelection, roleName, avatar, toast, setState,
    receiveState, api, apiRaw, act, trackModalHistory,
    closeModal, openNestedPage, captureModalParent, mountModalParent, restoreModalParent,
    formValues, reduceMotion, refresh, persistChatDrafts, paintImagePreview,
    updateComposer, forwardMessages: (...args) => forwardMessages(...args), chatNearBottom, syncChatViewportHeight, showPendingSend, removePendingSend,
    sendMessage, stopSpeech: (...args) => stopSpeech(...args), hintOfflineWrite, scheduleViewport,
    get view() { return view; },
    get state() { return state; },
    get authEpoch() { return authEpoch; },
    get route() { return route; },
    get modalOpen() { return modalOpen; }, set modalOpen(value) { modalOpen = value; },
    get sessionScope() { return sessionScope; },
    get binaryMedia() { return binaryMedia; },
    get imageVariants() { return imageVariants; },
    get mediaThumbnails() { return mediaThumbnails; },
    get composeText() { return composeText; },
    get composeImage() { return composeImage; }, set composeImage(value) { composeImage = value; },
    get composeImageMeta() { return composeImageMeta; }, set composeImageMeta(value) { composeImageMeta = value; },
    get composeStickerId() { return composeStickerId; }, set composeStickerId(value) { composeStickerId = value; },
    get panel() { return panel; }, set panel(value) { panel = value; },
    get modalReturnFocus() { return modalReturnFocus; }, set modalReturnFocus(value) { modalReturnFocus = value; },
    get speechSession() { return speechSession; },
    get syncImageViewer() { return syncImageViewer; }, set syncImageViewer(value) { syncImageViewer = value; },
    get composerSelection() { return composerSelection; }, set composerSelection(value) { composerSelection = value; },
    get chatImageSequence() { return chatImageSequence; }, set chatImageSequence(value) { chatImageSequence = value; },
    get processingImage() { return processingImage; }, set processingImage(value) { processingImage = value; },
    get systemFilePicker() { return systemFilePicker; }, set systemFilePicker(value) { systemFilePicker = value; },
    get stickerUploadEpoch() { return stickerUploadEpoch; }, set stickerUploadEpoch(value) { stickerUploadEpoch = value; },
    get modalCloseCallback() { return modalCloseCallback; }, set modalCloseCallback(value) { modalCloseCallback = value; },
    get previewWarmupTimer() { return previewWarmupTimer; }, set previewWarmupTimer(value) { previewWarmupTimer = value; },
    get nativePickedImage() { return nativePickedImage; }, set nativePickedImage(value) { nativePickedImage = value; }
  });
  const {
    speechIndicator, renderVoiceTranscript, transcribeMessage, paintSpeech, stopSpeech,
    startSpeechAudio, speakMessage, playAudio, syncDictationState, applyDictationTranscript,
    startRecording, stopRecording
  } = window.PipiAppModules.voiceSession({
    overlay, icons, sessionWritable, transcriptViews, afterOverlayBack,
    esc, safeAudio, readComposerSelection, toast, setState,
    receiveState, api, displayMessages, trackModalHistory, closeModal,
    syncOverlayState, refresh, captureChatLayout, restoreChatLayout, syncComposerControls,
    quotedMessage, insertComposerText, showPendingSend, removePendingSend, hintOfflineWrite,
    uploadMedia,
    get view() { return view; },
    get state() { return state; },
    get authEpoch() { return authEpoch; },
    get route() { return route; },
    get modalOpen() { return modalOpen; }, set modalOpen(value) { modalOpen = value; },
    get composeText() { return composeText; },
    get composeImage() { return composeImage; },
    get quoteId() { return quoteId; }, set quoteId(value) { quoteId = value; },
    get pendingRender() { return pendingRender; },
    get modalReturnFocus() { return modalReturnFocus; }, set modalReturnFocus(value) { modalReturnFocus = value; },
    get recordingSession() { return recordingSession; }, set recordingSession(value) { recordingSession = value; },
    get dictationBusy() { return dictationBusy; }, set dictationBusy(value) { dictationBusy = value; },
    get composeComposing() { return composeComposing; },
    get speechSession() { return speechSession; }, set speechSession(value) { speechSession = value; },
    get forceBottomRole() { return forceBottomRole; }, set forceBottomRole(value) { forceBottomRole = value; },
    get composerSelection() { return composerSelection; }, set composerSelection(value) { composerSelection = value; },
    get modalCloseCallback() { return modalCloseCallback; }, set modalCloseCallback(value) { modalCloseCallback = value; }
  });
  const {
    leaveStatusFlow, renderSkins, refreshSkinActivation, selectSkin, activateWaterdrop,
    statusChoice, activeStatus, renderStatus, renderStatusHistory, renderStatusEditor,
    renderStatusPicker, bindStatusEditor, keepaliveAvailable, renderAndroidKeepalive, bindAndroidKeepalive, bindWebNotifications,
    renderSettings, renderContactMore, editContactRemark, plainCell, toggleCell,
    friendConfigSection, renderRoleConfig, renderContactSettings, renderContactPermissions, renderBlacklist,
    renderProfile, renderProfileMore, previewProfileAvatar, editProfileField, openConnectionDiagnostics,
    checkupEnvironment, renderAbout, renderBackup, editChatBackground, copyText,
    editProfileGender, editRole, editRoleSchedule, editRoleVoice, editRoleSelfie,
    editRoleOutreach, downloadBackup, pickBackup
  } = window.PipiAppModules.settingsPages({
    overlay, icons, sessionWritable, connection, routes,
    navStack, afterOverlayBack, esc, safeImage, roleById,
    roleName, avatar, toast, setState, scheduleRender,
    api, apiRaw, act, closeModal, openModal,
    openPage, confirmDialog, field, formValues, changedFields,
    cell, header, showView, refresh, uploadImageData,
    uploadImage, uploadProfileImage, profileImageAccept, readProfileImage,
    get view() { return view; },
    get state() { return state; },
    get route() { return route; },
    get modalOpen() { return modalOpen; },
    get sourceUrl() { return sourceUrl; },
    get storageMaintenance() { return storageMaintenance; },
    get streamingBackup() { return streamingBackup; },
    get accountSecurity() { return accountSecurity; },
    get avatarDraft() { return avatarDraft; }, set avatarDraft(value) { avatarDraft = value; },
    get statusDraft() { return statusDraft; }, set statusDraft(value) { statusDraft = value; },
    get statusSaving() { return statusSaving; }, set statusSaving(value) { statusSaving = value; },
    get statusExpiryTimer() { return statusExpiryTimer; }, set statusExpiryTimer(value) { statusExpiryTimer = value; },
    get overlayBackPending() { return overlayBackPending; },
    get childDialog() { return childDialog; },
    get lastBackupAt() { return lastBackupAt; }, set lastBackupAt(value) { lastBackupAt = value; }
  });
  const {
    emojiSprite, compiledEmoji, richText, linkedMessageText, bindHistorySearch,
    renderGlobalSearch, renderChatSearch, canReeditMessage, syncReeditButtons, shiftPagedWindow,
    requestChatPage, jumpToMessage, chatPageNeedsLoad, activateChatPages, renderExpiredImage,
    renderMessageQuote, topMenu, bindConversations, renderMessageSelection, finishMessageSelection,
    forwardMessages, patChat, cancelAvatarTaps, bindChat
  } = window.PipiAppModules.chatActions({
    overlay, icons, sessionWritable, chatScrolls, chatHistoryPageSize,
    chatHistoryWindows, androidReadings, deferredReadings, newChatMessageIds, forwardDetails,
    patRequests, avatarTaps, transcriptViews, chatRowHTML, afterOverlayBack,
    esc, safeImage, readComposerSelection, readComposerText, rememberComposerEdit,
    roleById, messagesForRole, messageById, roleName, avatar,
    toast, setState, receiveState, cancelChatReply, api,
    act, beginOverlayBack, trackModalHistory, closeModal, openModal,
    openPage, openNestedPage, actionSheet, confirmDialog, formValues,
    header, showView, holdMenuUntilRelease, refresh, rememberChatReading,
    observeChatReading, restoreAndroidAnchor, pressTimer, shortTime, preview,
    conversationStates, conversationSignature, syncComposerDraft, updateComposer, changeComposerMode,
    scrollChat, handleAction, chatNearBottom, syncChatViewportHeight, resetChatViewportBaseline, paintNewChatNotice, bindComposer,
    retryMessage, bindChatThumbnails, lightbox, transcribeMessage, paintSpeech,
    stopSpeech, startSpeechAudio, speakMessage, playAudio, copyText,
    get view() { return view; },
    get state() { return state; },
    get authEpoch() { return authEpoch; },
    get route() { return route; },
    get modalOpen() { return modalOpen; }, set modalOpen(value) { modalOpen = value; },
    get composeText() { return composeText; }, set composeText(value) { composeText = value; },
    get quoteId() { return quoteId; }, set quoteId(value) { quoteId = value; },
    get panel() { return panel; }, set panel(value) { panel = value; },
    get modalReturnFocus() { return modalReturnFocus; }, set modalReturnFocus(value) { modalReturnFocus = value; },
    get chatPageTask() { return chatPageTask; }, set chatPageTask(value) { chatPageTask = value; },
    get chatJump() { return chatJump; }, set chatJump(value) { chatJump = value; },
    get speechSession() { return speechSession; },
    get focusMessageId() { return focusMessageId; }, set focusMessageId(value) { focusMessageId = value; },
    get forceBottomRole() { return forceBottomRole; }, set forceBottomRole(value) { forceBottomRole = value; },
    get composerSelection() { return composerSelection; }, set composerSelection(value) { composerSelection = value; },
    get composerScroll() { return composerScroll; },
    get chatSearch() { return chatSearch; },
    get chatSearchFilter() { return chatSearchFilter; },
    get chatSearchDate() { return chatSearchDate; },
    get modalCloseCallback() { return modalCloseCallback; }, set modalCloseCallback(value) { modalCloseCallback = value; },
    get chatSelection() { return chatSelection; }, set chatSelection(value) { chatSelection = value; },
    get globalSearchTerm() { return globalSearchTerm; },
    get pressActive() { return pressActive; }
  });
  window.PipiExpiry={sync:syncExpiredMedia};
  window.Pipi={isLocalMode,blockServerOnly,localModeRouteFallback,uiIcon,mediaLimits,ensureMetadata:ensureInteractionMetadata,flushPendingRender:flushRender,getState:displayState,supportsMomentExclusions:()=>momentExclusions,api,apiRaw,act,receiveState,updateTyping,syncChatProgress,readImage,readProfileImage,sniffImageMime,detectAnimatedImage,decodeImageSource,encodeCanvas,supportsWebpEncode,readBlobData,uploadMedia,uploadImage,uploadImageData,uploadProfileImage,showView,goBack,afterOverlayBack,jumpToMessage,openChatMessage:jumpToMessage,preserveChatLayout:callback=>{const snapshot=captureChatLayout();callback();restoreChatLayout(snapshot);},scrollChatToBottom:(roleId)=>{forceBottomRole=roleId;chatScrolls.delete(roleId);if(route.name==='chat'&&route.arg===roleId)scrollChat();},replaceView:(name,arg)=>showView(name,arg,false,true),openModal,closeModal,openPage,openNestedPage,openChildDialog,closeChildDialog,closePage:closeModal,openPhoto:lightbox,actionSheet,openPickerSheet,confirmDialog,toast,esc,avatar,icons,refresh,setState,registerRoute:(name,renderer)=>routes.set(name,renderer)};
  window.Pipi.isReadOnly=()=>!sessionWritable();
  window.Pipi.copyText=copyText;
  window.Pipi.checkupEnvironment=checkupEnvironment;
  window.Pipi.onStateChange=onStateChange;
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&route.name==='android-keepalive')refresh();});
  window.Pipi.imageThumbnail=imageThumbnail;window.Pipi.bindImageThumbnails=bindImageThumbnails;
  window.Pipi.optimizeListRows=optimizeListRows;
  window.Pipi.whenLocalCleared=whenLocalCleared;
  window.Pipi.reconnect=retryConnection;
  function canNavigateBack(){
    return Boolean(overlayBackPending||document.querySelector('.moment-comment-bar')||childDialog||modalOpen||chatSelection||history.state?.featureSelection||state&&(navStack.length||!['chats','contacts','discover','me'].includes(route.name)));
  }
  function syncNativeChrome(){
    const host=window.PipiNativeHost;
    if(host?.platform!=='android')return;
    const page=route.name;
    const classic=document.documentElement.dataset.skin!=='waterdrop';
    const topEditor=overlay.querySelector(':scope > .page-editor');
    const imageViewer=overlay.querySelector(':scope > .image-viewer');
    const darkPage=view.dataset.route===page&&(classic&&['status-picker','status-editor'].includes(page)||page==='moments'&&Boolean(view.querySelector(':scope > .moments-topbar:not(.is-scrolled)')));
    const lightIcons=imageViewer?true:topEditor?topEditor.classList.contains('redpacket-detail-modal')&&classic:darkPage;
    host.setStatusBar?.(lightIcons);
    host.setCanBack?.(canNavigateBack());
  }
  window.Pipi.syncNativeChrome=syncNativeChrome;
  if(window.PipiNativeHost?.platform==='android'){
    window.PipiNativeHost.on?.('capabilities',syncNativeChrome);
    window.addEventListener('pipi:route-change',syncNativeChrome);
    window.addEventListener('pipi:skin-change',syncNativeChrome);
    new MutationObserver(syncNativeChrome).observe(overlay,{childList:true,subtree:true,attributes:true,attributeFilter:['class','open']});
  }
  window.PipiPageState?.connect({
    isSessionConfirmed:()=>sessionConfirmed,
    isReadOnly:()=>!sessionWritable(),
    restorePickedFile:file=>useChatImage([file],route,authEpoch),
    ready:()=>Boolean(state)&&view.dataset.route!=='auth',route:()=>route,capture:captureAndroidPage,warn:toast,retry:retryConnection,visibleChat:roleId=>route.name==='chat'&&route.arg===roleId&&!modalOpen&&!childDialog,
    showOffline:()=>{if(!state)return false;void connection.hint('offline');return true;},
    clear:()=>{drafts.clear();chatScrolls.clear();androidReadings.clear();composeText='';quoteId='';try{sessionStorage.removeItem(chatDraftKey);sessionStorage.removeItem(browserPositionKey);}catch{}},
    canBack:canNavigateBack,
    back:()=>{if(!modalSaveInProgress)goBack();},previous:()=>navStack.at(-1)||{name:'chats',arg:null},
    openChat:openIncomingChat
  });
  viewStack.connect({
    canBack:()=>!modalSaveInProgress&&(!recordingSession||Boolean(recordingSession.card?.isConnected))&&!dictationBusy&&canNavigateBack(),
    back:goBack,previous:()=>navStack.at(-1)||{name:'chats',arg:null},
    target:()=>childDialog?.dialog||(modalOpen?overlay:window.PipiLifeBasic?.activeVoiceMenu?.()||view)
  });
  document.addEventListener('error',event=>{const image=event.target;if(image.tagName!=='IMG'||!/^\/api\/media\//.test(image.getAttribute('src')||''))return;image.classList.add('unavailable-media');if(image.dataset.availableAlt==null)image.dataset.availableAlt=image.alt;image.alt='图片不可用';},true);
  document.addEventListener('load',event=>{const image=event.target;if(image.tagName!=='IMG'||!image.classList.contains('unavailable-media'))return;image.classList.remove('unavailable-media');image.alt=image.dataset.availableAlt;delete image.dataset.availableAlt;},true);
  document.addEventListener('keydown', event => {
    if (event.isComposing || composeComposing) return;
    if (event.key === 'Tab' && modalOpen) {
      if (modalSaveInProgress) { event.preventDefault(); return; }
      if (childDialog) return; // Native showModal() contains its own keyboard focus.
      const items = [...overlay.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')]
        .filter(el => el.getClientRects().length && !el.closest('[inert]'));
      if (!items.length) { event.preventDefault(); return; }
      const first = items[0], last = items.at(-1), outside = !overlay.contains(document.activeElement);
      if (event.shiftKey && (document.activeElement === first || outside)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || outside)) {
        event.preventDefault(); first.focus();
      }
      return;
    }
    const menu = overlay.querySelector('[role=menu]');
    if (menu && ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      const items = [...menu.querySelectorAll('[role=menuitem]')], current = items.indexOf(document.activeElement);
      let index = current + (['ArrowUp','ArrowLeft'].includes(event.key) ? -1 : 1);
      if (event.key === 'Home') index = 0;
      if (event.key === 'End') index = items.length - 1;
      event.preventDefault();
      items[(index + items.length) % items.length]?.focus({preventScroll:true});
    }
    if (event.key === 'Escape') {
      if (recordingSession) stopRecording(true);
      else if (childDialog) { event.preventDefault(); closeChildDialog(); }
      else if (modalOpen) closeModal();
      else if (chatSelection) finishMessageSelection();
      else if (panel) { panel=''; updateComposer(); }
    }
  });
  for(const type of ['input','compositionstart'])document.addEventListener(type,event=>{if(event.target.closest('.chat-composer'))cancelAvatarTaps();},true);
  history.replaceState({pipi:true,route:{...route},stack:[...navStack]},'');window.addEventListener('popstate',event=>{if(overlayBackPending){settleOverlayBack();return;}if(bootStale){if(event.state?.overlay||event.state?.chatSelection||event.state?.childDialog||event.state?.featureSelection){history.back();return;}bootStale=false;}if(childDialog){closeChildDialog(true);return;}if(modalOpen){closeModal(true,true);return;}if(window.PipiLifeBasic?.closeVoiceMenu?.()){history.pushState({pipi:true,route:{...route},stack:[...navStack]},'');return;}if(window.PipiFeatures?.handleBack?.('history'))return;if(chatSelection&&!event.state?.chatSelection){finishMessageSelection(true);return;}if(event.state?.overlay||event.state?.chatSelection||event.state?.childDialog||event.state?.featureSelection){history.back();return;}if(closeChatPanel()){history.pushState({pipi:true,route:{...route},stack:[...navStack]},'');return;}const previous=event.state?.route||{name:'chats',arg:null};navStack.splice(0,navStack.length,...(event.state?.stack||[]));showView(previous.name,previous.arg,true);});
  function isEditableField(el){
    if(!el||el.disabled||el.readOnly||el.getAttribute?.('aria-disabled')==='true')return false;
    if(el.isContentEditable||el.tagName==='TEXTAREA'||el.tagName==='SELECT')return true;
    return el.tagName==='INPUT'&&!/^(checkbox|radio|range|file|button|submit|reset|hidden|color|image)$/i.test(el.type||'text');
  }
  let focusRevealTimers=[];
  function clearFocusRevealTimers(){for(const id of focusRevealTimers)clearTimeout(id);focusRevealTimers.length=0;}
  function scheduleFocusReveal(){
    clearFocusRevealTimers();
    const field=document.activeElement;
    if(!isEditableField(field))return;
    for(const delay of [90,240])focusRevealTimers.push(setTimeout(()=>{if(document.activeElement===field)ensureFocusedControlVisible();},delay));
  }
  function ensureFocusedControlVisible(){
    if(document.documentElement.dataset.pipiSoftKeyboard!=='true')return;
    const field=document.activeElement;
    if(!isEditableField(field)||field.matches('#compose-text, #emoji-search')||field.closest('.chat-composer, .moment-comment-bar, .search-bar, .topbar, .emoji-board, .redpacket-sticker-panel'))return;
    const container=field.closest('.modal-body, .life-content, .content, .pt-config-content, .android-offline-page');
    if(!container||container.scrollHeight<=container.clientHeight+1||!/(auto|scroll)/.test(getComputedStyle(container).overflowY))return;
    for(let node=field;node&&node!==container;node=node.parentElement)if(/^(sticky|fixed)$/.test(getComputedStyle(node).position))return;
    const fieldRect=field.getBoundingClientRect(),containerRect=container.getBoundingClientRect();
    const floatingSave=container.parentElement?.querySelector(':scope > .pt-settings-save');
    const bottomPad=floatingSave&&floatingSave.offsetHeight>0?floatingSave.offsetHeight+14:20;
    const bottomOverflow=fieldRect.bottom-(containerRect.bottom-bottomPad);
    if(bottomOverflow>2){
      const maxUp=Math.max(0,fieldRect.top-(containerRect.top+16));
      const delta=Math.min(bottomOverflow,maxUp,container.scrollHeight-container.clientHeight-container.scrollTop);
      if(delta>0)container.scrollTop+=delta;
      return;
    }
    const topOverflow=(containerRect.top+16)-fieldRect.top;
    if(topOverflow>2&&container.scrollTop>0)container.scrollTop=Math.max(0,container.scrollTop-topOverflow);
  }
  const viewport=window.visualViewport;
  let viewportFrame=0,lastViewportSize='',androidBaseHeight=innerHeight,androidBaseWidth=typeof innerWidth==='number'?innerWidth:0,wasKeyboardOpen=false,iosRestoreTimer=0,iosRestoreTimer2=0;
  function sizeViewport(){
    viewportFrame=0;
    // Convert the visible height back to layout pixels: a pinch changes the
    // browser magnification, while a keyboard still reduces the usable area.
    // Keep updating after blur even if Safari retains its focus magnification.
    const root=document.documentElement;
    const zoomed=viewport&&Math.abs(viewport.scale-1)>.01;
    const androidApp=root.dataset.pipiAndroid==='true';
    const androidResized=root.dataset.pipiImeResized==='true';
    const nativeIme=Math.max(0,parseFloat(root.dataset.pipiImeHeight)||0);
    const viewportHeight=viewport?viewport.height*viewport.scale:innerHeight;
    const noKeyboardSignal=!zoomed&&Math.abs(innerHeight-viewportHeight)<40&&(androidApp?root.dataset.pipiKeyboardOpen!=='true'&&nativeIme<=40:!isEditableField(document.activeElement));
    if(Math.abs(innerWidth-androidBaseWidth)>40||noKeyboardSignal){androidBaseWidth=innerWidth;androidBaseHeight=innerHeight;}
    else if(innerHeight>androidBaseHeight)androidBaseHeight=innerHeight;
    // Older Android APK builds shrink WebView bottomMargin without consuming IME insets;
    // avoid subtracting keyboard height a second time when innerHeight has already shrunk.
    const doubleShrunk=androidApp&&!zoomed&&androidBaseHeight-innerHeight>120&&innerHeight-viewportHeight>120;
    const nativeUnshrunk=androidApp&&!zoomed&&androidBaseHeight-innerHeight<40&&(innerHeight-viewportHeight>120||nativeIme>120);
    const fallback=nativeUnshrunk;
    if(fallback)root.dataset.pipiImeFallback='true';else delete root.dataset.pipiImeFallback;
    let height;
    if(fallback&&nativeIme>120&&innerHeight-viewportHeight<=120){
      height=Math.round(Math.max(240,androidBaseHeight-nativeIme));
    }else{
      height=Math.round(androidResized&&!fallback&&!zoomed||doubleShrunk?innerHeight:Math.min(innerHeight,viewportHeight));
    }
    // Android Chrome PWA with interactive-widget=resizes-content shrinks innerHeight and visualViewport together.
    const resizedKeyboard=!androidApp&&!zoomed&&androidBaseHeight-innerHeight>120&&isEditableField(document.activeElement);
    const keyboardOpen=root.dataset.pipiKeyboardOpen==='true'||nativeIme>120||innerHeight-viewportHeight>120||resizedKeyboard;
    if(keyboardOpen)root.dataset.pipiSoftKeyboard='true';else delete root.dataset.pipiSoftKeyboard;
    if(keyboardOpen&&height<520)root.dataset.pipiKeyboardCompact='true';else delete root.dataset.pipiKeyboardCompact;
    // Cure iOS Standalone PWA stuck viewport/scroll-offset after keyboard dismiss.
    if(wasKeyboardOpen&&!keyboardOpen&&!androidApp){
      clearTimeout(iosRestoreTimer);clearTimeout(iosRestoreTimer2);
      const resetScroll=()=>{if(document.documentElement.dataset.pipiSoftKeyboard!=='true'){window.scrollTo(0,0);document.documentElement.scrollTop=0;document.body.scrollTop=0;window.PipiPhoneFrame?.refresh?.();}};
      requestAnimationFrame(resetScroll);
      iosRestoreTimer=setTimeout(resetScroll,140);
      iosRestoreTimer2=setTimeout(resetScroll,320);
    }
    wasKeyboardOpen=keyboardOpen;
    const top=Math.round(viewport&&!zoomed&&!androidResized&&!doubleShrunk?viewport.offsetTop:0),size=height+':'+top;
    if(size===lastViewportSize)return;
    const anchor=captureChatLayout();
    root.style.setProperty('--app-height',height+'px');
    root.style.setProperty('--viewport-top',top+'px');
    lastViewportSize=size;
    const rail=view.querySelector('.contact-index-rail');if(rail)syncContactIndex(rail);
    restoreChatLayout(anchor);
    if(keyboardOpen&&typeof ensureFocusedControlVisible==='function')ensureFocusedControlVisible();
  }
  function scheduleViewport(){if(!viewportFrame)viewportFrame=requestAnimationFrame(sizeViewport);}
  viewport?.addEventListener('resize',scheduleViewport);viewport?.addEventListener('scroll',scheduleViewport);
  window.addEventListener('resize',scheduleViewport);window.addEventListener('pageshow',scheduleViewport);
  window.addEventListener('pipi:android-insets',scheduleViewport);
  window.addEventListener('focus',scheduleViewport);
  document.addEventListener('focusin',()=>{scheduleViewport();scheduleFocusReveal();});
  document.addEventListener('focusout',()=>{clearFocusRevealTimers();scheduleViewport();});
  sizeViewport();
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){persistChatDrafts();if(recordingSession)stopRecording(true);return;}
    scheduleViewport();flushRender();syncVisibleChatRead();
  });
  window.addEventListener('pagehide',()=>{persistChatDrafts();saveBrowserPosition();if(recordingSession)stopRecording(true);});
  // Restored from the back/forward cache: the page is shown instantly, then state is refreshed in the background.
  window.addEventListener('pageshow',()=>{void wakeStateSync('pageshow');});
  let waking=null;
  async function resumeStateSync({fresh=false}={}){
    if(document.hidden)return;
    if(!state||!sessionWritable())return;
    try{
      await window.PipiEngine.syncState({fresh});bootProblem='';reconnectStep=0;paintConnectionMode();flushRender();
      const client=window.PipiStateSync?.client;
      if(route.name==='chat'&&deferredReadings.has(route.arg)){const reading=deferredReadings.get(route.arg);await requestChatPage('restore',route.arg,reading.anchor,reading);}
      else if(route.name==='chat'&&client?.paging&&chatPageNeedsLoad(client.paging,route.arg))await activateChatPages();
    }
    catch(error){if(error.status!==401&&!error.stale&&error.name!=='AbortError')console.debug('恢复联网后的同步失败，将自动重试');}
  }
  function wakeStateSync(reason){
    lastWakeAt=Date.now();reconnectStep=0;
    if(bootBlocked||document.hidden||!state&&!bootProblem)return Promise.resolve();
    if(waking)return waking;
    reconnectScheduling=true;
    try{connection.resume();}finally{reconnectScheduling=false;}
    waking=(async()=>{try{if(sessionWritable()){window.PipiEngine.start();await resumeStateSync({fresh:true});}else await connection.hint(reason);}finally{scheduleConnectionRecovery();setTimeout(()=>{waking=null;},0);}})();
    return waking;
  }
  window.addEventListener('online',()=>{void wakeStateSync('online');});
  window.addEventListener('pipi:native-resume',()=>{void wakeStateSync('visible');});
  window.addEventListener('offline',()=>{if(!bootBlocked)void connection.hint('offline');});
  window.addEventListener('pipi-ui-saved',paintConnectionMode);
  window.addEventListener('pipi-ui-dirty',paintConnectionMode);
  window.addEventListener('pipi-cache-cleared',event=>{if(sessionScope&&(!event.detail?.scope||event.detail.scope===sessionScope))renderAuth(false);});
  window.addEventListener('pipi:route-change',()=>{window.PipiEngine?.watchPending();scheduleConnectionRecovery({reset:true});});
  document.addEventListener('visibilitychange',()=>{window.PipiEngine?.watchPending();if(document.hidden)scheduleConnectionRecovery();else{void wakeStateSync('visible');showShellUpdateHint();}});
  setInterval(async()=>{
    if(!state||document.hidden||!sessionWritable()||bootBlocked)return;
    window.PipiEngine?.recoverStaleFeed?.();
    if(recordingSession||composeComposing||searchComposing||window.PipiEngine?.connectionHealthy?.())return;
    await resumeStateSync();
  },15000);
  window.Pipi.rolePanelAvailable=()=>rolePanelAvailable;
  window.addEventListener('focus',syncVisibleChatRead);
  navigator.serviceWorker?.addEventListener?.('message',event=>{
    if(event.data?.type==='pipi-shell-update-ready'){shellUpdateReady=true;showShellUpdateHint();}
    if(event.data?.type==='pipi-open-chat'&&!window.PipiAndroidPage)window.PipiPageState.openChat(event.data.roleId);
  });
  if(!window.PipiAndroidPage&&location.hash.startsWith('#pipiOpenChat=')){
    window.PipiPageState.openChat(new URLSearchParams(location.hash.slice(1)).get('pipiOpenChat'));
    history.replaceState(history.state,'',location.pathname+location.search);
  }else if(!window.PipiAndroidPage&&new URLSearchParams(location.search).get('openChat')){
    const params=new URLSearchParams(location.search),targetRole=params.get('openChat');
    params.delete('openChat');
    window.PipiPageState.openChat(targetRole);
    const nextSearch=params.toString();
    history.replaceState(history.state,'',location.pathname+(nextSearch?'?'+nextSearch:'')+location.hash);
  }
  bindSheetBackdrop();
  window.addEventListener('error',event=>connection.record('window-error',{error:event.error,message:event.message,source:event.filename}));
  window.addEventListener('unhandledrejection',event=>connection.record('unhandledrejection',{error:event.reason}));
  if(bootStale)history.back();
  boot();
})();
