import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function readAppShell(worker) {
  const list = worker.match(/const\s+APP_SHELL\s*=\s*\[([\s\S]*?)\];/);
  return list ? Array.from(list[1].matchAll(/['"]([^'"]+)['"]/g), match => match[1]) : null;
}

export function preparePages(source, destination) {
  const shell = readAppShell(readFileSync(resolve(source, 'sw.js'), 'utf8'));
  if (!shell?.length) throw new Error('sw.js enthält keine App-Shell.');
  const files = new Set(['.nojekyll', 'sw.js', 'fonts/RobotoFlex-OFL.txt']);
  for (const item of shell) {
    if (item === './') continue;
    if (!/^\.\/(?:[\w.-]+\/)*[\w.-]+$/.test(item) || item.split('/').slice(1).some(part => part === '.' || part === '..')) {
      throw new Error(`Ungültiger App-Shell-Pfad: ${item}`);
    }
    files.add(item.slice(2));
  }
  mkdirSync(destination);
  for (const file of files) {
    const target = resolve(destination, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(resolve(source, file), target);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  preparePages(process.cwd(), resolve(process.argv[2] || '_site'));
}
