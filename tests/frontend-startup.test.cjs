const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const source = fs.readFileSync(path.join(root, 'script.js'), 'utf8');

test('the static page displays a status and loads built assets without runtime compilers', () => {
  assert.doesNotMatch(html, /text\/babel|unpkg\.com|cdn\.tailwindcss\.com|ll\.png/);
  assert.match(html, /id="root"><div role="status"/);
  assert.match(html, /<script defer src="\.\/assets\/app\.js\?v=/);
  assert.match(html, /rel="stylesheet" href="\.\/assets\/app\.css\?v=/);
  assert.match(html, /rel="preload" as="script" id="liff-sdk"/);
  assert(fs.statSync(path.join(root, 'assets/favicon.png')).size < 20000);
});

function fixture() {
  const scripts = [], window = {};
  const url = html.match(/id="liff-sdk" href="([^"]+)"/)[1];
  let timer;
  const ctx = {
    window,
    document: {
      head: { appendChild: script => scripts.push(script) },
      createElement: () => ({ remove() { this.removed = true; } }),
      getElementById: id => id === 'liff-sdk' ? { href: url } : null
    },
    setTimeout: fn => { timer = fn; },
    clearTimeout: () => { timer = undefined; }
  };
  const load = vm.runInNewContext(source.slice(source.indexOf('const loadLiff ='), source.indexOf('const App =')) + '\nloadLiff', ctx);
  return { scripts, window, url, load, timeout: () => timer() };
}

for (const failure of ['error', 'timeout', 'missing SDK']) {
  test('LIFF can retry after ' + failure + ' and reuses a ready SDK', async () => {
    const f = fixture();
    const first = f.load();
    assert.equal(f.scripts[0].src, f.url);
    if (failure === 'timeout') f.timeout();
    else if (failure === 'error') f.scripts[0].onerror();
    else f.scripts[0].onload();
    await assert.rejects(first, /LINE/);
    assert.equal(f.scripts[0].removed, true);
    const retry = f.load();
    f.window.liff = { init() {} };
    f.scripts[1].onload();
    await retry;
    await f.load();
    assert.equal(f.scripts.length, 2);
  });
}
