// SPDX-License-Identifier: AGPL-3.0-only
(() => {
  const P = () => window.Pipi;
  const esc = value => P().esc(value ?? '');
  const value = (ui, role, key) => role.rolePersonaId && (key==='name'||key==='avatar') ? role[key]||'' : ui.draft['basic.' + key] ?? role[key] ?? '';
  const fields = [['name','名字','给这位朋友起个名字'],['wechatId','屁屁机号','填写屁屁机号'],['voiceMode','启用语音'],['region'],['bio','个性签名','TA 的一句话介绍'],['patText','拍一拍']];
  function formatPatSuffix(raw) {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    return /^(?:的|并|说|一下|两下|轻轻|用力|[，,。！!？?：:（(「“"'])/.test(clean) ? clean : '的' + clean;
  }
  function patName(ui,role) {
    return role.remark||String(value(ui,role,'name')).trim()||'朋友';
  }
  const patPreview=(name,suffix)=>'我拍了拍“'+name+'”'+formatPatSuffix(suffix);

  function image(ui, role, key, label) {
    const src = value(ui, role, key);
    const safe = /^\/api\/media\/[a-f\d]{32,64}\.(png|jpg|jpeg|webp|gif)$/i.test(src) || /^data:image\/(png|jpeg|webp|gif);base64,/i.test(src);
    const fallback = key === 'avatar' ? '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="17" r="9"/><path d="M8 43c0-11 7-17 16-17s16 6 16 17"/></svg>' : '';
    const preview=safe ? `<img src="${esc(src)}" alt="${label}预览">` : fallback;
    if(key==='avatar'&&role.rolePersonaId)return `<div class="lb-image lb-image-avatar"><span class="lb-image-picture">${preview}</span></div>`;
    return `<div class="lb-image lb-image-${key}${safe?'':' is-empty'}"><span class="lb-image-picture">${preview}${key==='avatar'?'<span class="lb-avatar-camera" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3"/></svg></span>':''}</span><button type="button" class="lb-image-action" data-pick-image="${key}">${key==='avatar'?'选择头像':(safe?'更换':'选择')+'背景图'}</button><input type="file" data-basic-image="${key}" accept="image/*" hidden></div>`;
  }

  function field(ui, role, [key, label, placeholder]) {
    if(key==='region')return region(ui,role);
    if(key==='voiceMode'){
      const availability=P().getState().voiceAvailability,available=availability.enabled;
      const enabled=ui.draft['basic.voiceMode']===undefined?ui.data.voiceAvailability.friendEnabled:ui.draft['basic.voiceMode']!=='off';
      return `<label class="life-field life-check lb-voice-toggle"><span>启用语音</span><input type="checkbox" role="switch" data-basic-voice-toggle ${available&&enabled?'checked':''} ${available?'':'disabled'}></label>`;
    }
    if(key==='name'&&role.rolePersonaId)return '';
    if(key==='patText'){
      const suffix=value(ui,role,key),name=patName(ui,role);
      return `<div class="lb-field lb-pat">
        <span class="lb-label">拍一拍</span>
        <p class="lb-pat-preview" data-pat-preview aria-live="polite">${esc(patPreview(name,suffix))}</p>
        <div class="lb-pat-input">
          <input type="text" data-life-field="patText" aria-label="拍一拍后缀" maxlength="100" value="${esc(suffix)}" placeholder="如：的肩膀、的小脑袋（选填）">
          <button type="button" data-clear-pat aria-label="清空拍一拍后缀" ${suffix?'':'hidden'}><span aria-hidden="true">×</span></button>
        </div>
        <p class="lb-pat-help">双击 TA 头像拍一拍时显示，留空则仅显示<span class="lb-pat-example">“我拍了拍‘<span data-pat-name>${esc(name)}</span>’”。</span></p>
      </div>`;
    }
    const attrs = `data-life-field="${key}" aria-label="${label}" placeholder="${placeholder}"`;
    const content = esc(value(ui,role,key));
    let editor = `<input type="text" ${attrs} value="${content}"${key === 'wechatId' ? ' autocapitalize="none" spellcheck="false"' : ''}>`;
    if(key==='bio'){
      editor=`<span class="lb-signature" data-text="${content}"><textarea ${attrs} rows="1">${content}</textarea></span>`;
    }
    const hint=key==='wechatId'?'<small>（不支持中文）</small>':'';
    return `<label class="lb-field"><span class="lb-label">${label}${hint}</span>${editor}</label>`;
  }
  function region(ui, role) {
    const schedule=ui.data.schedule;
    const weatherEnabled=ui.draft['schedule.weatherEnabled']??schedule.settings.weatherEnabled;
    return `<div class="lb-region" data-life-scope="schedule">
      <label class="life-field life-check lb-voice-toggle"><span>获取天气</span><input type="checkbox" role="switch" data-life-field="weatherEnabled" ${weatherEnabled?'checked':''}></label>
      ${schedule.city?.trim()?'':`<p class="page-note">${role.rolePersonaId?'未填写城市。请在当前人设卡中设置城市后获取当地天气。':'未填写城市。请先绑定人设卡，再在人设卡中设置城市。'}</p>`}
    </div>`;
  }
  function render(ui, role) {
    const rendered=Object.fromEntries(fields.map(f=>[f[0],field(ui,role,f)])),name=value(ui,role,'name'),wechatId=value(ui,role,'wechatId');
    const personaName=role.rolePersonaName||P().getState()?.rolePersonas?.find(p=>p.id===role.rolePersonaId)?.name||name||'未命名人设';
    const identity=role.rolePersonaId
      ? `<div class="lb-bound-identity"><strong>${esc(name||'未填写名字')}</strong><button type="button" class="lb-persona-link" data-edit-persona><span>当前人设卡：${esc(personaName)} ›</span></button></div>`
      : `<div class="pt-identity"><strong class="${name?'':'is-empty'}">${esc(name||'未填写名字')}</strong><span class="${wechatId?'':'is-empty'}">${esc(wechatId?'屁屁机号：'+wechatId:'屁屁机号未填写')}</span></div>`;
    return `<section data-life-scope="basic" class="lb-profile-card pt-profile"><div class="lb-card-fields">
      <section class="pt-settings-group pt-basics"><h3 class="pt-group-title">基础资料</h3><div class="lb-card-head">${image(ui,role,'cover','朋友圈背景图')}${image(ui,role,'avatar','头像')}${identity}</div><div class="pt-field-grid">${rendered.name}${rendered.wechatId}</div>
      ${role.rolePersonaId?'':`<button type="button" class="lb-persona-link" data-role-prompt>填写人设或绑定人设卡 ›</button>
      <button type="button" class="lb-persona-link" data-persona-library>前往设定仓库 ›</button>
      <p class="page-note">在人设卡中设置音色、城市和参考图，绑定后由好友使用。</p>`}</section>
      <section class="pt-settings-group pt-friend-voice"><h3 class="pt-group-title">语音与天气</h3>${rendered.voiceMode}${rendered.region}</section>
      <section class="pt-settings-group"><h3 class="pt-group-title">签名与拍一拍</h3><div class="pt-habits">${rendered.bio}${rendered.patText}</div></section>
      </div></section>`;
  }

  function bind(root,ui,role,reload) {
    const edit=root.querySelector('[data-edit-persona]');
    if(edit)edit.onclick=()=>P().showView('role-persona-detail',role.rolePersonaId);
    const prompt=root.querySelector('[data-role-prompt]'),library=root.querySelector('[data-persona-library]');
    if(prompt)prompt.onclick=()=>window.PipiPersonas.editRolePrompt(role.id,reload);
    if(library)library.onclick=()=>P().showView('role-personas');
    const pat=root.querySelector('[data-life-field="patText"]'),clear=root.querySelector('[data-clear-pat]');
    function updatePat(){
      const name=patName(ui,role);
      root.querySelector('[data-pat-preview]').textContent=patPreview(name,pat.value);
      root.querySelector('[data-pat-name]').textContent=name;
      clear.hidden=!pat.value;
    }
    if(clear){
      clear.onmousedown=event=>event.preventDefault();
      clear.onclick=()=>{
        pat.value='';
        pat.dispatchEvent(new Event('input',{bubbles:true}));
        pat.focus();
      };
      root.addEventListener('compositionend',({target})=>{
        const key=target.dataset.lifeField;
        if((key==='patText'||key==='name')&&target.value!==value(ui,role,key)){
          target.dispatchEvent(new Event('input',{bubbles:true}));
        }
      });
    }
    root.oninput=({target})=>{
      switch(target.dataset.lifeField){
        case 'bio': target.parentElement.dataset.text=target.value; break;
        case 'patText': updatePat(); break;
        case 'name':
        case 'wechatId': {
          if(role.rolePersonaId)break;
          if(target.dataset.lifeField==='name')updatePat();
          const name=root.querySelector('[data-life-field="name"]').value,id=root.querySelector('[data-life-field="wechatId"]').value;
          const heading=root.querySelector('.pt-identity strong'),subline=root.querySelector('.pt-identity span');
          heading.textContent=name||'未填写名字';heading.classList.toggle('is-empty',!name);
          subline.textContent=id?'屁屁机号：'+id:'屁屁机号未填写';subline.classList.toggle('is-empty',!id);break;
        }
      }
    };
    root.querySelector('[data-basic-voice-toggle]').onchange=({target})=>{
      ui.draft['basic.voiceMode']=target.checked?'on':'off';
    };
  }
  window.PipiLifeBasic={render,bind};
})();
