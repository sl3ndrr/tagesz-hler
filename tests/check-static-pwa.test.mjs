import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { preparePages } from '../scripts/prepare-pages.mjs';

const projectRoot = resolve(import.meta.dirname, '..');
const checker = resolve(projectRoot, 'scripts/check-static-pwa.mjs');

function fixture(t, { git = false } = {}) {
  const temporary = mkdtempSync(resolve(projectRoot, '.test-pwa-check-'));
  t.after(() => rmSync(temporary, { recursive: true, force: true }));
  const directory = resolve(temporary, '_site');
  preparePages(projectRoot, directory);
  if (!git) return directory;
  const workerPath = resolve(directory, 'sw.js');
  writeFileSync(workerPath, readFileSync(workerPath, 'utf8').replace("  './index.html',", "  './index.html',\n  './removed-fixture.txt',"));
  writeFileSync(resolve(directory, 'removed-fixture.txt'), 'only reachable through the old shell');
  execFileSync('git', ['init', '--quiet'], { cwd: directory });
  execFileSync('git', ['config', 'user.email', 'tests@example.invalid'], { cwd: directory });
  execFileSync('git', ['config', 'user.name', 'PWA-Prüftest'], { cwd: directory });
  execFileSync('git', ['add', '.'], { cwd: directory });
  execFileSync('git', ['commit', '--quiet', '-m', 'Basis'], { cwd: directory });
  return directory;
}

function run(directory, env = {}) {
  return spawnSync(process.execPath, [checker, directory], {
    encoding: 'utf8',
    env: { ...process.env, PWA_BASE_SHA: '', ...env }
  });
}

test('akzeptiert das tatsächlich vorbereitete Pages-Artefakt', t => {
  const directory = fixture(t);
  const result = run(directory);
  assert.equal(result.status, 0, result.stderr);
});

test('erkennt einen JavaScript-Syntaxfehler', t => {
  const directory = fixture(t);
  writeFileSync(resolve(directory, 'theme.js'), 'const = ;\n');
  const result = run(directory);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /JavaScript-Syntaxfehler in theme\.js/);
});

test('erkennt ein fehlendes App-Shell-Asset', t => {
  const directory = fixture(t);
  rmSync(resolve(directory, 'app.js'));
  const result = run(directory);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Erforderliche Datei fehlt: app\.js/);
});

test('erkennt den fehlenden Manifest-Screenshot im sonst vollständigen Pages-Artefakt', t => {
  const directory = fixture(t);
  const manifest = JSON.parse(readFileSync(resolve(directory, 'manifest.webmanifest'), 'utf8'));
  rmSync(resolve(directory, manifest.screenshots[0].src));
  const result = run(directory);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /screenshots\/[^\s]+\.png \(aus manifest\.webmanifest\)/);
  assert.match(result.stderr, /screenshots\/[^\s]+\.png \(aus sw\.js APP_SHELL\)/);
});

test('erkennt eine unveränderte CACHE_VERSION nach App-Shell-Änderung', t => {
  const directory = fixture(t, { git: true });
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: directory, encoding: 'utf8' }).trim();
  writeFileSync(resolve(directory, 'theme.js'), '/* synthetische Änderung */\n' + readFileSync(resolve(directory, 'theme.js')));
  const result = run(directory, { PWA_BASE_SHA: base });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /CACHE_VERSION wurde nicht erhöht/);
});

test('prüft .nojekyll und transitive Modul- und CSS-Ressourcen des Artefakts', t => {
  const directory = fixture(t);
  rmSync(resolve(directory, '.nojekyll'));
  const worker = resolve(directory, 'sw.js');
  writeFileSync(worker, readFileSync(worker, 'utf8')
    .replace(/^  '\.\/app\/calendar\.mjs',\r?\n/m, '')
    .replace(/^  '\.\/css\/fonts\.css',\r?\n/m, ''));
  const result = run(directory);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Erforderliche Datei fehlt: \.nojekyll/);
  assert.match(result.stderr, /Lokale Datei fehlt in APP_SHELL: app\/calendar\.mjs \(aus app\/icalendar\.mjs\)/);
  assert.match(result.stderr, /Lokale Datei fehlt in APP_SHELL: css\/fonts\.css \(aus styles\.css\)/);
  const fonts = resolve(directory, 'css/fonts.css');
  assert.match(readFileSync(fonts, 'utf8'), /\.\.\/fonts\//);
});

for (const change of ['worker', 'remove', 'change-removed']) {
  test(`fordert numerisch höhere CACHE_VERSION (${change})`, t => {
    const directory = fixture(t, { git: true });
    const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: directory, encoding: 'utf8' }).trim();
    const path = resolve(directory, 'sw.js');
    const source = readFileSync(path, 'utf8');
    const version = Number(source.match(/CACHE_VERSION = 'v(\d+)'/)[1]);
    const file = './removed-fixture.txt';
    const changedSource = change === 'worker' ? source + '\n/* Update */\n'
      : source.replace(`  '${file}',\n`, '').replace(`  '${file}',\r\n`, '');
    if (change === 'remove') rmSync(resolve(directory, file));
    if (change === 'change-removed') writeFileSync(resolve(directory, file), 'changed');
    for (const next of [version, version - 1, version + 1]) {
      writeFileSync(path, changedSource.replace(/CACHE_VERSION = 'v\d+'/, `CACHE_VERSION = 'v${next}'`));
      const result = run(directory, { PWA_BASE_SHA: base });
      if (next > version) assert.equal(result.status, 0, result.stderr);
      else if (next <= version) assert.match(result.stderr, /CACHE_VERSION wurde nicht erhöht/);
    }
  });
}
