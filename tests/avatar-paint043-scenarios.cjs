// SPDX-License-Identifier: MIT
'use strict';

module.exports = async function avatarPaint043(t) {
  const { assert, evaluate, wait, click, fill, capture, check, command, metrics, deviceScaleFactor } = t;
  const image = await evaluate(`(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 12;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#356abb'; ctx.fillRect(0, 0, 12, 12);
    ctx.fillStyle = '#f2b34a'; ctx.fillRect(3, 3, 6, 6);
    return canvas.toDataURL('image/png');
  })()`);
  const act = (action, value) => evaluate('Pipi.act('+JSON.stringify(action)+','+JSON.stringify(value)+')');
  const oldAvatar = await evaluate('Pipi.getState().profile.avatar');

  async function open(route) {
    await evaluate('Pipi.showView('+JSON.stringify(route)+')');
    await wait('document.querySelector("#view").dataset.route==='+JSON.stringify(route));
  }
  async function upload(input) {
    await evaluate(`(() => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(image.split(',')[1])}), c => c.charCodeAt(0));
      const files = new DataTransfer();
      files.items.add(new File([bytes], 'avatar.png', {type:'image/png'}));
      const input = document.querySelector(${JSON.stringify(input)});
      input.files = files.files;
      input.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await click('[data-crop-confirm]');
  }
  async function buttonGeometry(selector) {
    return evaluate(`(() => {
      const button = document.querySelector(${JSON.stringify(selector)}), box = button.getBoundingClientRect();
      const range = document.createRange(); range.selectNodeContents(button);
      const text = range.getBoundingClientRect();
      return {label:button.textContent.trim(), pseudo:getComputedStyle(button,'::after').content,
        inside:text.left >= box.left-1 && text.right <= box.right+1 && text.top >= box.top-1 && text.bottom <= box.bottom+1};
    })()`);
  }
  async function verifyRemoval(selector) {
    const geometry = await buttonGeometry(selector);
    assert.equal(geometry.label, '移除头像');
    assert.ok(['none', 'normal'].includes(geometry.pseudo), JSON.stringify(geometry));
    assert.ok(geometry.inside, JSON.stringify(geometry));
  }
  async function reloadAndFind(expression) {
    await command('Page.reload');
    await wait('performance.getEntriesByType("navigation")[0].type==="reload" && !!window.Pipi?.getState()?.profile');
    await wait(expression);
  }

  try {
    for (const width of [320, 390]) {
      await command('Emulation.setDeviceMetricsOverride', {width, height:width===320?700:844, deviceScaleFactor, mobile:true});
      await check('avatarpaint043 profile '+width+' crop, remove and persist new avatar', async () => {
        await act('profile.save', {avatar:''});
        await open('profile');
        const edit = async () => { await click('[data-action=profile-avatar]'); await wait('!!document.querySelector("[data-avatar-file]")'); };
        await edit();
        await upload('[data-avatar-file]');
        const saved = 'Pipi.getState().profile.avatar.startsWith("/api/media/")';
        await wait(saved);
        await wait('!document.querySelector("[data-avatar-file]")');
        await edit();
        await verifyRemoval('[data-avatar-remove]');
        await capture('profile-'+width+'-uploaded');
        await click('[data-avatar-remove]');
        await click('#alert-confirm');
        await wait('Pipi.getState().profile.avatar==="" && !document.querySelector("#alert-confirm")');
        if (!await evaluate('!!document.querySelector("[data-avatar-file]")')) await edit();
        await upload('[data-avatar-file]');
        await wait(saved);
        const expected = await evaluate('Pipi.getState().profile.avatar');
        await reloadAndFind('Pipi.getState().profile.avatar==='+JSON.stringify(expected));
        metrics.push({type:'profile', width, cropped:true, persisted:expected});
      });
      await check('avatarpaint043 new friend '+width+' crop, remove and persist new avatar', async () => {
        const name = 'AVATAR043 '+width;
        await open('new-friends');
        await click('[data-action=add-role]');
        await fill('[name=name]', name);
        await upload('#avatar-file');
        await wait('!!document.querySelector("#pick-avatar img") && !!document.querySelector("#remove-avatar")');
        await verifyRemoval('#remove-avatar');
        const indicator = await evaluate('getComputedStyle(document.querySelector("#pick-avatar"),"::after").backgroundImage');
        assert.notEqual(indicator, 'none', 'Photo picker shows its camera icon');
        await capture('friend-'+width+'-uploaded');
        await click('#remove-avatar');
        assert.equal(await evaluate('!!document.querySelector("#pick-avatar img, #remove-avatar")'), false);
        await upload('#avatar-file');
        await wait('!!document.querySelector("#remove-avatar")');
        const url = await evaluate('document.querySelector("#pick-avatar img").getAttribute("src")');
        await click('#overlay .modal-submit');
        const saved = 'Pipi.getState().roles.some(r=>r.name==='+JSON.stringify(name)+' && r.avatar==='+JSON.stringify(url)+')';
        await wait(saved);
        await reloadAndFind(saved);
        metrics.push({type:'friend', width, cropped:true, persisted:url});
      });
    }
    await check('avatarpaint043 personae retain v0.4 avatar in backup after visiting the current text library', async () => {
      const name = 'AVATAR043 legacy persona';
      await act('persona.save', {name,prompt:'Local persona fixture',avatar:image});
      await open('role-personas');
      await wait('!!document.querySelector(".rp-library")');
      const archived = await evaluate('(async()=> (await Pipi.api("/api/backup")).state.personas.find(p=>p.name==='+JSON.stringify(name)+'))()');
      assert.match(archived.avatar, /^\/api\/media\//);
      const original = await evaluate('(async()=>{const res=await fetch('+JSON.stringify(archived.avatar)+');return await new Promise(resolve=>{const reader=new FileReader();res.blob().then(blob=>reader.readAsDataURL(blob));reader.onload=()=>resolve(reader.result);});})()');
      assert.equal(original,image);
    });
  } finally {
    await act('profile.save', {avatar:oldAvatar});
  }
};
