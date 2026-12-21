/* One transactional store per deployment. Retain the previous three states. */
const Vault = (() => {
  const namespace = 'tageszaehler:' + encodeURIComponent(new URL('./', location.href).pathname) + ':'
  let db,
    revision = 0
  const getLocal = (k) => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  }
  function local(k, value) {
    const key = namespace + k
    if (arguments.length === 1) {
      try {
        return JSON.parse(getLocal(key))
      } catch {
        return null
      }
    }
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  }
  async function init() {
    db = await new Promise((ok, fail) => {
      const req = indexedDB.open(namespace + 'v3', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('states')
      req.onsuccess = () => ok(req.result)
      req.onerror = () => fail(req.error)
    })
    const current = await read('current')
    if (current) {
      revision = current.rev
      return { ...Tage.parse(current.doc), demo: false }
    }
    const legacy = getLocal(namespace + 'events')
    if (legacy) {
      try {
        const { events } = Tage.parse(legacy)
        const preferences = { ...Tage.prefs }
        for (const [key, allowed] of Object.entries(Tage.choices)) {
          const val = getLocal(namespace + key)
          if (allowed.includes(val)) preferences[key] = val
        }
        await save(events, preferences)
        return { events, preferences, demo: false }
      } catch {
        throw Error('Alte Daten gefunden. Öffne die Datenrettung in den Einstellungen.')
      }
    }
    return { events: Tage.samples(), preferences: local('demoPrefs') || Tage.prefs, demo: true }
  }
  function read(k) {
    return new Promise((ok, fail) => {
      const req = db.transaction('states').objectStore('states').get(k)
      req.onsuccess = () => ok(req.result)
      req.onerror = () => fail(req.error)
    })
  }
  function save(events, preferences, clearCopies = false, skipCopy = false) {
    const doc = Tage.backup(events, preferences)
    Tage.check(
      events.length <= 1000 && new Blob([JSON.stringify(doc)]).size <= 24 * 1024 * 1024,
      'Der Bestand ist zu groß. Maximal 1.000 Termine und 24 MB.',
    )
    return new Promise((ok, fail) => {
      const tx = db.transaction('states', 'readwrite'),
        store = tx.objectStore('states')
      const req = store.get('current')
      req.onsuccess = () => {
        const previous = req.result
        if ((previous?.rev || 0) !== revision) {
          tx.abort()
          fail(Error('Ein anderer Tab hat Daten geändert. Bitte lade die Seite neu.'))
          return
        }
        if (clearCopies) store.delete('copies')
        else if (previous && !skipCopy) {
          const history = store.get('copies')
          history.onsuccess = () => store.put([previous.doc, ...(history.result || [])].slice(0, 3), 'copies')
        }
        store.put({ rev: revision + 1, doc }, 'current')
      }
      tx.oncomplete = () => {
        revision++
        ok()
      }
      tx.onabort = () => fail(Error('Speichern fehlgeschlagen. Prüfe den freien Speicherplatz.'))
    })
  }
  async function copies() {
    const items = []
    if (db) {
      const live = await read('current')
      if (live) items.push({ name: 'Aktiver Bestand', doc: live.doc })
      for (const doc of (await read('copies')) || [])
        items.push({ name: 'Rettungskopie · ' + new Date(doc.createdAt).toLocaleString('de-DE'), doc })
    }
    for (const key of [
      namespace + 'events',
      'events',
      namespace + 'events:quarantine:v1',
      'tageszaehler:events:quarantine:v1',
    ]) {
      const text = getLocal(key)
      if (!text) continue
      const add = (doc) => items.push({ name: 'Frühere Version · ' + key, doc })
      try {
        const obj = JSON.parse(text)
        if (key.includes('quarantine') && Array.isArray(obj)) obj.forEach((entry) => add(entry.raw ?? entry))
        else if (key !== 'events' || (Array.isArray(obj) && obj[0]?.units)) add(text)
      } catch {
        if (key !== 'events') add(text)
      }
    }
    return items
  }
  return { init, save, copies, local }
})()
