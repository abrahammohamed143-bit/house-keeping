"use strict";

// ===== النسخة والتحديث =====
const ANDROID_BUILD_NUMBER = "__ANDROID_BUILD_NUMBER__";
const APP_VERSION = "3";
const UPDATE_DISMISSED_STORAGE_KEY = "houseKeepingUpdateDismissedV1";
const LATEST_RELEASE_API_URL =
  "https://api.github.com/repos/abrahammohamed143-bit/house-keeping/releases/latest";
const LATEST_RELEASE_PAGE_URL =
  "https://github.com/abrahammohamed143-bit/house-keeping/releases/latest";

// ===== ثوابت =====
const STORAGE_KEY = "houseKeepingStateV1";
const SESSION_KEY = "houseKeepingSessionV1";
const DEFAULT_PIN = "4060";
const MAX_PHOTO_SIDE = 900;
const PHOTO_QUALITY = 0.62;
const ROUND_KEEP_DAYS = 45;
const STATE_VERSION = 3;

const STATUS_META = {
  idle: { label: "مش مجدول النهارده", cls: "status-idle" },
  dirty: { label: "محتاج نضافة", cls: "status-dirty" },
  cleaning: { label: "بيتنضف", cls: "status-cleaning" },
  ready: { label: "جاهز", cls: "status-ready" },
  inspected: { label: "اتفحص", cls: "status-inspected" },
};

const DAY_NAMES = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const PLACE_TYPES = ["مكتب", "مبنى", "مطعم", "أوضة", "حمام", "أخرى"];

const DEFAULT_CHECKLIST = [
  "المكاتب والترابيز",
  "الأرضية",
  "سلة المهملات",
  "الحمام",
  "المرايا والزجاج",
  "المطبخ أو الكانتين",
  "مسح الأبواب والمقابض",
  "تزويد المستلزمات (صابون، ورق، أكياس)",
  "ترتيب الكراسي والأوراق",
  "التأكد من الإضاءة والتكييف",
];

const ISSUE_KINDS = ["عطل", "مستلزمات خلصت", "نضافة زيادة", "حاجة تانية"];

// ===== حالة التطبيق =====
let state = null;
let session = { role: "", cleanerId: "", authed: false, placePicked: false };
let activeTab = "board";
let boardFilter = "all";
let reportFilter = "today";
let activeOfficeId = null;
let pendingPhoto = "";
let messageTimer = null;
let confirmResolver = null;
let assignSelection = {};

function uid(prefix) {
  return (prefix || "id") + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
}

function todayKey(date) {
  const d = date || new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

function dateKeyFromOffset(daysBack) {
  const d = new Date();
  d.setDate(d.getDate() - daysBack);
  return todayKey(d);
}

function weekdayOf(dateKey) {
  const parts = dateKey.split("-").map(Number);
  return new Date(parts[0], parts[1] - 1, parts[2]).getDay();
}

function formatTime(iso) {
  if (!iso) {
    return "";
  }
  const d = new Date(iso);
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  const suffix = h >= 12 ? "م" : "ص";
  h = h % 12 || 12;
  return h + ":" + m + " " + suffix;
}

function formatDateShort(dateKey) {
  const parts = dateKey.split("-").map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return DAY_NAMES[d.getDay()] + " " + parts[2] + "/" + parts[1];
}

function todayKeyFromIso(iso) {
  return iso ? todayKey(new Date(iso)) : todayKey();
}

function emptyState() {
  return {
    v: STATE_VERSION,
    settings: { pin: DEFAULT_PIN, demo: false },
    buildings: [],
    places: [],
    cleaners: [],
    checklist: DEFAULT_CHECKLIST.map((label) => ({ id: uid("item"), label: label })),
    rounds: {},
    history: [],
    issues: [],
  };
}

function makePlace(name, options) {
  const opts = options || {};
  return {
    id: uid("place"),
    name: String(name).trim(),
    note: opts.note ? String(opts.note).trim() : "",
    type: opts.type || "مكتب",
    buildingId: opts.buildingId || null,
    floor: opts.floor || 0,
    schedule: opts.schedule || { type: "daily", days: [0, 1, 2, 3, 4, 5, 6] },
    cleanerId: opts.cleanerId || null,
    order: typeof opts.order === "number" ? opts.order : 0,
  };
}

// بيانات تجريبية بأسماء زي اللي هو بيقولها، والعمال بيضيفهم المدير.
function buildDemoState() {
  const fresh = emptyState();
  fresh.settings.demo = true;
  const building = { id: uid("bld"), name: "مبنى الإدارة" };
  fresh.buildings = [building];
  const demoPlaces = [
    { name: "مبنى الإدارة", type: "مبنى", note: "الدور الأرضي" },
    { name: "المطعم", type: "مطعم", note: "" },
    { name: "أوضة الكتبة", type: "أوضة", note: "" },
    { name: "أوضة السوبرفايزرات", type: "أوضة", note: "" },
    { name: "حمام الدور الأرضي", type: "حمام", note: "" },
  ];
  demoPlaces.forEach((place, index) => {
    fresh.places.push(
      makePlace(place.name, { type: place.type, note: place.note, buildingId: building.id, order: index })
    );
  });
  return fresh;
}

// ===== الحفظ والتحميل =====
function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function migrateState(stored) {
  const next = Object.assign(emptyState(), stored);
  next.settings = Object.assign({ pin: DEFAULT_PIN, demo: false }, stored.settings || {});
  next.buildings = Array.isArray(stored.buildings) ? stored.buildings : [];
  next.cleaners = Array.isArray(stored.cleaners) ? stored.cleaners : [];
  next.checklist =
    Array.isArray(stored.checklist) && stored.checklist.length ? stored.checklist : emptyState().checklist;
  next.rounds = stored.rounds && typeof stored.rounds === "object" ? stored.rounds : {};
  next.history = Array.isArray(stored.history) ? stored.history : [];
  next.issues = Array.isArray(stored.issues) ? stored.issues : [];

  const rawPlaces = Array.isArray(stored.places) ? stored.places : Array.isArray(stored.offices) ? stored.offices : [];
  next.places = rawPlaces.map((place, index) => ({
    id: place.id || uid("place"),
    name: place.name || "مكان",
    note: place.note || "",
    type: place.type || "مكتب",
    buildingId: place.buildingId || null,
    floor: place.floor || 0,
    schedule: place.schedule || { type: "daily", days: [0, 1, 2, 3, 4, 5, 6] },
    cleanerId: place.cleanerId || null,
    order: typeof place.order === "number" ? place.order : index,
  }));
  delete next.offices;
  next.v = STATE_VERSION;
  return next;
}

function loadState() {
  const stored = readJson(STORAGE_KEY, null);
  if (!stored || typeof stored !== "object") {
    state = buildDemoState();
    saveState();
    return;
  }
  state = migrateState(stored);
  saveState();
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    showMessage("مساحة التخزين على الموبايل امتلت. امسح بلاغات قديمة أو خد نسخة احتياطية.", true);
    return false;
  }
}

function loadSession() {
  const stored = readJson(SESSION_KEY, null);
  if (stored && (stored.role === "manager" || stored.role === "staff")) {
    session = {
      role: stored.role,
      cleanerId: stored.cleanerId || "",
      authed: !!stored.authed,
      placePicked: !!stored.placePicked,
    };
  }
}

function saveSession() {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    /* مش مشكلة */
  }
}

// ===== مساعدات =====
function findOffice(placeId) {
  return state.places.find((place) => place.id === placeId) || null;
}

function findBuilding(buildingId) {
  return state.buildings.find((building) => building.id === buildingId) || null;
}

function findCleaner(cleanerId) {
  return state.cleaners.find((cleaner) => cleaner.id === cleanerId) || null;
}

function buildingNameOf(place) {
  const building = place.buildingId ? findBuilding(place.buildingId) : null;
  return building ? building.name : "";
}

function cleanerNameOf(cleanerId) {
  const cleaner = findCleaner(cleanerId);
  return cleaner ? cleaner.name : "مش موزّع";
}

function sortedPlaces() {
  return state.places.slice().sort((a, b) => {
    const orderA = typeof a.order === "number" ? a.order : 0;
    const orderB = typeof b.order === "number" ? b.order : 0;
    if (orderA !== orderB) {
      return orderA - orderB;
    }
    return a.name.localeCompare(b.name, "ar", { numeric: true });
  });
}

function isScheduledOn(place, dateKey) {
  const schedule = place.schedule || { type: "daily", days: [] };
  if (schedule.type === "off") {
    return false;
  }
  if (schedule.type === "daily") {
    return true;
  }
  return Array.isArray(schedule.days) && schedule.days.indexOf(weekdayOf(dateKey)) !== -1;
}

function scheduleLabel(schedule) {
  if (!schedule || schedule.type === "daily") {
    return "كل يوم";
  }
  if (schedule.type === "off") {
    return "مش مجدول";
  }
  const days = (schedule.days || []).slice().sort();
  if (!days.length) {
    return "مفيش أيام محددة";
  }
  return days.map((day) => DAY_NAMES[day]).join("، ");
}

// ===== الدورات =====
function pruneRounds() {
  const keep = {};
  for (let i = 0; i < ROUND_KEEP_DAYS; i += 1) {
    const key = dateKeyFromOffset(i);
    if (state.rounds[key]) {
      keep[key] = state.rounds[key];
    }
  }
  state.rounds = keep;
}

