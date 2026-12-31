'use strict';
(() => {
  let view = document.getElementById('view');
  const overlay = document.getElementById('overlay');
  const toastEl = document.getElementById('toast');
  // Native layout/interaction reference: alexiscn/WeChatSwift (MIT code).
  // UI icons use Lucide (ISC/MIT) in /icons/ui and WeUI Icon (MIT) / MDI (Apache-2.0) in /vendor/native-icons.
  const iconVersion = '0.16.7';
  const legacySkinLayout = /Android 10[; )].* Chrome\/74\./.test(globalThis.navigator?.userAgent||"");
  if(legacySkinLayout) document.documentElement.dataset.legacySkinLayout='true';
  const assetIcon = (name, color = false, cls = '') => color
    ? `<img class="icon asset-icon ${cls}" src="/icons/ui/${name}.svg?v=${iconVersion}" alt="" aria-hidden="true">`
    : `<span class="icon mask-icon ${cls}" style="--icon-url:url('/icons/ui/${name}.svg?v=${iconVersion}')" aria-hidden="true"></span>`;
  const nativeIcon = name => `<span class="icon mask-icon" style="--icon-url:url('/vendor/native-icons/${name}.svg?v=${iconVersion}')" aria-hidden="true"></span>`;
  const chatMark = `<svg class="icon chat-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3.5H14C18.75 3.5 21.75 6.5 21.75 11.25C21.75 16 18.75 19 14 19H10.5L6.15 21.25Q5.4 21.6 5.5 20.75L5.85 18C3.5 16.8 2.25 14.5 2.25 11.25C2.25 6.5 5.25 3.5 10 3.5Z"/></svg>`;
  const tabIcons = {
    contacts:{
      out:'<svg class="icon tab-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9.2" cy="8.4" r="3.2"/><path d="M3.6 18.6c.65-3.1 2.75-4.6 5.6-4.6s4.95 1.5 5.6 4.6"/><path d="M15.6 8.8h4.2M15.6 12.2h4.2M15.6 15.6h2.8"/></svg>',
      in:'<svg class="icon tab-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9.2" cy="8.2" r="3.4"/><path d="M3.2 19c.6-3.4 2.9-5 6-5s5.4 1.6 6 5H3.2Z"/><rect x="15.2" y="7.8" width="5.2" height="1.7" rx=".85"/><rect x="15.2" y="11.3" width="5.2" height="1.7" rx=".85"/><rect x="15.2" y="14.8" width="3.6" height="1.7" rx=".85"/></svg>'
    },
    discover:{
      out:'<svg class="icon tab-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.8"/><polygon points="15.6 8.4 13.6 13.6 8.4 15.6 10.4 10.4"/></svg>',
      in:'<svg class="icon tab-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M12 2.8a9.2 9.2 0 1 0 0 18.4 9.2 9.2 0 0 0 0-18.4Zm3.9 5.3-2.1 5.7-5.7 2.1 2.1-5.7 5.7-2.1Z"/></svg>'
    },
    me:{
      out:'<svg class="icon tab-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8.2" r="3.5"/><path d="M5.2 19.2c.8-3.5 3.3-5.1 6.8-5.1s6 1.6 6.8 5.1"/></svg>',
      in:'<svg class="icon tab-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="8" r="3.8"/><path d="M4.6 19.5c.75-3.9 3.5-5.7 7.4-5.7s6.65 1.8 7.4 5.7H4.6Z"/></svg>'
    }
  };
  const chatFavoritesMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3 20.5 7.8 12 12.6 3.5 7.8 12 3Zm-8.5 6.4 7.8 4.4v7.2l-7.8-4.4V9.4Zm17 0v7.2l-7.8 4.4v-7.2l7.8-4.4Z"/></svg>';
  // Original common geometric tool symbols . Filled subjects
  // follow the accepted secondary sample; they do not certify 8.0.80 artwork.
  const toolRedpacketMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4.5" y="2.5" width="15" height="19" rx="1"/><path d="M4.5 7c3.8 4.4 11.2 4.4 15 0" fill="none" stroke="#fff" stroke-width="1.2"/><circle cx="12" cy="10.5" r="1.6" fill="#fff"/></svg>';
  const toolTransferMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14.6 4.2 20.4 9.6v1.5H3.6V9.3h12.3V5.6Zm-5.200 15.600L3.600 14.400v-1.500h16.800v1.800H8.100v3.700Z"/></svg>';
  const toolGiftMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4.500 5h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10.500l-3.500 2.800V18H4.500a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/><path d="M12 11.200c-1.600-2.600-4.800-3.200-4.800-1.300 0 1.900 3.200 1.800 4.800 1.300Zm0 0c1.600-2.600 4.800-3.200 4.800-1.300 0 1.900-3.200 1.800-4.800 1.300Zm0 0-2.600 3.400m2.600-3.400 2.600 3.400M3 11.200h18" fill="none" stroke="#fff" stroke-width="1.100" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const toolCardsMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18" stroke="#fff" stroke-width="1.8"/><rect x="6" y="13.5" width="5" height="2" rx="1" fill="#fff"/></svg>';
  // WeUI Icon v1.0.2, Copyright 2021 Tencent, Inc., MIT. Filled music.svg
  // at weui/weui-icon c9dc64ea1a9c4ba87c018bed214eb8731e6e2e04.
  const toolMusicMark='<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18 4.309L8 6.5v12.7c0 .937-.627 1.85-1.47 2.243-.157.073-1.148.295-1.277.32-1.243.25-2.198-.814-2.25-1.89-.053-1.077.653-1.974 1.472-2.139l1.265-.317c.447-.112.76-.514.76-.975V5.96a1 1 0 01.786-.976l11.607-2.542a.5.5 0 01.607.488v13.61c0 .937-.633 1.85-1.483 2.243-.158.073-1.158.295-1.288.32-1.253.25-2.217-.814-2.27-1.89-.053-1.077.66-1.974 1.485-2.139l1.292-.32c.449-.11.764-.513.764-.975v-9.47z" fill-rule="evenodd" fill-opacity=".9"/></svg>';
  // Original geometric marks for the payment cards : a ringed exchange symbol and a plain envelope.
  const transferCardMark='<svg class="icon payment-mark" viewBox="0 0 42 42" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="21" cy="21" r="19.8" stroke-width="2"/><path d="M12.5 17.5h17l-5-4.5M29.5 24.5h-17l5 4.5" stroke-width="2"/></svg>';
  const redpacketCardMark='<svg class="icon payment-mark" viewBox="0 0 34 42" aria-hidden="true"><rect x="1" y="1" width="32" height="40" rx="3" fill="#e0584b"/><path d="M1 4a3 3 0 0 1 3-3h26a3 3 0 0 1 3 3v9.5C24 19 10 19 1 13.5Z" fill="#ef6f5e"/><circle cx="17" cy="17.5" r="5" fill="#fbd284"/></svg>';
  const icons = {
    chat:chatMark, contacts:assetIcon('address-book-outlined'), discover:assetIcon('discover-outlined'), me:assetIcon('people-outlined'),
    plus:assetIcon('plus-circle'), add:assetIcon('add2-outlined'), search:assetIcon('search-outlined'),
    chevron:assetIcon('arrow-outlined',false,'chevron'), back:'<svg class="icon nav-back-mark" viewBox="0 0 10 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.6 1 1 9l7.6 8"/></svg>', more:'<svg class="icon nav-more-mark" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true"><circle cx="2" cy="9" r="2"/><circle cx="9" cy="9" r="2"/><circle cx="16" cy="9" r="2"/></svg>',
    close:assetIcon('close-outlined'), image:assetIcon('album-outlined'), camera:assetIcon('camera-outlined'), video:assetIcon('video-call-outlined'),
    voice:assetIcon('voice-outlined'), voiceWave:assetIcon('voice'), mic:assetIcon('voice-outlined'), keyboard:assetIcon('keyboard-outlined'), smile:assetIcon('sticker-outlined'),
    voiceBubbleWave:'<svg class="voice-signal" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><circle cx="3.5" cy="9" r="1.65" fill="currentColor" stroke="none"/><path class="wave-middle" d="M7.9 5.3a5.75 5.75 0 0 1 0 7.4"/><path class="wave-far" d="M12.31 1.6a11.5 11.5 0 0 1 0 14.8"/></svg>',
    heart:assetIcon('like-outlined'), wallet:assetIcon('wallet-outlined'), meFavorites:assetIcon('favorites',true), toolFavorites:chatFavoritesMark, messageFavorites:assetIcon('favorites'), toolImage:assetIcon('album-filled'), toolCamera:assetIcon('camera-filled'), toolContact:nativeIcon('tool-me-filled'), toolCards:toolCardsMark, toolMusic:toolMusicMark, toolVideo:nativeIcon('tool-video-call-filled'), toolLocation:nativeIcon('tool-location-filled'), toolVoice:nativeIcon('tool-mike-filled'), toolFile:nativeIcon('tool-folder-filled'), toolRedpacket:toolRedpacketMark, toolTransfer:toolTransferMark, toolGift:toolGiftMark,
    settings:assetIcon('setting-outlined'), check:assetIcon('done-filled'), trash:'',
    book:assetIcon('news-outlined'), edit:assetIcon('more-2-outlined'), services:assetIcon('paylogo-outlined'),
    moments:assetIcon('moment',true),channels:'<img class="icon asset-icon" src="/icons/channels.svg" alt="" aria-hidden="true">', info:assetIcon('help-outlined'), copy:'',
    quote:assetIcon('comment-outlined'), pin:'', transfer:assetIcon('transfer2-outlined'),
    send:assetIcon('done2-outlined'), cloud:assetIcon('display-mobile-outlined'), logout:assetIcon('back-filled'),
    qrcode:assetIcon('qrcode-outlined'), scan:assetIcon('scan-outlined'), addFriend:assetIcon('add-friend-outlined'), skin:'<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" aria-hidden="true"><path d="m8 3.7-5.7 3.8L5 12.3l2.8-1.5v9.5h8.4v-9.5l2.8 1.5 2.7-4.8L16 3.7a4.1 4.1 0 0 1-8 0Z"/></svg>',
  };
  icons.upload='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5"/></svg>';
  icons.scan='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8.5V6a2 2 0 0 1 2-2h2.500M15.500 4H18a2 2 0 0 1 2 2v2.500M20 15.500V18a2 2 0 0 1-2 2h-2.500M8.500 20H6a2 2 0 0 1-2-2v-2.500M2.500 12h19"/></svg>';
  function uiIcon(name) {
    return `<span class="icon mask-icon ui-symbol" aria-hidden="true" style="--icon-url:url('/icons/ui/${name}.svg?v=${iconVersion}')"></span>`;
  }
  icons.games=assetIcon('games',true);
  icons.miniProgram=assetIcon('mini-program-2-outlined');
  // Unified Version 4 Porcelain Muted WeChat 5-Color Icon Mother-Set (24x24, 1.6px round-cap/round-join)
  icons.moments='<svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.8" stroke="#3A96E8" stroke-width="1.35"/><path d="M12 3.2a8.8 8.8 0 0 1 7.6 4.4l-4.2 2.4" stroke="#E46358" stroke-width="1.6" stroke-linecap="round"/><path d="M19.6 7.6a8.8 8.8 0 0 1 0 8.8l-4.2-2.4" stroke="#E5973B" stroke-width="1.6" stroke-linecap="round"/><path d="M19.6 16.4a8.8 8.8 0 0 1-7.6 4.4V16" stroke="#13B063" stroke-width="1.6" stroke-linecap="round"/><path d="M12 20.8a8.8 8.8 0 0 1-7.6-4.4l4.2-2.4" stroke="#3A96E8" stroke-width="1.6" stroke-linecap="round"/><path d="M4.4 16.4a8.8 8.8 0 0 1 0-8.8l4.2 2.4" stroke="#7670E0" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="12" r="3.3" stroke="#E5973B" stroke-width="1.45"/></svg>';
  icons.discoverModels='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.6"/><path d="M12 7.3c.55 2.65 2.05 4.15 4.7 4.7-2.65.55-4.15 2.05-4.7 4.7-.55-2.65-2.05-4.15-4.7-4.7 2.65-.55 4.15-2.05 4.7-4.7Z"/></svg>';
  icons.discoverRepository='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/></svg>';
  icons.discoverCompanion='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.2c4.6 0 8.3-3.5 8.3-7.8S16.6 4.6 12 4.6s-8.3 3.5-8.3 7.8c0 1.75.6 3.35 1.65 4.6l-.85 2.95 3.2-.95c1.25.78 2.75 1.2 4.3 1.2Z"/><path d="M9.3 12.6c.7 1 1.6 1.45 2.7 1.45s2-.45 2.7-1.45"/></svg>';
  icons.discoverWorldbook='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.8A2.2 2.2 0 0 1 5.2 3.6H11v15.8H5.2A2.2 2.2 0 0 0 3 21.4Z"/><path d="M21 5.8a2.2 2.2 0 0 0-2.2-2.2H13v15.8h5.8a2.2 2.2 0 0 1 2.2 2Z"/></svg>';
  icons.discoverUsage='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.6" y="4.6" width="16.8" height="14.8" rx="3.8"/><path d="M7.3 13.6l2.6-3.1 2.7 2.3 4.1-4.1"/></svg>';
  icons.discoverReminder='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="7.8"/><path d="M12 9.2V13l2.4 1.5M5.2 3.8 3 6M18.8 3.8 21 6"/></svg>';
  icons.discoverLedger='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.2" y="3.6" width="15.6" height="16.8" rx="3.4"/><path d="M8.6 9.6h6.8M8.6 14h4.4"/></svg>';
  icons.services='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19.8c4.6 0 8.3-3.3 8.3-7.4S16.6 5 12 5 3.7 8.3 3.7 12.4c0 1.65.6 3.15 1.6 4.35l-.75 2.7 3.05-.9c1.3.78 2.8 1.25 4.4 1.25Z"/><path d="m8.8 12.3 2.2 2.2 4.4-4.4"/></svg>';
  icons.meFavorites='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.4 19.6 7.8 12 12.2 4.4 7.8Z" stroke="#3A96E8"/><path d="M4.4 7.8v8.4L12 20.6v-8.4" stroke="#E5973B"/><path d="M19.6 7.8v8.4L12 20.6" stroke="#E46358"/></svg>';
  icons.meAlbum='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="#3A96E8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.4" y="4.8" width="17.2" height="14.4" rx="2.8"/><path d="m4 15.8 4.8-4.5 3.6 3.4 2.7-2.4 4.9 4.2"/></svg>';
  icons.mePersona='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.2 7V6a2.2 2.2 0 0 1 2.2-2.2h7.2A2.2 2.2 0 0 1 19.8 6v8.8a2.2 2.2 0 0 1-2.2 2.2h-1.8" stroke="#E5973B"/><rect x="4.2" y="7" width="11.6" height="13.2" rx="2.2" fill="none" stroke="#3A96E8"/></svg>';
  icons.skin='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8.2 4-5.2 3.5 2.4 4.4 2.5-1.4v9.3h8.2v-9.3l2.5 1.4 2.4-4.4L15.8 4a3.8 3.8 0 0 1-7.6 0Z"/></svg>';
  icons.voiceWarehouse='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/></svg>';
  icons.meEmoji='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.6"/><path d="M8.6 14.3c.85 1.45 2 2.1 3.4 2.1s2.55-.65 3.4-2.1"/><circle cx="9.2" cy="10.2" r=".9" fill="currentColor" stroke="none"/><circle cx="14.8" cy="10.2" r=".9" fill="currentColor" stroke="none"/></svg>';
  icons.meSettings='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.2 14.8a1.6 1.6 0 0 0 .3 1.75l.06.06a1.9 1.9 0 1 1-2.7 2.7l-.06-.06a1.6 1.6 0 0 0-1.75-.3 1.6 1.6 0 0 0-.96 1.45V20.5a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1-1.45 1.6 1.6 0 0 0-1.75.3l-.06.06a1.9 1.9 0 1 1-2.7-2.7l.06-.06a1.6 1.6 0 0 0 .3-1.75 1.6 1.6 0 0 0-1.45-.96H3.5a1.9 1.9 0 1 1 0-3.8h.1a1.6 1.6 0 0 0 1.45-1 1.6 1.6 0 0 0-.3-1.75l-.06-.06a1.9 1.9 0 1 1 2.7-2.7l.06.06a1.6 1.6 0 0 0 1.75.3h.05a1.6 1.6 0 0 0 .95-1.45V3.5a1.9 1.9 0 1 1 3.8 0v.1a1.6 1.6 0 0 0 .95 1.45 1.6 1.6 0 0 0 1.75-.3l.06-.06a1.9 1.9 0 1 1 2.7 2.7l-.06.06a1.6 1.6 0 0 0-.3 1.75v.05a1.6 1.6 0 0 0 1.45.95h.1a1.9 1.9 0 1 1 0 3.8h-.1a1.6 1.6 0 0 0-1.45.95Z"/></svg>';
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
  let chatEpoch='';
  function observeChatEpoch(response,previous){
    const next=response.headers?.get?.('X-Pipi-Chat-Epoch');
    // A delayed response from before a restore must not roll the tab back.
    if(previous===chatEpoch&&next&&/^[ir][a-f0-9]{24}$/.test(next))chatEpoch=next;
  }
  function predatesRestore(version){
    return Boolean(chatEpoch&&(version?version!==chatEpoch:chatEpoch.startsWith('r')));
  }
  const logoutPendingKey='pipi.logout-pending';
  const sessionWritable=()=>sessionConfirmed&&(localMode==='online'||localMode==='suspect');
  let bootRetryTimer,retryPaintTimer,retryUntil=0,bootProblem='',bootBlocked=false;
  let bootAttemptId=0,activeBootGate=null,csrfRefresh=null,lastWakeAt=0,reconnectStep=0,reconnectWake=false,reconnectScheduling=false;
  let shellUpdateReady=false,shellUpdateHinted=false,shellUpdateTimer;
  const connection=window.PipiConnection.create({
    getSseReadyState:()=>window.PipiEngine?.sseReadyState?.()??null,
    isLocalMode,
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
  let sourceUrl = '',binaryMedia=false,imageVariants=false,mediaThumbnails=false,storageMaintenance=false,streamingBackup=false,accountSecurity=false,momentExclusions=false;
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
  const afterOverlayBack=()=>(childDialog?.exit||overlay.lastElementChild?.sheetExit)?.done.then(afterOverlayBack) || (overlayBackPending?new Promise(resolve=>overlayBackWaiters.push(resolve)):Promise.resolve());
  const featureNames = new Set(['moments','moment-album','ledger','wallet','favorites','services']);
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
  function readComposerSelection(input){
    // Repainting inline emoji can collapse the DOM selection to the start of
    // the blurred input. The picker still owns the intended insertion point.
    if(panel==='emoji'&&document.activeElement!==input)return composerSelection;
    const selection=getSelection();if(!selection?.rangeCount)return composerSelection;const range=selection.getRangeAt(0);if(!input.contains(range.startContainer)||!input.contains(range.endContainer))return composerSelection;const model=composerDOM(input),start=model.offset(range.startContainer,range.startOffset),end=model.offset(range.endContainer,range.endOffset);return Number.isFinite(start)&&Number.isFinite(end)?{start,end}:composerSelection;}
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
  function localModeRouteFallback(){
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
  function dismissToast(){
    toastEl.onclick?.();
    toastEl.hidden=true;
  }
  function toast(text, subtle = false, icon = '') {
    toastEl.hidden=false;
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
  function setState(next) { if (!next || !Number.isSafeInteger(next.revision) || !Array.isArray(next.roles) || !Array.isArray(next.messages)) return; if(state&&next.revision<state.revision&&!globalThis.window?.PipiStateSync?.replaces(next))return;const foreign=state&&next.revision>state.revision+1;const sync=globalThis.window?.PipiStateSync,live=sync?.newMessages?.(next);
    try{globalThis.window?.PipiViewStack?.observeStateChange?.(state,next,Boolean(!state||sync?.replaces?.(next)));}catch(error){recordConnectionIssue('motion-observer',error);}
    if(sessionConfirmed&&(!sync?.isHistory?.(next)||live?.length)){
      const candidates=live??next.messages;
      const observe=(reason,run)=>{try{run();}catch(error){recordConnectionIssue(reason,error);}};
      observe('skin-observer',()=>globalThis.window?.WaterdropChat?.observeState(state,next,view,candidates));
      observe('motion-observer',()=>globalThis.window?.PipiViewStack?.observeChatState(state,next,view,candidates));
      observe('notice-observer',()=>globalThis.window?.PipiChatNotice?.observeState(state,next,candidates));
      observe('message-observer',()=>trackNewChatMessages(state,next,candidates));
    }else if(!state||sync?.replaces(next)){try{globalThis.window?.PipiChatNotice?.rebase(next);}catch(error){recordConnectionIssue('notice-observer',error);}}

    if(sessionConfirmed)globalThis.window?.PipiFeatures?.restoreDrafts?.(sessionScope,failedSends);
    // Sync may confirm a send before the HTTP reply, after a timeout, or on reload.
    // Two devices can send identical text. Only the original request is a receipt.
    if(sessionConfirmed&&(pendingSends.size||failedSends.size)){
      let removed=false;
      for(let i=next.messages.length-1;i>=0;i--){
        const message=next.messages[i],id=message.clientRequestId;
        if(message.sender!=='user'||!id)continue;
        const pending=pendingSends.get(id);
        if(pending&&!pending.observed&&pending.roleId===message.roleId){
          pending.observed=true;
          view.querySelector('[data-pending-id="'+pending.requestId+'"]')?.remove();
        }
        const failed=failedSends.get(id);
        if(typeof settleSend==='function'&&(pending?.roleId===message.roleId||failed?.roleId===message.roleId))void settleSend(outboxBinding(),message.roleId,id);
        if(failed&&failed.roleId===message.roleId){
          failedSends.delete(id);
          view.querySelector('[data-chat-key="failed:'+failed.requestId+'"]')?.remove();
          removed=true;
          if(!pendingSends.size&&!failedSends.size)break;
        }
      }
      if(removed)globalThis.window?.PipiFeatures?.saveFailedDrafts?.();
    }
    state = next;if(typeof resumeOutbox==='function')resumeOutbox();globalThis.window?.PipiStateSync?.observe(next);globalThis.window?.PipiMessageLimit?.check(state);if(sessionWritable()){globalThis.window?.PipiStickers?.syncDetail();globalThis.window?.PipiExpiry?.sync();syncVisibleChatRead();globalThis.window?.PipiEngine?.start();globalThis.window?.PipiChatNotice?.syncWebPush?.();}globalThis.window?.dispatchEvent?.(new CustomEvent('pipi:state-change',{detail:next}));if(foreign)scheduleRender(); }
  function onStateChange(listener){const handler=event=>listener(event.detail);window.addEventListener('pipi:state-change',handler);return()=>window.removeEventListener('pipi:state-change',handler);}
  function receiveState(next) {
    if (!next || !Number.isSafeInteger(next.revision) || !Array.isArray(next.roles) || !Array.isArray(next.messages)) return;
    const sync=globalThis.window?.PipiStateSync;
    // Reconnecting can fill in a display-only checkpoint's model assignment
    // without changing the revision or the message list. An empty ID is also
    // authoritative. Never accept these fields from a stale sync client.
    const currentProjection=state&&next.revision===state.revision&&
      (next.messages!==state.messages||
        typeof state.settings?.ai?.assign?.chat!=='string'&&typeof next.settings?.ai?.assign?.chat==='string')&&
      sync?.isCurrent?.(next);
    if(!state||next.revision<=state.revision&&!sync?.replaces(next)&&!currentProjection)return;
    setState(next);pendingRender=true;flushRender(true);
  }
  // A revision gap means a response also carried changes made elsewhere; draw them
  // even when the caller only updates its own part of the page.
  function scheduleRender(){pendingRender=true;clearTimeout(renderTimer);renderTimer=setTimeout(flushRender);}
  // Every deferred redraw leaves through here: composer text, caret and scroll survive.
  function flushRender(force=false){
    if(!pendingRender||!state||document.hidden||modalOpen||searchComposing||(route.name==='providers'&&(!force||view.querySelector?.('.model-repo'))))return;
    if(route.name==='moments'&&document.querySelector('.moment-comment-bar'))return;
    if(route.name==='role-persona-detail'&&view.querySelector('.rp-archive')&&window.PipiPersonas?.keepDetail?.(route.arg)){
      pendingRender=false;return;
    }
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
  function chatProgressLabel(progress,slow=false){
    const {phase,operation,startedAt,enqueuedAt,canCancel}=progress||{};
    const show=slow||Boolean(phase&&phase!=='writing'),stop=show&&(canCancel??slow);
    const label={queued:'正在等待回复',preparing:'正在整理对话',model:operation==='fallback'?'备用模型回复中':operation==='retry'?'正在重试':'正在生成回复',reasoning:'正在整理回复',tool:'正在处理操作',media:operation==='voice'?'正在生成语音':operation==='image'?'正在生成图片':'正在准备媒体',delivering:'正在发送回复'}[phase];
    const at=phase==='queued'?enqueuedAt:startedAt;
    let elapsed='';
    if(show&&Number.isFinite(at)){
      const seconds=Math.max(0,Math.floor((Date.now()-at)/1000));
      elapsed=' · '+(seconds<60?seconds+'秒':Math.floor(seconds/60)+'分'+seconds%60+'秒');
    }
    const text=slow&&canCancel===undefined?'对方回复较慢，正在重试…':label?label+elapsed:'';
    return {show,stop,text,elapsed:stop?elapsed:''};
  }
  function paintChatProgress(roleId){
    if(route.name!=='chat'||route.arg!==roleId)return;
    const slow=slowReplyRole===roleId,progress=activeChatProgress?.roleId===roleId?activeChatProgress:null;
    const list=view.querySelector('#chat-messages');
    if(list?.querySelector&&(progress?.snapshot?.content||list.querySelector('[data-generating]'))){
      const node=list.querySelector('[data-generating]');
      if(!node||node.dataset.generating!==progress?.run_id||progress?.phase!=='model'||node.querySelector('.message-bubble')?.textContent!==progress.snapshot?.content)patchChatRows(list);
    }
    const title=view.querySelector('[data-chat-title]'),status=view.querySelector('.chat-retry-status'),typing=Boolean(window.PipiEngine?.isTyping(roleId));
    if(title)title.textContent=typing?'对方正在输入…':roleName(roleById(roleId));
    view.querySelector(':scope > .topbar h2')?.classList.toggle('is-typing',typing);
    if(status){
      const line=chatProgressLabel(progress,slow);
      status.hidden=!line.show;
      view.querySelector(':scope > .topbar')?.classList.toggle('chat-progress-head',!status.hidden);
      const text=status.querySelector('[data-chat-progress-text]'),cancel=status.querySelector('[data-chat-cancel]');
      text.hidden=line.stop;text.textContent=line.text;
      cancel.hidden=!line.stop;cancel.title=line.stop?line.text:'';
      status.querySelector('[data-chat-elapsed]').textContent=line.elapsed;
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
      const progress=activeChatProgress?.roleId===roleId?activeChatProgress:null;
      const result=progress?.run_id?await api('/api/chat/runs/'+encodeURIComponent(progress.run_id)+'/cancel',{}):
        await api('/api/engine/chat-cancel',{roleId,startedAt:progress?.startedAt});
      if(result.state)receiveState(result.state);
      await syncChatProgress();
    }catch(error){if(button.isConnected)toast(error.message);}
    finally{button.disabled=false;}
  }
  function syncVisibleChatRead(){
    if(document.documentElement?.dataset?.pipiPortraitRequired==='true')return;
    if(!sessionWritable()||window.PipiPageState?.hasPendingChat?.()||typeof document.hasFocus==='function'&&!document.hasFocus()&&!window.PipiAndroidPage)return;
    const roleId=route.name==='chat'&&!document.hidden&&!modalOpen&&!childDialog?route.arg:null;
    if(!roleId||!roleById(roleId)?.unread||readRequests.has(roleId))return;
    const page=window.PipiStateSync?.client?.paging?.info(roleId);
    if(page?.endId||page?.loaded===false||view.dataset.chatRole!==roleId)return;
    const throughMessageId=state.messages.findLast(m=>m.roleId===roleId)?.id;
    // The route can change before the new conversation has rendered.
    if(!view.querySelector(throughMessageId?'#chat-messages [data-message="'+CSS.escape(throughMessageId)+'"]':'#chat-messages'))return;
    const payload={roleId,throughMessageId:throughMessageId||null};
    readRequests.add(roleId);
    act('conversation.read',payload).then(()=>{
      readRequests.delete(roleId);
      pendingRender=true;flushRender(true);
      if(!roleById(roleId)?.unread)window.PipiChatNotice?.navigated?.(roleId);
      else if(state.messages.findLast(m=>m.roleId===roleId)?.id!==throughMessageId)syncVisibleChatRead();
    }).catch(err=>{readRequests.delete(roleId);pendingRender=true;toast(err.message);});
  }
  async function refreshCsrf(requestEpoch,failedCsrf){
    if(csrfRefresh&&csrfRefresh.epoch===requestEpoch)return csrfRefresh.task;
    const task=(async()=>{
      let res,data;
      try{
        res=await window.PipiNetwork.request('/api/status',{method:'GET',credentials:'same-origin',cache:'no-store',isCurrent:()=>requestEpoch===authEpoch});
        data=await res.json();
      }catch(error){
        if(requestEpoch!==authEpoch||error?.stale)return {stale:true};
        return {ok:false};
      }
      if(requestEpoch!==authEpoch)return {stale:true};
      if(!res.ok||!data||typeof data.authenticated!=='boolean')return {ok:false};
      if(!data.authenticated){
        globalThis.window?.PipiStateSync?.reset();csrf='';state=null;window.PipiEngine?.stop();closeModal(false);renderAuth(false);
        return {stale:true};
      }
      if(sessionScope&&data.appSessionScope&&data.appSessionScope!==sessionScope){
        globalThis.window?.PipiStateSync?.reset();csrf='';state=null;window.PipiEngine?.stop();closeModal(false);renderAuth(false);bootAfterReset();
        return {stale:true};
      }
      if(typeof data.csrfToken==='string'&&data.csrfToken&&data.csrfToken!==failedCsrf){
        csrf=data.csrfToken;
        return {ok:true};
      }
      return {ok:false};
    })();
    csrfRefresh={epoch:requestEpoch,task};
    try{return await task;}finally{if(csrfRefresh?.task===task)csrfRefresh=null;}
  }
  async function api(path, body, method, internal=false,requestOptions={}) {
    const {suppressFailure=false,__csrfRetried=false,...netOptions}=requestOptions||{};
    if(/^\/api\/(?:engine\/models\/(?:test|list)|voice\/(?:speak|transcribe))$/.test(path)){
      const ai=state?.settings?.ai,assign=ai?.assign;
      const selected=path==='/api/voice/speak'?assign?.tts:path==='/api/voice/transcribe'?
        (body?.messageId?window.PipiChatReadiness?.voiceModelId(ai)||assign?.stt:assign?.stt):body?.modelId;
      if(netOptions.timeoutSeconds==null)netOptions.timeoutSeconds=body?.timeoutSeconds??body?.model?.timeoutSeconds??ai?.models?.find(m=>m.id===selected)?.timeoutSeconds;
    }
    const requestEpoch=authEpoch,verb = method || (body === undefined ? 'GET' : 'POST');
    if(verb!=='GET'&&!['/api/status','/api/login','/api/setup','/api/logout'].includes(path)&&!sessionWritable()){hintOfflineWrite();throw Object.assign(new Error('当前为离线只读模式，文字草稿会保存在本机；联网后请再点击发送或保存。'),{code:'OFFLINE_READ_ONLY'});}
    const sync=internal?null:globalThis.window?.PipiStateSync?.client;
    if(sync&&verb==='GET'&&/^\/api\/state(?:\?|$)/.test(path))return sync.refresh(state?.revision??null,suppressFailure?{suppressFailure:true}:null);
    const sentCsrf=verb!=='GET'?csrf:'';
    const headers={...(body!==undefined?{'Content-Type':'application/json'}:{}),...(sentCsrf?{'X-CSRF-Token':sentCsrf}:{}),...(sync?sync.headers():{})};
    const previousChatEpoch=typeof chatEpoch==='string'?chatEpoch:'';
    const chatWrite=verb==='POST'&&(/^\/api\/chat(?:\/(?:send|retry|edit-retry|receipts|local-outbox))?$/.test(path)||path==='/api/action'&&body?.payload?.expectedFailureId!==undefined);
    const deviceId=verb!=='GET'&&window.PipiChatNotice?.deviceId?.();
    if(deviceId){
      headers['X-Pipi-Device-Id']=deviceId;
      headers['X-Pipi-Inline-Tail']='1';
    }
    if(chatWrite&&previousChatEpoch)headers['X-Pipi-Chat-Epoch']=previousChatEpoch;
    if(path==='/api/engine/models')headers['X-Pipi-Model-Page']='card-save';
    const offlineEpoch=connection.offlineEpoch;
    const requestStamp=window.PipiLocalCache?.ticket?.(),networkRequest=()=>window.PipiNetwork.request(path,{method:verb,credentials:'same-origin',headers,...(body===undefined?{}:{body:JSON.stringify(body)}),...netOptions,
      onUnanswered:verb==='POST'&&/^\/api\/chat(?:\/(?:send|edit-retry|retry))?$/.test(path)?()=>{if(requestEpoch===authEpoch)void window.PipiEngine?.probeFeed?.();}:null,
      isCurrent:()=>requestEpoch===authEpoch,readAction:path==='/api/action'&&body?.type==='conversation.read'});
    const earlyStatus=path==='/api/status'&&verb==='GET'?window.PipiLocalCache?.takeStatus?.():null;
    let response,statusRetried=false;
    const retryClearedStatus=error=>earlyStatus&&!statusRetried&&!netOptions.signal?.aborted&&requestEpoch===authEpoch&&(error.code==='NETWORK_TIMEOUT'||error.name==='AbortError'||requestStamp!==window.PipiLocalCache?.ticket?.()&&error.stale);
    try{
      try{response=await(earlyStatus||networkRequest());}
      catch(error){if(!retryClearedStatus(error))throw error;statusRetried=true;response=await networkRequest();}
    }catch(cause){if(requestEpoch===authEpoch&&!cause.stale&&cause.name!=='AbortError'&&!suppressFailure)connection.failure(path,cause);if(cause.stale||cause.code==='NETWORK_TIMEOUT'||cause.name==='AbortError')throw cause;throw Object.assign(new Error('网络连接失败，请检查网络后重试',{cause}),{code:'NETWORK_ERROR'});}
    let result;
    try{result=await response.json();}
    catch(error){
      if(retryClearedStatus(error)){statusRetried=true;response=await networkRequest();result=await response.json();}
      else{
        if(path==='/api/status'&&verb==='GET'&&response.status===200&&error.name==='SyntaxError'){
          throw Object.assign(new Error('当前无线网可能需要网页登录认证'),{code:'CAPTIVE_PORTAL',status:200});
        }
        if(requestEpoch===authEpoch&&!suppressFailure){
          if(error.name==='SyntaxError')connection.response(path,response,offlineEpoch);
          else connection.failure(path,error);
        }
        if(error.stale||error.code==='NETWORK_TIMEOUT'||error.code==='NETWORK_ERROR'||error.name==='AbortError')throw error;
        throw Object.assign(new Error('服务器返回了无法读取的响应，请稍后重试'),{
          ...(chatWrite&&response.ok?{code:'NETWORK_ERROR'}:{}),status:response.status,
          retryAfter:Number(response.headers?.get?.('Retry-After'))||undefined
        });
      }
    }
    if(requestEpoch!==authEpoch){const error=new Error('登录状态已变化，请重新操作');error.stale=true;throw error;}
    connection.response(path,response,offlineEpoch);
    if(response.ok&&/^\/api\/(?:chat|sync|state)(?:[/?]|$)/.test(path))globalThis.window?.PipiMessageLimit?.storage?.(response.headers?.get?.('X-Pipi-Storage-Low')==='1');
    if (result.csrfToken) csrf = result.csrfToken;
    if(response.ok&&result.appSessionScope)bindMedia(result.appSessionScope);
    if(typeof observeChatEpoch==='function'){
      observeChatEpoch(response,previousChatEpoch);
      if(chatWrite&&previousChatEpoch&&previousChatEpoch!==chatEpoch)
        throw Object.assign(new Error('消息未发送，请稍后重试。'),{code:'CHAT_RESTORED'});
    }
    if(sync&&response.status!==401){
      try{result=await sync.accept(result);}
      catch(error){
        // An accepted write remains delivered even when the subsequent
        // read is interrupted. Only refresh state, never repeat that write.
        if(!response.ok||!chatWrite||!result.messageId||requestEpoch!==authEpoch)throw error;
        void window.PipiEngine?.syncState?.();
        result={messageId:result.messageId,accepted:true};
      }
    }
    if(requestEpoch!==authEpoch){const error=new Error('登录状态已变化，请重新操作');error.stale=true;throw error;}
    if (!response.ok) {
      if (result.state) setState(result.state);
      if (response.status === 403 && result.code === 'CSRF' && !__csrfRetried && verb !== 'GET' && !['/api/login','/api/setup','/api/logout'].includes(path) && !netOptions.signal?.aborted) {
        const refreshed = await refreshCsrf(requestEpoch, sentCsrf);
        if (refreshed.stale) throw Object.assign(new Error('登录状态已变化，请重新操作'), {stale: true});
        if (refreshed.ok && requestEpoch === authEpoch) return api(path, body, method, internal, {...requestOptions, __csrfRetried: true});
      }
      if (response.status === 401 && !['/api/login','/api/setup'].includes(path) && !(path==='/api/account/password'&&result.code==='INVALID_PASSWORD')) { globalThis.window?.PipiStateSync?.reset();csrf = ''; state = null; window.PipiEngine?.stop(); closeModal(false); renderAuth(false); }
      const error = new Error(result.error || `请求失败（${response.status}）`); error.status = response.status; error.state = result.state;
      error.code = result.code;
      if(result.code==='CHAT_MEDIA_MISSING')error.missingFields=result.missingFields;
      if (Array.isArray(result.probeResults)) error.probeResults = result.probeResults;
      error.retryAfter = result.retryAfter||Number(response.headers?.get?.('Retry-After'))||undefined;
      if(response.status===429)error.rateTier=response.headers?.get?.('X-Pipi-Rate-Tier');
      if (result.code === 'PROVIDER_KEY_CHANGED') error.keyRevisions = result.keyRevisions;
      throw error;
    }
    if(path==='/api/logout')globalThis.window?.PipiStateSync?.reset();
    return result;
  }
  async function apiRaw(path, body, contentType='application/octet-stream', method='POST', csrfRetried=false) {
    const previousChatEpoch=typeof chatEpoch==='string'?chatEpoch:'';
    if(!sessionWritable()){hintOfflineWrite();throw Object.assign(new Error('当前为离线只读模式，联网后请再上传或发送。'),{code:'OFFLINE_READ_ONLY'});}
    const requestEpoch=authEpoch,offlineEpoch=connection.offlineEpoch;
    const sync=globalThis.window?.PipiStateSync?.client;
    const sentCsrf=csrf;
    let response;try{response=await window.PipiNetwork.request(path, {method,credentials:'same-origin',headers:{'Content-Type':contentType,...(sentCsrf?{'X-CSRF-Token':sentCsrf}:{}),...(sync?sync.headers():{})},body,isCurrent:()=>requestEpoch===authEpoch});}catch(cause){if(requestEpoch===authEpoch&&!cause.stale&&cause.name!=='AbortError')connection.failure(path,cause);if(cause.code==='NETWORK_TIMEOUT'||cause.name==='AbortError')throw cause;throw Object.assign(new Error('网络连接失败，请检查网络后重试',{cause}),{code:'NETWORK_ERROR'});}
    let result;
    try { result = await response.json(); }
    catch (error) {
      if(requestEpoch===authEpoch){if(error.name==='SyntaxError')connection.response(path,response,offlineEpoch);else connection.failure(path,error);}
      if(error.code==='NETWORK_TIMEOUT'||error.code==='NETWORK_ERROR'||error.name==='AbortError')throw error;
      if (response.status === 413) throw Object.assign(new Error('上传文件超过服务器或反向代理大小限制（HTTP 413），请缩小文件或调大代理体积上限'), {status: 413});
      throw new Error('服务器返回了无法读取的响应，请稍后重试');
    }
    if(requestEpoch!==authEpoch){const error=new Error('登录状态已变化，请重新操作');error.stale=true;throw error;}
    connection.response(path,response,offlineEpoch);
    if (result.csrfToken) csrf = result.csrfToken;
    if(typeof observeChatEpoch==='function')observeChatEpoch(response,previousChatEpoch);
    if(sync&&response.status!==401)result=await sync.accept(result);
    if(requestEpoch!==authEpoch){const error=new Error('登录状态已变化，请重新操作');error.stale=true;throw error;}
    if (!response.ok) {
      if (result.state) setState(result.state);
      const streamBody = typeof ReadableStream === 'function' && body instanceof ReadableStream;
      if (response.status === 403 && result.code === 'CSRF' && !csrfRetried && !streamBody && method !== 'GET') {
        const refreshed = await refreshCsrf(requestEpoch, sentCsrf);
        if (refreshed.stale) throw Object.assign(new Error('登录状态已变化，请重新操作'), {stale: true});
        if (refreshed.ok && requestEpoch === authEpoch) return apiRaw(path, body, contentType, method, true);
      }
      if (response.status === 401) { globalThis.window?.PipiStateSync?.reset();csrf = ''; state = null; window.PipiEngine?.stop(); closeModal(false); renderAuth(false); }
      const error = new Error(result.error || `请求失败（${response.status}）`); error.status = response.status; error.code = result.code; throw error;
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
      if(edit.recalled||edit.deleted)rows=rows.map(row=>{
        if(edit.recalled?.id===row.id)return edit.recalled;
        const quote=row.meta?.quote;
        if(!quote?.messageId||!(edit.deleted?.has(quote.messageId)||quote.messageId===edit.recalled?.id))return row;
        return {...row,meta:{...row.meta,quote:{unavailable:edit.deleted?'deleted':'recalled'}}};
      });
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
  function conversationDraft(roleId){
    const outboxIds=new Set();
    for(const sends of [pendingSends,failedSends])for(const [id,row] of sends)if(row.roleId===roleId)outboxIds.add(id);
    return {roleId,requestId:crypto.randomUUID(),
      outboxIds:[...outboxIds],
      throughMessageId:messagesForRole(roleId).at(-1)?.id??null,
      throughPaymentId:state.wallet?.transactions?.findLast(t=>t.roleId===roleId)?.id??null};
  }
  async function act(type,payload={},paint=refresh){
    if((type==='moment.create'||type==='moment.comment'||(type==='favorite.save'||type==='ledger.save')&&!payload.id)&&!payload.requestId)
      throw Error('提交编号缺失，请重新打开编辑页面');
    const key=type+':'+(payload.id||payload.roleId||''),running=optimisticEdits.get(key);
    if(running)return running.request;
    const edit=sessionWritable()?optimisticEdit(type,payload):null;
    const request=api('/api/action',{type,payload});
    if(edit){optimisticEdits.set(key,{...edit,request});paint();}
    try{
      const result=await request;
      if(['conversation.clear','conversation.delete','role.delete'].includes(type)){
        const roleId=type==='role.delete'?payload.id:payload.roleId;
        // A late acknowledgement must not discard newer offline drafts.
        const ids=type==='role.delete'?null:new Set(payload.outboxIds),binding=outboxBinding();
        try{
          if(binding&&!ids)await outboxStore(binding,{op:'clear',roleId});
          else if(binding?.mode==='server')await Promise.all([...ids].map(id=>outboxStore(binding,{op:'remove',roleId,id})));
        }catch{toast('本机待发记录清理失败，请检查存储空间。');}
        for(const [key,item] of failedSends)if(item.roleId===roleId&&(!ids||ids.has(key)))failedSends.delete(key);
        for(const [key,item] of pendingSends)if(item.roleId===roleId&&(!ids||ids.has(key)))item.cancelled=true;
        window.PipiFeatures?.saveFailedDrafts?.();
      }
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
  function trackModalHistory(nested=false){
    if(overlayBackPending){if(nested)queuedNestedDepth++;return;}
    if(nested||!history.state?.overlay)history.pushState({pipi:true,route:{...route},stack:[...navStack],overlay:true,overlayDepth:nested?(history.state?.overlayDepth||1)+1:1},'');
  }
  // A native dialog within a page owns one history entry, just like other
  // nested overlays. Back dismisses this layer before touching its parent.
  function openChildDialog(dialog){
    if(overlayBackPending||childDialog||!dialog?.isConnected)return false;
    globalThis.PipiPrepareDialog?.(dialog);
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
  function closeChildDialog(fromHistory=false,immediate=false){
    if(!childDialog)return false;
    const entry=childDialog,{dialog}=entry;
    if(entry.exit){
      if(fromHistory)entry.exit.fromHistory=true;
      if(immediate||!dialog.open)entry.exit.finish();
      return true;
    }
    if(!immediate&&dialog.open&&dialog.animate&&!reduceMotion.matches){
      const drawer=dialog.matches('.schedule-wardrobe-dialog,.pipi-picker-native');
      entry.exit=animateExit(dialog,drawer?'drawer':'fade',drawer?140:120,fromHistory,finish,false);
    }else finish(fromHistory);
    return true;

    function finish(consumed){
      if(childDialog!==entry)return;
      childDialog=null;
      entry.controller.abort();
      if(dialog.open)dialog.close();
      entry.onClose?.();
      if(!consumed&&history.state?.childDialog===entry.id&&!overlayBackPending)beginOverlayBack();
    }
  }
  function animateExit(sheet,kind,duration,fromHistory,onClose,root=true){
    const page=kind==='right'||kind==='down';
    const options={duration,easing:page?'cubic-bezier(0.22, 1, 0.36, 1)':'ease-in',fill:'forwards'};
    const style=getComputedStyle(sheet);
    // Interrupt an unfinished entrance at its current position. Full-page
    // glass surfaces must only translate, never cross-fade with their parent.
    let frames=[{opacity:style.opacity},{opacity:0}];
    if(page)frames=[{transform:style.transform==='none'?'translate3d(0,0,0)':style.transform},
      {transform:kind==='down'?'translate3d(0,100%,0)':'translate3d(100%,0,0)'}];
    if(kind==='drawer')frames=[{transform:style.transform,opacity:style.opacity},{transform:'translateY(30px)',opacity:0}];
    const animation=sheet.animate(frames,options),animations=[animation];
    if(root&&!page){
      const mask=overlay.querySelector(':scope > .overlay-mask,:scope > .classic-entry-backdrop');
      if(mask)animations.push(mask.animate([{opacity:getComputedStyle(mask).opacity},{opacity:0}],options));
      else if(kind==='drawer'&&!overlay.querySelector(':scope > .modal-parent-underlay')){
        const backgroundColor=getComputedStyle(overlay).backgroundColor;
        if(backgroundColor!=='rgba(0, 0, 0, 0)')animations.push(overlay.animate([{backgroundColor},{backgroundColor:'transparent'}],options));
      }
    }
    if(kind==='menu'){
      sheet.style.pointerEvents='none';
      const dismiss=overlay.querySelector(':scope > .menu-dismiss');
      if(dismiss)dismiss.style.pointerEvents='none';
    }
    if(sheet.matches('dialog'))sheet.classList.add('dialog-exiting');
    sheet.setAttribute('inert','');
    let resolve,finished=false;
    const exit={fromHistory,finish,done:new Promise(done=>{resolve=done;})};
    // Background WebViews can suspend the animation timeline. Opening another
    // layer also calls finish synchronously before taking a parent snapshot.
    const timer=setTimeout(finish,350);
    animation.onfinish=animation.oncancel=()=>finish();
    return exit;

    function finish(notify=true){
      if(finished)return;
      finished=true;
      clearTimeout(timer);
      animation.onfinish=animation.oncancel=null;
      for(const item of animations)item.cancel();
      sheet.removeAttribute('inert');
      sheet.classList.remove('dialog-exiting');
      if(sheet.sheetExit===exit)delete sheet.sheetExit;
      resolve();
      if(notify)onClose(exit.fromHistory);
    }
  }
  function animateOverlayExit(sheet,fromHistory,finish){
    if(sheet.matches('.moment-selection-page'))return animateExit(sheet,'down',200,fromHistory,finish);
    if(sheet.matches('.alert-dialog,.life-crop-dialog'))return animateExit(sheet,'fade',140,fromHistory,finish);
    if(sheet.matches('.image-viewer:not(.is-dismissing)'))return animateExit(sheet,'fade',150,fromHistory,finish);
    if(sheet.matches('.top-menu,.bubble-menu'))return animateExit(sheet,'menu',110,fromHistory,finish);
    if(sheet.matches('.life-view-dialog:not(.pt-settings-sheet)')||
       sheet.matches('.wardrobe-import-dialog:not(.pt-settings-sheet)')&&matchMedia('(min-width:700px)').matches)
      return animateExit(sheet,'fade',140,fromHistory,finish);
    if(sheet.matches('.sheet-actions,.pipi-picker-sheet:not(dialog),.model-sheet,.usage-sheet,.pt-settings-sheet.page-editor,.classic-entry-sheet,.contact-remark-editor,.chat-background-editor,.wardrobe-import-dialog,.voice-confirm-card'))
      return animateExit(sheet,'drawer',160,fromHistory,finish);
    if(sheet.matches('.page-editor'))return animateExit(sheet,'right',200,fromHistory,finish);
  }
  // Successful discard also consumes retained parent entries; Cancel restores
  // the parent's existing DOM and consumes only the top layer.
  function closeModal(notifyClose=true,fromHistory=false) {
    if(notifyClose!==false&&(modalSaveInProgress||overlay.querySelector?.(':scope > .alert-dialog #alert-confirm')?.disabled)){if(fromHistory)trackModalHistory(Boolean(history.state?.overlay));return;}
    // Only intercept a user dismissal of the top editor. Its picker and the
    // confirmation have their own history entries. A committed save calls closeModal(false).
    const editor=notifyClose!==false&&modalOpen&&overlay.querySelector?.(':scope > .page-editor > .modal-form[data-confirm-discard]');
    if(editor?.dataset?.confirmDiscard&&editor.initialEditState!==undefined&&editableFormState(editor)!==editor.initialEditState){
      if(overlayBackPending){
        afterOverlayBack().then(()=>{
          if(editor.isConnected&&editor.matches('#overlay > .page-editor > .modal-form'))closeModal();
        });
        return;
      }
      // A browser Back already consumed the editor entry. Restore it before
      // pushing the prompt, so another Back just resumes the same draft.
      if(fromHistory)trackModalHistory(Boolean(history.state?.overlay));
      confirmDialog('放弃这次修改？',editor.dataset.confirmDiscard,()=>{},'放弃修改',{cancelLabel:'继续编辑'});
      return;
    }
    const sheet=overlay.lastElementChild;
    if(notifyClose!==false&&sheet?.sheetExit){
      // Browser Back may have consumed the entry during a mask dismissal.
      if(fromHistory)sheet.sheetExit.fromHistory=true;
      return;
    }
    if(notifyClose===false)sheet?.sheetExit?.finish(false);
    else if(!childDialog&&sheet?.animate&&!reduceMotion.matches){
      const exit=animateOverlayExit(sheet,fromHistory,consumed=>{
        if(sheet.parentElement===overlay)finishClose(consumed);
      });
      if(exit){sheet.sheetExit=exit;return;}
    }
    finishClose(fromHistory);
    function finishClose(fromHistory){
      const hadModal=modalOpen,callback=modalCloseCallback;
      // A native picker can sit above another child. Forced teardown must
      // consume both entries and leave no detached dialog as the back target.
      let childDepth=0;
      while(childDialog){
        if(!childDialog.exit?.fromHistory&&history.state?.childDialog)childDepth++;
        closeChildDialog(true,true);
      }
      modalCloseCallback=null;
      overlay.classList.remove('has-contact-remark','has-chat-background');
      overlay.replaceChildren();
      syncOverlayState();
      modalOpen=false;
      if(modalReturnFocus?.isConnected)modalReturnFocus.focus({preventScroll:true});
      modalReturnFocus=null;
      if(hadModal&&!fromHistory&&history.state?.overlay){
        if(overlayBackPending){
          if(queuedNestedDepth&&notifyClose!==false)queuedNestedDepth--;
          else{queuedNestedDepth=0;overlayCloseQueued=notifyClose===false?'all':true;}
        }else{
          const depth=(notifyClose===false?(history.state.overlayDepth||1):1)+childDepth;
          beginOverlayBack(-depth);
        }
      }
      if(notifyClose!==false&&typeof callback==='function')callback();
      if(hadModal&&state)scheduleRender();
      globalThis.window?.PipiExpiry?.sync();
    }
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
      if(overlay.lastElementChild?.sheetExit){event.preventDefault();event.stopImmediatePropagation();return;}
      if(outside&&(!valid&&event.detail!==0||modalSaveInProgress||overlay.querySelectorAll?.('.modal-form[aria-busy="true"]')?.length)){
        event.stopImmediatePropagation?.();return;
      }
      if(event.target===overlay&&sheet?.parentElement===overlay)closeModal();
    },true);
  }
  const settingsRoutes=new Set(['storage','account-security','engine-home','providers','engine-functions','engine-module','engine-usage','role-config','life-workbench','role-stickers','role-reminders','role-references','role-schedule','memories','role-personas','role-persona-detail','stickers','voice-warehouse']);
  const emptySettingsValues=new Set(['待补充','选择音色','未选择','未设置','未填写','点击填写转述要求']);
  function syncChoiceStates(root){
    for(const row of root.querySelectorAll('.skin-option,.pt-model-option,.choice-row,.rp-choice,.lm-scope-row'))row.classList.toggle('is-selected',Boolean(row.querySelector('input:checked')));
    for(const node of root.querySelectorAll('.life-archive-preview,[data-voice-name],.caption-prompt-preview,.preference-value'))node.classList.toggle('is-empty',!node.textContent.trim()||emptySettingsValues.has(node.textContent.trim()));
    for(const value of root.querySelectorAll('.cell-value'))value.classList.toggle('waterdrop-empty-value',['未填写','未设置','未配置'].includes(value.textContent.trim()));
  }
  function syncOverlayState(){
    const settings=view.classList.contains('pt-settings-view');
    overlay.classList.toggle('pt-settings-overlay',settings);
    for(const sheet of overlay.querySelectorAll(':scope > .page-editor,:scope > .sheet-actions,:scope > .alert-dialog')){
      sheet.classList.toggle('pt-settings-sheet',settings&&!sheet.classList.contains('rp-writer')&&!sheet.classList.contains('pat-page'));
      // Only dismissible bottom sheets use the handle. Full-page navigation
      // and confirmation dialogs keep their own return and decision controls.
      if(sheet.dataset?.navigation==='cancel'&&sheet.matches?.('.model-sheet,.usage-sheet,.pt-settings-sheet,.classic-entry-sheet,.contact-remark-editor,.chat-background-editor'))sheet.classList.add('repo-sheet');
    }
    for(const [flag,selector]of [['has-model-sheet','.model-sheet'],['has-usage-sheet','.usage-sheet'],['has-contact-remark','.contact-remark-editor'],['has-chat-background','.chat-background-editor'],['has-overlay-mask','.overlay-mask'],['has-settings-editor','.pt-settings-sheet.page-editor']])overlay.classList.toggle(flag,Boolean(overlay.querySelector(':scope > '+selector)));
    syncChoiceStates(overlay);
  }
  function positionSettingsFrame(){
    const frame=document.querySelector('.phone-shell'),outer=frame.getBoundingClientRect();
    const scale=frame.offsetWidth?outer.width/frame.offsetWidth:1;
    const left=outer.left+frame.clientLeft*scale,top=outer.top+frame.clientTop*scale;
    const width=frame.clientWidth*scale,height=frame.clientHeight*scale;
    for(const [key,value]of Object.entries({left,top,right:innerWidth-left-width,bottom:innerHeight-top-height,width,height}))document.body.style.setProperty('--pt-dialog-'+key,value+'px');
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
  document.addEventListener('change',event=>{const row=event.target.closest('.skin-option,.pt-model-option,.choice-row,.rp-choice,.lm-scope-row');if(row)syncChoiceStates(row.parentElement);});
  window.addEventListener('pipi:skin-change',()=>{
    if(!state)return;
    chatsPreviewMetrics=null;
    viewStack.invalidate();
    const top=view.querySelector('.content')?.scrollTop||0;
    delete view.dataset.route;delete view.dataset.renderedSkin;refresh();
    const content=view.querySelector('.content');if(content)content.scrollTop=top;
  });
  window.addEventListener('resize',positionSettingsFrame);
  if(window.ResizeObserver)new ResizeObserver(positionSettingsFrame).observe(document.querySelector('.phone-shell'));
  function openModal(title, html, onSubmit, submitLabel = '保存', onClose, navigation = 'cancel', {lockWhileSaving=false,animate=true}={}) {
    overlay.lastElementChild?.sheetExit?.finish();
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
    trackModalHistory(true);
    mountModalParent(parent);
  }
  function captureModalParent(){
    overlay.lastElementChild?.sheetExit?.finish();
    if(!modalOpen||!overlay.querySelector('.modal-sheet,.image-viewer'))return null;
    const parent={nodes:[...overlay.childNodes],focus:modalReturnFocus,active:document.activeElement,close:modalCloseCallback};
    const lifeBody=overlay.querySelector(':scope > .life-view-dialog .modal-body');
    if(lifeBody){
      const top=lifeBody.scrollTop;
      parent.restoreLifeScroll=()=>{lifeBody.scrollTop=top;};
    }
    const form=overlay.querySelector(':scope > .page-editor > .modal-form[data-confirm-discard]');
    if(form?.dataset?.confirmDiscard){
      const body=form.querySelector('.modal-body'),top=body.scrollTop;
      const field=form.querySelector('textarea');
      if(!form.contains(parent.active))parent.active=form.querySelector('[data-close]');
      const cursor=field&&{start:field.selectionStart,end:field.selectionEnd,direction:field.selectionDirection,top:field.scrollTop};
      parent.restoreEditor=()=>{
        if(field){
          field.setSelectionRange(cursor.start,cursor.end,cursor.direction);
          field.scrollTop=cursor.top;
        }
        body.scrollTop=top;
      };
    }
    return parent;
  }
  function mountModalParent(parent){
    if(!parent)return;
    for(const node of parent.nodes)node.classList?.add('page-restored');
    const underlay=document.createElement('div');
    underlay.className=parent.restoreEditor?'modal-parent-underlay has-draft-editor':'modal-parent-underlay';
    underlay.style.cssText='position:absolute;top:0;right:0;bottom:0;left:0;display:flex;align-items:flex-end;justify-content:center;pointer-events:none';
    underlay.inert=true;underlay.setAttribute('aria-hidden','true');
    underlay.append(...parent.nodes);overlay.prepend(underlay);
    parent.restoreEditor?.();
    parent.restoreLifeScroll?.();
  }
  function restoreModalParent(parent){
    for(const node of parent.nodes)node.classList?.add('page-restored');
    overlay.replaceChildren(...parent.nodes);syncOverlayState();
    modalOpen=true;modalReturnFocus=parent.focus;modalCloseCallback=parent.close;
    if(parent.active?.isConnected)parent.active.focus({preventScroll:true});
    else overlay.querySelector('button,input,textarea,select')?.focus({preventScroll:true});
    parent.restoreEditor?.();
    parent.restoreLifeScroll?.();
    window.Pipi?.syncNativeChrome?.();
  }
  function pickFiles({accept, multiple=false, capture, id}, receive) {
    // WebKit needs input.click() inside the original tap. Only defer delivery.
    systemFilePicker?.remove();
    const opened=route, epoch=authEpoch;
    const input=Object.assign(document.createElement('input'),{type:'file',hidden:true,accept,multiple});
    if(id)input.id=id;
    if(capture)input.setAttribute('capture',capture);
    systemFilePicker=input;
    const current=()=>opened===route&&epoch===authEpoch;
    const cleanup=()=>{
      input.onchange=input.oncancel=null;
      input.remove();
      if(systemFilePicker===input)systemFilePicker=null;
    };
    input.onchange=input.oncancel=async event=>{
      const active=systemFilePicker===input;
      const files=event?.type==='cancel'?[]:[...input.files];
      cleanup();
      if(!active)return;
      await afterOverlayBack();
      if(current())await receive(files,current);
    };
    document.body.append(input);
    try{input.click();}catch(error){cleanup();throw error;}
  }
  function actionSheet(caption, actions) {
    const parent=captureModalParent();modalCloseCallback=parent?()=>restoreModalParent(parent):null;
    modalReturnFocus=document.activeElement;modalOpen = true;
    trackModalHistory(!!parent);
    const buttons=actions.map((a,i)=>{
      const pressed=typeof a.selected==='boolean'?` aria-pressed="${a.selected}"`:'';
      const control=a.cancel?'data-action-cancel data-close':`data-sheet="${i}"`;
      return `<button class="sheet-action ${a.danger?'danger':''}" ${control}${pressed}>${a.selected?icons.check:(a.icon||'')}${esc(a.label)}</button>`;
    });
    overlay.innerHTML = `<div class="overlay-mask" data-close></div><div class="sheet-actions model-menu" role="dialog" aria-modal="true" aria-label="操作菜单">${caption ? `<div class="sheet-caption">${esc(caption)}</div>` : ''}${buttons.join('')}</div>`;
    mountModalParent(parent);syncOverlayState();
    overlay.querySelectorAll(':scope > [data-close], :scope > .sheet-actions [data-close]').forEach(el => el.onclick = closeModal);
    queueMicrotask(()=>overlay.querySelector(':scope > .sheet-actions .sheet-action')?.focus({preventScroll:true}));
    overlay.querySelectorAll(':scope > .sheet-actions [data-sheet]').forEach(el => el.onclick = async () => {
      if(!el.isConnected||overlay.lastElementChild?.sheetExit)return;
      const action=actions[Number(el.dataset.sheet)];
      closeModal();
      try {
        if(action.pickFile)return action.pickFile();
        await afterOverlayBack();
        await action.run();
      } catch (err) { toast(err.message,false,'error'); }
    });
  }
  function openPickerSheet(title,content,bind){
    overlay.lastElementChild?.sheetExit?.finish();
    const focus=document.activeElement,markup=`<div class="pipi-picker-handle" aria-hidden="true"></div><h3 class="pipi-picker-title">${esc(title)}</h3>${content}`;
    let sheet;
    // Keep the form mounted. Moving it into an underlay loses the scroll
    // position and can change its layout under skin-specific selectors.
    if(modalOpen||childDialog||focus?.closest('dialog[open]')){
      if(overlayBackPending||modalSaveInProgress)return;
      const positions=Array.from(overlay.querySelectorAll('.modal-sheet,.modal-form,.modal-body,dialog[open],textarea'),el=>[el,el.scrollTop]).filter(([,top])=>top);
      const restoreScroll=()=>{for(const [el,top] of positions)if(el.isConnected&&el.scrollTop!==top)el.scrollTop=top;};
      const editing=focus?.matches('input,textarea,[contenteditable="true"]');
      if(editing)focus.blur();
      const parent=childDialog,dialog=document.createElement('dialog'),entry={dialog,id:++childDialogSequence,controller:new AbortController()};
      dialog.className='modal-sheet pipi-picker-sheet pipi-picker-native';dialog.setAttribute('aria-label',title);dialog.innerHTML=markup;overlay.append(dialog);childDialog=entry;
      globalThis.PipiPrepareDialog?.(dialog);
      history.pushState({...history.state,childDialog:entry.id},'');dialog.showModal();
      dialog.addEventListener('cancel',event=>{if(childDialog===entry){event.preventDefault();closeChildDialog();}},{signal:entry.controller.signal});
      entry.onClose=()=>{
        childDialog=parent?.dialog.isConnected&&parent.dialog.open?parent:null;
        dialog.remove();
        if(!editing&&focus?.isConnected)focus.focus({preventScroll:true});
        restoreScroll();
      };
      dialog.addEventListener('close',()=>{if(childDialog===entry)closeChildDialog();},{signal:entry.controller.signal});
      let outside=false;dialog.addEventListener('pointerdown',event=>{const box=dialog.getBoundingClientRect();outside=event.target===dialog&&(event.clientX<box.left||event.clientX>=box.right||event.clientY<box.top||event.clientY>=box.bottom);},{signal:entry.controller.signal});
      dialog.addEventListener('pointercancel',()=>{outside=false;},{signal:entry.controller.signal});
      dialog.addEventListener('click',event=>{
        const box=dialog.getBoundingClientRect();
        if(outside&&event.target===dialog&&(event.clientX<box.left||event.clientX>=box.right||event.clientY<box.top||event.clientY>=box.bottom))closeChildDialog();
        outside=false;
      },{signal:entry.controller.signal});
      sheet=dialog;sheet.closePicker=()=>{if(childDialog===entry)closeChildDialog();};
      restoreScroll();
    }else{
      modalCloseCallback=null;modalReturnFocus=focus;modalOpen=true;trackModalHistory();
      overlay.innerHTML=`<div class="overlay-mask pipi-picker-mask" data-close></div><section class="modal-sheet pipi-picker-sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">${markup}</section>`;
      syncOverlayState();sheet=overlay.querySelector(':scope > .pipi-picker-sheet');sheet.closePicker=()=>closeModal();
      overlay.querySelector(':scope > .pipi-picker-mask').onclick=sheet.closePicker;
    }
    sheet.querySelectorAll('[data-close]').forEach(button=>button.onclick=sheet.closePicker);bind(sheet);
    queueMicrotask(()=>{if(!sheet.isConnected)return;(sheet.querySelector('[aria-selected="true"]:not(:disabled),[aria-pressed="true"]:not(:disabled)')||sheet.querySelector('button:not(:disabled)')||sheet).focus({preventScroll:true});});
    return sheet;
  }
  function confirmDialog(title, description, callback, label = '确认', {destructive=true,keepParent=false,cancelLabel='取消',refreshAfter=true,clampTitle=false}={}) {
    const parent=captureModalParent();modalCloseCallback=parent?()=>restoreModalParent(parent):null;
    modalReturnFocus=document.activeElement;modalOpen=true;
    trackModalHistory(!!parent);
    overlay.innerHTML=`<div class="overlay-mask" data-close></div><section class="alert-dialog" role="alertdialog" aria-modal="true" aria-labelledby="alert-title" aria-describedby="alert-description"><h3 id="alert-title"${clampTitle?' class="alert-title-clamped"':''}>${esc(title.replace(/\?/g,'？'))}</h3><p id="alert-description">${esc(description)}</p><div class="modal-error" role="alert"></div><div class="alert-actions"><button data-close>${esc(cancelLabel)}</button><button class="${destructive?'danger ':''}modal-submit" id="alert-confirm">${esc(label)}</button></div></section>`;syncOverlayState();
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
        if(isCurrent()){if(keepParent)button.disabled=cancel.disabled=false;closeModal(keepParent);if(keepParent)await afterOverlayBack();if(refreshAfter)refresh();}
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
  function conversationTitle(unread){return unread?`屁屁机 (${unread>99?'99+':unread})`:'屁屁机';}
  function visibleUnreadCount(exceptRoleId) {
    return (state?.roles || []).map(displayRole).reduce((total, role) =>
      role.hidden || role.muted || role.id === exceptRoleId ? total : total + (Number(role.unread) || 0), 0);
  }
  function header(title, {back = false, right = '', centered = true} = {}) {
    const otherUnread=route.name==='chat'?visibleUnreadCount(route.arg):0;
    const chatProgress=route.name==='chat'&&!chatSelection;
    const progress=activeChatProgress?.roleId===route.arg?activeChatProgress:null,slow=slowReplyRole===route.arg;
    const line=chatProgress?chatProgressLabel(progress,slow):null,showProgress=line?.show;
    const heading=chatProgress?`<span data-chat-title>${esc(title)}</span><span class="chat-retry-status" ${showProgress?'':'hidden'}><span data-chat-progress-text ${line.stop?'hidden':''}>${esc(line.text)}</span><button type="button" data-chat-cancel aria-label="停止生成" title="${line.stop?esc(line.text):''}" ${line.stop?'':'hidden'}>停止生成<span data-chat-elapsed>${esc(line.elapsed)}</span></button></span>`:esc(title);
    const barClass=showProgress?'chat-progress-head':route.name==='moments'?'moments-topbar':route.name==='chat'&&chatSelection?'chat-selection-head':back===true&&!right&&route.name!=='chat'?'back-only':'';
    return `<header class="topbar ${barClass}"><div class="header-leading">${route.name==='chat'&&chatSelection?'<button class="nav-text" data-action="back" aria-label="取消多选">取消</button>':back ? `<button class="back-btn" data-action="back" aria-label="返回">${icons.back}${otherUnread?`<span class="chat-back-count">${otherUnread>99?'99+':otherUnread}</span>`:`<span>${back === true ? '' : esc(back)}</span>`}</button>` : ''}</div><h2 class="${centered?'title-centered':''}">${heading}</h2><div class="header-actions">${right}</div></header>`;
  }
  const iconButton = (icon, action, label) => `<button class="icon-btn" data-action="${esc(action)}" aria-label="${esc(label)}">${icons[icon] || ''}</button>`;
  function tabbar(active) {
    const unread = visibleUnreadCount();
    return `<nav class="bottom-tabs" aria-label="主要导航"><span class="waterdrop-dock-slider" aria-hidden="true" style="transform:translateX(${['chats','contacts','discover','me'].indexOf(active)*100}%)"></span>${[['chats','chat','消息'],['contacts','contacts','通讯录'],['discover','discover','发现'],['me','me','我']].map(([name,icon,label]) => `<button class="tab ${active===name?'active':''}" data-nav="${name}" ${active===name?'aria-current="page"':''}>${name==='chats'?icons.chat:(active===name?tabIcons[name].in:tabIcons[name].out)}${name==='chats'&&unread ? `<span class="tab-dot">${unread>99?'99+':unread}</span>`:''}<span class="tab-label">${label}</span></button>`).join('')}</nav>`;
  }
  const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');
  function hasPageDraft(){
    return route.name==='role-persona-detail'&&window.PipiPersonas?.hasUnsavedDraft?.()||route.name==='providers'&&window.PipiModels?.hasUnsavedDraft?.()||route.name==='role-config'&&window.PipiLife?.hasUnsavedDraft?.(route.arg)||
      route.name==='engine-module'&&route.arg!=='caption'&&window.PipiEngine?.hasModuleDraft?.(route.arg)||
      (route.name==='engine-home'||route.name==='engine-module'&&route.arg==='caption')&&window.PipiModels?.hasCaptionDraft?.();
  }
  function confirmPageLeave(leave){
    const opened=route,persona=route.name==='role-persona-detail';
    if(persona&&window.PipiPersonas?.busy?.()){toast('正在处理，请稍候');return;}
    confirmDialog(persona?'放弃当前修改？':'有未保存的修改',opened.name==='role-config'?'只会放弃当前页未保存的修改。设定仓库和世界书里已保存的内容不受影响。':'离开会放弃这个页面尚未保存的内容。',async isCurrent=>{
      if(!isCurrent()||route!==opened)return;
      closeModal(false);await afterOverlayBack();
      if(route!==opened)return;
      if(persona)window.PipiPersonas.discardDraft();
      else if(opened.name==='providers')window.PipiModels.reset();
      else if(opened.name==='role-config')window.PipiLife.discardDraft(opened.arg);
      else if(opened.name==='engine-module'&&opened.arg!=='caption')window.PipiEngine.discardModuleDraft(opened.arg);
      else window.PipiModels.discardCaptionDraft();
      view.dataset.keepAliveDirty='true';
      leave();
    },persona?'放弃离开':'放弃并离开',{destructive:false,cancelLabel:'继续编辑'});
  }
  function voiceWarehouseCount(){
    return Array.isArray(state.voiceWarehouse)?state.voiceWarehouse.length:state.voiceWarehouseCount;
  }
  function canUseCompactMetadata(name){
    if(name==='me')return voiceWarehouseCount()!==undefined||!sessionWritable();
    return ['chat','chats','contacts','discover','global-search','chat-search','android-keepalive','web-notifications'].includes(name);
  }
  function showView(name, arg, fromBack=false, replace=false) {
    if(modalSaveInProgress)return;
    const bubbleRole=window.PipiAndroidPage?.bubbleRole;
    if(bubbleRole&&((name==='chat'&&(arg?.roleId||arg?.id||arg)!==bubbleRole)||['chats','contacts','discover','me'].includes(name))){
      window.PipiAndroidPage.collapseBubble();
      return;
    }
    const visitingVoiceWarehouse=route.name==='role-persona-detail'&&name==='voice-warehouse'&&!fromBack&&!replace;
    const leavingPage=name!==route.name||['role-persona-detail','engine-module'].includes(name)&&arg!==route.arg||name==='role-config'&&(arg?.roleId||arg?.id||arg)!==route.arg;
    if(!fromBack&&!modalOpen&&leavingPage&&!visitingVoiceWarehouse&&hasPageDraft()){confirmPageLeave(()=>showView(name,arg,fromBack,replace));return;}
    const navSeq=(showView._seq=(showView._seq||0)+1);
    const blockedRoute=window.Pipi?.localModeRouteFallback?.(name,arg);
    if(blockedRoute){blockServerOnly();name=blockedRoute.name;arg=blockedRoute.arg;fromBack=false;replace=true;}
    nativePickedImage=null;
    if(state&&window.PipiStateSync?.needsMetadata?.()&&!canUseCompactMetadata(name)&&(sessionWritable()||!['settings','about'].includes(name))){
      if(!sessionWritable()){toast('这项资料需要联网后查看；已保存的聊天和草稿仍可使用。');return;}
      const epoch=authEpoch;void window.PipiStateSync.ensureMetadata().then(result=>{if(epoch!==authEpoch||navSeq!==showView._seq)return;setState(result.state);showView(name,arg,fromBack,replace);}).catch(error=>{if(!error.stale)toast(error.message);});return;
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
    if(name==='chat'&&arg?.fromCreation&&!fromBack){
      // Drop the creation flow's own history entries before pushing Chat. Render
      // Chats first so a predictive Back gesture has the same, up-to-date underlay.
      const depth=navStack.length;
      if(depth&&history.state?.pipi&&history.state.stack?.length===depth&&history.length>depth){
        navStack.length=0;
        queuedView={name,arg,fromBack,replace};
        beginOverlayBack(-depth);
        return;
      }
      chatFilter='all';chatsReturn=0;
      showView('chats');
    }
    if(!['providers','models','engine-home'].includes(name))guideOrigin=null;
    globalThis.window?.PipiPageState?.leaving(route);
    if(route.name==='role-persona-detail'&&name!==route.name&&!visitingVoiceWarehouse)window.PipiPersonas?.discardDraft?.();
    if(route.name==='voice-warehouse'&&name!==route.name&&window.PipiVoiceWarehouse&&window.PipiVoiceWarehouse.leave)window.PipiVoiceWarehouse.leave();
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
      const list=view.querySelector('#chat-messages');if(list?._readingFrame){cancelAnimationFrame(list._readingFrame);list._readingFrame=0;rememberChatReading(list);}if(list?.dataset.scrollReady==='true'){if(list.dataset.pinned==='true')chatScrolls.delete(route.arg);else chatScrolls.set(route.arg,list.scrollTop);}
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
    const prevRouteName=route.name;
    route = {name,arg:nextArg,...(name==='settings'&&fromBack?{scrollTop:history.state?.route?.scrollTop||0}:{})};
    if(!fromBack&&isRootTab)globalSearchTerm='';
    searchOpen = false; searchTerm = name==='contacts'&&fromBack?contactsReturn?.term||'':'';if(name==='contacts'&&!fromBack&&contactsReturn?.term)contactsReturn=null;
    const transition=viewStack.activate(route,navStack,fromBack);
    view=transition.element;
    const currentSkin=globalThis.document?.documentElement?.dataset?.skin||'';
    reuseViewLayer=transition.reused&&!view.dataset?.keepAliveDirty
      &&(fromBack||!['chat-search','global-search'].includes(name))
      &&(!view.dataset?.renderedSkin||!currentSkin||view.dataset.renderedSkin===currentSkin)
      &&(name!=='contacts'||(view.dataset?.contactsTerm||'')===searchTerm)
      &&(name!=='me'||typeof activeStatus!=='function'||!view.dataset?.statusActive||view.dataset.statusActive===String(Boolean(activeStatus())))
      &&(name!=='me'||!view.dataset||!view.dataset.voiceCount||view.dataset.voiceCount===String(voiceWarehouseCount()||0));
    if(name==='chat'&&transition.reused){
      if(view.dataset?.keepAliveDirty)delete view.dataset.chatRole;
      const list=view.querySelector('#chat-messages');if(list?.dataset.scrollReady==='true')resetChatViewportBaseline(list);
    }
    delete view.dataset.keepAliveDirty;
    if(!fromBack)history[replace||samePage||isRootTab?'replaceState':'pushState']({pipi:true,route:{...route},stack:[...navStack]},'');
    const momentsPosition=name==='moments'&&fromBack?history.state?.route?.momentsPosition:null;
    refresh({resetScroll:Boolean(momentsPosition)});
    if(isRootTab){
      const tabOrder=['chats','contacts','discover','me'];
      const prevIdx=tabOrder.indexOf(prevRouteName),nextIdx=tabOrder.indexOf(name);
      const slider=view.querySelector?.(':scope > .bottom-tabs .waterdrop-dock-slider');
      if(slider&&prevIdx>=0&&nextIdx>=0&&prevIdx!==nextIdx&&currentSkin==='waterdrop'&&!(typeof reduceMotion!=='undefined'&&reduceMotion?.matches)&&typeof slider.animate==='function'){
        slider.animate([{transform:'translateX('+(prevIdx*100)+'%)'},{transform:'translateX('+(nextIdx*100)+'%)'}],{duration:220,easing:'cubic-bezier(0.22, 1, 0.36, 1)'});
      }
    }
    if(momentsPosition)restorePagePosition(view.querySelector('.moments-content'),momentsPosition);
    transition.play();
    const afterTransition = () => {
      if(route.name!==name||(route.arg??null)!==(nextArg??null))return;
      if(name==='skins')refreshSkinActivation();
      if(name==='chat'){syncVisibleChatRead();syncChatProgress();}
    };
    if(viewStack?.isTransitioning?.()) viewStack.onSettled(afterTransition);
    else afterTransition();
    activateChatPages();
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
  // Android & modern Chromium handle viewport lock natively via CSS overscroll-behavior:none;
  // keeping a document-level non-passive touchmove listener on Android disables GPU threaded scroll.
  const isIosTouch = typeof navigator !== 'undefined' && (/\b(?:iPhone|iPad|iPod)\b/i.test(String(navigator.userAgent || '')) || (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1));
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
    return Boolean(el?.closest?.('input,textarea,select,[contenteditable="true"],[contenteditable=""],.image-viewer,.life-crop-dialog,.vg-surface,.contact-index-rail,.emoji-drag-handle,.android-chat-notice,.more-pages'));
  }
  if(isIosTouch){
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
      if(!rootTouch.axis){
        if(Math.abs(dx)<=4&&Math.abs(dy)<=4){if(rootTouch.scrollerX)return;}
        else rootTouch.axis=Math.abs(dx)>Math.abs(dy)?'x':'y';
      }
      if(rootTouch.axis==='x'||(!rootTouch.axis&&Math.abs(dx)>Math.abs(dy)))return;
      const scroller=rootTouch.scrollerY;
      if(!scroller){if(!rootTouch.scrollerX||rootTouch.axis==='y')event.preventDefault();return;}
      const atTop=scroller.scrollTop<=0,atBottom=scroller.scrollTop+scroller.clientHeight>=scroller.scrollHeight-1;
      if((atTop&&stepY>0)||(atBottom&&stepY<0)){if(!rootTouch.scrollerX||rootTouch.axis==='y')event.preventDefault();}
    },{passive:false});
    for(const name of ['touchend','touchcancel'])document.addEventListener(name,()=>{rootTouch=null;},{passive:true});
  }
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
    {close:closeChatPanel},
    {close:()=>closeProviderCard()}
  ]);
  // Native/gesture Back retains the per-card draft guard. The header leaves
  // the entire repository, with the page-level guard for all open drafts.
  function closeProviderCard(fromHistory=false){
    if(route.name!=='providers'||!window.PipiModels?.getExpanded?.())return false;
    if(fromHistory){
      viewStack.cancelGesture(true);
      history.pushState({pipi:true,route:{...route},stack:[...navStack]},'');
    }
    window.PipiModels.backFromSource();
    return true;
  }
  function closeChatPanel(){
    if(route.name!=='chat'||!['more','emoji'].includes(panel))return false;
    changeComposerMode('');return true;
  }
  function goBack(){
    if(overlayBackPending){queuedBack=true;return false;}
    if(overlayStack.back())return false;
    if(hasPageDraft()){confirmPageLeave(()=>goBack());return false;}
    if(route.name==='chat'&&window.PipiAndroidPage?.bubbleRole&&window.PipiAndroidPage.collapseBubble())return false;
    if(navStack.length){history.back();return true;}
    if(!['chats','contacts','discover','me'].includes(route.name)){showView('chats',undefined,true);return true;}
    return false;
  }
  function savedPersonaRoute(id){
    if(route.name!=='role-persona-detail'||route.arg||!id)return;
    route.arg=id;
    history.replaceState({...history.state,route:{...route}},'');
    view.dataset.pageKey=JSON.stringify([route.name,id]);
    viewStack.rendered(route);
  }
  function refresh({resetScroll=false}={}) {
    const pageKey=JSON.stringify([route.name,route.arg]);
    const preserve=!resetScroll&&!['chat','contacts','settings','role-config','life-workbench'].includes(route.name)&&view.dataset.pageKey===pageKey;
    const content=preserve?view.querySelector('.content'):null;
    const position=content?capturePagePosition(content):null;
    const active=document.activeElement;
    // Choosing a date redraws the filter before its sheet finishes closing.
    const dateTrigger='#chat-search-date + .pipi-picker-trigger';
    const returningToDate=route.name==='chat-search'&&modalOpen&&modalReturnFocus?.matches(dateTrigger);
    const conversation = view.contains(active) ? active.closest('.conversation-wrap')?.querySelector('[data-open-chat]') : null;
    let focusSelector='';
    if(view.dataset.pageKey===pageKey&&view.contains(active)&&active.matches('button,a[href],summary')){
      if(conversation)focusSelector='[data-open-chat="'+CSS.escape(conversation.dataset.openChat)+'"]';
      else if(active.id)focusSelector='#'+CSS.escape(active.id);
      else if(active.matches(dateTrigger))focusSelector=dateTrigger;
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
    if(returningToDate&&view.dataset.pageKey===pageKey)modalReturnFocus=view.querySelector(dateTrigger);
    if(position&&view.dataset.pageKey===pageKey)restorePagePosition(view.querySelector('.content'),position);
    if(focusSelector&&document.activeElement===document.body&&view.dataset.pageKey===pageKey){
      const targets=view.querySelectorAll(focusSelector);
      if(conversation && (!targets.length || targets[0].closest('[hidden]'))){
        view.querySelector('.classic-chat-filters [aria-pressed="true"]')?.focus({preventScroll:true});
      }else if(targets.length===1)targets[0].focus({preventScroll:true});
    }
    globalThis.window?.PipiViewStack?.decorateView(view,route);
    if(route.name==='chat'&&!viewStack.isTransitioning?.())syncVisibleChatRead();
  }
  const persistentDetails='details.engine-details,details.model-context-details,details.keepalive-help';
  function capturePagePosition(content){
    const position={top:content.scrollTop,left:content.scrollLeft,details:[...content.querySelectorAll(persistentDetails)].map(node=>node.open)};
    const caption=content.querySelector('.caption-prompt-details');if(caption)position.captionOpen=caption.open;
    if(route.name==='moments')position.expandedMoments=window.PipiFeatures.captureMomentExpansion(content);
    return position;
  }
  function restorePagePosition(content,position){
    if(!content||!position)return;
    content.querySelectorAll(persistentDetails).forEach((node,index)=>{if(index<position.details.length)node.open=position.details[index];});
    const caption=content.querySelector('.caption-prompt-details');if(caption)caption.open=position.captionOpen===true;
    if(position.expandedMoments)window.PipiFeatures.restoreMomentExpansion(content,position.expandedMoments);
    content.scrollTop=position.top;
    content.scrollLeft=position.left;
  }
  function saveBrowserPosition(){
    if(!state||view.dataset.route!==route.name)return;
    if(['chat','chats','contacts'].includes(route.name)){if(route.name==='chat'){const list=view.querySelector('#chat-messages');if(list?._readingFrame){cancelAnimationFrame(list._readingFrame);list._readingFrame=0;rememberChatReading(list);}}void window.PipiPageState?.flush();return;}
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
    // A reload can interrupt an idle write. Start saving a changed quote
    // or a cleared draft now, while ordinary typing stays debounced.
    const immediate=(prev?.quote||'')!==quoteId||Boolean(prev?.text&&!composeText&&!composeComposing);
    window.PipiPageState?.schedule({immediate});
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
  function shrinkWrapBubbles(scope=view,force=false){
    if(typeof document==='undefined'||typeof document.createRange!=='function')return;
    const nodes=Array.isArray(scope)?scope:[scope];
    if(!nodes.length||!nodes[0])return;
    const firstNode=nodes[0];
    const list=firstNode.id==='chat-messages'?firstNode:(firstNode.closest?.('#chat-messages')||firstNode.querySelector?.('#chat-messages'));
    if(!list||!list.isConnected)return;
    const listW=list.clientWidth;
    if(!listW)return;
    const skin=document.documentElement?.dataset?.skin||'';
    const key=listW+'|'+skin;
    const targets=[];
    for(const node of nodes){
      if(!node||!node.isConnected)continue;
      if(node.matches?.('.message-bubble:not(.image-bubble):not(.payment-card):not(.forward-card):not(.expired-media-bubble)'))targets.push(node);
      else if(typeof node.querySelectorAll==='function'){
        for(const b of node.querySelectorAll('.message-bubble:not(.image-bubble):not(.payment-card):not(.forward-card):not(.expired-media-bubble),.message-quote'))targets.push(b);
      }
    }
    const candidates=[];
    for(const el of targets){
      if(el.closest('.voice-body'))continue;
      if(el.classList.contains('message-quote')&&el.querySelector('img'))continue;
      if(!force&&el.dataset.shrinkKey===key)continue;
      if(el.style.width)el.style.width='';
      candidates.push(el);
    }
    if(!candidates.length)return;
    const range=document.createRange();
    const updates=[];
    for(const el of candidates){
      const offsetW=el.offsetWidth;
      if(!offsetW)continue;
      const rect=el.getBoundingClientRect();
      if(!rect.width||!rect.height)continue;
      const style=getComputedStyle(el);
      const padX=(parseFloat(style.paddingLeft)||0)+(parseFloat(style.paddingRight)||0)+(parseFloat(style.borderLeftWidth)||0)+(parseFloat(style.borderRightWidth)||0);
      range.selectNodeContents(el);
      const rects=range.getClientRects();
      let minLeft=Infinity,maxRight=-Infinity,minTop=Infinity,maxBottom=-Infinity;
      for(let i=0;i<rects.length;i++){
        const r=rects[i];
        if(r.width>0.5&&r.height>0.5){
          if(r.left<minLeft)minLeft=r.left;
          if(r.right>maxRight)maxRight=r.right;
          if(r.top<minTop)minTop=r.top;
          if(r.bottom>maxBottom)maxBottom=r.bottom;
        }
      }
      for(const img of el.querySelectorAll('img')){
        const r=img.getBoundingClientRect();
        if(r.width>0.5&&r.height>0.5){
          if(r.left<minLeft)minLeft=r.left;
          if(r.right>maxRight)maxRight=r.right;
          if(r.top<minTop)minTop=r.top;
          if(r.bottom>maxBottom)maxBottom=r.bottom;
        }
      }
      el.dataset.shrinkKey=key;
      if(!Number.isFinite(minLeft)||!Number.isFinite(maxRight))continue;
      const lineH=parseFloat(style.lineHeight)||(parseFloat(style.fontSize)||16)*1.45;
      const scaleY=el.offsetHeight>0?rect.height/el.offsetHeight:1;
      const contentH=(maxBottom-minTop)/(scaleY||1);
      if(contentH<=lineH*1.35)continue;
      // Keep fractional CSS widths when accounting for transformed bubbles.
      // Test the gap before rounding and adding the two-pixel wrap allowance.
      const borderBox=style.boxSizing==='border-box';
      const width=parseFloat(style.width)||(borderBox?offsetW:offsetW-padX);
      const scaleX=rect.width/(borderBox?width:width+padX);
      const measured=(maxRight-minLeft)/scaleX+(borderBox?padX:0);
      if(width-measured>4)updates.push([el,Math.ceil(measured)+2]);
    }
    for(const [el,w] of updates)el.style.width=w+'px';
  }
  let bubbleShrinkFrame=0;
  function scheduleBubbleShrink(force=false){
    if(bubbleShrinkFrame)cancelAnimationFrame(bubbleShrinkFrame);
    bubbleShrinkFrame=requestAnimationFrame(()=>{bubbleShrinkFrame=0;if(route.name==='chat')shrinkWrapBubbles(view,force);});
  }
  if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
    window.addEventListener('resize',()=>scheduleBubbleShrink(true));
    window.addEventListener('pipi:skin-change',()=>scheduleBubbleShrink(true));
  }
  function observeChatReading(list){
    if(!list||typeof IntersectionObserver!=='function')return;
    if(!list.readingObserver){
      list.dataset.readingRole=route.arg;list.readingRows=new Map();list.readingObserved=new WeakSet();
      list.readingObserver=new IntersectionObserver(entries=>{
        if(!list.isConnected)return;
        const entered=[];
        for(const entry of entries){const id=entry.target.dataset.message;if(!entry.target.isConnected||!entry.isIntersecting){if(list.readingRows.get(id)?.node===entry.target)list.readingRows.delete(id);continue;}list.readingHeight=entry.rootBounds.height;list.readingRows.set(id,{id,node:entry.target,top:entry.boundingClientRect.top-entry.rootBounds.top,bottom:entry.boundingClientRect.bottom-entry.rootBounds.top,scroll:list.scrollTop});entered.push(entry.target);}
        if(entered.length&&typeof shrinkWrapBubbles==='function')shrinkWrapBubbles(entered);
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
    try{sessionStorage.removeItem(chatDraftKey);}catch{}
    for(const draft of drafts.values()){draft.text='';draft.quote='';}
    composeText='';quoteId='';
    for(const draft of saved.drafts)if(roleById(draft.roleId)){drafts.set(draft.roleId,{text:draft.text,quote:draft.quote||'',selection:draft.selection,scroll:draft.scroll});}
    for(const {messages,...chat} of saved.chats)if(roleById(chat.roleId)){
      androidReadings.set(chat.roleId,chat);
      const paging=window.PipiStateSync?.client?.paging;
      if(!chat.bottom&&chat.anchor&&paging&&!paging.rows(chat.roleId).some(row=>row.id===chat.anchor)){deferredReadings.set(chat.roleId,chat);chatScrolls.delete(chat.roleId);chatHistoryWindows.delete(chat.roleId);}
      else if(!chat.bottom){chatScrolls.set(chat.roleId,chat.top);chatHistoryWindows.set(chat.roleId,{limit:chat.limit,endId:chat.endId,context:!!chat.endId});}
    }
    chatsReturn=saved.chatsTop;contactsReturn={top:saved.contactsTop,term:''};
    // The isolated workbench has its own explicit entry, even after a session in Chats.
    if(!restoredPage&&!androidInboxEntry&&document.body.dataset.initialView!=='life-workbench'){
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
    // A notification can point to a friend absent from the cached snapshot.
    // Avoid restoring/acknowledging a different chat while it is loading.
    if(window.PipiPageState?.hasPendingChat?.()&&route.name==='chat'){
      route={name:'chats',arg:null};navStack.length=0;
      history.replaceState({pipi:true,route:{...route},stack:[]},'');
    }
    if(roleRoutes.has(route.name)&&!roleById(route.arg)){route={name:route.name==='chat'?'chats':'contacts',arg:null};navStack.length=0;history.replaceState({pipi:true,route:{...route},stack:[]},'');}
    restoreChatDrafts();
    if(route.name==='account-security'){if(accountSecurity)window.PipiAccount.enter();else route={name:'settings',arg:null};}
    if(route.name==='storage'){if(storageMaintenance)window.PipiStorage.enter();else route={name:'settings',arg:null};}
    let saved=null,snapshot=null;
    try{saved=sessionStorage.getItem(browserPositionKey);sessionStorage.removeItem(browserPositionKey);}catch{}
    try{snapshot=saved?JSON.parse(saved):null;}catch{snapshot=null;}
    const position=restoredPage&&JSON.stringify(snapshot?.route)===JSON.stringify([route.name,route.arg])?snapshot.position:null;
    if(snapshot?.modelDrafts)window.PipiModels?.restoreDrafts(snapshot.modelDrafts);
    if(sessionWritable()&&window.PipiStateSync?.needsMetadata?.()&&!canUseCompactMetadata(route.name)){
      const epoch=authEpoch;
      try{const fullMeta=await window.PipiStateSync.ensureMetadata();if(epoch!==authEpoch)return;if(fullMeta&&fullMeta.state)setState(fullMeta.state);}catch(error){if(!error.stale)toast(error.message);}
    }
    if(sessionWritable()&&['engine-home','providers','engine-functions','engine-module'].includes(route.name))await window.PipiEngine.refreshConfig();
    if(route.name==='providers'&&position?.modelCategory)window.PipiModels.restoreCategory(position.modelCategory,position.modelProvider);
    if(sessionWritable()&&route.name==='engine-usage')await window.PipiUsage.restoreView(position?.usage);
    if(position&&route.name==='chat'&&!position.bottom){
      chatScrolls.set(route.arg,position.top);
      if(Number.isSafeInteger(position.chatHistoryWindow?.limit)&&position.chatHistoryWindow.limit>=chatHistoryPageSize)chatHistoryWindows.set(route.arg,position.chatHistoryWindow);
    }
    refresh();
    if(route.name==='chat'&&route.arg)window.PipiChatNotice?.navigated?.(route.arg);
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
    if(retained&&!['chats','chat','web-notifications','worldbooks','role-personas','role-persona-detail','voice-warehouse'].includes(route.name)){
      pendingRender=false;
      const chatsTab=view.querySelector(':scope > .bottom-tabs [data-nav="chats"]');
      if(chatsTab){
        const unread=visibleUnreadCount(),dot=chatsTab.querySelector('.tab-dot');
        if(unread){
          const text=unread>99?'99+':String(unread);
          if(dot){if(dot.textContent!==text)dot.textContent=text;}
          else{const badge=document.createElement('span');badge.className='tab-dot';badge.textContent=text;chatsTab.insertBefore(badge,chatsTab.querySelector('.tab-label'));}
        }else dot?.remove();
      }
      optimizeListRows(view);
      return;
    }
    const currentSkin=globalThis.document?.documentElement?.dataset?.skin||'';
    const sameSkin=!view.dataset?.renderedSkin||!currentSkin||view.dataset.renderedSkin===currentSkin;
    if(route.name==='chats'&&sameSkin&&view.dataset.route==='chats'&&view.querySelector('.conversation-list')){
      pendingRender=false;
      const stamp=chatsStamp();
      if(view._chatsState===state&&view._chatsStamp===stamp){optimizeListRows(view);return;}
      patchChats(view.querySelector('.conversation-list'));
      view._chatsState=state;view._chatsStamp=stamp;
      return;
    }
    if(route.name==='moments'&&sameSkin&&view.dataset.route==='moments'&&view.dataset.pageKey===JSON.stringify([route.name,route.arg])&&window.PipiFeatures?.patchMoments(view.querySelector('.moments-page'),route.arg)){pendingRender=false;return;}
    const list=view.querySelector('#chat-messages');
    if(route.name==='chat'&&sameSkin&&view.dataset.route==='chat'&&view.dataset.chatRole===route.arg&&list&&roleById(route.arg)&&!focusMessageId&&!chatSelection&&!list.classList.contains('chat-selecting')&&typeof needsChatModel==='function'&&Boolean(view.querySelector('.model-guide'))===needsChatModel()){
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
    view.dataset.renderedSkin = globalThis.document?.documentElement?.dataset?.skin || '';
    view.dataset.contactsTerm=name==='contacts'?searchTerm:'';
    view.dataset.chatRole=name==='chat'?route.arg:'';
    view.dataset.statusActive=name==='me'&&typeof activeStatus==='function'?String(Boolean(activeStatus())):'';
    view.dataset.voiceCount=name==='me'?String(voiceWarehouseCount()||0):'';
    const voiceWarehousePage=window.PipiVoiceWarehouse&&window.PipiVoiceWarehouse.render(name,route.arg);
    if(voiceWarehousePage!==null&&voiceWarehousePage!==undefined){view.innerHTML=voiceWarehousePage;bindMain();window.PipiVoiceWarehouse.bind(name,route.arg);return;}
    const personaPage=window.PipiPersonas?.render(name,route.arg);
    if(personaPage!==null&&personaPage!==undefined){view.innerHTML=personaPage;bindMain();window.PipiPersonas.bind(name,route.arg);return;}
    const worldbookPage=window.PipiWorldbooks?.render(name,route.arg);
    if(worldbookPage!==null&&worldbookPage!==undefined){view.innerHTML=worldbookPage;bindMain();window.PipiWorldbooks.bind(name,route.arg);return;}
    const enginePage=window.PipiEngine?.render(name,route.arg);
    if(enginePage!==null&&enginePage!==undefined){view.innerHTML=enginePage;bindMain();window.PipiEngine.bind(name,route.arg);return;}
    if (featureNames.has(name)) {
      const titles = {moments:'朋友圈','moment-album':'相册',ledger:'记账本',wallet:'钱包',favorites:'收藏',services:'服务'};
      view.innerHTML = header(titles[name],{back:true,right:name==='moments'&&(!route.arg?.roleId||route.arg?.roleId==='me')?iconButton('camera','compose-moment','发表朋友圈')+iconButton('more','moments-settings','朋友圈管理'):name==='moments'?iconButton('more','moments-settings','朋友圈管理'):name==='wallet'?'<button class="nav-text" data-action="wallet-bills">账单</button>':''}) + `<div class="content page-content feature-content ${name==='moments'?'moments-content':''}">${window.PipiFeatures?.render(name,route.arg) || '<div class="empty">这个页面暂未开放</div>'}</div>`;
      window.PipiFeatures?.bind(name,route.arg); bindMain(); return;
    }
    if (routes.has(name)) { view.innerHTML=routes.get(name)(route.arg); bindMain(); return; }
    if(name==='contact-more'){view.innerHTML=renderContactMore();bindMain();return;}
    if(['stickers','contact-tags','tag-contacts'].includes(name)){view.innerHTML=name==='stickers'?renderStickers():renderContactTags();bindMain();return;}
    const renderers = {chats:renderChats,'global-search':renderGlobalSearch,contacts:renderContacts,discover:renderDiscover,me:renderMe,skins:renderSkins,chat:renderChat,role:renderRole,settings:renderSettings,memories:renderMemories,profile:renderProfile,about:renderAbout,backup:renderBackup,'chat-info':renderChatInfo,'role-config':renderRoleConfig,'contact-settings':renderContactSettings,'contact-permissions':renderContactPermissions,blacklist:renderBlacklist,'chat-search':renderChatSearch,'new-friends':renderNewFriends,'add-friend':renderAddFriend,'android-keepalive':renderAndroidKeepalive,'profile-more':renderProfileMore,'status':renderStatus,'status-history':renderStatusHistory,'status-picker':renderStatusPicker,'status-editor':renderStatusEditor};
    if (!renderers[name]) { route = {name:'chats',arg:null};view.dataset.route=route.name; }
    paintMainView((renderers[route.name] || renderChats)()); bindMain();
    if (route.name === 'chat') { bindChat(); scrollChat(focusMessageId); }
    if (route.name === 'chats' || route.name==='contacts') bindConversations();
    if(route.name==='chats'){view.querySelector('.content').scrollTop=chatsReturn;seedConversationStates(view.querySelector('.conversation-list'));view._chatsState=state;view._chatsStamp=chatsStamp();}
    if(route.name==='contacts'&&contactsReturn&&searchTerm===contactsReturn.term)view.querySelector('.content.contacts').scrollTop=contactsReturn.top;
    if(route.name==='discover'||route.name==='me')view.querySelector('.content').scrollTop=rootTabScrolls.get(route.name)||0;
    if(route.name==='settings'){
      view.querySelector('.settings-content').scrollTop=route.scrollTop||0;
      if(globalThis.__pipiUpdatesEnabled)window.PipiUpdates?.bindSettings(view);
    }
    if(route.name==='about'){
      bindAboutCredits(view);
      if(globalThis.__pipiUpdatesEnabled&&!isLocalMode())window.PipiUpdates?.bindAbout(view);
    }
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
        if(icon&&nextIcon&&icon.style.cssText!==nextIcon.style.cssText)icon.style.cssText=nextIcon.style.cssText;
        const svg=button.querySelector('.tab-svg'),nextSvg=next.querySelector('.tab-svg');
        if(svg&&nextSvg&&svg.outerHTML!==nextSvg.outerHTML)svg.replaceWith(nextSvg);
        const dot=button.querySelector('.tab-dot'),nextDot=next.querySelector('.tab-dot');
        if(nextDot){if(dot)dot.textContent=nextDot.textContent;else button.append(nextDot);}
        else dot?.remove();
      }
      nextTabs.replaceWith(tabs);
    }
    paintAvatars(view);
  }
  const containedRows=new WeakSet(),contentVisibilitySupported=Boolean(globalThis.CSS?.supports?.('content-visibility','auto')&&globalThis.CSS.supports('contain-intrinsic-size','auto 72px')&&typeof IntersectionObserver==='function');
  let containedWidth=0,containedSkin=document.documentElement.dataset.skin;
  function invalidateListRows(){
    if(!contentVisibilitySupported)return;
    const scope=document.querySelector('.phone-shell')||view;
    for(const list of scope.querySelectorAll('.content,#chat-messages')){list.rowVisibility?.disconnect();list.rowVisibility=null;list.rowVisibilityObserved=null;}
    for(const row of scope.querySelectorAll('.message-row,.conversation-wrap,.moment-card,.contact-group .cell,.contacts .cell[data-nav="role"],.moment-timeline-entry,[data-album-photo],.life-album-day,.life-photo-grid > button,.favorite-card')){row.style.removeProperty('content-visibility');row.style.removeProperty('contain-intrinsic-size');}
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
        if(!list.isConnected){if(list.rowVisibility===observer){list.rowVisibility=null;list.rowVisibilityObserved=null;}observer.disconnect();return;}
        if(list.rowVisibility!==observer)return;
        for(const entry of entries){
          if(entry.isIntersecting){if(entry.target.style.contentVisibility!=='visible')entry.target.style.contentVisibility='visible';if(retainVisited)observer.unobserve(entry.target);}
          else if(!retainVisited&&entry.target.style.contentVisibility!=='auto')entry.target.style.contentVisibility='auto';
        }
      },{root:list,rootMargin:Math.max(list.clientHeight,400)+'px 0px'});
      list.rowVisibility=observer;
      list.rowVisibilityObserved=new WeakSet();
    }
    const observed=list.rowVisibilityObserved||containedRows;
    for(const row of rows)if(!observed.has(row)){list.rowVisibility.observe(row);observed.add(row);}
  }
  function optimizeListRows(root){
    if(root===view&&route.name==='chats'){
      const list=root.querySelector(':scope > .content'),rows=list?[...list.querySelectorAll('.conversation-wrap')]:[];if(!rows.length)return;
      const same=chatsPreviewMetrics?.epoch===authEpoch&&chatsPreviewMetrics.skin===document.documentElement.dataset.skin&&chatsPreviewMetrics.width===(containedWidth||view.clientWidth),known=same?chatsPreviewMetrics.heights.values().next().value:0;
      if(contentVisibilitySupported){for(const row of rows)if(!row.style.containIntrinsicSize){row.style.containIntrinsicSize='auto '+(known||72)+'px';row.style.contentVisibility='auto';}}
      const measureChats=()=>{
        if(!list.isConnected||route.name!=='chats')return;containedWidth=view.clientWidth;
        const first=rows.find(row=>!row.hidden);if(!first)return;
        if(contentVisibilitySupported)first.style.contentVisibility='visible';
        const height=known||first.getBoundingClientRect().height;
        if(contentVisibilitySupported){const value='auto '+height+'px';for(const row of rows)if(row.style.containIntrinsicSize!==value)row.style.containIntrinsicSize=value;observeListRows(list,rows);}
        if(!list.previewPending){list.previewPending=true;const save=()=>{list.previewPending=false;if(list.isConnected&&route.name==='chats')rememberChatsPreview(height);};if(window.requestIdleCallback)window.requestIdleCallback(save,{timeout:500});else setTimeout(save,50);}
      };
      const scheduleChats=()=>requestAnimationFrame(measureChats);
      if(typeof viewStack!=='undefined'&&viewStack?.isTransitioning?.())viewStack.onSettled(scheduleChats);
      else scheduleChats();
      return;
    }
    if(!contentVisibilitySupported)return;
    const measureRows=()=>{
      if(!root.isConnected||root!==view)return;
      containedWidth=view.clientWidth;
      const groups=new Map(),chat=root.querySelector('#chat-messages');if(chat)groups.set(chat,[...chat.querySelectorAll('.message-row')]);
      for(const row of root.querySelectorAll('.moment-list > .moment-card,.contacts .cell[data-nav="role"],.moment-timeline-entry,[data-album-photo],.life-album-day,.life-photo-grid > button,.favorite-card')){
        const list=row.closest('.content,.modal-body,[data-life-root]');if(!list)continue;
        if(!groups.has(list))groups.set(list,[]);groups.get(list).push(row);list.dataset.retainVisited='true';
      }
      for(const [list,rows]of groups){
        const observed=list.rowVisibilityObserved;
        const sizes=rows.filter(row=>!(observed&&observed.has(row))&&!row.hidden).map(row=>{
          const style=getComputedStyle(row),height=parseFloat(style.height)-(style.boxSizing==='border-box'?parseFloat(style.paddingTop)+parseFloat(style.paddingBottom)+parseFloat(style.borderTopWidth)+parseFloat(style.borderBottomWidth):0);
          return {row,height,rect:row.getBoundingClientRect()};
        }).filter(item=>item.height>0);
        if(!sizes.length)continue;
        const viewport=list.getBoundingClientRect(),margin=list.clientHeight;
        for(const {row,height,rect}of sizes){row.style.containIntrinsicSize='auto '+height+'px';row.style.contentVisibility=rect.bottom>=viewport.top-margin&&rect.top<=viewport.bottom+margin?'visible':'auto';}
        observeListRows(list,sizes.map(item=>item.row));
      }
    };
    const scheduleMeasure=()=>requestAnimationFrame(measureRows);
    if(typeof viewStack!=='undefined'&&viewStack?.isTransitioning?.())viewStack.onSettled(scheduleMeasure);
    else scheduleMeasure();
  }
  const clockFormat=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  // Compare calendar dates. The distance between local midnights can be 23 or 25 hours.
  const calendarDay=date=>Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/86400000;
  const shortTimeCache=new Map();
  let shortTimeDayKey='';
  function shortTime(value, inChat = false) {
    if (value == null || value === '') return '';
    const today = new Date();
    const dayKey = calendarDay(today) + '/' + today.getTimezoneOffset();
    if (dayKey !== shortTimeDayKey) { shortTimeDayKey = dayKey; shortTimeCache.clear(); }
    const cacheKey = (inChat ? '1:' : '0:') + value;
    const hit = shortTimeCache.get(cacheKey);
    if (hit !== undefined) return hit;
    const date = new Date(value); if (!Number.isFinite(date.getTime())) return '';
    const age = calendarDay(today)-calendarDay(date);
    const clock = clockFormat.format(date).replace(/^24:/,'00:'), weekday = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][date.getDay()];
    let out;
    if (age===0) out = clock;
    else if (age===1) out = '昨天 '+clock;
    else if (age<7) out = inChat ? weekday+' '+clock : weekday;
    else if (date.getFullYear()===today.getFullYear()) out = inChat ? `${date.getMonth()+1}月${date.getDate()}日 ${clock}` : `${date.getMonth()+1}/${date.getDate()}`;
    else out = inChat ? `${date.getFullYear()}年${date.getMonth()+1}月${date.getDate()}日 ${clock}` : `${date.getFullYear()}/${date.getMonth()+1}/${date.getDate()}`;
    if (shortTimeCache.size > 512) shortTimeCache.clear();
    shortTimeCache.set(cacheKey, out);
    return out;
  }
  function systemNoticeText(message){
    // Keep historic notices intact. Don't promise an AI reply before a chat model is selected.
    const text=String(message.content||'');
    return !message.meta?.kind&&(typeof needsChatModel!=='function'||needsChatModel())?text.replace(/^(你已添加了“.*”)，现在可以开始聊天了。$/u,'$1。'):text;
  }
  function preview(message) {
    if (!message) return '点击开始聊天';
    if(message.sender==='system')return systemNoticeText(message);
    if(message.meta?.expired?.reason&&message.type!=='text')return message.meta.expired.reason==='tooLarge'?'原文件超过 8 MB，仅保存在原设备':'原文件不可用';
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
    if(view?.dataset?.route==='chats'&&view._chatsState===state)view._chatsStamp=chatsStamp();
  }
  let guideOrigin=null;
  function needsChatModel(forSend=false,roleId){
    const ai=typeof state!=='undefined'?state?.settings?.ai:undefined;
    // Display checkpoints may suppress the guide, but cannot authorize a send.
    if(forSend&&typeof mayQueueChat==='function'&&typeof sessionConfirmed==='boolean'&&mayQueueChat()){
      if(!sessionConfirmed)return false;
      // A cold checkpoint omits model metadata. Only a previously verified
      // recipient in this exact installation and chat epoch may queue offline.
      if(!onlineForChat()&&typeof ai?.assign?.chat!=='string'&&cachedBinding?.namespace===outboxBinding()?.namespace&&cachedBinding?.ready?.includes(roleId||route.arg))return false;
    }
    if(forSend||typeof ai?.assign?.chat==='string'){
      const status=globalThis.window?.PipiChatReadiness?.status;
      const target=roleId||(typeof route!=='undefined'&&route?.name==='chat'&&route.arg);
      const friend=target&&typeof state!=='undefined'&&state?.roles?.find(r=>r.id===target);
      const selected=friend?.personaModel&&friend.rolePersonaId&&friend.modelId;
      return typeof status!=='function'||status(selected?{...ai,assign:{...ai?.assign,chat:selected}}:ai)?.ready!==true;
    }
    if(!ai?.assign)return false;
    if(typeof ai.cachedChatReady==='boolean')return !ai.cachedChatReady;
    // Older checkpoints have neither a choice nor a readiness flag.
    return !globalThis.window?.PipiStateSync?.needsMetadata?.();
  }
  function modelGuide(){
    return typeof needsChatModel==='function'&&needsChatModel()?'<div class="model-guide"><span>请先配置 AI 聊天模型</span><button type="button" data-action="configure-chat-model">去配置</button></div>':'';
  }
  function openChatModelGuide(){
    const opened=route;
    if(opened.name!=='chat'||!window.PipiModels)return;
    return ensureInteractionMetadata().then(ready=>{
      if(!ready||opened!==route)return;
      guideOrigin={...opened,pick:true};
      if(window.PipiModels.availableModels(state.settings.ai,'chat').length)window.PipiEngine.openSettings('engine-home');
      else window.PipiModels.openProviders('chat');
    });
  }
  function continueChatModelGuide(){
    if(!guideOrigin||route.name!=='providers'||!window.PipiModels.availableModels(state.settings.ai,'chat').length)return;
    const origin=guideOrigin;
    // A manual add finishes its locked editor before the picker can take its place.
    requestAnimationFrame(async()=>{
      await afterOverlayBack();
      if(guideOrigin!==origin||route.name!=='providers'||modalOpen||hasPageDraft())return;
      window.PipiModels.restoreCategory('chat');
      showView('engine-home',undefined,false,true);
    });
  }
  function takeChatModelGuide(){
    if(!guideOrigin?.pick||route.name!=='engine-home')return false;
    guideOrigin.pick=false;
    return true;
  }
  function explainMissingModel(){
    if(typeof persistChatDrafts==='function')persistChatDrafts();
    const status=globalThis.window?.PipiChatReadiness?.status;
    const friend=typeof route!=='undefined'&&route?.name==='chat'&&typeof state!=='undefined'&&state?.roles?.find(r=>r.id===route.arg);
    const hint=friend?.personaModel&&friend.modelId?'请检查设定仓库中为这位好友选择的对话模型。':typeof status==='function'&&typeof state!=='undefined'&&status(state?.settings?.ai)?.hint||'暂时无法确认聊天模型，请稍后重试。';
    if(typeof confirmDialog!=='function'||typeof openChatModelGuide!=='function'){
      if(typeof toast==='function')toast(hint);
      return;
    }
    confirmDialog('聊天模型还没配好，TA 暂时无法回复哦',hint+'写好的内容会留在聊天框里。',openChatModelGuide,'去配置模型',{destructive:false,cancelLabel:'稍后再说'});
  }
  function finishChatModelGuide(verifiedChatId){
    if(!guideOrigin||!['providers','models','engine-home'].includes(route.name))return;
    if(verifiedChatId){
      // Let the sheet release its submit lock and consume its own history entry
      // before returning to the chat. Never pop a newer page or dialog.
      const origin=guideOrigin,opened=route;
      requestAnimationFrame(async()=>{
        await afterOverlayBack();
        if(guideOrigin!==origin||route!==opened||modalOpen||modalSaveInProgress||hasPageDraft()||!roleById(origin.arg))return;
        const status=window.PipiChatReadiness?.status?.(state?.settings?.ai);
        if(status?.ready&&status.model?.id===verifiedChatId)finishChatModelGuide();
      });
      return;
    }
    const origin=guideOrigin,previous=navStack[navStack.length-1];guideOrigin=null;
    // Completing the setup guide returns directly to the originating chat.
    if(route.name==='providers')window.PipiModels?.restoreCategory?.('chat');
    if(previous?.name===origin.name&&previous.arg===origin.arg){goBack();return;}
    showView(origin.name,origin.arg,false,true);
  }
  function renderEmptyChats(){
    return '<div class="empty"><h3>暂无聊天</h3><button class="primary-btn" data-action="add-role">创建新朋友</button></div>';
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
    return header(conversationTitle(unread), {right:iconButton('plus','new-menu','添加')}) + `<div class="search-bar"><button class="search-input-wrap search-entry" data-action="global-search" aria-label="搜索联系人与消息">${icons.search}<span>搜索</span></button></div>${renderChatFilters(visible)}<div class="content"><div class="conversation-list">${rows || renderEmptyChats()}<p class="classic-filter-empty" role="status" hidden></p></div></div>${tabbar('chats')}`;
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
    const previewTitle=conversationTitle(visibleUnreadCount());
    const chrome=metrics?.chrome?metrics.chrome.replace(/(<h2[^>]*>)[^<]*(<\/h2>)/,'$1'+previewTitle+'$2').replace(/<nav class="classic-chat-filters"[\s\S]*?<\/nav>/,bar):header(previewTitle,{right:iconButton('plus','new-menu','添加')})+`<div class="search-bar"><button class="search-input-wrap search-entry" data-action="global-search" aria-label="搜索联系人与消息">${icons.search}<span>搜索</span></button></div>`+bar;
    const tabs=metrics?.tabs||tabbar('chats');
    const empty=visible.length?`<p class="classic-filter-empty" role="status">${filter==='unread'?'暂时没有未读消息':'还没有置顶聊天'}</p>`:renderEmptyChats();
    return {html:chrome+`<div class="content"><div class="conversation-list">${body||empty}</div></div>`+tabs,scrollTop,rowCount};
  }
  const conversationStates=new WeakMap();
  const conversationSignature=(role,message)=>[role.name,role.remark,role.avatar,role.pinned,role.muted,role.unread,message,shortTime(message?.createdAt),conversationPreview(role,message)];
  function chatsStamp(){
    const today=new Date(),day=today.getFullYear()+'-'+today.getMonth()+'-'+today.getDate();
    let draftSig='',typingSig='',roleSig='';
    for(const r of state?.roles||[]){
      const d=drafts.get(r.id);
      if(d&&(d.text?.trim()||d.image||d.stickerId||d.quote))draftSig+=r.id+':'+(d.text||'')+'|'+(d.image||'')+'|'+(d.stickerId||'')+'|'+(d.quote||'')+';';
      if(window.PipiEngine?.isTyping?.(r.id))typingSig+=r.id+',';
      roleSig+=r.id+':'+(r.unread||0)+':'+(r.pinned?1:0)+':'+(r.muted?1:0)+':'+(r.hidden?1:0)+';';
    }
    return [authEpoch,globalThis.document?.documentElement?.dataset?.skin||'',state?.revision??'',state?.messages?.length??0,chatFilter,day,draftSig,typingSig,roleSig].join('\x1f');
  }
  function seedConversationStates(list){
    if(!list)return;
    const {visible,lastMessages}=conversationOrder();
    const rows=new Map([...list.querySelectorAll('.conversation-wrap')].map(row=>[row.querySelector('[data-open-chat]')?.dataset.openChat,row]));
    for(const role of visible){const row=rows.get(role.id);if(row)conversationStates.set(row,conversationSignature(role,lastMessages.get(role.id)));}
  }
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
    const tools=[['新的朋友','addFriend','new-friends','#E5973B'],['标签','tag','contact-tags','#3A96E8']];
    const groups=[...new Set(ordered.map(r=>!searchTerm&&r.starred?'star':contactInitial(roleName(r))))];
    const rail=!searchTerm&&groups.length?'<nav class="contact-index-rail" aria-label="通讯录字母索引"><button type="button" data-contact-index="top" aria-label="通讯录顶部">↑</button>'+groups.map(letter=>'<button type="button" data-contact-index="'+letter+'" aria-label="跳到'+(letter==='star'?'星标朋友':letter)+'">'+(letter==='star'?'★':letter)+'</button>').join('')+'</nav>':'';
    const summary=searchTerm.trim()&&!contacts.length
      ?`<div class="contacts-no-results"><strong>没有找到“${esc(searchTerm)}”</strong><p>试试搜索名字或备注</p></div>`
      :`<div class="contacts-count">${contacts.length}个朋友</div>`;
    return header('通讯录',{right:iconButton('addFriend','add-friend','添加朋友')})+`<div class="search-bar"><label class="search-input-wrap">${icons.search}<input id="list-search" type="search" value="${esc(searchTerm)}" placeholder="搜索" aria-label="搜索联系人">${searchTerm?'<button type="button" class="search-clear" data-action="clear-list-search" aria-label="清除搜索">'+icons.close+'</button>':''}</label></div><div class="content contacts${rail?' contacts-has-index':''}">${!searchTerm?(waterdrop?'<section class="waterdrop-contact-group">':'')+tools.map(([title,icon,action,color])=>`<button class="cell" data-action="${action}"><span class="contact-tool" style="background:${color}">${icons[icon]}</span><span class="cell-body"><span class="cell-title">${title}</span></span></button>`).join('')+(waterdrop?'</section>':''):''}${rows}${summary}</div>${rail}${tabbar('contacts')}`;
  }
  function renderDiscover() {
    const unreadMoments=(state.momentNotifications||[]).some(n=>{const p=roleById(n.actorId)?.permissions||{};return !n.read&&!p.blocked&&!p.onlyChat&&!p.hideTheirMoments;});
    const momentsCell=unreadMoments?cell('朋友圈','moments','moments').replace('</span><span class="cell-main">','<span class="discover-dot" aria-hidden="true"></span></span><span class="cell-main">'):cell('朋友圈','moments','moments');
    const aiState=state.settings?.ai,chatId=aiState?.assign?.chat,chatModel=chatId?(aiState?.models||[]).find(m=>m.id===chatId):null;
    const modelValue=typeof needsChatModel!=='function'||needsChatModel()?'待配置':chatModel?.model||(aiState?.cachedChatReady?'已配置':'');
    const readyCount=globalThis.window?.PipiModels?.availableModels?.(aiState)?.length||0;
    const repositoryCell=cell('模型仓库','discoverRepository','providers',readyCount+' 个已入库','#5B6BE1');
    const modelCell=cell('模型配置','discoverModels','engine-home',modelValue,'#7670E0');
    const fnCell=cell('陪伴功能','discoverCompanion','engine-functions','','#E5973B');
    const wbEnabled=state.settings?.worldbook?.enabled!==false;
    const wbCount=wbEnabled?(state.worldbooks||[]).filter(b=>b.enabled!==false).length:0;
    const wbCell=cell('世界书','discoverWorldbook','worldbooks',wbCount?'已启用 '+wbCount+' 本':'','#16A38A');
    const usageCell=cell('用量与日志','discoverUsage','engine-usage','','#3A96E8');
    return header('发现')+`<div class="content discover"><section class="section">${momentsCell}</section><section class="section">${wbCell}${fnCell}</section><section class="section">${repositoryCell}${modelCell}${usageCell}</section></div>${tabbar('discover')}`;
  }
  function renderMe() {
    const profile=state.profile||{};
    const current=activeStatus(),choice=statusChoice(current?.preset);
    const voiceCount=voiceWarehouseCount()||0;
    return `<div class="content me-content"><div class="me-topspace"></div><div class="me-profile-block">${legacySkinLayout?'<button data-nav="profile" style="display:block;width:100%;text-align:left;padding:0;border:0;background:transparent"><span class="profile-card">':'<button class="profile-card" data-nav="profile" style="width:100%;text-align:left">'}${avatar(profile,64)}<span class="profile-copy"><h3>${esc(profile.name||'我')}</h3><p>屁屁机号：${esc(profile.wechatId||'未设置')}</p></span><span class="profile-qr">${icons.qrcode}</span>${icons.chevron}${legacySkinLayout?'</span>':''}</button><div class="me-status-row"><button class="me-status-button ${current?'has-status':''}" data-action="open-status" aria-label="${current?'查看我的状态':'设置状态'}">${current?icons[choice[2]]:`<span class="status-plus" aria-hidden="true">${uiIcon('plus')}</span>`}<span>${current?esc(choice[1]):'状态'}</span>${current?icons.chevron:''}</button><button class="me-status-friends" data-unopened disabled aria-label="朋友的状态"></button>${current?.description?`<span class="me-status-description">${esc(current.description)}</span>`:''}</div></div><section class="section">${cell('服务','services','services','','#13B063')}</section><section class="section">${cell('收藏','meFavorites','favorites')}${cell('朋友圈','meAlbum','my-moments')}${cell('皮肤仓库','skin','skins','','#7670E0')}${cell('设定仓库','mePersona','role-personas','','#E5973B')}${cell('音色仓库','voiceWarehouse','voice-warehouse',voiceCount?voiceCount+' 个':'','#16A38A')}${cell('表情','meEmoji','manage-stickers','','#E5973B')}</section><section class="section">${cell('设置','meSettings','settings','','#3A96E8')}</section></div>${tabbar('me')}`;
  }
  function renderStickers(){return header('表情库',{back:true})+window.PipiStickers.render(state.stickers||[]);}
  function renderContactTags(){const tag=route.name==='tag-contacts'?String(route.arg||''):null,tags=[...new Set((state.roles||[]).flatMap(r=>r.tags||[]))];return header(tag||'标签',{back:true})+`<div class="content page-content"><section class="section">${tag?(state.roles||[]).filter(r=>(r.tags||[]).includes(tag)).map(r=>`<button class="cell" data-nav="role" data-arg="${esc(r.id)}">${avatar(r,40)}<span class="cell-body cell-title">${esc(roleName(r))}</span></button>`).join(''):tags.map(t=>`<button class="cell plain-cell" data-nav="tag-contacts" data-arg="${esc(t)}"><span class="cell-body cell-title">${esc(t)}</span><span class="cell-value">${(state.roles||[]).filter(r=>(r.tags||[]).includes(t)).length}</span>${icons.chevron}</button>`).join('')}</section>${!tag&&!tags.length?'<div class="empty"><p>暂无标签</p><p>在朋友资料的「设置备注和标签」中添加。</p></div>':!tag?'<p class="page-note contact-tags-note">可在好友资料的「设置备注和标签」中添加或修改</p>':''}</div>`;}
  function renderRole() {
    const r=roleById(route.arg); if(!r)return header('详细资料',{back:true})+'<div class="empty">联系人不存在</div>';
    return header('',{back:true,right:iconButton('more','role-menu','资料设置')})+`<div class="content page-content"><div class="role-hero">${avatar(r,66)}<div><h3>${esc(roleName(r))}</h3>${r.remark?`<p>昵称：${esc(r.name)}</p>`:''}<p>屁屁机号：${esc(r.wechatId||'未设置')}</p>${r.region?`<p>地区：${esc(r.region)}</p>`:''}${r.bio?`<p class="classic-friend-bio">${esc(r.bio)}</p>`:''}</div></div>${friendConfigSection()}<section class="section"><button class="cell plain-cell friend-profile-cell" data-action="friend-profile"><span class="cell-body"><span class="cell-title">朋友资料</span><span class="cell-desc">${esc([r.remark&&'备注：'+r.remark,(r.tags||[]).length&&'标签：'+r.tags.join('、')].filter(Boolean).join('　')||'未填写')}</span></span>${icons.chevron}</button></section><section class="section">${plainCell('朋友圈','contact-moments')}${plainCell('更多信息','contact-more')}</section><section class="section role-actions"><button class="cell centered-cell link-cell" data-nav="chat" data-arg="${esc(r.id)}">${icons.chat} 发消息</button><button class="cell centered-cell link-cell role-call" data-unopened disabled><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-4v12l-6-4"/></svg> 音视频通话</button></section></div>`;
  }
  let oldDrafts=[];
  function reviewDrafts(role){
    const binding=outboxBinding();
    if(binding?.mode!=='paired')return;
    const drafts=oldDrafts.filter(row=>row.roleId===role.id);
    openPage('核对待发草稿',`<div class="content page-content draft-review-page">${drafts.map((row,i)=>`<section class="section draft-review-card"><p class="cell draft-review-text">${esc((row.media?'['+row.media+'] ':'')+row.text)}</p>
      <button type="button" class="cell plain-cell draft-review-recover" data-recover="${i}">恢复到聊天，手动发送</button>
      <button type="button" class="cell plain-cell danger draft-review-discard" data-discard="${i}">放弃草稿</button></section>`).join('')}</div>`);
    for(const button of overlay.querySelectorAll('[data-recover],[data-discard]'))button.onclick=async()=>{
      const op=button.hasAttribute('data-recover')?'recover':'discard';
      const {id,stamp,roleId}=drafts[Number(button.dataset[op])];
      button.disabled=true;
      try{
        if(!await outboxStore(binding,{op,id,stamp,roleId}))throw Error('草稿已变化，请重新查看');
        await reloadSends(binding,false);
        if(button.isConnected){closeModal(false);refresh();toast(op==='recover'?'已恢复，请回到聊天核对后手动发送':'已放弃草稿');}
      }catch(error){button.disabled=false;if(!error.stale)toast(error.message);}
    };
  }
  async function exportChat(role,button){
    if(button.disabled)return;
    button.disabled=true;
    try{
      const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
      const params=new URLSearchParams({roleId:role.id,timeZone});
      const {text}=await api('/api/messages/export?'+params);
      if(route.name!=='chat-info'||route.arg!==role.id)return;
      if(!text)throw Error('还没有可导出的聊天记录');
      const url=URL.createObjectURL(new Blob(['\ufeff',text],{type:'text/plain'}));
      const link=document.createElement('a');link.href=url;link.download='聊天记录-'+roleName(role).replace(/[\\/:*?"<>|]/g,'_')+'.txt';
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    }finally{button.disabled=false;}
  }
  function renderChatInfo(){const r=roleById(route.arg);if(!r)return header('聊天信息',{back:true});return header('聊天信息',{back:true})+`<div class="content page-content chat-info"><div class="chat-members"><button data-nav="role" data-arg="${esc(r.id)}">${avatar(r,54)}<span>${esc(roleName(r))}</span></button><button data-unopened disabled aria-label="添加聊天成员"><span class="member-add">${assetIcon('add-outlined')}</span><span>&nbsp;</span></button></div>${friendConfigSection()}<section class="section">${plainCell('查找聊天内容','chat-search')}${plainCell('导出聊天记录','export-chat')}${oldDrafts.some(row=>row.roleId===r.id)?plainCell('核对待发草稿','review-drafts'):''}</section><section class="section">${toggleCell('消息免打扰','toggle-mute',!!r.muted)}${toggleCell('置顶聊天','toggle-pin',!!r.pinned)}</section><section class="section">${plainCell('设置当前聊天背景','chat-background',r.chatBackground?'自选图片':window.PipiSkins?.wallpaperName||'经典浅灰')}</section><section class="section">${plainCell('清空聊天记录','clear-conversation')}</section></div>`;}
  function renderNewFriends(){
    const list=state.roles||[];
    const rows=list.map((r,i)=>`<button class="cell new-friend-row${i===list.length-1?' new-friend-row-last':''}" data-nav="role" data-arg="${esc(r.id)}">${avatar(r,44)}<span class="cell-body"><span class="cell-title">${esc(roleName(r))}</span><span class="cell-desc">${esc(r.bio||(r.wechatId?'屁屁机号：'+r.wechatId:''))}</span></span><span class="new-friend-status">已添加</span></button>`).join('');
    return header('新的朋友',{back:true})+`<button class="search-bar new-friends-search" data-action="add-friend" aria-label="搜索屁屁机号或手机号"><span class="search-input-wrap">${icons.search}<span>屁屁机号/手机号</span></span></button><div class="content new-friends">${rows}<button class="cell centered-cell link-cell new-friend-create" data-action="add-role">${icons.addFriend} 创建新朋友</button></div>`;
  }
  function renderAddFriend(){
    const term=searchTerm.trim().toLowerCase(),phone= /^[+()\d\s-]+$/.test(term)?term.replace(/\D/g,''):'';
    const matches=term?(state.roles||[]).filter(r=>`${r.name||''} ${r.remark||''} ${r.wechatId||''}`.toLowerCase().includes(term)||phone&&(r.phone||'').replace(/\D/g,'').includes(phone)):[];
    const createTool=['创建新朋友',icons.addFriend,'add-role','创建一个新的朋友，开始聊天','var(--green)'];
    const toolRow=([title,icon,action,description,color])=>`<button class="cell add-friend-tool" data-action="${action}"><span class="cell-icon" style="color:${color}">${icon}</span><span class="cell-main"><span class="cell-body"><span class="cell-title">${title}</span><span class="cell-desc">${description}</span></span>${icons.chevron}</span></button>`;
    return header('添加朋友',{back:true})+`<div class="content add-friend-content"><div class="search-bar"><label class="search-input-wrap">${icons.search}<input id="list-search" type="search" placeholder="屁屁机号/手机号" value="${esc(searchTerm)}" aria-label="搜索已有朋友的名字、屁屁机号或手机号">${searchTerm?'<button type="button" class="search-clear" data-action="clear-list-search" aria-label="清除搜索">'+icons.close+'</button>':''}</label></div>${term?`<section class="section">${toolRow(createTool)}</section><p class="section-title">已有朋友</p><section class="section">${matches.map(r=>`<button class="cell" data-nav="role" data-arg="${esc(r.id)}">${avatar(r,40)}<span class="cell-body"><span class="cell-title">${esc(roleName(r))}</span><span class="cell-desc">屁屁机号：${esc(r.wechatId||'未设置')}</span></span></button>`).join('')||'<div class="empty">没有找到已有朋友</div>'}</section>`:`<div class="my-wechat-id">我的屁屁机号：${esc(state.profile?.wechatId||'未设置')} <button data-unopened disabled aria-label="我的二维码">${icons.qrcode}</button></div><section class="section">${toolRow(createTool)}</section>`}</div>`;
  }

  function renderMemories() {
    const r=roleById(route.arg); const records=(state.memories||[]).filter(m=>m.roleId===route.arg);
    return header('共同记忆',{back:true,right:iconButton('plus','add-memory','添加记忆')})+`<div class="content page-content"><p class="page-note">与 ${esc(roleName(r))} 的明确记忆。这些内容会随该角色的对话提供给模型。</p>${records.map(m=>`<article class="memory-card"><p>${esc(m.content)}</p><div class="memory-meta"><span>${esc(shortTime(m.createdAt))}</span><span class="memory-tools"><button data-edit-memory="${esc(m.id)}">编辑</button><button data-delete-memory="${esc(m.id)}" data-role="${esc(m.roleId)}" class="danger">删除</button></span></div></article>`).join('') || `<div class="empty"><div class="empty-icon">${icons.book}</div><h3>记住那些小事</h3><p>一个纪念日、一种习惯，或你希望对方一直记得的约定。</p><button class="primary-btn" data-action="add-memory">添加一条记忆</button></div>`}</div>`;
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
        chatHistoryWindows.set(r.id,{limit,endId:end<history.length?history[end-1].id:info?.endId||'',context:true});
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
    const pageStatus=()=>{
      const label=task?.error?'读取失败，点击重试':task?.kind==='around'?'正在定位原消息…':'正在读取聊天记录…';
      add('page-status','<button type="button" class="chat-history-more" '+(task?.error?'data-chat-page-retry':'disabled aria-busy="true"')+'>'+label+'</button>');
    };
    if(paging&&!info.loaded&&!sessionWritable())add('page-status','<div class="system-message">本机仅保存了这段聊天的最近预览，更多记录请联网后查看。</div>');
    else if(task&&task.kind!=='newer'||paging&&!info.loaded)pageStatus();
    else add('older',older);
    if(history.some(m=>m.status==='demo'))add('demo','<div class="system-message demo-notice">这里保留了用于介绍界面的示例对话，非模型生成。</div>');
    function messageRow(m,index){
      const prioritize=prioritizeLatest&&index>=messages.length-4;
      if(m.meta?.kind==='payment-receipt') return renderPaymentReceipt(m,r);
      if(m.sender==='system'){
        const kind=m.meta?.kind||'',isPat=kind==='pat',isIncomingPat=isPat&&Boolean(m.meta.author)&&m.meta.author!=='me';
        const sysClass='system-message'+(isPat?' system-message--pat'+(isIncomingPat?' is-incoming-pat':''):'')+(kind==='recalled'?' system-message--recalled':'');
        return `<div class="${sysClass}" data-message="${esc(m.id)}" ${isPat?'role="button" tabindex="0" data-bubble="'+esc(m.id)+'"':''}>${esc(systemNoticeText(m))}${canReeditMessage(m)?` <button class="recall-edit" data-reedit="${esc(m.id)}">重新编辑</button>`:''}</div>`;
      }
      const mine=m.sender==='user', entity=mine?state.profile:r;
      const voiceSeconds=Math.max(1,Math.round((Number(m.meta?.durationMs)||1000)/1000));
      const voiceWidth=Math.min(190,Math.max(m.meta?.expired?.kind==='voice'?132:67,67+voiceSeconds*2.2));
      let bubble=m.type==='text'?linkedMessageText(m.content):richText(m.content), imageClass='', transferClass='', paymentLabel='';
      if(m.type==='image'){
        const sticker=Boolean(m.meta?.stickerId);
        imageClass=sticker?'image-bubble sticker-bubble':'image-bubble';
        if(m.meta?.expired?.kind==='image')imageClass+=' expired-media-bubble';
        bubble=m.meta?.expired?.kind==='image'?renderExpiredImage(m.meta.thumb,false,m.meta.expired.reason):safeImage(m.content)?chatImageMarkup(m,m.content,sticker?'聊天表情':'聊天图片',sticker,prioritize):'[无法显示的图片]';
      }
      if(m.type==='voice') bubble=m.meta?.expired?.kind==='voice'?`<span class="voice-message expired-voice"><span>${voiceSeconds}″</span><small>${m.meta.expired.reason?(m.meta.expired.reason==='tooLarge'?'原文件超过 8 MB，仅保存在原设备':'原文件不可用'):'语音已过期'}</small></span>`:`<span class="voice-message ${mine?'voice-mine':''}">${icons.voiceBubbleWave}<span>${voiceSeconds}″</span></span>`;
      if(m.sender==='assistant'&&m.type==='voice'&&m.meta?.voiceUnread===true&&!m.meta.expired&&safeAudio(m.meta.audio)){
        bubble+='<span class="voice-unread" role="img" aria-label="未听"></span>';
      }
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
        const refundHours = state.paymentAvailability?.refundHours ?? state.settings?.modules?.actions?.refundHours ?? 24;
        const terms = status === 'pending' ? `虚拟余额 · ${refundHours} 小时未领自动退回` : '虚拟余额';
        const senderText = mine ? '你发给' + roleName(r) + '的' : roleName(r) + '发给你的';
        paymentLabel = senderText + paymentName + '，' + (amount ? amount + '元' : '金额未记录') + '，' + spokenState + '，' + terms;
        if (packet || note) paymentLabel += packet ? '，祝福：' + blessing : '，备注：' + note;
        if (transaction) paymentLabel += '，点按查看' + paymentName + '详情';
        const stateClass = ['pending','received','returned'].includes(status) ? status : 'unknown';
        transferClass = 'message-transfer payment-card payment-' + m.type + ' payment-state-' + stateClass;
        if (status !== 'pending') transferClass += ' payment-resolved';
        if (!transaction) transferClass += ' payment-history';
        bubble = `<span class="payment-main">${packet ? redpacketCardMark : transferCardMark}
          <span class="payment-copy"><span class="payment-title">${packet ? esc(blessing) : amount ? '¥' + amount : '转账'}</span><span class="payment-note">${esc(!packet && note ? note : detail)}</span></span>
          ${packet && safeImage(sticker) ? `<img class="redpacket-card-sticker" src="${esc(sticker)}" alt="红包表情">` : ''}
        </span><span class="payment-footer"><span>${packet ? '屁屁机红包' : '屁屁机转账'}</span><span class="payment-footer-state">${footerState}</span><span class="payment-terms">${esc(terms)}</span></span>`;
      }
      const chunks=null;
      const bubbles=chunks&&chunks.length>1?chunks.map(chunk=>`<div class="message-bubble" role="button" tabindex="0" data-bubble="${esc(m.id)}" aria-label="${esc(chunk.slice(0,80))}，长按或右键操作">${linkedMessageText(chunk)}</div>`).join(''):`<div class="message-bubble ${imageClass} ${transferClass}" role="button" tabindex="0" data-bubble="${esc(m.id)}" aria-label="${m.type==='image'?(m.meta?.stickerId?'表情':'图片'):m.type==='voice'?`语音消息，${voiceSeconds}秒`:m.type==='forward'?'聊天记录':paymentLabel?esc(paymentLabel):esc(String(m.content).slice(0,80))}，长按或右键操作">${bubble}</div>`;
      const attachedImage=m.type==='text'&&m.meta?.expired?.kind==='image'?`<div class="message-bubble image-bubble expired-media-bubble" role="button" tabindex="0" data-bubble="${esc(m.id)}">${renderExpiredImage(m.meta.thumb,false,m.meta.expired.reason)}</div>`:m.type==='text'&&safeImage(m.meta?.image)?`<div class="message-bubble image-bubble" role="button" tabindex="0" data-bubble="${esc(m.id)}">${chatImageMarkup(m,m.meta.image,'附带的聊天图片',false,prioritize)}</div>`:'';
      const stopped=mine&&m.replyStopped===true&&m.status==='sent';
      const retry=m.status!=='error'&&!stopped?'':m.meta?.expired
        ?`<button class="message-failure" data-expired-send="${esc(m.id)}" aria-label="媒体已过期，点击查看说明">!</button>`
        :stopped?`<button class="message-failure reply-stopped" data-retry="${esc(m.id)}" ${retryingMessages.has(m.id)?'disabled aria-label="正在重试回复"':'aria-label="已停止回复，点按重试或编辑"'}>${retryingMessages.has(m.id)?'…':'↻'}</button>`
        :`<button class="message-failure" data-retry="${esc(m.id)}" ${retryingMessages.has(m.id)?'disabled aria-label="正在重试回复"':'aria-label="消息已送达，回复失败，点击重试"'}>${retryingMessages.has(m.id)?'…':'!'}</button>`;
      const primary=retry?`<div class="message-delivery">${bubbles}${retry}</div>`:bubbles;
      return `<div class="message-row ${mine?'mine':''} ${retry?'delivery-error ':''}${m.meta?.expired?'message-expired':''} ${chatSelection?.ids.has(m.id)?'message-selected':''}" data-message="${esc(m.id)}">${chatSelection?`<button class="message-select" data-select-message="${esc(m.id)}" aria-label="选择消息" aria-pressed="${chatSelection.ids.has(m.id)}">${chatSelection.ids.has(m.id)?'✓':''}</button>`:''}<button class="message-avatar" data-chat-avatar="${mine?'self':'contact'}" aria-label="${mine?'我的头像':'朋友头像'}：单击查看资料，双击拍一拍">${avatar(entity,43)}</button><div class="message-body ${m.type==='voice'?'voice-body':''}" ${m.type==='voice'?`style="--voice-width:${voiceWidth}px"`:''}>${primary}${attachedImage}${m.type==='text'&&m.meta?.expired?.kind==='voice'?'<p class="expired-voice-note">语音已过期</p>':''}${m.type==='text'&&m.sender==='assistant'&&m.status!=='demo'&&!chatSelection&&!m.meta?.expired?speechIndicator(m.id):''}${m.meta?.quote?renderMessageQuote(m.meta.quote,r):''}${m.type==='voice'?renderVoiceTranscript(m):''}${chatSelection?`<button class="message-range" data-select-range="${esc(m.id)}">选择到这里</button>`:''}</div></div>`;
    }
    const renderedIds=new Set();
    messages.forEach((m,index)=>{
      const date=new Date(m.createdAt),day=Number.isFinite(date.getTime())?`${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`:'';
      const timeLabel=day!==previousDate||date.getTime()-previousTimestamp>=300000?`<div class="message-date">${esc(shortTime(m.createdAt,true))}</div>`:'';previousDate=day;previousTimestamp=date.getTime();
      add('date:'+m.id,timeLabel);
      const transcript=transcriptViews.get(m.id),transaction=transactionById(m.meta?.transactionId);
      const sig=[m,m.sender==='system'&&!m.meta?.kind&&(typeof needsChatModel!=='function'||needsChatModel()),transaction,transaction?.status,transaction?.note,transaction?.amountCents,transaction?.stickerImage,m.meta?.quote?.messageId&&messageById(m.meta.quote.messageId),
        transaction?.status==='pending'&&(state.paymentAvailability?.refundHours??state.settings?.modules?.actions?.refundHours),
        r.name,r.remark,r.avatar,state.profile.name,state.profile.avatar,Boolean(chatSelection),chatSelection?.ids.has(m.id),
        transcript?.expanded,transcript?.phase,transcript?.error,transcript?.demo,retryingMessages.has(m.id),m.meta?.kind==='recalled'&&canReeditMessage(m),window.PipiEmoji];
      let cached=chatRowHTML.get(m.id);
      if(!cached||!sig.every((value,position)=>value===cached.sig[position])){cached={sig,html:messageRow(m,index)};chatRowHTML.set(m.id,cached);}
      renderedIds.add(m.id);add(m.id,cached.html);
      if(!chatSelection&&m.sender==='user'&&m.meta?.stickerId&&!m.meta.expired&&!m.meta.stickerSemantic&&!m.meta.caption){
        const sticker=state.stickers?.find(s=>s.id===m.meta.stickerId&&s.image===m.content);
        if(sticker&&sticker.semantic?.status!=='ready')add('meaning:'+m.id,`<div class="system-message">这张表情还没标注含义 <button type="button" class="recall-edit" data-sticker-detail="${esc(sticker.id)}">补标注</button></div>`);
      }
    });
    for(const id of chatRowHTML.keys())if(!renderedIds.has(id))chatRowHTML.delete(id);
    if(task?.kind==='newer')pageStatus();
    else if(paging&&(end<history.length||info.endId&&paging.contextPages))add('newer','<button type="button" data-chat-newer class="chat-history-more">查看后续消息</button>');
    add('latest',latest);
    const outgoing=[...failedSends.values()].filter(item=>!pendingSends.has(item.requestId));
    outgoing.push(...pendingSends.values());
    for(const item of outgoing.sort((a,b)=>a.order-b.order)){
      if(item.roleId!==r.id||item.observed||item.cancelled)continue;
      const failed=!pendingSends.has(item.requestId)&&!item.automatic;
      add((failed?'failed:':'pending:')+item.requestId,renderPendingSend(item,failed));
    }
    if(typeof activeChatProgress!=='undefined'&&activeChatProgress?.roleId===r.id&&activeChatProgress.snapshot?.content&&activeChatProgress.phase==='model'&&!chatSelection&&!info?.endId&&!historyWindow?.endId){
      const snapshot=activeChatProgress.snapshot;
      add('generating:'+snapshot.run_id,`<div class="message-row" data-generating="${esc(snapshot.run_id)}"><div class="message-avatar">${avatar(r,43)}</div><div class="message-body"><div class="message-bubble" dir="auto">${esc(snapshot.content)}</div></div></div>`);
    }
    if(rowsOnly)return entries;
    renderChat.entries=new Map(entries);
    return header(chatSelection?`已选 ${chatSelection.ids.size} 条`:window.PipiEngine?.isTyping(r.id)?'对方正在输入…':roleName(r),{back:true,right:chatSelection?'':iconButton('more','chat-details','聊天信息')})+(chatSelection?'':modelGuide())+`<div class="chat-messages ${chatSelection?'chat-selecting':''}" id="chat-messages" ${safeImage(r.chatBackground)?`style="background-image:url('${esc(r.chatBackground)}')"`:''}>${entries.map(entry=>entry[1]).join('')}</div>${chatSelection?'':'<div class="chat-notice-slot"><button type="button" class="chat-new-messages" hidden title="回到最新消息"><span class="visually-hidden"></span></button></div>'}${chatSelection?renderMessageSelection():renderComposer()}`;
  }
  function patchChatRows(list){
    syncChatViewportHeight(list);
    const entries=renderChat(true),previous=renderChat.entries||new Map();
    const nodes=new Map([...list.children].map(row=>[row.dataset.chatKey||'pending:'+row.dataset.pendingId,row]));
    const reading=chatHistoryWindows.get(route.arg)?.endId||list.dataset.pinned==='false';
    const listTop=reading?list.getBoundingClientRect().top:0;
    const anchor=reading&&[...list.querySelectorAll('[data-message]')].find(node=>node.getBoundingClientRect().bottom>listTop);
    const top=anchor&&anchor.getBoundingClientRect().top;
    let cursor=list.firstElementChild,changed=false;
    // A freshly loaded page has no rows to reuse. Parse and bind it once before insertion.
    if(entries.length>1&&entries.every(([key])=>!nodes.has(key))){
      const template=document.createElement('template');
      template.innerHTML=entries.map(entry=>entry[1]).join('');
      bindChat(template.content);
      if(list.rowObserver)for(const row of template.content.children)list.rowObserver.observe(row);
      list.insertBefore(template.content,cursor);
      changed=true;
    }else for(const [key,html] of entries){
      let node=nodes.get(key);nodes.delete(key);
      if(!node||previous.get(key)!==html){
        const template=document.createElement('template');template.innerHTML=html;
        const fresh=template.content.firstElementChild;bindChat(template.content);
        if(node?.classList.contains('message-found'))fresh.classList.add('message-found');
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
    if(changed){window.WaterdropChat?.decorate(view);window.PipiViewStack?.decorateView(view,route);if(speechSession)paintSpeech(speechSession.id);optimizeListRows(view);observeChatReading(list);}
    if(typeof shrinkWrapBubbles==='function')shrinkWrapBubbles(list);
    if(forceBottomRole===route.arg){list.dataset.pinned='true';forceBottomRole='';}
    if(!reading||list.dataset.pinned==='true')list.scrollTop=list.scrollHeight;
    else if(changed&&anchor){const next=list.querySelector('[data-message="'+CSS.escape(anchor.dataset.message)+'"]');if(next)list.scrollTop+=next.getBoundingClientRect().top-top;}
    if(list._vp)list._vp.top=list.scrollTop;
    if(changed&&typeof quoteId!=='undefined'&&quoteId)updateComposer();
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
  // The original panel adapted LiangNiang/fake-world ConversationFooter (BottomPopup,
  // EmojiPanel, EmojiList and FloatingButtons), GPLv3, de336cfc469772bccdf00ef1f91bfbf8d3953d08.
  // Seven-column scrolling follows the supplied iPhone reference. See THIRD_PARTY_NOTICES.md.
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
    if(emojiTab==='selfie')emojiTab='all';
    const tabs=[['search','search','搜索表情'],['all','smile','所有表情'],['favorites','heart','收藏表情']];
    const toolbar='<div class="emoji-toolbar" role="tablist" aria-label="表情分类">'+tabs.map(([tab,icon,label])=>'<button type="button" role="tab" aria-selected="'+(emojiTab===tab)+'" class="'+(emojiTab===tab?'active':'')+'" data-emoji-tab="'+tab+'" aria-label="'+label+'">'+icons[icon]+'</button>').join('')+'</div>';
    let content='';
    if(emojiTab==='all')content=(recent.length?'<h3 class="recent-emoji-heading">最近使用</h3><div class="emoji-grid recent-emojis">'+emojiButtons(recent)+'</div>':'')+'<h3>所有表情</h3><div class="emoji-grid">'+emojiButtons(entries)+'</div>';
    if(emojiTab==='search')content='<label class="emoji-search">'+icons.search+'<input id="emoji-search" type="search" value="'+esc(emojiSearch)+'" placeholder="搜索表情" aria-label="搜索表情"></label><h3>'+(term?'搜索结果':'所有表情')+'</h3><div class="emoji-grid">'+emojiButtons(matches)+'</div>'+(!matches.length?'<p class="emoji-empty">没有找到相关表情</p>':'');
    if(emojiTab==='favorites')content='<div class="sticker-heading"><h3>表情库</h3><button type="button" data-action="manage-stickers">整理</button></div><div class="sticker-grid"><button type="button" class="add-sticker" data-action="add-sticker" aria-label="添加收藏表情">'+icons.add+'</button>'+(state.stickers||[]).filter(s=>safeImage(s.image)).map(s=>'<button type="button" data-sticker="'+esc(s.id)+'" aria-label="发送收藏表情"><img src="'+esc(s.image)+'" alt="收藏表情"></button>').join('')+'</div>'+(!(state.stickers||[]).length?'<p class="emoji-empty">添加图片到表情，点按即可发送</p>':'');
    if(emojiTab==='selfie')content='<div class="emoji-unavailable">'+icons.camera+'<p>自拍表情暂未开放</p></div>';
    const board='<section class="emoji-board"'+(emojiExpandedHeight?' style="height:'+emojiExpandedHeight+'px"':'')+' aria-label="表情面板"><div class="emoji-drag-handle" role="separator" aria-label="调整表情面板高度" aria-orientation="horizontal" tabindex="0"><span></span></div><div class="emoji-scroll">'+content+'</div></section>';
    const actions=['all','search'].includes(emojiTab)?'<div class="emoji-floating"><button type="button" data-action="emoji-delete" aria-label="删除上一个表情或文字" '+(!composeText?'disabled':'')+'>'+assetIcon('backspace')+'</button><button type="button" data-action="emoji-send" '+(!canSendComposerDraft()?'disabled':'')+'>发送</button></div>':'';
    return board+'<div class="emoji-controls">'+toolbar+actions+'</div>';
  }
  function renderComposeMore(){return '<button type="button" class="icon-btn classic-inline-more" data-action="toggle-panel" title="更多功能" aria-label="更多功能" aria-expanded="'+(panel==='more')+'">'+icons.add+'</button>';}
  function composeTrailingMode(){
    return canSendComposerDraft()||processingImage?.roleId===route.arg?'send':'more';
  }
  function renderComposeTrailing(){
    const mode=composeTrailingMode();
    if(mode==='more')return renderComposeMore();
    if(panel==='emoji'&&['all','search'].includes(emojiTab))return '';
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
    // Layout can run before the scroll event that releases the bottom pin.
    if(list.dataset.pinned==='true'&&list.scrollTop<prevTop-2&&!chatNearBottom(list)){
      list.dataset.pinned='false';resetChatViewportBaseline(list);return true;
    }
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
    if(snapshot.bottom&&list.dataset.pinned!=='true')return;
    if(snapshot.bottom){list.scrollTop=list.scrollHeight;chatScrolls.delete(snapshot.roleId);}
    else{if(!resized&&snapshot.height===list.clientHeight)list.scrollTop=snapshot.top;chatScrolls.set(snapshot.roleId,list.scrollTop);}
    list._vp.top=list.scrollTop;
  }
  function resizeComposeInput(input){
    if(!input||input.pipiResizePending)return;
    input.pipiResizePending=true;
    requestAnimationFrame(()=>{
      input.pipiResizePending=false;
      if(!input.isConnected||input.hidden||!input.clientWidth)return;
      const isEmpty=!composeText&&!input.textContent&&!input.querySelector('[data-compose-token]');
      const prevMulti=Boolean(input.parentElement?.classList.contains('compose-multiline'));
      const prevHeight=input.style.height;
      if(isEmpty){
        if(!prevHeight&&!prevMulti)return;
        const anchor=captureChatLayout();
        input.style.height='';
        input.parentElement?.classList.remove('compose-multiline');
        input.scrollTop=0;
        restoreChatLayout(anchor);
        return;
      }
      const prevPx=prevHeight?parseFloat(prevHeight):0;
      const singleLine=!prevMulti&&(!prevPx||prevPx<=44);
      if(singleLine&&input.scrollHeight<=44&&input.scrollHeight<=input.clientHeight+1)return;
      const anchor=captureChatLayout(),scroll=input.scrollTop;
      input.style.height='40px';
      const height=Math.min(112,input.scrollHeight);
      input.style.height=height+'px';input.scrollTop=scroll;
      input.parentElement.classList.toggle('compose-multiline',height>44);
      const selection=getSelection();
      if(document.activeElement===input&&selection?.rangeCount&&selection.isCollapsed&&input.contains(selection.anchorNode)){
        const caret=selection.getRangeAt(0).getBoundingClientRect(),box=input.getBoundingClientRect();
        if(caret.height){if(caret.bottom>box.bottom-8)input.scrollTop+=caret.bottom-box.bottom+8;else if(caret.top<box.top+8)input.scrollTop-=box.top+8-caret.top;}
        else if(composerSelection.end>=composeText.length&&composeText.endsWith('\n')){input.scrollTop=input.scrollHeight;}
      }
      restoreChatLayout(anchor);
    });
  }
  let stopComposerDeleteHold=()=>{};
  function canSendComposerDraft(){return panel!=='voice'&&!recordingSession&&!(typeof processingImage!=='undefined'&&processingImage?.roleId===route.arg)&&Boolean(composeText.trim()||composeImage);}
  function syncComposerControls(){
    const trailing=view.querySelector('.compose-trailing'),mode=composeTrailingMode();
    const canSend=canSendComposerDraft();
    const remove=view.querySelector('[data-action=emoji-delete]'),emojiSend=view.querySelector('[data-action=emoji-send]');
    const emojiOwnsSend=Boolean(emojiSend);
    const needsSwap=Boolean(trailing&&(trailing.dataset.mode!==mode||mode==='send'&&!emojiOwnsSend&&!trailing.querySelector('[type=submit]')));
    const nextTrailingHidden=mode==='send'&&emojiOwnsSend;
    const dictationStatus=view.querySelector('.dictation-status');
    const dictationNeedsAnchor=Boolean(dictationStatus&&(dictationStatus.hidden!==(recordingSession?.mode!=='dictation')||!dictationStatus.hidden));
    const anchor=needsSwap||(trailing&&trailing.hidden!==nextTrailingHidden)||dictationNeedsAnchor?captureChatLayout():null;
    let changed=false;
    if(trailing){
      if(needsSwap){trailing.innerHTML=renderComposeTrailing();trailing.dataset.mode=mode;bindActionButtons(trailing);changed=true;}
      const send=trailing.querySelector('[type=submit]');
      if(send){send.disabled=!canSend;send.classList.toggle('has-draft',canSend);send.hidden=emojiOwnsSend;}
      trailing.hidden=nextTrailingHidden;
    }
    if(remove)remove.disabled=!composeText||composeComposing;
    if(emojiSend)emojiSend.disabled=!canSend;
    syncDictationState();
    if(changed)resizeComposeInput(view.querySelector('#compose-text'));if(anchor)restoreChatLayout(anchor);
  }
  function syncComposerDraft(){
    persistChatDrafts();if(route.name==='chat'){if(composeText.trim())window.PipiEngine?.activity(route.arg);else window.PipiEngine?.stopActivity?.(route.arg);}const input=view.querySelector('#compose-text');if(input&&!composeComposing){paintComposer(input,document.activeElement===input);resizeComposeInput(input);syncComposerControls();}else updateComposer();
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
    syncComposerControls();
    if(html){footer.querySelector('.dictation-status').insertAdjacentHTML('beforebegin',html);bindActionButtons(footer);}
  }
  // A null action keeps the original slot without registering a click handler.
  const chatToolPages=[
    [
      ['toolImage','upload-chat-image','照片'], ['toolCamera',null,'拍摄'],
      ['toolVideo',null,['视频','通话']], ['toolLocation',null,'位置'],
      ['toolRedpacket','chat-redpacket','红包'], ['mic','dictation',['语音','转文字']],
      ['toolTransfer','chat-transfer','转账'], ['toolFavorites','favorites','收藏']
    ],[
      ['toolGift',null,'礼物'], ['toolContact','coming-contact-card',['个人','名片']],
      ['toolFile',null,'文件'], ['toolCards',null,'卡券'], ['toolMusic',null,'音乐']
    ]
  ];
  function renderChatTools(){
    const buttons=chatToolPages[morePage].map(([icon,action,label])=>{
      const binding=action?' data-action="'+action+'"':' data-unopened disabled';
      const mic=action==='dictation';
      const caption=Array.isArray(label)?label.map(word=>'<span class="tool-word">'+word+'</span>').join('<wbr>'):label;
      return '<button type="button"'+binding+(mic?' class="compose-dictation" aria-label="语音转文字" aria-pressed="false"':'')+'>'+
        '<span class="panel-icon" data-tool-icon="'+icon+'">'+(mic?micMark:icons[icon])+'</span><span>'+caption+'</span></button>';
    }).join('');
    const dots=chatToolPages.map((_,i)=>'<button type="button" class="'+(morePage===i?'active':'')+'" data-action="more-'+(i?'next':'prev')+'" aria-label="第'+(i+1)+'页" aria-current="'+(morePage===i?'page':'false')+'"></button>').join('');
    return '<div class="more-pages"><div class="compose-panel" role="group" aria-label="聊天工具">'+buttons+'</div></div><div class="panel-dots">'+dots+'</div>';
  }
  function renderComposer() {
    const quote=quotedMessage(quoteId);
    const more=panel==='more'?renderChatTools():'';
    const textField='<div class="compose-field"><div id="compose-text" class="compose-input" '+(panel==='voice'?'hidden':'')+' contenteditable="true" role="textbox" enterkeyhint="send" aria-multiline="true" aria-disabled="false" inputmode="'+(panel==='emoji'?'none':'text')+'" aria-label="输入消息" data-placeholder="发消息…" aria-placeholder="发消息…" spellcheck="false">'+richText(composeText,true)+'</div>'+(panel==='voice'?'<button type="button" class="voice-record" data-record aria-label="按住说话；左上滑取消，右上滑转文字">按住 说话</button>':'')+'</div>';
    const quoteBar=quote?renderMessageQuote(quote,roleById(route.arg),true):'';
    return '<footer class="chat-composer '+(panel==='emoji'?'emoji-open':'')+(quoteBar?' has-quote':'')+'">'+composeImagePreview()+'<div class="dictation-status" role="status" aria-live="polite" hidden><span></span><div class="dictation-actions"><button type="button" data-action="finish-dictation">完成</button><button type="button" data-action="cancel-dictation">取消</button></div></div><form id="compose-form" class="compose-row classic-compose-row">'+iconButton(panel==='voice'?'keyboard':'voice','toggle-voice',panel==='voice'?'切换到键盘输入':'切换到按住说话')+textField+iconButton(panel==='emoji'?'keyboard':'smile','toggle-emoji',panel==='emoji'?'切换到键盘输入':'选择表情')+'<span class="compose-trailing" data-mode="'+composeTrailingMode()+'">'+renderComposeTrailing()+'</span></form>'+quoteBar+(panel==='emoji'||panel==='more'?'<div class="composer-extras">'+(panel==='emoji'?renderEmojiBoard():more)+'</div>':'')+'<input type="file" id="chat-image-file" accept="image/*" hidden><input type="file" id="sticker-file" multiple accept="image/*" hidden></footer>';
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
    footer.classList.toggle('has-quote',next.classList.contains('has-quote'));
    form.querySelector('[data-action=toggle-panel]')?.setAttribute('aria-expanded',String(panel==='more'));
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
      else if(selector==='.composer-quote')form.after(fresh);
      else if(selector==='.composer-extras')(footer.querySelector('.composer-quote')||form).after(fresh);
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
    if(anchor&&!anchor.bottom&&typeof quoteId!=='undefined'&&quoteId&&!old.querySelector('.composer-quote')&&
      !chatHistoryWindows.get(route.arg)?.endId&&chatNearBottom(anchor.list)){
      anchor.bottom=true;anchor.list.dataset.pinned='true';
    }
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
  function scrollChat(messageId='') {
    const list=document.getElementById('chat-messages');
    if(list)requestAnimationFrame(()=>{
      if(!list.isConnected||list!==view.querySelector('#chat-messages'))return;
      if(typeof shrinkWrapBubbles==='function')shrinkWrapBubbles(list);
      if(chatPageTask?.kind==='restore'&&chatPageTask.roleId===route.arg)return;
      if(messageId){
        const target=[...list.querySelectorAll('[data-message]')].find(el=>el.dataset.message===messageId);
        if(target){
          target.scrollIntoView({block:'center'});
          clearTimeout(list.foundTimer);
          list.querySelector('.message-found')?.classList.remove('message-found');
          target.classList.add('message-found');
          // Thumbnail or sync patches may replace the target before the highlight ends.
          list.foundTimer=setTimeout(()=>list.querySelector('.message-found')?.classList.remove('message-found'),1800);
        }
        focusMessageId='';
      }else if(forceBottomRole===route.arg){
        list.scrollTop=list.scrollHeight;chatScrolls.delete(route.arg);forceBottomRole='';
      }else list.scrollTop=chatScrolls.has(route.arg)?chatScrolls.get(route.arg):list.scrollHeight;
      list.dataset.scrollReady='true';list.dataset.pinned=String(!messageId&&!chatScrolls.has(route.arg));
      resetChatViewportBaseline(list);paintNewChatNotice();
    });
  }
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
    const jump=letter=>{
      if(letter==='top'){content.scrollTop=0;return;}
      const group=document.getElementById('contact-group-'+letter);
      if(!group||!content.contains(group))return;
      // Desktop frames can be scaled. Convert the visual offset to scrollTop's layout pixels.
      const box=content.getBoundingClientRect(),scale=content.offsetHeight?box.height/content.offsetHeight:1;
      content.scrollTop+=(group.getBoundingClientRect().top-box.top)/(scale||1);
    };
    rail.querySelectorAll('[data-contact-index]').forEach(button=>button.onclick=()=>jump(button.dataset.contactIndex));
    const follow=event=>{const rect=rail.getBoundingClientRect(),probeX=rect.width>0?rect.left+rect.width/2:event.clientX,button=document.elementFromPoint(probeX,event.clientY)?.closest('[data-contact-index]');if(button&&rail.contains(button))jump(button.dataset.contactIndex);};
    rail.onpointerdown=event=>{if(event.isPrimary===false||event.button!==0||rail.classList.contains('index-scrollable'))return;event.preventDefault();try{rail.setPointerCapture(event.pointerId);}catch{}follow(event);};rail.onpointermove=event=>{if(rail.hasPointerCapture(event.pointerId))follow(event);};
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
    view.querySelectorAll('[data-status-history]').forEach(button=>button.onclick=()=>{const item=state.statusHistory.find(item=>item.id===button.dataset.statusHistory),choice=statusChoice(item.preset);openPage('历史状态',`<div class="status-history-detail"><h3>${icons[choice[2]]}${esc(choice[1])}</h3><p>${esc(item.description||'未填写说明')}</p><time>${esc(new Date(item.startedAt).toLocaleString('zh-CN',{hourCycle:'h23'}))}</time><p>已结束</p></div>`,null);});
    view.querySelectorAll('[data-nav]').forEach(el=>el.onclick=()=>{if(el.closest('.bottom-tabs')&&route.name!==el.dataset.nav)window.PipiNativeHost?.haptic?.('tick');showView(el.dataset.nav,el.dataset.arg||undefined);});
    view.querySelectorAll('[data-edit-memory]').forEach(el=>el.onclick=()=>editMemory(el.dataset.editMemory));
    view.querySelectorAll('[data-delete-memory]').forEach(el=>el.onclick=()=>{
      const roleId=el.dataset.role;
      confirmDialog('删除这条记忆？','删除后将不再向角色提供这条记忆。',async()=>{
        const result=await act('memory.delete',{roleId,id:el.dataset.deleteMemory});
        if(result.deleted!==true)throw Error('记忆未删除，请刷新后核对');
      },'删除');
    });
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
    if(window.PipiStateSync?.needsMetadata?.()&&/^(?:edit-|add-role|new-role|open-status|providers|choose-status|engine-|permission-|delete-role|restore-role)/.test(action)){
      if(!sessionWritable()){hintOfflineWrite();toast('当前为离线只读模式，联网后可编辑资料。');return;}
      const epoch=authEpoch,result=await window.PipiStateSync.ensureMetadata();if(epoch!==authEpoch)return;setState(result.state);
    }
    const r=roleById(route.arg);
    if(action.startsWith('permission-')&&r){const key=action.slice('permission-'.length);await setRoleSwitch(trigger,r,'role.save',{id:r.id,permissions:{[key]:!r.permissions?.[key]}},role=>role.permissions?.[key]);return;}
    if(action==='engine-usage'){await window.PipiUsage.open();return;}
    if(action==='configure-chat-model'){if(typeof openChatModelGuide==='function')openChatModelGuide();return;}
    if(action==='providers'){
      if(window.PipiModels?.openProviders)window.PipiModels.openProviders();
      else window.PipiEngine?.openSettings?.('providers');
      return;
    }
    if(action==='engine-home'||action==='engine-functions'){window.PipiEngine.openSettings(action);return;}
    if(action==='engine-reminders'){window.PipiEngine.openSettings('engine-module','scheduler');return;}
    if(action==='engine-timezone'){await window.PipiEngine.pickTimezone();return;}
    if(action==='role-stickers'||action==='role-reminders'){if(r){if(action==='role-reminders')window.PipiEngine?.invalidateJobs(r.id);showView(action,r.id);}return;}
    if(action==='connection-diagnostics'){openConnectionDiagnostics();return;}
    if(action==='activate-moon'||action==='activate-waterdrop')return activateSkin(trigger,action==='activate-moon'?'moon':'waterdrop');
    if(['skin-tab-mine','skin-tab-market','skin-preview','skin-apply'].includes(action))return handleSkinAction(action,trigger);
    if (['skins','voice-warehouse','settings','role-personas','worldbooks','about','backup','moments','ledger','favorites','services','wallet'].includes(action)) { showView(action); return; }
    if(action==='friend-permissions'){showView(action);return;}
    if(action==='friend-profile'&&r){showView(action,r.id);return;}
    if(action.startsWith('coming-')) { if(window.ClassicEntries?.open(action,{route,state,trigger}))return;toast(({ 'coming-channels':'视频号内容暂未开放','coming-scan':'扫一扫暂未开放','coming-group':'群聊暂未开放','coming-camera':'拍摄暂未开放，可使用「照片」上传图片','coming-call':'音视频通话暂未开放','coming-more':'更多扩展暂未开放','coming-pay':'收付款暂未开放','coming-video':'视频通话暂未开放','coming-location':'位置暂未开放','coming-contact-card':'个人名片发送暂未开放','coming-file':'文件发送暂未开放','coming-cards':'卡券暂未开放','coming-music':'音乐暂未开放','coming-gift':'礼物暂未开放','coming-radar':'雷达加朋友暂未开放','coming-phone-contacts':'手机联系人暂未开放' })[action] || '此功能暂未开放', true); return; }
    switch(action) {
      case 'open-status':if(activeStatus())showView('status');else{statusDraft={preset:'',description:''};showView('status-picker');}break;
      case 'edit-status':{const current=activeStatus();statusDraft={preset:current?.preset||'',description:current?.description||''};showView(current?'status-editor':'status-picker');break;}
      case 'choose-status':view.dataset.keepAliveDirty='true';showView('status-picker');break;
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
      case 'end-status':confirmDialog('结束状态？','结束后将不再展示当前状态。',async isCurrent=>{await act('status.end',{startedAt:Number(trigger.dataset.startedAt)});if(isCurrent()){closeModal(false);await afterOverlayBack();leaveStatusFlow(true);}},'结束状态');break;
      case 'storage': showView('storage');break;
      case 'account-security': showView('account-security');break;
      case 'android-settings': if(window.PipiAndroidPage)location.href='/__android/settings';break;
      case 'android-keepalive': showView('android-keepalive');break;
      case 'back':
        if(route.name==='providers'&&window.PipiModels?.getExpanded?.()){
          window.PipiModels.leaveSource(()=>{
            if(hasPageDraft()){confirmPageLeave(()=>goBack());return;}
            window.PipiModels.restoreCategory(window.PipiModels.getCategory());
            goBack();
          });
          break;
        }
        goBack();break;
      case 'search': searchOpen=!searchOpen; searchTerm=''; refresh(); view.querySelector('#list-search')?.focus(); break;
      case 'global-search':
        globalSearchTerm='';showView('global-search');
        view.querySelector('#list-search')?.focus({preventScroll:true});
        break;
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
      case 'clear-conversation': if(r)confirmClearConversation(r);break;
      case 'delete-role': if(r)confirmDialog('删除这位联系人？','将删除聊天记录、共同记忆、TA 的朋友圈和点赞评论及提醒。转账和红包记录保留在零钱明细里，未领取的款项会自动退回，收藏保留快照。',async isCurrent=>{await act('role.delete',{id:r.id});if(isCurrent()){closeModal(false);await afterOverlayBack();showView('contacts');}},'删除');break;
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
      case 'delete-selected':if(chatSelection){const selected=chatSelection,hasPayment=[...selected.ids].some(id=>['redpacket','transfer'].includes(messageById(id)?.type));confirmDialog('删除选中的消息？',`将删除 ${selected.ids.size} 条聊天记录。${hasPayment?'未领取的红包和转账仍可在零钱明细中处理。':''}`,async isCurrent=>{await act('message.deleteMany',{roleId:selected.roleId,ids:[...selected.ids]});if(isCurrent()){closeModal(false);await afterOverlayBack();}if(chatSelection===selected)finishMessageSelection();},'删除');}break;
      case 'role-menu': if(r) showView('contact-settings',r.id); break;
      case 'toggle-emoji': {const opened=route,opening=panel!=='emoji';if(opening&&window.PipiStateSync?.needsMetadata?.()&&sessionWritable()){if(typeof ensureInteractionMetadata!=='function'||!await ensureInteractionMetadata()||route!==opened)break;}if(opening){emojiTab='all';emojiSearch='';emojiExpandedHeight=0;composerScroll.emoji=0;}changeComposerMode(opening?'emoji':'',!opening);break;}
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
      case 'chat-transfer':
      case 'chat-redpacket':
        if(window.PipiStateSync?.needsMetadata?.()&&(typeof ensureInteractionMetadata!=='function'||!await ensureInteractionMetadata()))break;
        window.PipiFeatures?.transfer?.(action==='chat-transfer'?'transfer':'redpacket',r?.id,{fromChat:true});
        break;
      case 'chat-pat': if(r)await patChat(r.id,'contact');break;
      case 'logout': confirmDialog('退出登录？',isLocalMode()?'本机保存的聊天副本和草稿会清除，本机聊天记录保留。':'本机保存的聊天副本和草稿会清除，服务器上的数据保留。',logout,'退出登录'); break;
      case 'download-backup': downloadBackup(); break;
      case 'review-drafts':if(r)reviewDrafts(r);break;
      case 'export-chat':if(r)await exportChat(r,trigger);break;
      case 'restore-backup': if(!lastStatus?.phonePaired)pickBackup(); break;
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
    if(!button||!list)return;
    const count=newChatMessageIds.size;
    // Keep unread counts available until the reader returns to the bottom.
    const hidden=!(chatHistoryWindows.get(route.arg)?.endId||count&&list.dataset?.pinned==='false'||list.scrollHeight-list.scrollTop-list.clientHeight>360);
    if(button.hidden!==hidden)button.hidden=hidden;
    const label=button.firstElementChild||button;
    const text=count?'↓ '+count+' 条新消息':'↓ 回到最新消息';
    if(label.textContent===text)return;
    label.textContent=text;
    if(count){
      button.setAttribute?.('data-count',count>99?'99+':String(count));
      button.setAttribute?.('aria-label','回到最新消息，'+count+' 条新消息');
    }else{
      button.removeAttribute?.('data-count');
      button.removeAttribute?.('aria-label');
    }
  }
  function bindComposer() {
    const form=view.querySelector('#compose-form'); if(!form)return;
    view.querySelector('.model-guide')?.classList.toggle('chat-tools-open',panel==='more'||panel==='emoji');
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
      if(composeText||input.style.height||input.parentElement?.classList.contains('compose-multiline'))resizeComposeInput(input);
      if(composerScroll.input)input.scrollTop=composerScroll.input;
      const rememberSelection=()=>{composerSelection=readComposerSelection(input);};
      const useKeyboard=(afterInput=false)=>useComposerKeyboard(input,afterInput);
      input.onpointerdown=()=>useKeyboard();
      input.onselect=rememberSelection;input.onkeyup=rememberSelection;input.onclick=()=>{rememberSelection();useKeyboard();};input.onblur=()=>{rememberSelection();if(composeComposing){composeComposing=false;composeText=readComposerText(input);syncComposerControls();persistChatDrafts();}};
      const acceptInput=()=>{composeText=readComposerText(input);rememberSelection();if(!composeComposing){
        if(!composeText&&input.childNodes.length){input.textContent='';if(document.activeElement===input)setComposerSelection(input,0);}
        else{const tokens=compiledEmoji(),needsEmoji=tokens.expression&&[...input.childNodes].some(node=>node.nodeType===Node.TEXT_NODE&&node.data.split(tokens.expression).some(part=>tokens.map.has(part)));
        if(needsEmoji||[...input.children].some(node=>node.tagName!=='BR'&&!node.dataset.composeToken))paintComposer(input,document.activeElement===input);}
      }resizeComposeInput(input);syncComposerControls();persistChatDrafts();};
      input.oninput=event=>{if(!input.isConnected)return;if(event.isComposing)composeComposing=true;acceptInput();if(composeText.trim())window.PipiEngine?.activity(route.arg);else window.PipiEngine?.stopActivity?.(route.arg);useKeyboard();};
      input.addEventListener('compositionstart',()=>{rememberSelection();rememberComposerEdit();composeComposing=true;window.PipiEngine?.activity(route.arg);syncComposerControls();});
      input.addEventListener('compositionend',()=>{composeComposing=false;if(!input.isConnected)return;composeText=readComposerText(input);if(!composeText.trim())window.PipiEngine?.stopActivity?.(route.arg);rememberSelection();resizeComposeInput(input);syncComposerControls();requestAnimationFrame(()=>{if(composeComposing||!input.isConnected)return;acceptInput();if(recordingSession?.transcript)applyDictationTranscript(recordingSession);if(deferredComposerUpdate){deferredComposerUpdate=false;updateComposer();}flushRender();});});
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
        if(event.isPrimary===false||event.button!==0||removeEmoji.disabled)return;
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
    view.querySelectorAll('[data-emoji-tab]').forEach(el=>el.onclick=()=>{if(emojiScroll)emojiScroll.scrollTop=0;emojiTab=el.dataset.emojiTab;updateComposer();if(emojiTab==='search')view.querySelector('#emoji-search')?.focus();});
    const emojiInput=view.querySelector('#emoji-search');if(emojiInput&&!emojiInput.pipiBound){emojiInput.pipiBound=true;bindFilterInput(emojiInput,value=>{emojiSearch=value;if(emojiScroll)emojiScroll.scrollTop=0;},updateComposer);}
    view.querySelectorAll('[data-sticker]').forEach(el=>el.onclick=()=>{const sticker=state.stickers?.find(s=>s.id===el.dataset.sticker);if(sticker&&safeImage(sticker.image)){sendSticker(sticker);}});
    const stickerFile=view.querySelector('#sticker-file');if(stickerFile)stickerFile.onchange=()=>uploadStickers([...stickerFile.files],route,authEpoch);
    const drag=view.querySelector('.emoji-drag-handle');if(drag){let startY=0,height=0;const resize=delta=>{const max=Math.max(220,document.querySelector('.phone-shell').clientHeight-180);emojiExpandedHeight=Math.max(220,Math.min(max,height+delta));const anchor=captureChatLayout();view.querySelector('.emoji-board').style.height=emojiExpandedHeight+'px';restoreChatLayout(anchor);};drag.onpointerdown=e=>{if(e.isPrimary===false||e.button!==0)return;startY=e.clientY;height=view.querySelector('.emoji-board').clientHeight;try{drag.setPointerCapture(e.pointerId);}catch{}};drag.onpointermove=e=>{if(drag.hasPointerCapture(e.pointerId))resize(startY-e.clientY);};drag.onkeydown=e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();height=view.querySelector('.emoji-board').clientHeight;resize(e.key==='ArrowUp'?30:-30);}};}
    const file=view.querySelector('#chat-image-file');
    if(file)file.onchange=()=>{const files=[...file.files];file.value='';void useChatImage(files,route,authEpoch);};
    const record=view.querySelector('[data-record]');
    if(record&&!record.pipiBound){record.pipiBound=true;window.PipiVoiceHold.bind({button:record,host:view.closest('.phone-shell'),
      begin:controls=>startRecording('hold',controls),onError:error=>toast(error.message)});}
    view.querySelectorAll('.more-pages').forEach(el=>{
      if(el.pipiSwipeBound)return;el.pipiSwipeBound=true;
      let active=null,suppressUntil=0;
      const springBack=panelEl=>{
        if(!panelEl)return;
        panelEl.style.transition=reduceMotion.matches?'none':'transform 180ms cubic-bezier(0.32,0.72,0,1)';
        panelEl.style.transform='translate3d(0,0,0)';
        setTimeout(()=>{if(panelEl.isConnected){panelEl.style.transition='';panelEl.style.transform='';}},200);
      };
      const animatePageIn=dir=>{
        const fresh=view.querySelector('.more-pages > .compose-panel');
        if(!fresh||reduceMotion.matches||typeof fresh.animate!=='function')return;
        fresh.animate([{transform:'translate3d('+(dir*26)+'%,0,0)',opacity:.65},{transform:'translate3d(0,0,0)',opacity:1}],{duration:190,easing:'cubic-bezier(0.32,0.72,0,1)'});
      };
      const onMove=e=>{
        if(!active||e.pointerId!==active.id)return;
        if(!el.isConnected||route.name!=='chat'||panel!=='more'){active=null;cleanup();return;}
        const dx=e.clientX-active.x,dy=e.clientY-active.y;
        if(!active.dragging){
          if(Math.abs(dy)>Math.abs(dx)&&Math.abs(dy)>10){finish(e,true);return;}
          if(Math.abs(dx)<10||Math.abs(dx)<=Math.abs(dy)*1.05)return;
          active.dragging=true;
        }
        const now=performance.now();
        active.velocity=(e.clientX-active.lastX)/Math.max(1,now-active.at);
        active.lastX=e.clientX;active.at=now;active.dx=dx;
        const blocked=(dx>0&&morePage===0)||(dx<0&&morePage===1);
        const offset=dx*(blocked?0.24:0.82);
        if(active.panelEl){active.panelEl.style.transition='none';active.panelEl.style.transform='translate3d('+offset+'px,0,0)';}
      };
      const cleanup=()=>{window.removeEventListener('pointermove',onMove);window.removeEventListener('pointerup',onUp);window.removeEventListener('pointercancel',onCancel);};
      const finish=(e,cancelled)=>{
        if(!active||(e&&e.pointerId!==active.id))return;
        const current=active;active=null;cleanup();
        if(!el.isConnected||route.name!=='chat'||panel!=='more')return;
        const dx=e?e.clientX-current.x:current.dx,dy=e?e.clientY-current.y:0;
        if(current.dragging)suppressUntil=performance.now()+350;
        const wantNext=dx<0&&morePage===0,wantPrev=dx>0&&morePage===1;
        const quick=Math.abs(dx)>=22&&Math.abs(current.velocity)>=0.35;
        const horizontal=Math.abs(dx)>=36&&Math.abs(dx)>Math.abs(dy)*1.15;
        if(!cancelled&&current.dragging&&(wantNext||wantPrev)&&(horizontal||quick)){
          morePage=wantNext?1:0;
          composerPointerSettling=false;
          updateComposer();
          animatePageIn(wantNext?1:-1);
        }else if(current.dragging){
          springBack(current.panelEl);
        }
      };
      const onUp=e=>finish(e,false);
      const onCancel=e=>finish(e,true);
      el.addEventListener('pointerdown',e=>{
        if(e.isPrimary===false||e.button!==0)return;
        if(active)finish(null,true);
        active={id:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,dx:0,at:performance.now(),velocity:0,dragging:false,panelEl:el.querySelector('.compose-panel')};
        window.addEventListener('pointermove',onMove);
        window.addEventListener('pointerup',onUp);
        window.addEventListener('pointercancel',onCancel);
      });
      el.addEventListener('click',e=>{
        if(performance.now()<suppressUntil){e.preventDefault();e.stopPropagation();}
      },true);
    });
    syncComposerControls();
  }
  function renderPendingSend(outgoing,failed=false){
    const text=outgoing.text?`<div class="message-bubble">${richText(outgoing.text)}</div>`:'';
    const picture=outgoing.image?`<div class="message-bubble image-bubble${outgoing.stickerId?' sticker-bubble':''}"><img class="message-image delivery-image" src="${esc(outgoing.image)}" alt="${failed?'未确认送达的图片':'正在发送的图片'}"></div>`:'';
    const voice=outgoing.durationMs?`<div class="message-bubble"><span class="voice-message voice-mine">${icons.voiceBubbleWave}<span>${Math.ceil(outgoing.durationMs/1000)}″</span></span></div>`:'';
    // Match the saved row's order. Only the primary bubble bounds the retry target.
    const primary=text||picture||voice;
    const retry=failed?`<button type="button" class="message-failure" data-failed-send="${esc(outgoing.requestId)}" aria-label="消息未确认送达，点按重试、编辑或删除">!</button>`:'';
    const main=failed?`<div class="message-delivery">${primary}${retry}</div>`:primary;
    const label=outgoing.automatic&&!onlineForChat()?'发送中 · 等待联网':outgoing.automatic&&outgoing.retryCount?'正在重试（第'+outgoing.retryCount+'次）':outgoing.phase==='queued'?'待发送':'发送中…';
    const status=failed?(outgoing.error?'<div class="message-label">'+esc(outgoing.error)+'</div>':''):'<div class="message-label" style="text-align:right;margin-top:5px">'+esc(label)+'</div>';
    // Resolve the live source; never keep a second copy of a withdrawn quote.
    const source=outgoing.quote&&quotedMessage(outgoing.quote,outgoing.roleId);
    const quote=source?renderMessageQuote({
      messageId:source.id,sender:source.sender,type:source.type,
      content:source.type==='text'?String(source.content||'').slice(0,240):'',
      thumb:source.meta?.thumb,stickerId:source.meta?.stickerId
    },roleById(outgoing.roleId)):'';
    return `<div class="message-row mine${failed?' delivery-error':''}" ${failed?'':'data-pending-id="'+esc(outgoing.requestId)+'"'}><span>${avatar(state.profile,43)}</span><div class="message-body">${main}${text?picture:''}${quote}${status}</div></div>`;
  }
  function showPendingSend(pending){
    pendingSends.set(pending.requestId,pending);
    if(pending.resuming){if(route.name==='chat'&&route.arg===pending.roleId)refresh();return;}
    window.PipiNativeHost?.haptic?.('confirm');
    const list=view.querySelector('#chat-messages');
    if(route.name==='chat'&&route.arg===pending.roleId&&list){list.dataset.pinned='true';list.insertAdjacentHTML('beforeend',renderPendingSend(pending));if(pending.quote)bindChat(list.lastElementChild);list.scrollTop=list.scrollHeight;}
  }
  function removePendingSend(requestId){
    pendingSends.delete(requestId);
    view.querySelector('[data-pending-id="'+requestId+'"]')?.remove();
  }
  // A checkpoint can describe the chat but cannot authorize a send. Share
  // only the metadata read. Each action must still own its original target.
  let sendMetadataTask;
  function withChatModel(current,send,editing=false){
    const opened=route,epoch=authEpoch,roleId=route.arg;
    if(!mayQueueChat()){hintOfflineWrite();return false;}
    const active=()=>authEpoch===epoch&&route===opened&&route.name==='chat'&&route.arg===roleId&&
      mayQueueChat()&&roleById(roleId)&&current();
    const proceed=()=>{
      if(!active())return false;
      if(typeof needsChatModel!=='function'||needsChatModel(true)!==false){
        if(editing)throw new Error('还没有配置聊天模型，请先配置后再发送。');
        if(typeof explainMissingModel==='function')explainMissingModel();
        return false;
      }
      return send();
    };
    const sync=window.PipiStateSync;
    if(!onlineForChat()||!sync?.needsMetadata?.()||typeof state?.settings?.ai?.assign?.chat==='string')return proceed();
    if(!active()||typeof sync.ensureMetadata!=='function')return false;
    const scope=sessionScope;
    if(!sendMetadataTask||sendMetadataTask.epoch!==epoch||sendMetadataTask.scope!==scope){
      const task=sendMetadataTask={epoch,scope};
      task.ready=sync.ensureMetadata({chatOnly:true}).then(result=>{
        if(epoch!==authEpoch||scope!==sessionScope||!sessionWritable())return false;
        if(result.state)receiveState(result.state);
        return true;
      }).finally(()=>{if(sendMetadataTask===task)sendMetadataTask=null;});
    }
    return sendMetadataTask.ready.then(ready=>ready&&scope===sessionScope&&proceed(),error=>{
      if(scope===sessionScope&&active()&&!error.stale)toast(error.message);
      return false;
    });
  }
  async function sendMessage(keepEmoji=false,explicit=false) {
    if(typeof sessionWritable!=='function')return;
    if(!mayQueueChat()){persistChatDrafts();hintOfflineWrite();toast('登录或模型尚未确认，已保留草稿。');return;}
    if(composeComposing){
      if(!explicit)return;
      const editor=view.querySelector('#compose-text');if(!editor)return;
      const current=readComposerText(editor);
      editor.blur();editor.focus({preventScroll:true});composeComposing=false;
      composeText=readComposerText(editor)||current;
    }
    if(typeof canSendComposerDraft!=='function'||!canSendComposerDraft())return;
    if(onlineForChat()&&window.PipiStateSync?.needsMetadata?.()&&typeof state?.settings?.ai?.assign?.chat!=='string'){
      if(typeof window.PipiStateSync.ensureMetadata!=='function')return;
      const opened=route,epoch=authEpoch;
      const text=composeText,image=composeImage,sticker=composeStickerId,quote=quoteId,sequence=chatImageSequence;
      const unchanged=()=>!composeComposing&&canSendComposerDraft()&&text===composeText&&image===composeImage&&
        sticker===composeStickerId&&quote===quoteId&&sequence===chatImageSequence;
      if(!await withChatModel(unchanged,()=>true)||epoch!==authEpoch||route!==opened||!sessionWritable()||!unchanged())return;
    }
    const r=roleById(route.arg);if(!r)return;
    if(typeof needsChatModel!=='function'||needsChatModel(true)!==false){if(typeof explainMissingModel==='function')explainMissingModel();return;}
    if(typeof submitOutgoing!=='function'||window.PipiPageState&&typeof window.PipiPageState.schedule!=='function')return;
    const draft={text:composeText.trim(),image:composeImage,imageMeta:composeImageMeta,stickerId:composeStickerId,quote:quotedMessage(quoteId)?.id||''};
    const same=item=>item.roleId===r.id&&item.text===draft.text&&item.image===draft.image&&item.quote===draft.quote&&item.stickerId===draft.stickerId;
    // Only double taps on the same unsaved draft are duplicates. Once the
    // composer clears, typing the same words again is a new message.
    const retyped=draft.text&&drafts.get(r.id)?.text?.trim()===draft.text;
    if([...preparingSends.values()].some(item=>!item.phase&&same(item))||
      !retyped&&[...pendingSends.values()].some(item=>!item.confirmed&&same(item))){toast('正在发送…',true);return;}
    // Prepare the ID before clearing the active draft and its undo history.
    let warning=draft.text.length>16000?'这条消息超出长度限制，可以分成几条发送':'',requestId;
    if(!warning){
      try{requestId=crypto.randomUUID();}catch{warning='消息未发送，请稍后重试。';}
    }
    if(warning){toast(warning);return;}
    const original=composeText,opened=route,epoch=authEpoch,sequence=chatImageSequence,reference=quoteId;
    return submitOutgoing({...draft,roleId:r.id,requestId},()=>{
      if(epoch!==authEpoch)return;
      if(route.name==='chat'&&route.arg===r.id){
        if(composeText!==original||composeImage!==draft.image||composeStickerId!==draft.stickerId||quoteId!==reference||sequence!==chatImageSequence||composeComposing)return;
        const input=view.querySelector('#compose-text');
        if(input){input.textContent='';input.style.height='';input.parentElement?.classList.remove('compose-multiline');if(document.activeElement===input)setComposerSelection(input,0);}
        const restoreEmoji=route===opened&&keepEmoji&&panel==='emoji';
        // 正文到达时服务器会重置输入状态。提前发“停止输入”会让上一条抢先触发回复。
        window.PipiEngine?.resetActivity?.(r.id);
        composeText='';composeImage='';composeImageMeta=null;composeStickerId='';quoteId='';composerSelection={start:0,end:0};drafts.delete(r.id);composerHistories.delete(r.id);
        window.PipiPageState?.schedule({immediate:Boolean(original||reference)});
        panel=restoreEmoji?'emoji':'';if(draft.image&&view.querySelector('.compose-image-preview'))paintImagePreview();forceBottomRole=r.id;chatScrolls.delete(r.id);updateComposer();
        return;
      }
      const saved=drafts.get(r.id);
      if(!saved||(saved.text||'')!==original||(saved.image||'')!==(draft.image||'')||(saved.stickerId||'')!==(draft.stickerId||'')||(saved.quote||'')!==(reference||''))return;
      window.PipiEngine?.resetActivity?.(r.id);
      drafts.delete(r.id);composerHistories.delete(r.id);
      viewStack?.invalidate?.(node=>node.dataset?.route==='chat'&&node.dataset?.chatRole===r.id);
      window.PipiPageState?.schedule({immediate:true});
      if(route.name==='chats')scheduleRender();
    });
  }
  let cachedBinding=null,loadedBox='',boxRead=0,uploadOrder=0,authoritySnapshot='';
  const preparingSends=new Map();
  const retryDelays=[1000,2000,5000,15000,30000];
  const draining=new Map(),checkingReceipts=new Map(),sendCooldowns=new WeakMap();
  const livePosts=new WeakMap();
  const recoveryConcurrency=4;
  let sendTimer,accountPause=null;
  function outboxBinding(){
    if(!sessionScope||!chatEpoch)return;
    if(!sessionConfirmed)return cachedBinding?.scope===sessionScope&&cachedBinding.epoch===chatEpoch?cachedBinding:null;
    const id=lastStatus?.appearance?.installationId;
    if(!id||lastStatus.appSessionScope!==sessionScope)return;
    const mode=lastStatus.localMode?(lastStatus.phonePaired?'paired':'local'):'server';
    if(mode==='paired'&&!lastStatus.phoneProfileId)return;
    return {mode,scope:sessionScope,epoch:chatEpoch,namespace:JSON.stringify([mode,id,lastStatus.phoneProfileId||'',sessionScope,chatEpoch])};
  }
  function sendPauseUntil(binding){
    return accountPause?.namespace===binding.namespace?accountPause.until:0;
  }
  // A slow HTTP response need not hold up the next line once the server
  // has recorded this exact send. Never infer delivery from text or time.
  function checkBlockedPost(binding,pending){
    const post=livePosts.get(pending);
    if(!post||post.checking||pending.confirmed||pending.cancelled)return;
    const {roleId,requestId,order}=pending;
    const waiting=()=>[...failedSends.values()].some(row=>row.automatic&&row.roleId===roleId&&row.order>order);
    if(!waiting())return;
    const current=()=>livePosts.get(pending)===post&&pendingSends.get(requestId)===pending&&
      !pending.confirmed&&!pending.cancelled&&binding.namespace===outboxBinding()?.namespace;
    post.checking=true;
    // Only probe a blocked conversation. Fast sends and single messages
    // need no extra requests. An unknown result leaves normal retries intact.
    async function check(attempt){
      if(!current()||!waiting()||localMode!=='online'||!onlineForChat()||sendPauseUntil(binding)>Date.now())return;
      let receipts;
      try{({receipts}=await api('/api/chat/receipts',{roleId,requestIds:[requestId]},'POST',true,{suppressFailure:true}));}
      catch{return;}
      if(!current()||!Array.isArray(receipts)||receipts.length!==1)return;
      const receipt=receipts[0];
      if(receipt?.requestId!==requestId||receipt.expired||receipt.roleId!=null&&receipt.roleId!==roleId)return;
      if(receipt.accepted===true&&typeof receipt.messageId==='string'&&receipt.messageId){
        await settleSend(binding,roleId,requestId,false);
      }else if(receipt.accepted===false&&attempt<2){
        post.timer=setTimeout(()=>check(attempt+1),400*(attempt+1));
      }
    }
    post.timer=setTimeout(()=>check(0),Math.max(0,post.started+250-Date.now()));
  }
  function scheduleSends(){
    if(sendTimer!=null){clearTimeout(sendTimer);sendTimer=null;}
    if(localMode!=='online'||!onlineForChat()||!failedSends.size)return;
    const binding=outboxBinding();
    if(!binding)return;
    for(const pending of pendingSends.values())checkBlockedPost(binding,pending);
    if(draining.size>=recoveryConcurrency)return;
    // Only the oldest automatic send in each conversation can run. Restored
    // drafts never opt in, and a delay only applies to this conversation.
    const busy=new Set([...draining.keys(),...checkingReceipts.keys()]),heads=new Map();
    for(const sends of [pendingSends,preparingSends])for(const item of sends.values())if(!item.confirmed)busy.add(item.roleId);
    for(const item of failedSends.values()){
      if(!item.automatic||busy.has(item.roleId))continue;
      const head=heads.get(item.roleId);
      if(!head||item.order<head.order)heads.set(item.roleId,item);
    }
    let row,due=Infinity;
    const now=Date.now(),resume=Math.max(now,sendPauseUntil(binding));
    for(const head of heads.values()){
      if(!roleById(head.roleId))continue;
      const at=Math.max(resume,head.retryAt||0,sendCooldowns.get(head)||0);
      if(!row||at<due||at===due&&head.order<row.order){row=head;due=at;}
    }
    if(!row)return;
    const wait=Math.min(2147483647,due-now);
    sendTimer=setTimeout(async()=>{
      sendTimer=null;
      if(binding.namespace!==outboxBinding()?.namespace||!onlineForChat()||localMode!=='online')return;
      if(due>Date.now()||sendPauseUntil(binding)>Date.now()||failedSends.get(row.requestId)!==row||
        checkingReceipts.has(row.roleId)||draining.has(row.roleId)||
        [...pendingSends.values(),...preparingSends.values()].some(item=>!item.confirmed&&item.roleId===row.roleId))return scheduleSends();
      draining.set(row.roleId,row);
      scheduleSends();
      try{
        if(window.PipiStateSync?.needsMetadata?.()&&typeof state?.settings?.ai?.assign?.chat!=='string'){
          const result=await window.PipiStateSync.ensureMetadata({chatOnly:true});
          if(binding.namespace!==outboxBinding()?.namespace)return;
          if(result.state)receiveState(result.state);
        }
        if(binding.namespace!==outboxBinding()?.namespace||!onlineForChat()||localMode!=='online')return;
        await submitOutgoing(row,null,row,false,true);
      }catch(error){
        if(!error.stale)recordConnectionIssue('outbox',error);
      }finally{
        if(draining.get(row.roleId)===row)draining.delete(row.roleId);
        // A live tab may still own the lock or a receipt check may have failed.
        if(failedSends.get(row.requestId)===row)sendCooldowns.set(row,Date.now()+5000);
        scheduleSends();
      }
    },wait);
  }
  function mayQueueChat(){
    if(!outboxBinding())return false;
    if(!sessionConfirmed)return localMode==='offline'&&cachedBinding?.ready?.includes(route.arg);
    return sessionWritable()||localMode==='offline';
  }
  function onlineForChat(){
    return sessionWritable()&&(isLocalMode()||globalThis.navigator?.onLine!==false||connection.getState().recentSuccess);
  }
  async function outboxStore(binding,command){
    if(!binding||binding.namespace!==outboxBinding()?.namespace)throw Object.assign(Error('登录或聊天资料已变化，请核对消息。'),{stale:true});
    command.namespace=binding.namespace;
    if(binding.mode!=='server')return (await api('/api/chat/local-outbox',command,'POST',true)).result;
    if(!window.PipiLocalCache?.outbox)throw Error('无法打开本机存储，请检查浏览器设置。');
    return window.PipiLocalCache.outbox(binding.scope,command);
  }
  async function storeSend(binding,item,previous){
    const row={...item,client_msg_id:item.requestId,stamp:crypto.randomUUID()};
    delete row.namespace;
    if(!await outboxStore(binding,{op:'put',row,id:row.requestId,roleId:row.roleId,previous:previous?.requestId,stamp:previous?.stamp}))
      throw Object.assign(Error('消息已在其他页面处理，请核对聊天记录。'),{conflict:true});
    return row;
  }
  function settleSend(binding,roleId,id,visible=true){
    if(binding?.namespace!==outboxBinding()?.namespace||!binding)return;
    const pending=pendingSends.get(id);
    if(pending?.roleId===roleId){
      // Keep the optimistic bubble until a message snapshot actually arrives.
      if(visible)pending.observed=true;
      if(pending.confirmed)return;
      pending.confirmed=true;
      const post=livePosts.get(pending);
      if(post?.timer!=null)clearTimeout(post.timer);
      if(draining.get(roleId)?.requestId===id)draining.delete(roleId);
    }
    if(failedSends.get(id)?.roleId===roleId)failedSends.delete(id);
    scheduleSends();
    return outboxStore(binding,{op:'remove',roleId,id}).catch(()=>{loadedBox='';});
  }
  async function reconcileSends(binding,rows){
    if(!onlineForChat())return;
    for(const roleId of new Set(rows.map(row=>row.roleId))){
      if(!roleById(roleId)||roleById(roleId).permissions?.blocked)continue;
      const group=rows.filter(row=>row.roleId===roleId);
      while(group.length){
        const batch=group.splice(0,100),requestIds=batch.map(row=>row.requestId);
        if(binding.namespace!==outboxBinding()?.namespace)return;
        const {receipts}=await api('/api/chat/receipts',{roleId,requestIds},'POST',true,{suppressFailure:true});
        if(binding.namespace!==outboxBinding()?.namespace)return;
        for(const receipt of receipts||[]){
          if(!requestIds.includes(receipt.requestId))continue;
          if(receipt.accepted||receipt.expired)await settleSend(binding,roleId,receipt.requestId);
        }
      }
    }
  }
  async function reloadSends(binding,probe=true){
    const read=++boxRead;
    const current=()=>read===boxRead&&binding.namespace===outboxBinding()?.namespace;
    let rows=await outboxStore(binding,{op:'list'});
    if(binding.mode==='paired'){
      const drafts=await outboxStore(binding,{op:'review'});
      if(!current())return;
      oldDrafts=drafts;
      if(route.name==='chat-info')refresh();
    }
    if(!current())return;
    const legacy=sessionConfirmed&&window.PipiFeatures?.legacySends?.(binding.scope);
    if(legacy?.length){
      let migrated=true;
      for(const item of legacy){
        if(predatesRestore(/^p2_([ir][a-f0-9]{24})_/.exec(item.requestId)?.[1])){migrated=false;continue;}
        if(rows.some(row=>row.requestId===item.requestId))continue;
        rows.push(await storeSend(binding,{...item,order:Date.now(),phase:'unknown'}));
      }
      if(!current())return;
      if(migrated)window.PipiFeatures.migratedSends(binding.scope);
    }
    rows.sort((a,b)=>a.order-b.order);
    const previously=failedSends.size;
    failedSends.clear();
    for(const item of rows){
      uploadOrder=Math.max(uploadOrder,item.order||0);
      if(!roleById(item.roleId))continue;
      item.automatic=item.automatic===true&&['queued','sending'].includes(item.phase)&&
        item.requestId.startsWith('p2_'+binding.epoch+'_')&&Number.isInteger(item.retryCount)&&
        item.retryCount>=0&&item.retryCount<=retryDelays.length&&Number.isFinite(item.retryAt);
      failedSends.set(item.requestId,item);
    }
    for(const pending of pendingSends.values()){
      if(pending.durable&&!rows.some(row=>row.requestId===pending.requestId))pending.cancelled=true;
    }
    try{
      if(!probe||!rows.length||!onlineForChat())return;
      // Check batches independently. Another wake can call scheduleSends()
      // while the original receipt request is still on the wire.
      const groups=new Map();
      for(const row of rows){
        if(!groups.has(row.roleId))groups.set(row.roleId,[]);
        groups.get(row.roleId).push(row);
      }
      for(const [id,group] of groups)checkingReceipts.set(id,group);
      const work=groups.entries();
      let failure;
      async function checkNext(){
        for(const [id,group] of work){
          try{if(checkingReceipts.get(id)===group)await reconcileSends(binding,group);}
          catch(error){if(!failure)failure=error;}
          finally{
            if(checkingReceipts.get(id)===group){
              checkingReceipts.delete(id);
              scheduleSends();
            }
          }
        }
      }
      await Promise.all(Array.from({length:Math.min(groups.size,recoveryConcurrency)},checkNext));
      if(failure)throw failure;
    }
    finally{if(current()){if((previously||rows.length)&&route.name==='chat')refresh();scheduleSends();}}
  }
  function resumeOutbox(){
    const binding=outboxBinding();
    if(!binding)return;
    // No state snapshot may arrive while offline. Check receipts again on recovery.
    const key=binding.namespace+(localMode==='online'&&onlineForChat())+':'+connection.offlineEpoch;
    if(binding.mode==='server'&&sessionConfirmed&&typeof state?.settings?.ai?.assign?.chat==='string'){
      const ai=state.settings.ai,status=window.PipiChatReadiness?.status;
      const ready=state.roles.filter(r=>!r.permissions?.blocked&&typeof status==='function'&&status(r.personaModel&&r.rolePersonaId&&r.modelId?{...ai,assign:{...ai.assign,chat:r.modelId}}:ai)?.ready).map(r=>r.id);
      const identity={...binding,ready},snapshot=JSON.stringify(identity);
      cachedBinding=identity;
      if(authoritySnapshot!==snapshot){
        authoritySnapshot=snapshot;
        void outboxStore(binding,{op:'bind',identity}).catch(()=>{authoritySnapshot='';});
      }
    }
    if(loadedBox===key){scheduleSends();return;}
    if(loadedBox&&!loadedBox.startsWith(binding.namespace)){failedSends.clear();for(const pending of pendingSends.values())pending.cancelled=true;}
    loadedBox=key;
    void reloadSends(binding).catch(error=>{if(!error.stale){loadedBox='';recordConnectionIssue('outbox',error);}});
  }
  window.addEventListener?.('pipi-outbox-updated',event=>{
    const binding=outboxBinding();
    if(binding&&binding.scope===event.detail.scope)void reloadSends(binding,false).catch(()=>{loadedBox='';});
  });
  async function submitOutgoing(item,onStored,previous,locked=false,automatic=false){
    if(!automatic&&(typeof needsChatModel!=='function'||needsChatModel(true,item.roleId)!==false)){if(typeof explainMissingModel==='function')explainMissingModel();return false;}
    const binding=outboxBinding();
    if(!binding||!mayQueueChat()){toast('登录状态尚未确认，消息仍保留在输入框。');return false;}
    const {roleId}=item,epoch=authEpoch,opened=route;
    if(item!==previous&&!item.requestId.startsWith('p2_'))item={...item,requestId:'p2_'+binding.epoch+'_'+item.requestId};
    const {requestId}=item;
    const active=()=>epoch===authEpoch&&binding.namespace===outboxBinding()?.namespace;
    if(pendingSends.has(requestId)||preparingSends.has(requestId))return false;
    // Reserve the click order before either the browser lock or storage can yield.
    if(!locked)item={...item,order:previous?.order||(uploadOrder=Math.max(Date.now(),uploadOrder+1))};
    preparingSends.set(requestId,item);
    // The record stamp protects the durable transition. Keep the whole upload
    // under one browser lock so a second tab cannot claim a live sending row.
    const locks=globalThis.navigator?.locks;
    if(!locked&&locks?.request){
      const key=JSON.stringify([binding.namespace,roleId,previous?.requestId||requestId]);
      try{
        return await locks.request(key,{ifAvailable:true},lock=>{
          preparingSends.delete(requestId);
          if(!active())return false;
          if(!lock){if(!automatic)toast('其他页面正在发送这条消息。');return false;}
          return submitOutgoing(item,onStored,previous,true,automatic);
        });
      }catch{toast('无法锁定本机记录，请稍后重试。');return false;}
      finally{if(preparingSends.delete(requestId)&&active())scheduleSends();}
    }
    let pending,record,posted=false;
    try{
      if(previous){
        if(!automatic||previous.retryCount||previous.phase==='sending'){
          try{await reconcileSends(binding,[previous]);}
          catch(error){
            // A gateway may also fail the receipt lookup. An unchanged
            // request ID is idempotent, but never bypass an auth rejection.
            if(!automatic||!active()||error.stale||!(error.status>=500||error.code==='NETWORK_ERROR'||error.code==='NETWORK_TIMEOUT'))throw error;
          }
        }
        if(!active()||failedSends.get(previous.requestId)?.stamp!==previous.stamp){
          if(active()&&route.name==='chat')refresh();
          return false;
        }
      }
      const {order}=item;
      record=await storeSend(binding,{...item,phase:'queued',automatic:true,order,error:'',retryAt:0,retryCount:automatic?item.retryCount||0:0},previous);
      if(!active())return false;
      if(previous)failedSends.delete(previous.requestId);
      preparingSends.delete(requestId);
      onStored?.();
      // Only a deliberate send in this chat should leave a historical page.
      // Incoming messages and automatic outbox recovery keep the reading position.
      const paging=window.PipiStateSync?.client?.paging;
      const follow=!automatic&&!record.editId&&paging&&route===opened&&route.name==='chat'&&route.arg===roleId&&
        (paging.info(roleId).endId||chatHistoryWindows.get(roleId)?.endId||
          chatPageTask?.roleId===roleId&&['around','restore','older','newer'].includes(chatPageTask.kind));
      if(follow)void requestChatPage('followLatest',roleId);
      const ahead=row=>row.roleId===roleId&&row.requestId!==requestId&&row.order<order;
      const earlier=(!automatic&&draining.has(roleId))||[...preparingSends.values()].some(ahead)||
        [...pendingSends.values()].some(row=>!row.confirmed&&ahead(row))||
        [...failedSends.values()].some(row=>row.automatic&&ahead(row));
      if(!onlineForChat()||localMode!=='online'||earlier||sendPauseUntil(binding)>Date.now()){
        failedSends.set(requestId,record);
        return false;
      }
      if(!roleById(roleId)||roleById(roleId).permissions?.blocked)throw Error('当前联系人不可发送消息。');
      if(needsChatModel(true,roleId))throw Error('请先配置聊天模型，再重试这条消息。');
      pending={...record,phase:'sending',durable:true,resuming:automatic};
      showPendingSend(pending);
      record=await storeSend(binding,{...record,phase:'sending'},record);
      const {text,image,imageMeta,quote,stickerId,audio,durationMs}=record;
      async function upload(key,source,voice=false){
        if(!source||record[key])return;
        if(!active()||pending.cancelled)throw Object.assign(Error(),{stale:true});
        const url=voice?await uploadMedia(new Blob([Uint8Array.from(atob(source.slice(source.indexOf(',')+1)),c=>c.charCodeAt(0))],{type:'audio/wav'})):await uploadImageData(source);
        record=await storeSend(binding,{...record,[key]:url},record);
      }
      const sources={image:['uploadedImage',image],thumb:['uploadedThumb',imageMeta?.thumb],
        modelImage:['uploadedModel',imageMeta?.modelImage],audio:['uploadedAudio',audio]};
      let result;
      for(let attempt=0;attempt<2;attempt++){
        for(const [key,source] of Object.values(sources))await upload(key,source,key==='uploadedAudio');
        if(!active()||pending.cancelled||pending.observed)return !!pending.observed;
        if(!onlineForChat())throw Object.assign(Error(),{code:'OFFLINE_READ_ONLY'});
        if(!roleById(roleId)||roleById(roleId).permissions?.blocked||needsChatModel(true,roleId))throw Error('请先配置聊天模型，再重试这条消息。');
        const body=record.editId?{roleId,requestId,text,messageId:record.editId,expectedFailureId:record.failureId,keepMedia:record.keepMedia,keepQuote:record.keepQuote}:
          {roleId,requestId,client_msg_id:requestId,text:text||'',image:record.uploadedImage||undefined,stickerId:stickerId||undefined,quoteId:quote||undefined,
            ...(audio?{audio:record.uploadedAudio,durationMs}:{}),...(imageVariants?{thumb:record.uploadedThumb,modelImage:record.uploadedModel}:{})};
        try{
          posted=true;
          const operation=api(record.editId?'/api/chat/edit-retry':'/api/chat/send',body);
          if(!record.editId){
            livePosts.set(pending,{started:Date.now()});
            checkBlockedPost(binding,pending);
          }
          try{result=await operation;}
          finally{
            const post=livePosts.get(pending);
            if(post?.timer!=null)clearTimeout(post.timer);
            livePosts.delete(pending);
          }
          break;
        }catch(error){
          if(pending.confirmed)return true;
          const fields=error.missingFields;
          if(attempt||record.editId||error.status!==404||error.code!=='CHAT_MEDIA_MISSING'||
            !Array.isArray(fields)||!fields.length||fields.length>4||!active()||pending.cancelled||pending.observed)throw error;
          const {receipts}=await api('/api/chat/receipts',{roleId,requestIds:[requestId]},'POST',true,{suppressFailure:true});
          if(!active()||pending.cancelled||pending.observed)return !!pending.observed;
          const receipt=Array.isArray(receipts)&&receipts.length===1&&receipts[0];
          if(receipt?.requestId!==requestId)throw error;
          if(receipt.accepted===true||receipt.expired===true){
            await settleSend(binding,roleId,requestId);
            return receipt.accepted===true;
          }
          if(receipt.accepted!==false||receipt.expired!=null||receipt.messageId!=null)throw error;
          const repaired={...record};
          for(const field of fields){
            if(typeof field!=='string'||!Object.hasOwn(sources,field))throw error;
            const [key,source]=sources[field];
            if(!body[field]||body[field]!==repaired[key]||!/^data:(?:image|audio)\/[^,]+;base64,./i.test(source))throw error;
            delete repaired[key];
          }
          // Compare-and-swap the same version under the original request lock.
          record=await storeSend(binding,repaired,record);
        }
      }
      if(!active()||pending.cancelled)return false;
      await settleSend(binding,roleId,requestId);
      if(!active())return false;
      receiveState(result.state);if(result.notice)toast(result.notice);
      // Fill missing context only after delivery, and only if the user has
      // stayed at the live edge of this same conversation.
      if(follow){
        const current=()=>route===opened&&active()&&paging===window.PipiStateSync?.client?.paging&&
          !chatPageTask&&!chatHistoryWindows.get(roleId)?.endId;
        void paging.fillLatest(roleId,current).then(next=>{if(next&&current())receiveState(next);}).catch(error=>{
          if(!error.stale&&error.name!=='AbortError')console.warn('未能补充最近的聊天记录',error);
        });
      }
      return true;
    }catch(err){
      if(!active()||err.stale||pending?.cancelled)return false;
      if(pending?.confirmed||pending?.observed)return true;
      if(record&&!err.conflict){
        if(err.status===429&&err.rateTier==='T1'&&err.retryAfter>0){
          accountPause={namespace:binding.namespace,until:Math.max(sendPauseUntil(binding),Date.now()+err.retryAfter*1000)};
        }
        const error=/\b(?:bearer|cookie|api[-_ ]?key|sk-[\w-]{8,})\b/i.test(err.message)?'发送未确认，请联网后重试。':String(err.message||'').slice(0,500);
        const offline=err.code==='OFFLINE_READ_ONLY'||!posted&&!onlineForChat();
        const transient=['NETWORK_ERROR','NETWORK_TIMEOUT','OFFLINE_READ_ONLY'].includes(err.code)||
          err.status===408||err.status===429||(err.status>=500&&err.code!=='DISK_SPACE')||err.code==='CHAT_BUSY';
        const retry=transient&&(offline||record.retryCount<retryDelays.length);
        const failed=retry?{...record,phase:'queued',retryCount:record.retryCount+(offline?0:1),
          retryAt:offline?0:Date.now()+Math.max(retryDelays[record.retryCount],(Number(err.retryAfter)||0)*1000)}:
          {...record,phase:'unknown',automatic:false,error};
        try{
          if(record.editId&&!retry&&err.status>=400&&err.status<500){
            await settleSend(binding,roleId,requestId);toast(err.message);return false;
          }
          const saved=await storeSend(binding,failed,record);
          if(active()&&!pending?.observed&&!pending?.cancelled){
            failedSends.set(requestId,saved);
            if(posted&&err.status===429&&!automatic&&retry)toast('发送太快了，消息已排队，会自动重试。');
          }
        }catch(error){
          if(!error.conflict&&active()&&!pending?.observed)failedSends.set(requestId,{...record,automatic:false,phase:'unknown',error:'未能保存重试进度，请核对消息。'});
        }
      }
      if(err.conflict){await reloadSends(binding,false);return false;}
      if(!pending?.observed&&!failedSends.get(requestId)?.automatic&&!automatic){
        const network=err.code==='NETWORK_ERROR'||err.code==='NETWORK_TIMEOUT'||err.code==='OFFLINE_READ_ONLY';
        if(network&&failedSends.has(requestId))toast('发送未确认，消息仍保存在本机。联网后请手动重新发送。');
        else toast(!record&&!previous&&!err.conflict?'本机存储不可用或空间不足，消息未发送。':err.message);
      }
      return false;
    }finally{
      preparingSends.delete(requestId);
      if(pending)removePendingSend(requestId);
      if(active())scheduleSends();
      if(active()&&failedSends.has(requestId)&&route.name==='chat'&&route.arg===roleId)refresh();
    }
  }
  function openFailedSend(requestId){
    const item=failedSends.get(requestId);
    // Reconnecting can reload the same durable row as a new object.
    const current=()=>{
      const row=failedSends.get(requestId);
      return item&&!item.automatic&&(row===item||item.stamp&&row?.stamp===item.stamp)&&!pendingSends.has(requestId)&&route.name==='chat'&&route.arg===item.roleId;
    };
    if(!current())return;
    const remove=async()=>{
      try{await outboxStore(outboxBinding(),{op:'remove',roleId:item.roleId,id:requestId});}catch{toast('未能移除这条记录，请稍后重试。');return;}
      failedSends.delete(requestId);
      window.PipiFeatures?.saveFailedDrafts?.();
      view.querySelector('[data-chat-key="failed:'+requestId+'"]')?.remove();
    };
    const stale=()=>typeof predatesRestore==='function'&&predatesRestore(/^p2_([ir][a-f0-9]{24})_/.exec(requestId)?.[1]);
    const retry=(next=item,form)=>{
      if(!current())return;
      if(typeof sessionWritable!=='function')return;
      if(typeof submitOutgoing!=='function')return;
      const send=()=>withChatModel(()=>current()&&form?.isConnected!==false,()=>{
        if(stale()){toast('聊天资料已恢复，请核对后重新填写。');return false;}
        return submitOutgoing(next,()=>{
          if(form)closeModal(false);
          view.querySelector('[data-chat-key="failed:'+requestId+'"]')?.remove();
        },item);
      },Boolean(form));
      if(sessionWritable()&&(isLocalMode()||localMode==='online'&&globalThis.navigator?.onLine!==false))return send();
      if(bootBlocked)return false;
      const epoch=authEpoch,opened=route;
      return connection.probe('retry').then(result=>{
        if(epoch!==authEpoch||route!==opened||!current())return false;
        if(result.status!==200||result.data?.authenticated!==true||result.data.appSessionScope!==sessionScope||!onlineForChat()){
          toast('发送未确认，消息仍保存在本机。联网后请手动重新发送。');return false;
        }
        return send();
      });
    };
    const edit=()=>{
      if(!current())return;
      const picture=item.image?`<label class="form-field check-row"><img class="failed-send-preview" src="${esc(item.image)}" alt=""><span class="field-label">移除图片</span><input type="checkbox" name="removeImage"></label>`:'';
      const reference=item.quote?'<label class="form-field check-row"><span class="field-label">取消引用</span><input type="checkbox" name="removeQuote"></label>':'';
      openModal('编辑未确认的消息',`<div class="failed-send-editor">
        <label class="form-field"><span class="field-label" id="failed-send-label">消息内容</span><textarea name="content" aria-labelledby="failed-send-label" aria-describedby="failed-send-note" maxlength="16000" rows="5">${esc(item.text)}</textarea><small class="field-help" id="failed-send-note">修改后将作为新消息发送。</small></label>
        ${picture}${reference}</div>`,form=>{
        if(!current())throw new Error('消息状态已变化，请返回聊天查看。');
        if(typeof sessionWritable!=='function'||!onlineForChat())throw new Error('消息未发送，联网后请再点发送。');
        const data=new FormData(form),text=String(data.get('content')||'').trim(),image=data.has('removeImage')?'':item.image,quote=data.has('removeQuote')?'':item.quote;
        if(!text&&!image)throw new Error('请填写消息或保留图片');
        const changed=text!==item.text||image!==item.image||quote!==item.quote;
        return retry(changed?{...item,text,image,quote,imageMeta:image?item.imageMeta:null,stickerId:image?item.stickerId:'',requestId:crypto.randomUUID(),audio:undefined,uploadedAudio:undefined,durationMs:undefined,...(!image?{uploadedImage:undefined,uploadedThumb:undefined,uploadedModel:undefined}:{})}:item,form);
      },'发送');
      overlay.querySelector(':scope > .page-editor > .modal-form').dataset.confirmDiscard='这次修改还没有发送。放弃后，原消息仍会保留。';
    };
    // The previous failure notice sits over the actions on compact screens.
    toastEl.onclick?.();
    actionSheet('这条消息尚未确认送达'+(item.error?' · '+item.error:''),[
      {label:'重试',run:()=>retry()},
      {label:'编辑',run:edit},
      {label:'删除',danger:true,run:()=>{if(current())confirmDialog('移除这条未确认消息？','只移除本机的重试记录。',()=>{if(current())remove();},'删除');}}
    ]);
  }
  // A sticker tapped beside a draft is sent on its own; the draft text and picture stay put.
  async function sendSticker(sticker){
    if(typeof sessionWritable!=='function'||typeof submitOutgoing!=='function')return false;
    if(!mayQueueChat()){hintOfflineWrite();return;}
    if(composeComposing||recordingSession)return;
    const r=roleById(route.arg);if(!r)return;
    const key=r.id+':'+sticker.id;if(pendingStickers.has(key)){toast('正在发送…',true);return;}pendingStickers.add(key);
    const epoch=authEpoch;
    try{
      const selected=()=>!composeComposing&&!recordingSession&&(!state.stickers||state.stickers.some(s=>s.id===sticker.id&&s.image===sticker.image));
      return await withChatModel(selected,()=>{
        window.PipiEngine?.resetActivity?.(r.id);forceBottomRole=r.id;chatScrolls.delete(r.id);
        return submitOutgoing({roleId:r.id,text:'',image:sticker.image,stickerId:sticker.id,requestId:crypto.randomUUID()});
      });
    }finally{if(epoch===authEpoch)pendingStickers.delete(key);}
  }
  async function retryMessage(messageId) {
    const message=state.messages?.find(m=>m.id===messageId);
    if(!message||retryingMessages.has(messageId))return;
    if(message.meta?.expired){toast('媒体已过期，请重新选图或录制语音。');return;}
    if(typeof needsChatModel!=='function'||needsChatModel(true)!==false){if(typeof explainMissingModel==='function')explainMissingModel();return;}
    const epoch=authEpoch;
    retryingMessages.add(messageId);
    const button=view.querySelector('[data-retry="'+CSS.escape(messageId)+'"]');
    if(button){button.disabled=true;button.textContent='…';button.setAttribute('aria-label','正在重试回复');}
    try{const result=await api('/api/chat/retry',{messageId,roleId:message.roleId,retryContext:'original',expectedFailureId:message.failureId||message.id});if(epoch===authEpoch)receiveState(result.state);}
    catch(err){
      if(epoch!==authEpoch||err.stale)return;
      toast(err.message);
      if(err.state){pendingRender=true;flushRender(true);}
      else if(err.status!==401)await resumeStateSync();
    }finally{
      if(epoch===authEpoch){
        retryingMessages.delete(messageId);
        const current=view.querySelector('[data-retry="'+CSS.escape(messageId)+'"]');
        if(current){
          const stopped=current.classList.contains('reply-stopped');
          current.disabled=false;current.textContent=stopped?'↻':'!';
          current.setAttribute('aria-label',stopped?'已停止回复，点按重试或编辑':'消息已送达，回复失败，点击重试');
        }
      }
    }
  }
  function editMemory(id) {
    const m=(state.memories||[]).find(x=>x.id===id)||{}, roleId=m.roleId||route.arg;
    const requestId=id?undefined:crypto.randomUUID();
    openModal(id?'编辑记忆':'添加一条记忆',field('记忆内容','content',m.content,'例如：我们第一次见面是在秋天，我最喜欢热拿铁。','textarea')+'<p class="page-note" style="padding-left:0">保存后，下次聊天会将这条明确记忆提供给角色。</p>',async form=>{
      const content=formValues(form).content.trim();if(!content)throw new Error('写下一点想记住的事吧');
      await act('memory.save',{...(id?{id}:{requestId}),roleId,content});
      if(form.isConnected){closeModal();refresh();}toast('记忆已保存');
    });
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
      {label:'清空聊天记录',icon:icons.trash,danger:true,run:()=>confirmClearConversation(r,'清空记录')},
      {label:'删除联系人',danger:true,run:()=>confirmDialog('删除这位联系人？',`将删除与 ${roleName(r)} 的聊天记录、共同记忆、TA 的朋友圈和点赞评论及提醒。转账和红包记录保留在零钱明细里，未领取的款项会自动退回，收藏保留快照。`,async isCurrent=>{await act('role.delete',{id:r.id});if(isCurrent()){closeModal(false);await afterOverlayBack();showView('contacts');}},'删除联系人')}
    ]);
  }
  function hintOfflineWrite(){if(!sessionWritable()&&!bootBlocked)void connection.probe('write');}
  function retryConnection(){
    clearTimeout(bootRetryTimer);clearTimeout(retryPaintTimer);
    bootBlocked=false;retryUntil=Date.now()+400;connection.resume();
    paintConnectionMode();
    retryPaintTimer=setTimeout(()=>{retryUntil=0;paintConnectionMode();},400);
    if(typeof isLocalMode==='function'&&isLocalMode())globalThis.window?.PipiAndroidPage?.recoverLocalNode?.();
    if(boot.running&&activeBootGate){
      const staleGate=activeBootGate;
      staleGate.cancelled=true;staleGate.controller.abort();
      window.PipiNetwork?.abortSync?.();
      boot.running=null;activeBootGate=null;
      if(!state)return boot();
    }
    if(!state&&window.PipiLocalCache?.peekScope?.())return boot();
    return connection.probe('retry',{restart:true});
  }
  function paintConnectionMode(){
    const retrying=retryUntil>Date.now(),show=Boolean(state)&&!sessionWritable()&&!bootBlocked&&(localMode==='offline'||Boolean(bootProblem));
    const hint=globalThis.document?.getElementById?.('connection-hint');
    const connecting=!bootProblem&&(localMode==='checking'||localMode==='suspect')||
      (localMode==='offline'||Boolean(bootProblem))&&typeof connection!=='undefined'&&connection.getState().probing||
      localMode==='online'&&globalThis.window?.PipiEngine?.reconnecting?.();
    if(hint)hint.hidden=show||bootBlocked||!connecting;
    const local=typeof isLocalMode==='function'&&isLocalMode();
    const description=local
      ?(bootProblem?bootProblem+'，正在尝试恢复（已缓存的记录仍可查看）':'本机屁屁机服务正在恢复，请稍候或点击重试（已缓存的记录仍可查看）')
      :navigator.onLine===false
        ?'当前无网络连接，已缓存的记录仍可查看'
        :bootProblem
          ?bootProblem+'，已缓存的记录仍可查看'
          :'暂时连不上你的屁屁机服务器，请检查服务器状态（已缓存的记录仍可查看）';
    const buttonText=retrying?'正在重试…':'重试';
    const authRetry=view.querySelector('#retry-boot');if(authRetry)authRetry.textContent=retrying?buttonText:'重新连接';
    let banner=view.querySelector('.offline-banner');
    if(show){
      if(!banner){banner=document.createElement('div');banner.className='offline-banner';banner.setAttribute('role','status');const top=view.querySelector(':scope > .topbar');if(top)top.after(banner);else view.prepend(banner);}
      banner.className=connecting?'offline-banner reconnecting':'offline-banner';
      banner.innerHTML='<span data-local-status>'+esc(connecting?'连接中…':description)+'</span><button type="button" data-offline-retry>'+buttonText+'</button>';
      banner.querySelector('button').onclick=retryConnection;
    }else banner?.remove();
    let limitBanner=view.querySelector('#device-limit');
    if(!show&&sessionWritable()&&globalThis.window?.PipiEngine?.deviceLimit?.()){
      if(!limitBanner){
        limitBanner=document.createElement('div');limitBanner.id='device-limit';limitBanner.className='offline-banner';
        limitBanner.innerHTML='<span role="status">设备过多，请手动重连</span><button type="button">重连</button>';
        limitBanner.querySelector('button').onclick=()=>window.PipiEngine.rejoin();
        const top=view.querySelector(':scope > .topbar');if(top)top.after(limitBanner);else view.prepend(limitBanner);
      }
    }else limitBanner?.remove();
    globalThis.window?.PipiChatNotice?.syncIosInstallBanner?.(view,{
      route:typeof route==='object'?route:null,
      showOffline:show,
      sessionConfirmed:typeof sessionConfirmed==='boolean'&&sessionConfirmed,
      isLocalMode:local,
      openGuide:typeof showView==='function'?()=>showView('web-notifications'):null
    });
  }
  function scheduleConnectionRecovery({reset=false}={}){
    if(reconnectScheduling)return;
    // A suspect session may still write, but its event stream can be paused.
    if(sessionConfirmed&&localMode==='online'){reconnectStep=0;return;}
    if(!state&&!bootProblem)return;
    const info=connection.getState();
    if(bootBlocked||document.hidden){
      if(info.retryAt!==null){
        // Pausing cancels the retry. A quick return must start a new sync
        // even if a suspect session can still accept messages.
        wakingStartedAt=0;
        connection.pause();
      }
      return;
    }
    // A bare OS offline event should not cause polling. Once a real wake
    // or startup check failed, a stale OS hint must not strand the session.
    if(info.state==='offline'&&info.reason==='offline'&&!bootProblem&&navigator.onLine===false&&!isLocalMode())return;
    // Ordinary failures start their own immediate probe after notifying us.
    if(!bootProblem&&info.state==='suspect'&&(info.reason==='network-error'||info.reason==='network-timeout'))return;
    if(boot.running||info.probing||info.retryAt!==null&&!reset)return;
    if(reset)reconnectStep=0;
    if(!reconnectStep)reconnectWake=lastWakeAt>0&&Date.now()-lastWakeAt<=3000;
    const delays=[5000,10000,20000,30000],base=reconnectWake&&!reconnectStep?1500:delays[Math.min(reconnectStep-(reconnectWake?1:0),delays.length-1)];
    const delay=base===1500?base:Math.round(base*(1+Math.random()*.2));
    reconnectStep++;reconnectScheduling=true;
    try{connection.resume();connection.retryLater('retry',delay);}finally{reconnectScheduling=false;}
  }
  function setConnectionMode(mode,reason=''){
    const previous=localMode;
    localMode=mode;connectionReason=reason;
    if(typeof resumeOutbox==='function'&&state){
      if(mode==='online')resumeOutbox();
      else if(sendTimer!=null){clearTimeout(sendTimer);sendTimer=null;}
      if(previous!==mode&&mode==='offline'&&failedSends.size&&route.name==='chat')refresh();
    }
    if(mode==='offline'){
      window.PipiEngine?.pause?.();window.PipiPageState?.setFeedHealthy(false);
      if(typeof isLocalMode==='function'&&isLocalMode()&&!document.hidden)globalThis.window?.PipiAndroidPage?.recoverLocalNode?.();
    }
    paintConnectionMode();
    scheduleConnectionRecovery();
  }
  async function bindSessionCache(scope,ticket){
    if(window.__pipiLocalMode&&ticket){
      void window.PipiLocalCache?.bind(scope,ticket)?.then(bound=>{if(bound?.ui&&scope&&scope===sessionScope)window.PipiPageState?.hydrate(scope,bound.ui);}).catch(error=>{if(!error?.stale)recordConnectionIssue('cache-open',error);});
      return null;
    }
    try{return await window.PipiLocalCache?.bind(scope,ticket);}
    catch(error){if(error.stale)throw error;recordConnectionIssue('cache-open',error);return null;}
  }
  function handleReachable({status,data,passive,retryAfter}){
    if(boot.running||bootBlocked)return;
    const epoch=authEpoch;
    if(!passive){
      if(status===429||status>=500){showBootError(Object.assign(Error(),{status,retryAfter:data?.retryAfter||retryAfter}));return;}
      if(!data||typeof data.authenticated!=='boolean'){
        if(status===200){
          showBootError(Object.assign(new Error('当前无线网可能需要网页登录认证'),{code:'CAPTIVE_PORTAL'}));
          connection.retryLater('retry',5500);
          return;
        }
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
      if(reconnecting){
        let result;
        try{result=await api('/api/state');}
        catch(error){
          const transient=!error?.stale&&!error?.status&&error?.name!=='AbortError'&&(error?.code==='NETWORK_ERROR'||error?.code==='NETWORK_TIMEOUT'||error?.name==='TypeError');
          if(!transient||epoch!==authEpoch||boot.running||bootBlocked)throw error;
          await new Promise(resolve=>setTimeout(resolve,500));
          if(epoch!==authEpoch||boot.running||bootBlocked)return;
          result=await api('/api/state');
        }
        if(epoch!==authEpoch)return;
        receiveState(result.state||result);
      }
      bootProblem='';reconnectStep=0;connection.setOnline('session-confirmed');window.PipiEngine?.start();
      // A cached page can finish boot offline. Resume its tap as soon as
      // the same session and its current friends are available again.
      if(window.PipiPageState?.hasPendingChat?.())window.PipiPageState.ready();
      window.PipiPageState?.verifyNativeProtocol?.();paintConnectionMode();
      // An offline tab must confirm its session first. Once it is confirmed,
      // use the same short wake deadline while the new stream obtains its ID.
      if(!passive&&!reconnecting){
        void window.PipiEngine?.probeFeed?.();
        await resumeStateSync({fresh:true,grace:true});
      }else await resumeStateSync();
    }).catch(error=>{if(epoch===authEpoch&&!error.stale&&error.name!=='AbortError')showBootError(error);});
  }
  function showBootError(error){
    const status=error.status,network=['NETWORK_TIMEOUT','BOOT_TIMEOUT','NETWORK_ERROR'].includes(error.code)||error.name==='AbortError';
    bootBlocked=error.code==='CLIENT_PROTOCOL';
    const seconds=Math.max(1,Number(error.retryAfter)||15);
    const local=typeof isLocalMode==='function'&&isLocalMode();
    const message=bootBlocked?'版本需要更新':error.code==='CAPTIVE_PORTAL'?'当前无线网可能需要先完成网页登录认证':status===429?'请求过多，'+seconds+' 秒后自动重试':status>=500?(local?'本机服务异常（HTTP '+status+'）':'服务器异常（HTTP '+status+'）'):network?(local?'本机屁屁机服务暂无响应':navigator.onLine===false?'手机无网络':'服务器无响应'):'连接未完成，请重试';
    if(!state)renderAuth(false,message);else sessionConfirmed=false;
    bootProblem=message;bootBlocked=error.code==='CLIENT_PROTOCOL';
    recordConnectionIssue('boot-error',error);
    if(bootBlocked)connection.pause();
    else{connection.resume();if(status===429)connection.retryLater('rate-limit',seconds*1000);else scheduleConnectionRecovery();}
    paintConnectionMode();
  }
  function clearSessionMemory({preserveCache=false}={}){
    nativePickedImage=null;lastBackupAt=null;
    bootBlocked=false;bootProblem='';reconnectStep=0;connection.stop();clearTimeout(bootRetryTimer);
    sessionConfirmed=false;sessionScope='';localUiRestored=false;localMode='checking';
    clearTimeout(sendTimer);sendTimer=null;draining.clear();checkingReceipts.clear();accountPause=null;
    chatEpoch='';cachedBinding=null;loadedBox='';authoritySnapshot='';boxRead++;preparingSends.clear();
    window.PipiStateSync?.reset();viewStack.reset();
    window.PipiPageState?.clearSession({preserveCache});if(!preserveCache)void clearMedia();
    if(recordingSession)stopRecording(true);resetComposerPointerState();
    for(const timer of pressTimers)clearTimeout(timer);pressTimers.clear();clearTimeout(previewWarmupTimer);previewWarmupTimer=0;clearTimeout(renderTimer);clearTimeout(statusExpiryTimer);
    composeComposing=false;searchComposing=false;dictationBusy=false;deferredComposerUpdate=false;processingImage=null;chatImageSequence++;stickerUploadEpoch=-1;pendingRender=false;
    window.PipiFeatures?.reset?.();window.PipiPersonas?.reset?.();window.PipiWorldbooks?.reset?.();window.PipiLife?.reset?.();if(window.PipiVoiceWarehouse&&window.PipiVoiceWarehouse.reset)window.PipiVoiceWarehouse.reset();
    guideOrigin=null;drafts.clear();chatScrolls.clear();androidReadings.clear();deferredReadings.clear();chatHistoryWindows.clear();chatRowHTML.clear();renderChat.entries=null;chatsPreviewMetrics=null;
    composerHistories.clear();composerPointers.clear();oldDrafts=[];failedSends.clear();pendingSends.clear();pendingStickers.clear();retryingMessages.clear();newChatMessageIds.clear();optimisticEdits.clear();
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
  // An unreadable marker is different from a confirmed absence. Never preload
  // a private checkpoint in that case, even when the server is unreachable.
  function pendingLogout(){
    let scope;
    try{scope=localStorage.getItem(logoutPendingKey)||'';}catch{scope=null;}
    if(scope)return scope;
    try{return sessionStorage.getItem(logoutPendingKey)||pendingLogout.memory||scope;}
    catch{return pendingLogout.memory||scope;}
  }
  function clearPendingLogout(scope){
    if(!scope)return;
    if(pendingLogout.memory===scope)pendingLogout.memory='';
    for(const key of ['localStorage','sessionStorage']){
      try{
        const storage=globalThis[key];
        if(storage.getItem(logoutPendingKey)===scope)storage.removeItem(logoutPendingKey);
      }catch{}
    }
  }
  async function logout(){
    const token=csrf,originalScope=sessionScope;
    try{localStorage.setItem(logoutPendingKey,originalScope);}
    catch{
      try{sessionStorage.setItem(logoutPendingKey,originalScope);}
      catch{pendingLogout.memory=originalScope;}
    }
    renderAuth(false,'正在向服务器退出登录…');
    try{
      await api('/api/logout',{},'POST',true,{headers:{'Content-Type':'application/json','X-CSRF-Token':token}});
      clearPendingLogout(originalScope);renderAuth(false);
    }catch(error){
      if(error.stale)return;
      if(error.status===403||error.code==='SESSION_CHANGED'){await boot();return;}
      const message=pendingLogout.memory===originalScope?'服务器注销尚未完成。请保持此页打开，联网后重试。':'服务器注销尚未完成。请联网后点“重新连接”重试。';
      renderAuth(false,message);bootProblem=message;scheduleConnectionRecovery();
    }
  }
  async function reconcilePendingLogout(status){
    const originalScope=pendingLogout();if(!originalScope)return status;
    const clear=()=>clearPendingLogout(originalScope);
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
    waking=null;wakingStartedAt=0;
    const preserveCache=Boolean(connectionError)&&!pendingLogout();
    authSetup=setup;csrf='';state=null;
    viewStack.reset();
    clearSessionMemory({preserveCache});
    const hint=globalThis.document?.getElementById?.('connection-hint');if(hint)hint.hidden=true;
    window.PipiChatNotice?.clear({clearDelivered:!preserveCache});
    if(!preserveCache)window.PipiSkins.configure(null);
    window.PipiHistorySearch.reset();
    stopSpeech();window.PipiEngine?.stop();
    window.PipiAccount?.reset();window.PipiStorage?.reset();
    profileAvatarImages.clear();previewWarmups.clear();chatImageSizes.clear();chatPreviewStatus.clear();
    chatHistoryWindows.clear();chatPageTask=null;chatJump=null;
    clearTimeout(emojiRecentTimer);queuedEmojiRecents=[];emojiRecentsSaving=false;
    systemFilePicker?.remove();systemFilePicker=null;
    view.dataset.route='auth';
    if(!setup&&!connectionError&&lastStatus?.phonePaired&&isLocalMode()&&window.PipiAndroidPage){
      view.innerHTML='<div class="auth-content"><div class="auth-logo">'+icons.chat+'</div><h1>本机聊天已退出</h1><p class="auth-subtitle">请在连接设置里切回原服务器，重新登录后再开启「优先在本机聊天」。</p><button type="button" id="phone-login-settings" class="primary-btn weui-btn weui-btn_primary">打开连接设置</button></div>';
      view.querySelector('#phone-login-settings').onclick=()=>{location.href='/__android/settings';};
      return;
    }
    const footer=(setup
      ? '<div>一个账号 · 一部独立屁屁机</div><div>请保存好密码，当前版本不提供邮箱找回</div>'
      : isLocalMode()?'<div>你的数据保存在本机手机</div><div>密码仅用于访问这部屁屁机</div>':'<div>你的数据保存在当前服务器</div><div>密码仅用于访问这部屁屁机</div>');
    view.innerHTML=`<div class="auth-content${setup?' is-setup':''}"><div class="auth-logo">${icons.chat}</div><h1${setup?' tabindex="-1"':''}>屁屁机</h1>${setup?'':'<p class="auth-subtitle">熟悉的人和日常，都在这里等你。</p>'}${connectionError?`<div class="inline-note">${esc(connectionError)}</div><button class="primary-btn weui-btn weui-btn_primary" id="retry-boot">重新连接</button>`:`<form id="auth-form">${setup?field('你的名字','displayName','','怎么称呼你'):''}${field(setup?'设置访问密码':'访问密码','password','',setup?'至少 8 个字符':'请输入访问密码','password')}${setup?field('再次输入密码','confirmPassword','','再输入一次','password'):''}<div class="auth-error" role="alert"></div><button type="submit" class="primary-btn weui-btn weui-btn_primary">${setup?'开启我的屁屁机':'进入屁屁机'}</button></form>`}<footer class="auth-bottom">${footer}</footer></div>`;
    view.querySelector('#retry-boot')?.addEventListener('click',retryConnection);
    const form=view.querySelector('#auth-form');if(!form)return;
    const syncPassword=()=>form.classList.toggle('has-password',Boolean(form.elements.password.value));
    form.addEventListener('input',syncPassword);syncPassword();
    form.querySelector('[name=password]').autocomplete=setup?'new-password':'current-password';
    let retryUntil=0;
    const updateRetry=()=>{
      if(!form.isConnected)return;
      const remaining=Math.max(0,Math.ceil((retryUntil-Date.now())/1000)),button=form.querySelector('[type=submit]');
      button.disabled=remaining>0;button.textContent=remaining?`${remaining} 秒后重试`:setup?'开启我的屁屁机':'进入屁屁机';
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
        const result=await api(setup?'/api/setup':'/api/login',{password:values.password,...(setup?{displayName:values.displayName}:{})});
        const status={...lastStatus,authenticated:true,appSessionScope:result.appSessionScope,appearance:result.appearance};
        await window.PipiClientProtocol?.validate(status);lastStatus=status;configurePublicStatus(status);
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
    window.PipiEngine?.configureFeed?.(status.sseProbe===true);
    lastBackupAt=status.lastBackupAt??null;
    sourceUrl=status.sourceUrl;binaryMedia=status.binaryMedia===true;configureMediaLimits(status);imageVariants=binaryMedia&&status.imageVariants===true;mediaThumbnails=binaryMedia&&status.mediaThumbnails===true;storageMaintenance=status.storageMaintenance===true;streamingBackup=status.streamingBackup===true;accountSecurity=status.accountSecurity===true;momentExclusions=status.momentExclusions===true;
    window.PipiMessageLimit?.configure(status.messageLimit,status.storageLow);rolePanelAvailable=status.rolePanel===true;globalThis.__pipiVersion=status.version;globalThis.__pipiUpdatesEnabled=status.softwareUpdates===true;window.PipiHistorySearch.configure(status);
  }
  async function requestSync(path,options){
    if(!sessionScope||!lastStatus?.scopedStartupSync||!/^\/api\/sync(?:\?|$)/.test(path))return api(path,undefined,'GET',true,options);
    const scope=sessionScope,epoch=authEpoch;
    if(path==='/api/sync'&&options.headers?.['X-Pipi-Message-Coverage']==='pages'){
      const first=await window.PipiLocalCache?.takeStartupSync?.(scope,options.signal);
      if(first&&epoch===authEpoch&&!options.signal.aborted)return first;
    }
    try{return await api(path,undefined,'GET',true,{...options,headers:{...options.headers,'X-Pipi-For-Session':scope,
        'X-Pipi-Inline-Tail':'1',...(window.PipiStateSync?.needsMetadata?.()?{'X-Pipi-Chat-Metadata':'1'}:{})}});}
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
    if(!stored?.checkpoint||epoch!==authEpoch||gate.cancelled||state||pendingLogout()!==''||gate.scope&&gate.scope!==stored.scope)return false;
    if(nativeScope&&nativeScope.content!==stored.scope)return false;
    await media;
    if(epoch!==authEpoch||gate.cancelled||state||gate.scope&&gate.scope!==stored.scope)return false;
    if(scope!==stored.scope)await bindMedia(stored.scope);
    const restored=window.PipiStateSync?.restoreCached(stored.checkpoint,syncOptions());
    if(!restored)return false;
    const identity=await cache.outbox?.(stored.scope,{op:'identity'}).catch(()=>null);
    if(epoch!==authEpoch||gate.cancelled||state||gate.scope&&gate.scope!==stored.scope)return false;
    if(identity?.mode==='server'&&identity.scope===stored.scope&&(!chatEpoch||identity.epoch===chatEpoch)){
      cachedBinding=identity;chatEpoch=identity.epoch;
    }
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
    if(typeof boot==='function'&&boot.running)return boot.running;
    const epoch=authEpoch,attemptId=++bootAttemptId,gate={scope:'',controller:new AbortController(),cancelled:false};
    connection.resume();clearTimeout(bootRetryTimer);bootBlocked=false;
    const hint=globalThis.document?.getElementById?.('connection-hint');if(hint)hint.hidden=false;
    let timer;
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{
      if(epoch!==authEpoch||attemptId!==bootAttemptId){reject(Object.assign(Error('会话已变化'),{stale:true}));return;}
      gate.timedOut=true;gate.cancelled=true;gate.controller.abort();window.PipiNetwork?.abortSync?.();
      reject(Object.assign(Error('启动连接超时'),{code:'BOOT_TIMEOUT'}));
    },30000);});
    const task=Promise.race([startSession(epoch,gate),deadline]).catch(error=>{
      if((gate.cancelled&&!gate.timedOut)||epoch!==authEpoch)return;
      if(error.stale){renderAuth(false);return;}
      showBootError(error);
    }).finally(()=>{clearTimeout(timer);if(activeBootGate===gate)activeBootGate=null;if(boot.running===task){boot.running=null;if(bootProblem)scheduleConnectionRecovery();}});
    activeBootGate=gate;boot.running=task;return task;
  }
  async function startSession(epoch,gate){
    // Only the two read-only startup calls may be repeated. Keep this
    // within the boot deadline and don't race a second connection probe.
    async function readStartup(path){
      const status=path==='/api/status',signal=gate.controller.signal;
      const read=()=>api(path,undefined,'GET',status,{suppressFailure:true,...(status&&{signal})});
      try{return await read();}
      catch(error){
        if(error.stale||error.status||error.name==='AbortError'||(error.code!=='NETWORK_ERROR'&&error.code!=='NETWORK_TIMEOUT'&&error.name!=='TypeError'))throw error;
        if(epoch!==authEpoch||gate.cancelled||signal.aborted)return;
        await new Promise(resolve=>setTimeout(resolve,500));
        if(epoch!==authEpoch||gate.cancelled||signal.aborted)return;
        return read();
      }
    }
    const ticket=window.PipiLocalCache?.ticket?.();
    if(!performance.getEntriesByName('pipi:local-cache-start').length)performance.mark('pipi:local-cache-start');
    const skipLocalPreload=Boolean(window.__pipiLocalMode);
    const local=!state&&pendingLogout()===''&&!skipLocalPreload?restoreLocalSession(epoch,gate).catch(error=>{console.warn('本机聊天副本无法读取',error);return false;}):Promise.resolve(false);
    const remote=readStartup('/api/status');
    let status;
    try{status=await remote;}catch(error){await local;throw error;}
      if(epoch!==authEpoch||gate.cancelled||gate.controller.signal.aborted)return;
      if(!status||typeof status.authenticated!=='boolean')throw Object.assign(new Error('当前无线网可能需要网页登录认证'),{code:'CAPTIVE_PORTAL'});
      gate.scope=status.appSessionScope||'';
      configurePublicStatus(status);lastStatus=status;restoreLocalModeNavigation();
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
        if(ui.scope===sessionScope&&ui.checkpoint&&(ui.ui.skin?.id!=='moon'||status.appearance?.moonActivated)&&(ui.ui.skin?.id!=='waterdrop'||status.appearance?.waterdropActivated)){
          await window.PipiSkins.restoreCached?.(ui.ui.skin);
          if(epoch!==authEpoch||gate.cancelled)return;
        }
      }
      window.PipiPageState?.beginSession(sessionScope);window.PipiSkins.configure(status.appearance);
      let result;
      try{result=await readStartup('/api/state');}catch(error){if(epoch===authEpoch&&!gate.cancelled&&state)sessionConfirmed=false;throw error;}
      if(epoch!==authEpoch||gate.cancelled||gate.controller.signal.aborted)return;setState(result.state||result);
      if(localUiRestored){
        if(window.PipiStateSync?.needsMetadata?.()&&!canUseCompactMetadata(route.name)){
          const fullMeta=await window.PipiStateSync.ensureMetadata();
          if(epoch!==authEpoch||gate.cancelled)return;
          if(fullMeta&&fullMeta.state)setState(fullMeta.state);
        }
        refresh();
        if(route.name==='chat'&&route.arg)window.PipiChatNotice?.navigated?.(route.arg);
        if(route.name==='chat'&&deferredReadings.has(route.arg)){const reading=deferredReadings.get(route.arg);await requestChatPage('restore',route.arg,reading.anchor,reading);}
        else if(route.name==='chat'&&window.PipiStateSync?.client?.paging&&chatPageNeedsLoad(window.PipiStateSync.client.paging,route.arg))await activateChatPages();
        window.PipiPageState?.ready();
      }else{await restoreBrowserPage();localUiRestored=true;}
      paintConnectionMode();
      if(status.memoryUnavailable)toast('记忆库暂时无法打开，请勿清除数据。请检查存储空间后重试。',false,'error');
      else if(status.memoryMigrationDeferred)toast('旧版记忆库被占用，请关闭旧版本，下次启动将自动继续迁移。',false,'error');
      else if(status.memoryBackupPending)toast((status.memoryConflict?'检测到另一份记忆，当前记录已保留。':'')+'旧版记忆备份尚未完成，请关闭旧版本，下次启动将重试备份。',false,'error');
      else if(status.memoryBackup){
        const {id,another,conflict}=status.memoryBackup,key='pipi.memoryBackup';
        let seen=false;
        try{seen=localStorage.getItem(key)===id;}catch{}
        if(!seen){
          toast(conflict?'检测到两份不同的记忆，当前记录已保留，旧版记忆也已另存为备份。':another?'检测到另一份旧版记忆，已另存为备份。':'旧版记忆已另存为备份。');
          try{localStorage.setItem(key,id);}catch{}
        }
      }
  }
  function bootAfterReset(){clearTimeout(bootRetryTimer);bootRetryTimer=setTimeout(boot,Math.max(0,retryUntil-Date.now()));}
  function editableFormState(form){
    const fields=[...form.elements].filter(field=>field.name&&!field.readOnly&&!['search','submit','button','file'].includes(field.type));
    const values=fields.map(field=>[field.name,field.type==='checkbox'||field.type==='radio'?field.checked:field.value]);
    const images=[...form.querySelectorAll('.avatar-picker img,.image-preview img,[data-remove-image]')].map(node=>node.getAttribute('src')||node.dataset.removeImage);
    return JSON.stringify([values,images]);
  }
  function openIncomingChat(roleId,options={}) {
    const bubbleRole=window.PipiAndroidPage?.bubbleRole;
    if(bubbleRole){
      if(options.unreadList||roleId!==bubbleRole)return false;
      if(route.name==='chat'&&route.arg===bubbleRole)return true;
    }
    const targetAvailable=()=>options.unreadList===true||Boolean(roleById(roleId));
    if(!targetAvailable())return false;
    if(modalOpen&&overlay.querySelector(':scope > .alert-dialog')&&overlay.querySelector('.modal-parent-underlay .modal-form[data-confirm-discard]'))return false;
    if(modalSaveInProgress||overlay.querySelector('.modal-form .modal-body[inert],[aria-busy=true]')||view.querySelector('.inline-provider-fields:disabled,form[inert],[aria-busy=true]')){toast('正在保存，请完成后再打开消息');return false;}
    if(recordingSession||dictationBusy){toast('请先完成或取消录音，再打开消息');return false;}
    const root=modalOpen?overlay:view,forms=[...root.querySelectorAll('form')].filter(form=>form.id!=='compose-form');
    if(forms.some(form=>form.dataset.leavePolicy==='block')){toast('请完成当前操作后再打开消息');return false;}
    const editedWorkbench=route.name==='role-config'&&window.PipiLife?.hasUnsavedDraft?.(route.arg);
    const editedPersona=route.name==='role-persona-detail'&&window.PipiPersonas?.hasUnsavedDraft?.();
    const editedModels=route.name==='providers'&&window.PipiModels?.hasUnsavedDraft?.();
    const editedModule=route.name==='engine-module'&&route.arg!=='caption'&&window.PipiEngine?.hasModuleDraft?.(route.arg);
    const editedCaption=(route.name==='engine-home'||route.name==='engine-module'&&route.arg==='caption')&&window.PipiModels?.hasCaptionDraft?.();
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
    if(editedWorkbench||editedModels||editedPersona||editedModule||editedCaption||editedForm){
      const epoch=authEpoch,opened=route;
      confirmDialog('有未保存的修改',editedWorkbench?'只会放弃当前页未保存的修改。设定仓库和世界书里已保存的内容不受影响。':'放弃当前修改并查看消息？',async isCurrent=>{
        if(epoch!==authEpoch||!isCurrent())return;
        closeModal(false);await afterOverlayBack();
        if(epoch===authEpoch&&route===opened&&targetAvailable()){
          if(editedWorkbench)window.PipiLife?.discardDraft?.(opened.arg);
          if(editedModels)window.PipiModels?.reset?.();
          if(editedPersona)window.PipiPersonas?.discardDraft?.();
          if(editedModule)window.PipiEngine?.discardModuleDraft?.(opened.arg);
          if(editedCaption)window.PipiModels?.discardCaptionDraft?.();
          view.dataset.keepAliveDirty='true';enterIncomingChat(roleId,options);
        }
      },'放弃并查看消息',{destructive:false,cancelLabel:'继续编辑'});
      return true;
    }
    for(const form of forms)if(form.dataset.paymentForm)form.savePaymentDraft?.();
    enterIncomingChat(roleId,options);return true;
  }
  function enterIncomingChat(roleId,{cold=false,unreadList=false}={}){
    overlayStack.prepareNavigation();
    if(unreadList){
      chatFilter='unread';
      chatsReturn=0;
      showView('chats');
      if(route.name==='chats')view.querySelector('.content')?.scrollTo(0,0);
      return;
    }
    if(cold&&!window.PipiAndroidPage?.bubbleRole){navStack.length=0;showView('chats',undefined,false,true);}
    // Swap chats without stacking them. showView saves each friend's draft.
    showView('chat',roleId,false,route.name==='chat');
  }
  window.PipiChatNotice?.connect({
    visibleChat:roleId=>route.name==='chat'&&route.arg===roleId&&!modalOpen&&!childDialog,
    currentChatRoleId:()=>route.name==='chat'?route.arg:'',
    sessionScope:()=>sessionScope,
    notificationRevision:()=>state?.revision,
    isSessionConfirmed:()=>sessionConfirmed,
    mayClearNotice:id=>sessionWritable()&&!window.PipiPageState?.hasPendingChat?.()&&!roleById(id)?.unread,
    openChat:openIncomingChat,
    openUnreadChats:()=>openIncomingChat(null,{unreadList:true}),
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
    closeModal, openNestedPage, captureModalParent, mountModalParent, restoreModalParent, syncOverlayState,
    formValues, reduceMotion, refresh, persistChatDrafts, paintImagePreview,
    updateComposer, forwardMessages: (...args) => forwardMessages(...args), chatNearBottom, syncChatViewportHeight, showPendingSend, removePendingSend,
    sendMessage, submitOutgoing, mayQueueChat, withChatModel, confirmDialog, stopSpeech: (...args) => stopSpeech(...args), hintOfflineWrite, scheduleViewport,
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
    uploadMedia, readBlobData, mayQueueChat, submitOutgoing, withChatModel,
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
    leaveStatusFlow, renderSkins, handleSkinAction, refreshSkinActivation, selectSkin, activateSkin,
    statusChoice, activeStatus, renderStatus, renderStatusHistory, renderStatusEditor,
    renderStatusPicker, bindStatusEditor, keepaliveAvailable, renderAndroidKeepalive, bindAndroidKeepalive, bindWebNotifications,
    renderSettings, renderContactMore, editContactRemark, plainCell, toggleCell,
    friendConfigSection, renderRoleConfig, renderContactSettings, renderContactPermissions, renderBlacklist,
    renderProfile, renderProfileMore, previewProfileAvatar, editProfileField, openConnectionDiagnostics,
    checkupEnvironment, renderAbout, bindAboutCredits, renderBackup, editChatBackground, copyText,
    editProfileGender, editRole, editRoleSchedule, editRoleVoice, editRoleSelfie,
    editRoleOutreach, downloadBackup, pickBackup
  } = window.PipiAppModules.settingsPages({
    get phonePaired(){return lastStatus?.phonePaired===true;},
    dismissToast,
    overlay, icons, sessionWritable, connection, routes,
    navStack, pickFiles, afterOverlayBack, esc, safeImage, roleById,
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
    get authEpoch() { return authEpoch; },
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
    openChatSearch(roleId,term){chatSearch=term;chatSearchFilter='all';chatSearchDate='';showView('chat-search',roleId);},
    overlay, icons, sessionWritable, chatScrolls, chatHistoryPageSize,
    chatHistoryWindows, androidReadings, deferredReadings, newChatMessageIds, forwardDetails,
    patRequests, avatarTaps, transcriptViews, chatRowHTML, afterOverlayBack,
    esc, safeImage, readComposerSelection, readComposerText, rememberComposerEdit,
    roleById, messagesForRole, messageById, roleName, avatar, conversationDraft, ensureInteractionMetadata,
    toast, setState, receiveState, cancelChatReply, api,
    act, beginOverlayBack, trackModalHistory, closeModal, openModal,
    openPage, openNestedPage, actionSheet, confirmDialog, formValues,
    header, showView, holdMenuUntilRelease, refresh, rememberChatReading,
    observeChatReading, restoreAndroidAnchor, pressTimer, shortTime, preview,
    conversationStates, conversationSignature, syncComposerDraft, updateComposer, changeComposerMode,
    scrollChat, handleAction, chatNearBottom, syncChatViewportHeight, resetChatViewportBaseline, paintNewChatNotice, bindComposer,
    withChatModel, submitOutgoing, retryMessage, openFailedSend, bindChatThumbnails, lightbox, transcribeMessage, paintSpeech,
    get chatEpoch(){return chatEpoch;},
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
  window.Pipi={savedPersonaRoute,scheduleRender,isLocalMode,blockServerOnly,localModeRouteFallback,finishChatModelGuide,continueChatModelGuide,takeChatModelGuide,uiIcon,mediaLimits,ensureMetadata:ensureInteractionMetadata,flushPendingRender:flushRender,getState:displayState,supportsMomentExclusions:()=>momentExclusions,api,apiRaw,act,receiveState,updateTyping,syncChatProgress,readImage,readProfileImage,sniffImageMime,detectAnimatedImage,decodeImageSource,encodeCanvas,supportsWebpEncode,readBlobData,uploadMedia,uploadImage,uploadImageData,uploadProfileImage,showView,goBack,afterOverlayBack,jumpToMessage,openChatMessage:jumpToMessage,preserveChatLayout:callback=>{const snapshot=captureChatLayout();callback();restoreChatLayout(snapshot);},scrollChatToBottom:(roleId,{closeTools=false}={})=>{forceBottomRole=roleId;chatScrolls.delete(roleId);if(route.name==='chat'&&route.arg===roleId){if(closeTools&&panel==='more')changeComposerMode('');scrollChat();}},replaceView:(name,arg)=>showView(name,arg,false,true),openModal,closeModal,openPage,openNestedPage,openChildDialog,closeChildDialog,closePage:closeModal,openPhoto:lightbox,actionSheet,pickFiles,openPickerSheet,confirmDialog,toast,esc,avatar,icons,refresh,setState,registerRoute:(name,renderer)=>routes.set(name,renderer)};
  window.Pipi.isPaired=()=>lastStatus?.phonePaired===true;
  window.Pipi.isReadOnly=()=>!sessionWritable();
  window.Pipi.paintConnectionMode=paintConnectionMode;
  window.Pipi.copyText=copyText;
  window.Pipi.checkupEnvironment=checkupEnvironment;
  window.Pipi.onStateChange=onStateChange;
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&['android-keepalive','web-notifications'].includes(route.name))refresh();});
  window.addEventListener('pipi:notification-permission',()=>{if(route.name==='android-keepalive')refresh();});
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
    const momentsDark=page==='moments'&&Boolean(view.querySelector(':scope > .moments-topbar:not(.is-scrolled)'))&&(classic||Boolean(view.querySelector('.moments-cover.has-photo')));
    const darkPicker=view.dataset.route===page&&classic&&page==='status-picker';
    const darkEditor=view.dataset.route===page&&document.documentElement.dataset.skin==='classic'&&page==='status-editor';
    const fullMedia=Boolean(imageViewer||overlay.querySelector('.life-crop-dialog[open]'));
    // A photo header can be dark while the bottom of the same page stays light.
    const lightIcons=fullMedia||(topEditor?topEditor.classList.contains('redpacket-detail-modal')&&classic:
      darkPicker||darkEditor||(view.dataset.route===page&&momentsDark));
    host.setStatusBar?.(lightIcons,fullMedia||(!topEditor&&darkPicker));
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
    notificationReady:()=>sessionWritable()&&!bootProblem,
    notificationTarget:id=>Boolean(roleById(id)&&!roleById(id).deleted),
    refreshNotificationTarget:async()=>{
      const epoch=authEpoch,result=await api('/api/state');
      if(epoch===authEpoch&&sessionConfirmed&&!result.unchanged)receiveState(result.state||result);
    },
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
    target:()=>childDialog?.dialog||(modalOpen?overlay:window.PipiLifeBasic?.activeVoiceMenu?.()
      ||(route.name==='providers'&&view.querySelector('[data-provider-form]')?.closest('[data-provider-card]'))||view)
  });
  document.addEventListener('error',event=>{const image=event.target;if(image.tagName!=='IMG'||!/^\/api\/media\//.test(image.getAttribute('src')||''))return;image.classList.add('unavailable-media');if(image.dataset.availableAlt==null)image.dataset.availableAlt=image.alt;image.alt='图片不可用';},true);
  document.addEventListener('load',event=>{const image=event.target;if(image.tagName!=='IMG'||!image.classList.contains('unavailable-media'))return;image.classList.remove('unavailable-media');image.alt=image.dataset.availableAlt;delete image.dataset.availableAlt;},true);
  document.addEventListener('keydown', event => {
    if (event.isComposing || composeComposing) return;
    if (event.key === 'Tab' && modalOpen) {
      if (modalSaveInProgress) { event.preventDefault(); return; }
      const scope=childDialog?.dialog||overlay;
      const items = [...scope.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')]
        .filter(el => el.getClientRects().length && !el.closest('[inert]'));
      if (!items.length) { event.preventDefault(); return; }
      const first = items[0], last = items.at(-1), outside = !scope.contains(document.activeElement);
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
  history.replaceState({pipi:true,route:{...route},stack:[...navStack]},'');window.addEventListener('popstate',event=>{if(overlayBackPending){viewStack?.cancelGesture?.(true);settleOverlayBack();return;}if(bootStale){if(event.state?.overlay||event.state?.chatSelection||event.state?.childDialog||event.state?.featureSelection){history.back();return;}bootStale=false;}if(childDialog){viewStack?.cancelGesture?.(true);closeChildDialog(true);return;}if(modalOpen){viewStack?.cancelGesture?.(true);closeModal(true,true);return;}if(window.PipiLifeBasic?.closeVoiceMenu?.()){viewStack?.cancelGesture?.(true);history.pushState({pipi:true,route:{...route},stack:[...navStack]},'');return;}if(window.PipiFeatures?.handleBack?.('history')){viewStack?.cancelGesture?.(true);return;}if(chatSelection&&!event.state?.chatSelection){viewStack?.cancelGesture?.(true);finishMessageSelection(true);return;}if(event.state?.overlay||event.state?.chatSelection||event.state?.childDialog||event.state?.featureSelection){history.back();return;}if(route.name==='providers'&&closeProviderCard(true))return;if(closeChatPanel()){viewStack?.cancelGesture?.(true);history.pushState({pipi:true,route:{...route},stack:[...navStack]},'');return;}const previous=event.state?.route||{name:'chats',arg:null};if((previous.name!==route.name||['role-config','role-persona-detail','engine-module'].includes(previous.name)&&(previous.arg??null)!==(route.arg??null))&&hasPageDraft()){viewStack?.cancelGesture?.(true);history.pushState({pipi:true,route:{...route},stack:[...navStack]},'');confirmPageLeave(()=>history.back());return;}navStack.splice(0,navStack.length,...(event.state?.stack||[]));showView(previous.name,previous.arg,true);});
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
    // Save bars are siblings in normal flow. The scroller already ends above them.
    const bottomPad=20;
    const scale=container.offsetHeight&&containerRect.height?containerRect.height/container.offsetHeight:1;
    const bottomOverflow=(fieldRect.bottom-containerRect.bottom)/scale+bottomPad;
    if(bottomOverflow>2){
      const maxUp=Math.max(0,(fieldRect.top-containerRect.top)/scale-16);
      const delta=Math.min(bottomOverflow,maxUp,container.scrollHeight-container.clientHeight-container.scrollTop);
      if(delta>0)container.scrollTop+=delta;
      return;
    }
    const topOverflow=16+(containerRect.top-fieldRect.top)/scale;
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
    // The editor can resize one frame after the keyboard viewport changes.
    // Measure the new scroll container, even when the focus timers have ended.
    if(keyboardOpen&&typeof ensureFocusedControlVisible==='function')requestAnimationFrame(ensureFocusedControlVisible);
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
  // The first pageshow also fires after boot errors. Only a page restored from
  // the back/forward cache needs a wake-up; boot owns the initial retry delay.
  window.addEventListener('pageshow',event=>{if(event.persisted)void wakeStateSync('pageshow');});
  let waking=null;
  let wakingStartedAt=0;
  async function resumeStateSync({fresh=false,grace=false}={}){
    if(document.hidden)return;
    if(!state||!sessionWritable())return;
    const startEpoch=typeof authEpoch==='number'?authEpoch:0;
    try{
      if(grace&&fresh){
        try{await window.PipiEngine.syncState({fresh:true,suppressFailure:true});}
        catch(error){
          const transient=error&&error.status!==401&&!error.stale&&error.name!=='AbortError'&&(error.code==='NETWORK_ERROR'||error.code==='NETWORK_TIMEOUT'||error.name==='TypeError'||error.status===408||error.status>=500);
          if(!transient)throw error;
          await new Promise(resolve=>setTimeout(resolve,500));
          if(document.hidden||!state||!sessionWritable()||(typeof authEpoch==='number'&&authEpoch!==startEpoch))return;
          await window.PipiEngine.syncState({fresh:true});
        }
      }else{
        await window.PipiEngine.syncState({fresh});
      }
      bootProblem='';reconnectStep=0;paintConnectionMode();flushRender();
      const client=window.PipiStateSync?.client;
      if(route.name==='chat'&&deferredReadings.has(route.arg)){const reading=deferredReadings.get(route.arg);await requestChatPage('restore',route.arg,reading.anchor,reading);}
      else if(route.name==='chat'&&client?.paging&&chatPageNeedsLoad(client.paging,route.arg))await activateChatPages();
    }
    catch(error){if(error.status!==401&&!error.stale&&error.name!=='AbortError')console.debug('恢复联网后的同步失败，将自动重试');}
  }
  function wakeStateSync(reason){
    const now=Date.now();
    if(bootBlocked||document.hidden||!state&&!bootProblem)return Promise.resolve();
    if(typeof boot==='function'&&boot.running)return boot.running;
    window.PipiEngine?.feedVisibility?.();
    const forceNetworkRestart=!sessionWritable()&&(reason==='online'||reason==='network-change')&&waking&&connection.getState().probing;
    if(!forceNetworkRestart&&wakingStartedAt&&now>=wakingStartedAt&&now-wakingStartedAt<2000&&(sessionWritable()||waking&&connection.getState().probing)){
      // An offline transition can interrupt the first wake. Never drop the
      // only online signal while the browser was disconnected.
      if(!sessionWritable())scheduleConnectionRecovery();
      return waking||Promise.resolve();
    }
    if(waking)window.PipiNetwork?.abortSync?.();
    lastWakeAt=wakingStartedAt=now;reconnectStep=0;
    if(typeof syncChatProgress==='function')void syncChatProgress();
    if(typeof resumeOutbox==='function')resumeOutbox();
    reconnectScheduling=true;
    try{connection.resume();}finally{reconnectScheduling=false;}
    const run=(async()=>{try{if(sessionWritable()){window.PipiEngine.start();void window.PipiEngine.probeFeed?.();await resumeStateSync({fresh:true,grace:true});}else await connection.hint(reason);}finally{scheduleConnectionRecovery();setTimeout(()=>{if(waking===run)waking=null;},0);}})();
    waking=run;
    return run;
  }
  window.addEventListener('online',()=>{void wakeStateSync('online');});
  window.addEventListener('focus',()=>{void wakeStateSync('focus');});
  navigator.connection?.addEventListener?.('change',()=>{
    // Chrome reports the loss of the network before the offline event. Do
    // not spend the 2s wake window on a request that cannot leave the phone.
    if(navigator.onLine!==false||isLocalMode())void wakeStateSync('network-change');
  });
  let lastClockTick=Date.now();
  setInterval(()=>{
    const now=Date.now(),elapsed=now-lastClockTick;
    lastClockTick=now;
    if(elapsed>12000)void wakeStateSync('clock');
  },5000);
  window.addEventListener('pipi:native-resume',event=>{void wakeStateSync(event?.detail?.reason||'visible');});
  document.addEventListener('resume',()=>{void wakeStateSync('resume');});
  window.addEventListener('offline',()=>{if(!bootBlocked&&!(typeof isLocalMode==='function'&&isLocalMode()))void connection.hint('offline');});
  window.addEventListener('pipi-ui-saved',paintConnectionMode);
  window.addEventListener('pipi-ui-dirty',paintConnectionMode);
  window.addEventListener('pipi-cache-cleared',event=>{if(sessionScope&&(!event.detail?.scope||event.detail.scope===sessionScope))renderAuth(false);});
  window.addEventListener('pipi:route-change',()=>{window.PipiEngine?.watchPending();scheduleConnectionRecovery({reset:true});});
  document.addEventListener('visibilitychange',()=>{window.PipiEngine?.feedVisibility?.();window.PipiEngine?.watchPending();if(document.hidden)scheduleConnectionRecovery();else{void wakeStateSync('visible');showShellUpdateHint();}});
  setInterval(async()=>{
    if(!state||document.hidden||!sessionWritable()||bootBlocked)return;
    window.PipiEngine?.recoverStaleFeed?.();
    if(recordingSession||composeComposing||searchComposing||window.PipiEngine?.connectionHealthy?.())return;
    await resumeStateSync();
  },15000);
  window.Pipi.rolePanelAvailable=()=>rolePanelAvailable;
  // Only a completed in-app update may reload the About page automatically.
  // Never repeat the last action, or interrupt a draft that cannot be saved.
  async function reloadAfterUpdate(panel){
    const opened=route,epoch=authEpoch;
    const safe=()=>panel.isConnected&&route===opened&&route.name==='about'&&authEpoch===epoch&&
      !document.hidden&&state&&sessionWritable()&&!isLocalMode()&&!modalOpen&&!childDialog&&
      !recordingSession&&!dictationBusy&&!composeComposing&&!processingImage&&!pendingSends.size&&
      !failedSends.size&&!optimisticEdits.size&&![...drafts.values()].some(d=>d.image||d.stickerId)&&
      !state.messages.some(m=>m.sender==='user'&&m.status==='pending');
    if(!safe()||!window.PipiPageState?.flush)return;
    if(!await window.PipiPageState.flush()||!safe()||!window.PipiPageState.uiSaved())return;
    saveBrowserPosition();
    window.location.reload();
  }
  window.Pipi.reloadAfterUpdate=reloadAfterUpdate;
  window.addEventListener('focus',syncVisibleChatRead);
  window.addEventListener('pipi:portrait-change',syncVisibleChatRead);
  navigator.serviceWorker?.addEventListener?.('message',event=>{
    if(event.data?.type==='pipi-shell-update-ready'){shellUpdateReady=true;showShellUpdateHint();}
    if(event.data?.type==='pipi-open-chat'&&!window.PipiAndroidPage){
      if(!event.data.scope||!sessionScope||event.data.scope===sessionScope)window.PipiPageState.openChat(event.data.roleId,event.data.scope);
      event.ports?.[0]?.postMessage(true);
    }
  });
  if(!window.PipiAndroidPage&&location.hash.startsWith('#pipiOpenChat=')){
    const params=new URLSearchParams(location.hash.slice(1));
    window.PipiPageState.openChat(params.get('pipiOpenChat'),params.get('pipiOpenScope'));
    history.replaceState(history.state,'',location.pathname+location.search);
  }else if(!window.PipiAndroidPage&&new URLSearchParams(location.search).get('openChat')){
    const params=new URLSearchParams(location.search),targetRole=params.get('openChat');
    params.delete('openChat');
    window.PipiPageState.openChat(targetRole);
    const nextSearch=params.toString();
    history.replaceState(history.state,'',location.pathname+(nextSearch?'?'+nextSearch:'')+location.hash);
  }
  function confirmClearConversation(r,label='清空'){
    const draft=conversationDraft(r.id),option=document.createElement('label'),checkbox=document.createElement('input');
    option.className='clear-chat-memory';
    checkbox.type='checkbox';
    option.append(checkbox,'同时忘掉这段聊天学到的记忆');
    confirmDialog('清空聊天记录？',`将删除与 ${roleName(r)} 的全部消息，默认保留共同记忆。未领取的红包和转账会自动退回，零钱明细保留。`,
      ()=>act('conversation.clear',{...draft,forgetMemories:checkbox.checked}),label);
    overlay.querySelector(':scope > .alert-dialog #alert-description').after(option);
  }
  bindSheetBackdrop();
  window.addEventListener('error',event=>connection.record('window-error',{error:event.error,message:event.message,source:event.filename}));
  window.addEventListener('unhandledrejection',event=>connection.record('unhandledrejection',{error:event.reason}));
  if(bootStale)history.back();
  boot();
})();
