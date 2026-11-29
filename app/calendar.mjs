function isValidDateInput(value) {
  return parseDateKey(value) !== null;
}

function isValidTimeInput(value) {
  if (value === '') return true;
  return parseTimeKey(value) !== null;
}

/* ── CIVIL DATE & ZONED TIME MODEL ── */
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const ACTIVE_UPDATE_INTERVAL_MS = MS_PER_SECOND;
const TEMPORAL_CHECK_INTERVAL_MS = 30 * MS_PER_SECOND;
const CLOCK_JUMP_TOLERANCE_MS = 5 * MS_PER_SECOND;
const zonedFormatterCache = new Map();
const timeZoneValidityCache = new Map();
const zonedResolutionCache = new Map();
const zonedDayStartCache = new Map();

function parseDateKey(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month - 1)) return null;
  return { year, month, day };
}

function parseTimeKey(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

function createUtcDate(year, monthIndex, day, hour = 0, minute = 0, second = 0) {
  const date = new Date(0);
  date.setUTCHours(hour, minute, second, 0);
  date.setUTCFullYear(year, monthIndex, day);
  return date;
}

function daysInMonth(year, monthIndex) {
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, monthIndex + 1, 0);
  return date.getUTCDate();
}

function datePartsToKey({ year, month, day }) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function calendarDayNumber(dateKey) {
  const parts = parseDateKey(dateKey);
  return parts ? Math.floor(createUtcDate(parts.year, parts.month - 1, parts.day).getTime() / MS_PER_DAY) : NaN;
}

function compareDateKeys(left, right) {
  return Math.sign(calendarDayNumber(left) - calendarDayNumber(right));
}

function addCalendarDateDays(dateKey, days) {
  const parts = parseDateKey(dateKey);
  if (!parts) return null;
  const date = createUtcDate(parts.year, parts.month - 1, parts.day + days);
  return datePartsToKey({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() });
}

function addCalendarDateMonths(dateKey, months) {
  const parts = parseDateKey(dateKey);
  if (!parts) return null;
  const totalMonths = parts.year * 12 + (parts.month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const targetDay = Math.min(parts.day, daysInMonth(targetYear, targetMonthIndex));
  return datePartsToKey({ year: targetYear, month: targetMonthIndex + 1, day: targetDay });
}

function addCalendarDateYears(dateKey, years) {
  const parts = parseDateKey(dateKey);
  if (!parts) return null;
  const targetYear = parts.year + years;
  const targetDay = Math.min(parts.day, daysInMonth(targetYear, parts.month - 1));
  return datePartsToKey({ year: targetYear, month: parts.month, day: targetDay });
}

function getSystemTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch (_) {
    return 'UTC';
  }
}

function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 100) return false;
  if (timeZoneValidityCache.has(timeZone)) return timeZoneValidityCache.get(timeZone);
  let valid = false;
  try {
    new Intl.DateTimeFormat('en', { timeZone }).format(0);
    valid = true;
  } catch (_) {}
  timeZoneValidityCache.set(timeZone, valid);
  return valid;
}

function getZonedFormatter(timeZone) {
  let formatter = zonedFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23'
    });
    zonedFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function getZonedParts(instant, timeZone) {
  const values = {};
  getZonedFormatter(timeZone).formatToParts(new Date(instant)).forEach(part => {
    if (['year', 'month', 'day', 'hour', 'minute', 'second'].includes(part.type)) values[part.type] = Number(part.value);
  });
  if (values.hour === 24) values.hour = 0;
  return values;
}

function sameCivilTime(left, right) {
  return left.year === right.year && left.month === right.month && left.day === right.day &&
    left.hour === right.hour && left.minute === right.minute && left.second === right.second;
}

function getZoneOffsetsNearCivilEpoch(civilEpoch, timeZone) {
  const offsets = new Set();
  [-72, -48, -24, -12, 0, 12, 24, 48, 72].forEach(hours => {
    const probe = civilEpoch + hours * MS_PER_HOUR;
    const zoned = getZonedParts(probe, timeZone);
    const representedAsUtc = createUtcDate(
      zoned.year, zoned.month - 1, zoned.day, zoned.hour, zoned.minute, zoned.second
    ).getTime();
    offsets.add(representedAsUtc - probe);
  });
  return offsets;
}

