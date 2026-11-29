import { ALLOWED_UNITS, DEFAULT_UNITS, DATA_LIMITS, createInstallation } from './config.mjs';
import { bindAboutDialog } from './about-dialog.mjs';
import { MS_PER_SECOND, MS_PER_MINUTE, MS_PER_DAY, ACTIVE_UPDATE_INTERVAL_MS, TEMPORAL_CHECK_INTERVAL_MS, CLOCK_JUMP_TOLERANCE_MS, getSystemTimeZone, isValidTimeZone, resolveZonedDateTime, resolveStartOfZonedDay, formatInstantDateKey, formatCalendarDate, localDateInput, compareDateKeys, addCalendarDateDays, isValidDateInput, isValidTimeInput, getCalendarDateDiff, createEventTimeModel, comparePreparedEvents, formatEventBadgeDate, resolveAnnualDateTime, eventProgress, eventDifference } from './calendar.mjs';
import { normalizeImageSource, normalizeImageUrl, inspectImageBytes, MAX_IMAGE_FILE_BYTES } from './image-data.mjs';
import { createEventId, eventsEqual, normalizeEvent, normalizeEventDocument, serializeEventCollection, utf8ByteLength } from './event-data.mjs';
import { exportCompleteBackup, isBackupSizeAllowed, readPreferenceStorageSnapshot, validateFullBackupDocument } from './backup.mjs';
import { recoverInterruptedBackupRestore } from './restore-journal.mjs';
import { EventRepository } from './event-repository.mjs';
import { EventStore } from './event-store.mjs';
import { EventSync } from './event-sync.mjs';
import { EventUIController } from './event-controller.mjs';
import { matchesEventFilter, normalizeSearchText } from './event-filter.mjs';
import { EventListModelCache, getCachedViewDifference } from './event-list-model.mjs';
import { createRecoveryFileSelection, prepareRecoveryDeletion as prepareDeletion } from './recovery.mjs';
import { adoptLegacyPreferences, readLegacyPreferences, savePreference } from './preferences.mjs';
import { serializeICalendar } from './icalendar.mjs';

const installation = createInstallation(new URL('../app.js', import.meta.url));
const { keys: STORAGE_KEYS, preferenceKey } = installation;

let dataLoadWarning = null;
let eventRepository = null;
let eventStore = null;
let eventSync = null;
let eventController = null;
let eventRenderer = null;
let liveScheduler = null;
let midnightScheduler = null;
let temporalContextTracker = null;
let activeTab = 0;
// Auswahl und Editor-Ausgangsstand gehören zur Sheet-UI, nicht zum Store/Controller.
const sheetState = {
  detailId: null,
  editId: null,
  editBaseEvent: null,
  editTimeZone: null
};
let detailNextUpdateAt = 0;
let detailNextClockUpdateAt = 0;
let detailNextProgressUpdateAt = 0;
let imgData = null;
let imageCompressionController = null;
let imageCompressionToken = 0;
let imageProcessing = false;
let eventSavePending = false;
let imagePreviewToken = 0;
let imagePreviewTimer = null;
let deferredInstallPrompt = null;
let modalHistoryActive = false;
let lastFocusedElement = null;
let snackbarTimer = null;
let tabIndicatorFrame = null;
let serviceWorkerRegistration = null;
let serviceWorkerUpdateNotified = false;
let flipSummarySequence = 0;
let eventViewSequence = 0;
let backupRestoreBlocked = false;
let backupStartupMessage = '';
let calendarExportController = null;

const unitTranslations = {
  years: 'Jahre', months: 'Monate', weeks: 'Wochen',
  days: 'Tage', hours: 'Std', minutes: 'Min', seconds: 'Sek'
};
const unitSpokenForms = Object.freeze({
  years: ['Jahr', 'Jahre'],
  months: ['Monat', 'Monate'],
  weeks: ['Woche', 'Wochen'],
  days: ['Tag', 'Tage'],
  hours: ['Stunde', 'Stunden'],
  minutes: ['Minute', 'Minuten'],
  seconds: ['Sekunde', 'Sekunden']
});

/* ── DOM ELEMENTS ── */
const tabBar = document.getElementById('tab-bar');
const tabItems = Array.from(document.querySelectorAll('.tab-item'));
const tabContents = Array.from(document.querySelectorAll('.tab-content'));
const tabIndicator = document.getElementById('tab-indicator');
const mainContent = document.getElementById('main-content');
const backdrop = document.getElementById('backdrop');
const menuPopup = document.getElementById('menu-popup');
const detailSheet = document.getElementById('detail-sheet');
const editSheet = document.getElementById('edit-sheet');
const addBtn = document.getElementById('add-btn');
const installBtn = document.getElementById('install-btn');
const appMenuTitle = document.getElementById('app-menu-title');
const themeColorMeta = document.getElementById('theme-color-meta');
const futureList = document.getElementById('future-list');
const pastList = document.getElementById('past-list');
const futureCount = document.getElementById('future-count');
const pastCount = document.getElementById('past-count');
const nextEventCopy = document.getElementById('next-event-copy');
const eventSearchInput = document.getElementById('event-search');
const eventFilterState = { time: 'all', kind: 'all' };
const searchToggleBtn = document.getElementById('search-toggle-btn');
const searchDock = document.getElementById('event-search-panel');
const searchClearBtn = document.getElementById('event-search-clear');
const filterChips = Array.from(document.querySelectorAll('.filter-chip'));
const searchHint = document.getElementById('event-search-hint');
const listCaptions = Array.from(document.querySelectorAll('.section-caption'));
const defaultListCaptions = listCaptions.map(caption => caption.textContent);
const mobileMenuQuery = window.matchMedia('(max-width: 600px)');
let searchDockOpen = false;
let searchCloseTimer = null;
let searchInputTimer = null;
let menuLevel = 'root';
let menuModalActive = false;
const eventFilterReset = document.getElementById('event-filter-reset');
const eventFilterStatus = document.getElementById('event-filter-status');
const detailFlipClock = document.getElementById('detail-flip-clock');
const detailProgressWrap = document.getElementById('detail-progress-wrap');
const detailProgressFill = document.getElementById('detail-progress-fill');
const detailProgressPct = document.getElementById('detail-progress-pct');
const editForm = document.getElementById('event-editor-form');
const editFormStatus = document.getElementById('event-editor-status');
const editSaveBtn = document.getElementById('edit-save-btn');
const imageFileBtn = document.getElementById('img-file-btn');
const imageFileInput = document.getElementById('img-file-input');
const imageUrlInput = document.getElementById('f-img-url');
const eventNameInput = document.getElementById('f-name');
const eventDateInput = document.getElementById('f-date');
const eventTimeInput = document.getElementById('f-time');
const eventRecurrenceInput = document.getElementById('f-recurrence');
const eventRefDateInput = document.getElementById('f-refdate');
const eventDescriptionInput = document.getElementById('f-desc');
const eventUnitWrap = document.getElementById('unit-wrap');
const dstChoiceField = document.getElementById('f-dst-choice-field');
const dstChoiceInput = document.getElementById('f-dst-choice');
const timeZoneHint = document.getElementById('f-time-zone-hint');
const calcDirection = document.getElementById('calc-direction');
const calcResultStatus = document.getElementById('calc-result-status');
const offlineStatus = document.getElementById('offline-status');
const recoveryStatus = document.getElementById('recovery-status');
const recoveryDialog = document.getElementById('recovery-dialog');
const aboutDialog = document.getElementById('about-dialog');
const recoverySource = document.getElementById('recovery-source');
const recoveryMessage = document.getElementById('recovery-message');
const recoveryConfirmation = document.getElementById('recovery-confirmation');
const backupStatus = document.getElementById('backup-status');
let recoverySources = [];
let recoveryExpectedRaw = null;
let recoveryPendingAction = null;
let recoveryReturnFocus = null;
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
const desktopNavigationQuery = window.matchMedia('(min-width: 900px)');
const modalBackgroundElements = [
  document.querySelector('.skip-link'),
  document.querySelector('.app-container'),
  addBtn,
  menuPopup,
  document.getElementById('file-input'),
  imageFileInput
].filter(Boolean);
const modalBackgroundState = new Map();
const editorErrorElements = new Map([
  [eventNameInput, document.getElementById('f-name-error')],
  [eventDateInput, document.getElementById('f-date-error')],
  [eventTimeInput, document.getElementById('f-time-error')],
  [eventRecurrenceInput, document.getElementById('f-recurrence-error')],
  [eventRefDateInput, document.getElementById('f-refdate-error')],
  [eventDescriptionInput, document.getElementById('f-desc-error')],
  [imageUrlInput, document.getElementById('f-img-url-error')]
]);

/* ── INITIALIZE ── */
async function init() {
  bindAboutDialog({ document, reducedMotionQuery, restoreModalFocus, beforeOpen() {
    if (recoveryDialog.open) return false;
    if (editSheet.classList.contains('open') || detailSheet.classList.contains('open')) closeSheets(false);
    if (menuPopup.classList.contains('open')) setMenuOpen(false);
    if (searchDockOpen) setSearchDockOpen(false, false);
    return true;
  } });
  eventRepository = new EventRepository(installation, window);
  const startupRecovery = await recoverInterruptedBackupRestore(eventRepository);
  backupRestoreBlocked = !startupRecovery.ok;
  backupStartupMessage = startupRecovery.message || '';
  await initializeDataArchitecture();
  if (startupRecovery.ok) applyPreferences();
  else {
    const { theme, color, view } = document.documentElement.dataset;
    setTheme(theme, false);
    setColor(color, false);
    setView(view, false);
  }
  updateTodayLabel();
  eventRenderer = new EventListRenderer(futureList, pastList);
  setActiveTab(0);
  updateTabOrientation();
  renderEvents();
  initCalculator();
  initSheetGestures(detailSheet);
  initSheetGestures(editSheet);
  initSheetGestures(menuPopup, () => setMenuOpen(false));
  mobileMenuQuery.addEventListener?.('change', syncMenuPresentation);
  syncMenuPresentation();
  const appBar = document.querySelector('.app-bar');
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--app-bar-height', `${appBar.getBoundingClientRect().height}px`);
  }).observe(appBar);
  if (document.readyState === 'complete') registerServiceWorker();
  else window.addEventListener('load', registerServiceWorker, { once: true });
  temporalContextTracker = new TemporalContextTracker();
  liveScheduler = new SelfCorrectingScheduler(tick, TEMPORAL_CHECK_INTERVAL_MS);
  midnightScheduler = new MidnightRefreshScheduler(handleMidnightRefresh);
  liveScheduler.start();
  midnightScheduler.start();

  let resizeFrame = null;
  window.addEventListener('resize', () => {
    if (resizeFrame) cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = null;
      scheduleTabIndicatorUpdate();
    });
  });
  desktopNavigationQuery.addEventListener?.('change', updateTabOrientation);
  systemThemeQuery.addEventListener?.('change', () => {
    if (document.documentElement.dataset.theme === 'system') updateThemeColor();
  });
  updateNetworkStatus(false);
  window.addEventListener('online', () => updateNetworkStatus(true));
  window.addEventListener('offline', () => updateNetworkStatus(true));

  tabItems.forEach(tab => {
    tab.addEventListener('click', () => setActiveTab(Number(tab.dataset.tab)));
  });

  bindSearchControls();
  document.getElementById('menu-close-btn').addEventListener('click', () => setMenuOpen(false));
  document.getElementById('menu-data-btn').addEventListener('click', () => setMenuLevel('data'));
  document.getElementById('menu-back-btn').addEventListener('click', () => setMenuLevel('root'));
  document.querySelectorAll('.theme-options, .view-options').forEach(group => {
    group.addEventListener('keydown', handleRadioGroupKeydown);
  });

  addBtn.addEventListener('click', () => openEditSheet());
  document.addEventListener('click', event => {
    if (event.target.closest('[data-empty-add]')) openEditSheet();
  });
  document.getElementById('menu-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    setMenuOpen(!menuPopup.classList.contains('open'));
  });
  document.getElementById('detail-close-btn').addEventListener('click', closeSheets);
  document.getElementById('detail-edit-btn').addEventListener('click', () => openEditSheet(sheetState.detailId));
  document.getElementById('detail-delete-btn').addEventListener('click', deleteCurrentEvent);
  document.getElementById('edit-cancel-btn').addEventListener('click', closeEditSheet);
  document.getElementById('edit-top-close-btn').addEventListener('click', closeEditSheet);
  editForm.addEventListener('submit', event => {
    event.preventDefault();
    void saveEvent();
  });
  editForm.addEventListener('input', handleEditorInput);
  editForm.addEventListener('change', handleEditorInput);

  backdrop.addEventListener('click', () => {
    if (menuPopup.classList.contains('open')) setMenuOpen(false);
    else closeSheets();
  });
  document.addEventListener('click', (e) => {
    if (!menuPopup.contains(e.target) && !e.target.closest('#menu-btn')) setMenuOpen(false);
    if (searchDockOpen && !searchDock.contains(e.target) && !e.target.closest('#search-toggle-btn')) setSearchDockOpen(false, false);
  });
  document.addEventListener('keydown', handleGlobalKeydown);
  document.addEventListener('focusin', keepFocusInsideOpenSheet);
  window.addEventListener('popstate', () => {
    if (modalHistoryActive) {
      modalHistoryActive = false;
      sheetState.editId = null;
      sheetState.editBaseEvent = null;
      sheetState.editTimeZone = null;
      abortImageProcessing();
      hideSheets(true);
    }
  });

  document.querySelectorAll('.theme-btn').forEach(btn => {
    btn.addEventListener('click', () => setTheme(btn.dataset.themeVal));
  });
  document.querySelectorAll('.color-btn').forEach(btn => {
    btn.addEventListener('click', () => setColor(btn.dataset.colorVal));
  });
  document.querySelectorAll('.view-btn').forEach(btn => {
    btn.addEventListener('click', () => setView(btn.dataset.viewVal));
  });

  document.querySelectorAll('#unit-wrap .unit-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      chip.classList.toggle('selected');
      chip.setAttribute('aria-pressed', String(chip.classList.contains('selected')));
      if (eventUnitWrap.querySelector('.unit-chip.selected')) clearUnitError();
    });
  });

  imageFileBtn.addEventListener('click', () => imageFileInput.click());
  imageFileInput.addEventListener('change', handleImageUpload);
  imageUrlInput.addEventListener('input', handleImageUrlInput);
  document.getElementById('img-clear-btn').addEventListener('click', clearImage);

  document.getElementById('clear-btn').addEventListener('click', () => { void eventController.clearAll(); });
  document.getElementById('recovery-btn').addEventListener('click', openRecoveryDialog);
  document.getElementById('recovery-status-btn').addEventListener('click', openRecoveryDialog);
  document.getElementById('recovery-close-btn').addEventListener('click', () => recoveryDialog.close());
  document.getElementById('recovery-cancel-btn').addEventListener('click', cancelRecoveryConfirmation);
  document.getElementById('recovery-confirm-btn').addEventListener('click', () => { void confirmRecoveryAction(); });
  document.getElementById('recovery-export-btn').addEventListener('click', exportSelectedRecoveryRaw);
  document.getElementById('recovery-restore-btn').addEventListener('click', prepareSelectedRecovery);
  document.getElementById('legacy-preferences-btn').addEventListener('click', prepareLegacyPreferences);
  document.getElementById('recovery-file-btn').addEventListener('click', () => document.getElementById('recovery-file-input').click());
  document.getElementById('recovery-file-input').addEventListener('change', importRecoveryFile);
  document.getElementById('recovery-clear-active-btn').addEventListener('click', () => prepareRecoveryDeletion('active'));
  document.getElementById('recovery-clear-copies-btn').addEventListener('click', () => prepareRecoveryDeletion('copies'));
  document.getElementById('recovery-clear-both-btn').addEventListener('click', () => prepareRecoveryDeletion('both'));
  recoveryDialog.addEventListener('close', () => {
    if (recoveryDialog.open) return;
    cancelRecoveryConfirmation();
    document.getElementById('recovery-file-input').value = '';
    restoreModalFocus(recoveryReturnFocus);
    recoveryReturnFocus = null;
  });
  document.getElementById('export-btn').addEventListener('click', exportData);
  document.getElementById('calendar-export-btn').addEventListener('click', exportCalendar);
  document.getElementById('calendar-export-cancel-btn').addEventListener('click', () => calendarExportController?.abort());
  document.getElementById('backup-export-btn').addEventListener('click', exportFullBackup);
  document.getElementById('backup-recovery-btn').addEventListener('click', openRecoveryDialog);
  document.getElementById('import-btn').addEventListener('click', () => document.getElementById('file-input').click());
  document.getElementById('file-input').addEventListener('change', importData);
  installBtn.addEventListener('click', installPwa);

  document.addEventListener('pointerdown', createRipple);

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installBtn.hidden = false;
    appMenuTitle.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installBtn.hidden = true;
    appMenuTitle.hidden = true;
    showSnackbar('App installiert.');
  });

  if (dataLoadWarning) showSnackbar(dataLoadWarning);
  updateRecoveryStatus();
  updateBackupStatus(backupStartupMessage, backupRestoreBlocked);
  applyDirectStart();
}