function getRound(placeId, dateKey, create) {
  const key = dateKey || todayKey();
  if (!state.rounds[key]) {
    if (!create) {
      return null;
    }
    state.rounds[key] = {};
  }
  let round = state.rounds[key][placeId];
  if (!round && create) {
    const place = findOffice(placeId);
    round = {
      status: place && isScheduledOn(place, key) ? "dirty" : "idle",
      cleanerId: place ? place.cleanerId : null,
      checklist: {},
      startedAt: "",
      finishedAt: "",
    };
    state.rounds[key][placeId] = round;
  }
  return round || null;
}

function placeStatusToday(place) {
  const round = getRound(place.id, todayKey(), true);
  return round ? round.status : "idle";
}

function checklistProgress(round) {
  let done = 0;
  state.checklist.forEach((item) => {
    if (round && round.checklist && round.checklist[item.id]) {
      done += 1;
    }
  });
  return { done: done, total: state.checklist.length };
}

// ===== عمليات =====
function canWork(place) {
  if (session.role === "manager") {
    return true;
  }
  if (!place.cleanerId) {
    return true;
  }
  return place.cleanerId === session.cleanerId;
}

function startCleaning(placeId) {
  const place = findOffice(placeId);
  if (!place) {
    return;
  }
  const round = getRound(placeId, todayKey(), true);
  round.status = "cleaning";
  round.startedAt = new Date().toISOString();
  round.finishedAt = "";
  round.checklist = {};
  if (!place.cleanerId && session.role === "staff") {
    place.cleanerId = session.cleanerId;
  }
  round.cleanerId = place.cleanerId || round.cleanerId || null;
  saveState();
  showMessage("بدأت النضافة على " + place.name + ". التشيك ليست اتفضّت.");
}

function toggleChecklistItem(placeId, itemId) {
  const place = findOffice(placeId);
  if (!place) {
    return;
  }
  const round = getRound(placeId, todayKey(), true);
  if (round.status === "idle") {
    round.status = "dirty";
  }
  if (round.status === "dirty") {
    round.status = "cleaning";
    round.startedAt = new Date().toISOString();
    round.checklist = {};
    if (!place.cleanerId && session.role === "staff") {
      place.cleanerId = session.cleanerId;
    }
  }
  if (!round.checklist) {
    round.checklist = {};
  }
  if (round.checklist[itemId]) {
    delete round.checklist[itemId];
  } else {
    round.checklist[itemId] = true;
  }
  saveState();
}

function finishCleaning(placeId) {
  const place = findOffice(placeId);
  if (!place) {
    return;
  }
  const round = getRound(placeId, todayKey(), true);
  const progress = checklistProgress(round);
  round.status = "ready";
  round.finishedAt = new Date().toISOString();
  const cleanerId = place.cleanerId || round.cleanerId || (session.role === "staff" ? session.cleanerId : "");
  const startedAt = round.startedAt || round.finishedAt;
  const minutes = Math.max(1, Math.round((new Date(round.finishedAt) - new Date(startedAt)) / 60000));
  state.history.unshift({
    id: uid("log"),
    officeId: place.id,
    officeName: place.name,
    buildingName: buildingNameOf(place),
    floor: place.floor,
    cleanerId: cleanerId,
    cleanerName: cleanerId ? cleanerNameOf(cleanerId) : "غير موزّع",
    date: todayKey(),
    startedAt: startedAt,
    finishedAt: round.finishedAt,
    minutes: minutes,
    done: progress.done,
    total: progress.total,
    inspectedAt: "",
    inspectedBy: "",
  });
  saveState();
  showMessage("تم تسجيل نضافة " + place.name + " (" + progress.done + " من " + progress.total + " بنود).");
}

function inspectOffice(placeId) {
  const place = findOffice(placeId);
  if (!place) {
    return;
  }
  const round = getRound(placeId, todayKey(), true);
  round.status = "inspected";
  const log = state.history.find((entry) => entry.officeId === placeId && entry.date === todayKey());
  if (log) {
    log.inspectedAt = new Date().toISOString();
    log.inspectedBy = session.role === "manager" ? "المدير" : cleanerNameOf(session.cleanerId);
  }
  saveState();
  showMessage("تم فحص " + place.name + " واعتماده.");
}

function reopenOffice(placeId) {
  const place = findOffice(placeId);
  if (!place) {
    return;
  }
  const round = getRound(placeId, todayKey(), true);
  round.status = "dirty";
  round.startedAt = "";
  round.finishedAt = "";
  round.checklist = {};
  saveState();
  showMessage("رجّعت " + place.name + " محتاج نضافة بدورة جديدة.");
}

function assignPlace(placeId, cleanerId) {
  const place = findOffice(placeId);
  if (!place) {
    return;
  }
  place.cleanerId = cleanerId || null;
  const round = getRound(placeId, todayKey(), false);
  if (round) {
    round.cleanerId = place.cleanerId;
  }
  saveState();
}

function assignMany(cleanerId, placeIds) {
  const ids = placeIds || [];
  state.places.forEach((place) => {
    const shouldAssign = ids.indexOf(place.id) !== -1;
    if (shouldAssign) {
      place.cleanerId = cleanerId;
    } else if (place.cleanerId === cleanerId) {
      place.cleanerId = null;
    }
    const round = getRound(place.id, todayKey(), false);
    if (round) {
      round.cleanerId = place.cleanerId;
    }
  });
  saveState();
  showMessage("اتحفظ التوزيع: " + ids.length + " مكان على " + cleanerNameOf(cleanerId) + ".");
}

function setSchedule(placeId, schedule) {
  const place = findOffice(placeId);
  if (!place) {
    return;
  }
  place.schedule = schedule;
  const round = getRound(placeId, todayKey(), false);
  if (round && round.status === "idle" && isScheduledOn(place, todayKey())) {
    round.status = "dirty";
  }
  saveState();
}

function addIssue(payload) {
  const place = findOffice(payload.officeId);
  if (!place) {
    return false;
  }
  state.issues.unshift({
    id: uid("issue"),
    officeId: place.id,
    officeName: place.name,
    buildingName: buildingNameOf(place),
    kind: payload.kind,
    text: payload.text,
    photo: payload.photo || "",
    byName: payload.byName || "",
    createdAt: new Date().toISOString(),
    status: "open",
    closedAt: "",
    closedBy: "",
  });
  saveState();
  showMessage("تم تسجيل البلاغ على " + place.name + ".");
  return true;
}

function closeIssue(issueId) {
  const issue = state.issues.find((item) => item.id === issueId);
  if (!issue) {
    return;
  }
  issue.status = "closed";
  issue.closedAt = new Date().toISOString();
  issue.closedBy = session.role === "manager" ? "المدير" : cleanerNameOf(session.cleanerId);
  saveState();
  showMessage("اتقفل البلاغ.");
}

