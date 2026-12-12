/*
 * Everything that differs between the browser and the Android shell: key-value storage and
 * file access. Loaded first (in <head>) so the theme is applied before anything paints.
 */
(function () {
  'use strict';

  const native = window.MarkdownerNative || null;

  // --- Key-value storage ---------------------------------------------------------------------

  const kv = native
    ? {
      get: (k) => {
        const v = native.kvGet(k);
        return v === null || v === undefined ? null : v;
      },
      set: (k, v) => native.kvSet(k, v),
      remove: (k) => native.kvRemove(k),
    }
    : {
      get: (k) => {
        try {
          return localStorage.getItem(k);
        } catch (e) {
          return null;
        }
      },
      set: (k, v) => localStorage.setItem(k, v),
      remove: (k) => {
        try {
          localStorage.removeItem(k);
        } catch (e) { /* storage unavailable: nothing to remove */ }
      },
    };

  // --- Android bridge ------------------------------------------------------------------------

  let seq = 0;
  const pending = new Map();

  function callNative(action, payload) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      native.request(id, action, JSON.stringify(payload || {}));
    });
  }

  window.__mdNativeResult = function (id, json) {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    const r = JSON.parse(json);
    if (r.ok) p.resolve(r);
    else if (r.cancelled) p.resolve(null);
    else p.reject(new Error(r.error || '操作に失敗しました'));
  };

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  const nativeFiles = {
    canOverwrite: true,
    async open() {
      const r = await callNative('open');
      return r && { name: r.name, bytes: base64ToBytes(r.base64), ref: { uri: r.uri } };
    },
    async reread(ref) {
      const r = await callNative('read', { uri: ref.uri });
      return r && base64ToBytes(r.base64);
    },
    async save(ref, content) {
      await callNative('save', { uri: ref.uri, text: content });
      return ref;
    },
    async saveAs(name, content) {
      const r = await callNative('saveAs', { name, text: content });
      return r && { name: r.name, ref: { uri: r.uri } };
    },
    refToJson: (ref) => ref,
    async refFromJson(json) {
      return json && json.uri ? json : null;
    },
  };

  // --- Browser files -------------------------------------------------------------------------

  const hasPicker = typeof window.showOpenFilePicker === 'function';
  const pickerTypes = [{
    description: 'Markdown',
    accept: { 'text/markdown': ['.md', '.markdown', '.mdown', '.mkd'], 'text/plain': ['.txt'] },
  }];

  // FileSystemFileHandle can only be persisted through IndexedDB.
  function idb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('markdowner', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('handles');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbDo(mode, fn) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('handles', mode);
      const req = fn(tx.objectStore('handles'));
      tx.oncomplete = () => {
        db.close();
        resolve(req.result);
      };
      tx.onerror = () => reject(tx.error);
    });
  }

  const rememberHandle = (handle) => idbDo('readwrite', (s) => s.put(handle, 'current')).catch(() => {});

  function pickWithInput() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain';
      input.addEventListener('change', () => resolve(input.files[0] || null));
      input.addEventListener('cancel', () => resolve(null));
      input.click();
    });
  }

  function download(name, content) {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  const isAbort = (e) => e && e.name === 'AbortError';

  async function fromHandle(handle) {
    const file = await handle.getFile();
    await rememberHandle(handle);
    return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), ref: handle };
  }

  const browserFiles = {
    canOverwrite: hasPicker,
    async open() {
      if (!hasPicker) {
        const file = await pickWithInput();
        return file && { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), ref: null };
      }
      try {
        const [handle] = await window.showOpenFilePicker({ types: pickerTypes });
        return await fromHandle(handle);
      } catch (e) {
        if (isAbort(e)) return null;
        throw e;
      }
    },
    async reread() {
      return null;
    },
    async save(handle, content) {
      const opts = { mode: 'readwrite' };
      if ((await handle.queryPermission(opts)) !== 'granted' && (await handle.requestPermission(opts)) !== 'granted') {
        throw new Error('ファイルへの書き込みが許可されませんでした');
      }
      const w = await handle.createWritable();
      await w.write(content);
      await w.close();
      return handle;
    },
    async saveAs(name, content) {
      if (!hasPicker) {
        download(name, content);
        return { name, ref: null };
      }
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: name, types: pickerTypes });
        const w = await handle.createWritable();
        await w.write(content);
        await w.close();
        await rememberHandle(handle);
        return { name: handle.name, ref: handle };
      } catch (e) {
        if (isAbort(e)) return null;
        throw e;
      }
    },
    /** Files dropped on the window carry a handle when the browser supports it. */
    async fromDrop(item) {
      const handlePromise = item.getAsFileSystemHandle ? item.getAsFileSystemHandle() : null;
      const file = item.getAsFile();
      const handle = handlePromise ? await handlePromise : null;
      if (handle && handle.kind === 'file') return fromHandle(handle);
      return file && { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), ref: null };
    },
    refToJson: (ref) => (ref ? { handle: true } : null),
    async refFromJson(json) {
      if (!json || !json.handle || !hasPicker) return null;
      try {
        return (await idbDo('readonly', (s) => s.get('current'))) || null;
      } catch (e) {
        return null;
      }
    },
  };

  // --- Theme bootstrap -----------------------------------------------------------------------

  const systemDark = () => {
    if (native) return native.isSystemDark();
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  };

  function resolveTheme(pref) {
    if (pref === 'light' || pref === 'dark') return pref;
    return systemDark() ? 'dark' : 'light';
  }

  try {
    const saved = JSON.parse(kv.get('md.settings') || '{}');
    document.documentElement.dataset.theme = resolveTheme(saved.theme);
  } catch (e) {
    document.documentElement.dataset.theme = resolveTheme('system');
  }

  window.MDPlatform = {
    isNative: !!native,
    kv,
    files: native ? nativeFiles : browserFiles,
    resolveTheme,
    setSystemBars(dark, color) {
      if (native) native.setSystemBars(dark, color);
    },
    openExternal(url) {
      if (native) native.openExternal(url);
      else window.open(url, '_blank', 'noopener,noreferrer');
    },
    exit() {
      if (native) native.exit();
    },
    ready() {
      if (native) native.appReady();
    },
  };
})();
