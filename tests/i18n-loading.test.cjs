const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const dictionary = read('assets/ja.js');
const version = createHash('sha256').update(dictionary).digest('hex').slice(0, 16);
const url = './assets/ja.js?v=' + version;

function fixture(saved) {
  const scripts = [], scans = [], text = { nodeType: 3, nodeValue: '課程預約' };
  const body = {
    nodeType: 1, closest: () => null, matches: () => false,
    contains: node => node.parentElement === body, querySelectorAll: () => []
  };
  text.parentElement = text.parentNode = body;
  let observer, timer;
  const ctx = vm.createContext({
    __JAPANESE_URL__: url,
    window: { alert() {}, confirm() {}, dispatchEvent() {} },
    document: {
      body, documentElement: {}, readyState: 'interactive',
      head: { appendChild: script => scripts.push(script) },
      createElement: () => ({ remove() {} }),
      createTreeWalker(root) {
        scans.push(root);
        let pending = true;
        return { currentNode: text, nextNode() { const first = pending; pending = false; return first; } };
      }
    },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe() { observer = this.callback; }
      disconnect() { observer = null; }
    },
    NodeFilter: { SHOW_TEXT: 4 }, CustomEvent: class {},
    localStorage: { getItem: () => saved, setItem: (_, value) => { saved = value; } },
    setTimeout(fn) { timer = fn; }, clearTimeout() { timer = null; }
  });
  vm.runInContext(read('i18n.js'), ctx);
  return {
    scripts, scans, text, body, i18n: ctx.window.BadmintonI18n,
    observer: () => observer, saved: () => saved, timeout: () => timer(),
    resolve() { vm.runInContext(dictionary, ctx); scripts.at(-1).onload(); }
  };
}

test('the dictionary is versioned independently and absent from the startup bundle', () => {
  const app = read('assets/app.js');
  assert(app.includes(url));
  assert(!app.includes('BadmintonJapanese='));
  assert(!read('index.html').includes('ja.js'));
});

test('Chinese starts without a dictionary download, DOM scan or observer and retains names for later', () => {
  const f = fixture();
  f.i18n.remember({ nickname: '學生預約' });
  assert.equal(f.scripts.length, 0);
  assert.equal(f.scans.length, 0);
  assert(!f.observer());
  f.i18n.setLanguage('ja');
  f.i18n.setLanguage('ja');
  assert.equal(f.scripts.length, 1);
  assert.equal(f.scripts[0].src, url);
  assert.equal(f.i18n.getStatus(), 'loading');
  assert.equal(f.text.nodeValue, '課程預約');
  f.resolve();
  assert.equal(f.text.nodeValue, 'レッスン予約');
  assert.equal(f.i18n.translate('學生預約'), '學生預約');
  assert.equal(f.saved(), 'ja');
});

test('saved Japanese loads automatically, late completion cannot override Chinese, and switching reuses it', () => {
  const f = fixture('ja');
  assert.equal(f.scripts.length, 1);
  f.i18n.setLanguage('zh-TW');
  f.resolve();
  assert.equal(f.saved(), 'zh-TW');
  assert.equal(f.scans.length, 0);
  f.i18n.setLanguage('ja');
  assert.equal(f.text.nodeValue, 'レッスン予約');
  assert.equal(f.scripts.length, 1);
});

for (const cause of ['timeout', 'onerror', 'onload']) {
  test('Japanese retries after ' + cause + ' without a dictionary', () => {
    const f = fixture('zh-TW');
    f.i18n.setLanguage('ja');
    if (cause === 'timeout') f.timeout();
    else f.scripts[0][cause]();
    assert.equal(f.i18n.getStatus(), 'error');
    assert.equal(f.saved(), 'zh-TW');
    assert.equal(f.i18n.getLanguage(), 'zh-TW');
    f.i18n.setLanguage('ja');
    f.resolve();
    assert.equal(f.scripts.length, 2);
    assert.equal(f.i18n.getLanguage(), 'ja');
  });
}

test('Japanese processes only changed nodes and restores the latest source when disabled', () => {
  const f = fixture('ja');
  f.resolve();
  const label = { title: '課程預約' };
  const element = {
    nodeType: 1, parentElement: f.body, closest: () => null,
    getAttribute: key => label[key] ?? null, setAttribute: (key, value) => { label[key] = value; }
  };
  const added = { ...f.text, nodeValue: '課程預約' };
  const detached = { nodeType: 3, nodeValue: '課程預約' };
  f.text.nodeValue = '教練管理後台';
  f.observer()([
    { type: 'characterData', target: f.text },
    { type: 'attributes', target: element },
    { type: 'childList', addedNodes: [added, detached] }
  ]);
  assert.equal(f.text.nodeValue, 'コーチ管理画面');
  assert.equal(label.title, 'レッスン予約');
  assert.equal(added.nodeValue, 'レッスン予約');
  assert.equal(detached.nodeValue, '課程預約');
  assert.equal(f.scans.length, 1);
  f.body.querySelectorAll = () => [element];
  f.i18n.setLanguage('zh-TW');
  assert.equal(f.text.nodeValue, '教練管理後台');
  assert.equal(label.title, '課程預約');
  assert(!f.observer());
});
