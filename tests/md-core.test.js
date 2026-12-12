const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../web/js/md-core.js');

// In test strings «…» marks the selection and ¦ marks a collapsed caret.
function S(str) {
  const caret = str.indexOf('¦');
  if (caret >= 0) return { text: str.replace('¦', ''), start: caret, end: caret };
  const a = str.indexOf('«');
  const b = str.indexOf('»') - 1;
  return { text: str.replace('«', '').replace('»', ''), start: a, end: b };
}
function show(s) {
  if (s.start === s.end) return `${s.text.slice(0, s.start)}¦${s.text.slice(s.start)}`;
  return `${s.text.slice(0, s.start)}«${s.text.slice(s.start, s.end)}»${s.text.slice(s.end)}`;
}
const eq = (fn, input, expected) => assert.equal(show(fn(S(input))), expected);

test('bold wraps, unwraps from either side of the markers', () => {
  eq(C.bold, 'a «word» b', 'a **«word»** b');
  eq(C.bold, 'a **«word»** b', 'a «word» b');
  eq(C.bold, 'a «**word**» b', 'a «word» b');
});
test('bold moves whitespace outside the markers', () => {
  eq(C.bold, 'a« word »b', 'a **«word»** b');
});
test('bold with caret inserts a selected placeholder and undoes on empty pair', () => {
  eq(C.bold, 'x¦y', 'x**«太字»**y');
  eq(C.bold, 'x**¦**y', 'x¦y');
});
test('italic and bold combine and separate', () => {
  eq(C.italic, '**«word»**', '***«word»***');
  eq(C.italic, '***«word»***', '**«word»**');
  eq(C.bold, '***«word»***', '*«word»*');
  eq(C.italic, '*«word»*', '«word»');
  eq(C.bold, '*«word»*', '***«word»***');
});
test('bold on several lines skips blanks and list prefixes', () => {
  eq(C.bold, '«- one\n\n- two»', '«- **one**\n\n- **two**»');
  eq(C.bold, '«- **one**\n- **two**»', '«- one\n- two»');
});
test('strike toggles', () => {
  eq(C.strike, '«a»', '~~«a»~~');
  eq(C.strike, '~~«a»~~', '«a»');
});
test('inline code escapes backticks and multi-line becomes a block', () => {
  eq(C.inlineCode, '«a»', '`«a»`');
  eq(C.inlineCode, '`«a»`', '«a»');
  eq(C.inlineCode, '«a`b»', '`` «a`b» ``');
  assert.equal(C.inlineCode(S('«a\nb»')).text, '```\na\nb\n```\n');
});
test('heading: set, change, toggle off, keep selection on the words', () => {
  eq((s) => C.heading(s, 2), 'foo «bar» baz', '## foo «bar» baz');
  eq((s) => C.heading(s, 3), '## foo «bar» baz', '### foo «bar» baz');
  eq((s) => C.heading(s, 2), '## foo «bar» baz', 'foo «bar» baz');
  eq((s) => C.heading(s, 0), '### foo¦', 'foo¦');
  eq((s) => C.heading(s, 1), '¦', '# «見出し»');
  eq((s) => C.heading(s, 0), '¦', '¦');
});
test('heading applies per selected line, leaving other lines alone', () => {
  eq((s) => C.heading(s, 1), 'x\n«a\n\nb»\ny', 'x\n«# a\n\n# b»\ny');
});
test('selection ending at line start excludes the next line', () => {
  eq((s) => C.heading(s, 1), '«a\n»b', '# «a»\nb');
});
test('lists: toggle, convert, number, keep indent', () => {
  eq((s) => C.list(s, 'bullet'), '«a\nb»', '«- a\n- b»');
  eq((s) => C.list(s, 'bullet'), '«- a\n- b»', '«a\nb»');
  eq((s) => C.list(s, 'ordered'), '«- a\n- b»', '«1. a\n2. b»');
  eq((s) => C.list(s, 'task'), '  «a»', '  - [ ] «a»');
  eq((s) => C.list(s, 'bullet'), '- [ ] «a»', '- «a»');
  eq((s) => C.list(s, 'bullet'), '¦', '- ¦');
});
test('quote toggles', () => {
  eq(C.quote, '«a\nb»', '«> a\n> b»');
  eq(C.quote, '«> a\n> b»', '«a\nb»');
});
test('code block adds blank lines and a longer fence when needed', () => {
  const r = C.codeBlock(S('x\n«a»\ny'), 'js');
  assert.equal(r.text, 'x\n\n```js\na\n```\n\ny');
  assert.equal(r.text.slice(r.start, r.end), 'a');
  assert.ok(C.codeBlock(S('«```\nz\n```»'), '').text.startsWith('````\n'));
  eq((s) => C.codeBlock(s, ''), '¦', '```\n¦\n```\n');
});
test('horizontal rule spacing', () => {
  assert.equal(C.horizontalRule(S('a¦')).text, 'a\n\n---\n');
  assert.equal(C.horizontalRule(S('a\n\n¦\n\nb')).text, 'a\n\n---\n\nb');
});
test('link and image escape label and url', () => {
  assert.equal(C.link(S('«x»'), 'a]b', 'http://e.com/a b(c)').text, '[a\\]b](http://e.com/a%20b%28c%29)');
  assert.equal(C.image(S('¦'), 'alt', 'http://e.com/i.png').text, '![alt](http://e.com/i.png)');
});
test('math', () => {
  assert.equal(C.mathInline(S('a¦b'), 'x^2').text, 'a$x^2$b');
  assert.equal(C.mathBlock(S('¦'), 'x^2').text, '$$\nx^2\n$$\n');
});
test('table round trip with alignment and escaped pipe', () => {
  const md = C.buildTable([['a', 'b|c'], ['1', '']], ['left', 'right']);
  assert.equal(md, '| a | b\\|c |\n| :--- | ---: |\n| 1 |   |');
  const src = `intro\n\n${md}\n\nend`;
  const t = C.parseTableAt(src, 12);
  assert.deepEqual(t.rows, [['a', 'b|c'], ['1', '']]);
  assert.deepEqual(t.aligns, ['left', 'right']);
  assert.equal(src.slice(t.from, t.to), md);
});
test('table parse rejects non-tables and pads short rows', () => {
  assert.equal(C.parseTableAt('a | b\nnot a table', 1), null);
  assert.equal(C.parseTableAt('plain', 1), null);
  assert.deepEqual(C.parseTableAt('a|b\n-|-\n1|', 0).rows, [['a', 'b'], ['1', '']]);
});
test('editing an existing table replaces it in place', () => {
  const src = 'x\n\n| a |\n| --- |\n\ny';
  const t = C.parseTableAt(src, 4);
  const r = C.insertTable({ text: src, start: 4, end: 4 }, [['z'], ['1']], [''], t);
  assert.equal(r.text, 'x\n\n| z |\n| --- |\n| 1 |\n\ny');
});
test('delimited selection becomes rows', () => {
  assert.deepEqual(C.rowsFromDelimited('a\tb\n1'), [['a', 'b'], ['1', '']]);
  assert.deepEqual(C.rowsFromDelimited('a,b\n1,2'), [['a', 'b'], ['1', '2']]);
  assert.equal(C.rowsFromDelimited('just text'), null);
});
test('enter continues lists and ends empty items', () => {
  eq(C.continueBlock, '- a¦', '- a\n- ¦');
  eq(C.continueBlock, '9. a¦', '9. a\n10. ¦');
  eq(C.continueBlock, '  - [x] a¦', '  - [x] a\n  - [ ] ¦');
  eq(C.continueBlock, '> a¦', '> a\n> ¦');
  eq(C.continueBlock, 'x\n- ¦', 'x\n¦');
  assert.equal(C.continueBlock(S('plain¦')), null);
  assert.equal(C.continueBlock(S('-¦ a')), null);
});
test('tab indents lists and inserts spaces elsewhere', () => {
  eq((s) => C.indent(s, false), '- a¦', '  - a¦');
  eq((s) => C.indent(s, true), '  - a¦', '- a¦');
  eq((s) => C.indent(s, false), 'a¦b', 'a  ¦b');
  eq((s) => C.indent(s, false), '«a\nb»', '«  a\n  b»');
});
test('minimalEdit reproduces the target', () => {
  for (const [a, b] of [['abc', 'abXc'], ['aaa', 'aa'], ['', 'x'], ['x', ''], ['same', 'same'], ['abab', 'ab']]) {
    const e = C.minimalEdit(a, b);
    assert.equal(a.slice(0, e.from) + e.insert + a.slice(e.to), b);
  }
});
test('decodeBytes handles UTF-8, BOM, CRLF, Shift_JIS', () => {
  const u = new TextEncoder().encode('あ\r\nい\r\n');
  assert.deepEqual(C.decodeBytes(u), { text: 'あ\nい\n', encoding: 'utf-8', eol: '\r\n' });
  assert.equal(C.decodeBytes(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])).text, 'a');
  const sjis = new Uint8Array([0x82, 0xa0, 0x0a]); // あ\n
  assert.deepEqual(C.decodeBytes(sjis), { text: 'あ\n', encoding: 'shift_jis', eol: '\n' });
  assert.equal(C.encodeText('a\nb', '\r\n'), 'a\r\nb');
});
test('ensureMdName', () => {
  assert.equal(C.ensureMdName('メモ'), 'メモ.md');
  assert.equal(C.ensureMdName('a.txt'), 'a.txt');
  assert.equal(C.ensureMdName(' a/b '), 'a_b.md');
  assert.equal(C.ensureMdName(''), '無題.md');
});
