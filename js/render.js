/*
 * Markdown → DOM. Order matters: marked emits placeholders for math and diagrams, DOMPurify cleans
 * the HTML, and only then are KaTeX, highlight.js and Mermaid run on the sanitized nodes. Their own
 * output therefore never has to survive the sanitizer.
 */
(function () {
  'use strict';

  const enc = encodeURIComponent; // attributes hold arbitrary source such as `A-->B`
  const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const mathBlockHtml = (tex) => `<div class="math-block" data-tex="${enc(tex)}"></div>\n`;
  const mathInlineHtml = (tex, display) => `<span class="math-inline" data-tex="${enc(tex)}"${display ? ' data-display="1"' : ''}></span>`;

  const mathExtensions = [
    {
      name: 'mathBlock',
      level: 'block',
      start(src) {
        const m = /^ {0,3}(?:\$\$|\\\[)/m.exec(src);
        return m ? m.index : undefined;
      },
      tokenizer(src) {
        const m = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/.exec(src)
          || /^ {0,3}\\\[([\s\S]+?)\\\][ \t]*(?:\n+|$)/.exec(src);
        if (m) return { type: 'mathBlock', raw: m[0], text: m[1].trim() };
        return undefined;
      },
      renderer: (t) => mathBlockHtml(t.text),
    },
    {
      name: 'mathInline',
      level: 'inline',
      start(src) {
        const i = src.search(/\$|\\\(/);
        return i < 0 ? undefined : i;
      },
      tokenizer(src) {
        let m = /^\$\$(?![\s$])((?:\\[\s\S]|[^\\$])+?)\$\$/.exec(src);
        if (m) return { type: 'mathInline', raw: m[0], text: m[1], display: true };
        m = /^\\\(([\s\S]+?)\\\)/.exec(src);
        if (m) return { type: 'mathInline', raw: m[0], text: m[1].trim(), display: false };
        // Same rule as pandoc, so prices like "$5 and $10" stay plain text.
        m = /^\$(?![\s$])((?:\\[\s\S]|[^\\$\n])+?)(?<!\s)\$(?![0-9])/.exec(src);
        if (m) return { type: 'mathInline', raw: m[0], text: m[1], display: false };
        return undefined;
      },
      renderer: (t) => mathInlineHtml(t.text, t.display),
    },
  ];

  let slugCounts = new Map();

  function slugify(html) {
    const base = html.replace(/<[^>]*>/g, '').toLowerCase().trim()
      .replace(/\s+/g, '-')
      .replace(/[^\p{L}\p{N}\p{M}_-]/gu, '');
    const n = slugCounts.get(base) || 0;
    slugCounts.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  }

  const md = new marked.Marked({ gfm: true });
  md.use(markedFootnote({ description: '脚注', backRefLabel: '本文に戻る', footnoteDivider: true }));
  md.use({
    extensions: mathExtensions,
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        return `<h${depth} id="${escapeHtml(slugify(html))}">${html}</h${depth}>\n`;
      },
      code({ text, lang }) {
        const language = (lang || '').trim().split(/\s+/)[0].toLowerCase();
        if (language === 'math') return mathBlockHtml(text);
        if (language === 'mermaid') return `<div class="mermaid-block" data-src="${enc(text)}"></div>\n`;
        const cls = language ? ` class="language-${escapeHtml(language)}"` : '';
        return `<pre><code${cls}>${escapeHtml(text)}\n</code></pre>\n`;
      },
    },
  });

  const FRONT_MATTER = /^---\r?\n(?=[\w-]+:)([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

  const PURIFY = {
    RETURN_DOM_FRAGMENT: true,
    SANITIZE_NAMED_PROPS: true, // prefixes ids, so a heading can't collide with the app's own
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'option', 'link', 'meta', 'base'],
  };

  const katexCache = new Map();

  function renderKatex(tex, display) {
    const key = (display ? 'D' : 'I') + tex;
    let html = katexCache.get(key);
    if (html === undefined) {
      html = katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false });
      if (katexCache.size > 2000) katexCache.clear();
      katexCache.set(key, html);
    }
    return html;
  }

  function applyMath(root) {
    root.querySelectorAll('[data-tex]').forEach((el) => {
      const tex = decodeURIComponent(el.dataset.tex);
      const display = el.classList.contains('math-block') || el.dataset.display === '1';
      el.innerHTML = renderKatex(tex, display);
      el.removeAttribute('data-tex');
    });
  }

  function applyHighlight(root, enabled) {
    if (!enabled) return;
    root.querySelectorAll('pre > code[class*="language-"]').forEach((el) => {
      const lang = /language-([^\s]+)/.exec(el.className)[1];
      if (!hljs.getLanguage(lang)) return;
      el.innerHTML = hljs.highlight(el.textContent, { language: lang, ignoreIllegals: true }).value;
      el.classList.add('hljs');
    });
  }

  // --- Mermaid (5 MB, so only loaded when a document uses it) ---------------------------------

  let mermaidReady = null;
  let mermaidTheme = null;
  let mermaidSeq = 0;
  const mermaidCache = new Map();

  function loadMermaid() {
    if (!mermaidReady) {
      mermaidReady = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'vendor/mermaid.min.js';
        s.onload = () => resolve(window.mermaid);
        s.onerror = () => {
          mermaidReady = null;
          reject(new Error('Mermaidを読み込めませんでした'));
        };
        document.head.append(s);
      });
    }
    return mermaidReady;
  }

  function showDiagramError(el, src, message) {
    const box = document.createElement('div');
    box.className = 'render-error';
    box.textContent = `図を描画できません: ${message}`;
    const pre = document.createElement('pre');
    pre.textContent = src;
    el.replaceChildren(box, pre);
  }

  function placeCached(root, dark) {
    const waiting = [];
    root.querySelectorAll('.mermaid-block').forEach((el) => {
      const src = decodeURIComponent(el.dataset.src);
      const svg = mermaidCache.get(`${dark}|${src}`);
      if (svg) {
        el.innerHTML = svg;
      } else {
        el.classList.add('loading');
        waiting.push({ el, src });
      }
    });
    return waiting;
  }

  async function renderDiagrams(waiting, dark, isCurrent) {
    if (!waiting.length) return;
    let mermaid;
    try {
      mermaid = await loadMermaid();
    } catch (e) {
      waiting.forEach(({ el, src }) => showDiagramError(el, src, e.message));
      return;
    }
    const theme = dark ? 'dark' : 'default';
    if (theme !== mermaidTheme) {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme });
      mermaidTheme = theme;
    }
    for (const { el, src } of waiting) {
      if (!isCurrent()) return;
      const id = `mmd-${++mermaidSeq}`;
      try {
        const { svg } = await mermaid.render(id, src);
        if (mermaidCache.size > 100) mermaidCache.clear();
        mermaidCache.set(`${dark}|${src}`, svg);
        el.classList.remove('loading');
        el.innerHTML = svg;
      } catch (e) {
        el.classList.remove('loading');
        showDiagramError(el, src, String(e.message || e).split('\n')[0]);
        const stray = document.getElementById(`d${id}`);
        if (stray) stray.remove();
      }
    }
  }

  let renderSeq = 0;

  /** Replaces target's content with `source` rendered. opts: {highlight, dark}. */
  function render(source, target, opts) {
    const seq = ++renderSeq;
    slugCounts = new Map();
    let body = source;
    let front = '';
    const fm = FRONT_MATTER.exec(source);
    if (fm) {
      body = source.slice(fm[0].length);
      front = `<details class="front-matter"><summary>メタデータ</summary><pre><code class="language-yaml">${escapeHtml(fm[1])}</code></pre></details>\n`;
    }
    const fragment = DOMPurify.sanitize(front + md.parse(body), PURIFY);
    applyMath(fragment);
    applyHighlight(fragment, opts.highlight);
    const waiting = placeCached(fragment, opts.dark);
    target.replaceChildren(fragment);
    renderDiagrams(waiting, opts.dark, () => seq === renderSeq);
  }

  window.MDRender = { render, renderKatex };
})();
