const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const sharp = require('sharp');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
const code = source.slice(source.indexOf('        const BRAND_BANNER_ASSET ='), source.indexOf('        const BrandBanner ='));
const asset = source.match(/const BRAND_BANNER_ASSET = '([^']+)'/)[1];
const encoded = fs.readFileSync(path.join(root, asset));

function fixture(fetcher) {
  const calls = [], blobs = [];
  const context = {
    Blob,
    fetch: async url => {
      calls.push(url);
      return fetcher ? fetcher() : { ok: true, arrayBuffer: async () => Uint8Array.from(encoded).buffer };
    },
    URL: { createObjectURL: blob => { blobs.push(blob); return 'blob:banner-test'; } }
  };
  vm.createContext(context);
  vm.runInContext(code + '\nthis.load = loadBrandBanner;', context);
  return { load: context.load, calls, blobs };
}

test('encoded banner preserves the original PNG pixels while direct PNG is removed', async () => {
  const f = fixture();
  assert.equal(await f.load(), 'blob:banner-test');
  assert.equal(f.blobs[0].type, 'image/webp');
  const restored = Buffer.from(await f.blobs[0].arrayBuffer());
  const { data, info } = await sharp(restored).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 2048); assert.equal(info.height, 768);
  // RGB digest of the original 2048 x 768 PNG, independent of file format.
  assert.equal(crypto.createHash('sha256').update(data).digest('hex'), 'c67540ea31717da1435f91af0bd507fd451f0a758f8aefc939bbcb8fce1fe490');
  assert(encoded.length < 1600000);
  assert(!encoded.subarray(0, 8).equals(restored.subarray(0, 8)));
  assert(!fs.existsSync(path.join(root, 'jj.png')));
  assert(!source.includes('jj.png'));
});

test('concurrent banners and later views share one download and one Blob URL', async () => {
  const f = fixture(), first = f.load(), second = f.load();
  assert.equal(first, second);
  await first; await f.load();
  assert.deepEqual(f.calls, [asset]); assert.equal(f.blobs.length, 1);
});

test('failed downloads can retry without caching a rejected promise', async () => {
  let ok = false;
  const f = fixture(() => ({ ok, arrayBuffer: async () => Uint8Array.from(encoded).buffer }));
  await assert.rejects(f.load(), /unavailable/); assert.equal(f.blobs.length, 0);
  ok = true; assert.equal(await f.load(), 'blob:banner-test'); assert.equal(f.calls.length, 2);
});

test('corrupted resources never become an image Blob and allow a later retry', async () => {
  const f = fixture(() => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }));
  for (let i = 0; i < 2; i++) await assert.rejects(f.load(), /Invalid/);
  assert.equal(f.calls.length, 2); assert.equal(f.blobs.length, 0);
});
