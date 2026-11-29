import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { APP_RELEASES as releases, APP_VERSION as version } from '../app/releases.mjs';
import { bindAboutDialog } from '../app/about-dialog.mjs';
import { readStyles } from './helpers/styles.mjs';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');

test('Versionsmodell enthält gültige Veröffentlichungen und die aktuelle Nummer', () => {
  assert.ok(releases.length > 0);
  assert.equal(version, releases[0].version);
  releases.forEach(release => {
    assert.ok(typeof release.version === 'string' && release.version.length > 0);
    assert.match(release.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(Array.isArray(release.changes));
    release.changes.forEach(change => assert.ok(['neu', 'verbessert', 'behoben'].includes(change.kind)));
  });
});

test('sichtbare Version wird ausschließlich zur Laufzeit im Einstellungsmenü gesetzt', () => {
  const html = readFileSync(resolve(root, 'index.html'), 'utf8');
  const header = html.match(/<header\b[^>]*class="app-bar"[^>]*>[\s\S]*?<\/header>/)?.[0] || '';
  assert.match(html, /id="menu-root"[\s\S]*?id="version-btn"[^>]*aria-controls="about-dialog"/);
  assert.doesNotMatch(header, /id="version-btn"/);
  assert.match(html, /id="about-dialog"[^>]*aria-labelledby="about-heading"/);
  assert.doesNotMatch(html, /<footer\b[^>]*class="app-footer"/);
  assert.doesNotMatch(html, /<button[^>]*id="version-btn"[^>]*>\s*1\.0/);
});

test('Über-Dialog zentriert sich und verwischt den Backdrop', () => {
  const css = readStyles();
  assert.match(css, /\.about-dialog\s*\{[\s\S]*?margin:\s*auto;/);
  assert.match(css, /\.about-dialog::backdrop\s*\{[\s\S]*?backdrop-filter:\s*blur\(8px\)/);
  assert.match(css, /\.about-dialog::backdrop\s*\{[\s\S]*?-webkit-backdrop-filter:\s*blur\(8px\)/);
});

test('Escape und beide Schließen-Knöpfe führen zum Einstellungsbutton zurück', async () => {
  for (const mobile of [false, true]) {
    const nodes = new Map();
    const classList = { names: new Set(), add(name) { this.names.add(name); }, remove(name) { this.names.delete(name); }, contains(name) { return this.names.has(name); } };
    let focus;
    let onClosed;
    const get = id => {
      if (!nodes.has(id)) {
        const events = new Map();
        nodes.set(id, {
          open: false, hidden: false, dataset: {}, classList,
          style: { setProperty() {} },
          setAttribute(key, value) { this[key] = value; },
          querySelector: get, append() {}, appendChild() {}, replaceChildren() {},
          addEventListener(name, handler) { events.set(name, handler); },
          dispatch(name, event) { events.get(name)?.(event); },
          focus() { focus = id; },
          showModal() { this.open = true; },
          close() { this.open = false; this.dispatch('close'); onClosed(); }
        });
      }
      return nodes.get(id);
    };
    let openMenu = true;
    let menuWasModal;
    bindAboutDialog({
      document: { getElementById: get, createElement: tag => get(tag) },
      reducedMotionQuery: { matches: true },
      beforeOpen() {
        menuWasModal = mobile && openMenu;
        openMenu = false;
        return true;
      },
      restoreModalFocus(target) { target.focus(); }
    });
    assert.match(get('version-btn')['aria-label'], /Version .*Änderungen anzeigen/);
    for (const button of [null, 'about-close-btn', 'about-close-bottom-btn']) {
      openMenu = true;
      get('version-btn').dispatch('click');
      assert.equal(menuWasModal, mobile);
      assert.equal(openMenu, false);
      assert.equal(focus, 'about-close-btn');
      const closed = new Promise(resolve => { onClosed = resolve; });
      if (button) get(button).dispatch('click');
      else get('about-dialog').dispatch('cancel', { preventDefault() {} });
      await closed;
      assert.equal(get('about-dialog').open, false);
      assert.equal(focus, 'menu-btn');
    }
  }
});
