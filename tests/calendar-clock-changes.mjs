import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import * as calendar from '../app/calendar.mjs';
import { loadUi } from './helpers/ui-context.mjs';

function uiFixture({ document, ...globals } = {}) {
  const context = vm.createContext({
    URL, window: { matchMedia: () => ({ matches: false }) },
    document: { getElementById: () => ({}), querySelectorAll: () => [], querySelector: () => null, ...document },
    ...globals
  });
  loadUi(context, 'https://example.test/calendar/app.js');
  return { context, run: code => vm.runInContext(code, context) };
}

const allUnits = ['years', 'months', 'weeks', 'days', 'hours', 'minutes', 'seconds'];

function values(diff) {
  return Object.fromEntries(diff.map(part => [part.unit, part.val]));
}

function parts(value) {
  return { ...value };
}

function zonedInstant(date, time, zone, disambiguation = 'earlier') {
  const result = calendar.resolveZonedDateTime(date, time, zone, disambiguation);
  assert.equal(result.ok, true, `${date} ${time} in ${zone} muss auflösbar sein`);
  return result.instant;
}

test('bewahrt beide Instanzen einer wiederholten Stunde bei Nulladdition', () => {
  const first = zonedInstant('2026-10-25', '02:30', 'Europe/Berlin', 'earlier');
  const second = zonedInstant('2026-10-25', '02:30', 'Europe/Berlin', 'later');

  assert.notEqual(first, second);
  for (const instant of [first, second]) {
    for (const unit of ['years', 'months', 'days']) {
      assert.equal(calendar.addZonedCalendarUnit(instant, 0, unit, 'Europe/Berlin'), instant);
    }
    assert.deepEqual(values(calendar.getDiff(instant, instant, allUnits)), {
      years: 0, months: 0, weeks: 0, days: 0, hours: 0, minutes: 0, seconds: 0
    });
  }
});

test('behält einen absoluten Minutenabstand in der zweiten Fold-Instanz bei', () => {
  const second = zonedInstant('2026-10-25', '02:30', 'Europe/Berlin', 'later');
  assert.deepEqual(values(calendar.getDiff(second + 60_000, second, allUnits)), {
    years: 0, months: 0, weeks: 0, days: 0, hours: 0, minutes: 1, seconds: 0
  });
});

test('verwendet bei Kalenderaddition in eine DST-Lücke die kompatibel verschobene Uhrzeit', () => {
  const start = zonedInstant('2026-03-28', '02:30', 'Europe/Berlin');
  const shifted = calendar.addZonedCalendarUnit(start, 1, 'days', 'Europe/Berlin');

  assert.deepEqual(
    parts(calendar.getZonedParts(shifted, 'Europe/Berlin')),
    { year: 2026, month: 3, day: 29, hour: 3, minute: 30, second: 0 }
  );
  assert.deepEqual(values(calendar.getDiff(shifted, start, ['days', 'hours', 'minutes'])), {
    days: 1, hours: 0, minutes: 0
  });
});

test('behält die bestehende frühere Wahl bei Addition in eine Fold-Stunde bei', () => {
  const start = zonedInstant('2026-10-24', '02:30', 'Europe/Berlin');
  const added = calendar.addZonedCalendarUnit(start, 1, 'days', 'Europe/Berlin');
  const firstFold = zonedInstant('2026-10-25', '02:30', 'Europe/Berlin', 'earlier');

  assert.equal(added, firstFold);
});

test('klemmt Monatsenden und Schalttage weiterhin kalendergerecht', () => {
  const januaryEnd = zonedInstant('2025-01-31', '12:00', 'Europe/Berlin');
  const leapDay = zonedInstant('2024-02-29', '12:00', 'Europe/Berlin');

  assert.deepEqual(parts(calendar.getZonedParts(
    calendar.addZonedCalendarUnit(januaryEnd, 1, 'months', 'Europe/Berlin'),
    'Europe/Berlin'
  )), { year: 2025, month: 2, day: 28, hour: 12, minute: 0, second: 0 });
  assert.deepEqual(parts(calendar.getZonedParts(
    calendar.addZonedCalendarUnit(leapDay, 1, 'years', 'Europe/Berlin'),
    'Europe/Berlin'
  )), { year: 2025, month: 2, day: 28, hour: 12, minute: 0, second: 0 });
});

function createTemporalTrackerContext() {
  let timeZone = 'Europe/Berlin';
  const { context, run } = uiFixture({ performance: { now: () => 0 } });
  context.getSystemTimeZone = () => timeZone;
  return { Tracker: run('TemporalContextTracker'), setTimeZone: value => { timeZone = value; } };
}