function applyDirectStart() {
  const action = new URLSearchParams(window.location.search).get('action');
  if (action === 'new-event') {
    openEditSheet();
  } else if (action === 'calculator') {
    setActiveTab(2);
    document.getElementById('calc-start')?.focus();
  }
}

function setActiveTab(index) {
  if (!Number.isInteger(index) || index < 0 || index >= tabContents.length) return;
  activeTab = index;
  tabItems.forEach((tab, i) => {
    const isActive = i === index;
    tab.classList.toggle('active', isActive);
    tab.setAttribute('aria-selected', String(isActive));
    tab.tabIndex = isActive ? 0 : -1;
  });
  tabContents.forEach((panel, i) => {
    const isActive = i === index;
    panel.classList.toggle('active', isActive);
    panel.hidden = !isActive;
    panel.setAttribute('aria-hidden', String(!isActive));
  });
  addBtn.hidden = index === 2;
  if (index === 2 && searchDockOpen) setSearchDockOpen(false, false);
  searchToggleBtn.hidden = index === 2;
  if (index === 2) updateCalculator();
  scheduleTabIndicatorUpdate();
}

function updateTabOrientation() {
  tabBar.setAttribute('aria-orientation', desktopNavigationQuery.matches ? 'vertical' : 'horizontal');
  scheduleTabIndicatorUpdate();
}

function bindSearchControls() {
  eventSearchInput.addEventListener('input', () => {
    clearTimeout(searchInputTimer);
    searchClearBtn.hidden = !eventSearchInput.value;
    searchInputTimer = setTimeout(() => renderEvents(), 120);
  });
  searchToggleBtn.addEventListener('click', () => setSearchDockOpen(!searchDockOpen));
  document.getElementById('event-search-close').addEventListener('click', () => setSearchDockOpen(false));
  searchClearBtn.addEventListener('click', () => {
    clearTimeout(searchInputTimer);
    eventSearchInput.value = '';
    renderEvents();
    eventSearchInput.focus();
  });
  filterChips.forEach(chip => chip.addEventListener('click', () => {
    const { filter, value } = chip.dataset;
    eventFilterState[filter] = eventFilterState[filter] === value ? 'all' : value;
    syncFilterChips();
    renderEvents();
  }));
  eventFilterReset.addEventListener('click', resetEventFilters);
}

function setSearchDockOpen(open, restoreFocus = true) {
  if (open && (activeTab === 2 || recoveryDialog.open || aboutDialog.open || getOpenSheet() || menuPopup.classList.contains('open'))) return;
  clearTimeout(searchCloseTimer);
  searchDockOpen = open;
  searchDock.inert = !open;
  searchDock.setAttribute('aria-hidden', String(!open));
  document.querySelector('.app-bar').classList.toggle('search-open', open);
  if (open) {
    searchDock.hidden = false;
    // Anfangshöhe messen, bevor der Grid-Morph beginnt.
    void searchDock.offsetHeight;
    searchDock.classList.add('open');
    eventSearchInput.focus({ preventScroll: true });
  } else {
    clearTimeout(searchInputTimer);
    renderEvents();
    searchDock.classList.remove('open');
    const duration = getComputedStyle(searchDock).getPropertyValue('--md-duration-short-4');
    searchCloseTimer = setTimeout(() => { if (!searchDockOpen) searchDock.hidden = true; }, reducedMotionQuery.matches ? 0 : parseFloat(duration));
    if (restoreFocus && activeTab !== 2) searchToggleBtn.focus({ preventScroll: true });
  }
  updateSearchTriggerState();
}

function syncFilterChips() {
  filterChips.forEach(chip => {
    chip.setAttribute('aria-pressed', String(eventFilterState[chip.dataset.filter] === chip.dataset.value));
  });
}

function updateSearchTriggerState(result = eventRenderer?.filterResult) {
  const active = result?.active ?? hasActiveEventFilter();
  searchToggleBtn.setAttribute('aria-expanded', String(searchDockOpen));
  searchToggleBtn.setAttribute('aria-label', searchDockOpen ? 'Suche schließen' : active ? 'Suche öffnen, Filter aktiv' : 'Suche öffnen');
  searchToggleBtn.querySelector('.icon-btn-dot').hidden = !active || searchDockOpen;
  searchClearBtn.hidden = !eventSearchInput.value;
  eventFilterReset.hidden = !active;
  listCaptions.forEach((caption, index) => {
    caption.textContent = active && !searchDockOpen ? result?.text ?? eventFilterStatus.textContent : defaultListCaptions[index];
  });
}

function setMenuLevel(level, focus = true) {
  menuLevel = level;
  menuPopup.querySelector('.menu-levels').dataset.level = level;
  ['root', 'data'].forEach(name => {
    const panel = document.getElementById(`menu-${name}`);
    panel.inert = name !== level;
    panel.setAttribute('aria-hidden', String(name !== level));
  });
  document.getElementById('menu-data-btn').setAttribute('aria-expanded', String(level === 'data'));
  if (focus) document.getElementById(level === 'data' ? 'menu-back-btn' : 'menu-data-btn').focus();
}

function syncMenuPresentation() {
  const open = menuPopup.classList.contains('open');
  const modal = open && mobileMenuQuery.matches;
  menuPopup.classList.toggle('sheet', mobileMenuQuery.matches);
  menuPopup.toggleAttribute('aria-modal', modal);
  if (modal) menuPopup.setAttribute('aria-modal', 'true');
  if (modal !== menuModalActive) {
    setModalBackgroundInert(modal);
    menuModalActive = modal;
    backdrop.classList.toggle('open', modal);
    document.body.classList.toggle('modal-open', modal);
  }
  menuPopup.inert = !open;
}

function setMenuOpen(open) {
  const wasOpen = menuPopup.classList.contains('open');
  if (open && (recoveryDialog.open || aboutDialog.open || editSheet.classList.contains('open') || detailSheet.classList.contains('open'))) return;
  if (open && searchDockOpen) setSearchDockOpen(false, false);
  const menuButton = document.getElementById('menu-btn');
  menuPopup.classList.toggle('open', open);
  menuPopup.setAttribute('aria-hidden', String(!open));
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? 'Einstellungen schließen' : 'Einstellungen öffnen');
  if (!open) {
    setMenuLevel('root', false);
    menuPopup.classList.remove('dragging');
    menuPopup.style.transform = '';
  }
  syncMenuPresentation();
  if (open) requestAnimationFrame(() => {
    if (menuPopup.classList.contains('open')) menuPopup.querySelector('.theme-btn[aria-checked="true"]')?.focus();
  });
  else if (wasOpen && menuPopup.contains(document.activeElement)) menuButton.focus();
}

function handleRadioGroupKeydown(event) {
  const buttons = Array.from(event.currentTarget.querySelectorAll('[role="radio"]'));
  const index = buttons.indexOf(document.activeElement);
  if (index < 0) return;
  let next;
  if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = buttons.length - 1;
  else if (['ArrowRight', 'ArrowDown'].includes(event.key)) next = (index + 1) % buttons.length;
  else if (['ArrowLeft', 'ArrowUp'].includes(event.key)) next = (index - 1 + buttons.length) % buttons.length;
  else return;
  event.preventDefault();
  buttons[next].click();
  buttons[next].focus();
}

/* ── PREFERENCES ── */
function safeStorageGet(key, fallback = null) {
  try { return localStorage.getItem(key) ?? fallback; } catch (_) { return fallback; }
}

async function persistPreference(name, value) {
  const status = await savePreference(eventRepository, name, value);
  if (!status.ok) {
    showSnackbar(status.code === 'backup-restore-pending'
      ? 'Auswahl gilt nur in diesem Tab, bis die Backup-Wiederherstellung bereinigt ist.'
      : 'Auswahl gilt vorerst nur in diesem Tab: Einstellung konnte nicht dauerhaft gespeichert werden.');
  }
  return status;
}

function applyPreferences() {
  setTheme(safeStorageGet(preferenceKey('theme'), 'system'), false);
  setColor(safeStorageGet(preferenceKey('color'), 'purple'), false);
  setView(safeStorageGet(preferenceKey('view'), 'cards'), false);
}

function setTheme(theme, persist = true) {
  if (!['system', 'light', 'dark'].includes(theme)) theme = 'system';
  document.documentElement.dataset.theme = theme;
  document.querySelectorAll('.theme-btn').forEach(btn => {
    const active = btn.dataset.themeVal === theme;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
    btn.tabIndex = active ? 0 : -1;
  });
  const status = persist ? persistPreference('theme', theme) : { ok: true };
  updateThemeColor();
  return status;
}