// اسم واحد أو كذا اسم في سطر واحد
function splitNames(text) {
  return String(text || "")
    .split(/[\n,،]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function addPlaces(rawText, type, buildingId, note) {
  const names = splitNames(rawText);
  if (!names.length) {
    showMessage("اكتب اسم المكان الأول.", true);
    return 0;
  }
  let added = 0;
  let order = state.places.length;
  names.forEach((name) => {
    const exists = state.places.some((place) => place.name === name);
    if (exists) {
      return;
    }
    state.places.push(makePlace(name, { type: type, buildingId: buildingId, note: note, order: order }));
    order += 1;
    added += 1;
  });
  saveState();
  if (!added) {
    showMessage("الأسماء دي موجودة بالفعل.", true);
    return 0;
  }
  showMessage("اتضاف " + added + (added === 1 ? " مكان." : " أماكن."));
  return added;
}

function renamePlace(placeId, name) {
  const place = findOffice(placeId);
  const trimmed = String(name || "").trim();
  if (!place || trimmed.length < 1) {
    return false;
  }
  place.name = trimmed;
  saveState();
  return true;
}

function movePlace(placeId, direction) {
  const list = sortedPlaces();
  const index = list.findIndex((place) => place.id === placeId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= list.length) {
    return;
  }
  const temp = list[index];
  list[index] = list[target];
  list[target] = temp;
  list.forEach((place, position) => {
    place.order = position;
  });
  saveState();
}

function removePlace(placeId) {
  const place = findOffice(placeId);
  state.places = state.places.filter((item) => item.id !== placeId);
  saveState();
  showMessage(place ? "اتمسح " + place.name + "." : "اتمسح المكان.");
}

function addBuilding(name) {
  const trimmed = String(name || "").trim();
  if (trimmed.length < 2) {
    showMessage("اكتب اسم المبنى.", true);
    return;
  }
  state.buildings.push({ id: uid("bld"), name: trimmed });
  saveState();
  showMessage("اتضاف " + trimmed + ".");
}

function removeBuilding(buildingId) {
  const building = findBuilding(buildingId);
  state.places.forEach((place) => {
    if (place.buildingId === buildingId) {
      place.buildingId = null;
    }
  });
  state.buildings = state.buildings.filter((item) => item.id !== buildingId);
  saveState();
  showMessage(building ? "اتمسح " + building.name + "، والأماكن فضلت من غير مبنى." : "اتمسح المبنى.");
}

function addCleaners(rawText) {
  const names = splitNames(rawText);
  if (!names.length) {
    showMessage("اكتب اسم العامل الأول.", true);
    return 0;
  }
  let added = 0;
  names.forEach((name) => {
    if (state.cleaners.some((cleaner) => cleaner.name === name)) {
      return;
    }
    state.cleaners.push({ id: uid("cleaner"), name: name });
    added += 1;
  });
  saveState();
  if (!added) {
    showMessage("الأسماء دي موجودة بالفعل.", true);
    return 0;
  }
  showMessage("اتضاف " + added + (added === 1 ? " عامل." : " عمال."));
  return added;
}

function removeCleaner(cleanerId) {
  state.cleaners = state.cleaners.filter((cleaner) => cleaner.id !== cleanerId);
  state.places.forEach((place) => {
    if (place.cleanerId === cleanerId) {
      place.cleanerId = null;
    }
  });
  saveState();
  showMessage("اتشال العامل.");
}

function addChecklistItem(label) {
  const trimmed = String(label || "").trim();
  if (trimmed.length < 2) {
    showMessage("اكتب بند صحيح.", true);
    return;
  }
  state.checklist.push({ id: uid("item"), label: trimmed });
  saveState();
  showMessage("اتضاف البند.");
}

function removeChecklistItem(itemId) {
  state.checklist = state.checklist.filter((item) => item.id !== itemId);
  saveState();
}

function clearDemoData() {
  state.buildings = [];
  state.places = [];
  state.cleaners = [];
  state.rounds = {};
  state.history = [];
  state.issues = [];
  state.settings.demo = false;
  saveState();
  showMessage("اتمسحت البيانات التجريبية. ابدأ بإضافة الأماكن والعمال من الإعدادات.");
}

// ===== تأكيد بديل لـ confirm (شغال جوه تطبيق الأندرويد) =====
function askConfirm(text) {
  return new Promise((resolve) => {
    const backdrop = document.getElementById("confirmBackdrop");
    document.getElementById("confirmText").textContent = text;
    backdrop.hidden = false;
    confirmResolver = resolve;
  });
}

function resolveConfirm(answer) {
  document.getElementById("confirmBackdrop").hidden = true;
  const resolver = confirmResolver;
  confirmResolver = null;
  if (resolver) {
    resolver(answer);
  }
}

// ===== رسائل =====
function showMessage(text, isError) {
  const box = document.getElementById("appMessage");
  if (!box) {
    return;
  }
  box.textContent = text;
  box.hidden = false;
  box.classList.toggle("error", !!isError);
  if (messageTimer) {
    window.clearTimeout(messageTimer);
  }
  messageTimer = window.setTimeout(() => {
    box.hidden = true;
  }, 4200);
}

function clearMessage() {
  const box = document.getElementById("appMessage");
  if (box) {
    box.hidden = true;
  }
}

// ===== البوابات =====
function renderGates() {
  const roleGate = document.getElementById("roleGate");
  const pinGate = document.getElementById("pinGate");
  const staffGate = document.getElementById("staffGate");
  const placeGate = document.getElementById("placeGate");
  const appMain = document.getElementById("appMain");

  const managerIn = session.role === "manager" && session.authed;
  const staffPicked = session.role === "staff" && !!session.cleanerId;
  const inApp = managerIn || (staffPicked && session.placePicked);

  appMain.hidden = !inApp;
  roleGate.hidden = inApp || !!session.role;
  pinGate.hidden = inApp || session.role !== "manager";
  staffGate.hidden = inApp || session.role !== "staff" || !!session.cleanerId;
  placeGate.hidden = inApp || !(staffPicked && !session.placePicked);

  if (!inApp && session.role === "staff" && !session.cleanerId) {
    renderStaffGate();
  }
  if (!inApp && staffPicked) {
    renderPlaceGate();
  }

  document.querySelectorAll(".manager-only").forEach((node) => {
    node.hidden = session.role !== "manager";
  });
}

function renderStaffGate() {
  const list = document.getElementById("staffGateList");
  list.textContent = "";
  if (!state.cleaners.length) {
    const empty = document.createElement("p");
    empty.className = "hint-text";
    empty.textContent = "المدير لسه مضافش أسماء العمال. اطلب منه يضيفها من الإعدادات، وبعدها اسمك هيظهر هنا.";
    list.appendChild(empty);
    return;
  }
  state.cleaners.forEach((cleaner) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "staff-pick-button";
    const nameSpan = document.createElement("span");
    nameSpan.textContent = cleaner.name;
    const countSpan = document.createElement("span");
    countSpan.className = "staff-count";
    const assigned = state.places.filter((place) => place.cleanerId === cleaner.id).length;
    countSpan.textContent = assigned + " مكان";
    button.appendChild(nameSpan);
    button.appendChild(countSpan);
    button.addEventListener("click", () => {
      session = { role: "staff", cleanerId: cleaner.id, authed: true, placePicked: false };
      saveSession();
      clearMessage();
      renderAll();
    });
    list.appendChild(button);
  });
}

function renderPlaceGate() {
  const list = document.getElementById("placeGateList");
  const hint = document.getElementById("placeGateHint");
  list.textContent = "";
  const mine = state.places.filter((place) => place.cleanerId === session.cleanerId);
  if (hint) {
    hint.textContent = mine.length
      ? "عندك " + mine.length + " مكان موزّع عليك. اختار مكان تبدأ فيه، أو روح لشغلي."
      : "مفيش أماكن موزّعة عليك. اختار المكان اللي هتشتغل عليه من القائمة.";
  }
  if (!state.places.length) {
    const empty = document.createElement("p");
    empty.className = "hint-text";
    empty.textContent = "المدير لسه مضافش أماكن. اطلب منه يضيفها من الإعدادات.";
    list.appendChild(empty);
    return;
  }
  sortedPlaces().forEach((place) => {
    const round = getRound(place.id, todayKey(), true);
    const meta = STATUS_META[round.status] || STATUS_META.idle;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "staff-pick-button place-pick";
    const nameSpan = document.createElement("span");
    nameSpan.textContent = place.name;
    const infoSpan = document.createElement("span");
    infoSpan.className = "staff-count";
    const assignedToMe = place.cleanerId === session.cleanerId;
    infoSpan.textContent = meta.label + " · " + (assignedToMe ? "موزّع عليك" : cleanerNameOf(place.cleanerId));
    button.appendChild(nameSpan);
    button.appendChild(infoSpan);
    button.addEventListener("click", () => {
      session.placePicked = true;
      saveSession();
      renderAll();
      setTab("work");
      openOfficeSheet(place.id);
    });
    list.appendChild(button);
  });
}

// ===== الهيدر =====
function currentUserName() {
  if (session.role === "manager" && session.authed) {
    return "مدير";
  }
  if (session.role === "staff" && session.cleanerId) {
    return cleanerNameOf(session.cleanerId);
  }
  return "";
}

function renderHero() {
  const userRow = document.getElementById("heroUser");
  const userName = document.getElementById("heroUserName");
  const name = currentUserName();
  if (userRow && userName) {
    userName.textContent = name ? "داخل كـ " + name : "";
    userRow.hidden = !name;
  }
  const pending = state.places.filter((place) => {
    if (!isScheduledOn(place, todayKey())) {
      return false;
    }
    const status = placeStatusToday(place);
    return status === "dirty" || status === "cleaning";
  }).length;
  document.getElementById("heroPendingCount").textContent = String(pending);
  const subtitle = document.getElementById("heroSubtitle");
  subtitle.textContent = state.places.length ? state.places.length + " مكان في القائمة" : "نضافة مكاتب الميناء";
}

// ===== التابات =====
function setTab(tabName) {
  activeTab = tabName;
  document.querySelectorAll("#mainTabs .tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === tabName);
  });
  const panels = { board: "tabBoard", work: "tabWork", issues: "tabIssues", report: "tabReport", settings: "tabSettings" };
  Object.keys(panels).forEach((key) => {
    const panel = document.getElementById(panels[key]);
    if (panel) {
      panel.hidden = key !== tabName;
    }
  });
  clearMessage();
}

// ===== اللوحة =====
function statusCounts() {
  const counts = { all: 0, idle: 0, dirty: 0, cleaning: 0, ready: 0, inspected: 0, unassigned: 0 };
  state.places.forEach((place) => {
    counts[placeStatusToday(place)] += 1;
    counts.all += 1;
    if (!place.cleanerId) {
      counts.unassigned += 1;
    }
  });
  return counts;
}

function renderBoardFilters() {
  const container = document.getElementById("boardFilters");
  container.textContent = "";
  const counts = statusCounts();
  const options = [
    { key: "all", label: "الكل" },
    { key: "dirty", label: "محتاج نضافة" },
    { key: "cleaning", label: "بيتنضف" },
    { key: "ready", label: "جاهز" },
    { key: "inspected", label: "اتفحص" },
    { key: "unassigned", label: "مش موزّع" },
  ];
  options.forEach((option) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (boardFilter === option.key ? " active" : "");
    chip.textContent = option.label;
    const count = document.createElement("span");
    count.className = "chip-count";
    count.textContent = String(counts[option.key] || 0);
    chip.appendChild(count);
    chip.addEventListener("click", () => {
      boardFilter = option.key;
      renderBoard();
    });
    container.appendChild(chip);
  });
}