test('erkennt Vorwärts- und Rückwärtssprünge der sichtbaren Systemuhr', () => {
  const { Tracker } = createTemporalTrackerContext();
  const start = Date.UTC(2026, 5, 1, 12);
  const tracker = new Tracker(start, 1000);

  assert.equal(tracker.observe(start + 30_000, 31_000).changed, false);
  const forward = tracker.observe(start + 2 * 86_400_000, 61_000);
  assert.equal(forward.changed, true);
  assert.equal(forward.clockJumped, true);
  assert.equal(forward.markerChanged, true);

  tracker.reset(start, 1000);
  const backward = tracker.observe(start - 3_600_000, 31_000);
  assert.equal(backward.changed, true);
  assert.equal(backward.clockJumped, true);
});

test('erkennt Mitternacht und einen Wechsel der Systemzeitzone', () => {
  const { Tracker, setTimeZone } = createTemporalTrackerContext();
  const beforeMidnight = Date.UTC(2026, 5, 1, 21, 59, 50);
  const tracker = new Tracker(beforeMidnight, 1000);

  const midnight = tracker.observe(beforeMidnight + 20_000, 21_000);
  assert.equal(midnight.changed, true);
  assert.equal(midnight.clockJumped, false);
  assert.equal(midnight.markerChanged, true);

  tracker.reset(beforeMidnight, 1000);
  setTimeZone('America/New_York');
  const zone = tracker.observe(beforeMidnight + 30_000, 31_000);
  assert.equal(zone.changed, true);
  assert.equal(zone.clockJumped, false);
  assert.equal(zone.markerChanged, true);
});

function createCadenceContext() {
  const state = {
    detailOpen: false,
    detailEvent: null,
    listNeedsSeconds: false
  };
  const { run } = uiFixture({
    liveStore: { getEvent: () => state.detailEvent },
    liveRenderer: { needsSecondUpdates: () => state.listNeedsSeconds },
    document: { getElementById: () => ({ classList: { contains: () => state.detailOpen } }) }
  });
  run('eventStore = liveStore; eventRenderer = liveRenderer;');
  return { interval: run('getLiveUpdateIntervalMs'), sheetState: run('sheetState'), state };
}

test('verwendet für leere und reine Ganztagslisten keinen Sekundentakt', () => {
  const { interval, sheetState, state } = createCadenceContext();
  assert.equal(interval(), 30_000);
  state.detailOpen = true;
  sheetState.detailId = 'all-day';
  state.detailEvent = { kind: 'all-day', units: ['days'], refDate: '' };
  assert.equal(interval(), 30_000);
});

test('aktiviert den Sekundentakt nur für sichtbaren Sekunden- oder Fortschrittsbedarf', () => {
  const { interval, sheetState, state } = createCadenceContext();
  state.listNeedsSeconds = true;
  assert.equal(interval(), 1000);

  state.listNeedsSeconds = false;
  state.detailOpen = true;
  sheetState.detailId = 'timed';
  state.detailEvent = { kind: 'timed', units: ['minutes'], refDate: '' };
  assert.equal(interval(), 30_000);

  state.detailEvent = { kind: 'timed', units: ['seconds'], refDate: '' };
  assert.equal(interval(), 1000);
  state.detailEvent = { kind: 'timed', units: ['minutes'], refDate: '2026-01-01' };
  assert.equal(interval(), 1000);
});

test('bewertet nur sichtbare Karten als sekündlich aktualisierungsbedürftig', () => {
  const { run } = uiFixture();
  const renderer = Object.create(run('EventListRenderer').prototype);
  renderer.views = new Map([
    ['hidden', {
      isVisible: false,
      event: { kind: 'timed', units: ['seconds'], refDate: '' }
    }],
    ['all-day', {
      isVisible: true,
      event: { kind: 'all-day', units: ['seconds'], refDate: '2026-01-01' }
    }]
  ]);
  assert.equal(renderer.needsSecondUpdates(), false);

  renderer.views.set('visible', {
    isVisible: true,
    event: { kind: 'timed', units: ['minutes'], refDate: '2026-01-01' }
  });
  assert.equal(renderer.needsSecondUpdates(), true);
});

test('pausiert den Live-Timer verborgen und prüft beim Wiedereinblenden sofort', () => {
  let nextTimerId = 0;
  const timers = new Map();
  const listeners = new Map();
  const document = {
    hidden: false,
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: type => listeners.delete(type)
  };
  const { context, run } = uiFixture({
    Date,
    Math,
    document,
    setTimeout: (callback, delay) => {
      const id = ++nextTimerId;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout: id => timers.delete(id)
  });
  const Scheduler = run('SelfCorrectingScheduler');
  const calls = [];
  const scheduler = new Scheduler(force => calls.push(force), 30_000);
  scheduler.start();
  assert.deepEqual(calls, [true]);
  assert.equal(timers.size, 1);

  context.document.hidden = true;
  listeners.get('visibilitychange')();
  assert.equal(timers.size, 0);

  context.document.hidden = false;
  listeners.get('visibilitychange')();
  assert.deepEqual(calls, [true, true]);
  assert.equal(timers.size, 1);
});