function setColor(color, persist = true) {
  if (!['purple', 'blue', 'green', 'orange'].includes(color)) color = 'purple';
  document.documentElement.dataset.color = color;
  document.querySelectorAll('.color-btn').forEach(btn => {
    const active = btn.dataset.colorVal === color;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  const status = persist ? persistPreference('color', color) : { ok: true };
  updateThemeColor();
  return status;
}

function setView(view, persist = true) {
  if (!['cards', 'compact'].includes(view)) view = 'cards';
  document.documentElement.dataset.view = view;
  document.querySelectorAll('.view-btn').forEach(btn => {
    const active = btn.dataset.viewVal === view;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
    btn.tabIndex = active ? 0 : -1;
  });
  if (eventRenderer && eventStore) renderEvents();
  return persist ? persistPreference('view', view) : { ok: true };
}

function updateThemeColor() {
  requestAnimationFrame(() => {
    const primary = getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-primary').trim();
    if (primary) themeColorMeta.setAttribute('content', primary);
  });
}

function updateTodayLabel(date = new Date()) {
  const label = document.getElementById('app-bar-date');
  if (!label) return;
  label.textContent = new Intl.DateTimeFormat('de-DE', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
  }).format(date);
}

// Die UI besitzt Sheet-Zustand und Darstellung; der Controller erhält nur diese Schnittstelle.
function createEventControllerUI() {
  return {
    notify: showSnackbar,
    getEditBaseEvent: () => sheetState.editBaseEvent,
    closeAfterSave: closeSheets,
    openRecovery: openRecoveryDialog,
    reportFailure(message) {
      if (editSheet.classList.contains('open')) editFormStatus.textContent = message;
      showSnackbar(message);
    },
    refresh(change, store) {
      const detailEvent = sheetState.detailId ? store.getEvent(sheetState.detailId) : null;
      if (sheetState.detailId && !detailEvent && detailSheet.classList.contains('open')) {
        closeSheets();
      } else if (detailEvent && detailSheet.classList.contains('open')) {
        populateDetailSheet(detailEvent);
      }

      if (sheetState.editId && editSheet.classList.contains('open') && change.origin !== 'local') {
        const currentEvent = store.getEvent(sheetState.editId);
        if (!currentEvent) {
          editFormStatus.textContent = 'Dieses Ereignis wurde in einem anderen Tab gelöscht. Dein Entwurf bleibt geöffnet.';
        } else if (!eventsEqual(currentEvent, sheetState.editBaseEvent)) {
          editFormStatus.textContent = 'Dieses Ereignis wurde in einem anderen Tab geändert. Dein Entwurf bleibt bis zur Konfliktentscheidung geöffnet.';
        }
      }

      renderEvents();
      updateRecoveryStatus();
    }
  };
}

async function initializeDataArchitecture() {
  eventRepository ??= new EventRepository(installation, window);
  const initialSnapshot = await eventRepository.loadWithRecovery();
  eventStore = new EventStore(eventRepository, initialSnapshot);
  eventSync = new EventSync(eventRepository, eventStore.sourceId);
  eventController = new EventUIController(eventStore, eventSync, createEventControllerUI());
  eventController.connect();
  dataLoadWarning = backupStartupMessage || initialSnapshot.warning;
}

/* ── CALCULATOR ── */
function initCalculator() {
  const startInput = document.getElementById('calc-start');
  const endInput = document.getElementById('calc-end');
  const today = localDateInput();
  startInput.value = today;
  endInput.value = today;
  startInput.addEventListener('change', updateCalculator);
  endInput.addEventListener('change', updateCalculator);

  document.querySelectorAll('.calc-unit-chip').forEach(chip => {
    chip.setAttribute('aria-pressed', String(chip.classList.contains('selected')));
    chip.addEventListener('click', () => {
      chip.classList.toggle('selected');
      chip.setAttribute('aria-pressed', String(chip.classList.contains('selected')));
      updateCalculator();
    });
  });
  document.querySelectorAll('#unit-wrap .unit-chip').forEach(chip => chip.setAttribute('aria-pressed', String(chip.classList.contains('selected'))));
  updateCalculator();
}

function updateCalculator() {
  const startVal = document.getElementById('calc-start').value;
  const endVal = document.getElementById('calc-end').value;
  const container = document.getElementById('calc-flip-clock');

  if (!startVal || !endVal || !isValidDateInput(startVal) || !isValidDateInput(endVal)) {
    calcDirection.textContent = '';
    calcDirection.removeAttribute('data-direction');
    renderCalculatorMessage(container, 'Bitte Start- und Enddatum auswählen.');
    return;
  }

  const units = Array.from(document.querySelectorAll('.calc-unit-chip.selected')).map(c => c.dataset.unit);
  if (units.length === 0) {
    calcDirection.textContent = '';
    calcDirection.removeAttribute('data-direction');
    renderCalculatorMessage(container, 'Mindestens eine Zeiteinheit auswählen.');
    return;
  }

  const direction = compareDateKeys(startVal, endVal);
  const startLabel = formatCalendarDate(startVal, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const endLabel = formatCalendarDate(endVal, { day: '2-digit', month: '2-digit', year: 'numeric' });
  calcDirection.dataset.direction = direction < 0 ? 'forward' : direction > 0 ? 'backward' : 'same';
  calcDirection.textContent = direction < 0
    ? `Vorwärts: ${startLabel} → ${endLabel}`
    : direction > 0
      ? `Rückwärts: ${startLabel} → ${endLabel}`
      : `Gleiches Datum: ${startLabel}`;

  renderFlipClock(container, getCalendarDateDiff(startVal, endVal, units), true, 'Zeitdifferenz');
}

function renderCalculatorMessage(container, message) {
  clearFlipClock(container);
  calcResultStatus.textContent = message;
  const element = document.createElement('div');
  element.className = 'calc-message';
  element.setAttribute('aria-hidden', 'true');
  element.textContent = message;
  container.appendChild(element);
}

function scheduleTabIndicatorUpdate() {
  if (tabIndicatorFrame != null) cancelAnimationFrame(tabIndicatorFrame);
  tabIndicatorFrame = requestAnimationFrame(() => {
    tabIndicatorFrame = null;
    updateTabIndicator();
  });
}

function updateTabIndicator() {
  const active = tabItems[activeTab];
  if (!active) return;
  const first = tabItems[0];
  /* Alle Layout-Reads vor den Writes bündeln, damit kein erzwungener Reflow entsteht. */
  const activeRect = active.getBoundingClientRect();
  const firstRect = first.getBoundingClientRect();
  const desktop = desktopNavigationQuery.matches;
  const width = activeRect.width;
  const height = activeRect.height;
  const x = desktop ? 0 : activeRect.left - firstRect.left;
  const y = desktop ? activeRect.top - firstRect.top : 0;

  tabIndicator.style.width = `${width}px`;
  tabIndicator.style.height = `${height}px`;
  tabIndicator.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

/* ── RENDER & LIVE UPDATES ── */
function setTextIfChanged(element, value) {
  const text = String(value);
  if (element && element.textContent !== text) element.textContent = text;
}

function setAttributeIfChanged(element, name, value) {
  const text = String(value);
  if (element && element.getAttribute(name) !== text) element.setAttribute(name, text);
}

function formatProgressText(value) {
  return `${Number(value).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Prozent`;
}

function createEmptyStateElement(title, body, allowCreate) {
  const element = document.createElement('div');
  element.className = 'empty-state';

  const iconCircle = document.createElement('div');
  iconCircle.className = 'empty-icon-circle';
  iconCircle.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const svgParts = [
    ['rect', { x: '3', y: '4', width: '18', height: '18', rx: '2', ry: '2' }],
    ['line', { x1: '16', y1: '2', x2: '16', y2: '6' }],
    ['line', { x1: '8', y1: '2', x2: '8', y2: '6' }],
    ['line', { x1: '3', y1: '10', x2: '21', y2: '10' }]
  ];
  svgParts.forEach(([tagName, attributes]) => {
    const part = document.createElementNS('http://www.w3.org/2000/svg', tagName);
    Object.entries(attributes).forEach(([name, value]) => part.setAttribute(name, value));
    svg.appendChild(part);
  });
  iconCircle.appendChild(svg);

  const headline = document.createElement('div');
  headline.className = 'empty-headline';
  headline.textContent = title;
  const description = document.createElement('div');
  description.className = 'empty-body';
  description.textContent = body;
  element.append(iconCircle, headline, description);

  if (allowCreate) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'empty-add-btn ripple-host';
    button.dataset.emptyAdd = '';
    button.textContent = 'Erstes Ereignis erstellen';
    element.appendChild(button);
  }
  return element;
}

function getEventFilter() {
  const query = normalizeSearchText(eventSearchInput.value);
  return {
    terms: query ? query.split(/\s+/) : [],
    time: eventFilterState.time,
    kind: eventFilterState.kind
  };
}

function hasActiveEventFilter(filter = getEventFilter()) {
  return filter.terms.length > 0 || filter.time !== 'all' || filter.kind !== 'all';
}

function updateEventFilterStatus(matchCount, totalCount, filter) {
  const active = hasActiveEventFilter(filter);
  const text = active
    ? `${matchCount} von ${totalCount} ${totalCount === 1 ? 'Ereignis' : 'Ereignissen'} gefunden.`
    : `${totalCount} Ereignis${totalCount === 1 ? '' : 'se'} gespeichert.`;
  setTextIfChanged(eventFilterStatus, text);
  return { active, text, matchCount, termCount: filter.terms.length };
}

function resetEventFilters() {
  eventSearchInput.value = '';
  clearTimeout(searchInputTimer);
  eventFilterState.time = 'all';
  eventFilterState.kind = 'all';
  syncFilterChips();
  renderEvents();
  eventSearchInput.focus();
}

class EventListRenderer {
  constructor(futureContainer, pastContainer) {
    this.futureContainer = futureContainer;
    this.pastContainer = pastContainer;
    this.views = new Map();
    this.modelCache = new EventListModelCache();
    this.lastRenderStats = { modelCalculations: 0, reusedModels: 0, removedEntries: 0, updatedViews: 0, temporalChanged: false };
    this.emptyFuture = null;
    this.emptyPast = null;
    this.filterResult = null;
    this.nextTimedBoundaryAt = Infinity;
    this.lastTickTime = Date.now();
    this.observer = 'IntersectionObserver' in window
      ? new IntersectionObserver(entries => this.handleIntersections(entries), { rootMargin: '180px 0px' })
      : null;

    const openFromList = event => {
      const card = event.target.closest('.event-card[data-event-id]');
      if (card) openDetailSheet(card.dataset.eventId);
    };
    this.futureContainer.addEventListener('click', openFromList);
    this.pastContainer.addEventListener('click', openFromList);
  }

  handleIntersections(entries) {
    const now = Date.now();
    const viewerToday = formatInstantDateKey(now, getSystemTimeZone());
    entries.forEach(entry => {
      const view = this.views.get(entry.target.dataset.eventId);
      if (!view) return;
      view.isVisible = entry.isIntersecting;
      if (view.isVisible) this.updateLiveView(view, now, true, viewerToday);
    });
    updateLiveSchedulerCadence();
  }

  render(events, nowTime = Date.now(), { forceTemporal = false, filter = getEventFilter() } = {}) {
    const viewerTimeZone = getSystemTimeZone();
    const viewerToday = formatInstantDateKey(nowTime, viewerTimeZone);
    const viewMode = document.documentElement.dataset.view || 'cards';
    const cacheResult = this.modelCache.prepare(events, {
      nowTime, viewerTimeZone, viewerToday, forceTemporal
    }, createEventTimeModel);
    const prepared = cacheResult.prepared;
    const matching = prepared.filter(item => matchesEventFilter(item.event, item.model, filter));
    const activeIds = new Set(matching.map(item => item.event.id));
    let updatedViews = 0;

    this.views.forEach((view, id) => {
      if (activeIds.has(id)) return;
      this.observer?.unobserve(view.element);
      clearFlipClock(view.clock);
      view.element.remove();
      view.event = null;
      view.model = null;
      view.difference = null;
      view.differenceKey = '';
      this.views.delete(id);
    });

    const future = [];
    const past = [];
    matching.forEach(item => {
      let view = this.views.get(item.event.id);
      if (!view) {
        view = this.createView(item.event.id);
        this.views.set(item.event.id, view);
      }
      const viewModeChanged = view.viewModeKey !== viewMode;
      if (item.eventChanged || item.modelChanged || viewModeChanged) {
        this.updateView(view, item.event, item.eventKey, item.model, nowTime, viewMode);
        updatedViews++;
      } else {
        // Store-Snapshots können neue Objektidentitäten haben; der modellrelevante Schlüssel blieb gleich.
        view.event = item.event;
      }
      (item.model.isPast ? past : future).push({ ...item, view });
    });

    // Auch ausgefilterte Termine müssen beim Auftreten neu eingeordnet werden.
    this.nextTimedBoundaryAt = prepared.reduce((next, item) => {
      const boundary = item.event.recurrence === 'yearly' ? item.model.nextOccurrenceAt
        : item.model.kind === 'timed' && !item.model.isPast ? item.model.targetTime : Infinity;
      return Math.min(next, boundary);
    }, Infinity);
    this.lastTickTime = nowTime;
    this.lastRenderStats = { ...cacheResult.stats, updatedViews };

    future.sort(comparePreparedEvents);
    past.sort((left, right) => comparePreparedEvents(right, left));
    this.reconcileList(this.futureContainer, future, false, { hasEvents: prepared.length > 0, filterActive: hasActiveEventFilter(filter) });
    this.reconcileList(this.pastContainer, past, true, { hasEvents: prepared.length > 0, filterActive: hasActiveEventFilter(filter) });

    setTextIfChanged(futureCount, future.length);
    setTextIfChanged(pastCount, past.length);
    setTextIfChanged(nextEventCopy, future.length
      ? `Als Nächstes: ${future[0].event.name} · ${formatEventBadgeDate(future[0].model.targetLocalDate, future[0].model.viewerToday)}`
      : 'Noch ist alles offen – erschaffe einen Moment, auf den du dich freuen kannst.');
    this.filterResult = updateEventFilterStatus(matching.length, prepared.length, filter);
    return this.filterResult;
  }

  createView(id) {
    const viewA11yId = ++eventViewSequence;
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'event-card ripple-host stagger-enter no-image';
    element.dataset.eventId = id;

    const background = document.createElement('div');
    background.className = 'card-bg';
    const scrim = document.createElement('div');
    scrim.className = 'card-scrim';
    const content = document.createElement('div');
    content.className = 'card-content';
    const meta = document.createElement('div');
    meta.className = 'card-meta';
    const badge = document.createElement('span');
    badge.className = 'card-badge';
    badge.id = `event-badge-${viewA11yId}`;
    meta.appendChild(badge);
    const name = document.createElement('div');
    name.className = 'card-name';
    name.id = `event-name-${viewA11yId}`;
    const clock = document.createElement('div');
    clock.className = 'flip-clock';
    clock.dataset.clockFor = id;
    element.setAttribute('aria-labelledby', name.id);
    element.setAttribute('aria-describedby', badge.id);
    content.append(meta, name, clock);
    element.append(background, scrim, content);

    const view = {
      id, element, background, content, badge, name, clock,
      progressWrap: null, progressBar: null,
      event: null, model: null, imageSource: null, unitsKey: '', viewModeKey: '',
      difference: null, differenceKey: '', differenceCalculations: 0,
      staggerIndex: null, isVisible: !this.observer,
      nextUpdateAt: 0, nextClockUpdateAt: 0, nextProgressUpdateAt: 0, lastProgressWidth: null
    };
    this.observer?.observe(element);
    return view;
  }

  updateView(view, event, eventKey, model, nowTime, viewMode) {
    view.event = event;
    view.model = model;
    view.eventKey = eventKey;
    view.viewModeKey = viewMode;
    view.difference = null;
    view.differenceKey = '';
    setTextIfChanged(view.name, event.name);
    setTextIfChanged(view.badge, `${event.recurrence === 'yearly' ? 'Jährlich · ' : ''}${model.exhausted ? 'Datumsgrenze erreicht' : formatEventBadgeDate(model.targetLocalDate, model.viewerToday)}`);
    view.element.classList.toggle('no-image', !event.img);

    if (view.imageSource !== event.img) {
      view.imageSource = event.img;
      view.background.style.backgroundImage = event.img ? `url(${JSON.stringify(event.img)})` : '';
    }

    const unitsKey = event.units.join('|');
    if (view.unitsKey !== unitsKey) {
      view.unitsKey = unitsKey;
      clearFlipClock(view.clock);
    }

    const clockSummary = updateFlipClockSummary(
      view.clock,
      getCachedViewDifference(view, nowTime),
      false,
      model.isPast ? 'Seit dem Ereignis vergangen' : 'Noch bis zum Ereignis'
    );
    setAttributeIfChanged(view.element, 'aria-describedby', `${view.badge.id} ${clockSummary.id}`);

    const hasProgress = event.recurrence === 'yearly' ? Boolean(model.refDate) : event.refDate !== '';
    if (hasProgress && !view.progressWrap) {
      view.progressWrap = document.createElement('div');
      view.progressWrap.className = 'card-progress-wrap';
      view.progressWrap.setAttribute('role', 'progressbar');
      view.progressWrap.setAttribute('aria-valuemin', '0');
      view.progressWrap.setAttribute('aria-valuemax', '100');
      view.progressWrap.setAttribute('aria-valuenow', '0');
      view.progressWrap.setAttribute('aria-valuetext', '0 Prozent');
      view.progressWrap.setAttribute('aria-label', `Fortschritt bis ${event.name}`);
      view.progressBar = document.createElement('div');
      view.progressBar.className = 'card-progress-bar';
      view.progressBar.setAttribute('aria-hidden', 'true');
      view.progressWrap.appendChild(view.progressBar);
      view.content.appendChild(view.progressWrap);
    } else if (!hasProgress && view.progressWrap) {
      view.progressWrap.remove();
      view.progressWrap = null;
      view.progressBar = null;
      view.lastProgressWidth = null;
    }
    if (view.progressWrap) setAttributeIfChanged(view.progressWrap, 'aria-label', `Fortschritt bis ${event.name}`);

    view.nextUpdateAt = 0;
    view.nextClockUpdateAt = 0;
    view.nextProgressUpdateAt = 0;
    if (view.isVisible) this.updateLiveView(view, nowTime, true, model.viewerToday);
  }

  updateLiveView(view, nowTime, force = false, viewerToday = null) {
    if (!view.event || !view.model || (!force && nowTime < view.nextUpdateAt)) return;
    const nextViewerToday = viewerToday || formatInstantDateKey(nowTime, getSystemTimeZone());
    if (view.model.viewerToday !== nextViewerToday) {
      view.model.viewerToday = nextViewerToday;
      view.difference = null;
      view.differenceKey = '';
    }
    const clockDue = force || nowTime >= view.nextClockUpdateAt;
    const progressDue = Boolean(view.progressBar) && (force || nowTime >= view.nextProgressUpdateAt);

    if (clockDue) {
      const summary = renderFlipClock(
        view.clock,
        getCachedViewDifference(view, nowTime),
        false,
        view.model.isPast ? 'Seit dem Ereignis vergangen' : 'Noch bis zum Ereignis'
      );
      setAttributeIfChanged(view.element, 'aria-describedby', `${view.badge.id} ${summary.id}`);
      let clockCadence = Infinity;
      if (view.event.kind === 'timed') {
        if (view.event.units.includes('seconds')) clockCadence = MS_PER_SECOND;
        else if (view.event.units.some(unit => unit !== 'seconds')) clockCadence = MS_PER_MINUTE;
      }
      view.nextClockUpdateAt = Number.isFinite(clockCadence)
        ? Math.floor(nowTime / clockCadence) * clockCadence + clockCadence
        : Infinity;
    }

    if (progressDue) {
      const progress = eventProgress(view.event, view.model, nowTime) ?? 0;
      const width = progress.toFixed(3);
      if (view.lastProgressWidth !== width) {
        view.progressBar.style.width = `${width}%`;
        view.lastProgressWidth = width;
      }
      setAttributeIfChanged(view.progressWrap, 'aria-valuenow', progress.toFixed(1));
      setAttributeIfChanged(view.progressWrap, 'aria-valuetext', formatProgressText(progress));
      const progressCadence = view.event.kind === 'timed' ? MS_PER_SECOND : Infinity;
      view.nextProgressUpdateAt = Number.isFinite(progressCadence)
        ? Math.floor(nowTime / progressCadence) * progressCadence + progressCadence
        : Infinity;
    } else if (!view.progressBar) {
      view.nextProgressUpdateAt = Infinity;
    }

    view.nextUpdateAt = Math.min(view.nextClockUpdateAt, view.nextProgressUpdateAt);
  }

  reconcileList(container, items, isPast, { hasEvents, filterActive }) {
    const emptyKey = isPast ? 'emptyPast' : 'emptyFuture';
    if (items.length === 0) {
      const noMatches = hasEvents && filterActive;
      const mode = noMatches ? 'filtered' : 'default';
      if (this[emptyKey]?.dataset.emptyMode !== mode) {
        this[emptyKey]?.remove();
        this[emptyKey] = createEmptyStateElement(
          noMatches ? 'Keine passenden Ereignisse' : isPast ? 'Noch nichts im Rückblick' : 'Deine Zukunft ist noch ganz offen',
          noMatches ? 'Passe die Suche oder Filter an, um andere Ereignisse anzuzeigen.' : isPast ? 'Sobald ein Ereignis erreicht ist, wandert es automatisch hierher.' : 'Lege deinen ersten Moment an – vom Urlaub bis zum persönlichen Meilenstein.',
          !isPast && !noMatches
        );
        this[emptyKey].dataset.emptyMode = mode;
        container.appendChild(this[emptyKey]);
      }
      return;
    }

    this[emptyKey]?.remove();
    this[emptyKey] = null;
    let cursor = container.firstElementChild;
    items.forEach((item, index) => {
      const staggerIndex = String(Math.min(index, 8));
      if (item.view.staggerIndex !== staggerIndex) {
        item.view.staggerIndex = staggerIndex;
        item.view.element.style.setProperty('--stagger-index', staggerIndex);
      }
      if (item.view.element === cursor) {
        cursor = cursor.nextElementSibling;
      } else {
        container.insertBefore(item.view.element, cursor);
      }
    });
  }

  hasTimedBoundaryCrossed(nowTime) {
    const clockMovedBackward = nowTime < this.lastTickTime;
    this.lastTickTime = nowTime;
    return clockMovedBackward || nowTime >= this.nextTimedBoundaryAt;
  }

  updateLive(nowTime = Date.now(), force = false) {
    const viewerToday = formatInstantDateKey(nowTime, getSystemTimeZone());
    this.views.forEach(view => {
      if (view.isVisible) this.updateLiveView(view, nowTime, force, viewerToday);
    });
  }

  getRenderStats() {
    return { ...this.lastRenderStats };
  }

  needsSecondUpdates() {
    return [...this.views.values()].some(view => view.isVisible && view.event?.kind === 'timed' && (
      view.event.units.includes('seconds') || view.event.refDate !== '' || view.event.recurrence === 'yearly'
    ));
  }
}

function renderEvents(nowTime = Date.now(), { temporal = false } = {}) {
  const result = eventRenderer?.render(eventStore.getEvents(), nowTime, { forceTemporal: temporal, filter: getEventFilter() });
  updateSearchTriggerState(result);
  searchHint.hidden = !result || result.termCount < 2 || result.matchCount !== 0;
  updateLiveSchedulerCadence();
}

function updateDetailLive(nowTime, force = false) {
  if (!sheetState.detailId || !detailSheet.classList.contains('open')) return;
  if (!force && nowTime < detailNextUpdateAt) return;
  const event = eventStore.getEvent(sheetState.detailId);
  if (!event) return;
  const model = createEventTimeModel(event, nowTime);
  if (!model) return;
  const clockDue = force || nowTime >= detailNextClockUpdateAt;
  if (event.recurrence === 'yearly') updateDetailDate(event, model);
  const hasProgress = event.recurrence === 'yearly' ? Boolean(model.refDate) : event.refDate !== '';
  const progressDue = hasProgress && (force || nowTime >= detailNextProgressUpdateAt);

  if (clockDue) {
    renderFlipClock(
      detailFlipClock,
      eventDifference(event, model, nowTime),
      true,
      model.isPast ? 'Seit diesem Ereignis vergangen' : 'Noch bis zu diesem Ereignis'
    );
    let clockCadence = Infinity;
    if (event.kind === 'timed') {
      clockCadence = event.units.includes('seconds') ? MS_PER_SECOND : MS_PER_MINUTE;
    }
    detailNextClockUpdateAt = Number.isFinite(clockCadence)
      ? Math.floor(nowTime / clockCadence) * clockCadence + clockCadence
      : Infinity;
  }

  if (progressDue) {
    const progress = eventProgress(event, model, nowTime) ?? 0;
    const width = `${progress.toFixed(3)}%`;
    if (force || detailProgressFill.style.width !== width) detailProgressFill.style.width = width;
    setTextIfChanged(detailProgressPct, `${progress.toFixed(1)}%`);
    setAttributeIfChanged(detailProgressWrap, 'aria-valuenow', progress.toFixed(1));
    setAttributeIfChanged(detailProgressWrap, 'aria-valuetext', formatProgressText(progress));
    const progressCadence = event.kind === 'timed' ? MS_PER_SECOND : Infinity;
    detailNextProgressUpdateAt = Number.isFinite(progressCadence)
      ? Math.floor(nowTime / progressCadence) * progressCadence + progressCadence
      : Infinity;
  } else if (!hasProgress) {
    detailNextProgressUpdateAt = Infinity;
  }
  detailNextUpdateAt = Math.min(detailNextClockUpdateAt, detailNextProgressUpdateAt, model.nextOccurrenceAt ?? Infinity);
}

function getMonotonicTime() {
  return typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now();
}

function getTemporalMarker(nowTime = Date.now()) {
  const timeZone = getSystemTimeZone();
  return `${timeZone}|${formatInstantDateKey(nowTime, timeZone)}`;
}

class TemporalContextTracker {
  constructor(nowTime = Date.now(), monotonicTime = getMonotonicTime()) {
    this.reset(nowTime, monotonicTime);
  }

  reset(nowTime = Date.now(), monotonicTime = getMonotonicTime()) {
    this.wallTime = nowTime;
    this.monotonicTime = monotonicTime;
    this.marker = getTemporalMarker(nowTime);
  }

  observe(nowTime = Date.now(), monotonicTime = getMonotonicTime()) {
    const marker = getTemporalMarker(nowTime);
    const wallElapsed = nowTime - this.wallTime;
    const monotonicElapsed = monotonicTime - this.monotonicTime;
    const clockJumped = Math.abs(wallElapsed - monotonicElapsed) > CLOCK_JUMP_TOLERANCE_MS;
    const markerChanged = marker !== this.marker;
    const previousMarker = this.marker;
    this.wallTime = nowTime;
    this.monotonicTime = monotonicTime;
    this.marker = marker;
    return { changed: clockJumped || markerChanged, clockJumped, markerChanged, previousMarker, marker };
  }
}

function detailNeedsSecondUpdates() {
  if (!sheetState.detailId || !detailSheet.classList.contains('open')) return false;
  const event = eventStore.getEvent(sheetState.detailId);
  return Boolean(event?.kind === 'timed' && (event.units.includes('seconds') || event.refDate !== '' || event.recurrence === 'yearly'));
}

function getLiveUpdateIntervalMs() {
  return eventRenderer?.needsSecondUpdates() || detailNeedsSecondUpdates()
    ? ACTIVE_UPDATE_INTERVAL_MS
    : TEMPORAL_CHECK_INTERVAL_MS;
}

function updateLiveSchedulerCadence() {
  liveScheduler?.setIntervalMs(getLiveUpdateIntervalMs());
}

function tick(force = false) {
  if (document.hidden && !force) return;
  const now = Date.now();
  const temporalChange = temporalContextTracker?.observe(now);
  if (temporalChange?.changed) {
    handleTemporalContextRefresh(now);
    return;
  }
  if (eventRenderer?.hasTimedBoundaryCrossed(now)) {
    renderEvents(now, { temporal: true });
    force = true;
  }
  eventRenderer?.updateLive(now, force);
  updateDetailLive(now, force);
  updateLiveSchedulerCadence();
}

class SelfCorrectingScheduler {
  constructor(callback, intervalMs) {
    this.callback = callback;
    this.intervalMs = intervalMs;
    this.timer = null;
    this.running = false;
    this.handleVisibility = () => {
      this.clearTimer();
      if (!document.hidden && this.running) {
        this.callback(true);
        this.scheduleNext();
      }
    };
    this.handleTimeout = () => {
      this.timer = null;
      if (!this.running || document.hidden) return;
      this.callback(false);
      this.scheduleNext();
    };
  }

  start() {
    if (this.running) return;
    this.running = true;
    document.addEventListener('visibilitychange', this.handleVisibility);
    if (!document.hidden) {
      this.callback(true);
      this.scheduleNext();
    }
  }

  setIntervalMs(intervalMs) {
    if (!Number.isFinite(intervalMs) || intervalMs <= 0 || intervalMs === this.intervalMs) return;
    this.intervalMs = intervalMs;
    if (this.running && !document.hidden && this.timer != null) this.scheduleNext();
  }

  scheduleNext() {
    this.clearTimer();
    const now = Date.now();
    const nextBoundary = Math.floor(now / this.intervalMs) * this.intervalMs + this.intervalMs;
    this.timer = setTimeout(this.handleTimeout, Math.max(16, nextBoundary - now + 4));
  }

  clearTimer() {
    if (this.timer != null) clearTimeout(this.timer);
    this.timer = null;
  }

  stop() {
    this.running = false;
    this.clearTimer();
    document.removeEventListener('visibilitychange', this.handleVisibility);
  }
}

function nextLocalDayBoundary(nowTime = Date.now()) {
  const timeZone = getSystemTimeZone();
  let dateKey = addCalendarDateDays(formatInstantDateKey(nowTime, timeZone), 1);
  for (let attempts = 0; attempts < 4 && dateKey; attempts++) {
    const start = resolveStartOfZonedDay(dateKey, timeZone);
    if (start && start.instant > nowTime) return start.instant;
    dateKey = addCalendarDateDays(dateKey, 1);
  }
  return nowTime + MS_PER_DAY;
}

class MidnightRefreshScheduler {
  constructor(callback) {
    this.callback = callback;
    this.timer = null;
    this.running = false;
    this.marker = '';
    this.handleVisibility = () => {
      this.clearTimer();
      if (!document.hidden && this.running) {
        const now = Date.now();
        this.refreshIfNeeded(false, now);
        this.scheduleNext(now);
      }
    };
    this.handleTimeout = () => {
      this.timer = null;
      if (!this.running || document.hidden) return;
      const now = Date.now();
      this.refreshIfNeeded(true, now);
      this.scheduleNext(now);
    };
  }

  getMarker(nowTime = Date.now()) {
    return getTemporalMarker(nowTime);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.marker = this.getMarker();
    document.addEventListener('visibilitychange', this.handleVisibility);
    if (!document.hidden) this.scheduleNext();
  }

  refreshIfNeeded(force = false, nowTime = Date.now()) {
    const nextMarker = this.getMarker(nowTime);
    if (!force && nextMarker === this.marker) return;
    this.marker = nextMarker;
    this.callback(nowTime);
  }

  scheduleNext(nowTime = Date.now()) {
    this.clearTimer();
    const boundary = nextLocalDayBoundary(nowTime);
    this.timer = setTimeout(this.handleTimeout, Math.max(100, boundary - nowTime + 75));
  }

  rebase(nowTime = Date.now()) {
    this.marker = this.getMarker(nowTime);
    if (this.running && !document.hidden) this.scheduleNext(nowTime);
  }

  clearTimer() {
    if (this.timer != null) clearTimeout(this.timer);
    this.timer = null;
  }

  stop() {
    this.running = false;
    this.clearTimer();
    document.removeEventListener('visibilitychange', this.handleVisibility);
  }
}

function refreshTemporalViews(nowTime) {
  updateTodayLabel(new Date(nowTime));
  detailNextUpdateAt = 0;
  detailNextClockUpdateAt = 0;
  detailNextProgressUpdateAt = 0;
  renderEvents(nowTime, { temporal: true });
  updateDetailLive(nowTime, true);
  updateLiveSchedulerCadence();
}

function handleTemporalContextRefresh(nowTime = Date.now()) {
  temporalContextTracker?.reset(nowTime);
  midnightScheduler?.rebase(nowTime);
  refreshTemporalViews(nowTime);
}

function handleMidnightRefresh(nowTime = Date.now()) {
  temporalContextTracker?.reset(nowTime);
  refreshTemporalViews(nowTime);
}

const flipClockStates = new WeakMap();

function cancelFlipDigitAnimation(digit) {
  if (digit?.animationTimer != null) clearTimeout(digit.animationTimer);
  if (digit) {
    digit.animationTimer = null;
    digit.animationToken++;
  }
}

function clearFlipClock(container) {
  const state = flipClockStates.get(container);
  state?.columns.forEach(column => column.digits.forEach(cancelFlipDigitAnimation));
  flipClockStates.delete(container);
  container.replaceChildren();
}

function createFlipDigit(isWide) {
  const wrap = document.createElement('div');
  wrap.className = isWide ? 'detail-flip-digit-wrap wide' : 'flip-digit-wrap';
  wrap.setAttribute('aria-hidden', 'true');
  const faceClass = isWide ? 'detail-flip-face flip-face' : 'flip-face';

  const createFace = className => {
    const face = document.createElement('div');
    face.className = `${faceClass} ${className}`;
    face.textContent = '0';
    return face;
  };

  const topFront = createFace('flip-face-top flip-face-front face-top-front');
  const botFront = createFace('flip-face-bottom flip-face-front face-bot-front');
  const topBack = createFace('flip-face-top flip-face-back face-top-back');
  const botBack = createFace('flip-face-bottom flip-face-back face-bot-back');
  wrap.append(topFront, botFront, topBack, botBack);
  return { wrap, topFront, botFront, topBack, botBack, animationTimer: null, animationToken: 0 };
}

function formatAccessibleDifference(diffObj) {
  const parts = diffObj.map(item => {
    const forms = unitSpokenForms[item.unit] || [item.unit, item.unit];
    const label = Number(item.val) === 1 ? forms[0] : forms[1];
    return `${item.val} ${label}`;
  });
  return parts.length ? parts.join(', ') : '0 Sekunden';
}

function ensureFlipClockState(container, isWide) {
  let state = flipClockStates.get(container);
  if (!state || state.isWide !== isWide) {
    clearFlipClock(container);
    const isCalculatorOutput = container.id === 'calc-flip-clock';
    const summary = isCalculatorOutput ? calcResultStatus : document.createElement('span');
    if (!isCalculatorOutput) {
      summary.className = 'visually-hidden';
      summary.id = `flip-summary-${++flipSummarySequence}`;
      summary.dataset.flipSummary = '';
      summary.setAttribute('role', 'timer');
      summary.setAttribute('aria-live', 'off');
      summary.setAttribute('aria-atomic', 'true');
      container.appendChild(summary);
    }
    state = { isWide, summary, isCalculatorOutput, columns: new Map() };
    flipClockStates.set(container, state);
  }
  return state;
}

function updateFlipClockSummary(container, diffObj, isWide, summaryPrefix = 'Zeitspanne') {
  const state = ensureFlipClockState(container, isWide);
  state.summary.textContent = `${summaryPrefix}: ${formatAccessibleDifference(diffObj)}.`;
  return state.summary;
}

function renderFlipClock(container, diffObj, isWide, summaryPrefix = 'Zeitspanne') {
  const state = ensureFlipClockState(container, isWide);
  updateFlipClockSummary(container, diffObj, isWide, summaryPrefix);

  const activeUnits = new Set(diffObj.map(item => item.unit));
  state.columns.forEach((column, unit) => {
    if (!activeUnits.has(unit)) {
      column.digits.forEach(cancelFlipDigitAnimation);
      column.element.remove();
      state.columns.delete(unit);
    }
  });

  let cursor = state.isCalculatorOutput ? container.firstElementChild : state.summary.nextElementSibling;
  diffObj.forEach(item => {
    let column = state.columns.get(item.unit);
    if (!column) {
      const element = document.createElement('div');
      element.className = isWide ? 'detail-flip-col' : 'flip-col';
      element.dataset.unit = item.unit;
      element.setAttribute('aria-hidden', 'true');

      const row = document.createElement('div');
      row.className = isWide ? 'detail-flip-digits-row' : 'flip-digits-row';
      const label = document.createElement('div');
      label.className = isWide ? 'detail-flip-label' : 'flip-label';
      label.textContent = unitTranslations[item.unit];
      element.append(row, label);
      column = { element, row, digits: [] };
      state.columns.set(item.unit, column);
    }
    if (column.element === cursor) {
      cursor = cursor.nextElementSibling;
    } else {
      container.insertBefore(column.element, cursor);
    }

    const valStr = String(item.val).padStart(2, '0');
    while (column.digits.length < valStr.length) {
      const digit = createFlipDigit(isWide);
      column.digits.push(digit);
      column.row.appendChild(digit.wrap);
    }
    while (column.digits.length > valStr.length) {
      const digit = column.digits.pop();
      cancelFlipDigitAnimation(digit);
      digit.wrap.remove();
    }

    for (let index = 0; index < valStr.length; index++) {
      const digit = column.digits[index];
      const newVal = valStr[index];
      const oldVal = digit.wrap.dataset.val;
      if (newVal === oldVal) continue;

      cancelFlipDigitAnimation(digit);
      const animationToken = digit.animationToken;
      digit.wrap.dataset.val = newVal;
      if (oldVal !== undefined && !reducedMotionQuery.matches) {
        digit.wrap.classList.remove('flipping');
        digit.topFront.textContent = oldVal;
        digit.botFront.textContent = oldVal;
        digit.topBack.textContent = newVal;
        digit.botBack.textContent = newVal;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (digit.animationToken === animationToken) digit.wrap.classList.add('flipping');
        }));
        digit.animationTimer = setTimeout(() => {
          if (digit.animationToken !== animationToken) return;
          digit.topFront.textContent = newVal;
          digit.botFront.textContent = newVal;
          digit.wrap.classList.remove('flipping');
          digit.animationTimer = null;
        }, getFlipAnimationDuration());
      } else {
        digit.topFront.textContent = newVal;
        digit.botFront.textContent = newVal;
        digit.topBack.textContent = newVal;
        digit.botBack.textContent = newVal;
      }
    }
  });
  return state.summary;
}

