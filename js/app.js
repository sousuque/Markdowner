/* UI: document state, editor commands, dialogs, settings and persistence. */
(function () {
  'use strict';

  const { kv, files } = MDPlatform;
  const C = MDCore;
  const $ = (id) => document.getElementById(id);

  const ta = $('editor');
  const previewEl = $('preview');
  const previewPane = $('preview-pane');
  const workspace = $('workspace');
  const popover = $('popover');

  document.querySelectorAll('[data-icon]').forEach((el) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', `icon ${el.className}`.trim());
    svg.innerHTML = MD_ICONS[el.dataset.icon];
    el.replaceWith(svg);
  });

  // --- Toast ---------------------------------------------------------------------------------

  let toastTimer = 0;

  function toast(message, isError) {
    const el = $('toast');
    el.textContent = message;
    el.classList.toggle('error', !!isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 5000 : 2400);
  }

  // --- Settings ------------------------------------------------------------------------------

  const DEFAULTS = { zoom: 100, theme: 'system', highlight: true, hlStyle: 'github', view: 'view' };
  const HL_FILES = {
    github: ['github', 'github-dark'],
    'atom-one': ['atom-one-light', 'atom-one-dark'],
    stackoverflow: ['stackoverflow-light', 'stackoverflow-dark'],
    'tokyo-night': ['tokyo-night-light', 'tokyo-night-dark'],
    a11y: ['a11y-light', 'a11y-dark'],
  };

  function loadSettings() {
    try {
      return { ...DEFAULTS, ...JSON.parse(kv.get('md.settings') || '{}') };
    } catch (e) {
      return { ...DEFAULTS };
    }
  }

  const settings = loadSettings();

  function saveSettings() {
    try {
      kv.set('md.settings', JSON.stringify(settings));
    } catch (e) {
      toast('設定を保存できませんでした', true);
    }
  }

  const isDark = () => document.documentElement.dataset.theme === 'dark';

  function applyTheme() {
    const theme = MDPlatform.resolveTheme(settings.theme);
    document.documentElement.dataset.theme = theme;
    const pair = HL_FILES[settings.hlStyle] || HL_FILES.github;
    $('hljs-theme').href = `vendor/hljs/styles/${pair[theme === 'dark' ? 1 : 0]}.min.css`;
    const surface = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim();
    MDPlatform.setSystemBars(theme === 'dark', surface);
  }

  function applyZoom() {
    document.documentElement.style.setProperty('--zoom', String(settings.zoom / 100));
    $('zoom-value').textContent = `${settings.zoom}%`;
    $('zoom-range').value = settings.zoom;
  }

  function setZoom(value) {
    settings.zoom = Math.min(300, Math.max(50, Math.round(value / 10) * 10));
    applyZoom();
    saveSettings();
  }

  function syncSettingsUi() {
    document.querySelectorAll('[data-theme-pref]').forEach((b) => {
      b.setAttribute('aria-checked', String(b.dataset.themePref === settings.theme));
    });
    $('hl-toggle').checked = settings.highlight;
    $('hl-style').value = settings.hlStyle;
    $('hl-style-field').hidden = !settings.highlight;
    MDRender.render('```js\n// 配色の確認\nconst total = [1, 2, 3].reduce((a, b) => a + b, 0);\nconsole.log(`合計: ${total}`);\n```', $('hl-sample'), { highlight: settings.highlight, dark: isDark() });
  }

  function settingsChanged() {
    saveSettings();
    applyTheme();
    syncSettingsUi();
    renderNow();
  }

  // --- Document state ------------------------------------------------------------------------

  const doc = { name: '無題.md', ref: null, dirty: false, eol: '\n' };

  function updateTitle() {
    $('doc-name').textContent = doc.name;
    $('doc-name').title = doc.name;
    $('dirty-dot').hidden = !doc.dirty;
    document.title = `${doc.dirty ? '● ' : ''}${doc.name} - Markdowner`;
  }

  function setDirty(value) {
    if (doc.dirty !== value) {
      doc.dirty = value;
      updateTitle();
    }
  }

  let draftTimer = 0;
  let draftWarned = false;

  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = 0;
    try {
      kv.set('md.draft', JSON.stringify({
        text: ta.value,
        name: doc.name,
        dirty: doc.dirty,
        eol: doc.eol,
        ref: files.refToJson(doc.ref),
        selStart: ta.selectionStart,
        selEnd: ta.selectionEnd,
        editorTop: ta.scrollTop,
        previewTop: previewPane.scrollTop,
      }));
      draftWarned = false;
    } catch (e) {
      if (!draftWarned) toast('文書が大きいため下書きを保持できません。ファイルに保存してください', true);
      draftWarned = true;
    }
  }

  function scheduleDraft() {
    if (!draftTimer) draftTimer = setTimeout(saveDraft, 400);
  }

  // --- Rendering -----------------------------------------------------------------------------

  let renderTimer = 0;
  let renderedText = null;
  let renderedKey = '';

  function renderNow() {
    clearTimeout(renderTimer);
    renderTimer = 0;
    if (workspace.dataset.view === 'edit') {
      renderedText = null; // rendered on the next switch to a preview
      return;
    }
    const key = `${settings.highlight}|${isDark()}`;
    if (renderedText === ta.value && renderedKey === key) return;
    renderedText = ta.value;
    renderedKey = key;
    const top = previewPane.scrollTop;
    if (ta.value.trim()) {
      MDRender.render(ta.value, previewEl, { highlight: settings.highlight, dark: isDark() });
    } else {
      const hint = document.createElement('p');
      hint.className = 'empty-hint';
      hint.textContent = 'まだ内容がありません。「編集」から書き始めましょう。';
      previewEl.replaceChildren(hint);
    }
    previewPane.scrollTop = top;
  }

  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(renderNow, ta.value.length > 50000 ? 500 : 150);
  }

  function onTextChanged() {
    setDirty(true);
    scheduleRender();
    scheduleDraft();
  }

  // --- Views ---------------------------------------------------------------------------------

  const narrowQuery = window.matchMedia('(max-width: 900px)');

  function effectiveView(view) {
    return view === 'split' && narrowQuery.matches ? 'view' : view;
  }

  function setView(view, opts) {
    settings.view = view;
    const shown = effectiveView(view);
    workspace.dataset.view = shown;
    document.querySelectorAll('.view-switch [data-view]').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.view === shown));
    });
    if (!opts || !opts.silent) saveSettings();
    renderNow();
    if (shown === 'edit' && !(opts && opts.noFocus)) ta.focus({ preventScroll: true });
  }

  // Proportional scroll sync in split view; `scrollLeader` stops the two panes chasing each other.
  let scrollLeader = null;
  let scrollLeaderTimer = 0;

  function syncScroll(from, to) {
    if (workspace.dataset.view !== 'split' || (scrollLeader && scrollLeader !== from)) return;
    scrollLeader = from;
    clearTimeout(scrollLeaderTimer);
    scrollLeaderTimer = setTimeout(() => { scrollLeader = null; }, 120);
    const range = from.scrollHeight - from.clientHeight;
    to.scrollTop = range > 0 ? (from.scrollTop / range) * (to.scrollHeight - to.clientHeight) : 0;
  }

  // --- Editor commands -----------------------------------------------------------------------

  const editorState = () => ({ text: ta.value, start: ta.selectionStart, end: ta.selectionEnd });

  /** Applies a new state through the browser's editing pipeline, so undo keeps working. */
  function commit(next) {
    if (!next) return;
    const { from, to, insert } = C.minimalEdit(ta.value, next.text);
    ta.focus({ preventScroll: true });
    if (from !== to || insert) {
      ta.setSelectionRange(from, to);
      const done = insert
        ? document.execCommand('insertText', false, insert)
        : document.execCommand('delete');
      if (!done || ta.value !== next.text) {
        ta.value = next.text;
        onTextChanged();
      }
    }
    ta.setSelectionRange(next.start, next.end);
  }

  const apply = (fn) => commit(fn(editorState()));
  const selectedText = () => ta.value.slice(ta.selectionStart, ta.selectionEnd);

  /** Dialogs take focus and the textarea's selection doesn't reliably survive, so put it back. */
  function restoreSelection(s) {
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(s.start, s.end);
  }

  const fmt = {
    bold: () => apply(C.bold),
    italic: () => apply(C.italic),
    strike: () => apply(C.strike),
    inlineCode: () => apply(C.inlineCode),
    bullet: () => apply((s) => C.list(s, 'bullet')),
    ordered: () => apply((s) => C.list(s, 'ordered')),
    task: () => apply((s) => C.list(s, 'task')),
    quote: () => apply(C.quote),
    hr: () => apply(C.horizontalRule),
    undo: () => { ta.focus(); document.execCommand('undo'); },
    redo: () => { ta.focus(); document.execCommand('redo'); },
    table: openTableDialog,
    math: openMathDialog,
    link: async () => {
      const s = editorState();
      const r = await formDialog({
        title: 'リンク',
        fields: [
          { name: 'text', label: '表示する文字', value: selectedText() },
          { name: 'url', label: 'URL', type: 'url', placeholder: 'https://', required: true },
        ],
      });
      if (r) commit(C.link(s, r.text, r.url));
      else restoreSelection(s);
    },
    image: async () => {
      const s = editorState();
      const r = await formDialog({
        title: '画像',
        fields: [
          { name: 'url', label: '画像のURL', type: 'url', placeholder: 'https://', required: true },
          { name: 'alt', label: '説明(代替テキスト)', value: selectedText() },
        ],
      });
      if (r) commit(C.image(s, r.alt, r.url));
      else restoreSelection(s);
    },
    codeBlock: async () => {
      const s = editorState();
      const r = await formDialog({
        title: 'コードブロック',
        fields: [{ name: 'lang', label: '言語(省略可)', placeholder: 'python', list: hljs.listLanguages().sort() }],
      });
      if (r) commit(C.codeBlock(s, r.lang.trim()));
      else restoreSelection(s);
    },
    mermaid: () => commit((() => {
      const body = 'flowchart LR\n    A[開始] --> B[終了]';
      const next = C.codeBlock({ ...editorState(), end: ta.selectionStart }, 'mermaid');
      const text = next.text.slice(0, next.start) + body + next.text.slice(next.start);
      return { text, start: next.start, end: next.start + body.length };
    })()),
  };

  // --- Popover -------------------------------------------------------------------------------

  function closePopover() {
    popover.hidden = true;
    popover.replaceChildren();
  }

  /** items: [{label, mark, icon?, run}]. Buttons keep editor focus so the selection and keyboard stay. */
  function openPopover(anchor, items) {
    popover.replaceChildren(...items.map((item) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      if (item.mark !== undefined) {
        const mark = document.createElement('span');
        mark.className = 'mark';
        mark.textContent = item.mark;
        b.append(mark);
      }
      const label = document.createElement('span');
      label.textContent = item.label;
      if (item.style) label.style.cssText = item.style;
      b.append(label);
      b.addEventListener('click', () => {
        closePopover();
        item.run();
      });
      return b;
    }));
    popover.hidden = false;
    const a = anchor.getBoundingClientRect();
    const p = popover.getBoundingClientRect();
    const left = Math.max(8, Math.min(a.left, window.innerWidth - p.width - 8));
    const below = a.bottom + 4;
    const top = below + p.height > window.innerHeight ? Math.max(8, a.top - p.height - 4) : below;
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
  }

  function headingMenu(anchor) {
    const sizes = ['1.3em', '1.2em', '1.1em', '1em', '.95em', '.9em'];
    const items = sizes.map((size, i) => ({
      label: `見出し${i + 1}`,
      mark: '#'.repeat(i + 1),
      style: `font-size:${size};font-weight:700`,
      run: () => apply((s) => C.heading(s, i + 1)),
    }));
    items.push({ label: '本文に戻す', mark: '', run: () => apply((s) => C.heading(s, 0)) });
    openPopover(anchor, items);
  }

  function moreMenu(anchor) {
    openPopover(anchor, [
      { label: '新規作成', run: commands.new },
      { label: '開く', run: commands.open },
      { label: '上書き保存', run: commands.save },
      { label: '名前を付けて保存', run: commands.saveAs },
      { label: '設定', run: commands.settings },
    ]);
  }

  // --- Dialog helpers ------------------------------------------------------------------------

  const dialogWaiters = new Map();

  function settleDialog(dialog) {
    const resolve = dialogWaiters.get(dialog);
    if (resolve) {
      dialogWaiters.delete(dialog);
      resolve(dialog.returnValue);
    }
  }

  // Settles directly: the 'close' event can arrive up to a second later. It remains the path for Esc.
  function closeDialog(dialog, value) {
    dialog.close(value === undefined ? '' : value);
    settleDialog(dialog);
  }

  document.querySelectorAll('dialog').forEach((d) => {
    d.addEventListener('close', () => settleDialog(d));
    d.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) closeDialog(d);
      else if (e.target === d) closeDialog(d); // backdrop
    });
  });

  function waitClose(dialog) {
    return new Promise((resolve) => dialogWaiters.set(dialog, resolve));
  }

  async function formDialog({ title, fields, submit }) {
    const dialog = $('form-dialog');
    $('form-title').textContent = title;
    $('form-submit').textContent = submit || '挿入';
    const inputs = {};
    $('form-fields').replaceChildren(...fields.map((f) => {
      const label = document.createElement('label');
      label.className = 'field';
      const caption = document.createElement('span');
      caption.textContent = f.label;
      const input = document.createElement('input');
      input.type = 'text';
      if (f.type === 'url') input.inputMode = 'url';
      input.value = f.value || '';
      input.placeholder = f.placeholder || '';
      input.required = !!f.required;
      input.autocapitalize = 'off';
      inputs[f.name] = input;
      label.append(caption, input);
      if (f.list) {
        const dl = document.createElement('datalist');
        dl.id = `dl-${f.name}`;
        f.list.forEach((v) => {
          const o = document.createElement('option');
          o.value = v;
          dl.append(o);
        });
        input.setAttribute('list', dl.id);
        label.append(dl);
      }
      return label;
    }));
    dialog.returnValue = '';
    dialog.showModal();
    const first = fields.find((f) => !f.value) || fields[0];
    inputs[first.name].focus();
    inputs[first.name].select();
    if ((await waitClose(dialog)) !== 'ok') return null;
    return Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value]));
  }

  $('form-dialog-form').addEventListener('submit', (e) => {
    e.preventDefault();
    closeDialog($('form-dialog'), 'ok');
  });

  // --- Table dialog --------------------------------------------------------------------------

  const tableState = { rows: [], aligns: [], existing: null };

  function readTableGrid() {
    const grid = $('table-grid');
    grid.querySelectorAll('input').forEach((input) => {
      tableState.rows[Number(input.dataset.r)][Number(input.dataset.c)] = input.value;
    });
    grid.querySelectorAll('select').forEach((sel) => {
      tableState.aligns[Number(sel.dataset.c)] = sel.value;
    });
  }

  function drawTableGrid() {
    const { rows, aligns } = tableState;
    $('table-rows').textContent = rows.length - 1;
    $('table-cols').textContent = aligns.length;
    const grid = $('table-grid');
    grid.replaceChildren();
    const thead = grid.createTHead();
    const alignRow = thead.insertRow();
    aligns.forEach((a, c) => {
      const sel = document.createElement('select');
      sel.dataset.c = c;
      sel.setAttribute('aria-label', `${c + 1}列目の配置`);
      [['', '配置: 既定'], ['left', '左揃え'], ['center', '中央'], ['right', '右揃え']].forEach(([v, t]) => {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = t;
        sel.append(o);
      });
      sel.value = a;
      alignRow.insertCell().append(sel);
    });
    const makeInput = (r, c, value) => {
      const input = document.createElement('input');
      input.dataset.r = r;
      input.dataset.c = c;
      input.value = value;
      input.placeholder = r === 0 ? `見出し${c + 1}` : '';
      input.setAttribute('aria-label', r === 0 ? `${c + 1}列目の見出し` : `${r}行${c + 1}列`);
      return input;
    };
    const head = thead.insertRow();
    rows[0].forEach((v, c) => head.insertCell().append(makeInput(0, c, v)));
    const tbody = grid.createTBody();
    rows.slice(1).forEach((row, i) => {
      const tr = tbody.insertRow();
      row.forEach((v, c) => tr.insertCell().append(makeInput(i + 1, c, v)));
    });
  }

  function stepTable(kind, delta) {
    readTableGrid();
    const { rows, aligns } = tableState;
    if (kind === 'rows') {
      if (delta > 0) rows.push(aligns.map(() => ''));
      else if (rows.length > 2) rows.pop();
    } else if (delta > 0) {
      aligns.push('');
      rows.forEach((r) => r.push(''));
    } else if (aligns.length > 1) {
      aligns.pop();
      rows.forEach((r) => r.pop());
    }
    drawTableGrid();
  }

  async function openTableDialog() {
    const s = editorState();
    const existing = C.parseTableAt(s.text, s.start);
    const delimited = !existing && s.start !== s.end ? C.rowsFromDelimited(selectedText()) : null;
    if (existing) {
      tableState.rows = existing.rows.length > 1 ? existing.rows : [existing.rows[0], existing.aligns.map(() => '')];
      tableState.aligns = existing.aligns;
    } else if (delimited) {
      tableState.rows = delimited.length > 1 ? delimited : [delimited[0], delimited[0].map(() => '')];
      tableState.aligns = delimited[0].map(() => '');
    } else {
      tableState.rows = [['', '', ''], ['', '', ''], ['', '', '']];
      tableState.aligns = ['', '', ''];
    }
    tableState.existing = existing;
    $('table-title').textContent = existing ? 'テーブルを編集' : 'テーブルを挿入';
    $('table-submit').textContent = existing ? '更新' : '挿入';
    drawTableGrid();
    const dialog = $('table-dialog');
    dialog.returnValue = '';
    dialog.showModal();
    $('table-grid').querySelector('input').focus();
    if ((await waitClose(dialog)) !== 'ok') {
      restoreSelection(s);
      return;
    }
    readTableGrid();
    const rows = tableState.rows.map((r, i) => (i === 0 ? r.map((v, c) => v || `見出し${c + 1}`) : r));
    commit(C.insertTable(s, rows, tableState.aligns, tableState.existing));
  }

  $('table-form').addEventListener('submit', (e) => {
    e.preventDefault();
    closeDialog($('table-dialog'), 'ok');
  });
  $('table-dialog').addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (!b) return;
    const [kind, delta] = b.dataset.step.split(':');
    stepTable(kind, Number(delta));
  });

  // --- Math dialog ---------------------------------------------------------------------------

  const MATH_SNIPPETS = [
    ['分数', '\\frac{a}{b}'], ['平方根', '\\sqrt{x}'], ['上付き', 'x^{2}'], ['下付き', 'a_{n}'],
    ['総和', '\\sum_{i=1}^{n} a_i'], ['積分', '\\int_{a}^{b} f(x)\\,dx'], ['極限', '\\lim_{x \\to \\infty}'],
    ['行列', '\\begin{pmatrix}\n  a & b \\\\\n  c & d\n\\end{pmatrix}'],
    ['場合分け', 'f(x) = \\begin{cases}\n  1 & (x > 0) \\\\\n  0 & (x \\le 0)\n\\end{cases}'],
    ['α', '\\alpha'], ['β', '\\beta'], ['θ', '\\theta'], ['π', '\\pi'], ['≤', '\\le'], ['≠', '\\ne'], ['→', '\\to'], ['∞', '\\infty'],
  ];

  let mathMode = 'inline';

  function drawMath() {
    document.querySelectorAll('[data-math-mode]').forEach((b) => {
      b.setAttribute('aria-checked', String(b.dataset.mathMode === mathMode));
    });
    const tex = $('math-input').value.trim();
    $('math-preview').innerHTML = tex ? MDRender.renderKatex(tex, mathMode === 'block') : '';
  }

  function insertAtMathInput(snippet) {
    const input = $('math-input');
    input.focus();
    input.setRangeText(snippet, input.selectionStart, input.selectionEnd, 'end');
    drawMath();
  }

  $('math-chips').append(...MATH_SNIPPETS.map(([label, tex]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = tex;
    b.addEventListener('click', () => insertAtMathInput(tex));
    return b;
  }));
  $('math-input').addEventListener('input', drawMath);
  $('math-mode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-math-mode]');
    if (b) {
      mathMode = b.dataset.mathMode;
      drawMath();
    }
  });

  async function openMathDialog() {
    const s = editorState();
    let tex = selectedText();
    const wrapped = /^\$\$?([\s\S]*?)\$\$?$/.exec(tex.trim());
    if (wrapped) tex = wrapped[1].trim();
    $('math-input').value = tex;
    mathMode = tex.includes('\n') ? 'block' : mathMode;
    drawMath();
    const dialog = $('math-dialog');
    dialog.returnValue = '';
    dialog.showModal();
    $('math-input').focus();
    const ok = (await waitClose(dialog)) === 'ok';
    const value = $('math-input').value.trim();
    if (!ok || !value) restoreSelection(s);
    else commit(mathMode === 'block' ? C.mathBlock(s, value) : C.mathInline(s, value));
  }

  $('math-form').addEventListener('submit', (e) => {
    e.preventDefault();
    closeDialog($('math-dialog'), 'ok');
  });

  // --- Files ---------------------------------------------------------------------------------

  function askUnsaved() {
    const dialog = $('confirm-dialog');
    $('confirm-text').textContent = `「${doc.name}」の変更を保存しますか?`;
    dialog.returnValue = 'cancel';
    dialog.showModal();
    return waitClose(dialog);
  }

  $('confirm-dialog').addEventListener('click', (e) => {
    const b = e.target.closest('[data-answer]');
    if (b) closeDialog($('confirm-dialog'), b.dataset.answer);
  });

  /** True when it's safe to replace the current document. */
  async function confirmLeave() {
    if (!doc.dirty) return true;
    const answer = await askUnsaved();
    if (answer === 'save') return save();
    return answer === 'discard';
  }

  function loadDocument({ text, name, ref, eol, dirty }) {
    ta.value = text;
    ta.setSelectionRange(0, 0);
    ta.scrollTop = 0;
    previewPane.scrollTop = 0;
    doc.name = name;
    doc.ref = ref || null;
    doc.eol = eol || '\n';
    doc.dirty = !!dirty;
    updateTitle();
    renderedText = null;
    renderNow();
    saveDraft();
  }

  function loadOpened(result) {
    const decoded = C.decodeBytes(result.bytes);
    loadDocument({ text: decoded.text, name: result.name, ref: result.ref, eol: decoded.eol });
    if (narrowQuery.matches && settings.view === 'edit') setView('view');
    if (decoded.encoding === 'shift_jis') toast('Shift_JISとして読み込みました。保存時はUTF-8になります');
  }

  const content = () => C.encodeText(ta.value, doc.eol);

  function markSaved(message) {
    setDirty(false);
    saveDraft();
    toast(message);
  }

  async function saveAs() {
    let name = C.ensureMdName(doc.name);
    if (!MDPlatform.isNative && !files.canOverwrite) {
      const r = await formDialog({ title: '名前を付けて保存', submit: 'ダウンロード', fields: [{ name: 'name', label: 'ファイル名', value: name, required: true }] });
      if (!r) return false;
      name = C.ensureMdName(r.name);
    }
    try {
      const r = await files.saveAs(name, content());
      if (!r) return false;
      doc.name = r.name;
      doc.ref = r.ref;
      updateTitle();
      markSaved(files.canOverwrite ? `「${r.name}」に保存しました` : `「${r.name}」をダウンロードしました`);
      return true;
    } catch (e) {
      toast(`保存できませんでした: ${e.message}`, true);
      return false;
    }
  }

  async function save() {
    if (!doc.ref) return saveAs();
    try {
      await files.save(doc.ref, content());
      markSaved(`「${doc.name}」を上書き保存しました`);
      return true;
    } catch (e) {
      // Typically a read-only source (a file shared from another app, or one that was deleted).
      toast(`上書きできませんでした: ${e.message}`, true);
      return saveAs();
    }
  }

  const commands = {
    async new() {
      if (!(await confirmLeave())) return;
      loadDocument({ text: '', name: '無題.md' });
      setView(settings.view === 'split' && !narrowQuery.matches ? 'split' : 'edit');
    },
    async open() {
      if (!(await confirmLeave())) return;
      try {
        const r = await files.open();
        if (r) loadOpened(r);
      } catch (e) {
        toast(`開けませんでした: ${e.message}`, true);
      }
    },
    save,
    saveAs,
    settings() {
      syncSettingsUi();
      $('settings-dialog').showModal();
      $('settings-dialog').focus();
    },
  };

  // --- Wiring --------------------------------------------------------------------------------

  document.addEventListener('click', (e) => {
    const cmd = e.target.closest('[data-cmd]');
    if (cmd) commands[cmd.dataset.cmd]();
    const view = e.target.closest('.view-switch [data-view]');
    if (view) setView(view.dataset.view);
    if (!popover.hidden && !e.target.closest('#popover, #heading-btn, #more-btn')) closePopover();
  });

  const toolbar = $('toolbar');
  // Without this a tap blurs the textarea: the selection looks lost and the keyboard closes.
  toolbar.addEventListener('mousedown', (e) => e.preventDefault());
  popover.addEventListener('mousedown', (e) => e.preventDefault());
  toolbar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fmt]');
    if (b) {
      closePopover();
      fmt[b.dataset.fmt]();
    }
  });
  $('heading-btn').addEventListener('click', (e) => {
    if (popover.hidden) headingMenu(e.currentTarget);
    else closePopover();
  });
  $('more-btn').addEventListener('click', (e) => {
    if (popover.hidden) moreMenu(e.currentTarget);
    else closePopover();
  });

  ta.addEventListener('input', onTextChanged);
  ta.addEventListener('select', scheduleDraft);
  ta.addEventListener('scroll', () => {
    syncScroll(ta, previewPane);
    scheduleDraft();
  }, { passive: true });
  previewPane.addEventListener('scroll', () => {
    syncScroll(previewPane, ta);
    scheduleDraft();
  }, { passive: true });

  ta.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return; // Enter that confirms IME conversion
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const next = C.continueBlock(editorState());
      if (next) {
        e.preventDefault();
        commit(next);
      }
    } else if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      apply((s) => C.indent(s, e.shiftKey));
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePopover();
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    const inEditor = document.activeElement === ta;
    let run = null;
    if (key === 's') run = e.shiftKey ? commands.saveAs : commands.save;
    else if (key === 'o') run = commands.open;
    else if (inEditor && key === 'b') run = fmt.bold;
    else if (inEditor && key === 'i') run = fmt.italic;
    else if (inEditor && key === 'k') run = fmt.link;
    if (run) {
      e.preventDefault();
      run();
    }
  });

  previewEl.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    if (href.startsWith('#')) {
      const id = decodeURIComponent(href.slice(1));
      const target = previewEl.querySelector(`[id="user-content-${CSS.escape(id)}"]`);
      if (target) target.scrollIntoView({ block: 'start' });
    } else if (/^(https?:|mailto:|tel:)/i.test(href)) {
      MDPlatform.openExternal(a.href);
    } else {
      toast('相対パスのリンクは開けません');
    }
  });

  // Settings dialog
  $('zoom-range').addEventListener('input', (e) => setZoom(Number(e.target.value)));
  $('zoom-out').addEventListener('click', () => setZoom(settings.zoom - 10));
  $('zoom-in').addEventListener('click', () => setZoom(settings.zoom + 10));
  $('zoom-reset').addEventListener('click', () => setZoom(100));
  $('theme-group').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-pref]');
    if (b) {
      settings.theme = b.dataset.themePref;
      settingsChanged();
    }
  });
  $('hl-toggle').addEventListener('change', (e) => {
    settings.highlight = e.target.checked;
    settingsChanged();
  });
  $('hl-style').addEventListener('change', (e) => {
    settings.hlStyle = e.target.value;
    settingsChanged();
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (settings.theme === 'system') settingsChanged();
  });
  narrowQuery.addEventListener('change', () => setView(settings.view, { silent: true, noFocus: true }));

  // Keep state when the tab or app goes away; timers can't be relied on after this point.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveDraft();
  });
  window.addEventListener('pagehide', saveDraft);

  // Drag and drop (browser only; a drop can't happen in the Android shell)
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    $('drop-hint').hidden = false;
  });
  window.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('drop-hint').hidden = true;
  });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    $('drop-hint').hidden = true;
    const item = [...e.dataTransfer.items].find((i) => i.kind === 'file');
    if (!item || !files.fromDrop) return;
    const pendingFile = files.fromDrop(item); // must start before the event ends
    if (!(await confirmLeave())) return;
    try {
      const r = await pendingFile;
      if (r) loadOpened(r);
    } catch (err) {
      toast(`開けませんでした: ${err.message}`, true);
    }
  });

  // --- Entry points for the Android shell ----------------------------------------------------

  window.MarkdownerApp = {
    /** Returns true when the back press was consumed. */
    onBack() {
      if (!popover.hidden) {
        closePopover();
        return true;
      }
      const open = document.querySelector('dialog[open]');
      if (open) {
        closeDialog(open, open.id === 'confirm-dialog' ? 'cancel' : '');
        return true;
      }
      if (workspace.dataset.view === 'edit') {
        setView('view');
        return true;
      }
      saveDraft();
      return false;
    },
    flush: saveDraft,
    onSystemThemeChanged() {
      if (settings.theme === 'system') settingsChanged();
    },
    /** A file handed over by another app, or a picker result that outlived a killed process. */
    async onExternalOpen(json) {
      const r = JSON.parse(json);
      if (!(await confirmLeave())) return;
      const bin = atob(r.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      loadOpened({ name: r.name, bytes, ref: { uri: r.uri } });
    },
    async onExternalSaveTarget(json) {
      const r = JSON.parse(json);
      doc.name = r.name;
      doc.ref = { uri: r.uri };
      updateTitle();
      await save();
    },
    toast,
  };

  // --- Startup -------------------------------------------------------------------------------

  async function restore() {
    let draft = null;
    try {
      draft = JSON.parse(kv.get('md.draft') || 'null');
    } catch (e) {
      draft = null;
    }
    if (!draft) {
      ta.value = window.MD_SAMPLE;
      doc.name = 'ようこそ.md';
      updateTitle();
      return;
    }
    ta.value = draft.text || '';
    doc.name = draft.name || '無題.md';
    doc.dirty = !!draft.dirty;
    doc.eol = draft.eol || '\n';
    doc.ref = await files.refFromJson(draft.ref);
    updateTitle();
    if (doc.ref && !doc.dirty) {
      // The file may have changed while the app was closed.
      try {
        const bytes = await files.reread(doc.ref);
        if (bytes) {
          const fresh = C.decodeBytes(bytes);
          ta.value = fresh.text;
          doc.eol = fresh.eol;
        }
      } catch (e) { /* no longer readable: the draft is still good */ }
    }
    const end = ta.value.length;
    ta.setSelectionRange(Math.min(draft.selStart || 0, end), Math.min(draft.selEnd || 0, end));
    return draft;
  }

  async function start() {
    applyTheme();
    applyZoom();
    const draft = await restore();
    setView(settings.view, { silent: true, noFocus: true });
    renderNow();
    if (draft) {
      ta.scrollTop = draft.editorTop || 0;
      previewPane.scrollTop = draft.previewTop || 0;
    }
    if (window.MD_SAMPLE === ta.value && !draft) saveDraft();
    MDPlatform.ready();
  }

  start();
})();
