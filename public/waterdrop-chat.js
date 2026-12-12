// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Chat-only waterdrop decoration. Requests, drafts and message actions remain
 * owned by app.js; the real engine progress is the only typing signal.
 */
(() => {
  'use strict';
  const arrivals = new Map();
  const waiting = new Map();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let connected = true;
  const enabled = view => document.documentElement.dataset.skin === 'waterdrop' && view.dataset.route === 'chat';

  const wallpaperTones = new Map();
  const MAX_WALLPAPER_TONES = 16;
  function adaptWallpaper(view, url) {
    if (!url) { delete view.dataset.wallpaperTone; delete view.dataset.wallpaperUrl; return; }
    if (view.dataset.wallpaperUrl !== url) { view.dataset.wallpaperUrl = url; delete view.dataset.wallpaperTone; }
    let sample = wallpaperTones.get(url);
    if (sample) {
      wallpaperTones.delete(url);
      wallpaperTones.set(url, sample);
    } else {
      sample = new Promise(resolve => {
        const image = new Image();
        image.onload = () => {
          const canvas = document.createElement('canvas'); canvas.width = canvas.height = 32;
          const ctx = canvas.getContext('2d');
          if (!ctx) { canvas.width = canvas.height = 0; resolve('busy'); return; }
          let pixels;
          try {
            ctx.drawImage(image, 0, 0, 32, 32);
            pixels = ctx.getImageData(0, 0, 32, 32).data;
          }
          catch (error) {
            if (error.name === 'SecurityError') { resolve('busy'); return; }
            throw error;
          }
          finally {
            canvas.width = 0; canvas.height = 0;
          }
          let sum = 0, squares = 0, chromaSum = 0, chromaSquares = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            const light = .2126*pixels[i] + .7152*pixels[i+1] + .0722*pixels[i+2];
            sum += light; squares += light*light;
            const chroma = Math.max(pixels[i],pixels[i+1],pixels[i+2])-Math.min(pixels[i],pixels[i+1],pixels[i+2]);
            chromaSum += chroma; chromaSquares += chroma*chroma;
          }
          const count=pixels.length/4,mean=sum/count,chroma=chromaSum/count;
          const variance=squares/count-mean*mean;
          const dark=mean<92||(mean<115&&variance<=1200&&chroma<=70);
          const busy=!dark&&(variance>1600||chroma>70||chromaSquares/count-chroma*chroma>900);
          resolve(dark ? 'dark' : busy ? 'busy' : 'light');
        };
        image.onerror = () => { wallpaperTones.delete(url); resolve('busy'); }; image.src = url.slice(4,-1).replace(/^"|"$/g,'');
      });
      if (wallpaperTones.size >= MAX_WALLPAPER_TONES) {
        const oldestKey = wallpaperTones.keys().next().value;
        if (oldestKey !== undefined) wallpaperTones.delete(oldestKey);
      }
      wallpaperTones.set(url, sample);
    }
    sample.then(tone => {
      if (view.querySelector('#chat-messages')?.style.backgroundImage === url) view.dataset.wallpaperTone = tone;
    });
  }
  function observeState(previous, next, view, candidates = next.messages) {
    for (const [id, arrival] of arrivals) if (arrival.until < Date.now()) arrivals.delete(id);
    for (const id of waiting.keys()) if (!next.messages.some(message => message.id === id && message.status === 'pending')) waiting.delete(id);
    if (enabled(view)) paintWaiting(view, window.PipiEngine.isTyping(view.dataset.chatRole));
    if (!previous || !enabled(view) || !connected || document.hidden) return;
    const known = new Map(previous.messages.map(message => [message.id, message]));
    for (const message of candidates) {
      if (message.roleId !== view.dataset.chatRole) continue;
      if (message.sender === 'user' && message.status === 'pending' && known.get(message.id)?.status !== 'pending') waiting.set(message.id, message.roleId);
      if (message.sender !== 'system' && !known.has(message.id) && !motion.matches) {
        arrivals.set(message.id, {roleId: message.roleId, until: Date.now() + 1200});
      }
    }
  }

  function paintWaiting(view, typing) {
    const current = view.querySelector('.waterdrop-waiting');
    const rows = typing || !connected || !waiting.size ? [] : [...view.querySelectorAll('.message-row[data-message]')];
    let row;
    for(let index=rows.length-1;index>=0;index--){
      if(waiting.get(rows[index].dataset.message)===view.dataset.chatRole){row=rows[index];break;}
    }
    const body = row?.querySelector('.message-body');
    if (current && current.parentElement === body) return;
    if (current) current.remove();
    if (!body) return;
    const label = document.createElement('span');
    label.className = 'waterdrop-waiting';
    label.setAttribute('role', 'status');
    label.textContent = '等待回复';
    body.append(label);
  }

  function updateTyping(view) {
    if (!enabled(view)) return;
    const title = view.querySelector(':scope > .topbar h2');
    const typing = window.PipiEngine.isTyping(view.dataset.chatRole);
    if (typing) for (const [id, roleId] of waiting) if (roleId === view.dataset.chatRole) waiting.delete(id);
    if (title) title.classList.toggle('waterdrop-awaiting', typing);
    paintWaiting(view, typing);
  }

  function decorate(view) {
    if (!enabled(view)) {
      arrivals.clear();
      waiting.clear();
      if (view.dataset.route === 'chat') {
        view.querySelector('.waterdrop-waiting')?.remove();
        view.querySelector('.waterdrop-awaiting')?.classList.remove('waterdrop-awaiting');
        view.style.removeProperty('--waterdrop-chat-wallpaper');
        delete view.dataset.wallpaperTone;
        delete view.dataset.wallpaperUrl;
        const list = view.querySelector('#chat-messages');
        view.classList.toggle('has-custom-wallpaper', Boolean(list?.style.backgroundImage));
      } else {
        view.classList.remove('has-custom-wallpaper');
      }
      return;
    }
    for (const [id, roleId] of waiting) if (roleId !== view.dataset.chatRole) waiting.delete(id);
    for (const [id, arrival] of arrivals) if (arrival.roleId !== view.dataset.chatRole) arrivals.delete(id);
    const list = view.querySelector('#chat-messages');
    if (!list) return;
    // app.js has already validated this image at the rendering boundary. A
    // single wallpaper behind the entire chat keeps the glass areas continuous.
    adaptWallpaper(view, list.style.backgroundImage);
    const hasCustomWallpaper = Boolean(list.style.backgroundImage);
    view.classList.toggle('has-custom-wallpaper', hasCustomWallpaper);
    if (hasCustomWallpaper) view.style.setProperty('--waterdrop-chat-wallpaper', list.style.backgroundImage);
    else view.style.removeProperty('--waterdrop-chat-wallpaper');
    updateTyping(view);
    let order = 0;
    for (const row of list.querySelectorAll('.message-row[data-message]')) {
      const arrival = arrivals.get(row.dataset.message);
      if (!arrival) continue;
      arrivals.delete(row.dataset.message);
      if (arrival.roleId !== view.dataset.chatRole || arrival.until < Date.now() || motion.matches) continue;
      row.animate([
        {opacity: .65, transform: 'translateY(7px) scale(.992)'},
        {opacity: 1, transform: 'translateY(0) scale(1)'}
      ], {duration: 180, delay: Math.min(order++ * 35, 140), easing: 'cubic-bezier(.22,1,.36,1)'});
    }
  }

  function setConnected(value) {
    connected = value;
    if (!value) { waiting.clear(); arrivals.clear(); }
    const view = document.querySelector('#view');
    if (view) updateTyping(view);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    waiting.clear(); arrivals.clear();
    const view = document.querySelector('#view');
    if (view) paintWaiting(view, false);
  });
  window.addEventListener('pagehide', () => { waiting.clear(); arrivals.clear(); });
  window.WaterdropChat = {observeState, decorate, updateTyping, setConnected};
})();