function getFlipAnimationDuration() {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--flip-animation-duration').trim();
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount) || amount < 0) return 340;
  return value.endsWith('s') && !value.endsWith('ms') ? amount * 1000 : amount;
}

/* ── MODALS & FORMS ── */
function openDetailSheet(id) {
  const ev = eventStore.getEvent(id);
  if (!ev) return;
  if (!modalHistoryActive) lastFocusedElement = document.activeElement;
  sheetState.detailId = id;
  populateDetailSheet(ev);
  clearFlipClock(detailFlipClock);
  showSheet(detailSheet);
  tick(true);
  requestAnimationFrame(() => document.getElementById('detail-close-btn').focus());
}

function populateDetailSheet(ev) {
  detailNextUpdateAt = 0;
  detailNextClockUpdateAt = 0;
  detailNextProgressUpdateAt = 0;
  document.getElementById('detail-name').textContent = ev.name;
  const heroBg = document.getElementById('detail-hero-bg');
  heroBg.style.backgroundImage = ev.img ? `url(${JSON.stringify(ev.img)})` : 'linear-gradient(145deg, hsl(var(--hue-primary), 48%, 30%), hsl(var(--hue-primary), 38%, 17%))';

  updateDetailDate(ev, createEventTimeModel(ev));

  const descRow = document.getElementById('detail-desc-row');
  descRow.hidden = !ev.desc;
  document.getElementById('detail-desc').textContent = ev.desc || '';
}

