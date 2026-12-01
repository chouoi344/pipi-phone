// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Test-only tokenizer: quoted strings, functions and data URLs retain their delimiters.
function split(text, separator) {
 const result=[];let start=0,depth=0,quote='';
 for(let i=0;i<text.length;i++){
  const c=text[i];if(c==='\\'){i++;continue;}
  if(quote){if(c===quote)quote='';continue;}
  if(c==='"'||c==="'"){quote=c;continue;}
  if(c==='('||c==='[')depth++;if(c===')'||c===']')depth--;
  if(!depth&&c===separator){result.push(text.slice(start,i).trim());start=i+1;}
 }
 result.push(text.slice(start).trim());return result;
}
function rules(css) {
 let clean='',quote='';
 for(let i=0;i<css.length;i++){
  const c=css[i];if(c==='\\'){clean+=c+(css[++i]||'');continue;}
  if(quote){clean+=c;if(c===quote)quote='';continue;}
  if(c==='"'||c==="'"){quote=c;clean+=c;continue;}
  if(c==='/'&&css[i+1]==='*'){const end=css.indexOf('*/',i+2);if(end<0)throw Error('Unclosed CSS comment');i=end+1;continue;}
  clean+=c;
 }
 const result=[];let start=0,depth=0;
 for(let i=0;i<clean.length;i++){
  const c=clean[i];if(c==='\\'){i++;continue;}
  if(quote){if(c===quote)quote='';continue;}
  if(c==='"'||c==="'"){quote=c;continue;}
  if(c==='('||c==='[')depth++;if(c===')'||c===']')depth--;
  if(depth)continue;if(c===';'){start=i+1;continue;}if(c!=='{')continue;
  const selector=clean.slice(start,i).trim(),bodyStart=++i;let braces=1;
  for(;i<clean.length;i++){
   const d=clean[i];if(d==='\\'){i++;continue;}
   if(quote){if(d===quote)quote='';continue;}
   if(d==='"'||d==="'"){quote=d;continue;}
   if(d==='{')braces++;if(d==='}'&&!--braces)break;
  }
  if(braces)throw Error('Unclosed CSS rule: '+selector);
  result.push({selector,body:clean.slice(bodyStart,i)});start=i+1;
 }
 return result;
}
function flatten(css){return rules(css).flatMap(rule=>/^@(?:media|supports|layer)\b/.test(rule.selector)?flatten(rule.body):rule.selector.startsWith('@')?[]:[rule]);}
module.exports={split,rules,flatten};
