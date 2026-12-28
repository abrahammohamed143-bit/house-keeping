"use strict";

// ===== النسخة والتحديث =====
// الرقم ده بيتكتب تلقائيًا وقت بناء الـ APK، وبيستخدم للمقارنة بإشعار التحديث.
const ANDROID_BUILD_NUMBER = "__ANDROID_BUILD_NUMBER__";
// نسخة الملفات اللي شغالة دلوقتي. لازم تتغير مع CACHE_NAME في sw.js ومع ?v= في index.html.
const APP_VERSION = "2";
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

const STATUS_META = {
  idle: { label: "مش مجدول النهارده", cls: "status-idle" },
  dirty: { label: "محتاج نضافة", cls: "status-dirty" },
  cleaning: { label: "بيتنضف", cls: "status-cleaning" },
  ready: { label: "جاهز", cls: "status-ready" },
  inspected: { label: "اتفحص", cls: "status-inspected" },
};

const DAY_NAMES = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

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
let session = { role: "", cleanerId: "", authed: false };
let activeTab = "board";
let boardFilter = "all";
let reportFilter = "today";
let activeOfficeId = null;
let pendingPhoto = "";
let messageTimer = null;

function uid(prefix) {
  return (prefix || "id") + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
}

function todayKey(date) {
  const d = date || new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + day;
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

function emptyState() {
  return {
    v: 1,
    settings: { pin: DEFAULT_PIN, demo: false },
    buildings: [],
    offices: [],
    cleaners: [],
    checklist: DEFAULT_CHECKLIST.map((label) => ({ id: uid("item"), label: label })),
    rounds: {},
    history: [],
    issues: [],
  };
}

function makeOffice(name, buildingId, floor, schedule, cleanerId) {
  return {
    id: uid("office"),
    name: name,
    buildingId: buildingId,
    floor: floor,
    schedule: schedule || { type: "daily", days: [0, 1, 2, 3, 4, 5, 6] },
    cleanerId: cleanerId || null,
  };
}

// بيانات تجريبية: ١٠ مكاتب في مبنى واحد، من غير عمال — العمال بيضيفهم المدير بنفسه.
function buildDemoState() {
  const fresh = emptyState();
  fresh.settings.demo = true;
  const building = { id: uid("bld"), name: "مبنى الإدارة" };
  fresh.buildings = [building];
  fresh.cleaners = [];
  for (let floor = 1; floor <= 2; floor += 1) {
    for (let i = 1; i <= 5; i += 1) {
      const name = "مكتب " + (floor * 100 + i);
      fresh.offices.push(makeOffice(name, building.id, floor, { type: "daily", days: [0, 1, 2, 3, 4, 5, 6] }, null));
    }
  }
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

function loadState() {
  const stored = readJson(STORAGE_KEY, null);
  if (!stored || typeof stored !== "object") {
    state = buildDemoState();
    saveState();
    return;
  }
  state = Object.assign(emptyState(), stored);
  state.settings = Object.assign({ pin: DEFAULT_PIN, demo: false }, stored.settings || {});
  state.buildings = Array.isArray(stored.buildings) ? stored.buildings : [];
  state.offices = Array.isArray(stored.offices) ? stored.offices : [];
  state.cleaners = Array.isArray(stored.cleaners) ? stored.cleaners : [];
  state.checklist = Array.isArray(stored.checklist) && stored.checklist.length ? stored.checklist : emptyState().checklist;
  state.rounds = stored.rounds && typeof stored.rounds === "object" ? stored.rounds : {};
  state.history = Array.isArray(stored.history) ? stored.history : [];
  state.issues = Array.isArray(stored.issues) ? stored.issues : [];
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
    session = { role: stored.role, cleanerId: stored.cleanerId || "", authed: !!stored.authed };
  }
}

function saveSession() {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    /* مش مشكلة، هيسأله تاني */
  }
}

// ===== مساعدات =====
function findOffice(officeId) {
  return state.offices.find((office) => office.id === officeId) || null;
}

function findBuilding(buildingId) {
  return state.buildings.find((building) => building.id === buildingId) || null;
}

function findCleaner(cleanerId) {
  return state.cleaners.find((cleaner) => cleaner.id === cleanerId) || null;
}

function buildingNameOf(office) {
  const building = findBuilding(office.buildingId);
  return building ? building.name : "مبنى محذوف";
}

function cleanerNameOf(cleanerId) {
  const cleaner = findCleaner(cleanerId);
  return cleaner ? cleaner.name : "غير موزّع";
}