function updateDetailDate(ev, model) {
  const annual = ev.recurrence === 'yearly';
  const date = annual && model ? model.targetDate : ev.date;
  const prefix = annual ? model?.exhausted ? 'Letztes darstellbares Auftreten: ' : 'Nächstes Auftreten: ' : '';
  const dateLabel = formatCalendarDate(date, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  if (ev.kind === 'all-day') {
    setTextIfChanged(document.getElementById('detail-date'), `${prefix}${dateLabel} · ganztägig`);
  } else {
    const resolution = annual
      ? resolveAnnualDateTime(date, ev.time, ev.timeZone, ev.disambiguation)
      : resolveZonedDateTime(date, ev.time, ev.timeZone, ev.disambiguation);
    const occurrence = resolution.status === 'ambiguous'
      ? ` · ${ev.disambiguation === 'later' ? 'zweites' : 'erstes'} Vorkommen`
      : '';
    const actual = resolution.status === 'shifted'
      ? new Intl.DateTimeFormat('de-DE', { timeZone: ev.timeZone, dateStyle: 'long', timeStyle: 'short' }).format(new Date(resolution.instant))
      : `${dateLabel}, ${ev.time} Uhr`;
    setTextIfChanged(document.getElementById('detail-date'), `${prefix}${actual} · ${ev.timeZone}${occurrence}${resolution.status === 'shifted' ? ' · wegen Zeitlücke vorwärts verschoben' : ''}`);
  }
  const recurrenceCopy = document.getElementById('detail-recurrence');
  recurrenceCopy.hidden = !annual;
  if (annual) setTextIfChanged(recurrenceCopy,
    `Jährlich ab ${formatCalendarDate(ev.date, { day: '2-digit', month: '2-digit', year: 'numeric' })}. 29. Februar: in Nichtschaltjahren 28. Februar. ${ev.kind === 'all-day' ? 'Ganztägig nach dem Kalendertag des Geräts; heute bleibt der Zähler bei null.' : `Feste Zeitzone ${ev.timeZone}; bei doppelter Uhrzeit immer ${ev.disambiguation === 'later' ? 'zweites' : 'erstes'} Vorkommen, Zeitlücken werden um ihre Dauer vorwärts verschoben. Nach dem Zeitpunkt zählt das nächste Jahr.`} Fortschritt vom vorherigen Jahrestermin. ${model?.exhausted ? 'Nach dem Jahr 9999 kann kein nächstes Auftreten dargestellt werden.' : ''}`.trim());

  const refDate = annual ? model?.refDate || '' : ev.refDate;
  if (refDate !== '') {
    detailProgressWrap.hidden = false;
    setTextIfChanged(document.getElementById('detail-progress-label'), annual
      ? 'Fortschritt seit dem vorherigen Jahrestermin'
      : `Fortschritt seit ${formatCalendarDate(refDate, { day: '2-digit', month: '2-digit', year: 'numeric' })}`);
    detailProgressWrap.setAttribute('aria-label', `Fortschritt bis ${ev.name}`);
  } else {
    detailProgressWrap.hidden = true;
  }
}

function openEditSheet(id = null) {
  const previousFocus = document.activeElement;
  if (!modalHistoryActive) lastFocusedElement = previousFocus;
  hideSheets(false, false);
  sheetState.editId = id;
  imgData = null;
  clearImage();
  document.getElementById('edit-headline').textContent = id ? 'Ereignis bearbeiten' : 'Neues Ereignis';

  const ev = id ? eventStore.getEvent(id) : null;
  if (id && !ev) {
    sheetState.editId = null;
    sheetState.editBaseEvent = null;
    return showSnackbar('Ereignis wurde nicht gefunden.');
  }
  sheetState.editBaseEvent = ev;
  sheetState.editTimeZone = ev?.timeZone || getSystemTimeZone();
  eventNameInput.value = ev?.name || '';
  eventDateInput.value = ev?.date || '';
  eventTimeInput.value = ev?.time || '';
  eventRecurrenceInput.value = ev?.recurrence || 'none';
  eventRefDateInput.value = ev?.refDate || '';
  eventDescriptionInput.value = ev?.desc || '';
  dstChoiceInput.value = ev?.disambiguation || 'earlier';
  resetEditorValidation();
  updateRecurrenceEditor();
  updateDateTimeDisambiguation();

  document.querySelectorAll('#unit-wrap .unit-chip').forEach(chip => {
    const selected = ev ? ev.units.includes(chip.dataset.unit) : DEFAULT_UNITS.includes(chip.dataset.unit);
    chip.classList.toggle('selected', selected);
    chip.setAttribute('aria-pressed', String(selected));
  });

  if (ev?.img) {
    if (/^https?:/i.test(ev.img)) document.getElementById('f-img-url').value = ev.img;
    setPreview(ev.img);
    if (ev.img.startsWith('data:image/')) imgData = ev.img;
  }

  showSheet(editSheet);
  setTimeout(() => eventNameInput.focus(), 120);
}

function setModalBackgroundInert(shouldBeInert) {
  if (shouldBeInert) {
    modalBackgroundElements.forEach(element => {
      if (!modalBackgroundState.has(element)) modalBackgroundState.set(element, element.hasAttribute('inert'));
      element.setAttribute('inert', '');
    });
    return;
  }
  modalBackgroundState.forEach((hadInert, element) => {
    if (!element.isConnected) return;
    element.toggleAttribute('inert', hadInert);
  });
  modalBackgroundState.clear();
}

function getOpenSheet() {
  if (editSheet.classList.contains('open')) return editSheet;
  if (detailSheet.classList.contains('open')) return detailSheet;
  if (menuModalActive) return menuPopup;
  return null;
}

const focusableSelector = [
  'a[href]', 'area[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])', 'textarea:not([disabled])', 'iframe', 'object', 'embed',
  '[contenteditable="true"]', '[tabindex]:not([tabindex="-1"])'
].join(',');

function getFocusableElements(container) {
  return Array.from(container.querySelectorAll(focusableSelector)).filter(element => {
    if (!(element instanceof HTMLElement) || element.tabIndex < 0 || element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none' && element.getClientRects().length > 0;
  });
}

function isUsableFocusTarget(element) {
  if (!(element instanceof HTMLElement) || !element.isConnected || element.hidden || element.matches(':disabled')) return false;
  if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  return getComputedStyle(element).visibility !== 'hidden';
}

function restoreModalFocus(preferredTarget) {
  const fallback = activeTab !== 2 && isUsableFocusTarget(addBtn)
    ? addBtn
    : isUsableFocusTarget(tabItems[activeTab])
      ? tabItems[activeTab]
      : mainContent;
  const target = isUsableFocusTarget(preferredTarget) ? preferredTarget : fallback;
  requestAnimationFrame(() => {
    const finalTarget = isUsableFocusTarget(target)
      ? target
      : isUsableFocusTarget(fallback)
        ? fallback
        : mainContent;
    finalTarget.focus({ preventScroll: false });
  });
}

function keepFocusInsideOpenSheet(event) {
  const openSheet = getOpenSheet();
  if (!openSheet || openSheet.contains(event.target)) return;
  const focusables = getFocusableElements(openSheet);
  (focusables[0] || openSheet).focus();
}

function showSheet(sheet) {
  if (menuPopup.classList.contains('open')) setMenuOpen(false);
  if (!modalHistoryActive) {
    history.pushState({ tageszaehlerModal: true }, '');
    modalHistoryActive = true;
  }
  setModalBackgroundInert(true);
  backdrop.classList.add('open');
  document.body.classList.add('modal-open');
  sheet.removeAttribute('inert');
  sheet.classList.add('open');
  sheet.setAttribute('aria-hidden', 'false');
}

function hideSheets(restoreFocus = true, resetIds = true) {
  const focusTarget = lastFocusedElement;
  backdrop.classList.remove('open');
  document.body.classList.remove('modal-open');
  [detailSheet, editSheet].forEach(sheet => {
    sheet.classList.remove('open', 'dragging');
    sheet.style.transform = '';
    sheet.style.transition = '';
    sheet.setAttribute('aria-hidden', 'true');
    sheet.setAttribute('inert', '');
  });
  setModalBackgroundInert(false);
  if (resetIds) sheetState.detailId = null;
  if (restoreFocus) restoreModalFocus(focusTarget);
}

function closeSheets(restoreFocus = true) {
  abortImageProcessing();
  cancelImagePreview();
  hideSheets(restoreFocus, true);
  sheetState.editId = null;
  sheetState.editBaseEvent = null;
  sheetState.editTimeZone = null;
  if (modalHistoryActive) {
    modalHistoryActive = false;
    history.back();
  }
}

function closeEditSheet() {
  const editId = sheetState.editId;
  abortImageProcessing();
  cancelImagePreview();
  sheetState.editId = null;
  sheetState.editBaseEvent = null;
  sheetState.editTimeZone = null;
  if (editId && eventStore.getEvent(editId)) {
    hideSheets(false, false);
    openDetailSheet(editId);
  } else {
    closeSheets();
  }
}

function updateRecurrenceEditor() {
  const annual = eventRecurrenceInput.value === 'yearly';
  document.getElementById('f-recurrence-hint').hidden = !annual;
  const hint = document.getElementById('f-refdate-hint');
  hint.textContent = annual
    ? 'Der Fortschritt läuft automatisch vom vorherigen Jahrestermin bis zum nächsten. Ein vorhandenes Referenzdatum bitte vor dem Speichern ausdrücklich leeren.'
    : sheetState.editBaseEvent?.recurrence === 'yearly'
      ? 'Als Einzelereignis gilt das oben gespeicherte Ursprungsdatum. Passe es bei Bedarf an; ein Referenzdatum ist wieder optional.'
      : '';
  hint.hidden = !hint.textContent;
}

function updateDateTimeDisambiguation() {
  const date = eventDateInput.value;
  const time = eventTimeInput.value;
  const annual = eventRecurrenceInput.value === 'yearly';
  const timeZone = isValidTimeZone(sheetState.editTimeZone) ? sheetState.editTimeZone : getSystemTimeZone();
  eventTimeInput.setCustomValidity('');
  timeZoneHint.classList.remove('error');

  if (eventDateInput.validity.badInput || eventTimeInput.validity.badInput) {
    dstChoiceField.hidden = true;
    timeZoneHint.textContent = 'Bitte Datum und Uhrzeit vollständig eingeben.';
    return { ok: false, status: 'invalid' };
  }

  if (time === '') {
    dstChoiceField.hidden = true;
    timeZoneHint.textContent = 'Ohne Uhrzeit wird das Ereignis als reiner Kalendertag behandelt.';
    return { ok: true, status: 'all-day' };
  }

  timeZoneHint.textContent = `Zeitzone: ${timeZone}`;
  if (!isValidDateInput(date) || !isValidTimeInput(time)) {
    dstChoiceField.hidden = true;
    return { ok: false, status: 'invalid' };
  }

  const resolution = annual
    ? resolveAnnualDateTime(date, time, timeZone, dstChoiceInput.value)
    : resolveZonedDateTime(date, time, timeZone, dstChoiceInput.value);
  if (!resolution.ok && resolution.status === 'nonexistent') {
    dstChoiceField.hidden = true;
    eventTimeInput.setCustomValidity('Diese Uhrzeit existiert wegen der Zeitumstellung nicht.');
    timeZoneHint.textContent = `Diese Uhrzeit existiert in ${timeZone} wegen der Zeitumstellung nicht.`;
    timeZoneHint.classList.add('error');
  } else if (resolution.status === 'ambiguous') {
    dstChoiceField.hidden = false;
    timeZoneHint.textContent = `Diese Uhrzeit kommt in ${timeZone} zweimal vor. Bitte ein Vorkommen wählen.`;
  } else {
    dstChoiceField.hidden = !annual;
    if (resolution.status === 'shifted') timeZoneHint.textContent = `Zeitzone: ${timeZone}. Diese Ortszeit wird wegen einer Zeitlücke um deren Dauer vorwärts verschoben.`;
  }
  return resolution;
}

function clearEditorError(field) {
  if (!(field instanceof HTMLElement)) return;
  field.removeAttribute('aria-invalid');
  if (typeof field.setCustomValidity === 'function') field.setCustomValidity('');
  const errorElement = editorErrorElements.get(field);
  if (errorElement) errorElement.textContent = '';
}

function clearUnitError() {
  eventUnitWrap.removeAttribute('aria-invalid');
  document.getElementById('unit-error').textContent = '';
}

function resetEditorValidation() {
  editorErrorElements.forEach((_, field) => clearEditorError(field));
  clearUnitError();
  editFormStatus.textContent = '';
}

function handleEditorInput(event) {
  const field = event.target;
  if (editorErrorElements.has(field)) clearEditorError(field);
  if (field === eventDateInput || field === eventTimeInput || field === dstChoiceInput || field === eventRecurrenceInput) {
    clearEditorError(eventTimeInput);
    clearEditorError(eventRefDateInput);
    updateRecurrenceEditor();
    updateDateTimeDisambiguation();
  }
  editFormStatus.textContent = '';
}

function validateEditorForm({ focusFirst = true } = {}) {
  resetEditorValidation();

  const name = eventNameInput.value.trim();
  const date = eventDateInput.value;
  const time = eventTimeInput.value;
  const refDate = eventRefDateInput.value;
  const recurrence = eventRecurrenceInput.value;
  const desc = eventDescriptionInput.value.trim();
  const imgUrlInput = imageUrlInput.value.trim();
  const units = Array.from(eventUnitWrap.querySelectorAll('.unit-chip.selected')).map(chip => chip.dataset.unit);
  const invalidTargets = [];

  const invalidate = (field, message, focusTarget = field) => {
    if (typeof field.setCustomValidity === 'function') field.setCustomValidity(message);
    field.setAttribute('aria-invalid', 'true');
    const errorElement = editorErrorElements.get(field);
    if (errorElement) errorElement.textContent = message;
    invalidTargets.push(focusTarget);
  };
  if (!['none', 'yearly'].includes(recurrence)) invalidate(eventRecurrenceInput, 'Bitte Einzelereignis oder jährlich auswählen.');

  if (!name) invalidate(eventNameInput, 'Bitte einen Namen eingeben.');
  else if (name.length > DATA_LIMITS.maxNameChars || eventNameInput.validity.tooLong) {
    invalidate(eventNameInput, `Der Name darf höchstens ${DATA_LIMITS.maxNameChars} Zeichen enthalten.`);
  }

  const validDate = isValidDateInput(date);
  if (eventDateInput.validity.badInput) invalidate(eventDateInput, 'Bitte ein vollständiges, gültiges Datum eingeben.');
  else if (!date) invalidate(eventDateInput, 'Bitte ein Datum auswählen.');
  else if (!validDate) invalidate(eventDateInput, 'Bitte ein gültiges Datum auswählen.');

  if (desc.length > DATA_LIMITS.maxDescriptionChars || eventDescriptionInput.validity.tooLong) {
    invalidate(eventDescriptionInput, `Die Beschreibung darf höchstens ${DATA_LIMITS.maxDescriptionChars} Zeichen enthalten.`);
  }

  const hasInvalidTimeInput = eventTimeInput.validity.badInput;
  const kind = time === '' ? 'all-day' : 'timed';
  const timeZone = kind === 'timed' && isValidTimeZone(sheetState.editTimeZone)
    ? sheetState.editTimeZone
    : kind === 'timed'
      ? getSystemTimeZone()
      : '';
  const disambiguation = kind === 'timed' ? dstChoiceInput.value : '';
  const target = updateDateTimeDisambiguation();

  if (hasInvalidTimeInput) {
    invalidate(eventTimeInput, 'Bitte eine vollständige, gültige Uhrzeit eingeben.');
  } else if (time && !isValidTimeInput(time)) {
    invalidate(eventTimeInput, 'Bitte eine gültige Uhrzeit eingeben.');
  } else if (time && target.status === 'nonexistent') {
    invalidate(eventTimeInput, 'Diese Uhrzeit existiert wegen der Zeitumstellung nicht.');
  }

  const hasInvalidRefDateInput = eventRefDateInput.validity.badInput;
  const hasRefDate = refDate !== '';
  const validRefDate = !hasRefDate || isValidDateInput(refDate);
  if (hasInvalidRefDateInput) invalidate(eventRefDateInput, 'Bitte ein vollständiges, gültiges Referenzdatum eingeben.');
  else if (!validRefDate) invalidate(eventRefDateInput, 'Bitte ein gültiges Referenzdatum auswählen.');

  if (recurrence === 'yearly' && hasRefDate) {
    invalidate(eventRefDateInput, 'Bei jährlichen Ereignissen ist der Fortschritt automatisch. Bitte das Referenzdatum ausdrücklich leeren.');
  } else if (validDate && validRefDate && hasRefDate) {
    if (kind === 'all-day' && compareDateKeys(refDate, date) >= 0) {
      invalidate(eventRefDateInput, 'Das Referenzdatum muss vor dem Ereignistag liegen.');
    } else if (kind === 'timed' && target.ok) {
      const reference = resolveStartOfZonedDay(refDate, timeZone);
      if (!reference || reference.instant >= target.instant) {
        invalidate(eventRefDateInput, 'Das Referenzdatum muss vor dem Ereignis liegen.');
      }
    }
  }

  let normalizedImageUrl = null;
  if (imgUrlInput) {
    normalizedImageUrl = normalizeImageSource(imgUrlInput);
    if (imageUrlInput.validity.tooLong || imgUrlInput.length > DATA_LIMITS.maxUrlChars) {
      invalidate(imageUrlInput, `Die Bild-URL darf höchstens ${DATA_LIMITS.maxUrlChars} Zeichen enthalten.`);
    } else if (imageUrlInput.validity.typeMismatch || !normalizedImageUrl) {
      invalidate(imageUrlInput, 'Bitte eine vollständige, gültige HTTPS-Bild-URL eingeben.');
    }
  }

  if (units.length === 0) {
    eventUnitWrap.setAttribute('aria-invalid', 'true');
    document.getElementById('unit-error').textContent = 'Bitte mindestens eine Zeiteinheit auswählen.';
    invalidTargets.push(eventUnitWrap.querySelector('.unit-chip'));
  }

  if (invalidTargets.length) {
    const errorCount = invalidTargets.length;
    editFormStatus.textContent = errorCount === 1
      ? 'Das Formular enthält einen Fehler. Bitte das markierte Feld prüfen.'
      : `Das Formular enthält ${errorCount} Fehler. Bitte die markierten Felder prüfen.`;
    showSnackbar('Bitte die markierten Eingaben korrigieren.');
    if (focusFirst) requestAnimationFrame(() => invalidTargets[0]?.focus({ preventScroll: false }));
    return { valid: false };
  }

  return {
    valid: true,
    values: { name, date, time, recurrence, refDate, desc, units, kind, timeZone, disambiguation, normalizedImageUrl }
  };
}

async function saveEvent() {
  if (eventSavePending) return false;
  if (imageProcessing) {
    showSnackbar('Bitte warten, bis das Bild verarbeitet wurde.');
    return false;
  }
  const validation = validateEditorForm();
  if (!validation.valid) return false;
  const { name, date, time, recurrence, refDate, desc, units, kind, timeZone, disambiguation, normalizedImageUrl } = validation.values;

  let image = imgData;
  if (normalizedImageUrl) image = normalizedImageUrl;

  const event = normalizeEvent({
    id: sheetState.editId || createEventId(),
    name, kind, date, time, recurrence, timeZone, disambiguation, refDate, desc, units, img: image
  });
  if (!event) {
    showSnackbar('Ereignis konnte nicht gespeichert werden. Eingaben prüfen.');
    return false;
  }
  const wasEdit = Boolean(sheetState.editId);
  setEventSavePending(true);
  try {
    return await eventController.upsert(event, wasEdit);
  } finally {
    setEventSavePending(false);
  }
}

async function deleteCurrentEvent() {
  if (!sheetState.detailId || !confirm('Dieses Ereignis löschen?')) return;
  await eventController.deleteById(sheetState.detailId);
}

/* ── SHEET GESTURES / ACCESSIBILITY ── */
function initSheetGestures(sheet, dismiss = closeSheets) {
  const handle = sheet.querySelector('.sheet-handle');
  if (!handle) return;
  let startY = 0;
  let deltaY = 0;
  let pointerId = null;

  handle.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointerId = event.pointerId;
    startY = event.clientY;
    deltaY = 0;
    handle.setPointerCapture(pointerId);
    sheet.classList.add('dragging');
  });
  handle.addEventListener('pointermove', event => {
    if (pointerId !== event.pointerId) return;
    deltaY = Math.max(0, event.clientY - startY);
    const centeredSheet = window.matchMedia('(min-width: 700px)').matches;
    sheet.style.transform = centeredSheet ? `translate3d(-50%, ${deltaY}px, 0)` : `translate3d(0, ${deltaY}px, 0)`;
  });
  const finish = event => {
    if (pointerId !== event.pointerId) return;
    try { handle.releasePointerCapture(pointerId); } catch (_) {}
    pointerId = null;
    sheet.classList.remove('dragging');
    if (deltaY > 90 && event.type !== 'pointercancel') {
      dismiss();
    } else {
      sheet.style.transform = '';
    }
  };
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);
}

