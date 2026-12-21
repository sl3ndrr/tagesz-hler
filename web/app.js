'use strict'
const C = Tage,
  $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)]
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  )
const ic = (key, size = 19) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[key]}</svg>`
const btn = (a, icon, label, cls = '', attrs = '') =>
  `<button type="button" class="${cls}" data-a="${a}" ${attrs}>${icon ? ic(icon) : ''}${label}</button>`
const ib = (a, i, title, cls = '') => btn(a, i, '', 'icon ' + cls, `title="${title}" aria-label="${title}"`)
const dateText = (d, long = false) =>
  C.day(d).toLocaleString('de-DE', {
    day: 'numeric',
    month: long ? 'long' : 'short',
    year: 'numeric',
    ...(long ? { weekday: 'long' } : {}),
  })
const num = (n) => n.toLocaleString('de-DE')
const unitName = (u, n, past = false) =>
  n === 1
    ? ['Jahr', 'Monat', 'Woche', 'Tag', 'Stunde', 'Minute', 'Sekunde'][C.units.indexOf(u)]
    : past
      ? { years: 'Jahren', months: 'Monaten', days: 'Tagen' }[u] || C.labels[u]
      : C.labels[u]
const artLabels = ['Küste', 'Geburtstag', 'Konzert', 'Berge', 'Blumen', 'Stadt', 'Abschluss', 'Einfarbig']
const artIcons = ['plane', 'cake', 'music', 'mountain', 'heart', 'building-2', 'graduation-cap', 'calendar']
const mq = matchMedia('(prefers-color-scheme: dark)')
const modal = $('#modal'),
  confirmBox = $('#confirm')
let events = [],
  preferences = C.prefs,
  demo = false,
  page = 'home',
  period = 'all',
  kind = 'all',
  query = '',
  filterVisible = false
let activeId = '',
  editing = false,
  selectedImage = '',
  previewPending = false,
  imageTask = 0,
  rescuable = [],
  candidate = null,
  toastTimer,
  storageError = ''
let live = new Map(),
  nextChange = Infinity,
  lastTick = 0,
  lastDay = '',
  lastZone = ''
const find = (id) => events.find((e) => e.id === id)
const dark = () => preferences.theme === 'dark' || (preferences.theme === 'system' && mq.matches)
const toast = (msg) => {
  clearTimeout(toastTimer)
  $('#toast').textContent = msg
  $('#toast').hidden = false
  toastTimer = setTimeout(() => ($('#toast').hidden = true), 4200)
}
const safeError = (err) =>
  err instanceof SyntaxError
    ? 'Die Datei ist kein gültiges JSON. Deine Daten bleiben erhalten.'
    : err.message || 'Aktion fehlgeschlagen.'
const error = (err) => {
  const el = $('#issue')
  if (el && modal.open) {
    el.hidden = false
    el.textContent = safeError(err)
    el.scrollIntoView({ block: 'nearest' })
  } else toast(safeError(err))
}
function show(title, html, footer = '', cls = '') {
  modal.className = cls
  modal.innerHTML = `<div class="modalhead"><h2 id="modalName">${esc(title)}</h2>${ib('close', 'x', 'Schließen')}</div><div class="body">${html}<p id="issue" class="error" role="alert" hidden></p></div>${footer ? `<div class="actions">${footer}</div>` : ''}`
  if (!modal.open) modal.showModal()
  $('.body').scrollTop = 0
}
function close() {
  modal.close()
  modal.innerHTML = ''
  editing = false
  activeId = ''
  imageTask++
}
function ask(title, note, verb, danger = false) {
  confirmBox.innerHTML = `<h2 id="confirmName">${esc(title)}</h2><p>${esc(note)}</p><form method="dialog" class="row end"><button value="no" autofocus>Abbrechen</button><button class="${danger ? 'danger' : 'primary'}" value="yes">${esc(verb)}</button></form>`
  confirmBox.returnValue = 'no'
  confirmBox.showModal()
  return new Promise((ok) => (confirmBox.onclose = () => ok(confirmBox.returnValue === 'yes')))
}
function theme() {
  document.documentElement.dataset.mode = dark() ? 'dark' : 'light'
  document.documentElement.dataset.accent = preferences.color
}
function header() {
  const tabs = [
    ['home', 'calendar-days', 'Ereignisse'],
    ['calc', 'calculator', 'Datumsrechner'],
    ['settings', 'settings', 'Einstellungen'],
  ]
  $('#header').innerHTML =
    `<div class="wrap head"><button class="brand" data-a="home"><img src="assets/logo.svg" alt="" width="37">Tageszähler</button><nav>${tabs.map(([a, i, l]) => btn(a, i, l, page === a ? 'active' : '', page === a ? 'aria-current="page"' : '')).join('')}</nav><div class="row">${ib('dark', dark() ? 'sun' : 'moon', dark() ? 'Helles Design' : 'Dunkles Design')}${btn('new', 'plus', 'Neues Ereignis', 'primary create')}</div></div>`
}
function draw() {
  theme()
  header()
  if (page === 'home') home()
  if (page === 'calc') calculator()
  if (page === 'settings') settings()
}
function reset() {
  query = ''
  kind = 'all'
  period = 'all'
  filterVisible = false
}
function home() {
  $('#main').innerHTML = `<h1 class="sr">Meine Ereignisse</h1>
    ${storageError ? `<p class="error">${esc(storageError)}</p>` : ''}
    <div id="hero"></div>
    <div class="toolbar">
      <div id="period" class="row"></div>
      <div class="tools row">
        <label class="search">${ic('search', 18)}<input type="search" id="query" placeholder="Ereignisse suchen" aria-label="Ereignisse suchen" value="${esc(query)}"></label>
        ${ib('filter', 'sliders-horizontal', 'Filter', 'border')}
        <div class="switch">${ib('cards', 'layout-grid', 'Kartenansicht', preferences.view === 'cards' ? 'active' : '')}${ib('compact', 'list', 'Kompaktansicht', preferences.view === 'compact' ? 'active' : '')}</div>
      </div>
    </div>
    <div id="filters"></div><div id="results" role="status"></div><section id="grid" aria-label="Ereignisse"></section>
    <footer>${demo ? btn('endDemo', 'sparkles', 'Beispielansicht beenden', 'link') : ''}${Vault.local('draft') ? btn('draft', 'pencil', 'Entwurf fortsetzen', 'link') : ''}</footer>`
  renderEvents()
}
function matches(x) {
  const search = (x.e.name + ' ' + x.e.desc).toLocaleLowerCase('de')
  return (kind === 'all' || x.e.kind === kind) && search.includes(query.trim().toLocaleLowerCase('de'))
}
const when = (x) =>
  `${esc(dateText(x.date))}${x.e.time ? ' · ' + x.target.toPlainTime().toString({ smallestUnit: x.target.second ? 'second' : 'minute' }) + ' Uhr' : ''}${C.isAnnual(x.e) ? ' ' + ic('repeat-2', 15) : ''}`
const src = (e) => e.img || (e.art === 'plain' ? '' : 'assets/' + e.art + '.webp')
const artImg = (e) =>
  src(e) ? `<img class="art" alt="" src="${esc(src(e))}" referrerpolicy="no-referrer" loading="lazy">` : ''
function figures(parts) {
  return Object.entries(parts)
    .map(
      ([u, n], i) =>
        `<span class="digit"><b>${i && n < 10 ? '0' : ''}${num(n)}</b><small>${unitName(u, n)}</small></span>`,
    )
    .join('')
}
function counter(x, large = false) {
  const values = C.diff(x.current, x.target, x.e.units)
  if (large) return `${x.today ? '<b>Heute</b>' : ''}${figures(values)}`
  return `${x.today ? 'Heute · ' : x.past ? 'Seit ' : 'Noch '}${Object.entries(values)
    .map(([u, n]) => `<strong>${num(n)}</strong> ${unitName(u, n, x.past)}`)
    .join(' ')}`
}
function card(x, hero = false, compact = false) {
  const e = x.e,
    id = esc(e.id),
    i = artIcons[C.arts.indexOf(e.art)]
  return `<article class="${hero ? 'hero' : compact ? 'compact' : 'tile'} ${e.art} ${e.img ? 'custom' : ''}" data-id="${id}">
    ${artImg(e)}
    <button class="open" data-a="detail" aria-label="Details zu ${esc(e.name)}">
      ${hero ? `<span class="kicker">${ic('sparkles', 16)}Nächstes Ereignis${demo ? '<span class="example">Beispiel</span>' : ''}</span>` : `<span class="badge">${ic(i, 21)}</span>`}
      <span class="info"><span class="name">${esc(e.name)}</span><span class="date">${hero ? ic('calendar', 17) : ''}${when(x)}</span></span>
      <span class="count ${hero ? 'figures' : ''}" data-count="${id}">${counter(x, hero)}</span>
    </button>
    ${hero ? ib('detail', 'arrow-up-right', 'Details öffnen', 'corner') : ib('options', 'ellipsis', 'Weitere Optionen', 'corner')}
    ${x.progress != null ? `<progress value="${x.progress}" max="1" aria-label="Fortschritt"></progress>` : ''}
  </article>`
}
function renderEvents() {
  const all = C.ordered(events),
    possible = all.filter(matches),
    next = all.find((x) => !x.past)
  let list = possible.filter((x) => period === 'all' || x.past === (period === 'past'))
  const n = list.length,
    compact = preferences.view === 'compact'
  const featured = !compact && next && list.includes(next)
  live = new Map(all.filter((x) => x.e.time).map((x) => [x.e.id, x]))
  nextChange = Math.min(...all.filter((x) => x.e.time && !x.past).map((x) => x.sort))
  lastTick = Date.now()
  lastDay = C.today()
  lastZone = C.zone()
  $('#hero').innerHTML = featured ? card(next, true) : ''
  if (featured) list = list.filter((x) => x !== next)
  $('#period').innerHTML = [
    ['all', 'Alle', possible.length],
    ['up', 'Kommend', possible.filter((x) => !x.past).length],
    ['past', 'Vergangen', possible.filter((x) => x.past).length],
  ]
    .map(([v, l, c]) =>
      btn(
        'period',
        '',
        l + ` <span>${c}</span>`,
        v === period ? 'selected' : '',
        `data-value="${v}" aria-pressed="${v === period}"`,
      ),
    )
    .join('')
  const filter = $('[data-a=filter]')
  filter.classList.toggle('selected', filterVisible || kind !== 'all')
  filter.setAttribute('aria-expanded', filterVisible)
  $('#filters').innerHTML = filterVisible
    ? `<div class="row wrapline">${[
        ['all', 'Alle Uhrzeiten'],
        ['all-day', 'Ganztägig'],
        ['timed', 'Mit Uhrzeit'],
      ]
        .map(([v, l]) => btn('kind', '', l, v === kind ? 'selected' : '', `data-value="${v}"`))
        .join('')}</div>`
    : ''
  const filtered = kind !== 'all' || period !== 'all' || query.trim()
  $('#results').innerHTML = filtered
    ? `<div class="row wrapline">${n} Treffer ${kind !== 'all' ? (kind === 'timed' ? '· Mit Uhrzeit' : '· Ganztägig') : ''}${btn('reset', 'x', 'Zurücksetzen', 'link')}</div>`
    : ''
  $('#grid').className = compact ? 'stack' : 'grid'
  $('#grid').innerHTML =
    list.map((x) => card(x, false, compact)).join('') ||
    (featured
      ? ''
      : `<div class="empty panel">${ic(events.length ? 'search' : 'calendar-plus', 40)}<h2>${events.length ? 'Keine passenden Ereignisse' : 'Dein erstes Ereignis'}</h2><p>${events.length ? 'Ändere den Suchbegriff oder setze die Filter zurück.' : 'Lege ein Datum fest, auf das du dich freust oder an das du dich erinnern möchtest.'}</p>${events.length ? btn('reset', 'rotate-ccw', 'Alles zurücksetzen', 'primary') : btn('new', 'plus', 'Ereignis erstellen', 'primary')}</div>`)
}
function tick() {
  if (document.hidden || page !== 'home') return
  const now = Date.now()
  if (now >= nextChange || now < lastTick || lastDay !== C.today() || lastZone !== C.zone()) {
    renderEvents()
    if ($('#details')) details(activeId)
    return
  }
  lastTick = now
  if (!live.size) return
  const times = new Map()
  $$('[data-count]').forEach((el) => {
    const x = live.get(el.dataset.count)
    if (!x) return
    const rect = el.getBoundingClientRect()
    if (rect.top > innerHeight + 120 || rect.bottom < -120) return
    const zone = x.e.timeZone
    if (!times.has(zone)) times.set(zone, C.at(now, zone))
    x.current = times.get(zone)
    const markup = counter(x, el.classList.contains('figures'))
    if (el.innerHTML !== markup) el.innerHTML = markup
  })
}
function details(id) {
  const e = find(id),
    x = C.occurrence(e)
  activeId = id
  show(
    'Ereignisdetails',
    `<div id="details"><div class="cover ${e.art}">${artImg(e)}</div>
  <h2>${esc(e.name)}</h2><p class="row wrapline">${when(x)} ${esc(e.timeZone)}</p>
  <h3>${x.past ? 'Vergangen seit' : x.today ? 'Heute' : 'Noch'}</h3>
  <div data-count="${esc(id)}" class="figures">${counter(x, true)}</div>
  ${x.progress != null ? `<p>${C.isAnnual(e) ? 'Jahresfortschritt' : 'Fortschritt seit ' + dateText(e.refDate)} · ${Math.floor(x.progress * 100)} %</p><progress value="${x.progress}" max="1"></progress>` : ''}
  ${C.isAnnual(e) ? `<p>Jährlich · Ursprünglich am ${dateText(e.date)}<br>Nächster Termin am ${dateText(x.date)}</p>` : ''}
  ${e.time ? `<p>${esc(e.time)} Uhr · ${esc(e.timeZone)}${x.e.disambiguation === 'later' ? ' · zweites Vorkommen' : ''}</p>` : ''}
  ${e.desc ? `<p class="description">${esc(e.desc)}</p>` : ''}</div>`,
    ib('delete', 'trash-2', 'Ereignis löschen', 'red') + btn('edit', 'pencil', 'Bearbeiten', 'primary'),
  )
}
function options(id) {
  activeId = id
  show(
    find(id).name,
    btn('detail', 'eye', 'Details anzeigen') +
      btn('edit', 'pencil', 'Bearbeiten') +
      btn('delete', 'trash-2', 'Löschen', 'red'),
    '',
    'menu',
  )
}
function chips(chosen) {
  return `<div class="chips">${C.units.map((u) => `<label><input type="checkbox" name="unit" value="${u}" ${chosen.includes(u) ? 'checked' : ''}><span>${ic('check', 15)}${C.labels[u]}</span></label>`).join('')}</div>`
}
const chosen = () => $$('input[name=unit]:checked').map((el) => el.value)
const dateInput = (id, value = '', label = 'Datum') =>
  `<label>${label}<input type="date" id="${id}" min="0001-01-01" max="9999-12-31" value="${esc(value)}"></label>`
function calculator() {
  const c = Vault.local('calc') || {
    start: C.today(),
    end: C.day(C.today()).add({ days: 100 }).toString(),
    units: ['days'],
  }
  $('#main').innerHTML = `<div class="narrow"><h1>Datumsrechner</h1>
  <div id="calculator" class="panel"><div class="dates">${dateInput('start', c.start, 'Startdatum')}${ib('swap', 'arrow-left-right', 'Daten tauschen', 'border')}${dateInput('end', c.end, 'Enddatum')}</div>
  <h3>Zeiteinheiten</h3>${chips(c.units)}<div id="answer" aria-live="polite"></div>${btn('calc-reset', 'rotate-ccw', 'Zurücksetzen', 'link')}</div></div>`
  calculate()
}
function calculate() {
  const start = $('#start').value,
    end = $('#end').value,
    units = $$('#calculator input:checked').map((el) => el.value)
  $('#answer').innerHTML =
    !C.validDate(start) || !C.validDate(end)
      ? 'Wähle zwei gültige Daten.'
      : !units.length
        ? 'Wähle mindestens eine Zeiteinheit aus.'
        : `<h3>${start === end ? 'Gleicher Tag' : start > end ? 'Rückwärts' : 'Vorwärts'}</h3><div class="figures">${figures(C.diff(C.day(start), C.day(end), units))}</div>`
  Vault.local('calc', { start, end, units })
}
