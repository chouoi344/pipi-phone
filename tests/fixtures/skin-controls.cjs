// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic fixtures only. Rendered controls are not proof of clicks.
'use strict';
function capture(){
  const dialog=document.querySelector('dialog[open]');
  const overlay=document.querySelector('#overlay'), panels=[...overlay.children].filter(n=>!n.matches('[hidden],.modal-parent-underlay,.overlay-mask,.pipi-picker-mask')&&n.offsetWidth&&n.offsetHeight&&getComputedStyle(n).visibility==='visible')
  const root=dialog||panels.at(-1)||document.querySelector('#view')
  const shell=document.querySelector('.phone-shell').getBoundingClientRect()
  const rnd=x=>Math.round(x*10)/10
  const fields=[],bars=[],seams=[],paint=[],images=[],xs=[]
  const control='button,input,textarea,select,summary,a[href],label[for],[contenteditable=true],[role=button],[role=option],[role=tab],[role=switch],[role=checkbox],[role=menuitem],[tabindex="0"],[data-action],[data-nav],[data-open-chat]'
  for(const el of [root,...root.querySelectorAll('*')]){
    const r=el.getBoundingClientRect()
    if(!r.width||!r.height||el.closest('[hidden],[inert],[aria-hidden=true],details:not([open]) > :not(summary)'))continue
    const c=getComputedStyle(el)
    if(c.visibility!=='visible')continue
    const id=el.id?'#'+el.id:el.localName+[...el.classList].map(x=>'.'+x).join('')
    if(['auto','scroll'].includes(c.overflowY)&&el.scrollHeight>el.clientHeight+2){
      const gutter=rnd(el.offsetWidth-el.clientWidth-parseFloat(c.borderLeftWidth)-parseFloat(c.borderRightWidth))
      if(gutter>1)bars.push([id,gutter])
    }
    if(r.width>shell.width*.6&&r.height>38&&['rgb(255, 255, 255)','rgb(242, 242, 242)','rgb(237, 237, 237)','rgb(245, 245, 245)'].includes(c.backgroundColor)&&c.backgroundImage==='none')paint.push(id)
    // Include narrow, empty strips that the large-panel heuristic cannot see.
    const reserved=el.matches('.modal-error:empty')
    const stripe=r.width>root.clientWidth*.65&&r.height>=2&&r.height<=38&&
      c.backgroundColor==='rgb(255, 255, 255)'&&c.backgroundImage==='none'&&
      !el.textContent.trim()&&!el.matches(control)&&!el.querySelector('img,svg,canvas,input,textarea,select')&&
      el.parentElement&&getComputedStyle(el.parentElement).backgroundColor!==c.backgroundColor
    if(reserved||stripe)seams.push({id,height:rnd(r.height),reserved})
    if(el.localName==='img'&&el.complete&&!el.naturalWidth)images.push(id)
    if(r.width>shell.width+1&&c.position!=='absolute'&&c.position!=='fixed')xs.push(id)
    if(!el.matches(control)||r.width<=2||r.height<=2)continue
    const label=(el.getAttribute('aria-label')||el.innerText||el.title||el.placeholder||el.name||el.closest('label')?.innerText||el.labels?.[0]?.innerText||el.querySelector('[alt]')?.alt||'').trim().replace(/\s+/g,' ').slice(0,53)
    const attrs=Object.fromEntries([...el.attributes].filter(a=>['class','id','role','name','type','placeholder','aria-label'].includes(a.name)||a.name.startsWith('data-')).map(a=>[a.name,a.value.slice(0,58)]))
    const disabled=el.matches(':disabled,[aria-disabled=true]')||!!el.closest('[aria-disabled=true]')
    const reasons=[]
    if(!label&&!el.matches('input,select,textarea')&&!el.hasAttribute('aria-labelledby'))reasons.push('name')
    if(Math.min(r.width,r.height)<23.6)reasons.push('size')
    if(r.left<shell.left-1||r.right>shell.right+1)reasons.push('outside')
    if(el.scrollWidth>el.clientWidth+2&&!el.matches('input,textarea,select')&&c.textOverflow!=='ellipsis'){
      // Ignore visual tails and glow only when the actual text fits.
      const text=document.createRange();text.selectNodeContents(el)
      if([...text.getClientRects()].some(t=>t.left<r.left-1||t.right>r.right+1))reasons.push('wide')
    }
    if(el.scrollHeight>el.clientHeight+3&&!el.matches('input,textarea,select')&&c.overflowY==='hidden')reasons.push('clip')
    const check=()=>[...el.getClientRects()].some(rect=>{const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);return !!hit&&(el.contains(hit)||[...el.labels||[]].some(x=>x.contains(hit))||hit===el.closest('label'))})
    let hit=check()
    if(!hit&&!disabled&&c.pointerEvents!=='none'){
      const prev=[];for(let a=el.parentElement;a;a=a.parentElement)if(a.scrollHeight>a.clientHeight||a.scrollWidth>a.clientWidth)prev.push([a,a.scrollTop,a.scrollLeft])
      el.scrollIntoView({behavior:'instant',block:'center',inline:'nearest'})
      hit=check()
      if(!hit)reasons.push('hit')
      for(const [a,y,x] of prev){a.scrollTop=y;a.scrollLeft=x}
    }
    fields.push({id,tag:el.localName,label,attrs,disabled,hit,w:rnd(r.width),h:rnd(r.height),x:rnd(r.x-shell.x),y:rnd(r.y-shell.y),fg:c.color,bg:c.backgroundColor,font:c.fontSize,reasons})
  }
  const list=l=>[...new Set(l)]
  return {root:root.id||root.className,route:document.querySelector('#view').dataset.route,title:root.querySelector('h2,h3,.title-centered')?.innerText,bars,seams,paint:list(paint),images:list(images),xs:list(xs),fields}
}
module.exports={capture};