function buildPlaceCard(place) {
  const round = getRound(place.id, todayKey(), true);
  const status = round.status;
  const meta = STATUS_META[status] || STATUS_META.idle;
  const card = document.createElement("button");
  card.type = "button";
  card.className = "unit-card " + meta.cls;
  card.dataset.officeId = place.id;

  const name = document.createElement("span");
  name.className = "unit-number";
  name.textContent = place.name;
  card.appendChild(name);

  const statusLine = document.createElement("span");
  statusLine.className = "unit-status";
  statusLine.textContent = meta.label;
  card.appendChild(statusLine);

  const staffLine = document.createElement("span");
  staffLine.className = "unit-staff";
  staffLine.textContent = place.cleanerId ? cleanerNameOf(place.cleanerId) : "مش موزّع";
  card.appendChild(staffLine);

  if (status === "cleaning" || status === "ready" || status === "inspected") {
    const progress = checklistProgress(round);
    const bar = document.createElement("span");
    bar.className = "unit-progress";
    const fill = document.createElement("span");
    fill.style.width = (progress.total ? Math.round((progress.done / progress.total) * 100) : 0) + "%";
    bar.appendChild(fill);
    card.appendChild(bar);
  }

  card.addEventListener("click", () => openOfficeSheet(place.id));
  return card;
}

function renderBoard() {
  renderBoardFilters();
  const content = document.getElementById("boardContent");
  const summary = document.getElementById("boardSummary");
  content.textContent = "";

  const counts = statusCounts();
  const scheduled = state.places.filter((place) => isScheduledOn(place, todayKey())).length;
  summary.textContent =
    "النهارده " + scheduled + " في الجدول · فاضل " + (counts.dirty + counts.cleaning) +
    " · جاهز " + counts.ready + " · اتفحص " + counts.inspected + " · مش موزّع " + counts.unassigned;

  if (!state.places.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "مفيش أماكن لسه. افتح الإعدادات وضيف الأماكن بأسمائها.";
    content.appendChild(empty);
    return;
  }

  const places = sortedPlaces().filter((place) => {
    if (boardFilter === "all") {
      return true;
    }
    if (boardFilter === "unassigned") {
      return !place.cleanerId;
    }
    return placeStatusToday(place) === boardFilter;
  });

  if (!places.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "مفيش أماكن بالحالة دي النهارده.";
    content.appendChild(empty);
    return;
  }

  const showBuilding = state.buildings.length > 1;
  let currentGroup = "";
  let grid = null;
  places.forEach((place) => {
    const buildingName = buildingNameOf(place);
    const groupKey = showBuilding ? buildingName || "__none__" : "all";
    if (groupKey !== currentGroup) {
      currentGroup = groupKey;
      const block = document.createElement("div");
      block.className = "floor-block";
      if (showBuilding) {
        const title = document.createElement("p");
        title.className = "floor-title";
        title.textContent = buildingName || "من غير مبنى";
        block.appendChild(title);
      }
      grid = document.createElement("div");
      grid.className = "unit-grid";
      block.appendChild(grid);
      content.appendChild(block);
    }
    grid.appendChild(buildPlaceCard(place));
  });
}

// ===== شغلي =====
function renderWork() {
  const header = document.getElementById("workHeader");
  const content = document.getElementById("workContent");
  content.textContent = "";
  const dateKey = todayKey();
  const mine = sortedPlaces().filter((place) => {
    if (!isScheduledOn(place, dateKey)) {
      return false;
    }
    if (session.role === "manager") {
      return true;
    }
    return place.cleanerId === session.cleanerId || !place.cleanerId;
  });

  const doneCount = mine.filter((place) => {
    const status = placeStatusToday(place);
    return status === "ready" || status === "inspected";
  }).length;

  header.textContent = "";
  const line1 = document.createElement("div");
  line1.textContent = (session.role === "manager" ? "شغل النهارده" : "شغلك النهارده") + " · " + formatDateShort(dateKey);
  const line2 = document.createElement("div");
  line2.innerHTML = "خلصت <strong>" + doneCount + "</strong> من <strong>" + mine.length + "</strong> مكان";
  header.appendChild(line1);
  header.appendChild(line2);

  if (!mine.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent =
      session.role === "manager"
        ? "مفيش أماكن مجدولة النهارده. عدّل الجدول من شيت المكان."
        : "مفيش أماكن موزّعة عليك النهارده. لو في مكان محتاج نضافة ومش موزّع هيظهر هنا.";
    content.appendChild(empty);
    return;
  }

  const grid = document.createElement("div");
  grid.className = "unit-grid";
  mine
    .slice()
    .sort((a, b) => {
      const order = { dirty: 0, cleaning: 1, ready: 2, inspected: 3, idle: 4 };
      const diff = (order[placeStatusToday(a)] || 0) - (order[placeStatusToday(b)] || 0);
      return diff !== 0 ? diff : a.name.localeCompare(b.name, "ar", { numeric: true });
    })
    .forEach((place) => grid.appendChild(buildPlaceCard(place)));
  content.appendChild(grid);
}

// ===== البلاغات =====
function buildIssueRow(issue, options) {
  const row = document.createElement("div");
  row.className = "report-row";

  const top = document.createElement("div");
  top.className = "report-row-top";
  const title = document.createElement("span");
  title.textContent = issue.officeName + " · " + (issue.kind || "بلاغ");
  const badge = document.createElement("span");
  badge.className = "report-badge " + (issue.status === "open" ? "warn" : "ok");
  badge.textContent = issue.status === "open" ? "مفتوح" : "اتقفل";
  top.appendChild(title);
  top.appendChild(badge);
  row.appendChild(top);

  if (issue.text) {
    const body = document.createElement("div");
    body.className = "report-row-sub";
    body.textContent = issue.text;
    row.appendChild(body);
  }

  const meta = document.createElement("div");
  meta.className = "issue-meta";
  meta.textContent =
    (issue.buildingName ? issue.buildingName + " · " : "") +
    formatDateShort(todayKeyFromIso(issue.createdAt)) + " " + formatTime(issue.createdAt) +
    (issue.byName ? " · " + issue.byName : "");
  row.appendChild(meta);

  if (issue.photo) {
    const img = document.createElement("img");
    img.className = "issue-photo";
    img.src = issue.photo;
    img.alt = "صورة البلاغ";
    row.appendChild(img);
  }

  if (options && options.canClose && issue.status === "open") {
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "ghost-button full-button";
    closeButton.textContent = "قفل البلاغ";
    closeButton.addEventListener("click", () => {
      closeIssue(issue.id);
      renderAll();
    });
    row.appendChild(closeButton);
  }
  return row;
}

function renderIssues() {
  const list = document.getElementById("issueList");
  list.textContent = "";
  if (!state.issues.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "مفيش بلاغات. لو في حاجة باظت أو مستلزمات خلصت، اضغط «بلاغ جديد».";
    list.appendChild(empty);
    return;
  }
  state.issues
    .slice()
    .sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "open" ? -1 : 1;
      }
      return new Date(b.createdAt) - new Date(a.createdAt);
    })
    .forEach((issue) => list.appendChild(buildIssueRow(issue, { canClose: true })));
}

// ===== التقرير =====
function reportRangeKeys() {
  if (reportFilter === "today") {
    return [todayKey()];
  }
  if (reportFilter === "week") {
    const keys = [];
    for (let i = 0; i < 7; i += 1) {
      keys.push(dateKeyFromOffset(i));
    }
    return keys;
  }
  return null;
}

