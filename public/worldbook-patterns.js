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
    if (!vars || (!vars.char && !vars.user) || raw.indexOf('{{') < 0) return raw;
    return raw.replace(/\{\{\s*(char|user)\s*\}\}/gi, function(match, kind) {
      const val = kind.toLowerCase() === 'char' ? vars.char : vars.user;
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

  // Never key by entry.id alone: recovered books may reuse an ID across books.
  // Cache the direct scan, but choose each recursion frontier only after fitting
  // the preceding layer into this particular model's available space.
  function planEntries(books, settings, vars, textForEntry, weight = tokenWeight) {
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
    const budget = createBudget();
    const direct = [];
    const pending = [];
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
      const key = matchEntry(entry,textForEntry(entry),budget,matchLiteral,vars);
      if (key) direct.push(hit(item,'keyword',key));
      else if (settings.recursive && !entry.excludeRecursion) pending.push(item);
    }

    return cap => {
      const selected = [];
      const chargedHeadings = new Set();
      let used = 0, skipped = 0;
      function select(layer) {
        const next = [];
        for (const item of layer) {
          const pos = position(item.entry);
          const prefix = chargedHeadings.has(pos) ? '\n\n' : headings[pos]+'\n';
          // Count the text that is actually emitted, including titles and separators.
          const cost = item.tokens + weight(prefix);
          if (used + cost > cap + 1e-7) { skipped++; continue; }
          chargedHeadings.add(pos);
          selected.push(item);
          used += cost;
          if (!item.entry.preventRecursion) next.push(item.renderedContent);
        }
        return next;
      }

      let frontier = select(direct);
      let remaining = pending;
      const recursionBudget = {...budget};
      let earlier = '';
      for (let depth = 0; depth < 2 && frontier.length && remaining.length; depth++) {
        earlier = [earlier,...frontier].filter(Boolean).join('\n');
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
      return {selected,usedTokens:Math.ceil(Math.round(used*10)/10),skipped,budget:cap};
    };
  }

  const api = {planEntries, headings, position, compile, createBudget, test, matchEntry, matchLiteral, expandMacros, estimateTokens};
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window === 'object') window.PipiWorldbookPatterns = api;
})();
