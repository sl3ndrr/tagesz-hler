let editorZone = '',
  chosenArt = 'plain',
  defaultUnits = true
function editor(e = {}, resume = false) {
  activeId = e.id || ''
  editing = true
  selectedImage = e.img || ''
  chosenArt = e.art || 'plain'
  editorZone = e.timeZone || C.zone()
  previewPending = false
  imageTask++
  defaultUnits = !e.units
  const editingExisting = !!find(activeId) && !demo
  show(
    editingExisting ? 'Ereignis bearbeiten' : 'Neues Ereignis',
    `
  <form id="editor" novalidate>
    ${demo ? '<small>Beim Speichern endet die Beispielansicht.</small>' : ''}
    <label>Name *<input id="name" required autofocus maxlength="200" placeholder="z. B. Urlaub in Italien" value="${esc(e.name)}"></label>
    <div class="two">${dateInput('date', e.date, 'Datum *')}<label>Uhrzeit <small>optional</small><input type="time" step="1" id="time" value="${esc(e.time)}"></label></div>
    <small id="zoneLabel"></small>
    <label id="overlap" hidden>Uhrzeit kommt zweimal vor<select id="which"><option value="earlier">Erstes Vorkommen</option><option value="later" ${e.disambiguation === 'later' ? 'selected' : ''}>Zweites Vorkommen</option></select></label>
    <label class="inline"><input id="annual" type="checkbox" ${C.isAnnual(e) ? 'checked' : ''}>Jährlich wiederholen</label>
    <small id="annualHint" hidden>Der Fortschritt beginnt beim vorherigen Jahrestermin. Der 29. Februar fällt in anderen Jahren auf den 28. Februar.</small>
    <details ${resume || e.refDate ? 'open' : ''}><summary>Beschreibung und Fortschritt</summary>
      <label>Beschreibung<textarea rows="3" id="desc" maxlength="4000" placeholder="Was möchtest du dir merken?">${esc(e.desc)}</textarea></label>
      ${dateInput('refDate', e.refDate, 'Referenzdatum für den Fortschritt')}
      <small id="refHint">Lege fest, wann der Fortschritt beginnen soll.</small>
      ${btn('ref-clear', 'x', 'Referenzdatum entfernen', 'link', 'hidden')}
    </details>
    <details ${resume ? 'open' : ''}><summary>Zeiteinheiten <small id="unitText"></small></summary>${chips(e.units || ['days'])}</details>
    <details ${resume || selectedImage ? 'open' : ''}><summary>Hintergrundbild</summary>
      <div class="motifs">${C.arts.map((art, i) => btn('art', '', art === 'plain' ? ic('x') : `<img src="assets/${art}.webp" alt="">`, art === chosenArt ? 'selected' : '', `aria-label="${artLabels[i]}" title="${artLabels[i]}" data-value="${art}"`)).join('')}</div>
      <input id="file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
      <div class="row wrapline">${btn('file', 'upload', 'Bild auswählen', 'border')}${btn('remove', 'trash-2', 'Entfernen', 'link')}</div>
      <label>Öffentliche Bildadresse<input type="url" id="url" placeholder="https://…" value="${C.validURL(selectedImage) ? esc(selectedImage) : ''}"></label>
      <div id="preview"></div><small>Bildadressen werden beim Anzeigen über das Internet geladen. Eigene Dateien sind auch offline verfügbar.</small>
    </details>
  </form>`,
    btn('discard', '', 'Verwerfen', 'red') +
      `<button class="primary" type="submit" form="editor">${ic('check')}Speichern</button>`,
  )
  $('#editor').onsubmit = (ev) => {
    ev.preventDefault()
    saveEditor().catch(error)
  }
  $('#file').onchange = (ev) => loadImage(ev.target.files[0])
  $('#url').onchange = () => loadImage($('#url').value.trim())
  $('#editor').oninput = (ev) => {
    if (ev.target.name === 'unit') defaultUnits = false
    if (ev.target.id === 'time' && defaultUnits)
      $$('#editor [name=unit]').forEach(
        (x) => (x.checked = x.value === 'days' || (!!ev.target.value && C.units.slice(4).includes(x.value))),
      )
    updateEditor()
    saveDraft()
  }
  updateEditor()
  preview()
}
const formVal = (id) => $('#' + id).value
function readEditor() {
  return {
    id: activeId || undefined,
    name: formVal('name'),
    date: formVal('date'),
    time: formVal('time'),
    refDate: formVal('refDate'),
    desc: formVal('desc'),
    units: $$('#editor input[name=unit]:checked').map((el) => el.value),
    recurrence: $('#annual').checked ? 'yearly' : 'none',
    img: selectedImage,
    art: chosenArt,
    timeZone: editorZone,
    disambiguation: formVal('which'),
  }
}
function saveDraft() {
  try {
    Vault.local('draft', readEditor())
  } catch {
    error(Error('Der Entwurf ist zu groß für den lokalen Zwischenspeicher.'))
  }
}
function updateEditor() {
  const e = readEditor()
  $('#issue').hidden = true
  $('#zoneLabel').textContent = e.time ? 'Zeitzone · ' + editorZone : 'Ganztägig'
  $('#overlap').hidden = true
  if (e.time && C.validDate(e.date))
    try {
      const a = C.resolve(e.date, e.time, editorZone)
      $('#overlap').hidden = !a.ambiguous
      $('#which').options[0].text = 'Erstes Vorkommen (UTC' + a.first.offset + ')'
      $('#which').options[1].text = 'Zweites Vorkommen (UTC' + a.last.offset + ')'
    } catch (err) {
      $('#zoneLabel').textContent = err.message
    }
  $('#unitText').textContent = e.units.map((u) => C.labels[u]).join(', ') || 'Keine'
  $('#annualHint').hidden = !C.isAnnual(e)
  $('#refDate').disabled = C.isAnnual(e)
  $('#refHint').textContent = C.isAnnual(e)
    ? e.refDate
      ? 'Entferne das Referenzdatum für die jährliche Wiederholung.'
      : 'Automatisch bei jährlicher Wiederholung.'
    : 'Das Referenzdatum muss vor dem Ereignis liegen.'
  $('[data-a=ref-clear]').hidden = !e.refDate
  if (C.isAnnual(e) && e.refDate) $('#refDate').closest('details').open = true
}
function preview() {
  const e = readEditor()
  $('#preview').innerHTML = src(e) ? `<img src="${esc(src(e))}" alt="Bildvorschau">` : ''
  $$('[data-a=art]').forEach((b) => b.classList.toggle('selected', !e.img && e.art === b.dataset.value))
  $('[data-a=remove]').hidden = !src(e)
}
function chooseArt(art) {
  imageTask++
  selectedImage = ''
  previewPending = false
  chosenArt = art
  $('#url').value = ''
  $('#file').value = ''
  preview()
  updateEditor()
  saveDraft()
}
async function loadImage(value) {
  const request = ++imageTask
  if (!value) {
    chooseArt('plain')
    return
  }
  previewPending = true
  try {
    let url = value
    if (typeof value === 'string') C.check(C.validURL(value), 'Gib eine vollständige HTTPS-Bildadresse ein.')
    else {
      C.check(
        /^image\/(png|jpeg|webp|gif)$/.test(value.type) && value.size <= 12 * 1024 * 1024,
        'Wähle ein PNG-, JPEG-, GIF- oder WebP-Bild bis 12 MB.',
      )
      url = URL.createObjectURL(value)
    }
    const pic = new Image()
    pic.referrerPolicy = 'no-referrer'
    pic.src = url
    try {
      await Promise.race([pic.decode(), new Promise((_, no) => setTimeout(no, 10000))])
    } catch {
      throw Error('Das Bild konnte nicht geladen werden. Prüfe Datei oder Adresse.')
    } finally {
      if (typeof value !== 'string') URL.revokeObjectURL(url)
    }
    if (request !== imageTask) return
    if (typeof value !== 'string') {
      const canvas = document.createElement('canvas'),
        scale = Math.min(1, 1600 / Math.max(pic.width, pic.height))
      canvas.width = Math.max(1, pic.width * scale)
      canvas.height = Math.max(1, pic.height * scale)
      canvas.getContext('2d').drawImage(pic, 0, 0, canvas.width, canvas.height)
      url = canvas.toDataURL('image/webp', 0.84)
      $('#url').value = ''
    }
    selectedImage = url
    chosenArt = 'plain'
    preview()
    updateEditor()
    saveDraft()
  } catch (err) {
    if (request === imageTask) error(err)
  } finally {
    if (request === imageTask) previewPending = false
  }
}
async function commit(list, prefs = preferences, eraseCopies = false, skipCopy = false) {
  await Vault.save(list, prefs, eraseCopies, skipCopy)
  events = list
  preferences = prefs
  demo = false
  storageError = ''
}
async function saveEditor() {
  C.check(!storageError, 'Prüfe zuerst den lokalen Bestand in der Datenrettung.')
  C.check(!previewPending, 'Das Bild wird noch geprüft. Speichere gleich noch einmal.')
  const url = formVal('url').trim()
  C.check(!url || url === selectedImage, 'Prüfe die Bildadresse oder entferne sie.')
  C.check(!$('#time').validity.badInput, 'Vervollständige die Uhrzeit.')
  C.check(!$('#refDate').validity.badInput, 'Vervollständige das Referenzdatum.')
  const e = C.event(readEditor())
  await commit([...(demo ? [] : events.filter((x) => x.id !== e.id)), e])
  Vault.local('draft', null)
  close()
  reset()
  page = 'home'
  draw()
  toast('Ereignis gespeichert')
}