function renderReport() {
  const chips = document.getElementById("reportFilters");
  chips.textContent = "";
  [
    { key: "today", label: "النهارده" },
    { key: "week", label: "آخر ٧ أيام" },
    { key: "all", label: "كله" },
  ].forEach((option) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (reportFilter === option.key ? " active" : "");
    chip.textContent = option.label;
    chip.addEventListener("click", () => {
      reportFilter = option.key;
      renderReport();
    });
    chips.appendChild(chip);
  });

  const stats = document.getElementById("reportStats");
  stats.textContent = "";

  const dateKey = todayKey();
  const scheduledToday = state.places.filter((place) => isScheduledOn(place, dateKey));
  const cleanedToday = state.history.filter((entry) => entry.date === dateKey);
  const inspectedToday = cleanedToday.filter((entry) => entry.inspectedAt);
  const remaining = scheduledToday.filter((place) => {
    const status = placeStatusToday(place);
    return status === "dirty" || status === "cleaning";
  }).length;

  [
    { value: scheduledToday.length, label: "في جدول النهارده" },
    { value: cleanedToday.length, label: "خلصت النهارده" },
    { value: inspectedToday.length, label: "اتفحصت النهارده" },
    { value: remaining, label: "لسه محتاجة نضافة" },
    { value: statusCounts().unassigned, label: "أماكن مش موزّعة" },
  ].forEach((card) => {
    const box = document.createElement("div");
    box.className = "stat-card";
    const value = document.createElement("div");
    value.className = "stat-value";
    value.textContent = String(card.value);
    const label = document.createElement("div");
    label.className = "stat-label";
    label.textContent = card.label;
    box.appendChild(value);
    box.appendChild(label);
    stats.appendChild(box);
  });

  const perCleaner = {};
  cleanedToday.forEach((entry) => {
    const key = entry.cleanerName || "غير موزّع";
    perCleaner[key] = (perCleaner[key] || 0) + 1;
  });
  Object.keys(perCleaner).forEach((name) => {
    const box = document.createElement("div");
    box.className = "stat-card";
    const value = document.createElement("div");
    value.className = "stat-value";
    value.textContent = String(perCleaner[name]);
    const label = document.createElement("div");
    label.className = "stat-label";
    label.textContent = name === "غير موزّع" ? "مكان من غير توزيع" : name + " النهارده";
    box.appendChild(value);
    box.appendChild(label);
    stats.appendChild(box);
  });

  const list = document.getElementById("reportList");
  list.textContent = "";
  const range = reportRangeKeys();
  const entries = state.history.filter((entry) => (range ? range.indexOf(entry.date) !== -1 : true));
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "مفيش سجل نضافة في الفترة دي.";
    list.appendChild(empty);
  } else {
    entries.slice(0, 80).forEach((entry) => {
      const row = document.createElement("div");
      row.className = "report-row";
      const top = document.createElement("div");
      top.className = "report-row-top";
      const title = document.createElement("span");
      title.textContent = entry.officeName;
      const badge = document.createElement("span");
      badge.className = "report-badge " + (entry.inspectedAt ? "ok" : "warn");
      badge.textContent = entry.inspectedAt ? "اتفحص" : "خلص";
      top.appendChild(title);
      top.appendChild(badge);
      row.appendChild(top);

      const sub = document.createElement("div");
      sub.className = "report-row-sub";
      sub.textContent =
        entry.cleanerName + " · " + formatDateShort(entry.date) + " · من " + formatTime(entry.startedAt) +
        " لـ " + formatTime(entry.finishedAt) + " (" + entry.minutes + " دقيقة) · التشيك ليست " +
        entry.done + "/" + entry.total;
      row.appendChild(sub);
      list.appendChild(row);
    });
  }

  const issueBox = document.getElementById("reportIssues");
  issueBox.textContent = "";
  const openIssues = state.issues.filter((issue) => issue.status === "open");
  if (!openIssues.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "مفيش بلاغات مفتوحة.";
    issueBox.appendChild(empty);
  } else {
    openIssues.forEach((issue) => issueBox.appendChild(buildIssueRow(issue, { canClose: true })));
  }
}

// ===== الإعدادات =====
function renderSettings() {
  const placesCount = document.getElementById("placesCount");
  const unassignedCount = document.getElementById("unassignedCount");
  const staffCount = document.getElementById("staffCount");
  if (placesCount) {
    placesCount.textContent = state.places.length + " مكان";
  }
  if (unassignedCount) {
    const unassigned = state.places.filter((place) => !place.cleanerId).length;
    unassignedCount.textContent = "مش موزّع: " + unassigned;
  }
  if (staffCount) {
    staffCount.textContent = state.cleaners.length + " عامل";
  }

  // قائمة الأماكن
  const placeList = document.getElementById("placeManageList");
  placeList.textContent = "";
  if (!state.places.length) {
    const empty = document.createElement("p");
    empty.className = "hint-text";
    empty.textContent = "مفيش أماكن. اكتب اسم المكان فوق وضيفه.";
    placeList.appendChild(empty);
  }
  sortedPlaces().forEach((place, index, list) => {
    const row = document.createElement("div");
    row.className = "place-row";

    const main = document.createElement("div");
    main.className = "place-row-main";
    const name = document.createElement("span");
    name.className = "place-name";
    name.textContent = place.name;
    const typeChip = document.createElement("span");
    typeChip.className = "type-chip";
    typeChip.textContent = place.type || "أخرى";
    main.appendChild(name);
    main.appendChild(typeChip);
    row.appendChild(main);

    const sub = document.createElement("div");
    sub.className = "place-row-sub";
    const bits = [];
    if (place.note) {
      bits.push(place.note);
    }
    bits.push(place.cleanerId ? cleanerNameOf(place.cleanerId) : "مش موزّع");
    bits.push(scheduleLabel(place.schedule));
    sub.textContent = bits.join(" · ");
    row.appendChild(sub);

    const actions = document.createElement("div");
    actions.className = "place-row-actions";

    const up = document.createElement("button");
    up.type = "button";
    up.className = "mini-button";
    up.textContent = "فوق";
    up.disabled = index === 0;
    up.addEventListener("click", () => {
      movePlace(place.id, -1);
      renderAll();
    });

    const down = document.createElement("button");
    down.type = "button";
    down.className = "mini-button";
    down.textContent = "تحت";
    down.disabled = index === list.length - 1;
    down.addEventListener("click", () => {
      movePlace(place.id, 1);
      renderAll();
    });

    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "mini-button";
    edit.textContent = "تعديل";
    edit.addEventListener("click", () => {
      startRename(row, place);
    });

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "mini-button danger";
    remove.textContent = "مسح";
    remove.addEventListener("click", () => {
      askConfirm("تمسح «" + place.name + "»؟ السجل القديم مش هيتأثر.").then((yes) => {
        if (yes) {
          removePlace(place.id);
          renderAll();
        }
      });
    });

    actions.appendChild(up);
    actions.appendChild(down);
    actions.appendChild(edit);
    actions.appendChild(remove);
    row.appendChild(actions);
    placeList.appendChild(row);
  });

  // المباني
  const buildingList = document.getElementById("buildingList");
  buildingList.textContent = "";
  if (!state.buildings.length) {
    const empty = document.createElement("p");
    empty.className = "hint-text";
    empty.textContent = "مفيش مباني. لو حابب تجمّع الأماكن تحت مبنى، ضيف اسمه.";
    buildingList.appendChild(empty);
  }
  state.buildings.forEach((building) => {
    const count = state.places.filter((place) => place.buildingId === building.id).length;
    const row = document.createElement("div");
    row.className = "manage-row";
    const label = document.createElement("span");
    label.textContent = building.name + " · " + count + " مكان";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "مسح المبنى");
    remove.addEventListener("click", () => {
      askConfirm("تمسح " + building.name + "؟ الأماكن هتفضل موجودة من غير مبنى.").then((yes) => {
        if (yes) {
          removeBuilding(building.id);
          renderAll();
        }
      });
    });
    row.appendChild(label);
    row.appendChild(remove);
    buildingList.appendChild(row);
  });

  // اختيار المبنى في نموذج إضافة مكان
  const buildingSelect = document.getElementById("placeBuildingInput");
  const previous = buildingSelect.value;
  buildingSelect.textContent = "";
  const noneOption = document.createElement("option");
  noneOption.value = "";
  noneOption.textContent = "من غير مبنى";
  buildingSelect.appendChild(noneOption);
  state.buildings.forEach((building) => {
    const option = document.createElement("option");
    option.value = building.id;
    option.textContent = building.name;
    buildingSelect.appendChild(option);
  });
  if (previous) {
    buildingSelect.value = previous;
  }

  // العمال
  const staffList = document.getElementById("staffManageList");
  staffList.textContent = "";
  if (!state.cleaners.length) {
    const empty = document.createElement("p");
    empty.className = "hint-text";
    empty.textContent = "مفيش عمال. ضيف أسماءهم فوق، وهما اللي هيظهروا في شاشة الدخول.";
    staffList.appendChild(empty);
  }
  state.cleaners.forEach((cleaner) => {
    const assigned = state.places.filter((place) => place.cleanerId === cleaner.id).length;
    const row = document.createElement("div");
    row.className = "manage-row";
    const label = document.createElement("span");
    label.textContent = cleaner.name + " · " + assigned + " مكان";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "مسح العامل");
    remove.addEventListener("click", () => {
      askConfirm("تشيل " + cleaner.name + " من القائمة؟").then((yes) => {
        if (yes) {
          removeCleaner(cleaner.id);
          renderAll();
        }
      });
    });
    row.appendChild(label);
    row.appendChild(remove);
    staffList.appendChild(row);
  });

  // التوزيع
  renderAssignSection();

  // التشيك ليست
  const checklistList = document.getElementById("checklistManageList");
  checklistList.textContent = "";
  state.checklist.forEach((item) => {
    const row = document.createElement("div");
    row.className = "manage-row";
    const label = document.createElement("span");
    label.textContent = item.label;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "مسح البند");
    remove.addEventListener("click", () => {
      removeChecklistItem(item.id);
      renderAll();
    });
    row.appendChild(label);
    row.appendChild(remove);
    checklistList.appendChild(row);
  });

  const demoButton = document.getElementById("clearDemoButton");
  demoButton.hidden = !state.settings.demo;
  document.getElementById("versionLine").textContent =
    "هاوس كيبنك · نسخة " + APP_VERSION + (isAndroidApp() ? " · أندرويد " + ANDROID_BUILD_NUMBER : "");
}

function startRename(row, place) {
  row.textContent = "";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "text-input";
  input.value = place.name;
  const save = document.createElement("button");
  save.type = "button";
  save.className = "primary-button";
  save.textContent = "حفظ";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "secondary-button";
  cancel.textContent = "إلغاء";
  const wrap = document.createElement("div");
  wrap.className = "rename-row";
  wrap.appendChild(input);
  wrap.appendChild(save);
  wrap.appendChild(cancel);
  row.appendChild(wrap);
  input.focus();
  input.select();
  save.addEventListener("click", () => {
    if (renamePlace(place.id, input.value)) {
      renderAll();
    }
  });
  cancel.addEventListener("click", () => renderAll());
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (renamePlace(place.id, input.value)) {
        renderAll();
      }
    }
  });
}