// Ordnet gespeicherte Ortszeitfelder einem Instant zu: bei Fold wählt die
// persistierte earlier/later-Entscheidung, eine DST-Lücke bleibt für Eingaben ungültig.
function resolveZonedComponents(components, timeZone, disambiguation = 'earlier') {
  if (!isValidTimeZone(timeZone) || !['earlier', 'later'].includes(disambiguation)) {
    return { ok: false, status: 'invalid', candidates: [] };
  }

  const cacheKey = `${timeZone}|${components.year}-${components.month}-${components.day}T${components.hour}:${components.minute}:${components.second}|${disambiguation}`;
  const cached = zonedResolutionCache.get(cacheKey);
  if (cached) return cached;

  const civilEpoch = createUtcDate(
    components.year, components.month - 1, components.day,
    components.hour, components.minute, components.second
  ).getTime();
  const offsets = getZoneOffsetsNearCivilEpoch(civilEpoch, timeZone);

  const candidates = [...offsets]
    .map(offset => civilEpoch - offset)
    .filter(instant => sameCivilTime(getZonedParts(instant, timeZone), components))
    .filter((instant, index, list) => list.indexOf(instant) === index)
    .sort((left, right) => left - right);

  const result = candidates.length === 0
    ? Object.freeze({ ok: false, status: 'nonexistent', candidates: Object.freeze([]) })
    : Object.freeze({
        ok: true,
        status: candidates.length > 1 ? 'ambiguous' : 'exact',
        candidates: Object.freeze(candidates),
        instant: disambiguation === 'later' ? candidates[candidates.length - 1] : candidates[0]
      });

  if (zonedResolutionCache.size > 5000) zonedResolutionCache.clear();
  zonedResolutionCache.set(cacheKey, result);
  return result;
}

function resolveZonedDateTime(dateKey, timeKey, timeZone, disambiguation = 'earlier') {
  const date = parseDateKey(dateKey);
  const time = parseTimeKey(timeKey);
  if (!date || !time) return { ok: false, status: 'invalid', candidates: [] };
  return resolveZonedComponents({ ...date, ...time, second: 0 }, timeZone, disambiguation);
}

function resolveStartOfZonedDay(dateKey, timeZone) {
  const cacheKey = `${timeZone}|${dateKey}`;
  if (zonedDayStartCache.has(cacheKey)) return zonedDayStartCache.get(cacheKey);
  const date = parseDateKey(dateKey);
  if (!date || !isValidTimeZone(timeZone)) return null;

  let result = resolveZonedComponents({ ...date, hour: 0, minute: 0, second: 0 }, timeZone, 'earlier');
  let shifted = false;
  if (!result.ok) {
    shifted = true;
    // Bei einem Mitternachtssprung ist die kompatibel verschobene Zeit der erste Zeitpunkt des Tages.
    const shiftedInstant = resolveCompatibleZonedComponents({ ...date, hour: 0, minute: 0, second: 0 }, timeZone);
    const staysOnRequestedDate = shiftedInstant != null && formatInstantDateKey(shiftedInstant, timeZone) === dateKey;
    result = staysOnRequestedDate
      ? { ok: true, status: 'shifted', instant: shiftedInstant }
      : { ok: false, status: 'skipped-day' };
  }

  const dayStart = result.ok ? Object.freeze({ instant: result.instant, shifted }) : null;
  if (zonedDayStartCache.size > 5000) zonedDayStartCache.clear();
  zonedDayStartCache.set(cacheKey, dayStart);
  return dayStart;
}

function formatInstantDateKey(instant, timeZone = getSystemTimeZone()) {
  const parts = getZonedParts(instant, timeZone);
  return datePartsToKey(parts);
}

function formatCalendarDate(dateKey, options = {}) {
  const parts = parseDateKey(dateKey);
  if (!parts) return '';
  return new Intl.DateTimeFormat('de-DE', { ...options, timeZone: 'UTC' }).format(
    createUtcDate(parts.year, parts.month - 1, parts.day, 12)
  );
}

