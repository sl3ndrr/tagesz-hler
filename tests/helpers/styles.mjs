import { readFileSync } from 'node:fs';

export const cssEntry = new URL('../../styles.css', import.meta.url);
export function readStyles(entry = cssEntry) {
  return readFileSync(entry, 'utf8').replace(/@import ['"]([^'"]+)['"];?/g,
    (_rule, path) => readStyles(new URL(path, entry)));
}