// توزيع: اختار العامل وعلّم الأماكن بتاعته (كذا مكان مرة واحدة)
function renderAssignSection() {
  const select = document.getElementById("assignWorkerSelect");
  const list = document.getElementById("assignPlaceList");
  const previous = select.value;
  select.textContent = "";
  if (!state.cleaners.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "ضيف عمال الأول";
    select.appendChild(option);
    list.textContent = "";
    const empty = document.createElement("p");
    empty.className = "hint-text";
    empty.textContent = "لازم تضيف أسماء العمال فوق عشان توزّع الأماكن.";
    list.appendChild(empty);
    return;
  }
  state.cleaners.forEach((cleaner) => {
    const option = document.createElement("option");
    option.value = cleaner.id;
    option.textContent = cleaner.name;
    select.appendChild(option);
  });
  if (previous && findCleaner(previous)) {
    select.value = previous;
  }
  const workerId = select.value || state.cleaners[0].id;
  assignSelection = {};
  state.places.forEach((place) => {
    assignSelection[place.id] = place.cleanerId === workerId;
  });

  list.textContent = "";
  if (!state.places.length) {
    const empty = document.createElement("p");
    empty.className = "hint-text";
    empty.textContent = "مفيش أماكن لسه.";
    list.appendChild(empty);
    return;
  }
  sortedPlaces().forEach((place) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "check-item" + (assignSelection[place.id] ? " done" : "");
    const box = document.createElement("span");
    box.className = "check-box";
    box.textContent = assignSelection[place.id] ? "✓" : "";
    const label = document.createElement("span");
    label.textContent = place.name + (place.cleanerId && place.cleanerId !== workerId ? " · " + cleanerNameOf(place.cleanerId) : "");
    row.appendChild(box);
    row.appendChild(label);
    row.addEventListener("click", () => {
      assignSelection[place.id] = !assignSelection[place.id];
      row.classList.toggle("done", assignSelection[place.id]);
      box.textContent = assignSelection[place.id] ? "✓" : "";
    });
    list.appendChild(row);
  });
}

// ===== شيت المكان =====
function statusPill(status) {
  const meta = STATUS_META[status] || STATUS_META.idle;
  const pill = document.createElement("span");
  pill.className = "status-pill " + meta.cls;
  pill.textContent = meta.label;
  return pill;
}

function closeOfficeSheet() {
  document.getElementById("officeSheetBackdrop").hidden = true;
  activeOfficeId = null;
}

function textLine(text) {
  const line = document.createElement("div");
  line.textContent = text;
  return line;
}

function openOfficeSheet(placeId) {
  const place = findOffice(placeId);
  if (!place) {
    return;
  }
  activeOfficeId = placeId;
  const round = getRound(placeId, todayKey(), true);
  const body = document.getElementById("officeSheetBody");
  document.getElementById("officeSheetTitle").textContent = place.name;
  body.textContent = "";

  const headRow = document.createElement("div");
  headRow.className = "office-head-row";
  headRow.appendChild(statusPill(round.status));
  const typeChip = document.createElement("span");
  typeChip.className = "type-chip";
  typeChip.textContent = place.type || "أخرى";
  headRow.appendChild(typeChip);
  body.appendChild(headRow);

  const meta = document.createElement("div");
  meta.className = "sheet-meta";
  if (place.note) {
    meta.appendChild(textLine(place.note));
  }
  if (buildingNameOf(place)) {
    meta.appendChild(textLine(buildingNameOf(place)));
  }
  meta.appendChild(textLine("العامل: " + (place.cleanerId ? cleanerNameOf(place.cleanerId) : "مش موزّع")));
  meta.appendChild(textLine("الجدول: " + scheduleLabel(place.schedule)));
  if (round.startedAt) {
    meta.appendChild(textLine("بدأ: " + formatTime(round.startedAt) + (round.finishedAt ? " · خلص: " + formatTime(round.finishedAt) : "")));
  }
  const lastLog = state.history.find((entry) => entry.officeId === place.id);
  if (lastLog) {
    meta.appendChild(textLine("آخر نضافة: " + lastLog.cleanerName + " · " + formatDateShort(lastLog.date) + " " + formatTime(lastLog.finishedAt)));
  }
  body.appendChild(meta);

  if (session.role === "manager") {
    body.appendChild(buildAssignSection(place));
    body.appendChild(buildScheduleSection(place));
  }

  body.appendChild(buildChecklistSection(place, round));
  body.appendChild(buildOfficeActions(place, round));

  document.getElementById("officeSheetBackdrop").hidden = false;
  document.getElementById("officeSheetBody").scrollTop = 0;
}

function buildAssignSection(place) {
  const wrap = document.createElement("div");
  const title = document.createElement("h3");
  title.className = "section-title";
  title.textContent = "توزيع العامل";
  wrap.appendChild(title);

  const row = document.createElement("div");
  row.className = "assign-row";
  const select = document.createElement("select");
  select.className = "text-input";
  const none = document.createElement("option");
  none.value = "";
  none.textContent = "مش موزّع";
  select.appendChild(none);
  state.cleaners.forEach((cleaner) => {
    const option = document.createElement("option");
    option.value = cleaner.id;
    option.textContent = cleaner.name;
    select.appendChild(option);
  });
  select.value = place.cleanerId || "";
  const save = document.createElement("button");
  save.type = "button";
  save.className = "primary-button";
  save.textContent = "توزيع";
  save.addEventListener("click", () => {
    assignPlace(place.id, select.value);
    renderAll();
    openOfficeSheet(place.id);
  });
  row.appendChild(select);
  row.appendChild(save);
  wrap.appendChild(row);

  if (!state.cleaners.length) {
    const hint = document.createElement("p");
    hint.className = "hint-text";
    hint.textContent = "مفيش عمال مسجلين. ضيفهم من الإعدادات عشان توزّع الأماكن.";
    wrap.appendChild(hint);
  }
  return wrap;
}

function buildScheduleSection(place) {
  const wrap = document.createElement("div");
  const title = document.createElement("h3");
  title.className = "section-title";
  title.textContent = "جدول النضافة";
  wrap.appendChild(title);

  const schedule = place.schedule || { type: "daily", days: [] };
  const chipsRow = document.createElement("div");
  chipsRow.className = "chips";
  [
    { key: "daily", label: "كل يوم" },
    { key: "days", label: "أيام محددة" },
    { key: "off", label: "مش مجدول" },
  ].forEach((option) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (schedule.type === option.key ? " active" : "");
    chip.textContent = option.label;
    chip.addEventListener("click", () => {
      const days =
        option.key === "days"
          ? schedule.days && schedule.days.length
            ? schedule.days
            : [0, 1, 2, 3, 4]
          : [0, 1, 2, 3, 4, 5, 6];
      setSchedule(place.id, { type: option.key, days: days });
      renderAll();
      openOfficeSheet(place.id);
    });
    chipsRow.appendChild(chip);
  });
  wrap.appendChild(chipsRow);

  if (schedule.type === "days") {
    const daysRow = document.createElement("div");
    daysRow.className = "days-row";
    DAY_NAMES.forEach((name, index) => {
      const toggle = document.createElement("button");
      toggle.type = "button";
      const on = (schedule.days || []).indexOf(index) !== -1;
      toggle.className = "day-toggle" + (on ? " on" : "");
      toggle.textContent = name;
      toggle.addEventListener("click", () => {
        const days = (schedule.days || []).slice();
        const at = days.indexOf(index);
        if (at === -1) {
          days.push(index);
        } else {
          days.splice(at, 1);
        }
        setSchedule(place.id, { type: "days", days: days });
        renderAll();
        openOfficeSheet(place.id);
      });
      daysRow.appendChild(toggle);
    });
    wrap.appendChild(daysRow);
  }
  return wrap;
}

function buildChecklistSection(place, round) {
  const wrap = document.createElement("div");
  const head = document.createElement("div");
  head.className = "checklist-head";
  const title = document.createElement("h3");
  title.className = "section-title";
  title.textContent = "التشيك ليست";
  const progress = checklistProgress(round);
  const count = document.createElement("span");
  count.className = "checklist-count";
  count.textContent = progress.done + " / " + progress.total;
  head.appendChild(title);
  head.appendChild(count);
  wrap.appendChild(head);

  const editable = canWork(place) && round.status !== "inspected";
  const list = document.createElement("div");
  list.className = "checklist";
  state.checklist.forEach((item) => {
    const done = !!(round.checklist && round.checklist[item.id]);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "check-item" + (done ? " done" : "") + (editable ? "" : " locked");
    const box = document.createElement("span");
    box.className = "check-box";
    box.textContent = done ? "✓" : "";
    const label = document.createElement("span");
    label.textContent = item.label;
    button.appendChild(box);
    button.appendChild(label);
    if (editable) {
      button.addEventListener("click", () => {
        toggleChecklistItem(place.id, item.id);
        renderAll();
        openOfficeSheet(place.id);
      });
    } else {
      button.disabled = true;
    }
    list.appendChild(button);
  });
  wrap.appendChild(list);

  if (!editable) {
    const hint = document.createElement("p");
    hint.className = "hint-text";
    hint.textContent =
      round.status === "inspected"
        ? "المكان اتفحص واعتمد. لو محتاج نضافة تانية اضغط «رجّعه محتاج نضافة»."
        : "المكان ده موزّع على عامل تاني، فمش هتقدر تعدّل التشيك ليست.";
    wrap.appendChild(hint);
  }
  return wrap;
}

