import { ALLOWED_UNITS, DATA_LIMITS, DATA_SCHEMA_VERSION } from './config.mjs';
import { compareDateKeys, getSystemTimeZone, isValidDateInput, isValidTimeInput, isValidTimeZone, resolveAnnualDateTime, resolveStartOfZonedDay, resolveZonedDateTime } from './calendar.mjs';
import { normalizeImageSource } from './image-data.mjs';

/* ── DATA MODEL ── */
function createEventId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const random = Math.random().toString(36).slice(2, 12);
  return `${Date.now().toString(36)}-${random}`;
}

function hashString(value) {
  let fnv = 0x811c9dc5;
  let djb = 5381;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    fnv ^= code;
    fnv = Math.imul(fnv, 0x01000193);
    djb = Math.imul(djb, 33) ^ code;
  }
  return `${value.length.toString(36)}-${(fnv >>> 0).toString(16).padStart(8, '0')}-${(djb >>> 0).toString(16).padStart(8, '0')}`;
}

function isQuotaExceededError(error) {
  return error instanceof DOMException && (
    error.name === 'QuotaExceededError' ||
    error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    error.code === 22 || error.code === 1014
  );
}

function ensureUniqueEventIds(list) {
  const reserved = new Set(list.map(event => event.id));
  const seen = new Set();
  return list.map((event, index) => {
    let id = event.id;
    if (!id || seen.has(id)) {
      const base = `legacy-${index.toString(36)}`;
      id = base;
      for (let suffix = 1; reserved.has(id) || seen.has(id); suffix++) id = `${base}-${suffix}`;
    }
    seen.add(id);
    return id === event.id ? event : { ...event, id };
  });
}

function utf8ByteLength(value) {
  return new TextEncoder().encode(value).byteLength;
}

function serializeEventCollection(events, formatted = false) {
  // Alte Clients lehnen die v3-Hülle ab, statt Wiederholungsfelder wegzuschreiben.
  const document = events.some(event => event.recurrence === 'yearly')
    ? { schemaVersion: DATA_SCHEMA_VERSION, events }
    : events;
  return JSON.stringify(document, null, formatted ? 2 : undefined);
}

function hasOnlyKeys(value, keys) {
  return Object.keys(value).every(key => keys.includes(key));
}

function normalizeEventDocument(raw, options = {}) {
  if (Array.isArray(raw)) return normalizeEventCollection(raw, options);
  if (!raw || typeof raw !== 'object' || raw.schemaVersion !== DATA_SCHEMA_VERSION ||
      !hasOnlyKeys(raw, ['schemaVersion', 'events']) || !Array.isArray(raw.events)) {
    return { ok: false, code: 'unsupported-schema', events: [], invalidCount: 0 };
  }
  return normalizeEventCollection(raw.events, options);
}

function hasOptionalString(raw, key) {
  return Object.prototype.hasOwnProperty.call(raw, key) && raw[key] != null;
}

function readOptionalString(raw, key) {
  if (!hasOptionalString(raw, key)) return '';
  return typeof raw[key] === 'string' ? raw[key] : null;
}

function normalizeEventId(raw, { regenerateId = false } = {}) {
  const hasId = hasOptionalString(raw, 'id');
  if (hasId && typeof raw.id !== 'string' && !(typeof raw.id === 'number' && Number.isFinite(raw.id))) return null;
  const rawId = hasId ? String(raw.id) : '';
  if (regenerateId) return createEventId();
  if (!rawId.trim() || rawId.length > DATA_LIMITS.maxIdChars) return '';
  return rawId;
}

