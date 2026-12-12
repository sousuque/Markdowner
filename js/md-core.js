/*
 * DOM-free text logic: formatting operations on {text, start, end}, table parsing/building
 * and file decoding. Loaded as a classic script (so index.html works from file://) and by Node tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MDCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Everything a line can start with before its actual content.
  const LINE_PREFIX = /^[ \t]*(?:(?:>[ \t]?)|(?:[-*+][ \t]+(?:\[[ xX]\][ \t]+)?)|(?:\d+[.)][ \t]+)|(?:#{1,6}[ \t]+))*/;
  const HEADING = /^ {0,3}(#{1,6})[ \t]+/;
  const LIST_ITEM = /^([ \t]*)(?:[-*+][ \t]+\[[ xX]\][ \t]+|[-*+][ \t]+|\d+[.)][ \t]+)/;

  /** Lines touched by the selection; a selection ending right after a newline excludes the next line. */
  function lineRange(text, start, end) {
    const from = text.lastIndexOf('\n', start - 1) + 1;
    const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
    const nl = text.indexOf('\n', last);
    return { from, to: nl === -1 ? text.length : nl };
  }

  function replace(s, from, to, insert, selStart, selEnd) {
    return {
      text: s.text.slice(0, from) + insert + s.text.slice(to),
      start: selStart,
      end: selEnd === undefined ? selStart : selEnd,
    };
  }

  /** Selection without surrounding whitespace: `** bold **` would not render as bold. */
  function trimmed(s) {
    let { start, end } = s;
    while (start < end && /\s/.test(s.text[start])) start++;
    while (end > start && /\s/.test(s.text[end - 1])) end--;
    return { text: s.text, start, end };
  }

  function starRun(str, fromEnd) {
    const m = (fromEnd ? /\*+$/ : /^\*+/).exec(str);
    return m ? m[0].length : 0;
  }

  // `*` runs need counting: inside `***x***` both bold (2) and italic (1) are active.
  const starActive = (n, run) => (n === 2 ? run >= 2 : run === 1 || run >= 3);

  function splitLine(line) {
    const head = LINE_PREFIX.exec(line)[0];
    const body = line.slice(head.length).trimEnd();
    return { head, body, tail: line.slice(head.length + body.length) };
  }

  function toggleStarsOnLine(line, n) {
    const { head, body, tail } = splitLine(line);
    if (!body) return line;
    const run = Math.min(starRun(body, false), starRun(body, true));
    if (body.length > run * 2 - 1 && starActive(n, run)) return head + body.slice(n, body.length - n) + tail;
    const mark = '*'.repeat(n);
    return head + mark + body + mark + tail;
  }

  function toggleMarkOnLine(line, mark) {
    const { head, body, tail } = splitLine(line);
    if (!body) return line;
    if (body.length >= mark.length * 2 && body.startsWith(mark) && body.endsWith(mark)) {
      return head + body.slice(mark.length, body.length - mark.length) + tail;
    }
    return head + mark + body + mark + tail;
  }

  function mapSelectedLines(s, fn) {
    const { from, to } = lineRange(s.text, s.start, s.end);
    const out = s.text.slice(from, to).split('\n').map(fn).join('\n');
    return replace(s, from, to, out, from, from + out.length);
  }

  function emphasis(s0, n, placeholder) {
    const s = trimmed(s0);
    const mark = '*'.repeat(n);
    const { text, start, end } = s;
    if (start === end) {
      const run = Math.min(starRun(text.slice(0, start), true), starRun(text.slice(end), false));
      if (run > 0 && starActive(n, run)) return replace(s, start - n, end + n, '', start - n);
      return replace(s, start, end, mark + placeholder + mark, start + n, start + n + placeholder.length);
    }
    const sel = text.slice(start, end);
    if (sel.includes('\n')) return mapSelectedLines(s, (l) => toggleStarsOnLine(l, n));

    const innerRun = Math.min(starRun(sel, false), starRun(sel, true));
    if (sel.length > innerRun * 2 - 1 && starActive(n, innerRun)) {
      const inner = sel.slice(n, sel.length - n);
      return replace(s, start, end, inner, start, start + inner.length);
    }
    const outerRun = Math.min(starRun(text.slice(0, start), true), starRun(text.slice(end), false));
    if (starActive(n, outerRun)) return replace(s, start - n, end + n, sel, start - n, end - n);
    return replace(s, start, end, mark + sel + mark, start + n, end + n);
  }

  function wrapToggle(s0, mark, placeholder) {
    const s = trimmed(s0);
    const { text, start, end } = s;
    const len = mark.length;
    if (start === end) {
      if (text.slice(Math.max(0, start - len), start) === mark && text.slice(end, end + len) === mark) {
        return replace(s, start - len, end + len, '', start - len);
      }
      return replace(s, start, end, mark + placeholder + mark, start + len, start + len + placeholder.length);
    }
    const sel = text.slice(start, end);
    if (sel.includes('\n')) return mapSelectedLines(s, (l) => toggleMarkOnLine(l, mark));
    if (sel.length >= len * 2 && sel.startsWith(mark) && sel.endsWith(mark)) {
      const inner = sel.slice(len, sel.length - len);
      return replace(s, start, end, inner, start, start + inner.length);
    }
    if (text.slice(Math.max(0, start - len), start) === mark && text.slice(end, end + len) === mark) {
      return replace(s, start - len, end + len, sel, start - len, end - len);
    }
    return replace(s, start, end, mark + sel + mark, start + len, end + len);
  }

  const bold = (s) => emphasis(s, 2, '太字');
  const italic = (s) => emphasis(s, 1, '斜体');
  const strike = (s) => wrapToggle(s, '~~', '取り消し線');

  function inlineCode(s0) {
    const s = trimmed(s0);
    const sel = s.text.slice(s.start, s.end);
    if (sel.includes('\n')) return codeBlock(s0, '');
    if (sel.includes('`') && !/^`.*`$/.test(sel)) {
      const wrapped = '`` ' + sel + ' ``';
      return replace(s, s.start, s.end, wrapped, s.start + 3, s.start + 3 + sel.length);
    }
    return wrapToggle(s, '`', 'コード');
  }

  /** Rewrites each selected non-blank line, keeping the selection on the same words when on one line. */
  function rewriteLines(s, rewrite, placeholder) {
    const { from, to } = lineRange(s.text, s.start, s.end);
    const lines = s.text.slice(from, to).split('\n');
    if (lines.every((l) => !l.trim())) {
      const prefix = rewrite('', true);
      const ph = prefix ? placeholder || '' : '';
      return replace(s, from, to, prefix + ph, from + prefix.length, from + prefix.length + ph.length);
    }
    const joined = lines.map((l) => (l.trim() ? rewrite(l, false) : l)).join('\n');
    if (lines.length > 1) return replace(s, from, to, joined, from, from + joined.length);

    const delta = joined.length - lines[0].length;
    const limit = from + joined.length;
    const head = from + LINE_PREFIX.exec(joined)[0].length;
    const start = Math.min(Math.max(s.start + delta, head), limit);
    const end = s.start === s.end ? start : Math.min(Math.max(s.end + delta, start), limit);
    return replace(s, from, to, joined, start, end);
  }

  function selectedLines(s) {
    const { from, to } = lineRange(s.text, s.start, s.end);
    return s.text.slice(from, to).split('\n').filter((l) => l.trim());
  }

  /** level 0 clears the heading. Applying the level a line already has clears it too. */
  function heading(s, level) {
    const lines = selectedLines(s);
    const allSame = level > 0 && lines.length > 0 && lines.every((l) => {
      const m = HEADING.exec(l);
      return m && m[1].length === level;
    });
    const next = allSame || level === 0 ? '' : `${'#'.repeat(level)} `;
    return rewriteLines(s, (line) => next + line.replace(HEADING, ''), '見出し');
  }

  const LIST_KINDS = {
    bullet: { test: /^[ \t]*[-*+][ \t]+(?!\[[ xX]\][ \t])/, make: () => '- ' },
    ordered: { test: /^[ \t]*\d+[.)][ \t]+/, make: (i) => `${i + 1}. ` },
    task: { test: /^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]+/, make: () => '- [ ] ' },
  };

  function list(s, kind) {
    const spec = LIST_KINDS[kind];
    const lines = selectedLines(s);
    const remove = lines.length > 0 && lines.every((l) => spec.test.test(l));
    let n = 0;
    return rewriteLines(s, (line, blank) => {
      if (blank) return spec.make(0);
      const m = LIST_ITEM.exec(line);
      const lead = m ? m[1] : /^[ \t]*/.exec(line)[0];
      const rest = line.slice(m ? m[0].length : lead.length);
      return remove ? lead + rest : lead + spec.make(n++) + rest;
    });
  }

  function quote(s) {
    const lines = selectedLines(s);
    const remove = lines.length > 0 && lines.every((l) => /^ {0,3}>/.test(l));
    return rewriteLines(s, (line, blank) => {
      if (blank) return '> ';
      return remove ? line.replace(/^ {0,3}>[ \t]?/, '') : `> ${line}`;
    });
  }

  /** Inserts a block with blank lines around it; selects [selFrom, selTo) inside the block. */
  function insertBlock(s, block, selFrom, selTo) {
    const before = s.text.slice(0, s.start);
    const after = s.text.slice(s.end);
    let lead = '';
    if (before && !before.endsWith('\n\n')) lead = before.endsWith('\n') ? '\n' : '\n\n';
    let trail = '';
    if (!after) trail = '\n';
    else if (!after.startsWith('\n\n')) trail = after.startsWith('\n') ? '\n' : '\n\n';
    const base = s.start + lead.length;
    const start = base + (selFrom === undefined ? block.length + trail.length : selFrom);
    const end = selFrom === undefined ? start : base + selTo;
    return replace(s, s.start, s.end, lead + block + trail, start, end);
  }

  function codeBlock(s, lang) {
    const { from, to } = s.start === s.end ? { from: s.start, to: s.end } : lineRange(s.text, s.start, s.end);
    const body = s.text.slice(from, to);
    const longest = (body.match(/`{3,}/g) || []).reduce((n, r) => Math.max(n, r.length), 2);
    const fence = '`'.repeat(longest + 1);
    const head = `${fence}${lang || ''}\n`;
    return insertBlock({ text: s.text, start: from, end: to }, `${head}${body}\n${fence}`, head.length, head.length + body.length);
  }

  const horizontalRule = (s) => insertBlock(s, '---');

  function insertInline(s, str) {
    const caret = s.start + str.length;
    return replace(s, s.start, s.end, str, caret);
  }

  const cleanUrl = (url) => url.trim().replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
  const cleanLabel = (t) => t.replace(/\r?\n/g, ' ').replace(/([[\]])/g, '\\$1');

  const link = (s, label, url) => insertInline(s, `[${cleanLabel(label || url)}](${cleanUrl(url)})`);
  const image = (s, alt, url) => insertInline(s, `![${cleanLabel(alt)}](${cleanUrl(url)})`);
  const mathInline = (s, tex) => insertInline(s, `$${tex.replace(/\s*\n\s*/g, ' ').trim()}$`);
  const mathBlock = (s, tex) => insertBlock(s, `$$\n${tex.trim()}\n$$`);

  // --- Tables ---------------------------------------------------------------------------------

  function splitRow(line) {
    let body = line.trim();
    if (body.startsWith('|')) body = body.slice(1);
    const cells = [];
    let cur = '';
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c === '\\' && body[i + 1] === '|') {
        cur += '|';
        i++;
      } else if (c === '|') {
        cells.push(cur);
        cur = '';
      } else {
        cur += c;
      }
    }
    if (cur.trim()) cells.push(cur);
    return cells.map((c) => c.trim());
  }

  const DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

  function parseAlign(cell) {
    const l = cell.startsWith(':');
    const r = cell.endsWith(':');
    if (l && r) return 'center';
    if (r) return 'right';
    return l ? 'left' : '';
  }

  /** The table containing `pos`, or null. Returns its text range and cell contents. */
  function parseTableAt(text, pos) {
    const lines = text.split('\n');
    let offset = 0;
    let idx = 0;
    for (; idx < lines.length; idx++) {
      if (pos <= offset + lines[idx].length) break;
      offset += lines[idx].length + 1;
    }
    if (idx >= lines.length || !lines[idx].includes('|')) return null;
    let top = idx;
    while (top > 0 && lines[top - 1].includes('|')) top--;
    let bottom = idx;
    while (bottom < lines.length - 1 && lines[bottom + 1].includes('|')) bottom++;
    if (bottom <= top || !DELIMITER.test(lines[top + 1])) return null;
    const header = splitRow(lines[top]);
    const aligns = splitRow(lines[top + 1]).map(parseAlign);
    if (header.length !== aligns.length) return null;
    const rows = [header];
    for (let i = top + 2; i <= bottom; i++) {
      const row = splitRow(lines[i]).slice(0, header.length);
      while (row.length < header.length) row.push('');
      rows.push(row);
    }
    let from = 0;
    for (let i = 0; i < top; i++) from += lines[i].length + 1;
    let to = from;
    for (let i = top; i <= bottom; i++) to += lines[i].length + 1;
    return { from, to: to - 1, rows, aligns };
  }

  const escapeCell = (c) => c.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');

  function buildTable(rows, aligns) {
    const fmt = (r) => `| ${r.map((c) => escapeCell(c) || ' ').join(' | ')} |`;
    const delim = { left: ':---', center: ':---:', right: '---:', '': '---' };
    const head = `| ${aligns.map((a) => delim[a || '']).join(' | ')} |`;
    return [fmt(rows[0]), head, ...rows.slice(1).map(fmt)].join('\n');
  }

  /** Tab or comma separated selection → rows, so pasted spreadsheet data can become a table. */
  function rowsFromDelimited(str) {
    const lines = str.replace(/\s+$/, '').split('\n');
    let sep = null;
    if (lines.some((l) => l.includes('\t'))) sep = '\t';
    else if (lines.every((l) => l.includes(','))) sep = ',';
    if (!sep) return null;
    const rows = lines.map((l) => l.split(sep).map((c) => c.trim()));
    const width = Math.max(...rows.map((r) => r.length));
    rows.forEach((r) => {
      while (r.length < width) r.push('');
    });
    return rows;
  }

  function insertTable(s, rows, aligns, existing) {
    const md = buildTable(rows, aligns);
    if (existing) return replace(s, existing.from, existing.to, md, existing.from + md.length);
    return insertBlock(s, md);
  }

  // --- Typing helpers -------------------------------------------------------------------------

  /** Enter inside a list or quote: continue it, or end it when the current item is empty. */
  function continueBlock(s) {
    if (s.start !== s.end) return null;
    const from = s.text.lastIndexOf('\n', s.start - 1) + 1;
    const nl = s.text.indexOf('\n', s.start);
    const to = nl === -1 ? s.text.length : nl;
    const line = s.text.slice(from, to);
    const m = /^([ \t]*)(?:([-*+])([ \t]+)(\[[ xX]\][ \t]+)?|(\d+)([.)])([ \t]+)|(>)([ \t]?))/.exec(line);
    if (!m || s.start < from + m[0].length) return null;
    if (!line.slice(m[0].length).trim()) return replace(s, from, to, '', from);
    let next;
    if (m[2]) next = m[1] + m[2] + m[3] + (m[4] ? '[ ] ' : '');
    else if (m[5]) next = `${m[1]}${Number(m[5]) + 1}${m[6]}${m[7]}`;
    else next = `${m[1]}>${m[9] || ' '}`;
    const insert = `\n${next}`;
    return replace(s, s.start, s.end, insert, s.start + insert.length);
  }

  function indent(s, outdent) {
    const multi = s.text.slice(s.start, s.end).includes('\n');
    const { from, to } = lineRange(s.text, s.start, s.end);
    const line = s.text.slice(from, to);
    if (!multi && !outdent && !LIST_ITEM.test(line)) return replace(s, s.start, s.end, '  ', s.start + 2);
    const out = line.split('\n').map((l) => (outdent ? l.replace(/^( {1,2}|\t)/, '') : `  ${l}`)).join('\n');
    if (multi) return replace(s, from, to, out, from, from + out.length);
    const delta = out.length - line.length;
    return replace(s, from, to, out, Math.max(from, s.start + delta), Math.max(from, s.end + delta));
  }

  /** Smallest replacement turning `a` into `b`, so the browser's undo history stays meaningful. */
  function minimalEdit(a, b) {
    let p = 0;
    const max = Math.min(a.length, b.length);
    while (p < max && a[p] === b[p]) p++;
    let q = 0;
    while (q < max - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
    return { from: p, to: a.length - q, insert: b.slice(p, b.length - q) };
  }

  // --- Files ----------------------------------------------------------------------------------

  /** UTF-8 (with or without BOM), UTF-16 by BOM, otherwise Shift_JIS. Line endings become \n. */
  function decodeBytes(bytes) {
    let encoding = 'utf-8';
    if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
    let text;
    if (encoding !== 'utf-8') {
      text = new TextDecoder(encoding).decode(bytes);
    } else {
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch (e) {
        encoding = 'shift_jis';
        text = new TextDecoder('shift_jis').decode(bytes);
      }
    }
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const crlf = (text.match(/\r\n/g) || []).length;
    const lf = (text.match(/\n/g) || []).length - crlf;
    return { text: text.replace(/\r\n?/g, '\n'), encoding, eol: crlf > lf ? '\r\n' : '\n' };
  }

  const encodeText = (text, eol) => (eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text);

  function ensureMdName(name) {
    const clean = (name || '').trim().replace(/[\\/:*?"<>|]/g, '_') || '無題';
    return /\.[A-Za-z0-9]{1,10}$/.test(clean) ? clean : `${clean}.md`;
  }

  return {
    bold, italic, strike, inlineCode, heading, list, quote, codeBlock, horizontalRule, link, image,
    mathInline, mathBlock, parseTableAt, buildTable, rowsFromDelimited, insertTable, continueBlock,
    indent, minimalEdit, decodeBytes, encodeText, ensureMdName,
  };
});