function buildOfficeActions(place, round) {
  const wrap = document.createElement("div");
  wrap.className = "sheet-actions";

  if (canWork(place)) {
    if (round.status === "dirty" || round.status === "idle") {
      wrap.appendChild(actionButton("ابدأ النضافة", "primary-button", () => {
        startCleaning(place.id);
        renderAll();
        openOfficeSheet(place.id);
      }));
    }
    if (round.status === "cleaning") {
      wrap.appendChild(actionButton("خلصت النضافة", "primary-button", () => {
        finishCleaning(place.id);
        renderAll();
        openOfficeSheet(place.id);
      }));
    }
    if (session.role === "manager" && round.status === "ready") {
      wrap.appendChild(actionButton("اتفحص واعتمد", "primary-button", () => {
        inspectOffice(place.id);
        renderAll();
        openOfficeSheet(place.id);
      }));
    }
    if (round.status === "ready" || round.status === "inspected" || round.status === "cleaning") {
      wrap.appendChild(actionButton("رجّعه محتاج نضافة", "ghost-button", () => {
        reopenOffice(place.id);
        renderAll();
        openOfficeSheet(place.id);
      }));
    }
  }

  wrap.appendChild(actionButton("بلاغ على المكان", "secondary-button", () => {
    closeOfficeSheet();
    openIssueSheet(place.id);
  }));

  if (session.role === "manager") {
    wrap.appendChild(actionButton("مسح المكان", "ghost-button danger", () => {
      closeOfficeSheet();
      askConfirm("تمسح «" + place.name + "»؟").then((yes) => {
        if (yes) {
          removePlace(place.id);
          renderAll();
        }
      });
    }));
  }
  return wrap;
}

function actionButton(label, className, handler) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.addEventListener("click", handler);
  return button;
}

// ===== شيت البلاغ =====
function closeIssueSheet() {
  document.getElementById("issueSheetBackdrop").hidden = true;
  pendingPhoto = "";
}

function openIssueSheet(placeId) {
  const body = document.getElementById("issueSheetBody");
  body.textContent = "";
  pendingPhoto = "";

  if (!state.places.length) {
    const hint = document.createElement("p");
    hint.className = "hint-text";
    hint.textContent = "لازم تضيف أماكن الأول من الإعدادات.";
    body.appendChild(hint);
    document.getElementById("issueSheetBackdrop").hidden = false;
    return;
  }

  const form = document.createElement("form");
  form.className = "form";

  const officeLabel = document.createElement("label");
  officeLabel.className = "field";
  const officeSpan = document.createElement("span");
  officeSpan.textContent = "المكان";
  const officeSelect = document.createElement("select");
  officeSelect.className = "text-input";
  sortedPlaces().forEach((place) => {
    const option = document.createElement("option");
    option.value = place.id;
    option.textContent = place.name;
    officeSelect.appendChild(option);
  });
  if (placeId) {
    officeSelect.value = placeId;
  }
  officeLabel.appendChild(officeSpan);
  officeLabel.appendChild(officeSelect);
  form.appendChild(officeLabel);

  const kindField = document.createElement("div");
  kindField.className = "field";
  const kindSpan = document.createElement("span");
  kindSpan.textContent = "نوع البلاغ";
  kindField.appendChild(kindSpan);
  const kindRow = document.createElement("div");
  kindRow.className = "chips";
  let selectedKind = ISSUE_KINDS[0];
  ISSUE_KINDS.forEach((kind, index) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (index === 0 ? " active" : "");
    chip.textContent = kind;
    chip.addEventListener("click", () => {
      selectedKind = kind;
      kindRow.querySelectorAll(".chip").forEach((node) => node.classList.remove("active"));
      chip.classList.add("active");
    });
    kindRow.appendChild(chip);
  });
  kindField.appendChild(kindRow);
  form.appendChild(kindField);

  const textLabel = document.createElement("label");
  textLabel.className = "field";
  const textSpan = document.createElement("span");
  textSpan.textContent = "التفاصيل";
  const textArea = document.createElement("textarea");
  textArea.className = "text-input";
  textArea.rows = 3;
  textArea.placeholder = "مثال: لمبة الحمام باظت، أو الصابون خلص";
  textLabel.appendChild(textSpan);
  textLabel.appendChild(textArea);
  form.appendChild(textLabel);

  const photoField = document.createElement("div");
  photoField.className = "field";
  const photoSpan = document.createElement("span");
  photoSpan.textContent = "صورة (اختياري)";
  photoField.appendChild(photoSpan);
  const photoInput = document.createElement("input");
  photoInput.type = "file";
  photoInput.accept = "image/*";
  photoInput.setAttribute("capture", "environment");
  photoInput.className = "text-input";
  const preview = document.createElement("div");
  preview.className = "photo-preview";
  preview.hidden = true;
  photoInput.addEventListener("change", () => {
    const file = photoInput.files && photoInput.files[0];
    if (!file) {
      return;
    }
    shrinkPhoto(file)
      .then((dataUrl) => {
        pendingPhoto = dataUrl;
        preview.textContent = "";
        const img = document.createElement("img");
        img.src = dataUrl;
        img.alt = "صورة البلاغ";
        preview.appendChild(img);
        preview.hidden = false;
      })
      .catch(() => showMessage("مقدرتش أقرا الصورة دي. جرّب صورة تانية.", true));
  });
  photoField.appendChild(photoInput);
  photoField.appendChild(preview);
  form.appendChild(photoField);

  const submit = document.createElement("button");
  submit.type = "submit";
  submit.className = "primary-button";
  submit.textContent = "تسجيل البلاغ";
  form.appendChild(submit);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = textArea.value.trim();
    if (!text && !pendingPhoto) {
      showMessage("اكتب تفاصيل البلاغ أو حط صورة.", true);
      return;
    }
    const ok = addIssue({
      officeId: officeSelect.value,
      kind: selectedKind,
      text: text,
      photo: pendingPhoto,
      byName: session.role === "manager" ? "المدير" : cleanerNameOf(session.cleanerId),
    });
    if (ok) {
      closeIssueSheet();
      renderAll();
      setTab("issues");
    }
  });

  body.appendChild(form);
  document.getElementById("issueSheetBackdrop").hidden = false;
}