function handleGlobalKeydown(event) {
  if (recoveryDialog.open || aboutDialog.open) return;
  if (event.key === 'Escape') {
    if (menuPopup.classList.contains('open')) {
      event.preventDefault();
      if (menuLevel === 'data') setMenuLevel('root');
      else setMenuOpen(false);
    } else if (editSheet.classList.contains('open')) {
      closeEditSheet();
    } else if (detailSheet.classList.contains('open')) {
      closeSheets();
    } else if (searchDockOpen) {
      event.preventDefault();
      setSearchDockOpen(false);
    }
    return;
  }
  if (event.key === 'Tab') {
    trapFocus(event);
    return;
  }

  const target = document.activeElement;
  const editing = target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
  const searchShortcut = (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey)
    || (event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey) && !event.altKey);
  if (searchShortcut && !event.isComposing && !editing && activeTab !== 2 && !getOpenSheet() && !menuPopup.classList.contains('open') && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    setSearchDockOpen(true);
    return;
  }
  const focusedTab = document.activeElement;
  if (!(focusedTab instanceof HTMLElement) || !focusedTab.matches('[role="tab"]') || !tabBar.contains(focusedTab)) return;
  const vertical = tabBar.getAttribute('aria-orientation') === 'vertical';
  const focusedIndex = tabItems.indexOf(focusedTab);
  let next = null;
  if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = tabItems.length - 1;
  else if (!vertical && event.key === 'ArrowRight') next = (focusedIndex + 1) % tabItems.length;
  else if (!vertical && event.key === 'ArrowLeft') next = (focusedIndex - 1 + tabItems.length) % tabItems.length;
  else if (vertical && event.key === 'ArrowDown') next = (focusedIndex + 1) % tabItems.length;
  else if (vertical && event.key === 'ArrowUp') next = (focusedIndex - 1 + tabItems.length) % tabItems.length;

  if (next == null) return;
  event.preventDefault();
  setActiveTab(next);
  tabItems[next].focus();
}