function isScheduledOn(office, dateKey) {
  const schedule = office.schedule || { type: "daily", days: [] };
  if (schedule.type === "off") {
    return false;
  }
  if (schedule.type === "daily") {
    return true;
  }
  const day = weekdayOf(dateKey);
  return Array.isArray(schedule.days) && schedule.days.indexOf(day) !== -1;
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

// ===== دورات التنظيف =====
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

function getRound(officeId, dateKey, create) {
  const key = dateKey || todayKey();
  if (!state.rounds[key]) {
    if (!create) {
      return null;
    }
    state.rounds[key] = {};
  }
  let round = state.rounds[key][officeId];
  if (!round && create) {
    const office = findOffice(officeId);
    round = {
      status: office && isScheduledOn(office, key) ? "dirty" : "idle",
      cleanerId: office ? office.cleanerId : null,
      checklist: {},
      startedAt: "",
      finishedAt: "",
    };
    state.rounds[key][officeId] = round;
  }
  return round || null;
}

function officeStatusToday(office) {
  const round = getRound(office.id, todayKey(), true);
  return round ? round.status : "idle";
}

function checklistProgress(round) {
  const items = state.checklist;
  let done = 0;
  items.forEach((item) => {
    if (round && round.checklist && round.checklist[item.id]) {
      done += 1;
    }
  });
  return { done: done, total: items.length };
}

// ===== عمليات على البيانات =====
function canWork(office) {
  if (session.role === "manager") {
    return true;
  }
  if (!office.cleanerId) {
    return true;
  }
  return office.cleanerId === session.cleanerId;
}

function startCleaning(officeId) {
  const office = findOffice(officeId);
  if (!office) {
    return;
  }
  const round = getRound(officeId, todayKey(), true);
  round.status = "cleaning";
  round.startedAt = new Date().toISOString();
  round.finishedAt = "";
  round.checklist = {};
  if (!office.cleanerId && session.role === "staff") {
    office.cleanerId = session.cleanerId;
  }
  round.cleanerId = office.cleanerId || round.cleanerId || null;
  saveState();
  showMessage("بدأت النضافة على " + office.name + ". التشيك ليست اتفضّت.");
}

function toggleChecklistItem(officeId, itemId) {
  const office = findOffice(officeId);
  if (!office) {
    return;
  }
  const round = getRound(officeId, todayKey(), true);
  if (round.status === "idle") {
    round.status = "dirty";
  }
  if (round.status === "dirty") {
    round.status = "cleaning";
    round.startedAt = new Date().toISOString();
    round.checklist = {};
    if (!office.cleanerId && session.role === "staff") {
      office.cleanerId = session.cleanerId;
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

function finishCleaning(officeId) {
  const office = findOffice(officeId);
  if (!office) {
    return;
  }
  const round = getRound(officeId, todayKey(), true);
  const progress = checklistProgress(round);
  round.status = "ready";
  round.finishedAt = new Date().toISOString();
  const cleanerId = office.cleanerId || round.cleanerId || (session.role === "staff" ? session.cleanerId : "");
  const startedAt = round.startedAt || round.finishedAt;
  const minutes = Math.max(1, Math.round((new Date(round.finishedAt) - new Date(startedAt)) / 60000));
  state.history.unshift({
    id: uid("log"),
    officeId: office.id,
    officeName: office.name,
    buildingName: buildingNameOf(office),
    floor: office.floor,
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
  showMessage("تم تسجيل نضافة " + office.name + " (" + progress.done + " من " + progress.total + " بنود).");
}

function inspectOffice(officeId) {
  const office = findOffice(officeId);
  if (!office) {
    return;
  }
  const round = getRound(officeId, todayKey(), true);
  round.status = "inspected";
  const log = state.history.find((entry) => entry.officeId === officeId && entry.date === todayKey());
  if (log) {
    log.inspectedAt = new Date().toISOString();
    log.inspectedBy = session.role === "manager" ? "المدير" : cleanerNameOf(session.cleanerId);
  }
  saveState();
  showMessage("تم فحص " + office.name + " واعتماده.");
}

function reopenOffice(officeId) {
  const office = findOffice(officeId);
  if (!office) {
    return;
  }
  const round = getRound(officeId, todayKey(), true);
  round.status = "dirty";
  round.startedAt = "";
  round.finishedAt = "";
  round.checklist = {};
  saveState();
  showMessage("رجّعت " + office.name + " محتاج نضافة بدورة جديدة.");
}

function assignOffice(officeId, cleanerId) {
  const office = findOffice(officeId);
  if (!office) {
    return;
  }
  office.cleanerId = cleanerId || null;
  const round = getRound(officeId, todayKey(), false);
  if (round) {
    round.cleanerId = office.cleanerId;
  }
  saveState();
  showMessage(cleanerId ? "اتوزّع " + office.name + " على " + cleanerNameOf(cleanerId) : "اتشال التوزيع من " + office.name);
}

function setSchedule(officeId, schedule) {
  const office = findOffice(officeId);
  if (!office) {
    return;
  }
  office.schedule = schedule;
  const round = getRound(officeId, todayKey(), false);
  if (round && round.status === "idle" && isScheduledOn(office, todayKey())) {
    round.status = "dirty";
  }
  saveState();
}

function addIssue(payload) {
  const office = findOffice(payload.officeId);
  if (!office) {
    return false;
  }
  state.issues.unshift({
    id: uid("issue"),
    officeId: office.id,
    officeName: office.name,
    buildingName: buildingNameOf(office),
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
  showMessage("تم تسجيل البلاغ على " + office.name + ".");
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

function addBuilding(name, floors, perFloor, startNumber) {
  const building = { id: uid("bld"), name: name };
  state.buildings.push(building);
  let counter = 0;
  for (let floor = 1; floor <= floors; floor += 1) {
    for (let i = 0; i < perFloor; i += 1) {
      const number = startNumber + (floor - 1) * 100 + counter;
      state.offices.push(makeOffice("مكتب " + number, building.id, floor, { type: "daily", days: [0, 1, 2, 3, 4, 5, 6] }, null));
      counter += 1;
    }
  }
  saveState();
  showMessage("اتضاف " + name + " بعدد " + floors * perFloor + " مكتب.");
}

function addSingleOffice(buildingId, floor, name) {
  if (!findBuilding(buildingId)) {
    return false;
  }
  state.offices.push(makeOffice(name, buildingId, floor, { type: "daily", days: [0, 1, 2, 3, 4, 5, 6] }, null));
  saveState();
  showMessage("اتضاف " + name + ".");
  return true;
}

function removeBuilding(buildingId) {
  const building = findBuilding(buildingId);
  if (!building) {
    return;
  }
  state.offices = state.offices.filter((office) => office.buildingId !== buildingId);
  state.buildings = state.buildings.filter((item) => item.id !== buildingId);
  saveState();
  showMessage("اتمسح " + building.name + " ومكاتبه.");
}

function removeOffice(officeId) {
  state.offices = state.offices.filter((office) => office.id !== officeId);
  saveState();
}

function addCleaner(name) {
  const trimmed = String(name || "").trim();
  if (trimmed.length < 2) {
    showMessage("اكتب اسم صحيح.", true);
    return null;
  }
  const exists = state.cleaners.find((cleaner) => cleaner.name === trimmed);
  if (exists) {
    showMessage("الاسم ده موجود بالفعل.", true);
    return exists;
  }
  const cleaner = { id: uid("cleaner"), name: trimmed };
  state.cleaners.push(cleaner);
  saveState();
  return cleaner;
}

function removeCleaner(cleanerId) {
  state.cleaners = state.cleaners.filter((cleaner) => cleaner.id !== cleanerId);
  state.offices.forEach((office) => {
    if (office.cleanerId === cleanerId) {
      office.cleanerId = null;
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
  state.offices = [];
  state.cleaners = [];
  state.rounds = {};
  state.history = [];
  state.issues = [];
  state.settings.demo = false;
  saveState();
  showMessage("اتمسحت البيانات التجريبية. ابدأ بإضافة المباني والعمال من الإعدادات.");
}

// ===== رسائل الشاشة =====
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
  const appMain = document.getElementById("appMain");

  const inApp =
    (session.role === "manager" && session.authed) || (session.role === "staff" && !!session.cleanerId);
  appMain.hidden = !inApp;
  roleGate.hidden = inApp || !!session.role;
  pinGate.hidden = inApp || session.role !== "manager";
  staffGate.hidden = inApp || session.role !== "staff";

  if (!inApp && session.role === "staff") {
    renderStaffGate();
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
    empty.textContent = "مفيش عمال مسجلين. اكتب اسمك تحت وهيتضاف، والمدير يشوفه في الإعدادات.";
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
    const todayOffices = state.offices.filter(
      (office) => office.cleanerId === cleaner.id && isScheduledOn(office, todayKey())
    ).length;
    countSpan.textContent = todayOffices + " مكتب النهارده";
    button.appendChild(nameSpan);
    button.appendChild(countSpan);
    button.addEventListener("click", () => {
      session = { role: "staff", cleanerId: cleaner.id, authed: true };
      saveSession();
      clearMessage();
      renderAll();
      setTab("work");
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
  const pending = state.offices.filter((office) => {
    if (!isScheduledOn(office, todayKey())) {
      return false;
    }
    const status = officeStatusToday(office);
    return status === "dirty" || status === "cleaning";
  }).length;
  document.getElementById("heroPendingCount").textContent = String(pending);
  const subtitle = document.getElementById("heroSubtitle");
  const buildingCount = state.buildings.length;
  subtitle.textContent = buildingCount
    ? state.offices.length + " مكتب في " + buildingCount + (buildingCount === 1 ? " مبنى" : " مبانٍ")
    : "نضافة مكاتب الميناء";
}

// ===== التابات =====
function setTab(tabName) {
  activeTab = tabName;
  document.querySelectorAll("#mainTabs .tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === tabName);
  });
  const panels = {
    board: "tabBoard",
    work: "tabWork",
    issues: "tabIssues",
    report: "tabReport",
    settings: "tabSettings",
  };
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
  const counts = { all: 0, idle: 0, dirty: 0, cleaning: 0, ready: 0, inspected: 0 };
  state.offices.forEach((office) => {
    const status = officeStatusToday(office);
    counts.all += 1;
    counts[status] = (counts[status] || 0) + 1;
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

function buildOfficeCard(office) {
  const round = getRound(office.id, todayKey(), true);
  const status = round.status;
  const meta = STATUS_META[status] || STATUS_META.idle;
  const card = document.createElement("button");
  card.type = "button";
  card.className = "unit-card " + meta.cls;
  card.dataset.officeId = office.id;

  const name = document.createElement("span");
  name.className = "unit-number";
  name.textContent = office.name;
  card.appendChild(name);

  const statusLine = document.createElement("span");
  statusLine.className = "unit-status";
  statusLine.textContent = meta.label;
  card.appendChild(statusLine);

  const staffLine = document.createElement("span");
  staffLine.className = "unit-staff";
  staffLine.textContent = office.cleanerId ? cleanerNameOf(office.cleanerId) : "مش موزّع";
  card.appendChild(staffLine);

  if (status === "cleaning" || status === "ready" || status === "inspected") {
    const progress = checklistProgress(round);
    const bar = document.createElement("span");
    bar.className = "unit-progress";
    const fill = document.createElement("span");
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    fill.style.width = pct + "%";
    bar.appendChild(fill);
    card.appendChild(bar);
  }

  card.addEventListener("click", () => openOfficeSheet(office.id));
  return card;
}

function renderBoard() {
  renderBoardFilters();
  const content = document.getElementById("boardContent");
  const summary = document.getElementById("boardSummary");
  content.textContent = "";

  const counts = statusCounts();
  const scheduled = state.offices.filter((office) => isScheduledOn(office, todayKey())).length;
  summary.textContent =
    "النهارده في الجدول " + scheduled + " مكتب · فاضل " + (counts.dirty + counts.cleaning) + " · جاهز " + counts.ready + " · اتفحص " + counts.inspected;

  if (!state.offices.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "مفيش مكاتب لسه. افتح الإعدادات وضيف المباني والمكاتب.";
    content.appendChild(empty);
    return;
  }

  const offices = state.offices
    .filter((office) => {
      if (boardFilter === "all") {
        return true;
      }
      return officeStatusToday(office) === boardFilter;
    })
    .slice()
    .sort((a, b) => {
      const buildingA = buildingNameOf(a);
      const buildingB = buildingNameOf(b);
      if (buildingA !== buildingB) {
        return buildingA.localeCompare(buildingB, "ar");
      }
      if (a.floor !== b.floor) {
        return a.floor - b.floor;
      }
      return a.name.localeCompare(b.name, "ar", { numeric: true });
    });

  if (!offices.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "مفيش مكاتب بالحالة دي النهارده.";
    content.appendChild(empty);
    return;
  }

  const showBuilding = state.buildings.length > 1;
  const floorsTotal = new Set(state.offices.map((office) => office.floor)).size;
  const showFloor = floorsTotal > 1;

  let currentGroup = "";
  let grid = null;
  offices.forEach((office) => {
    const buildingName = buildingNameOf(office);
    const groupKey = showBuilding ? buildingName + "|" + office.floor : "floor-" + office.floor;
    if (groupKey !== currentGroup) {
      currentGroup = groupKey;
      const block = document.createElement("div");
      block.className = "floor-block";
      if (showBuilding || showFloor) {
        const title = document.createElement("p");
        title.className = "floor-title";
        title.textContent = showBuilding
          ? buildingName + " · الدور " + office.floor
          : "الدور " + office.floor;
        block.appendChild(title);
      }
      grid = document.createElement("div");
      grid.className = "unit-grid";
      block.appendChild(grid);
      content.appendChild(block);
    }
    grid.appendChild(buildOfficeCard(office));
  });
}

// ===== شغلي =====
function renderWork() {
  const header = document.getElementById("workHeader");
  const content = document.getElementById("workContent");
  content.textContent = "";
  const dateKey = todayKey();
  const mine = state.offices.filter((office) => {
    if (!isScheduledOn(office, dateKey)) {
      return false;
    }
    if (session.role === "manager") {
      return true;
    }
    return office.cleanerId === session.cleanerId || !office.cleanerId;
  });

  const doneCount = mine.filter((office) => {
    const status = officeStatusToday(office);
    return status === "ready" || status === "inspected";
  }).length;

  header.textContent = "";
  const line1 = document.createElement("div");
  line1.textContent =
    (session.role === "manager" ? "شغل النهارده" : "شغلك النهارده") +
    " · " + formatDateShort(dateKey);
  const line2 = document.createElement("div");
  line2.innerHTML =
    "خلصت <strong>" + doneCount + "</strong> من <strong>" + mine.length + "</strong> مكتب";
  header.appendChild(line1);
  header.appendChild(line2);

  if (!mine.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent =
      session.role === "manager"
        ? "مفيش مكاتب مجدولة النهارده. عدّل الجدول من شيت المكتب."
        : "مفيش مكاتب موزّعة عليك النهارده. لو في مكتب محتاج نضافة ومش موزّع هيظهر هنا.";
    content.appendChild(empty);
    return;
  }

  const grid = document.createElement("div");
  grid.className = "unit-grid";
  mine
    .slice()
    .sort((a, b) => {
      const order = { dirty: 0, cleaning: 1, ready: 2, inspected: 3, idle: 4 };
      const diff = (order[officeStatusToday(a)] || 0) - (order[officeStatusToday(b)] || 0);
      if (diff !== 0) {
        return diff;
      }
      return a.name.localeCompare(b.name, "ar", { numeric: true });
    })
    .forEach((office) => grid.appendChild(buildOfficeCard(office)));
  content.appendChild(grid);
}

// ===== البلاغات =====
function issueKindLabel(kind) {
  return kind || "بلاغ";
}

function buildIssueRow(issue, options) {
  const row = document.createElement("div");
  row.className = "report-row";

  const top = document.createElement("div");
  top.className = "report-row-top";
  const title = document.createElement("span");
  title.textContent = issue.officeName + " · " + issueKindLabel(issue.kind);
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
    issue.buildingName +
    " · " +
    formatDateShort(todayKeyFromIso(issue.createdAt)) +
    " " +
    formatTime(issue.createdAt) +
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

function todayKeyFromIso(iso) {
  if (!iso) {
    return todayKey();
  }
  return todayKey(new Date(iso));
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
  const sorted = state.issues
    .slice()
    .sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "open" ? -1 : 1;
      }
      return new Date(b.createdAt) - new Date(a.createdAt);
    });
  sorted.forEach((issue) => {
    list.appendChild(buildIssueRow(issue, { canClose: session.role === "manager" || true }));
  });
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
  const scheduledToday = state.offices.filter((office) => isScheduledOn(office, dateKey));
  const cleanedToday = state.history.filter((entry) => entry.date === dateKey);
  const inspectedToday = cleanedToday.filter((entry) => entry.inspectedAt);
  const remaining = scheduledToday.filter((office) => {
    const status = officeStatusToday(office);
    return status === "dirty" || status === "cleaning";
  }).length;

  const cards = [
    { value: scheduledToday.length, label: "مكاتب في جدول النهارده" },
    { value: cleanedToday.length, label: "خلصت النهارده" },
    { value: inspectedToday.length, label: "اتفحصت النهارده" },
    { value: remaining, label: "لسه محتاجة نضافة" },
  ];
  cards.forEach((card) => {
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
    label.textContent = name === "غير موزّع" ? "مكتب من غير توزيع" : name + " النهارده";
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
        entry.cleanerName +
        " · " +
        formatDateShort(entry.date) +
        " · من " +
        formatTime(entry.startedAt) +
        " لـ " +
        formatTime(entry.finishedAt) +
        " (" +
        entry.minutes +
        " دقيقة)" +
        " · التشيك ليست " +
        entry.done +
        "/" +
        entry.total;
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
  const buildingList = document.getElementById("buildingList");
  buildingList.textContent = "";
  if (!state.buildings.length) {
    const empty = document.createElement("p");
    empty.className = "hint-text";
    empty.textContent = "مفيش مباني. ضيف مبنى تحت الأول.";
    buildingList.appendChild(empty);
  }
  state.buildings.forEach((building) => {
    const offices = state.offices.filter((office) => office.buildingId === building.id);
    const floors = new Set(offices.map((office) => office.floor)).size;
    const row = document.createElement("div");
    row.className = "building-row";
    const top = document.createElement("div");
    top.className = "building-row-top";
    const name = document.createElement("span");
    name.textContent = building.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "مسح المبنى");
    remove.addEventListener("click", () => {
      if (window.confirm("مسح " + building.name + " وكل مكاتبه؟")) {
        removeBuilding(building.id);
        renderAll();
      }
    });
    top.appendChild(name);
    top.appendChild(remove);
    const sub = document.createElement("div");
    sub.className = "building-row-sub";
    sub.textContent = offices.length + " مكتب · " + floors + " دور";
    row.appendChild(top);
    row.appendChild(sub);
    buildingList.appendChild(row);
  });

  const select = document.getElementById("officeBuildingSelect");
  const previous = select.value;
  select.textContent = "";
  state.buildings.forEach((building) => {
    const option = document.createElement("option");
    option.value = building.id;
    option.textContent = building.name;
    select.appendChild(option);
  });
  if (previous) {
    select.value = previous;
  }

  const staffList = document.getElementById("staffManageList");
  staffList.textContent = "";
  if (!state.cleaners.length) {
    const empty = document.createElement("p");
    empty.className = "hint-text";
    empty.textContent = "مفيش عمال. ضيف أسماء عمال النضافة تحت.";
    staffList.appendChild(empty);
  }
  state.cleaners.forEach((cleaner) => {
    const row = document.createElement("div");
    row.className = "manage-row";
    const name = document.createElement("span");
    const assigned = state.offices.filter((office) => office.cleanerId === cleaner.id).length;
    name.textContent = cleaner.name + " · " + assigned + " مكتب";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "مسح العامل");
    remove.addEventListener("click", () => {
      removeCleaner(cleaner.id);
      renderAll();
    });
    row.appendChild(name);
    row.appendChild(remove);
    staffList.appendChild(row);
  });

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

// ===== شيت المكتب =====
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

function openOfficeSheet(officeId) {
  const office = findOffice(officeId);
  if (!office) {
    return;
  }
  activeOfficeId = officeId;
  const round = getRound(officeId, todayKey(), true);
  const body = document.getElementById("officeSheetBody");
  document.getElementById("officeSheetTitle").textContent = office.name;
  body.textContent = "";

  const headRow = document.createElement("div");
  headRow.className = "office-head-row";
  headRow.appendChild(statusPill(round.status));
  const path = document.createElement("span");
  path.className = "office-path";
  path.textContent = buildingNameOf(office) + " · الدور " + office.floor;
  headRow.appendChild(path);
  body.appendChild(headRow);

  const meta = document.createElement("div");
  meta.className = "sheet-meta";
  meta.appendChild(textLine("العامل: " + (office.cleanerId ? cleanerNameOf(office.cleanerId) : "مش موزّع")));
  meta.appendChild(textLine("الجدول: " + scheduleLabel(office.schedule)));
  if (round.startedAt) {
    meta.appendChild(textLine("بدأ: " + formatTime(round.startedAt) + (round.finishedAt ? " · خلص: " + formatTime(round.finishedAt) : "")));
  }
  const lastLog = state.history.find((entry) => entry.officeId === office.id);
  if (lastLog) {
    meta.appendChild(
      textLine("آخر نضافة: " + lastLog.cleanerName + " · " + formatDateShort(lastLog.date) + " " + formatTime(lastLog.finishedAt))
    );
  }
  body.appendChild(meta);

  if (session.role === "manager") {
    body.appendChild(buildAssignSection(office));
    body.appendChild(buildScheduleSection(office));
  }

  body.appendChild(buildChecklistSection(office, round));
  body.appendChild(buildOfficeActions(office, round));

  document.getElementById("officeSheetBackdrop").hidden = false;
  const sheetBody = document.getElementById("officeSheetBody");
  sheetBody.scrollTop = 0;
}

function textLine(text) {
  const line = document.createElement("div");
  line.textContent = text;
  return line;
}

function buildAssignSection(office) {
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
  select.value = office.cleanerId || "";
  const save = document.createElement("button");
  save.type = "button";
  save.className = "primary-button";
  save.textContent = "توزيع";
  save.addEventListener("click", () => {
    assignOffice(office.id, select.value);
    renderAll();
    openOfficeSheet(office.id);
  });
  row.appendChild(select);
  row.appendChild(save);
  wrap.appendChild(row);

  if (!state.cleaners.length) {
    const hint = document.createElement("p");
    hint.className = "hint-text";
    hint.textContent = "مفيش عمال مسجلين. ضيفهم من الإعدادات عشان توزّع المكاتب.";
    wrap.appendChild(hint);
  }
  return wrap;
}

function buildScheduleSection(office) {
  const wrap = document.createElement("div");
  const title = document.createElement("h3");
  title.className = "section-title";
  title.textContent = "جدول النضافة";
  wrap.appendChild(title);

  const schedule = office.schedule || { type: "daily", days: [] };
  const chipsRow = document.createElement("div");
  chipsRow.className = "chips";
  const options = [
    { key: "daily", label: "كل يوم" },
    { key: "days", label: "أيام محددة" },
    { key: "off", label: "مش مجدول" },
  ];
  options.forEach((option) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (schedule.type === option.key ? " active" : "");
    chip.textContent = option.label;
    chip.addEventListener("click", () => {
      const days = option.key === "days" ? (schedule.days && schedule.days.length ? schedule.days : [0, 1, 2, 3, 4]) : [0, 1, 2, 3, 4, 5, 6];
      setSchedule(office.id, { type: option.key, days: days });
      renderAll();
      openOfficeSheet(office.id);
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
        setSchedule(office.id, { type: "days", days: days });
        renderAll();
        openOfficeSheet(office.id);
      });
      daysRow.appendChild(toggle);
    });
    wrap.appendChild(daysRow);
  }
  return wrap;
}

function buildChecklistSection(office, round) {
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

  const editable = canWork(office) && round.status !== "inspected";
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
        toggleChecklistItem(office.id, item.id);
        renderAll();
        openOfficeSheet(office.id);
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
        ? "المكتب اتفحص واعتمد. لو محتاج نضافة تانية اضغط «رجّعه محتاج نضافة»."
        : "المكتب ده موزّع على عامل تاني، فمش هتقدر تعدّل التشيك ليست.";
    wrap.appendChild(hint);
  }
  return wrap;
}

function buildOfficeActions(office, round) {
  const wrap = document.createElement("div");
  wrap.className = "sheet-actions";

  const allowed = canWork(office);
  if (allowed) {
    if (round.status === "dirty" || round.status === "idle") {
      wrap.appendChild(actionButton("ابدأ النضافة", "primary-button", () => {
        startCleaning(office.id);
        renderAll();
        openOfficeSheet(office.id);
      }));
    }
    if (round.status === "cleaning") {
      wrap.appendChild(actionButton("خلصت النضافة", "primary-button", () => {
        finishCleaning(office.id);
        renderAll();
        openOfficeSheet(office.id);
      }));
    }
    if (session.role === "manager" && round.status === "ready") {
      wrap.appendChild(actionButton("اتفحص واعتمد", "primary-button", () => {
        inspectOffice(office.id);
        renderAll();
        openOfficeSheet(office.id);
      }));
    }
    if (round.status === "ready" || round.status === "inspected" || round.status === "cleaning") {
      wrap.appendChild(actionButton("رجّعه محتاج نضافة", "ghost-button", () => {
        reopenOffice(office.id);
        renderAll();
        openOfficeSheet(office.id);
      }));
    }
  }

  wrap.appendChild(actionButton("بلاغ على المكتب", "secondary-button", () => {
    closeOfficeSheet();
    openIssueSheet(office.id);
  }));

  if (session.role === "manager") {
    wrap.appendChild(actionButton("مسح المكتب", "ghost-button danger", () => {
      if (window.confirm("مسح " + office.name + " نهائي؟")) {
        removeOffice(office.id);
        closeOfficeSheet();
        renderAll();
      }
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

function openIssueSheet(officeId) {
  const body = document.getElementById("issueSheetBody");
  body.textContent = "";
  pendingPhoto = "";

  const form = document.createElement("form");
  form.className = "form";

  const officeLabel = document.createElement("label");
  officeLabel.className = "field";
  const officeSpan = document.createElement("span");
  officeSpan.textContent = "المكتب";
  const officeSelect = document.createElement("select");
  officeSelect.className = "text-input";
  state.offices
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, "ar", { numeric: true }))
    .forEach((office) => {
      const option = document.createElement("option");
      option.value = office.id;
      option.textContent = office.name + " · " + buildingNameOf(office);
      officeSelect.appendChild(option);
    });
  if (officeId) {
    officeSelect.value = officeId;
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
      .catch(() => {
        showMessage("مقدرتش أقرا الصورة دي. جرّب صورة تانية.", true);
      });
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

  if (!state.offices.length) {
    const hint = document.createElement("p");
    hint.className = "hint-text";
    hint.textContent = "لازم تضيف مكاتب الأول من الإعدادات.";
    body.appendChild(hint);
  }
  body.appendChild(form);
  document.getElementById("issueSheetBackdrop").hidden = false;
}

// تصغير الصورة قبل الحفظ عشان متاكلش مساحة الموبايل.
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

// ===== النسخ الاحتياطي =====
function exportBackup() {
  try {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "house-keeping-" + todayKey() + ".json";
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
      if (!parsed || !Array.isArray(parsed.buildings) || !Array.isArray(parsed.offices)) {
        showMessage("الملف ده مش نسخة من هاوس كيبنك.", true);
        return;
      }
      state = Object.assign(emptyState(), parsed);
      state.settings = Object.assign({ pin: DEFAULT_PIN, demo: false }, parsed.settings || {});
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

// تسجيل الخروج: بيرجّعك لشاشة الدخول، ومش بيمسح أي بيانات أو دورات شغالة.
function signOut() {
  session = { role: "", cleanerId: "", authed: false };
  saveSession();
  closeOfficeSheet();
  closeIssueSheet();
  setTab("board");
  renderAll();
  clearMessage();
  showMessage("تم تسجيل الخروج. اختار مدير أو عامل نضافة تدخل تاني.");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ===== ربط الأحداث =====
function wireEvents() {
  document.getElementById("staffRoleButton").addEventListener("click", () => {
    session = { role: "staff", cleanerId: "", authed: false };
    saveSession();
    renderGates();
  });

  document.getElementById("managerRoleButton").addEventListener("click", () => {
    session = { role: "manager", cleanerId: "", authed: false };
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
    session = { role: "", cleanerId: "", authed: false };
    saveSession();
    renderGates();
  });

  document.getElementById("staffGateBackButton").addEventListener("click", () => {
    session = { role: "", cleanerId: "", authed: false };
    saveSession();
    renderGates();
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
    session = { role: "manager", cleanerId: "", authed: true };
    saveSession();
    clearMessage();
    renderAll();
    setTab("board");
  });

  document.getElementById("staffAddForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("staffAddInput");
    const cleaner = addCleaner(input.value);
    if (cleaner) {
      input.value = "";
      session = { role: "staff", cleanerId: cleaner.id, authed: true };
      saveSession();
      renderAll();
      setTab("work");
    }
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

  document.getElementById("newIssueButton").addEventListener("click", () => {
    if (!state.offices.length) {
      showMessage("ضيف مكاتب الأول من الإعدادات.", true);
      return;
    }
    openIssueSheet(null);
  });

  document.getElementById("buildingForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = document.getElementById("buildingNameInput").value.trim();
    const floors = Math.max(1, Math.min(40, Number(document.getElementById("buildingFloorsInput").value) || 1));
    const perFloor = Math.max(1, Math.min(60, Number(document.getElementById("buildingOfficesInput").value) || 1));
    const start = Math.max(1, Math.min(999, Number(document.getElementById("buildingStartInput").value) || 1));
    if (name.length < 2) {
      showMessage("اكتب اسم المبنى.", true);
      return;
    }
    addBuilding(name, floors, perFloor, start);
    document.getElementById("buildingNameInput").value = "";
    renderAll();
  });

  document.getElementById("officeForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const buildingId = document.getElementById("officeBuildingSelect").value;
    const floor = Math.max(0, Math.min(40, Number(document.getElementById("officeFloorInput").value) || 1));
    const name = document.getElementById("officeNameInput").value.trim();
    if (name.length < 1) {
      showMessage("اكتب اسم المكتب.", true);
      return;
    }
    if (!buildingId) {
      showMessage("ضيف مبنى الأول.", true);
      return;
    }
    if (addSingleOffice(buildingId, floor, name)) {
      document.getElementById("officeNameInput").value = "";
      renderAll();
    }
  });

  document.getElementById("staffManageForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("staffManageInput");
    if (addCleaner(input.value)) {
      input.value = "";
      renderAll();
    }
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
    if (window.confirm("مسح البيانات التجريبية (المباني والمكاتب والعمال)؟")) {
      clearDemoData();
      renderAll();
      setTab("settings");
    }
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
  let hadController = !!navigator.serviceWorker.controller;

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
        showUpdateBanner(
          "فيه نسخة جديدة من هاوس كيبنك. اضغط تحديث عشان تشتغل عليها.",
          "تحديث",
          applyWebUpdate,
          "web:" + latestVersion
        );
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

// تطبيق أندرويد: بنقارن رقم البناء بآخر نسخة منشورة على GitHub.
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
      showUpdateBanner(
        "نزلت نسخة جديدة من تطبيق هاوس كيبنك. نزّلها عشان يوصلك آخر تحديث.",
        "تحميل النسخة الجديدة",
        openLatestReleasePage,
        "android:" + latestBuild
      );
    })
    .catch(() => {
      clearTimer();
    });
}

// ===== البداية =====
function init() {
  loadState();
  pruneRounds();
  saveState();
  loadSession();
  wireEvents();
  renderAll();
  setTab(session.role === "staff" ? "work" : "board");
  setupWebUpdate();
  setupAndroidUpdate();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
