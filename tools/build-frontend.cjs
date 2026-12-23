const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const esbuild = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const sharp = require('sharp');

process.chdir(path.join(__dirname, '..'));
const check = process.argv.includes('--check');

const versionOf = data => createHash('sha256').update(data).digest('hex').slice(0, 16);

function emitAsset(file, data) {
  if (check) {
    if (!fs.readFileSync(file).equals(data)) throw new Error('Outdated ' + file + '. Run npm run build.');
  } else {
    fs.writeFileSync(file, data);
  }
  console.log(file, data.length, 'bytes');
}

async function build() {
  // Keep the dictionary out of the initial bundle, but invalidate its URL on every translation change.
  const ja = await esbuild.transform(fs.readFileSync('ja.js', 'utf8'), {
    target: 'es2019', charset: 'ascii', minify: true
  });
  const jaURL = './assets/ja.js?v=' + versionOf(ja.code);
  emitAsset('assets/ja.js', Buffer.from(ja.code));
  const js = await esbuild.build({
    entryPoints: ['script.js'], bundle: true, write: false, minify: true,
    loader: { '.js': 'jsx' }, target: 'es2019', charset: 'ascii',
    define: { 'process.env.NODE_ENV': '"production"', __JAPANESE_URL__: JSON.stringify(jaURL) }, legalComments: 'eof'
  });
  const styles = await postcss([tailwind({ content: ['./index.html', './script.js'] })])
    .process('@tailwind base; @tailwind components; @tailwind utilities;', { from: undefined });
  const css = await esbuild.transform(styles.css, { loader: 'css', minify: true, target: 'safari13' });
  const icon = await sharp('ll.png').resize(48, 48).png().toBuffer();
  const assets = {
    'app.js': js.outputFiles[0].contents,
    'app.css': Buffer.from(css.code),
    'favicon.png': icon
  };
  let html = fs.readFileSync('index.html', 'utf8');
  for (const [name, data] of Object.entries(assets)) {
    const file = 'assets/' + name;
    const version = versionOf(data);
    const url = './' + file + '?v=' + version;
    const ref = new RegExp('\\./assets/' + name.replace('.', '\\.') + '(?:\\?v=[a-f0-9]+)?(?=")');
    if (!ref.test(html)) throw new Error('Missing index.html reference to ' + file);
    if (check && !html.includes('"' + url + '"')) throw new Error('Outdated URL for ' + file + '. Run npm run build.');
    emitAsset(file, data);
    if (!check) html = html.replace(ref, url);
  }
  if (!check) fs.writeFileSync('index.html', html);
}
build().catch(error => { console.error(error); process.exitCode = 1; });
