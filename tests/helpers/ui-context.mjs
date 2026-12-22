import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const url = new URL('../../app/ui.mjs', import.meta.url);
const source = readFileSync(url, 'utf8').replaceAll('\r\n', '\n');
const imports = /^import\s*\{([^}]+)\}\s+from\s+["\x27]([^"\x27]+)["\x27];/gm;
const dependencies = {};
for (const [, names, specifier] of source.matchAll(imports)) {
  const module = await import(new URL(specifier, url));
  for (const binding of names.split(',').map(name => name.trim()).filter(Boolean)) {
    const [name, alias = name] = binding.split(/\s+as\s+/);
    dependencies[alias] = module[name];
  }
}

// Die DOM-Fixtures führen das gesamte UI-Modul mit echten fachlichen Modulimporten aus.
// Nur das Modul-Metadatum wird passend zur synthetischen Browser-URL eingesetzt.
const body = source.replace(imports, '').replace(/\bimport\.meta\.url\b/g, 'uiModuleUrl').replace(/^export \{ init \};$/m, '');
export function loadUi(context, entryUrl) {
  Object.assign(context, dependencies, { uiModuleUrl: new URL('./app/ui.mjs', entryUrl).href });
  vm.runInContext(body, context, { filename: url.pathname });
}
