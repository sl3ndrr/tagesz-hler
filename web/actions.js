function settings() {
  const pick = (key, labels, icons = []) =>
    `<div class="row wrapline">${C.choices[key].map((v, i) => btn('pref', icons[i], labels[i], (preferences[key] === v ? 'selected ' : 'border ') + v, `data-key="${key}" data-value="${v}" aria-pressed="${preferences[key] === v}"`)).join('')}</div>`
  $('#main').innerHTML = `<div class="narrow"><h1>Einstellungen</h1>
   <div class="panel"><h2>Darstellung</h2><h3>Erscheinungsbild</h3>${pick('theme', ['System', 'Hell', 'Dunkel'], ['monitor', 'sun', 'moon'])}
    <h3>Akzentfarbe</h3>${pick('color', ['Violett', 'Blau', 'Grün', 'Orange'])}
    <h3>Ansicht</h3>${pick('view', ['Karten', 'Kompakt'], ['layout-grid', 'list'])}</div>
   <div class="panel"><h2>Meine Daten</h2><p>${demo ? 'Im Moment siehst du Beispiele. ' : ''}Deine Daten bleiben in diesem Browser. Für einen Gerätewechsel exportiere eine Sicherung und öffne sie auf dem anderen Gerät.</p>
    <div class="rows">${demo ? btn('endDemo', 'sparkles', 'Beispielansicht beenden') : ''}
    ${btn('full', 'archive', 'Vollständige Sicherung · JSON')}${btn('events', 'download', 'Nur Ereignisse · JSON')}${btn('ics', 'calendar', 'Kalender exportieren · ICS')}
    ${btn('import', 'upload', 'Datei importieren')}${btn('rescue', 'history', 'Datenrettung')}${btn('purge', 'trash-2', 'Daten löschen', 'red')}</div></div>
    <div class="panel"><h2>Tageszähler 3.0.0</h2><p>${navigator.serviceWorker?.controller ? 'Offline verfügbar. Externe Bilder brauchen eine Verbindung.' : 'Lokale Speicherung auf diesem Gerät.'}</p>
    <details><summary>Was ist neu?</summary><p>Illustrierte Karten, sichtbare Filter, gespeicherte Entwürfe und ein gemeinsames Sicherungsformat für Web und Android.</p></details></div></div>`
}
async function setPref(key, v) {
  const next = { ...preferences, [key]: v }
  if (storageError) preferences = next
  else if (!demo) await commit(events, next, false, true)
  else {
    Vault.local('demoPrefs', next)
    preferences = next
  }
  draw()
}
function download(doc, type) {
  const calendar = type === 'Kalender'
  const blob = new Blob([typeof doc === 'string' ? doc : JSON.stringify(doc)], {
    type: calendar ? 'text/calendar;charset=utf-8' : 'application/json;charset=utf-8',
  })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'Tageszaehler-' + type + '-' + C.today() + (calendar ? '.ics' : '.json')
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
async function rescue() {
  rescuable = await Vault.copies()
  show(
    'Datenrettung',
    `<p>Prüfe eine lokale Kopie. Bei Änderungen bleiben die letzten drei Stände erhalten.</p>
  ${rescuable.length ? `<label>Datenbestand<select id="copy">${rescuable.map((r, i) => `<option value="${i}">${esc(r.name)}</option>`).join('')}</select></label><div class="row wrapline">${btn('test', 'eye', 'Prüfen', 'primary')}${btn('raw', 'download', 'Original sichern', 'border')}</div>` : '<p>Keine Bestände gefunden.</p>'}`,
  )
}
async function examine(raw, salvage) {
  const result = C.parse(raw, salvage)
  for (const entry of result.events)
    if (entry.img.startsWith('data:')) {
      const pic = new Image()
      pic.src = entry.img
      try {
        await pic.decode()
      } catch {
        throw Error('Ein eingebettetes Bild ist beschädigt.')
      }
    }
  candidate = result
  const n = result.events.length
  C.check(n || !result.invalid, 'Kein verwendbares Ereignis gefunden.')
  show(
    'Daten geprüft',
    `<h3>${n} Ereignis${n === 1 ? '' : 'se'} ${result.preferences ? 'mit Einstellungen' : ''}</h3>
   ${result.invalid ? `<p class="error">${result.invalid} beschädigte Einträge werden ausgelassen.</p>` : ''}
   <ul>${result.events
     .slice(0, 20)
     .map((e) => `<li>${esc(e.name)} · ${dateText(e.date)}</li>`)
     .join('')}</ul>${n > 20 ? '…' : ''}
   <p>Die Übernahme ersetzt die aktive Liste. Entwürfe werden entfernt.</p>`,
    btn('checked', 'download', 'Exportieren', 'border') + btn('adopt', 'check', 'Übernehmen', 'primary'),
  )
}
$('#import').onchange = async (ev) => {
  const file = ev.target.files[0]
  ev.target.value = ''
  if (!file) return
  try {
    C.check(file.size <= 24 * 1024 * 1024, 'Die Datei darf maximal 24 MB groß sein.')
    await examine(await file.text(), false)
  } catch (err) {
    error(err)
  }
}
function leave() {
  if (editing) saveDraft()
  close()
  if (page === 'home') home()
}
modal.oncancel = (ev) => {
  ev.preventDefault()
  leave()
}
modal.onclick = (ev) => {
  if (ev.target !== modal) return
  const r = modal.getBoundingClientRect()
  if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) leave()
}
document.addEventListener('input', (ev) => {
  if (ev.target.id === 'query') {
    query = ev.target.value
    renderEvents()
  }
  if (ev.target.closest('#calculator')) calculate()
})
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-a]')
  if (b) dispatch(b).catch(error)
})
async function dispatch(b) {
  const { a, value, key } = b.dataset,
    id = b.closest('[data-id]')?.dataset.id || activeId
  switch (a) {
    case 'home':
    case 'calc':
    case 'settings':
      page = a
      draw()
      scrollTo(0, 0)
      break
    case 'dark':
      return setPref('theme', dark() ? 'light' : 'dark')
    case 'cards':
    case 'compact':
      return setPref('view', a)
    case 'pref':
      return setPref(key, value)
    case 'period':
      period = value
      renderEvents()
      break
    case 'filter':
      filterVisible = !filterVisible
      renderEvents()
      break
    case 'kind':
      kind = value
      renderEvents()
      break
    case 'reset':
      reset()
      home()
      break
    case 'detail':
      details(id)
      break
    case 'options':
      options(id)
      break
    case 'new':
    case 'draft':
    case 'edit': {
      const draft = Vault.local('draft')
      if (draft && (a === 'draft' || (draft.id === id && a === 'edit'))) {
        editor(draft, true)
        break
      }
      if (draft) {
        if (
          !(await ask(
            'Gespeicherten Entwurf verwerfen?',
            'Über „Entwurf fortsetzen“ in der Übersicht kannst du ihn weiterbearbeiten.',
            'Verwerfen',
            true,
          ))
        )
          break
        Vault.local('draft', null)
      }
      editor(a === 'edit' ? find(id) : {})
      break
    }
    case 'discard':
      Vault.local('draft', null)
      close()
      if (page === 'home') home()
      break
    case 'close':
      leave()
      break
    case 'delete':
      if (await ask('Ereignis löschen?', find(id).name + ' wird entfernt.', 'Löschen', true)) {
        if (demo) events = events.filter((e) => e.id !== id)
        else await commit(events.filter((e) => e.id !== id))
        if (Vault.local('draft')?.id === id) Vault.local('draft', null)
        close()
        draw()
        toast('Ereignis gelöscht')
      }
      break
    case 'art':
    case 'remove':
      chooseArt(value || 'plain')
      break
    case 'file':
      $('#file').click()
      break
    case 'ref-clear':
      $('#refDate').value = ''
      updateEditor()
      saveDraft()
      break
    case 'swap':
      ;[$('#end').value, $('#start').value] = [$('#start').value, $('#end').value]
      calculate()
      break
    case 'calc-reset':
      Vault.local('calc', null)
      calculator()
      break
    case 'endDemo':
      await commit([])
      page = 'home'
      reset()
      draw()
      break
    case 'full':
      download(C.backup(demo ? [] : events, preferences), 'Sicherung')
      break
    case 'events':
      download(C.backup(demo ? [] : events), 'Ereignisse')
      break
    case 'ics':
      download(C.ics(demo ? [] : events), 'Kalender')
      break
    case 'import':
      $('#import').click()
      break
    case 'rescue':
      await rescue()
      break
    case 'raw':
      download(rescuable[$('#copy').value].doc, 'Original')
      break
    case 'test':
      await examine(rescuable[$('#copy').value].doc, true)
      break
    case 'checked':
      download(C.backup(candidate.events, candidate.preferences), 'Geprüft')
      break
    case 'adopt':
      if (
        await ask(
          'Aktive Daten ersetzen?',
          'Die geprüfte Datei enthält ' +
            candidate.events.length +
            ' Ereignisse. Eine Kopie des bisherigen Bestands bleibt in der Datenrettung.',
          'Ersetzen',
          true,
        )
      ) {
        await commit(candidate.events, candidate.preferences || preferences)
        Vault.local('draft', null)
        close()
        reset()
        page = 'home'
        draw()
        toast('Daten übernommen')
      }
      break
    case 'purge':
      show(
        'Daten löschen',
        `<p>Wähle die Daten dieser Version. Deine Darstellung bleibt erhalten. Exporte und Bestände der früheren Version bleiben unberührt.</p>
      <label class="inline"><input type="checkbox" id="removeActive">Aktive Ereignisse und Entwurf</label>
      <label class="inline"><input type="checkbox" id="removeCopies">Alle Rettungskopien dieser Version</label>`,
        btn('close', '', 'Abbrechen') + btn('erase', 'trash-2', 'Löschen', 'danger'),
      )
      break
    case 'erase': {
      const active = $('#removeActive').checked,
        copies = $('#removeCopies').checked
      C.check(active || copies, 'Wähle mindestens einen Bestand aus.')
      C.check(active || !storageError, 'Sichere zuerst den beschädigten Bestand in der Datenrettung.')
      if (
        await ask(
          'Endgültig löschen?',
          (active && copies
            ? 'Ereignisse und Rettungskopien'
            : active
              ? 'Aktive Ereignisse und Entwurf'
              : 'Alle Rettungskopien') + ' werden gelöscht. Es wird keine neue Kopie angelegt.',
          'Endgültig löschen',
          true,
        )
      ) {
        await commit(active || demo ? [] : events, preferences, copies, true)
        if (active) Vault.local('draft', null)
        close()
        draw()
        toast('Auswahl gelöscht')
      }
      break
    }
  }
}
mq.onchange = () => {
  theme()
  header()
}
document.addEventListener('visibilitychange', tick)
async function init() {
  try {
    ;({ events, preferences, demo } = await Vault.init())
  } catch (err) {
    storageError = 'Lokale Daten konnten nicht geöffnet werden. ' + safeError(err)
  }
  draw()
  setInterval(tick, 1000)
  if (location.protocol !== 'file:' && 'serviceWorker' in navigator)
    navigator.serviceWorker.register('./sw.js').catch(() => toast('Offline-Modus nicht verfügbar'))
}
init()