function normalizeEvent(raw, { regenerateId = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!hasOnlyKeys(raw, ['id', 'name', 'kind', 'date', 'time', 'timeZone', 'disambiguation', 'refDate', 'desc', 'units', 'img', 'recurrence'])) return null;
  if (Object.prototype.hasOwnProperty.call(raw, 'recurrence') && !['none', 'yearly'].includes(raw.recurrence)) return null;
  const annual = raw.recurrence === 'yearly';
  const recurrence = annual ? { recurrence: 'yearly' } : {};
  if (typeof raw.name !== 'string' || raw.name.length > DATA_LIMITS.maxNameChars) return null;
  if (raw.desc != null && (typeof raw.desc !== 'string' || raw.desc.length > DATA_LIMITS.maxDescriptionChars)) return null;
  if (!Array.isArray(raw.units) || raw.units.length === 0 || raw.units.length > ALLOWED_UNITS.length * 2) return null;
  if (raw.img != null && (typeof raw.img !== 'string' || raw.img.length > DATA_LIMITS.maxImageSourceChars)) return null;

  const name = raw.name.trim();
  const date = typeof raw.date === 'string' ? raw.date : '';
  const time = readOptionalString(raw, 'time');
  const refDate = readOptionalString(raw, 'refDate');
  const desc = typeof raw.desc === 'string' ? raw.desc.trim() : '';
  const id = normalizeEventId(raw, { regenerateId });
  const units = ALLOWED_UNITS.filter(unit => raw.units.includes(unit));
  const img = normalizeImageSource(raw.img);
  const inferredKind = time === '' ? 'all-day' : 'timed';
  const kind = raw.kind == null ? inferredKind : raw.kind;
  const hasRefDate = refDate !== '';

  if (time == null || refDate == null || id == null || !name || !isValidDateInput(date) || !isValidTimeInput(time) || (hasRefDate && !isValidDateInput(refDate)) || units.length === 0) return null;
  if (!['all-day', 'timed'].includes(kind) || kind !== inferredKind) return null;
  if (raw.img && !img) return null;
  if (annual && hasRefDate) return null;

  if (kind === 'all-day') {
    if (annual && ((raw.timeZone != null && raw.timeZone !== '') || (raw.disambiguation != null && raw.disambiguation !== ''))) return null;
    if (hasRefDate && compareDateKeys(refDate, date) >= 0) return null;
    return { id, name, kind, date, time: '', timeZone: '', disambiguation: '', refDate, desc, units, img, ...recurrence };
  }

  if (raw.timeZone != null && typeof raw.timeZone !== 'string') return null;
  if (annual && !raw.timeZone) return null;
  const timeZone = raw.timeZone ? raw.timeZone : getSystemTimeZone();
  if (!isValidTimeZone(timeZone)) return null;
  if (raw.disambiguation != null && !['earlier', 'later'].includes(raw.disambiguation)) return null;
  const disambiguation = raw.disambiguation || 'earlier';
  const target = annual
    ? resolveAnnualDateTime(date, time, timeZone, disambiguation)
    : resolveZonedDateTime(date, time, timeZone, disambiguation);
  if (!target.ok) return null;

  if (hasRefDate) {
    const reference = resolveStartOfZonedDay(refDate, timeZone);
    if (!reference || reference.instant >= target.instant) return null;
  }

  return { id, name, kind, date, time, timeZone, disambiguation, refDate, desc, units, img, ...recurrence };
}

function normalizeEventCollection(rawEvents, { regenerateIds = false } = {}) {
  if (!Array.isArray(rawEvents)) return { ok: false, code: 'not-an-array', events: [], invalidCount: 0 };
  if (rawEvents.length > DATA_LIMITS.maxEvents) return { ok: false, code: 'too-many-events', events: [], invalidCount: rawEvents.length };

  const normalized = [];
  let invalidCount = 0;
  let totalImageChars = 0;

  rawEvents.forEach(raw => {
    let event = null;
    try {
      event = normalizeEvent(raw, { regenerateId: regenerateIds });
    } catch (_) {
      event = null;
    }
    if (!event) {
      invalidCount++;
      return;
    }
    totalImageChars += event.img?.length || 0;
    normalized.push(event);
  });

  if (totalImageChars > DATA_LIMITS.maxTotalImageChars) {
    return { ok: false, code: 'images-too-large', events: [], invalidCount };
  }

  const events = ensureUniqueEventIds(normalized);
  let formattedExport;
  try {
    formattedExport = serializeEventCollection(events, true);
  } catch (_) {
    return { ok: false, code: 'serialization', events: [], invalidCount };
  }
  if (utf8ByteLength(formattedExport) > DATA_LIMITS.maxEventDataBytes) {
    return { ok: false, code: 'data-too-large', events: [], invalidCount };
  }

  return {
    ok: true,
    events,
    invalidCount,
    totalImageChars
  };
}

function freezeEvents(list) {
  return Object.freeze(list.map(event => Object.freeze({ ...event, units: Object.freeze([...event.units]) })));
}

function eventsEqual(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  return JSON.stringify(left) === JSON.stringify(right);
}

export { createEventId, hashString, isQuotaExceededError, utf8ByteLength, serializeEventCollection, hasOnlyKeys, normalizeEventDocument, normalizeEvent, normalizeEventCollection, freezeEvents, eventsEqual };
