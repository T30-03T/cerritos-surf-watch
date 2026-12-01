import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = [];
async function walk(directory) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (['.git', 'node_modules'].includes(item.name)) continue;
    const path = resolve(directory, item.name);
    if (item.isDirectory()) await walk(path);
    else if (item.isFile()) files.push(path);
  }
}
await walk(root);
const sources = new Map();
for (const path of files) {
  if (['.js', '.mjs', '.html', '.css', '.json', '.webmanifest'].includes(extname(path))) {
    sources.set(path, await readFile(path, 'utf8'));
  }
}

const checkedAssets = new Set();
async function localAsset(reference, sourcePath) {
  if (!reference || /^(?:#|[a-z][a-z\d+.-]*:|\/\/)/i.test(reference)) return;
  assert.ok(!reference.startsWith('/'), `Use relative asset paths for GitHub Pages: ${reference}`);
  const name = decodeURIComponent(reference.split(/[?#]/)[0]);
  if (!name) return;
  const target = resolve(dirname(sourcePath), name);
  const within = relative(root, target);
  assert.ok(within !== '..' && !within.startsWith('..' + sep), `Asset escapes repository: ${reference}`);
  try { assert.ok((await stat(target)).isFile(), `Asset is not a file: ${reference}`); }
  catch (error) { throw new Error(`Missing asset ${reference} referenced by ${relative(root, sourcePath)}: ${error.message}`); }
  checkedAssets.add(target);
}

let scripts = 0;
for (const [path, text] of sources) {
  const extension = extname(path);
  if (['.js', '.mjs'].includes(extension)) {
    const check = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
    assert.equal(check.status, 0, `Syntax error in ${relative(root, path)}\n${check.stderr || check.error || ''}`);
    scripts++;
    // Resolve literal module imports and bundled data referenced with import.meta.url.
    for (const match of text.matchAll(/\b(?:import|export)\s+(?:[^'";]*?\s+from\s*)?['"]([^'"]+)['"]/g)) {
      if (match[1].startsWith('.')) await localAsset(match[1], path);
    }
    for (const match of text.matchAll(/new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g)) {
      // Test/utility references can intentionally point at directories.
      if (!match[1].endsWith('/')) await localAsset(match[1], path);
    }
  }
  if (extension === '.html') {
    for (const match of text.matchAll(/\b(?:src|href)\s*=\s*['"]([^'"]+)['"]/g)) await localAsset(match[1], path);
    const ids = [...text.matchAll(/\bid\s*=\s*['"]([^'"]+)['"]/g)].map(match => match[1]);
    assert.equal(new Set(ids).size, ids.length, `Duplicate element ID in ${relative(root, path)}`);
    for (const match of text.matchAll(/\bhref\s*=\s*['"]#([^'"]+)['"]/g)) assert.ok(ids.includes(match[1]), `Missing anchor #${match[1]}`);
  }
  if (extension === '.css') {
    for (const match of text.matchAll(/url\(\s*['"]?([^'"\s)]+)['"]?\s*\)/g)) await localAsset(match[1], path);
  }
  if (['.json', '.webmanifest'].includes(extension)) JSON.parse(text);
}

const manifestPath = resolve(root, 'manifest.webmanifest');
const manifest = JSON.parse(sources.get(manifestPath));
for (const icon of manifest.icons) await localAsset(icon.src, manifestPath);
assert.equal(manifest.scope, './');
assert.equal(manifest.start_url, './');
assert.equal(manifest.id, './');
const swPath = resolve(root, 'sw.js');
const sw = sources.get(swPath);
const shell = sw.match(/const SHELL = \[([\s\S]*?)\]\.map/);
assert.ok(shell, 'Could not inspect the service-worker shell list');
for (const match of shell[1].matchAll(/['"]([^'"]+)['"]/g)) await localAsset(match[1], swPath);
const appVersion = sources.get(resolve(root, 'index.html')).match(/<meta\s+name="app-version"\s+content="([^"]+)"/)?.[1];
const workerVersion = sw.match(/const VERSION = '([^']+)'/)?.[1];
const pkg = JSON.parse(sources.get(resolve(root, 'package.json')));
assert.ok(appVersion, 'Missing HTML app-version');
assert.equal(workerVersion, appVersion, 'Worker and HTML versions differ');
assert.equal(pkg.version, appVersion, 'Package and HTML versions differ');
assert.equal(Object.keys(pkg.dependencies || {}).length, 0, 'The deployed app must remain dependency-free');
console.log(`Checked ${scripts} JavaScript files, ${checkedAssets.size} local asset references, JSON, anchors and release version ${appVersion}.`);
