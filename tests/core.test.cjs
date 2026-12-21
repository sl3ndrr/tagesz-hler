process.env.TZ = 'Europe/Berlin'
const test = require('node:test')
const { strict: assert } = require('node:assert')
const c = require('../web/core.js')
const ev = (changes) => c.event({ name: 'Prüfung', date: '2024-02-29', units: ['days'], ...changes })
const epoch = (t) => Date.parse(t)
test('Pflichtfelder und Grenzen', () => {
  for (const bad of [
    { date: '' },
    { date: '2023-02-29' },
    { name: '  ' },
    { name: 'A'.repeat(201) },
    { desc: 'B'.repeat(4001) },
    { units: [] },
    { refDate: '2024-02-29' },
    { refDate: '2000-01-01', recurrence: 'yearly' },
    { img: 'javascript:1' },
  ])
    assert.throws(() => ev(bad))
  for (const date of ['1900-01-01', '2200-12-31']) assert.equal(ev({ date }).date, date)
})
test('Heute bleibt bei null, auch am Abend', () => {
  const x = c.occurrence(ev({}), epoch('2024-02-29T22:59:59Z'))
  assert.ok(x.today && !x.past)
  assert.deepEqual(c.diff(x.target, x.current, ['seconds']), { seconds: 0 })
})
test('29. Februar und automatischer Wechsel', () => {
  const e = ev({ recurrence: 'yearly' })
  const x = c.occurrence(e, epoch('2025-02-28T15:00Z'))
  assert.equal(x.date, '2025-02-28')
  assert.equal(x.progress, 1)
  assert.equal(c.occurrence(e, epoch('2027-03-01T10:00Z')).date, '2028-02-29')
})
test('Sommerzeit, Zeitlücke und doppelte Stunde', () => {
  const z = 'Europe/Berlin'
  assert.throws(() => c.resolve('2026-03-29', '02:30', z))
  const x = c.resolve('2026-10-25', '02:30', z)
  assert.ok(x.ambiguous)
  assert.equal(x.last.epochMilliseconds - x.first.epochMilliseconds, 3600000)
  const a = c.resolve('2026-03-29', '00:00', z).stamp,
    b = c.resolve('2026-03-30', '00:00', z).stamp
  assert.deepEqual(c.diff(a, b, ['hours']), { hours: 23 })
  assert.deepEqual(c.diff(a, b, ['days', 'hours']), { days: 1, hours: 0 })
})
test('Jahrestermin in Zeitlücke wird verschoben', () => {
  const e = ev({ date: '2025-03-29', time: '02:30', timeZone: 'Europe/Berlin', recurrence: 'yearly' })
  assert.equal(c.occurrence(e, epoch('2026-02-01T12:00Z')).target.hour, 3)
})
test('Zeitpunkt, Sortierung und Referenzdatum', () => {
  const e = ev({ date: '2026-02-02', time: '10:00', timeZone: 'UTC' })
  const n = epoch('2026-02-02T10:00Z')
  assert.ok(!c.occurrence(e, n - 1).past && c.occurrence(e, n).past)
  assert.equal(c.occurrence(ev({ date: '2026-02-03', refDate: '2026-02-01' }), n).progress, 0.5)
  assert.deepEqual(
    c.ordered([ev({ date: '2026-02-06' }), ev({}), e, ev({ date: '2026-02-03' })], n).map((x) => x.date),
    ['2026-02-03', '2026-02-06', '2026-02-02', '2024-02-29'],
  )
})
test('Rechner in beiden Richtungen, Einheiten überspringen, Monatsende', () => {
  const a = c.day('2024-01-31'),
    b = c.day('2024-02-29')
  assert.deepEqual(c.diff(b, a, ['months', 'days']), { months: 1, days: 0 })
  assert.deepEqual(c.diff(a, b, ['seconds']), { seconds: 29 * 86400 })
  assert.ok(Object.values(c.diff(a, a, c.units)).every((x) => x === 0))
})
test('Sicherung, Altformat, beschädigte Zeilen und ICS', () => {
  const e = ev({ name: 'Hallo, Welt; ä'.repeat(10), recurrence: 'yearly' })
  const backup = c.backup([e], c.prefs)
  assert.deepEqual(c.parse(JSON.stringify(backup)).events, [e])
  assert.equal(c.parse({ ...backup, version: 2 }).preferences.theme, 'system')
  assert.equal(c.parse({ schemaVersion: 3, events: [e] }).events[0].name, e.name)
  assert.throws(() => c.parse([e, {}]))
  assert.equal(c.parse([e, {}], true).invalid, 1)
  assert.throws(() => c.parse([e, e]))
  const cal = c.ics([e])
  assert.match(cal, /BYMONTHDAY=-1/)
  assert.ok(cal.split('\r\n').every((l) => Buffer.byteLength(l) <= 75))
})
