import assert from 'node:assert/strict';
import test from 'node:test';
import { EventListModelCache, getCachedViewDifference } from '../app/event-list-model.mjs';
import { createEventTimeModel } from '../app/calendar.mjs';

function event(id, patch = {}) {
  return {
    id, name: `Ereignis ${id}`, kind: 'timed', date: '2030-01-01', time: '12:00',
    timeZone: 'Europe/Berlin', disambiguation: 'earlier', refDate: '', img: '', units: ['days'],
    ...patch
  };
}

function prepare(cache, events, patch = {}, createModel) {
  return cache.prepare(events, {
    nowTime: 1000,
    viewerTimeZone: 'Europe/Berlin',
    viewerToday: '2030-01-01',
    forceTemporal: false,
    ...patch
  }, createModel);
}

test('bereitet bei einer Einzeländerung nur das betroffene synthetische Ereignis neu vor', () => {
  const cache = new EventListModelCache();
  let calls = 0;
  const createModel = item => ({ id: item.id, version: ++calls });
  const initial = [event('a'), event('b'), event('c')];

  prepare(cache, initial, {}, createModel);
  assert.equal(calls, 3);
  const changed = initial.map(item => item.id === 'b' ? event('b', { name: 'Geändert' }) : { ...item });
  const result = prepare(cache, changed, {}, createModel);

  assert.equal(calls, 4);
  assert.equal(result.stats.modelCalculations, 1);
  assert.equal(result.stats.reusedModels, 2);
  assert.equal(result.stats.removedEntries, 0);
  assert.equal(result.stats.temporalChanged, false);
  assert.equal(result.prepared.find(item => item.event.id === 'a').model.version, 1);
  assert.equal(result.prepared.find(item => item.event.id === 'b').model.version, 4);
});

test('grenzt Modellzwischenwerte auf aktive Ereignisse ein und skaliert bei großen Sammlungen', () => {
  const cache = new EventListModelCache();
  let calls = 0;
  const createModel = item => ({ id: item.id, version: ++calls });
  const initial = Array.from({ length: 400 }, (_, index) => event(`e-${index}`));

  prepare(cache, initial, {}, createModel);
  const changed = initial.map(item => item.id === 'e-211' ? event(item.id, { units: ['hours'] }) : { ...item });
  const oneChange = prepare(cache, changed, {}, createModel);
  assert.equal(oneChange.stats.modelCalculations, 1);
  assert.equal(oneChange.stats.reusedModels, 399);

  const withoutDeleted = changed.filter(item => item.id !== 'e-399');
  const deletion = prepare(cache, withoutDeleted, {}, createModel);
  assert.equal(deletion.stats.removedEntries, 1);
  assert.equal(cache.entries.has('e-399'), false);
  assert.equal(cache.entries.size, 399);
});

test('Zeit-, Tages- und Zeitzonenwechsel invalidieren die wiederverwendeten Modelle', () => {
  const cache = new EventListModelCache();
  let calls = 0;
  const createModel = item => ({ id: item.id, version: ++calls });
  const events = Array.from({ length: 5 }, (_, index) => event(`t-${index}`));

  prepare(cache, events, {}, createModel);
  const sameStep = prepare(cache, events.map(item => ({ ...item })), {}, createModel);
  assert.equal(sameStep.stats.modelCalculations, 0);
  assert.equal(sameStep.stats.reusedModels, 5);

  const midnight = prepare(cache, events, { viewerToday: '2030-01-02' }, createModel);
  assert.equal(midnight.stats.modelCalculations, 5);
  const zone = prepare(cache, events, { viewerTimeZone: 'America/New_York', viewerToday: '2030-01-01' }, createModel);
  assert.equal(zone.stats.modelCalculations, 5);
  const clock = prepare(cache, events, { forceTemporal: true }, createModel);
  assert.equal(clock.stats.modelCalculations, 5);
});

test('teilt berechnete Differenzen innerhalb eines Aktualisierungsschritts', () => {
  const sample = event('difference', { units: ['seconds'] });
  const now = Date.parse('2030-01-01T09:00Z');
  const view = { event: sample, model: createEventTimeModel(sample, now), differenceCalculations: 0 };
  const first = getCachedViewDifference(view, now);
  assert.equal(getCachedViewDifference(view, now), first);
  assert.equal(view.differenceCalculations, 1);
  assert.notDeepEqual(getCachedViewDifference(view, now + 1000), first);
  assert.equal(view.differenceCalculations, 2);
});

test('ein nur ausgefiltertes Modell bleibt bis zur Zeitgrenze im Cache', () => {
  const cache = new EventListModelCache();
  const eventTime = Date.parse('2030-01-01T11:00Z');
  const sample = event('filter');
  const createModel = (item, now, zone) => createEventTimeModel(item, now, zone);
  const before = prepare(cache, [sample], { nowTime: eventTime - 2000 }, createModel);
  const filtered = before.prepared.filter(() => false);
  assert.equal(filtered.length, 0);
  const stillBefore = prepare(cache, [sample], { nowTime: eventTime - 1000 }, createModel);
  assert.equal(stillBefore.prepared[0].model, before.prepared[0].model);
  assert.equal(stillBefore.stats.modelCalculations, 0);
  const after = prepare(cache, [sample], { nowTime: eventTime }, createModel);
  assert.equal(after.prepared[0].model.isPast, true);
  assert.equal(after.stats.modelCalculations, 1);
});
