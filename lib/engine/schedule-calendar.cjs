// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Node's ICU Chinese calendar supplies lunar conversion without a runtime dependency.
const lunarFormat=new Intl.DateTimeFormat('zh-CN-u-ca-chinese',{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'});
const MONTHS=['正月','二月','三月','四月','五月','六月','七月','八月','九月','十月','十一月','腊月'];
const LUNAR_FESTIVALS={'1-1':'春节','1-15':'元宵节','2-2':'龙抬头','3-3':'上巳节','5-5':'端午节','7-7':'七夕','7-15':'中元节','8-15':'中秋节','9-9':'重阳节','12-8':'腊八节'};
const SOLAR_FESTIVALS={'01-01':'元旦','02-14':'情人节','03-08':'妇女节','03-12':'植树节','05-01':'劳动节','05-04':'青年节','06-01':'儿童节','09-10':'教师节','10-01':'国庆节','12-24':'平安夜','12-25':'圣诞节'};
const TERM_NAMES='小寒 大寒 立春 雨水 惊蛰 春分 清明 谷雨 立夏 小满 芒种 夏至 小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至'.split(' ');
// UTC seconds when the Sun reaches each multiple of 15° starting at 285°.
// Reproduce with tests/fixtures/solar-term-reference.cjs (Astronomy Engine 2.1.19).
// The historical HKO table is not an input. UTC+8 determines the civil date.
const TERM_SECONDS={
  2025:[1736044361,1737316803,1738591830,1739873195,1741162037,1742461287,1743770914,1745092563,1746424642,1747767291,1749117401,1750473738,1751832292,1753190961,1754545877,1755894830,1757235110,1758565175,1759884081,1761191480,1762488255,1763775350,1765055079,1766329384],
  2026:[1767601383,1768873482,1770148915,1771429892,1772719124,1774017936,1775327999,1776649150,1777981749,1779323837,1780674539,1782030300,1783389442,1784747598,1786102977,1787451538,1788792104,1790121939,1791440998,1792748304,1794045153,1795332214,1796611967,1797886222],
  2027:[1799158208,1800430203,1801705584,1802986422,1804275568,1805574283,1806884229,1808205443,1809537879,1810880274,1812230723,1813587034,1814945809,1816304664,1817659586,1819008834,1820348882,1821679278,1822997808,1824305565,1825601915,1826889381,1828168672,1829443339],
  2028:[1830714885,1831987316,1833262267,1834543552,1835832277,1837131421,1838440986,1839762569,1841094737,1842437384,1843787752,1845144103,1846503007,1847861633,1849216865,1850565659,1851906126,1853235925,1854554905,1855862012,1857158836,1858445681,1859725494,1860999606],
  2029:[1862271736,1863543674,1864819257,1866100075,1867389449,1868688100,1869998293,1871319326,1872652066,1873994150,1875345004,1876700897,1878060143,1879418515,1880773887,1882122666,1883463084,1884793070,1886111861,1887419257,1888715797,1890002954,1891282438,1892556850],
  2030:[1893828639,1895100857,1896376092,1897657179,1898946169,1900245102,1901554829,1902876195,1904208352,1905550854,1906901050,1908257473,1909616121,1910975100,1912330046,1913679401,1915019586,1916350033,1917668728,1918976447,1920272926,1921560277,1922839657,1924114176]
};
const TERM_ROWS=Object.values(TERM_SECONDS).flatMap(year=>year.map((seconds,index)=>({
  name:TERM_NAMES[index],
  date:new Date((seconds+8*3600)*1000).toISOString().slice(0,10)
})));
function solarTermInfo(dayKey){
  const available=Object.hasOwn(TERM_SECONDS,dayKey.slice(0,4));
  const i=available?TERM_ROWS.findIndex(row=>row.date>=dayKey):-1;
  const exact=i>=0&&TERM_ROWS[i].date===dayKey?TERM_ROWS[i]:null;
  const next=i<0?null:TERM_ROWS[exact?i+1:i];
  const upcoming=next?{...next,daysAway:(Date.parse(next.date)-Date.parse(dayKey))/86400000}:null;
  return {
    solarTerms:exact?[exact.name]:[],
    solarTerm:exact?.name||(upcoming?`${upcoming.name}前${upcoming.daysAway}天`:''),
    nextSolarTerm:upcoming,
    // Existing clients use this enum for covered vs unavailable days.
    solarTermStatus:i<0?'unavailable':'official',
    solarTermSource:available?'https://www.npmjs.com/package/astronomy-engine/v/2.1.19':'',
    solarTermTimezone:'Asia/Hong_Kong',solarTermSupportedYears:[2025,2030]
  };
}
function lunarForDate(date){
  const parts=Object.fromEntries(lunarFormat.formatToParts(date).map(x=>[x.type,x.value]));
  const leap=parts.month.startsWith('闰'),monthName=parts.month,month=MONTHS.indexOf(monthName.replace(/^闰/,''))+1;
  if(!month)throw new Error('当前运行环境没有提供可识别的中国农历月份');
  const day=Number(parts.day),digits=['一','二','三','四','五','六','七','八','九','十'];
  const dayName=day<=10?'初'+digits[day-1]:day<20?'十'+digits[day-11]:day===20?'二十':day<30?'廿'+digits[day-21]:'三十';
  return {year:Number(parts.relatedYear),yearName:parts.yearName,month,monthName,day,leap,text:`${parts.yearName}年${monthName}${dayName}`};
}
function calendarForDay(dayKey){
  if(typeof dayKey!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(dayKey))throw Object.assign(new Error('日期格式无效'),{code:'VALIDATION',status:400});
  const date=new Date(dayKey+'T12:00:00Z');
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==dayKey)throw Object.assign(new Error('日期无效'),{code:'VALIDATION',status:400});
  const lunar=lunarForDate(date),festivals=[];
  if(SOLAR_FESTIVALS[dayKey.slice(5)])festivals.push(SOLAR_FESTIVALS[dayKey.slice(5)]);
  if(!lunar.leap&&LUNAR_FESTIVALS[`${lunar.month}-${lunar.day}`])festivals.push(LUNAR_FESTIVALS[`${lunar.month}-${lunar.day}`]);
  const tomorrow=lunarForDate(new Date(date.getTime()+86400000));
  if(lunar.month===12&&!tomorrow.leap&&tomorrow.month===1&&tomorrow.day===1)festivals.push('除夕');
  const terms=solarTermInfo(dayKey);
  if(terms.solarTerms.includes('清明'))festivals.push('清明节');
  return {date:dayKey,weekday:['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][date.getUTCDay()],lunar,festivals,...terms};
}
module.exports={calendarForDay};
