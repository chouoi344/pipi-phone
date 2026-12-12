// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  let sequence=0;
  const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const pad=value=>String(value).padStart(2,'0');
  const localDate=date=>date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate());
  const arrow='<svg viewBox="0 0 12 12" aria-hidden="true"><path d="m4.5 2.5 3.5 3.5-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const check='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const readOptions=input=>JSON.parse(input.dataset.pickerOptions);
  function text(kind,value,options,placeholder){
    if(kind==='select')return options.find(option=>String(option[0])===value)?.[1]??placeholder;
    if(!value)return placeholder;
    const parts=value.split('-');
    return kind==='month'?parts[0]+'年'+Number(parts[1])+'月':kind==='date'?parts[0]+'年'+Number(parts[1])+'月'+Number(parts[2])+'日':value;
  }
  function field(kind,value,{name='',id='',label='',variant='row',placeholder,min='',max='',required=false,attrs={}}={},options=[]){
    value=String(value??'');placeholder=placeholder??({select:'请选择',month:'选择年月',date:'选择日期',time:'选择时间'}[kind]);
    const inputId=id||'pipi-picker-'+(++sequence),row=variant==='row';
    const attributes=Object.entries(attrs).filter(([name])=>/^(?:data|aria)-[a-z0-9-]+$/.test(name)).map(([name,value])=>' '+name+'="'+esc(value)+'"').join('');
    return `<div class="pipi-picker-field pipi-picker-${esc(variant)}"><input type="hidden" class="pipi-picker-input" id="${esc(inputId)}"${name?` name="${esc(name)}"`:''} value="${esc(value)}" data-picker-kind="${kind}" data-picker-label="${esc(label)}" data-picker-placeholder="${esc(placeholder)}"${kind==='select'?` data-picker-options="${esc(JSON.stringify(options))}"`:''}${min?` min="${esc(min)}"`:''}${max?` max="${esc(max)}"`:''}${required?' required':''}${attributes}><button type="button" class="pipi-picker-trigger${row?' cell':''}" aria-haspopup="dialog" aria-labelledby="${esc(inputId)}-label ${esc(inputId)}-value">${row?`<span class="cell-body cell-title" id="${esc(inputId)}-label">${esc(label)}</span>`:`<span class="sr-only" id="${esc(inputId)}-label">${esc(label||placeholder)}</span>`}<span class="pipi-picker-value${row?' cell-value':''}" id="${esc(inputId)}-value">${esc(text(kind,value,options,placeholder))}</span><span class="pipi-picker-arrow">${arrow}</span></button></div>`;
  }
  function set(input,value){
    input.value=String(value??'');
    const wrapper=input.closest('.pipi-picker-field');
    wrapper.querySelector('.pipi-picker-value').textContent=text(input.dataset.pickerKind,input.value,input.dataset.pickerKind==='select'?readOptions(input):[],input.dataset.pickerPlaceholder);
  }
  function setOptions(input,options,value){
    input.dataset.pickerOptions=JSON.stringify(options);
    set(input,value===undefined?(options.some(option=>String(option[0])===input.value)?input.value:options[0]?.[0]??''):value);
  }
  function validate(form){
    for(const input of form.querySelectorAll('.pipi-picker-input[required]'))if(!input.value&&input.closest('.pipi-picker-field').querySelector('button').getClientRects().length&&!input.matches(':disabled'))throw Error('请选择'+(input.dataset.pickerLabel||input.dataset.pickerPlaceholder));
  }
  async function choose(input,value,sheet){
    const changed=input.value!==value;set(input,value);
    // Closing can replace the page field before overlay history settles.
    // Notify only direct input listeners now. Form changes still wait for Back.
    if(changed&&input.isConnected)input.dispatchEvent(new Event('input'));
    sheet.closePicker();await window.Pipi.afterOverlayBack();
    if(changed&&input.isConnected)input.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function open(input){
    const kind=input.dataset.pickerKind,title=input.dataset.pickerLabel||input.dataset.pickerPlaceholder;
    if(kind==='select'){
      const options=readOptions(input);
      window.Pipi.openPickerSheet(title,`<div class="pipi-picker-options" role="listbox" aria-label="${esc(title)}">${options.map(([value,label],index)=>`<button type="button" class="pipi-picker-option" role="option" aria-selected="${String(value)===input.value}" data-picker-option="${index}"><span>${esc(label)}</span>${String(value)===input.value?check:''}</button>`).join('')}</div><button type="button" class="pipi-picker-cancel" data-close>取消</button>`,sheet=>{
        sheet.classList.add('pipi-picker-select');
        const list=sheet.querySelector('.pipi-picker-options'),current=list.querySelector('[aria-selected="true"]');
        if(current&&list.scrollHeight>list.clientHeight){
          list.scrollTop=current.offsetTop-Math.max(0,(list.clientHeight-current.offsetHeight)/2);
        }
        sheet.querySelectorAll('[data-picker-option]').forEach(button=>button.onclick=()=>choose(input,String(options[Number(button.dataset.pickerOption)][0]),sheet));
      });
      return;
    }
    if(kind==='time'){openTime(input,title);return;}
    openCalendar(input,title,kind);
  }
  function openCalendar(input,title,kind){
    const today=localDate(new Date()),selected=input.value||today.slice(0,kind==='month'?7:10),parts=selected.split('-');
    let year=Number(parts[0]),month=Number(parts[1])-1;
    const min=input.getAttribute('min')||'',max=input.getAttribute('max')||'',allowed=value=>(!min||value>=min)&&(!max||value<=max);
    window.Pipi.openPickerSheet(title,'<div class="pipi-picker-calendar"></div><button type="button" class="pipi-picker-cancel" data-close>取消</button>',sheet=>{
      const calendar=sheet.querySelector('.pipi-picker-calendar');
      function paint(){
        const yearMonth=year+'-'+pad(month+1),previous=kind==='month'?String(year-1)+'-12':localDate(new Date(year,month,0)),next=kind==='month'?String(year+1)+'-01':localDate(new Date(year,month+1,1));
        const heading=kind==='month'?year+' 年':year+'年'+(month+1)+'月';
        const header=`<div class="pipi-picker-period"><button type="button" data-picker-prev aria-label="${kind==='month'?'上一年':'上个月'}" ${min&&previous<min?'disabled':''}>${window.Pipi.uiIcon('chevron-left')}</button><strong>${heading}</strong><button type="button" data-picker-next aria-label="${kind==='month'?'下一年':'下个月'}" ${max&&next>max?'disabled':''}>${window.Pipi.uiIcon('chevron-right')}</button></div>`;
        let grid;
        if(kind==='month')grid=`<div class="pipi-picker-month-grid">${Array.from({length:12},(_,index)=>{const value=year+'-'+pad(index+1);return `<button type="button" data-picker-value="${value}" aria-pressed="${value===input.value}" ${allowed(value)?'':'disabled'}>${index+1}月</button>`;}).join('')}</div>`;
        else{
          const offset=new Date(year,month,1).getDay(),days=new Date(year,month+1,0).getDate();
          grid=`<div class="pipi-picker-weekdays">${'日一二三四五六'.split('').map(day=>'<span>'+day+'</span>').join('')}</div><div class="pipi-picker-date-grid">${'<span aria-hidden="true"></span>'.repeat(offset)}${Array.from({length:days},(_,index)=>{const value=yearMonth+'-'+pad(index+1);return `<button type="button" data-picker-value="${value}" aria-pressed="${value===input.value}"${value===today?' class="is-today"':''} ${allowed(value)?'':'disabled'}>${index+1}</button>`;}).join('')}</div>`;
        }
        calendar.innerHTML=header+grid;
        calendar.querySelector('[data-picker-prev]').onclick=()=>{if(kind==='month')year--;else{const next=new Date(year,month-1,1);year=next.getFullYear();month=next.getMonth();}paint();calendar.querySelector('[data-picker-prev]').focus({preventScroll:true});};
        calendar.querySelector('[data-picker-next]').onclick=()=>{if(kind==='month')year++;else{const next=new Date(year,month+1,1);year=next.getFullYear();month=next.getMonth();}paint();calendar.querySelector('[data-picker-next]').focus({preventScroll:true});};
        calendar.querySelectorAll('[data-picker-value]').forEach(button=>button.onclick=()=>choose(input,button.dataset.pickerValue,sheet));
      }
      paint();
    });
  }
  function openTime(input,title){
    const now=new Date(),initial=/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.value)?input.value:pad(now.getHours())+':'+pad(now.getMinutes());
    let [hour,minute]=initial.split(':').map(Number);
    const column=(count,unit,current)=>`<div class="pipi-picker-time-column" role="listbox" aria-label="${unit}">${Array.from({length:count},(_,value)=>`<button type="button" role="option" data-picker-${unit==='小时'?'hour':'minute'}="${value}" aria-selected="${value===current}">${pad(value)}${unit==='小时'?' 时':' 分'}</button>`).join('')}</div>`;
    window.Pipi.openPickerSheet(title,`<div class="pipi-picker-time">${column(24,'小时',hour)}${column(60,'分钟',minute)}</div><div class="pipi-picker-time-actions"><button type="button" class="pipi-picker-cancel" data-close>取消</button><button type="button" class="pipi-picker-confirm">确定</button></div>`,sheet=>{
      const confirm=sheet.querySelector('.pipi-picker-confirm'),min=input.getAttribute('min')||'',max=input.getAttribute('max')||'';
      function paint(){const value=pad(hour)+':'+pad(minute);confirm.disabled=Boolean(min&&value<min||max&&value>max);sheet.querySelectorAll('[data-picker-hour]').forEach(button=>button.setAttribute('aria-selected',Number(button.dataset.pickerHour)===hour));sheet.querySelectorAll('[data-picker-minute]').forEach(button=>button.setAttribute('aria-selected',Number(button.dataset.pickerMinute)===minute));}
      sheet.querySelectorAll('[data-picker-hour]').forEach(button=>button.onclick=()=>{hour=Number(button.dataset.pickerHour);paint();});
      sheet.querySelectorAll('[data-picker-minute]').forEach(button=>button.onclick=()=>{minute=Number(button.dataset.pickerMinute);paint();});
      confirm.onclick=()=>choose(input,pad(hour)+':'+pad(minute),sheet);paint();
      queueMicrotask(()=>{sheet.querySelectorAll('.pipi-picker-time-column').forEach(column=>{const selected=column.querySelector('[aria-selected="true"]');if(selected)column.scrollTop=selected.offsetTop-column.offsetTop-(column.clientHeight-selected.offsetHeight)/2;});});
    });
  }
  document.addEventListener('click',event=>{const trigger=event.target.closest('.pipi-picker-trigger');if(trigger&&!trigger.disabled)open(trigger.closest('.pipi-picker-field').querySelector('.pipi-picker-input'));});
  window.PipiPicker=Object.freeze({select:(options,value,settings)=>field('select',value,settings,options),date:(kind,value,settings)=>field(kind,value,settings),set,setOptions,validate});
})();