function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("image"));
      img.onload = () => {
        const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        try {
          resolve(canvas.toDataURL("image/jpeg", PHOTO_QUALITY));
        } catch {
          reject(new Error("encode"));
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

// ===== تحديث الشاشة =====
function renderAll() {
  renderGates();
  renderHero();
  renderBoard();
  renderWork();
  renderIssues();
  renderReport();
  renderSettings();
}

function isAndroidApp() {
  return /^\d+$/.test(ANDROID_BUILD_NUMBER);
}

// تسجيل الخروج
function signOut() {
  session = { role: "", cleanerId: "", authed: false, placePicked: false };
  saveSession();
  closeOfficeSheet();
  closeIssueSheet();
  setTab("board");
  renderAll();
  clearMessage();
  showMessage("تم تسجيل الخروج. اختار مدير أو عامل نضافة تدخل تاني.");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ===== النسخ الاحتياطي =====
function exportBackup() {
  try {
    const json = JSON.stringify(state, null, 2);
    const filename = "house-keeping-" + todayKey() + ".json";
    // جوه تطبيق أندرويد: بنبعت الملف للجسر الأصلي عشان يتحفظ ويشارك كملف حقيقي
    const bridge = window.HouseKeepingAndroid;
    if (bridge && typeof bridge.saveBackup === "function") {
      const bytes = new TextEncoder().encode(json);
      let binary = "";
      for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      bridge.saveBackup(filename, btoa(binary));
      showMessage("جهزت النسخة الاحتياطية — اختار المكان اللي تحفظ فيه.");
      return;
    }
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    showMessage("نزلت نسخة احتياطية. احتفظ بيها بره الموبايل.");
  } catch {
    showMessage("مقدرتش أعمل النسخة الاحتياطية.", true);
  }
}

function importBackup(file) {
  const reader = new FileReader();
  reader.onerror = () => showMessage("مقدرتش أقرا الملف.", true);
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      if (!parsed || (!Array.isArray(parsed.places) && !Array.isArray(parsed.offices))) {
        showMessage("الملف ده مش نسخة من هاوس كيبنك.", true);
        return;
      }
      state = migrateState(parsed);
      saveState();
      renderAll();
      setTab("board");
      showMessage("تم استرجاع النسخة.");
    } catch {
      showMessage("الملف فيه مشكلة ومقدرتش أقراه.", true);
    }
  };
  reader.readAsText(file);
}

// ===== ربط الأحداث =====
function wireEvents() {
  document.getElementById("staffRoleButton").addEventListener("click", () => {
    session = { role: "staff", cleanerId: "", authed: false, placePicked: false };
    saveSession();
    renderGates();
  });

  document.getElementById("managerRoleButton").addEventListener("click", () => {
    session = { role: "manager", cleanerId: "", authed: false, placePicked: false };
    saveSession();
    renderGates();
    window.setTimeout(() => {
      const input = document.getElementById("pinInput");
      if (input && !document.getElementById("pinGate").hidden) {
        input.focus();
      }
    }, 60);
  });

  document.getElementById("pinBackButton").addEventListener("click", () => {
    session = { role: "", cleanerId: "", authed: false, placePicked: false };
    saveSession();
    renderGates();
  });

  document.getElementById("staffGateBackButton").addEventListener("click", () => {
    session = { role: "", cleanerId: "", authed: false, placePicked: false };
    saveSession();
    renderGates();
  });

  document.getElementById("placeGateBackButton").addEventListener("click", () => {
    session = { role: "staff", cleanerId: "", authed: false, placePicked: false };
    saveSession();
    renderGates();
  });

  document.getElementById("placeGateSkipButton").addEventListener("click", () => {
    session.placePicked = true;
    saveSession();
    renderAll();
    setTab("work");
  });

  document.getElementById("pinForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("pinInput");
    const entered = input.value.trim();
    if (entered !== String(state.settings.pin)) {
      input.value = "";
      showMessage("الرقم السري غلط. جرّب تاني.", true);
      return;
    }
    input.value = "";
    session = { role: "manager", cleanerId: "", authed: true, placePicked: true };
    saveSession();
    clearMessage();
    renderAll();
    setTab("board");
  });

  document.querySelectorAll("#mainTabs .tab").forEach((tab) => {
    tab.addEventListener("click", () => setTab(tab.dataset.tab));
  });

  document.getElementById("officeSheetClose").addEventListener("click", closeOfficeSheet);
  document.getElementById("officeSheetBackdrop").addEventListener("click", (event) => {
    if (event.target.id === "officeSheetBackdrop") {
      closeOfficeSheet();
    }
  });

  document.getElementById("issueSheetClose").addEventListener("click", closeIssueSheet);
  document.getElementById("issueSheetBackdrop").addEventListener("click", (event) => {
    if (event.target.id === "issueSheetBackdrop") {
      closeIssueSheet();
    }
  });

  document.getElementById("confirmYes").addEventListener("click", () => resolveConfirm(true));
  document.getElementById("confirmNo").addEventListener("click", () => resolveConfirm(false));
  document.getElementById("confirmCancelX").addEventListener("click", () => resolveConfirm(false));
  document.getElementById("confirmBackdrop").addEventListener("click", (event) => {
    if (event.target.id === "confirmBackdrop") {
      resolveConfirm(false);
    }
  });

  document.getElementById("newIssueButton").addEventListener("click", () => {
    if (!state.places.length) {
      showMessage("ضيف أماكن الأول من الإعدادات.", true);
      return;
    }
    openIssueSheet(null);
  });

  // إضافة مكان (اسم أو أكتر في سطر واحد)
  document.getElementById("placeAddForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("placeNameInput");
    const type = document.getElementById("placeTypeInput").value;
    const buildingId = document.getElementById("placeBuildingInput").value || null;
    const note = document.getElementById("placeNoteInput").value;
    const added = addPlaces(input.value, type, buildingId, note);
    if (added) {
      input.value = "";
      document.getElementById("placeNoteInput").value = "";
      renderAll();
      input.focus();
    }
  });

  document.getElementById("buildingForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("buildingNameInput");
    addBuilding(input.value);
    input.value = "";
    renderAll();
    input.focus();
  });

  document.getElementById("staffAddForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("staffAddInput");
    const added = addCleaners(input.value);
    if (added) {
      input.value = "";
      renderAll();
      input.focus();
    }
  });

  document.getElementById("assignWorkerSelect").addEventListener("change", () => {
    renderAssignSection();
  });

  document.getElementById("assignSaveButton").addEventListener("click", () => {
    const workerId = document.getElementById("assignWorkerSelect").value;
    if (!workerId) {
      showMessage("ضيف عمال الأول.", true);
      return;
    }
    const ids = Object.keys(assignSelection).filter((id) => assignSelection[id]);
    assignMany(workerId, ids);
    renderAll();
  });

  document.getElementById("checklistAddForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("checklistAddInput");
    addChecklistItem(input.value);
    input.value = "";
    renderAll();
  });

  document.getElementById("pinChangeForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("newPinInput");
    const value = input.value.trim();
    if (!/^\d{3,8}$/.test(value)) {
      showMessage("الرقم السري لازم يكون من ٣ لـ ٨ أرقام.", true);
      return;
    }
    state.settings.pin = value;
    saveState();
    input.value = "";
    showMessage("اتغير رقم المدير.");
  });

  document.getElementById("exportButton").addEventListener("click", exportBackup);
  document.getElementById("importButton").addEventListener("click", () => {
    document.getElementById("importFileInput").click();
  });
  document.getElementById("importFileInput").addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    if (file) {
      importBackup(file);
    }
    event.target.value = "";
  });

  document.getElementById("clearDemoButton").addEventListener("click", () => {
    askConfirm("تمسح البيانات التجريبية (الأماكن والمباني والعمال)؟").then((yes) => {
      if (yes) {
        clearDemoData();
        renderAll();
        setTab("settings");
      }
    });
  });

  document.getElementById("headerLogoutButton").addEventListener("click", signOut);
  document.getElementById("logoutButton").addEventListener("click", signOut);
}

// ===== إشعار التحديث =====
function readStoredValue(key) {
  try {
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function writeStoredValue(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function showUpdateBanner(message, buttonLabel, onPress, versionKey) {
  const banner = document.getElementById("updateBanner");
  const text = document.getElementById("updateBannerText");
  const button = document.getElementById("updateBannerButton");
  const close = document.getElementById("updateBannerClose");
  if (!banner || !text || !button || !close) {
    return;
  }
  if (readStoredValue(UPDATE_DISMISSED_STORAGE_KEY) === versionKey) {
    return;
  }
  text.textContent = message;
  button.textContent = buttonLabel;
  button.onclick = onPress;
  close.onclick = () => {
    writeStoredValue(UPDATE_DISMISSED_STORAGE_KEY, versionKey);
    banner.hidden = true;
  };
  banner.hidden = false;
}

function openLatestReleasePage() {
  window.location.href = LATEST_RELEASE_PAGE_URL;
}

function setupWebUpdate() {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  let registration = null;
  let announced = false;
  const hadController = !!navigator.serviceWorker.controller;

  const applyWebUpdate = () => {
    let reloaded = false;
    const reload = () => {
      if (reloaded) {
        return;
      }
      reloaded = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", reload, { once: true });
    if (registration && registration.waiting) {
      registration.waiting.postMessage({ type: "SKIP_WAITING" });
      window.setTimeout(reload, 1500);
      return;
    }
    reload();
  };

  const announce = () => {
    if (announced) {
      return;
    }
    fetch("./sw.js?ts=" + Date.now(), { cache: "no-store" })
      .then((response) => (response.ok ? response.text() : ""))
      .then((text) => {
        const match = /CACHE_NAME\s*=\s*"house-keeping-v(\d+)"/.exec(text);
        const latestVersion = match ? Number(match[1]) : 0;
        if (!latestVersion || latestVersion <= Number(APP_VERSION)) {
          return;
        }
        announced = true;
        showUpdateBanner("فيه نسخة جديدة من هاوس كيبنك. اضغط تحديث عشان تشتغل عليها.", "تحديث", applyWebUpdate, "web:" + latestVersion);
      })
      .catch(() => {});
  };

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) {
      announce();
    }
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .then((registered) => {
        registration = registered;
        registered.addEventListener("updatefound", () => {
          const installing = registered.installing;
          if (!installing) {
            return;
          }
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed") {
              announce();
            }
          });
        });
        announce();
      })
      .catch(() => {});
  });
}

function setupAndroidUpdate() {
  if (!isAndroidApp()) {
    return;
  }
  const ownBuild = Number(ANDROID_BUILD_NUMBER);
  const options = { cache: "no-store" };
  let timeoutId = null;
  if (typeof AbortController === "function") {
    const controller = new AbortController();
    options.signal = controller.signal;
    timeoutId = window.setTimeout(() => controller.abort(), 8000);
  }
  const clearTimer = () => {
    if (timeoutId) {
      window.clearTimeout(timeoutId);
      timeoutId = null;
    }
  };
  fetch(LATEST_RELEASE_API_URL, options)
    .then((response) => {
      clearTimer();
      return response.ok ? response.json() : null;
    })
    .then((release) => {
      const tag = release && release.tag_name ? String(release.tag_name) : "";
      const match = /apk-build-(\d+)/.exec(tag);
      if (!match) {
        return;
      }
      const latestBuild = Number(match[1]);
      if (!Number.isFinite(latestBuild) || latestBuild <= ownBuild) {
        return;
      }
      showUpdateBanner("نزلت نسخة جديدة من تطبيق هاوس كيبنك. نزّلها عشان يوصلك آخر تحديث.", "تحميل النسخة الجديدة", openLatestReleasePage, "android:" + latestBuild);
    })
    .catch(() => clearTimer());
}

// ===== البداية =====
function init() {
  loadState();
  pruneRounds();
  saveState();
  loadSession();
  wireEvents();
  renderAll();
  const inApp = (session.role === "manager" && session.authed) || (session.role === "staff" && session.cleanerId && session.placePicked);
  setTab(inApp && session.role === "staff" ? "work" : "board");
  setupWebUpdate();
  setupAndroidUpdate();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
