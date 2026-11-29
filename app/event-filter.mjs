function normalizeSearchText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('de-DE')
    .replace(/ß/g, 'ss')
    .trim();
}

function matchesEventFilter(event, model, filter) {
  if (filter.kind !== 'all' && event.kind !== filter.kind) return false;
  if (filter.time === 'future' && model.isPast) return false;
  if (filter.time === 'past' && !model.isPast) return false;
  if (!filter.terms.length) return true;
  const haystack = normalizeSearchText(`${event.name} ${event.desc}`);
  return filter.terms.every(term => haystack.includes(term));
}

export { normalizeSearchText, matchesEventFilter };
