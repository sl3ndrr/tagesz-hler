#!/usr/bin/env node
/**
 * Prüft die statische PWA ohne Build- oder Paketabhängigkeiten.
 *
 * Mit PWA_BASE_SHA wird zusätzlich geprüft, ob bei Änderungen an einer
 * gecachten App-Shell-Datei die CACHE_VERSION in sw.js erhöht wurde.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { posix, resolve, relative } from 'node:path';
import { readAppShell } from './prepare-pages.mjs';

const root = resolve(process.cwd(), process.argv[2] || '.');
const requiredFiles = ['.nojekyll', 'index.html', 'styles.css', 'theme.js', 'app.js', 'manifest.webmanifest', 'sw.js', 'fonts/RobotoFlex-OFL.txt'];
const errors = [];
const shellWorker = 'sw.js';
const appShell = readAppShell(readText(shellWorker)) || [];
const cachedFiles = new Set(appShell.map(path => localPath(path)).filter(Boolean));

function readText(path) {
  const file = resolve(root, path);
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
    errors.push(`Erforderliche Datei fehlt: ${path}`);
    return '';
  }
  return readFileSync(file, 'utf8');
}

function localPath(value, source = '') {
  if (!value || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value)) return null;
  const path = value.split(/[?#]/, 1)[0];
  if (path.includes('\\') || path.startsWith('/')) return null;
  const normalized = posix.normalize(posix.join(posix.dirname(source), path));
  return normalized === './' || normalized === '.' ? 'index.html'
    : normalized === '..' || normalized.startsWith('../') ? null
      : normalized.endsWith('/') ? normalized + 'index.html' : normalized;
}

function requireLocalFile(path, source, { precache = true, external = false } = {}) {
  if (external && /^(?:data:|#)/i.test(path)) return;
  const local = localPath(path, source === 'sw.js APP_SHELL' ? 'sw.js' : source);
  if (!local) {
    errors.push(`Datei muss installationsrelativ sein: ${path} (aus ${source})`);
    return;
  }
  if (!statSync(resolve(root, local), { throwIfNoEntry: false })?.isFile()) {
    errors.push(`Referenzierte lokale Datei fehlt: ${local} (aus ${source})`);
  }
  if (precache && !cachedFiles.has(local)) errors.push(`Lokale Datei fehlt in APP_SHELL: ${local} (aus ${source})`);
}

function git(command) {
  try {
    return execFileSync('git', command, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch {
    return null;
  }
}

for (const file of requiredFiles) readText(file);

for (const file of new Set([shellWorker, ...[...cachedFiles].filter(file => /\.[cm]?js$/i.test(file))])) {
  try {
    execFileSync(process.execPath, ['--check', resolve(root, file)], { stdio: 'pipe' });
  } catch (error) {
    const detail = String(error.stderr || error.message).trim();
    errors.push(`JavaScript-Syntaxfehler in ${file}: ${detail}`);
  }
  const code = readText(file);
  const imports = /^[ \t]*(?:import\s+(?:(?:[\w*$, \t]+|\{[^}]*\})\s+from\s+)?|export\s+(?:\*|\{[^}]*\})\s+from\s+)["']([^"']+)["']/gm;
  const dynamicImports = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of [...code.matchAll(imports), ...code.matchAll(dynamicImports)]) {
    if (!/^\.\.?\//.test(match[1])) errors.push(`Modulimport muss relativ sein: ${match[1]} (aus ${file})`);
    else requireLocalFile(match[1], file);
  }
}

for (const file of [...cachedFiles].filter(file => file.endsWith('.css'))) {
  const css = readText(file).replace(/\/\*[\s\S]*?\*\//g, '');
  const references = /(?:@import\s+["']([^"']+)["']|url\(\s*(?:["']([^"']+)["']|([^\s)]+))\s*\))/gi;
  for (const match of css.matchAll(references)) {
    requireLocalFile(match[1] || match[2] || match[3], file, { external: true });
  }
}

const index = readText('index.html');
const manifestText = readText('manifest.webmanifest');
const serviceWorker = readText('sw.js');

let manifest;
try {
  manifest = JSON.parse(manifestText);
} catch (error) {
  errors.push(`Manifest ist nicht parsebar: ${error.message}`);
}

if (manifest) {
  for (const key of ['name', 'short_name', 'start_url', 'scope']) {
    if (typeof manifest[key] !== 'string' || manifest[key].trim() === '') {
      errors.push(`Manifestfeld fehlt oder ist ungültig: ${key}`);
    }
  }
  if (!Array.isArray(manifest.icons) || manifest.icons.length === 0) {
    errors.push('Manifest enthält keine Icons.');
  } else {
    manifest.icons.forEach((icon, index) => {
      if (!icon || typeof icon.src !== 'string') {
        errors.push(`Manifest-Icon ${index + 1} besitzt kein src.`);
      } else {
        requireLocalFile(icon.src, 'manifest.webmanifest');
      }
    });
  }
  if (!Array.isArray(manifest.screenshots) || !manifest.screenshots.length) errors.push('Manifest enthält keinen Installations-Screenshot.');
  for (const entry of Array.isArray(manifest.screenshots) ? manifest.screenshots : []) {
    if (typeof entry?.src !== 'string') errors.push('Manifest-Bild besitzt kein src.');
    else requireLocalFile(entry.src, 'manifest.webmanifest');
  }
  if (typeof manifest.start_url === 'string') requireLocalFile(manifest.start_url, 'manifest.webmanifest');
  if (typeof manifest.scope === 'string') requireLocalFile(manifest.scope, 'manifest.webmanifest');
  for (const shortcut of Array.isArray(manifest.shortcuts) ? manifest.shortcuts : []) {
    if (typeof shortcut?.url === 'string') requireLocalFile(shortcut.url, 'manifest.webmanifest');
    if (!Array.isArray(shortcut?.icons)) continue;
    for (const icon of shortcut.icons) {
      if (typeof icon?.src === 'string') requireLocalFile(icon.src, 'manifest.webmanifest');
    }
  }
}

for (const match of index.matchAll(/<(?:script|link|img)\b[^>]*(?:src|href)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
  requireLocalFile(match[1], 'index.html');
}

if (/<script\b(?![^>]*\bsrc\s*=)[^>]*>/i.test(index)) {
  errors.push('index.html enthält ein Inline-Script.');
}
if (/\son[a-z][a-z0-9_-]*\s*=/i.test(index)) {
  errors.push('index.html enthält einen Inline-Eventhandler.');
}
if (/\b(?:href|src)\s*=\s*["']\s*javascript:/i.test(index)) {
  errors.push('index.html enthält eine javascript:-URL.');
}
if (!/script-src-attr\s+'none'/.test(index)) {
  errors.push("CSP sperrt Script-Attribute nicht mit script-src-attr 'none'.");
}
if (!/require-trusted-types-for\s+'script'/.test(index)) {
  errors.push("CSP erzwingt Trusted Types für Script-Sinks nicht.");
}
if (!/trusted-types\s+tageszaehler-sw(?:\s|")/.test(index)) {
  errors.push('CSP erlaubt nicht ausschließlich die Policy tageszaehler-sw.');
}

function readCacheVersion(worker) {
  const version = worker?.match(/const\s+CACHE_VERSION\s*=\s*['"]v(0|[1-9]\d*)['"]/);
  return version ? BigInt(version[1]) : null;
}

const cacheVersion = readCacheVersion(serviceWorker);
if (cacheVersion === null) errors.push('sw.js definiert keine numerische CACHE_VERSION im Format vN.');

if (!appShell.includes('./') || !appShell.includes('./index.html')) errors.push('APP_SHELL muss den Verzeichnisstart und index.html enthalten.');
appShell.forEach(path => requireLocalFile(path, 'sw.js APP_SHELL', { precache: false }));

const baseSha = process.env.PWA_BASE_SHA;
if (baseSha && !/^0+$/.test(baseSha)) {
  const changedOutput = git(['diff', '--name-only', '--no-renames', baseSha]);
  if (changedOutput === null) {
    errors.push(`Vergleichsstand kann nicht gelesen werden: ${baseSha}`);
  } else {
    const changed = changedOutput.split(/\r?\n/).filter(Boolean);
    const baseWorker = git(['show', `${baseSha}:sw.js`]);
    const baseShell = readAppShell(baseWorker || '') || [];
    const versionedFiles = new Set([shellWorker, ...cachedFiles, ...baseShell.map(path => localPath(path))]);
    if (changed.some(file => versionedFiles.has(file))) {
      const baseVersion = readCacheVersion(baseWorker);
      if (baseWorker !== null && baseVersion === null) {
        errors.push('Der Service Worker im Vergleichsstand hat keine numerische CACHE_VERSION.');
      } else if (baseVersion !== null && cacheVersion !== null && cacheVersion <= baseVersion) {
        errors.push('Die ausgelieferte App-Shell oder sw.js wurde geändert, aber CACHE_VERSION wurde nicht erhöht.');
      }
    }
  }
} else {
  console.log('CACHE_VERSION-Vergleich übersprungen: kein sinnvoller Vergleichsstand (Initiallauf).');
}

if (errors.length > 0) {
  console.error('Statische PWA-Prüfung fehlgeschlagen:');
  errors.forEach(error => console.error(`- ${error}`));
  process.exitCode = 1;
} else {
  console.log(`Statische PWA-Prüfung erfolgreich (${relative(process.cwd(), root) || '.'}).`);
}
