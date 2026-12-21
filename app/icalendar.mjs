import { annualDateInYear, parseDateKey, resolveAnnualDateTime, resolveZonedDateTime } from './calendar.mjs';
import { hashString, utf8ByteLength } from './event-data.mjs';

const ICALENDAR_PRODID = '-//Tageszaehler//Kalenderexport//DE';

function escapeICalendarText(value) {
  return String(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function foldICalendarLine(line) {
  const segments = [];
  let segment = '';
  let bytes = 0;
  let limit = 75;
  for (const character of line) {
    const characterBytes = utf8ByteLength(character);
    if (segment && bytes + characterBytes > limit) {
      segments.push(segment);
      segment = '';
      bytes = 0;
      limit = 74;
    }
    segment += character;
    bytes += characterBytes;
  }
  segments.push(segment);
  return segments.join('\r\n ');
}

function formatICalendarDate(dateKey) {
  return dateKey.replaceAll('-', '');
}

function formatICalendarLocalDateTime(dateKey, timeKey) {
  return `${formatICalendarDate(dateKey)}T${timeKey.replace(':', '')}00`;
}

function formatICalendarUtcDateTime(instant) {
  return new Date(instant).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function createICalendarUid(event, namespace) {
  return `${hashString(`${namespace}|${event.id}`)}@tageszaehler.local`;
}

function annualICalendarRule(event) {
  const { month, day } = parseDateKey(event.date);
  if (month === 2 && day === 29) {
    return 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1';
  }
  return `FREQ=YEARLY;BYMONTH=${month};BYMONTHDAY=${day}`;
}

async function annualICalendarCorrections(event, advance) {
  if (event.kind !== 'timed') return { excluded: [], included: [] };
  const excluded = [];
  const included = [];
  const firstYear = parseDateKey(event.date).year;
  for (let year = firstYear; year <= 9999; year++) {
    const date = annualDateInYear(event, year);
    const base = resolveZonedDateTime(date, event.time, event.timeZone, 'earlier');
    const desired = resolveAnnualDateTime(date, event.time, event.timeZone, event.disambiguation);
    if (!desired.ok) throw new Error(`Jährliches Auftreten kann nicht als Kalendertermin aufgelöst werden (${date}).`);
    const needsGapCorrection = !base.ok && base.status === 'nonexistent';
    const needsFoldCorrection = base.ok && base.status === 'ambiguous' && desired.instant !== base.instant;
    if (needsGapCorrection || needsFoldCorrection) {
      excluded.push(formatICalendarLocalDateTime(date, event.time));
      included.push(formatICalendarUtcDateTime(desired.instant));
    }
    const pause = advance();
    if (pause) await pause;
  }
  return { excluded, included };
}

async function serializeICalendar(events, nowTime = Date.now(), { namespace, signal, onProgress = () => {} } = {}) {
  signal?.throwIfAborted();
  const total = events.reduce((count, event) => count + 1 +
    (event.kind === 'timed' && event.recurrence === 'yearly' ? 10000 - parseDateKey(event.date).year : 0), 0);
  const clock = () => globalThis.performance?.now() ?? Date.now();
  let completed = 0;
  let deadline = clock() + 12;
  const advance = () => {
    completed++;
    if (clock() < deadline) return null;
    onProgress(completed / total);
    return new Promise(resolve => setTimeout(resolve, 0)).then(() => {
      signal?.throwIfAborted();
      deadline = clock() + 12;
    });
  };
  const stamp = formatICalendarUtcDateTime(nowTime);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${ICALENDAR_PRODID}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH'
  ];

  const foldedEvents = [];
  for (const event of events) {
    const eventLines = [];
    eventLines.push('BEGIN:VEVENT', `UID:${createICalendarUid(event, namespace)}`, `DTSTAMP:${stamp}`);
    if (event.kind === 'all-day') {
      eventLines.push(`DTSTART;VALUE=DATE:${formatICalendarDate(event.date)}`);
    } else if (event.recurrence === 'yearly') {
      eventLines.push(`DTSTART;TZID=${event.timeZone}:${formatICalendarLocalDateTime(event.date, event.time)}`);
    } else {
      const target = resolveZonedDateTime(event.date, event.time, event.timeZone, event.disambiguation);
      eventLines.push(`DTSTART:${formatICalendarUtcDateTime(target.instant)}`);
    }
    eventLines.push(`SUMMARY:${escapeICalendarText(event.name)}`);
    if (event.desc) eventLines.push(`DESCRIPTION:${escapeICalendarText(event.desc)}`);
    eventLines.push('TRANSP:TRANSPARENT');

    if (event.recurrence === 'yearly') {
      eventLines.push(`RRULE:${annualICalendarRule(event)}`);
      const corrections = await annualICalendarCorrections(event, advance);
      if (corrections.excluded.length) {
        eventLines.push(`EXDATE;TZID=${event.timeZone}:${corrections.excluded.join(',')}`);
        eventLines.push(`RDATE:${corrections.included.join(',')}`);
      }
    }
    eventLines.push('END:VEVENT');
    foldedEvents.push(eventLines.map(foldICalendarLine).join('\r\n'));
    const pause = advance();
    if (pause) await pause;
  }
  onProgress(1);
  signal?.throwIfAborted();
  return `${lines.map(foldICalendarLine).concat(foldedEvents, 'END:VCALENDAR', '').join('\r\n')}`;
}

export { serializeICalendar, escapeICalendarText, foldICalendarLine };
