import { eventDifference } from './calendar.mjs';

function getEventRenderKey(event) {
  return [
    event.name, event.kind, event.date, event.time, event.timeZone,
    event.disambiguation, event.refDate, event.desc, event.img, event.units.join('|'), event.recurrence || ''
  ].join('\u001f');
}

class EventListModelCache {
  constructor() {
    this.entries = new Map();
    this.temporalKey = '';
    this.lastStats = { modelCalculations: 0, reusedModels: 0, removedEntries: 0, temporalChanged: false };
  }

  prepare(events, { nowTime, viewerTimeZone, viewerToday, forceTemporal = false }, createModel) {
    const temporalKey = `${viewerTimeZone}|${viewerToday}`;
    const temporalChanged = forceTemporal || temporalKey !== this.temporalKey;
    const activeIds = new Set();
    const prepared = [];
    let modelCalculations = 0;
    let reusedModels = 0;
    let removedEntries = 0;

    this.temporalKey = temporalKey;
    events.forEach(event => {
      const eventKey = getEventRenderKey(event);
      const previous = this.entries.get(event.id);
      const eventChanged = !previous || previous.eventKey !== eventKey;
      const model = previous?.model;
      const boundary = model?.nextOccurrenceAt ??
        (model?.kind === 'timed' && !model.isPast ? model.targetTime : Infinity);
      const modelChanged = eventChanged || temporalChanged || nowTime >= boundary;
      let nextModel = model;

      activeIds.add(event.id);
      if (modelChanged) {
        modelCalculations++;
        nextModel = createModel(event, nowTime, viewerTimeZone, viewerToday);
      } else {
        reusedModels++;
      }
      if (!nextModel) {
        if (this.entries.delete(event.id)) removedEntries++;
        return;
      }

      this.entries.set(event.id, { eventKey, model: nextModel });
      prepared.push({ event, eventKey, model: nextModel, eventChanged, modelChanged });
    });

    this.entries.forEach((_entry, id) => {
      if (activeIds.has(id)) return;
      this.entries.delete(id);
      removedEntries++;
    });

    this.lastStats = { modelCalculations, reusedModels, removedEntries, temporalChanged };
    return { prepared, stats: this.lastStats };
  }

}

function getCachedViewDifference(view, nowTime) {
  const differenceKey = `${nowTime}|${view.model?.viewerToday || ''}`;
  if (view.differenceKey !== differenceKey) {
    view.difference = eventDifference(view.event, view.model, nowTime);
    view.differenceKey = differenceKey;
    view.differenceCalculations++;
  }
  return view.difference;
}

export { EventListModelCache, getCachedViewDifference };
