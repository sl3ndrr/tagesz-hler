/* Calendar arithmetic and file formats. No DOM access. */
const Tage = (() => {
  const T = globalThis.Temporal || globalThis.temporal?.Temporal || require('./assets/temporal.js').Temporal
  const labels = {
    years: 'Jahre',
    months: 'Monate',
    weeks: 'Wochen',
    days: 'Tage',
    hours: 'Stunden',
    minutes: 'Minuten',
    seconds: 'Sekunden',
  }
  const units = Object.keys(labels)
  const arts = ['sea', 'party', 'show', 'alps', 'flora', 'city', 'study', 'plain']
  const choices = {
    theme: ['system', 'light', 'dark'],
    color: ['purple', 'blue', 'green', 'orange'],
    view: ['cards', 'compact'],
  }
  const prefs = { theme: 'system', color: 'purple', view: 'cards' }
  const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const day = (value) => T.PlainDate.from(value)
  const today = () => T.Now.plainDateISO().toString()
  const at = (ms, tz) => T.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(tz)
  function check(condition, message) {
    if (!condition) throw new Error(message)
  }
  function validDate(value) {
    try {
      return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && day(value).year > 0
    } catch {
      return false
    }
  }
  function resolve(date, time, tz = zone(), which = 'earlier', annual = false) {
    const wall = day(date).toPlainDateTime(time || '00:00')
    const first = wall.toZonedDateTime(tz, { disambiguation: 'earlier' })
    const last = wall.toZonedDateTime(tz, { disambiguation: 'later' })
    const gap = !wall.equals(first.toPlainDateTime())
    check(
      !gap || annual || !time,
      'Diese Uhrzeit gibt es wegen der Zeitumstellung nicht. Wähle eine andere Uhrzeit.',
    )
    return {
      stamp: gap || which === 'later' ? last : first,
      ambiguous: !gap && !first.equals(last),
      first,
      last,
    }
  }
  const isAnnual = (e) => e.recurrence === 'yearly'
  function occurrence(e, now = Date.now()) {
    const timed = !!e.time,
      annual = isAnnual(e),
      tz = timed ? e.timeZone : zone()
    const base = day(e.date),
      here = at(now, tz)
    const point = (date) => (timed ? resolve(date, e.time, tz, e.disambiguation, true).stamp : date)
    const get = (year) => point(base.with({ year }))
    const current = timed ? here : here.toPlainDate()
    const scalar = (d) => (timed ? d.epochMilliseconds : d.toZonedDateTime('UTC').epochMilliseconds)
    const n = scalar(current)
    let year = annual ? Math.max(here.year, base.year) : base.year,
      target = get(year)
    const passed = () => (timed ? scalar(target) <= n : scalar(target) < n)
    if (annual && passed()) target = get(++year)
    const start = annual
      ? get(year - 1)
      : e.refDate
        ? timed
          ? resolve(e.refDate, '', tz).stamp
          : day(e.refDate)
        : null
    const progress = start
      ? Math.min(1, Math.max(0, (n - scalar(start)) / (scalar(target) - scalar(start))))
      : null
    const past = passed()
    return {
      e,
      target,
      current,
      past,
      progress,
      today: !timed && scalar(target) === n,
      date: (timed ? target.toPlainDate() : target).toString(),
      sort: timed ? scalar(target) : target.toZonedDateTime(tz).epochMilliseconds,
    }
  }
  function ordered(events, now) {
    return events
      .map((e) => occurrence(e, now))
      .sort((a, b) =>
        a.past !== b.past
          ? a.past - b.past
          : (a.past ? b.sort - a.sort : a.sort - b.sort) || a.e.name.localeCompare(b.e.name, 'de'),
      )
  }
  // Calendar units use clamped anniversaries. Sub-day units consume real elapsed seconds.
  function diff(from, to, selected) {
    const ms = (d) => d.epochMilliseconds ?? d.toZonedDateTime('UTC').epochMilliseconds
    if (ms(from) > ms(to)) [from, to] = [to, from]
    const result = {}
    for (const unit of units.slice(0, 4)) {
      if (!selected.includes(unit)) continue
      const a = from.toPlainDate?.() || from,
        b = to.toPlainDate?.() || to
      let v =
        unit === 'years'
          ? b.year - a.year
          : unit === 'months'
            ? (b.year - a.year) * 12 + b.month - a.month
            : Math.floor(a.until(b).days / (unit === 'weeks' ? 7 : 1))
      while (v > 0 && ms(from.add({ [unit]: v })) > ms(to)) v--
      result[unit] = v
      from = from.add({ [unit]: v })
    }
    let rest = Math.floor((ms(to) - ms(from)) / 1000)
    for (const [unit, step] of [
      ['hours', 3600],
      ['minutes', 60],
      ['seconds', 1],
    ])
      if (selected.includes(unit)) {
        result[unit] = Math.floor(rest / step)
        rest %= step
      }
    return result
  }
  function validURL(value) {
    try {
      const u = new URL(value)
      return u.protocol === 'https:' && !u.username && !u.password && value.length <= 4096
    } catch {
      return false
    }
  }
  function event(raw) {
    check(raw && typeof raw === 'object', 'Ein Eintrag ist beschädigt.')
    const {
      name,
      date,
      units: chosen,
      time = '',
      desc = '',
      refDate = '',
      recurrence = 'none',
      art = 'plain',
    } = raw
    // The previous app wrote JSON null when no background was selected.
    const img = raw.img ?? ''
    check(
      typeof name === 'string' && name.trim() && name.length <= 200,
      'Gib einen Namen mit höchstens 200 Zeichen ein.',
    )
    check(validDate(date), 'Gib ein gültiges Datum ein.')
    check(
      typeof desc === 'string' && desc.length <= 4000,
      'Die Beschreibung darf höchstens 4.000 Zeichen enthalten.',
    )
    check(
      typeof time === 'string' && (!time || /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)),
      'Prüfe die Uhrzeit.',
    )
    const kind = time ? 'timed' : 'all-day'
    check(
      (raw.kind ?? kind) === kind && ['yearly', 'none'].includes(recurrence) && arts.includes(art),
      'Unbekannte Ereignisart oder unbekanntes Motiv.',
    )
    check(
      Array.isArray(chosen) && chosen.length && chosen.every((u) => units.includes(u)),
      'Wähle mindestens eine Zeiteinheit aus.',
    )
    check(
      !refDate || recurrence !== 'yearly',
      'Entferne das Referenzdatum. Der Jahresfortschritt wird automatisch berechnet.',
    )
    check(
      refDate === '' || (validDate(refDate) && refDate < date),
      'Das Referenzdatum muss vor dem Ereignisdatum liegen.',
    )
    check(
      typeof img === 'string' &&
        (!img ||
          validURL(img) ||
          (img.length <= 3500000 &&
            /^data:image\/(?:jpeg|png|webp|gif);base64,(?:\/9j\/|iVBORw0KGgo|UklGR|R0lGOD)[a-zA-Z0-9+/]+=*$/.test(
              img,
            ))),
      'Prüfe die Bilddatei oder verwende eine gültige HTTPS-Bildadresse.',
    )
    const timeZone = time ? raw.timeZone || zone() : '',
      disambiguation = time ? raw.disambiguation || 'earlier' : ''
    if (time) {
      check(
        ['earlier', 'later'].includes(disambiguation) &&
          typeof timeZone === 'string' &&
          /^[\w+\/:-]+$/.test(timeZone),
        'Ungültige Zeitzone.',
      )
      resolve(date, time, timeZone, disambiguation)
    }
    const id = String(raw.id ?? crypto.randomUUID())
    check(id.length && id.length <= 128 && !/[\r\n]/.test(id), 'Ungültige Kennung.')
    return {
      id,
      name: name.trim(),
      date,
      time,
      kind,
      desc,
      refDate,
      units: units.filter((x) => chosen.includes(x)),
      img,
      art,
      recurrence,
      timeZone,
      disambiguation,
    }
  }
  function parse(raw, rescue = false) {
    if (typeof raw === 'string') raw = JSON.parse(raw.replace(/^\uFEFF/, ''))
    const full = raw?.format === 'tageszaehler-backup'
    const list = Array.isArray(raw)
      ? raw
      : full && [1, 2, 3].includes(raw.version)
        ? raw.data?.events
        : [3, 4].includes(raw?.schemaVersion)
          ? raw.events
          : null
    check(
      Array.isArray(list) && list.length <= 1000,
      'Diese Datei enthält keine unterstützte Ereignisliste (maximal 1.000 Einträge).',
    )
    const settings = full ? raw.data.preferences : null
    if (full)
      check(
        Object.entries(choices).every(([k, all]) => all.includes(settings?.[k])),
        'Die Darstellungseinstellungen sind ungültig.',
      )
    const ids = new Set(),
      events = []
    for (const item of list) {
      try {
        const e = event(item)
        check(!ids.has(e.id), 'Die Datei enthält doppelte Kennungen.')
        ids.add(e.id)
        events.push(e)
      } catch (err) {
        if (!rescue) throw err
      }
    }
    return { events, preferences: settings, invalid: list.length - events.length }
  }
  const backup = (events, preferences) =>
    preferences
      ? {
          format: 'tageszaehler-backup',
          version: 3,
          createdAt: new Date().toISOString(),
          data: { events, preferences },
        }
      : { schemaVersion: 4, events }
  function ics(events) {
    const esc = (s) =>
      s
        .replace(/\\/g, '\\\\')
        .replace(/\r\n?|\n/g, '\\n')
        .replace(/[,;]/g, '\\$&')
    const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tageszaehler//DE', 'CALSCALE:GREGORIAN']
    for (const e of events) {
      const d = e.date.replaceAll('-', '')
      lines.push(
        'BEGIN:VEVENT',
        'UID:' + esc(e.id) + '@tageszaehler',
        'DTSTAMP:' + stamp(Date.now()),
        'SUMMARY:' + esc(e.name),
      )
      if (e.desc) lines.push('DESCRIPTION:' + esc(e.desc))
      if (!e.time) lines.push('DTSTART;VALUE=DATE:' + d)
      else if (isAnnual(e))
        lines.push('DTSTART;TZID=' + e.timeZone + ':' + d + 'T' + e.time.replaceAll(':', '').padEnd(6, '0'))
      else
        lines.push(
          'DTSTART:' + stamp(resolve(e.date, e.time, e.timeZone, e.disambiguation).stamp.epochMilliseconds),
        )
      if (isAnnual(e))
        lines.push('RRULE:FREQ=YEARLY' + (e.date.endsWith('02-29') ? ';BYMONTH=2;BYMONTHDAY=-1' : ''))
      lines.push('END:VEVENT')
    }
    const encoder = new TextEncoder()
    return [...lines, 'END:VCALENDAR', '']
      .map((line) => {
        let out = '',
          length = 0
        for (const ch of line) {
          const size = encoder.encode(ch).length
          if (length + size > 75) {
            out += '\r\n '
            length = 1
          }
          out += ch
          length += size
        }
        return out
      })
      .join('\r\n')
  }
  function samples() {
    const start = day(today())
    return [
      ['Amalfiküste', 12, 'sea', '10:30', 'Flug nach Neapel und weiter nach Positano.'],
      ['Leas Geburtstag', 24, 'party', '', 'Geschenk und Blumen besorgen.', true],
      ['Open-Air-Konzert', 39, 'show', '19:30', 'Ein Abend mit Freunden im Stadtpark.'],
      ['Wandern in Tirol', 63, 'alps', '', 'Drei Tage in den Bergen.'],
      ['Unser Jahrestag', 94, 'flora', '', 'Ein Tisch für zwei.', true],
      ['London-Trip', -16, 'city', '', 'Unser Wochenende an der Themse.'],
      ['Studienabschluss', -128, 'study', '', 'Abschlussfeier mit der Familie.'],
    ].map(([name, n, art, time, desc, annual]) =>
      event({
        name,
        id: 'demo-' + art,
        art,
        time,
        desc,
        recurrence: annual ? 'yearly' : 'none',
        units: art === 'sea' ? units.slice(3) : ['days'],
        date: start
          .add({ days: n })
          .subtract({ years: annual ? 6 : 0 })
          .toString(),
      }),
    )
  }
  return {
    T,
    day,
    today,
    zone,
    at,
    resolve,
    occurrence,
    ordered,
    diff,
    validDate,
    validURL,
    event,
    parse,
    backup,
    ics,
    units,
    labels,
    choices,
    prefs,
    arts,
    samples,
    isAnnual,
    check,
  }
})()
if (typeof module !== 'undefined') module.exports = Tage
