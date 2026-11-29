import { APP_RELEASES, APP_VERSION, CHANGE_KINDS } from './releases.mjs';

export function bindAboutDialog({ document, reducedMotionQuery, beforeOpen, restoreModalFocus }) {
  const versionBtn = document.getElementById('version-btn');
  const aboutDialog = document.getElementById('about-dialog');
  let aboutCloseTimer;

  function formatReleaseDate(isoDate) {
    return new Intl.DateTimeFormat('de-DE', { dateStyle: 'long', timeZone: 'UTC' })
      .format(new Date(`${isoDate}T00:00:00Z`));
  }

  function createReleaseDate(release) {
    const date = document.createElement('time');
    date.dateTime = release.date;
    date.textContent = formatReleaseDate(release.date);
    return date;
  }

  function createChangelog(release) {
    const list = document.createElement('ul');
    list.className = 'changelog-list';
    release.changes.forEach((change, index) => {
      const item = document.createElement('li');
      item.className = 'changelog-item';
      item.style.setProperty('--item-index', Math.min(index, 7));
      const badge = document.createElement('span');
      badge.className = 'changelog-badge';
      const kind = Object.hasOwn(CHANGE_KINDS, change.kind) ? change.kind : 'verbessert';
      badge.dataset.kind = kind;
      badge.textContent = CHANGE_KINDS[kind];
      const copy = document.createElement('span');
      copy.className = 'changelog-text';
      copy.textContent = change.text;
      item.append(badge, copy);
      list.appendChild(item);
    });
    return list;
  }

  function renderAboutDialog() {
    const latest = APP_RELEASES[0];
    versionBtn.textContent = APP_VERSION;
    versionBtn.setAttribute('aria-label', `Version ${APP_VERSION} – Änderungen anzeigen`);
    document.getElementById('about-heading').textContent = latest.version;
    const dateLine = aboutDialog.querySelector('.about-date');
    dateLine.replaceChildren('Veröffentlicht am ', createReleaseDate(latest));
    const summary = aboutDialog.querySelector('.about-summary');
    summary.textContent = latest.summary || '';
    summary.hidden = !latest.summary;
    const releases = document.getElementById('about-release-list');
    releases.replaceChildren(createChangelog(latest));
    APP_RELEASES.slice(1).forEach(release => {
      const details = document.createElement('details');
      details.className = 'about-older-release';
      const heading = document.createElement('summary');
      heading.append(`Version ${release.version} · `, createReleaseDate(release));
      details.append(heading, createChangelog(release));
      releases.appendChild(details);
    });
  }

  function closeAboutDialog() {
    if (!aboutDialog.open || aboutDialog.classList.contains('closing')) return;
    aboutDialog.classList.add('closing');
    aboutCloseTimer = setTimeout(() => aboutDialog.close(), reducedMotionQuery.matches ? 0 : 150);
  }

  function openAboutDialog() {
    if (aboutDialog.open || !beforeOpen()) return;
    aboutDialog.showModal();
    document.getElementById('about-close-btn').focus();
  }

  function bindControls() {
    renderAboutDialog();
    versionBtn.addEventListener('click', openAboutDialog);
    document.getElementById('about-close-btn').addEventListener('click', closeAboutDialog);
    document.getElementById('about-close-bottom-btn').addEventListener('click', closeAboutDialog);
    aboutDialog.addEventListener('cancel', event => {
      event.preventDefault();
      closeAboutDialog();
    });
    aboutDialog.addEventListener('click', event => {
      if (event.target !== aboutDialog) return;
      const rect = aboutDialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeAboutDialog();
    });
    aboutDialog.addEventListener('close', () => {
      clearTimeout(aboutCloseTimer);
      aboutDialog.classList.remove('closing');
      restoreModalFocus(document.getElementById('menu-btn'));
    });
  }

  bindControls();
}