function localDateInput(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function calculateProgress(targetTime, refTime, nowTime) {
  if (refTime == null || !Number.isFinite(refTime) || !Number.isFinite(targetTime) || !Number.isFinite(nowTime)) return 0;
  if (nowTime < refTime) return 0;
  const total = targetTime - refTime;
  return total > 0 ? Math.max(0, Math.min(100, ((nowTime - refTime) / total) * 100)) : 100;
}

function calculateCalendarProgress(targetDate, refDate, currentDate) {
  if (refDate == null || refDate === '') return 0;
  const referenceDay = calendarDayNumber(refDate);
  const targetDay = calendarDayNumber(targetDate);
  const currentDay = calendarDayNumber(currentDate);
  if (![referenceDay, targetDay, currentDay].every(Number.isFinite) || currentDay < referenceDay) return 0;
  const total = targetDay - referenceDay;
  return total > 0 ? Math.max(0, Math.min(100, ((currentDay - referenceDay) / total) * 100)) : 100;
}

// Jährlich: Original-Monat/Tag bleiben erhalten. Der 29.02. wird nur für das
// jeweilige Nichtschaltjahr auf den 28.02. geklemmt, niemals zurückgespeichert.
function annualDateInYear(event, year) {
  if (year < 1 || year > 9999) return null;
  const original = parseDateKey(event.date);
  return datePartsToKey({
    year, month: original.month,
    day: Math.min(original.day, daysInMonth(year, original.month - 1))
  });
}

function resolveAnnualDateTime(date, time, timeZone, disambiguation) {
  const exact = resolveZonedDateTime(date, time, timeZone, disambiguation);
  if (exact.ok || exact.status !== 'nonexistent') return exact;
  const instant = resolveCompatibleZonedComponents({ ...parseDateKey(date), ...parseTimeKey(time), second: 0 }, timeZone);
  return instant == null ? exact : { ok: true, status: 'shifted', instant };
}

function annualOccurrence(event, year) {
  const date = annualDateInYear(event, year);
  if (!date) return null;
  if (event.kind === 'all-day') return { date, instant: null, status: 'all-day' };
  const resolution = resolveAnnualDateTime(date, event.time, event.timeZone, event.disambiguation);
  return resolution.ok ? { date, ...resolution } : null;
}

function createAnnualTimeModel(event, nowTime, viewerTimeZone, viewerToday) {
  const today = event.kind === 'timed' ? formatInstantDateKey(nowTime, event.timeZone) : viewerToday;
  let year = Math.max(parseDateKey(event.date).year, parseDateKey(today).year);
  let occurrence = annualOccurrence(event, year);
  if (!occurrence) return null;
  const hasPassed = value => event.kind === 'all-day'
    ? compareDateKeys(value.date, viewerToday) < 0
    : value.instant < nowTime;
  if (hasPassed(occurrence) && year < 9999) occurrence = annualOccurrence(event, ++year);
  if (!occurrence) return null;
  const exhausted = hasPassed(occurrence);
  const previous = annualOccurrence(event, year - 1);
  const targetLocalDate = event.kind === 'all-day' ? occurrence.date : formatInstantDateKey(occurrence.instant, viewerTimeZone);
  return {
    kind: event.kind, isPast: exhausted, exhausted,
    targetDate: occurrence.date, targetTime: occurrence.instant, targetLocalDate,
    sortDay: calendarDayNumber(targetLocalDate),
    refDate: previous?.date || '', refTime: previous?.instant ?? null,
    viewerToday, occurrenceStatus: occurrence.status,
    // Am exakten Instant noch null, danach das nächste Jahr. Ganztag wechselt
    // erst beim lokalen Tageswechsel über den bestehenden Mitternachtspfad.
    nextOccurrenceAt: event.kind === 'timed' && !exhausted ? occurrence.instant + 1 : Infinity
  };
}

function countWholeDateUnits(startDate, endDate, estimate, adder) {
  let count = Math.max(0, estimate);
  let candidate = adder(startDate, count);
  while (count > 0 && (!candidate || compareDateKeys(candidate, endDate) > 0)) {
    count--;
    candidate = adder(startDate, count);
  }
  let next = adder(startDate, count + 1);
  while (next && compareDateKeys(next, endDate) <= 0) {
    count++;
    candidate = next;
    next = adder(startDate, count + 1);
  }
  return { count, date: candidate || startDate };
}

function getCalendarDateDiff(leftDate, rightDate, unitsList) {
  let startDate = compareDateKeys(leftDate, rightDate) <= 0 ? leftDate : rightDate;
  const endDate = startDate === leftDate ? rightDate : leftDate;
  const result = [];

  if (unitsList.includes('years')) {
    const start = parseDateKey(startDate);
    const end = parseDateKey(endDate);
    const part = countWholeDateUnits(startDate, endDate, end.year - start.year, addCalendarDateYears);
    result.push({ unit: 'years', val: part.count });
    startDate = part.date;
  }

  if (unitsList.includes('months')) {
    const start = parseDateKey(startDate);
    const end = parseDateKey(endDate);
    const estimate = (end.year - start.year) * 12 + end.month - start.month;
    const part = countWholeDateUnits(startDate, endDate, estimate, addCalendarDateMonths);
    result.push({ unit: 'months', val: part.count });
    startDate = part.date;
  }

  if (unitsList.includes('weeks')) {
    const estimate = Math.floor((calendarDayNumber(endDate) - calendarDayNumber(startDate)) / 7);
    const part = countWholeDateUnits(startDate, endDate, estimate, (date, weeks) => addCalendarDateDays(date, weeks * 7));
    result.push({ unit: 'weeks', val: part.count });
    startDate = part.date;
  }

  if (unitsList.includes('days')) {
    const days = Math.max(0, calendarDayNumber(endDate) - calendarDayNumber(startDate));
    result.push({ unit: 'days', val: days });
    startDate = endDate;
  }

  let remainder = Math.max(0, calendarDayNumber(endDate) - calendarDayNumber(startDate)) * MS_PER_DAY;
  const factors = { hours: MS_PER_HOUR, minutes: MS_PER_MINUTE, seconds: MS_PER_SECOND };
  ['hours', 'minutes', 'seconds'].forEach(unit => {
    if (!unitsList.includes(unit)) return;
    const value = Math.floor(remainder / factors[unit]);
    result.push({ unit, val: value });
    remainder -= value * factors[unit];
  });

  return result;
}

function createEventTimeModel(
  event,
  nowTime = Date.now(),
  viewerTimeZone = getSystemTimeZone(),
  viewerToday = formatInstantDateKey(nowTime, viewerTimeZone)
) {
  if (event.recurrence === 'yearly') return createAnnualTimeModel(event, nowTime, viewerTimeZone, viewerToday);
  if (event.kind === 'all-day') {
    return {
      kind: 'all-day',
      isPast: compareDateKeys(event.date, viewerToday) < 0,
      targetTime: null,
      targetDate: event.date,
      targetLocalDate: event.date,
      sortDay: calendarDayNumber(event.date),
      refTime: null,
      viewerToday
    };
  }

  const resolution = resolveZonedDateTime(event.date, event.time, event.timeZone, event.disambiguation);
  if (!resolution.ok) return null;
  const targetLocalDate = formatInstantDateKey(resolution.instant, viewerTimeZone);
  const reference = event.refDate !== '' ? resolveStartOfZonedDay(event.refDate, event.timeZone) : null;
  return {
    kind: 'timed',
    isPast: resolution.instant <= nowTime,
    targetTime: resolution.instant,
    targetLocalDate,
    sortDay: calendarDayNumber(targetLocalDate),
    refTime: reference?.instant ?? null,
    viewerToday
  };
}

function comparePreparedEvents(left, right) {
  if (left.model.sortDay !== right.model.sortDay) return left.model.sortDay - right.model.sortDay;
  if (left.model.kind !== right.model.kind) return left.model.kind === 'all-day' ? -1 : 1;
  if (left.model.targetTime !== right.model.targetTime) return (left.model.targetTime ?? 0) - (right.model.targetTime ?? 0);
  return left.event.id.localeCompare(right.event.id);
}

function formatEventBadgeDate(targetDate, todayDate) {
  const dayDiff = calendarDayNumber(targetDate) - calendarDayNumber(todayDate);
  if (dayDiff === 0) return 'Heute';
  if (dayDiff === 1) return 'Morgen';
  if (dayDiff === -1) return 'Gestern';
  if (dayDiff > 1 && dayDiff <= 31) return `In ${dayDiff} Tagen`;
  if (dayDiff < -1 && dayDiff >= -31) return `Vor ${Math.abs(dayDiff)} Tagen`;
  return formatCalendarDate(targetDate, { day: '2-digit', month: 'short', year: 'numeric' });
}

function eventProgress(event, model, nowTime) {
  if (event.recurrence === 'yearly') {
    if (!model.refDate) return null;
    return event.kind === 'all-day'
      ? calculateCalendarProgress(model.targetDate, model.refDate, model.viewerToday)
      : calculateProgress(model.targetTime, model.refTime, nowTime);
  }
  if (event.refDate === '') return null;
  return event.kind === 'all-day'
    ? calculateCalendarProgress(event.date, event.refDate, model.viewerToday)
    : calculateProgress(model.targetTime, model.refTime, nowTime);
}

function eventDifference(event, model, nowTime) {
  return event.kind === 'all-day'
    ? getCalendarDateDiff(model.viewerToday, model.targetDate, event.units)
    : getDiff(model.targetTime, nowTime, event.units, event.timeZone);
}

/* ── DST-SAFE CALENDAR DIFFERENCE ── */
function resolveCompatibleZonedComponents(components, timeZone) {
  const civilEpoch = createUtcDate(
    components.year, components.month - 1, components.day,
    components.hour, components.minute, components.second
  ).getTime();
  const shiftedCandidates = [...getZoneOffsetsNearCivilEpoch(civilEpoch, timeZone)]
    .map(offset => civilEpoch - offset)
    .map(instant => {
      const zoned = getZonedParts(instant, timeZone);
      const representedCivil = createUtcDate(
        zoned.year, zoned.month - 1, zoned.day, zoned.hour, zoned.minute, zoned.second
      ).getTime();
      return { instant, shift: representedCivil - civilEpoch };
    })
    .filter(candidate => candidate.shift > 0)
    .sort((left, right) => left.shift - right.shift || left.instant - right.instant);
  if (shiftedCandidates.length) return shiftedCandidates[0].instant;

  // Defensive fallback for unusual historical transitions not covered by the nearby offsets.
  const initialDate = datePartsToKey(components);
  const initialMinute = components.hour * 60 + components.minute;
  for (let shift = 0; shift <= 180; shift++) {
    const absoluteMinute = initialMinute + shift;
    const dayOffset = Math.floor(absoluteMinute / (24 * 60));
    const minuteOfDay = ((absoluteMinute % (24 * 60)) + 24 * 60) % (24 * 60);
    const shiftedDate = addCalendarDateDays(initialDate, dayOffset);
    const date = parseDateKey(shiftedDate);
    if (!date) return null;
    const result = resolveZonedComponents({
      ...date,
      hour: Math.floor(minuteOfDay / 60),
      minute: minuteOfDay % 60,
      second: components.second
    }, timeZone, 'earlier');
    if (result.ok) return result.instant;
  }
  return null;
}

// Kalenderadditionen bewahren die lokale Uhrzeit der Ereigniszeitzone. Kürzere
// Monate werden zuvor begrenzt; Lücken verwenden nur für Differenzreste die kompatible Vorwärtsverschiebung.
function addZonedCalendarUnit(instant, amount, unit, timeZone) {
  if (amount === 0) return instant;
  const parts = getZonedParts(instant, timeZone);
  const milliseconds = ((instant % MS_PER_SECOND) + MS_PER_SECOND) % MS_PER_SECOND;
  const sourceDate = datePartsToKey(parts);
  const targetDate = unit === 'years'
    ? addCalendarDateYears(sourceDate, amount)
    : unit === 'months'
      ? addCalendarDateMonths(sourceDate, amount)
      : addCalendarDateDays(sourceDate, amount);
  const date = parseDateKey(targetDate);
  if (!date) return null;
  const components = { ...date, hour: parts.hour, minute: parts.minute, second: parts.second };
  const resolved = resolveZonedComponents(components, timeZone, 'earlier');
  const resolvedInstant = resolved.ok ? resolved.instant : resolveCompatibleZonedComponents(components, timeZone);
  return resolvedInstant == null ? null : resolvedInstant + milliseconds;
}

function countWholeInstantUnits(start, end, estimate, adder) {
  let count = Math.max(0, estimate);
  let candidate = adder(start, count);
  while (count > 0 && (candidate == null || candidate > end)) {
    count--;
    candidate = adder(start, count);
  }
  let next = adder(start, count + 1);
  while (next != null && next <= end) {
    count++;
    candidate = next;
    next = adder(start, count + 1);
  }
  return { count, instant: candidate ?? start };
}

// Die Einheiten werden nacheinander abgetragen: Kalenderanteile zuerst in der
// Ereigniszeitzone, anschließend feste Stunden-/Minuten-/Sekundenreste.
function getDiff(target, now, unitsList, timeZone = getSystemTimeZone()) {
  const result = [];
  let start = Math.min(target, now);
  const end = Math.max(target, now);
  const safeTimeZone = isValidTimeZone(timeZone) ? timeZone : getSystemTimeZone();

  if (unitsList.includes('years')) {
    const startParts = getZonedParts(start, safeTimeZone);
    const endParts = getZonedParts(end, safeTimeZone);
    const part = countWholeInstantUnits(start, end, endParts.year - startParts.year,
      (instant, years) => addZonedCalendarUnit(instant, years, 'years', safeTimeZone));
    result.push({ unit: 'years', val: part.count });
    start = part.instant;
  }

  if (unitsList.includes('months')) {
    const startParts = getZonedParts(start, safeTimeZone);
    const endParts = getZonedParts(end, safeTimeZone);
    const estimate = (endParts.year - startParts.year) * 12 + endParts.month - startParts.month;
    const part = countWholeInstantUnits(start, end, estimate,
      (instant, months) => addZonedCalendarUnit(instant, months, 'months', safeTimeZone));
    result.push({ unit: 'months', val: part.count });
    start = part.instant;
  }

  if (unitsList.includes('weeks')) {
    const estimate = Math.floor((
      calendarDayNumber(formatInstantDateKey(end, safeTimeZone)) -
      calendarDayNumber(formatInstantDateKey(start, safeTimeZone))
    ) / 7);
    const part = countWholeInstantUnits(start, end, estimate,
      (instant, weeks) => addZonedCalendarUnit(instant, weeks * 7, 'days', safeTimeZone));
    result.push({ unit: 'weeks', val: part.count });
    start = part.instant;
  }

  if (unitsList.includes('days')) {
    const estimate = Math.max(0,
      calendarDayNumber(formatInstantDateKey(end, safeTimeZone)) -
      calendarDayNumber(formatInstantDateKey(start, safeTimeZone))
    );
    const part = countWholeInstantUnits(start, end, estimate,
      (instant, days) => addZonedCalendarUnit(instant, days, 'days', safeTimeZone));
    result.push({ unit: 'days', val: part.count });
    start = part.instant;
  }

  let diffMs = end - start;
  const map = { hours: MS_PER_HOUR, minutes: MS_PER_MINUTE, seconds: MS_PER_SECOND };
  ['hours', 'minutes', 'seconds'].forEach(unit => {
    if (!unitsList.includes(unit)) return;
    const val = Math.floor(diffMs / map[unit]);
    result.push({ unit, val });
    diffMs -= val * map[unit];
  });

  return result;
}

export { MS_PER_SECOND, MS_PER_MINUTE, MS_PER_DAY, ACTIVE_UPDATE_INTERVAL_MS, TEMPORAL_CHECK_INTERVAL_MS, CLOCK_JUMP_TOLERANCE_MS, parseDateKey, parseTimeKey, getSystemTimeZone, isValidTimeZone, getZonedParts, resolveZonedDateTime, resolveStartOfZonedDay, formatInstantDateKey, formatCalendarDate, localDateInput, compareDateKeys, addCalendarDateDays, addCalendarDateMonths, addCalendarDateYears, isValidDateInput, isValidTimeInput, getCalendarDateDiff, createEventTimeModel, comparePreparedEvents, formatEventBadgeDate, annualDateInYear, resolveAnnualDateTime, annualOccurrence, eventProgress, eventDifference, addZonedCalendarUnit, getDiff };
