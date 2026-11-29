import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesEventFilter, normalizeSearchText } from '../app/event-filter.mjs';

test('findet deutsche Sonderzeichen und mehrteilige Eingaben nach der dokumentierten UND-Regel', () => {
  const event = { name: 'Müllers große Reise', desc: 'Straße zum Südsee-Urlaub', kind: 'all-day' };
  const model = { isPast: false };
  assert.equal(normalizeSearchText('MÜLLER ß'), 'muller ss');
  for (const variant of ['GROẞE', 'Große', 'grosse']) {
    const terms = [normalizeSearchText(variant)];
    assert.equal(matchesEventFilter(event, model, { terms, time: 'all', kind: 'all' }), true);
  }
  assert.equal(matchesEventFilter(event, model, { terms: ['muller', 'strasse'], time: 'all', kind: 'all' }), true);
  assert.equal(matchesEventFilter(event, model, { terms: ['muller', 'feier'], time: 'all', kind: 'all' }), false);
});

test('kombiniert Zeitlagen- und Artfilter ohne Datenänderung', () => {
  const allDay = { name: 'Urlaub', desc: '', kind: 'all-day' };
  const timed = { name: 'Termin', desc: '', kind: 'timed' };
  assert.equal(matchesEventFilter(allDay, { isPast: false }, { terms: [], time: 'future', kind: 'all-day' }), true);
  assert.equal(matchesEventFilter(timed, { isPast: false }, { terms: [], time: 'future', kind: 'all-day' }), false);
  assert.equal(matchesEventFilter(allDay, { isPast: true }, { terms: [], time: 'future', kind: 'all-day' }), false);
});