function trapFocus(event) {
  const openSheet = getOpenSheet();
  if (!openSheet) return;
  const focusables = getFocusableElements(openSheet);
  if (!focusables.length) {
    event.preventDefault();
    openSheet.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const activeElement = document.activeElement;
  const activeIndex = focusables.indexOf(activeElement);
  if (!openSheet.contains(activeElement) || activeIndex === -1) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/* ── IMAGE HANDLING ── */
function abortError() {
  return new DOMException('Vorgang abgebrochen.', 'AbortError');
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError();
}

function setImageProcessingState(processing) {
  imageProcessing = processing;
  const busy = imageProcessing || eventSavePending;
  editSaveBtn.disabled = busy;
  editSaveBtn.setAttribute('aria-busy', String(busy));
  editSaveBtn.textContent = imageProcessing ? 'Bild wird verarbeitet…' : eventSavePending ? 'Speichert…' : 'Speichern';
  imageFileBtn.setAttribute('aria-busy', String(processing));
}

function setEventSavePending(pending) {
  eventSavePending = pending;
  setImageProcessingState(imageProcessing);
}

function abortImageProcessing() {
  if (imageCompressionController) {
    imageCompressionController.abort();
    imageCompressionController = null;
    imageCompressionToken++;
  }
  setImageProcessingState(false);
}

function loadImageElement(file, signal) {
  return new Promise((resolve, reject) => {
    throwIfAborted(signal);
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      image.src = '';
      cleanup();
      reject(abortError());
    };
    image.onload = () => {
      cleanup();
      resolve({
        source: image,
        width: image.naturalWidth,
        height: image.naturalHeight,
        release() {}
      });
    };
    image.onerror = () => {
      cleanup();
      reject(new Error('Bildformat konnte nicht verarbeitet werden.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    image.src = objectUrl;
  });
}

async function decodeImageFile(file, signal) {
  throwIfAborted(signal);
  if (typeof createImageBitmap === 'function') {
    let bitmap = null;
    try {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch (error) {
        throwIfAborted(signal);
        bitmap = await createImageBitmap(file);
      }
      throwIfAborted(signal);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch (error) {
      bitmap?.close();
      if (error?.name === 'AbortError') throw error;
    }
  }
  return loadImageElement(file, signal);
}

function canvasToBlob(canvas, type, quality, signal) {
  throwIfAborted(signal);
  if (typeof canvas.convertToBlob === 'function') {
    return canvas.convertToBlob({ type, quality }).then(blob => {
      throwIfAborted(signal);
      return blob;
    });
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal?.addEventListener('abort', onAbort, { once: true });
    canvas.toBlob(blob => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) return reject(abortError());
      if (!blob) return reject(new Error('Bild konnte nicht komprimiert werden.'));
      resolve(blob);
    }, type, quality);
  });
}

function blobToDataUrl(blob, signal) {
  return new Promise((resolve, reject) => {
    throwIfAborted(signal);
    const reader = new FileReader();
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const onAbort = () => {
      reader.abort();
      cleanup();
      reject(abortError());
    };
    reader.onload = () => {
      cleanup();
      resolve(String(reader.result || ''));
    };
    reader.onerror = () => {
      cleanup();
      reject(new Error('Komprimiertes Bild konnte nicht gelesen werden.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    reader.readAsDataURL(blob);
  });
}

async function compressImage(file, { signal } = {}) {
  if (!(file instanceof Blob) || !['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'].includes(file.type.toLowerCase())) {
    throw new Error('Bitte ein PNG-, JPEG-, WebP- oder GIF-Bild auswählen.');
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) throw new Error('Das Bild ist zu groß. Bitte maximal 20 MiB verwenden.');
  throwIfAborted(signal);
  const bytes = new Uint8Array(await file.arrayBuffer());
  throwIfAborted(signal);
  const inspected = inspectImageBytes(bytes);
  if (!inspected) throw new Error('Bilddaten oder Abmessungen sind ungültig oder zu groß.');
  const declaredMime = file.type.toLowerCase() === 'image/jpg' ? 'image/jpeg' : file.type.toLowerCase();
  if (inspected.mime !== declaredMime) throw new Error('Bildformat und angegebener Dateityp stimmen nicht überein.');

  const decoded = await decodeImageFile(file, signal);
  try {
    throwIfAborted(signal);
    if (!matchesImageDimensions(decoded, inspected)) {
      throw new Error('Bilddaten und tatsächliche Abmessungen stimmen nicht überein.');
    }

    const maxDimension = 1000;
    const scale = Math.min(1, maxDimension / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const canvas = typeof OffscreenCanvas === 'function' && typeof OffscreenCanvas.prototype.convertToBlob === 'function'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height });
    let context = null;
    try {
      context = canvas.getContext('2d', { alpha: false });
    } catch (_) {
      context = canvas.getContext('2d');
    }
    if (!context) context = canvas.getContext('2d');
    if (!context) throw new Error('Bildverarbeitung wird von diesem Browser nicht unterstützt.');

    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(decoded.source, 0, 0, width, height);
    throwIfAborted(signal);

    const maxBlobBytes = Math.floor((DATA_LIMITS.maxImageSourceChars - 128) * 3 / 4);
    let blob = null;
    for (const quality of [0.76, 0.64, 0.52]) {
      blob = await canvasToBlob(canvas, 'image/jpeg', quality, signal);
      if (blob.size <= maxBlobBytes) break;
    }
    if (!blob || blob.size > maxBlobBytes) throw new Error('Das komprimierte Bild ist noch zu groß. Bitte ein kleineres Motiv verwenden.');

    const dataUrl = await blobToDataUrl(blob, signal);
    if (!normalizeImageSource(dataUrl)) throw new Error('Das komprimierte Bild überschreitet das Speicherlimit.');
    return dataUrl;
  } finally {
    decoded.release();
  }
}

function matchesImageDimensions(decoded, inspected) {
  const { width, height } = decoded;
  return (width === inspected.width && height === inspected.height) ||
    (width === inspected.height && height === inspected.width);
}

async function validateEmbeddedImages(events, signal) {
  const checked = new Set();
  for (const event of events) {
    throwIfAborted(signal);
    const src = event.img;
    if (!src?.startsWith('data:') || checked.has(src)) continue;
    checked.add(src);
    const match = /^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/i.exec(src);
    if (!match) throw new Error('Importiertes Bild hat ungültige Daten.');
    const bytes = Uint8Array.from(atob(match[2]), character => character.charCodeAt(0));
    const inspected = inspectImageBytes(bytes);
    const declaredMime = /^jpe?g$/i.test(match[1]) ? 'image/jpeg' : `image/${match[1].toLowerCase()}`;
    if (!inspected || inspected.mime !== declaredMime) {
      throw new Error('Importiertes Bild hat ein falsches Format oder zu große Abmessungen.');
    }
    const decoded = await decodeImageFile(new Blob([bytes], { type: inspected.mime }), signal);
    try {
      throwIfAborted(signal);
      if (!matchesImageDimensions(decoded, inspected)) throw new Error('Importiertes Bild hat beschädigte Daten.');
    } finally {
      decoded.release();
    }
  }
}

async function handleImageUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  abortImageProcessing();
  const token = ++imageCompressionToken;
  const controller = new AbortController();
  imageCompressionController = controller;
  setImageProcessingState(true);
  document.getElementById('img-file-error').textContent = '';

  try {
    const compressedDataUrl = await compressImage(file, { signal: controller.signal });
    if (controller.signal.aborted || token !== imageCompressionToken) return;
    imgData = compressedDataUrl;
    imageUrlInput.value = '';
    clearEditorError(imageUrlInput);
    setPreview(imgData);
  } catch (error) {
    if (error?.name !== 'AbortError' && token === imageCompressionToken) {
      imageFileInput.value = '';
      const message = error?.message || 'Bild konnte nicht verarbeitet werden.';
      document.getElementById('img-file-error').textContent = message;
      showSnackbar(message);
    }
  } finally {
    if (token === imageCompressionToken) {
      imageCompressionController = null;
      setImageProcessingState(false);
    }
  }
}

function handleImageUrlInput(event) {
  abortImageProcessing();
  imgData = null;
  imageFileInput.value = '';
  document.getElementById('img-file-error').textContent = '';
  clearEditorError(imageUrlInput);
  cancelImagePreview();
  const src = event.target.value.trim();
  if (!src || src.length > DATA_LIMITS.maxUrlChars || imageUrlInput.validity.typeMismatch) return;
  const normalized = normalizeImageUrl(src);
  if (!normalized) return;
  const token = imagePreviewToken;
  imagePreviewTimer = setTimeout(() => {
    imagePreviewTimer = null;
    if (token === imagePreviewToken && imageUrlInput.value.trim() === src) setPreview(normalized);
  }, 400);
}

function cancelImagePreview() {
  clearTimeout(imagePreviewTimer);
  imagePreviewTimer = null;
  imagePreviewToken++;
  const wrap = document.getElementById('img-preview-wrap');
  const previous = document.getElementById('img-preview');
  previous?.removeAttribute('src');
  wrap.style.display = 'none';
  document.getElementById('img-clear-btn').style.display = 'none';
}

function setPreview(src) {
  if (!normalizeImageSource(src)) return cancelImagePreview();
  cancelImagePreview();
  const wrap = document.getElementById('img-preview-wrap');
  const clear = document.getElementById('img-clear-btn');
  const token = imagePreviewToken;
  const img = new Image();
  img.id = 'img-preview';
  img.alt = 'Vorschau';
  img.referrerPolicy = 'no-referrer';
  wrap.replaceChildren(img);

  img.onload = () => {
    if (token !== imagePreviewToken) return;
    clearEditorError(imageUrlInput);
    wrap.style.display = 'block';
    clear.style.display = 'block';
  };
  img.onerror = () => {
    if (token !== imagePreviewToken) return;
    wrap.style.display = 'none';
    clear.style.display = 'block';
    if (imageUrlInput.value.trim()) {
      editorErrorElements.get(imageUrlInput).textContent = 'Die Bild-URL konnte nicht als Bild geladen werden.';
    } else {
      document.getElementById('img-file-error').textContent = 'Das Bild konnte nicht als Vorschau geladen werden.';
    }
  };
  img.src = src;
}

function clearImage() {
  abortImageProcessing();
  cancelImagePreview();
  imgData = null;
  imageUrlInput.value = '';
  clearEditorError(imageUrlInput);
  document.getElementById('img-file-error').textContent = '';
  imageFileInput.value = '';
}

/* ── DATENRETTUNG: ROHDATEN, ERSETZUNG UND GEZIELTE LÖSCHUNG ── */
function updateRecoveryStatus() {
  if (!eventStore || !eventRepository) return;
  const state = eventStore.state;
  const pendingRestore = eventRepository.hasBackupRestoreJournal();
  recoveryStatus.hidden = state.loadState === 'ok' && !pendingRestore;
  const copy = document.getElementById('recovery-status-copy');
  if (pendingRestore) {
    copy.textContent = 'Eine Backup-Wiederherstellung ist noch nicht sicher abgeschlossen. Ereignisse und Einstellungen sind schreibgeschützt; aktive Rohdaten und Quarantäne-Rettungskopien bleiben über die Datenrettung getrennt prüfbar.';
  } else if (state.loadState === 'read-error') {
    copy.textContent = 'Aktive Daten konnten zuletzt nicht sicher gelesen werden. Der angezeigte Stand kann veraltet sein; Änderungen sind gesperrt. Rohdaten und Rettungskopien getrennt prüfen.';
  } else if (state.loadState === 'partial') {
    copy.textContent = 'Nur gültige aktive Ereignisse werden angezeigt; der aktive Rohbestand und eventuelle Rettungskopien bleiben erhalten. Änderungen sind bis zur bewussten Wiederherstellung gesperrt.';
  }
}

function setRecoveryMessage(message) {
  recoveryMessage.textContent = message;
}

function refreshRecoverySources(inventory) {
  recoverySources = inventory.sources;
  recoverySource.replaceChildren();
  recoverySources.forEach(source => {
    const option = document.createElement('option');
    option.value = source.id;
    option.textContent = source.label;
    recoverySource.appendChild(option);
  });
  recoverySource.disabled = recoverySources.length === 0;
  document.getElementById('recovery-export-btn').disabled = recoverySources.length === 0;
  document.getElementById('recovery-restore-btn').disabled = recoverySources.length === 0;
}

function openRecoveryDialog() {
  if (recoveryDialog.open) return;
  cancelRecoveryConfirmation();
  recoveryReturnFocus = menuPopup.contains(document.activeElement)
    ? document.getElementById('menu-btn')
    : document.activeElement;
  setMenuOpen(false);
  const inventory = eventRepository.readRecoverySources();
  recoveryExpectedRaw = inventory.activeRaw;
  refreshRecoverySources(inventory);
  const copies = recoverySources.filter(source => source.id.startsWith('copy:')).length;
  const legacy = recoverySources.filter(source => source.id.startsWith('legacy-')).length;
  const notes = [
    inventory.activeReadError ? 'Aktive Rohdaten sind derzeit nicht lesbar; Wiederherstellung und Löschung aktiver Daten sind gesperrt.' :
      inventory.activeRaw == null ? 'Kein aktiver Rohbestand vorhanden.' : 'Aktiver Rohbestand kann separat als unverändertes JSON exportiert werden.',
    `${copies} lesbare Rettungskopie${copies === 1 ? '' : 'n'} vorhanden; ${inventory.metadataCount} Metadaten-Eintrag${inventory.metadataCount === 1 ? '' : 'e'} ohne Rohkopie.`,
    `${legacy} alte gemeinsame Rohquelle${legacy === 1 ? '' : 'n'}; ${inventory.legacyMetadataCount} alte Metadaten-Einträge. Herkunft vor Übernahme prüfen; keine automatische Migration.`
  ];
  if (inventory.copiesReadError) notes.push('Gespeicherte Rettungskopien sind derzeit nicht lesbar; sie wurden nicht verändert.');
  if (inventory.legacyReadError || inventory.legacyCopiesReadError) notes.push('Alte Rohquellen sind teilweise nicht lesbar; sie wurden nicht verändert.');
  setRecoveryMessage(notes.join(' '));
  recoveryDialog.showModal();
  document.getElementById('recovery-close-btn').focus();
}

function cancelRecoveryConfirmation() {
  recoveryFileSelection.cancel();
  recoveryPendingAction = null;
  recoveryConfirmation.hidden = true;
  document.getElementById('recovery-confirm-btn').disabled = false;
}

function requestRecoveryConfirmation(description, action) {
  cancelRecoveryConfirmation();
  recoveryPendingAction = action;
  document.getElementById('recovery-confirm-copy').textContent = description;
  recoveryConfirmation.hidden = false;
  document.getElementById('recovery-cancel-btn').focus();
}

function selectedRecoveryRaw() {
  const selected = recoverySources.find(source => source.id === recoverySource.value);
  if (!selected) return null;
  const fresh = eventRepository.readRecoverySources();
  const available = fresh.sources.find(source => source.id === selected.id && source.raw === selected.raw);
  if (!available) {
    setRecoveryMessage('Die gewählte Rohdatenquelle hat sich geändert oder kann nicht mehr gelesen werden. Dialog schließen und erneut öffnen.');
    return null;
  }
  return selected;
}

function downloadRecoveryRaw(raw, label) {
  const blob = new Blob([raw], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `tageszaehler_rohdaten_${label}_${localDateInput()}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportSelectedRecoveryRaw() {
  const selected = selectedRecoveryRaw();
  if (!selected) return;
  try {
    downloadRecoveryRaw(selected.raw, selected.id === 'active' ? 'aktiv' : selected.id.startsWith('legacy-') ? 'alt-gemeinsam' : 'rettungskopie');
    setRecoveryMessage('Unveränderte Rohdaten exportiert. Aktive Daten und Rettungskopien bleiben gespeichert.');
  } catch (error) {
    console.warn('Rettungsexport fehlgeschlagen:', error);
    setRecoveryMessage('Rettungsexport fehlgeschlagen; alle gespeicherten Rohdaten bleiben unverändert.');
  }
}

function prepareSelectedRecovery() {
  const selected = selectedRecoveryRaw();
  if (!selected) return;
  const parsed = eventRepository.parseStoredRaw(selected.raw, { quarantineOnError: false });
  if (!parsed.ok) {
    setRecoveryMessage('Diese Quelle enthält kein lesbares Ereignisschema. Exportiere die Rohdaten und verwende für eine Ersetzung eine geprüfte Importdatei.');
    return;
  }
  const dropped = parsed.invalidCount || 0;
  const legacy = selected.id.startsWith('legacy-');
  requestRecoveryConfirmation(
    `${parsed.events.length} gültige Ereignis${parsed.events.length === 1 ? '' : 'se'} aus „${selected.label}“ in den aktiven Bestand übernehmen? ${dropped} ungültige Ereignis${dropped === 1 ? '' : 'se'} werden nicht übernommen. ${legacy ? 'Die alte gemeinsame Quelle kann zu einer anderen Installation gehören. Der neue Bestand muss noch unbeschrieben sein; alte Quellen werden nicht gelöscht.' : 'Die gewählte Rohkopie bleibt erhalten; exportiere sie vor einer Löschung.'} Eine Änderung der Quellen oder des aktiven Bestands bricht den Vorgang ab.`,
    async () => {
      if (!selectedRecoveryRaw() || recoverySources.find(source => source.id === selected.id)?.raw !== selected.raw) return { ok: false, message: 'Rohdatenquelle wurde geändert; nichts ersetzt.' };
      const result = legacy
        ? await eventStore.migrateLegacy(selected.id, selected.raw, parsed.events)
        : await eventStore.recoverReplaceAll(parsed.events, recoveryExpectedRaw);
      if (!result.ok) return { ok: false, message: `Übernahme nicht bestätigt: ${result.code}. ${result.persisted ? 'Ein neuer aktiver Bestand wurde geschrieben, aber die alte Quelle änderte sich danach; beide Rohbestände prüfen und nichts erneut übernehmen.' : 'Aktive Daten und alte Rohquellen wurden nicht gezielt gelöscht.'}` };
      return { ok: true, message: `${parsed.events.length} gültige Ereignisse sicher übernommen. Frühere Rettungskopien bleiben erhalten; der bisherige aktive Rohbestand wurde nur nach Bestätigung ersetzt.` };
    }
  );
}

function prepareLegacyPreferences() {
  if (eventRepository.hasBackupRestoreJournal()) {
    return setRecoveryMessage('Alte Einstellungen können erst nach bestätigtem Abschluss oder Rollback der Backup-Wiederherstellung übernommen werden.');
  }
  const snapshot = readLegacyPreferences(localStorage);
  if (!snapshot.ok) return setRecoveryMessage('Alte Einstellungen sind nicht lesbar; keine Übernahme.');
  const names = Object.keys(snapshot.values);
  if (!names.length) return setRecoveryMessage('Keine gültigen alten Einstellungen gefunden; nichts zu übernehmen.');
  requestRecoveryConfirmation(
    `Alte gemeinsame Einstellungen (${names.join(', ')}) für diese Installation übernehmen? Ihre Herkunft ist nicht erkennbar. Vorhandene Einstellungen dieser Installation und alle alten Schlüssel bleiben unverändert.`,
    async () => {
      const result = await adoptLegacyPreferences(eventRepository, snapshot);
      if (result.saved) applyPreferences();
      return result.message ? result : {
        ok: false,
        message: result.code === 'backup-restore-pending'
          ? 'Alte Einstellungen können erst nach bestätigter Backup-Bereinigung übernommen werden.'
          : 'Alte Einstellungen konnten nicht sicher gespeichert werden.'
      };
    }
  );
}

const recoveryFileSelection = createRecoveryFileSelection({
  getReader: () => FileReader,
  isOpen: () => recoveryDialog.open,
  report: setRecoveryMessage,
  requestRecoveryConfirmation,
  validateImages: validateEmbeddedImages,
  replace: (events, expectedRaw) => eventStore.recoverReplaceAll(events, expectedRaw)
});

function importRecoveryFile(event) {
  const input = event.target;
  const file = input.files?.[0];
  input.value = '';
  cancelRecoveryConfirmation();
  recoveryFileSelection.start(file, recoveryExpectedRaw);
}

function prepareRecoveryDeletion(variant) {
  prepareDeletion(variant, { repository: eventRepository, store: eventStore, setRecoveryMessage, requestRecoveryConfirmation });
}

async function confirmRecoveryAction() {
  if (!recoveryPendingAction) return;
  const action = recoveryPendingAction;
  const button = document.getElementById('recovery-confirm-btn');
  button.disabled = true;
  let result;
  try {
    result = await action();
  } catch (error) {
    console.warn('Datenrettung fehlgeschlagen:', error);
    result = { ok: false, message: 'Speicherfehler: Vorgang nicht bestätigt. Prüfe aktiven Rohbestand und Rettungskopien einzeln.' };
  }
  if (!recoveryDialog.open || recoveryPendingAction !== action) return;
  cancelRecoveryConfirmation();
  setRecoveryMessage(result.message);
  refreshRecoverySources(eventRepository.readRecoverySources());
  updateRecoveryStatus();
  if (result.ok) showSnackbar(result.message);
  document.getElementById('recovery-close-btn').focus();
}

/* ── IMPORT / EXPORT ── */
async function exportCalendar() {
  if (calendarExportController) return;
  const controller = new AbortController();
  calendarExportController = controller;
  const status = document.getElementById('calendar-export-status');
  const progress = document.getElementById('calendar-export-progress');
  const cancel = document.getElementById('calendar-export-cancel-btn');
  setMenuOpen(false);
  status.hidden = false;
  progress.value = 0;
  cancel.focus();
  try {
    const events = eventStore.getEvents();
    const data = await serializeICalendar(events, Date.now(), {
      namespace: installation.namespace,
      signal: controller.signal,
      onProgress: fraction => { progress.value = fraction; }
    });
    throwIfAborted(controller.signal);
    const blob = new Blob([data], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `tageszaehler_kalender_${localDateInput()}.ics`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showSnackbar(`${events.length} Ereignis${events.length === 1 ? '' : 'se'} als Kalender exportiert.`);
  } catch (error) {
    if (controller.signal.aborted) showSnackbar('Kalenderexport abgebrochen.');
    else {
      console.error('Kalenderexport fehlgeschlagen:', error);
      showSnackbar('Kalenderexport fehlgeschlagen. Die lokalen Ereignisse bleiben unverändert.');
    }
  } finally {
    const restoreFocus = document.activeElement === cancel;
    status.hidden = true;
    calendarExportController = null;
    if (restoreFocus) document.getElementById('menu-btn').focus();
  }
}

function exportData() {
  const events = eventStore.getEvents();
  const data = serializeEventCollection(events, true);
  if (utf8ByteLength(data) > DATA_LIMITS.maxEventDataBytes) {
    setMenuOpen(false);
    showSnackbar('Export fehlgeschlagen: Der Datenbestand überschreitet das zulässige Größenlimit.');
    return;
  }
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `tageszaehler_export_${localDateInput()}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  setMenuOpen(false);
  showSnackbar(`${events.length} Ereignis${events.length === 1 ? '' : 'se'} exportiert.`);
}

function updateBackupStatus(message, isError = false, offerRecovery = false) {
  if (!backupStatus) return;
  backupStatus.hidden = !message;
  backupStatus.classList.toggle('error', Boolean(isError));
  backupStatus.textContent = message;
  document.getElementById('backup-recovery-btn').hidden = !offerRecovery;
}

function downloadJsonDocument(data, filename) {
  const blob = new Blob([data], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportFullBackup() {
  setMenuOpen(false);
  await exportCompleteBackup({
    repository: eventRepository, report: updateBackupStatus, download: downloadJsonDocument, dateKey: localDateInput
  });
}

function backupValidationMessage(code) {
  const messages = {
    version: 'Die Backup-Version ist unbekannt und wird von dieser App nicht unterstützt.',
    format: 'Die Datei ist kein vollständiges Tageszähler-Backup.',
    'document-type': 'Die Backup-Wurzel muss ein JSON-Objekt sein.',
    'created-at': 'Der Erstellungszeitpunkt des Backups ist ungültig.',
    data: 'Der Datenbereich des Backups fehlt oder ist ungültig.',
    'event-ids': 'Ereignis-IDs fehlen, haben einen falschen Typ oder sind nicht eindeutig.',
    events: 'Mindestens ein Ereignis ist ungültig.',
    'preferences-type': 'Darstellungseinstellungen müssen ein Objekt sein.',
    'preference-theme': 'Der Theme-Wert im Backup ist ungültig.',
    'preference-color': 'Der Farbwert im Backup ist ungültig.',
    'preference-view': 'Der Ansichtswert im Backup ist ungültig.',
    'backup-too-large': 'Das vollständige Backup überschreitet 10 MiB.'
  };
  return messages[code] || `Backup-Validierung fehlgeschlagen (${code}).`;
}

async function importLegacyEventArray(data) {
  const collection = normalizeEventDocument(data, { regenerateIds: true });
  if (!collection.ok) throw new Error(`Importlimit oder Datenschema verletzt: ${collection.code}.`);
  if (collection.invalidCount) throw new Error(`${collection.invalidCount} ungültige Ereignisse gefunden.`);
  await validateEmbeddedImages(collection.events);
  if (!confirm(`${collection.events.length} Ereignis${collection.events.length === 1 ? '' : 'se'} importieren und aktuelle Ereignisse ersetzen? Darstellungseinstellungen bleiben unverändert.`)) {
    updateBackupStatus('Import abgebrochen; Ereignisse und Einstellungen blieben unverändert.');
    return;
  }
  const imported = await eventController.importEvents(collection.events);
  if (imported) updateBackupStatus('Ereignisexport einschließlich vorhandener jährlicher Wiederholungen importiert. Darstellungseinstellungen blieben unverändert.');
}

async function restoreFullBackup(validated) {
  updateBackupStatus('Backup ist vollständig validiert. Wiederherstellung wird vorbereitet; noch wurden keine produktiven Daten geschrieben.');
  await validateEmbeddedImages(validated.events);
  let expectedRaw;
  let expectedPreferences;
  try {
    const storage = window.localStorage;
    expectedRaw = storage.getItem(STORAGE_KEYS.events);
    expectedPreferences = readPreferenceStorageSnapshot(storage, preferenceKey);
  } catch (error) {
    throw new Error('Aktueller Speicherzustand ist nicht vollständig lesbar; Wiederherstellung wurde nicht begonnen.');
  }
  if (!confirm(`Vollständiges Backup vom ${new Date(validated.backup.createdAt).toLocaleString('de-DE')} mit ${validated.events.length} Ereignis${validated.events.length === 1 ? '' : 'sen'} sowie Theme, Farbe und Ansicht wiederherstellen? Aktuelle Ereignisse und Darstellungswerte werden ersetzt; Rettungskopien bleiben erhalten.`)) {
    updateBackupStatus('Wiederherstellung abgebrochen; Ereignisse, Einstellungen und Rettungskopien blieben unverändert.');
    return;
  }
  updateBackupStatus('Wiederherstellung läuft: vorheriger Zustand ist im lokalen Journal vorgemerkt.');
  const result = await eventStore.restoreFullBackup(
    validated.events,
    validated.preferences,
    expectedRaw,
    expectedPreferences
  );
  if (!result.ok) {
    const rolledBack = result.rolledBack
      ? ' Der vorherige Zustand wurde bestätigt wiederhergestellt.'
      : result.code === 'rollback-failed'
        ? ' Die Rückkehr zum vorherigen Zustand konnte nicht vollständig bestätigt werden; nach dem Neuladen wird erneut bereinigt und bis dahin bleibt Schreiben gesperrt.'
        : ' Vor dem produktiven Schreiben oder bei einem Bestandskonflikt wurde abgebrochen.';
    updateBackupStatus(`Wiederherstellung fehlgeschlagen (${result.code}).${rolledBack} Rettungskopien wurden nicht gelöscht.`, true);
    return;
  }
  applyPreferences();
  updateBackupStatus(result.cleanupPending
    ? 'Backup wurde geschrieben, aber das Abschlussjournal konnte nicht entfernt werden. Bitte neu laden; bis zur Bestätigung bleiben Schreibzugriffe gesperrt.'
    : `Backup vollständig wiederhergestellt: ${validated.events.length} Ereignis${validated.events.length === 1 ? '' : 'se'}, Theme, Farbe und Ansicht. Rettungskopien blieben erhalten.`,
  result.cleanupPending);
}

function importData(event) {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  if (!isBackupSizeAllowed(file.size)) {
    input.value = '';
    setMenuOpen(false);
    updateBackupStatus(`Import fehlgeschlagen: Datei darf maximal ${Math.floor(DATA_LIMITS.maxBackupBytes / 1024 / 1024)} MiB groß sein.`, true);
    return;
  }
  const reader = new FileReader();
  reader.onload = async readEvent => {
    try {
      const raw = String(readEvent.target.result || '');
      if (!isBackupSizeAllowed(utf8ByteLength(raw))) throw new Error('Die Datei überschreitet das zulässige Backup-Limit.');
      const data = JSON.parse(raw);
      if (Array.isArray(data)) {
        if (utf8ByteLength(raw) > DATA_LIMITS.maxEventDataBytes) throw new Error('Der bisherige Ereignisexport überschreitet 8 MiB.');
        await importLegacyEventArray(data);
      } else if (data && Object.prototype.hasOwnProperty.call(data, 'schemaVersion')) {
        if (utf8ByteLength(raw) > DATA_LIMITS.maxEventDataBytes) throw new Error('Der Ereignisexport überschreitet 8 MiB.');
        await importLegacyEventArray(data);
      } else {
        const validated = validateFullBackupDocument(data);
        if (!validated.ok) throw new Error(backupValidationMessage(validated.code));
        await restoreFullBackup(validated);
      }
    } catch (error) {
      console.error('Import fehlgeschlagen:', error);
      updateBackupStatus(`Import fehlgeschlagen: ${error.message || 'ungültige Datei'}. Bestehende Daten wurden nicht absichtlich verändert.`, true);
    } finally {
      input.value = '';
    }
  };
  reader.onerror = () => {
    input.value = '';
    updateBackupStatus('Datei konnte nicht gelesen werden; bestehende Daten blieben unverändert.', true);
  };
  reader.readAsText(file);
  setMenuOpen(false);
}

/* ── PWA ── */
function updateNetworkStatus(announce = true) {
  const online = navigator.onLine;
  document.documentElement.dataset.network = online ? 'online' : 'offline';
  offlineStatus.hidden = online;
  if (announce) {
    showSnackbar(online
      ? 'Wieder online.'
      : 'Offline – lokal gespeicherte Daten bleiben verfügbar.');
  }
  if (online) serviceWorkerRegistration?.update().catch(() => {});
}

const observedServiceWorkers = new WeakSet();

function notifyServiceWorkerUpdate() {
  if (serviceWorkerUpdateNotified) return;
  serviceWorkerUpdateNotified = true;
  showSnackbar('Eine neue App-Version ist bereit. Sie wird nach dem Schließen aller App-Tabs aktiviert.');
}

function observeServiceWorker(worker) {
  if (!worker || observedServiceWorkers.has(worker)) return;
  observedServiceWorkers.add(worker);
  worker.addEventListener('statechange', () => {
    if (worker.state !== 'installed') return;
    if (navigator.serviceWorker.controller) notifyServiceWorkerUpdate();
    else showSnackbar('Die App ist jetzt für die Offline-Nutzung vorbereitet.');
  });
}

const serviceWorkerScriptUrl = (() => {
  const source = './sw.js';
  if (!window.trustedTypes) return source;
  const policy = window.trustedTypes.createPolicy('tageszaehler-sw', {
    createScriptURL(value) {
      if (value !== source) throw new TypeError('Nicht erlaubte Service-Worker-URL.');
      return value;
    }
  });
  return policy.createScriptURL(source);
})();

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext || !/^https?:$/.test(location.protocol)) return;
  try {
    const registration = await navigator.serviceWorker.register(serviceWorkerScriptUrl, { scope: './', updateViaCache: 'none' });
    serviceWorkerRegistration = registration;
    observeServiceWorker(registration.installing);
    if (registration.waiting) notifyServiceWorkerUpdate();
    registration.addEventListener('updatefound', () => observeServiceWorker(registration.installing));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      serviceWorkerUpdateNotified = false;
      showSnackbar('Eine neue App-Version ist aktiv. Offene Eingaben bleiben erhalten; bitte danach neu laden.');
    });
    if (navigator.onLine) registration.update().catch(() => {});
  } catch (error) {
    console.warn('Service Worker konnte nicht registriert werden:', error);
    if (!navigator.onLine) showSnackbar('Offline-Fallback ist noch nicht zwischengespeichert. Diese Sitzung bleibt nutzbar.');
  }
}

async function installPwa() {
  setMenuOpen(false);
  if (!deferredInstallPrompt) {
    return showSnackbar('Installation ist über das Browser-Menü verfügbar.');
  }
  deferredInstallPrompt.prompt();
  const choice = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  installBtn.hidden = true;
  appMenuTitle.hidden = true;
  if (choice.outcome !== 'accepted') showSnackbar('Installation abgebrochen.');
}

/* ── UTILS ── */
function createRipple(event) {
  const target = event.target.closest('.ripple-host');
  if (!target || target.disabled || event.button !== 0 || reducedMotionQuery.matches) return;
  const rect = target.getBoundingClientRect();
  const ripple = document.createElement('span');
  const diameter = Math.max(rect.width, rect.height);
  ripple.style.width = ripple.style.height = `${diameter}px`;
  ripple.style.left = `${event.clientX - rect.left - diameter / 2}px`;
  ripple.style.top = `${event.clientY - rect.top - diameter / 2}px`;
  ripple.classList.add('ripple-wave');
  target.appendChild(ripple);
  ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
  setTimeout(() => ripple.remove(), 700);
}

function showSnackbar(message) {
  const snackbar = document.getElementById('snackbar');
  clearTimeout(snackbarTimer);
  snackbar.textContent = message;
  snackbar.classList.add('show');
  snackbarTimer = setTimeout(() => snackbar.classList.remove('show'), 3500);
}

export { init };
