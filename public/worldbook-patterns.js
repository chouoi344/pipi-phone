'use strict';
(() => {
  const MAX_PATTERN_CHARS = 120;
  const MAX_SCAN_CHARS = 8000;
  const MAX_STATES = 128;
  const MAX_REPEAT = 32;
  const lineBreak = /[\n\r\u2028\u2029]/;

  function compile(pattern, caseSensitive = false) {
    if (!pattern || pattern.length > MAX_PATTERN_CHARS) throw new Error('正则表达式须在 1 ~ 120 字以内');
    const end = pattern.startsWith('/') ? pattern.lastIndexOf('/') : -1;
    const source = end > 0 ? pattern.slice(1, end) : pattern;
    const flags = (end > 0 ? pattern.slice(end + 1) : '') || (caseSensitive ? '' : 'i');
    if (/[^ium]/.test(flags) || new Set(flags).size !== flags.length) throw new Error('正则标志只允许 i、u、m，每种最多填写一次');
    if (!source) throw new Error('正则表达式不能为空');
    try {
      new RegExp(source, flags);
    } catch {
      throw new Error('正则格式无效，请检查括号、字符范围和斜线');
    }

    let offset = 0;
    const unicode = flags.includes('u');
    const multiLine = flags.includes('m');
    const word = new RegExp('\\w', flags);
    const invalid = () => { throw new Error('为保证匹配速度，正则不支持断言组、反向引用或嵌套量词'); };

    function atom() {
      const start = offset;
      const ch = source[offset++];
      if (ch === '(') {
        if (source.startsWith('?:', offset)) offset += 2;
        else if (source[offset] === '?') invalid();
        const group = alternatives();
        if (source[offset++] !== ')') invalid();
        return {group};
      }
      if (ch === '^') return {assertion:(chars, i) => i === 0 || multiLine && lineBreak.test(chars[i - 1])};
      if (ch === '$') return {assertion:(chars, i) => i === chars.length || multiLine && lineBreak.test(chars[i])};
      if (ch === '[') {
        while (offset < source.length) {
          const part = source[offset++];
          if (part === '\\') offset++;
          if (part === ']') break;
        }
      } else if (ch === '\\') {
        const escaped = source[offset++];
        if (/[1-9k]/.test(escaped) || escaped === '0' && /[0-9]/.test(source[offset] || '')) invalid();
        if (escaped === 'b' || escaped === 'B') {
          const isWord = char => char !== undefined && word.test(char);
          return {assertion:(chars, i) => (isWord(chars[i - 1]) !== isWord(chars[i])) === (escaped === 'b')};
        }
        const tail = source.slice(offset);
        const extra = escaped === 'x' ? /^[0-9A-Fa-f]{2}/.exec(tail)
          : escaped === 'u' ? (unicode ? /^(?:[0-9A-Fa-f]{4}|\{[0-9A-Fa-f]+\})/ : /^[0-9A-Fa-f]{4}/).exec(tail)
          : escaped === 'c' ? /^[A-Za-z]/.exec(tail)
          : unicode && (escaped === 'p' || escaped === 'P') ? /^\{[^}]+\}/.exec(tail) : null;
        if (extra) offset += extra[0].length;
        if (escaped === 'c' && !extra) invalid();
        if (unicode && escaped === 'u' && extra && /^[dD][89aAbB][0-9a-fA-F]{2}$/.test(extra[0])
            && /^\\u[dD][c-fC-F][0-9a-fA-F]{2}/.test(source.slice(offset))) offset += 6;
      } else if (unicode) {
        offset = start + String.fromCodePoint(source.codePointAt(start)).length;
      }
      const token = source.slice(start, offset);
      const test = new RegExp('^(?:' + token + ')$', flags);
      return {test:char => test.test(char)};
    }

    const hasRepeat = branches => branches.some(branch => branch.some(unit => unit.min !== undefined || unit.group && hasRepeat(unit.group)));

    function alternatives() {
      const branches = [[]];
      while (offset < source.length && source[offset] !== ')') {
        if (source[offset] === '|') {
          branches.push([]);
          offset++;
          continue;
        }
        const unit = atom();
        const quantifier = /^(?:([?*+])|\{(\d+)(,(\d*))?\})/.exec(source.slice(offset));
        if (quantifier) {
          if (unit.assertion || unit.group && hasRepeat(unit.group)) invalid();
          const symbol = quantifier[1];
          unit.min = symbol === '+' ? 1 : symbol ? 0 : Number(quantifier[2]);
          unit.max = symbol === '?' ? 1 : symbol || quantifier[3] === ',' ? Infinity
            : quantifier[3] ? Number(quantifier[4]) : unit.min;
          if (unit.min > MAX_REPEAT || unit.max !== Infinity && unit.max > MAX_REPEAT) {
            throw new Error('正则的单次重复上限为 32');
          }
          offset += quantifier[0].length;
          if (source[offset] === '?') offset++; // Greediness does not change a yes/no match.
        }
        branches[branches.length - 1].push(unit);
      }
      return branches;
    }

    let states = 1;
    const done = {done:true};
    function state(properties) {
      if (++states > MAX_STATES) throw new Error('正则表达式过于复杂，请拆成多个匹配条件');
      return properties;
    }
    function link(branches, target) {
      const alternatives = branches.map(branch => {
        let next = target;
        for (let index = branch.length - 1; index >= 0; index--) {
          const unit = branch[index];
          const append = target => unit.group ? link(unit.group, target) : state({...unit, next:target});
          if (unit.min === undefined) {
            next = append(next);
          } else {
            if (unit.max === Infinity) {
              const repeated = state({choices:[next]});
              repeated.choices.push(append(repeated));
              next = repeated;
            } else {
              for (let i = unit.min; i < unit.max; i++) next = state({choices:[next, append(next)]});
            }
            for (let i = 0; i < unit.min; i++) next = append(next);
          }
        }
        return next;
      });
      return alternatives.length === 1 ? alternatives[0] : state({choices:alternatives});
    }

    const start = link(alternatives(), done);
    if (offset !== source.length) invalid();

    return {
      states,
      test(text) {
        // Each state is visited at most once per input character, even for repeated atoms.
        const chars = unicode ? Array.from(text) : text;
        let active = [];
        for (let index = 0; index <= chars.length; index++) {
          active.push(start);
          const seen = new Set();
          const next = [];
          for (const node of active) {
            if (seen.has(node)) continue;
            seen.add(node);
            if (node.done) return true;
            if (node.choices) active.push(...node.choices);
            else if (node.assertion) {
              if (node.assertion(chars, index)) active.push(node.next);
            } else if (index < chars.length && node.test(chars[index])) next.push(node.next);
          }
          active = next;
        }
        return false;
      },
    };
  }

  function createBudget() {
    return {remaining:4000000, operations:256, patterns:new Map()};
  }

  function test(pattern, haystack, caseSensitive, budget) {
    if (budget.operations-- <= 0 || budget.remaining <= 0) return null;
    const cacheKey = (caseSensitive ? '1' : '0') + pattern;
    if (!budget.patterns.has(cacheKey)) {
      let compiled;
      try { compiled = compile(pattern, caseSensitive); }
      catch { compiled = null; }
      budget.patterns.set(cacheKey, compiled);
    }
    const matcher = budget.patterns.get(cacheKey);
    if (!matcher) return null;
    const text = haystack.slice(-MAX_SCAN_CHARS);
    budget.remaining -= matcher.states * (text.length + 1);
    return budget.remaining < 0 ? null : matcher.test(text);
  }

  function escapeRegExp(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }

  function expandMacros(text, vars, escapeForRegex) {
    const raw = String(text == null ? '' : text);
    if (!vars || raw.indexOf('{{') < 0) return raw;
    return raw.replace(/\{\{\s*(char|user)\s*\}\}/gi, function(match, kind) {
      const val = kind.toLowerCase() === 'char' ? vars.char : vars.user;
      if (kind.toLowerCase()==='user' && val==='') return '';
      if (!val) return match;
      return escapeForRegex ? escapeRegExp(val) : String(val);
    });
  }

  function matchLiteral(haystack, key, caseSensitive, matchMode) {
    if (!key || !haystack) return false;
    if (matchMode === 'whole_word') {
      const flags = caseSensitive ? 'u' : 'iu';
      try {
        const re = new RegExp('(?<![\\p{L}\\p{N}_])' + escapeRegExp(key) + '(?![\\p{L}\\p{N}_])', flags);
        return re.test(haystack);
      } catch {
        const re = new RegExp('(^|[^A-Za-z0-9_])' + escapeRegExp(key) + '($|[^A-Za-z0-9_])', caseSensitive ? '' : 'i');
        return re.test(haystack);
      }
    }
    if (caseSensitive) return haystack.indexOf(key) >= 0;
    return haystack.toLowerCase().indexOf(key.toLowerCase()) >= 0;
  }

  // Shared by the live tester and the request builder. Client estimates track
  // the model estimate; older WebViews fall back to code-point counting.
  let segmenter;
  function tokenWeight(text) {
    const str = String(text || '');
    let total = 0;
    const emoji = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u;
    if (emoji.test(str) && typeof Intl.Segmenter === 'function') {
      if (!segmenter) segmenter = new Intl.Segmenter(undefined, {granularity:'grapheme'});
      for (const {segment} of segmenter.segment(str)) {
        if (emoji.test(segment)) total += 2;
        else for (const char of segment) total += /\p{Script=Han}/u.test(char) ? .6 : .3;
      }
    } else {
      for (const char of str) total += emoji.test(char) ? 2 : /\p{Script=Han}/u.test(char) ? .6 : .3;
    }
    return total;
  }

  function estimateTokens(text) {
    return Math.ceil(tokenWeight(text));
  }

  function matchEntry(entry, haystack, budget, matchLiteralFn, vars) {
    if (!haystack) return null;
    const literal = matchLiteralFn || matchLiteral;
    const isRegex = entry.matchMode === 'regex';
    const check = key => {
      const resolved = expandMacros(key, vars, isRegex);
      if (!resolved) return false;
      return isRegex
        ? test(resolved, haystack, entry.caseSensitive, budget)
        : literal(haystack, resolved, entry.caseSensitive, entry.matchMode);
    };
    const matchedKey = (entry.keys || []).find(key => check(key) === true);
    if (!matchedKey) return null;
    const secondary = entry.secondaryKeys || [];
    if (secondary.length) {
      if (entry.secondaryMode === 'and_any' && !secondary.some(key => check(key) === true)) return null;
      if (entry.secondaryMode === 'and_all' && !secondary.every(key => check(key) === true)) return null;
      if (entry.secondaryMode === 'not_any' && secondary.some(key => check(key) !== false)) return null;
      if (entry.secondaryMode === 'not_all' && secondary.every(key => check(key) !== false)) return null;
    }
    return matchedKey;
  }

  const headings = Object.freeze({
    before_char:'# 世界背景设定',
    after_char:'# 世界观与补充设定',
    before_recent:'【当前相关世界设定】',
  });
  function position(entry) {
    return Object.prototype.hasOwnProperty.call(headings,entry.position) ? entry.position : entry.constant ? 'after_char' : 'before_recent';
  }

  function tokenBudget(settings, maxContextTokens) {
    return maxContextTokens > 0 ? Math.min(settings.tokenBudget, Math.floor(maxContextTokens / 4)) : settings.tokenBudget;
  }
  const longConstant = (tokens, cap) => tokens > cap / 3;

  // A log needs entry references and weights, never a chat excerpt, private
  // title, trigger phrase or expanded worldbook content.
  function diagnostics({budget,usedTokens,selected,matched=selected,skippedItems,unmatched},roleId,limit=100) {
    const rows=items=>items.slice(0,limit).map(({book,entry,cost,reason})=>({
      bookId:book.id,id:entry.id,tokens:cost||0,reason:reason||'none'
    }));
    return {roleId,budget,usedTokens,selected:rows(matched),skipped:rows(skippedItems),unmatched:rows(unmatched),
      counts:{selected:matched.length,skipped:skippedItems.length,unmatched:unmatched.length}};
  }

  // Never key by entry.id alone: recovered books may reuse an ID across books.
  // Cache the direct scan, but choose each recursion frontier only after fitting
  // the preceding layer into this particular model's available space.
  function planEntries(books, settings, vars, textForEntry, weight = tokenWeight, currentForEntry) {
    const candidates = [];
    if (settings.enabled !== false) books.forEach((book,bookIdx) => {
      if (book.enabled === false) return;
      (book.entries || []).forEach((entry,entryIdx) => {
        if (entry && entry.enabled !== false && entry.content?.trim()) {
          candidates.push({book,entry,bookIdx,entryIdx});
        }
      });
    });
    candidates.sort((a,b) => Number(!!b.entry.constant)-Number(!!a.entry.constant)
      || (b.entry.order ?? 100)-(a.entry.order ?? 100)
      || a.bookIdx-b.bookIdx || a.entryIdx-b.entryIdx);
    const budget = createBudget(), priorityBudget = createBudget();
    const direct = [];
    const pending = [];
    const inactive = [];
    function hit(item, reason, matchedKey) {
      const renderedContent = expandMacros(item.entry.content,vars,false).trim();
      return {...item,reason,matchedKey,renderedContent,tokens:weight(renderedContent)};
    }
    for (const item of candidates) {
      const entry = item.entry;
      if (entry.constant) {
        direct.push(hit(item,'constant',''));
        continue;
      }
      const text = textForEntry(entry);
      const key = matchEntry(entry,text,budget,matchLiteral,vars);
      if (key) {
        // Secondary/exclusion conditions still use the full scan window. Only
        // rank the primary trigger here, without consuming the original scan.
        const current = currentForEntry ? currentForEntry(entry) : text;
        const now = current === text || matchEntry({...entry,secondaryKeys:[]},current,priorityBudget,matchLiteral,vars);
        direct.push(hit(item,now ? 'keyword' : 'recent',key));
      }
      else if (settings.recursive && !entry.excludeRecursion) pending.push(item);
      else inactive.push(item);
    }

    return cap => {
      const selected = [], skippedItems = [];
      const chargedHeadings = new Set();
      let used = 0;
      function select(layer) {
        const next = [];
        for (const item of layer) {
          const pos = position(item.entry);
          const prefix = chargedHeadings.has(pos) ? '\n\n' : headings[pos]+'\n';
          // Count the text that is actually emitted, including titles and separators.
          const cost = item.tokens + weight(prefix);
          const charged = {...item,cost:Math.round(cost*10)/10};
          if (used + cost > cap + 1e-7) { skippedItems.push(charged); continue; }
          chargedHeadings.add(pos);
          selected.push(charged);
          used += cost;
          if (!item.entry.preventRecursion) next.push(item.renderedContent);
        }
        return next;
      }

      // Preserve the user's order in each tier, and defer bulky constants
      // until after conversational hits. Only fitted entries seed recursion.
      const tiers = [[],[],[],[]];
      for (const item of direct) {
        const tier = item.entry.constant ? (longConstant(item.tokens,cap) ? 3 : 0) : item.reason === 'keyword' ? 1 : 2;
        tiers[tier].push(item);
      }
      let remaining = pending;
      const recursionBudget = {...budget};
      const layers = [[],[]];
      function expand(frontier) {
        for (let depth = 0; depth < layers.length && frontier.length && remaining.length; depth++) {
          layers[depth].push(...frontier);
          const earlier = layers.slice(0,depth+1).flat().join('\n');
          const layer = [], unmatched = [], combined = new Map();
          for (const item of remaining) {
            const text = textForEntry(item.entry);
            if (!combined.has(text)) combined.set(text,[text,earlier].filter(Boolean).join('\n'));
            const key = matchEntry(item.entry,combined.get(text),recursionBudget,matchLiteral,vars);
            if (key) layer.push(hit(item,'recursive',key));
            else unmatched.push(item);
          }
          remaining = unmatched;
          frontier = select(layer);
        }
      }
      expand(select([...tiers[0],...tiers[1],...tiers[2]]));
      // A bulky constant can use leftover space but cannot block a linked
      // conversational hit. It can still trigger its own two levels if it fits.
      if(tiers[3].length)expand(select(tiers[3]));
      return {selected,usedTokens:Math.ceil(Math.round(used*10)/10),skipped:skippedItems.length,skippedItems,unmatched:inactive.concat(remaining),budget:cap};
    };
  }

  // File selection and the write transaction must choose the same rows. Never
  // upload a file merely to preview it, or count a blank row against the limit.
  function preflightImport(data, fallbackName = '导入的世界书') {
    const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    if (!object(data)) throw new Error('JSON 根节点必须是对象');
    const native = data.format === 'pipi-worldbook' && object(data.book);
    const book = native ? data.book : object(data.data?.character_book) ? data.data.character_book
      : object(data.character_book) ? data.character_book : data;
    const rows = Array.isArray(book.entries) ? book.entries : object(book.entries) ? Object.values(book.entries) : null;
    if (!rows) throw new Error('无法识别的世界书 JSON 格式（需包含 entries 或 character_book）');
    // Native regex lists are strict. Tavern also allows slash-delimited keys
    // without a flag, but punctuation in a mixed list stays literal.
    function keys(raw, limit, regex, caseSensitive) {
      const list = typeof raw === 'string' ? raw.split(regex ? /\n/u : /[,，、\n]/u) : raw ?? [];
      const strict = native && regex, label = limit === 20 ? '触发正则' : '辅助正则';
      if (!Array.isArray(list)) {
        if (strict) throw new Error(label + '格式无效');
        return [];
      }
      const seen = new Set(), out = [];
      for (const word of list) {
        if (typeof word !== 'string') {
          if (strict) throw new Error(label + '必须是文字列表');
          continue;
        }
        let key = (regex ? word : word.replace(/\0/g, '').slice(0, 40)).trim();
        if (regex && !native && key.startsWith('/') && key.lastIndexOf('/') > 0) {
          const end = key.lastIndexOf('/') + 1;
          key = key.slice(0, end) + key.slice(end).replace(/g/g, '');
        }
        const id = regex || caseSensitive ? key : key.toLowerCase();
        if (!key || seen.has(id)) continue;
        seen.add(id);
        out.push(key);
        if (!strict && out.length === limit) break;
        if (out.length > limit) throw new Error(label + '最多 ' + limit + ' 个');
      }
      return out;
    }
    function triggers(item) {
      const ext = object(item.extensions) ? item.extensions : {};
      const caseSensitive = Boolean(native ? item.caseSensitive : ext.case_sensitive ?? item.caseSensitive ?? item.case_sensitive);
      const main = native ? item.keys : item.key ?? item.keys;
      const secondary = native ? item.secondaryKeys : item.keysecondary ?? item.secondary_keys;
      let regex = item.matchMode === 'regex', primary, auxiliary;
      if (!native) {
        primary = keys(main, 20, true);
        auxiliary = keys(secondary, 10, true);
        const probes = [...primary, ...auxiliary], flag = item.use_regex ?? item.useRegex ?? ext.use_regex;
        regex = flag === true ? probes.some(k => (k.startsWith('/') && k.lastIndexOf('/') > 0)
          || /[.*+?^{}$()|[\]\\]/.test(k.replace(/\{\{\s*(?:char|user)\s*\}\}/gi, '')))
          : flag == null && probes.length > 0 && probes.every(k => /^\/.+\/[imu]*$/u.test(k));
      }
      if (native || !regex) {
        primary = keys(main, 20, regex, caseSensitive);
        auxiliary = keys(secondary, 10, regex, caseSensitive);
      }
      let secondaryMode = 'none';
      if (native) {
        if (auxiliary.length && ['and_any','not_any','and_all','not_all'].includes(item.secondaryMode)) secondaryMode = item.secondaryMode;
      } else if (auxiliary.length && item.selective !== false) {
        const logic = ext.selectiveLogic ?? item.selectiveLogic ?? item.selective_logic;
        secondaryMode = logic === 3 || logic === 'and_all' ? 'and_all' : logic === 2 || logic === 'not_any' ? 'not_any'
          : logic === 1 || logic === 'not_all' ? 'not_all' : 'and_any';
      }
      if (secondaryMode === 'none') auxiliary = [];
      if (regex) for (const key of [...primary, ...auxiliary]) compile(expandMacros(key, {char:'char',user:'user'}, true), caseSensitive);
      const whole = native ? item.matchMode === 'whole_word' : ext.match_whole_words ?? item.matchWholeWords ?? item.match_whole_words;
      return {keys:primary, secondaryKeys:auxiliary, secondaryMode, caseSensitive, matchMode:regex ? 'regex' : whole ? 'whole_word' : 'contains'};
    }
    const entries = [], skipped = {invalid:0, empty:0, overLimit:0};
    for (let i = 0; i < rows.length; i++) {
      const item = rows[i];
      if (!object(item)) { skipped.invalid++; continue; }
      const value = item.content ?? item.entry ?? '';
      if (typeof value !== 'string') { skipped.invalid++; continue; }
      const content = value.replace(/\0/g, '');
      if (!content.trim()) { skipped.empty++; continue; }
      if (entries.length === 200) { skipped.overLimit++; continue; }
      if (content.length > 20000) throw new Error('第 ' + (i + 1) + ' 条正文超过 20000 字，未导入。请拆分词条后重试。');
      try { entries.push({...item, content, ...triggers(item)}); }
      catch (error) { throw new Error('第 ' + (i + 1) + ' 条：' + error.message); }
    }
    if (!entries.length) throw new Error('文件中没有可导入的有效词条');
    const sourceName = book.name || (!native && (data.name || data.data?.name)) || fallbackName;
    const name = String(sourceName).replace(/\0/g, '').slice(0, 40).trim() || '导入的世界书';
    return {source:native ? 'pipi' : 'sillytavern', name, book, entries, skipped};
  }

  const api = {preflightImport, planEntries, tokenBudget, longConstant, diagnostics, headings, position, compile, createBudget, test, matchEntry, matchLiteral, expandMacros, estimateTokens};
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window === 'object') window.PipiWorldbookPatterns = api;
})();
