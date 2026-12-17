let db = null;
let unsubscribeRecords = null;
let unsubscribeUsers = null;
let unsubscribeLogs = null;

let state = {
  users: [],
  records: [],
  logs: [],
  config: {
    firebaseConfig: null,
    driveFolderUrl: DEFAULT_DRIVE_FOLDER_URL,
    gasUrl: '',
    zaloWebhook: ''
  },
  currentUser: null,
  quickFilter: 'all',
  viewMode: 'table',
  activeDetailId: null
};

// Parse linh hoạt cả JSON chuẩn lẫn đoạn code JS firebaseConfig copy từ Firebase Console
function parseFirebaseConfigInput(rawText) {
  if (!rawText) return null;
  if (typeof rawText === 'object') return rawText;
  let str = String(rawText).trim();
  if (!str) return null;
  try {
    return JSON.parse(str);
  } catch (e) {
    const match = str.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      const jsonLike = match[0]
        .replace(/(['"])?([a-zA-Z0-9_]+)(['"])?\s*:/g, '"$2":')
        .replace(/'/g, '"')
        .replace(/,\s*}/g, '}');
      return JSON.parse(jsonLike);
    } catch (err2) {
      return null;
    }
  }
}

// Đọc tham số ?fb=...&gas=...&drive=... khi mở link chia sẻ trên Điện thoại
function applyUrlConfigParams() {
  try {
    const params = new URLSearchParams(window.location.search);
    let changed = false;
    const fbParam = params.get('fb');
    const gasParam = params.get('gas');
    const driveParam = params.get('drive');
    const zaloParam = params.get('zalo');

    if (fbParam) {
      const parsed = JSON.parse(decodeURIComponent(fbParam));
      if (parsed && parsed.projectId) {
        state.config.firebaseConfig = parsed;
        changed = true;
      }
    }
    if (gasParam) { state.config.gasUrl = decodeURIComponent(gasParam); changed = true; }
    if (driveParam) { state.config.driveFolderUrl = decodeURIComponent(driveParam); changed = true; }
    if (zaloParam) { state.config.zaloWebhook = decodeURIComponent(zaloParam); changed = true; }

    if (changed) {
      localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(state.config));
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  } catch (e) {
    console.warn('URL config parse error:', e);
  }
}

function normalizePhone(rawPhone) {
  if (rawPhone === null || rawPhone === undefined) return '';
  let str = String(rawPhone).trim();
  if (/^[1-9]\d{8,9}$/.test(str)) str = '0' + str;
  return str;
}

function normalizeIsoDate(rawVal) {
  if (!rawVal) return offsetDateStr(7);
  const str = String(rawVal).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
  }
  return offsetDateStr(7);
}

function sanitizeRecord(r) {
  return {
    ...r,
    phone: normalizePhone(r.phone),
    receiveDate: normalizeIsoDate(r.receiveDate),
    dueDate: normalizeIsoDate(r.dueDate),
    expenses: Array.isArray(r.expenses) ? r.expenses : [],
    notes: Array.isArray(r.notes) ? r.notes : [],
    history: Array.isArray(r.history) ? r.history : []
  };
}

function loadAllState() {
  try {
    const savedConfig = JSON.parse(localStorage.getItem(STORAGE_KEYS.CONFIG));
    if (savedConfig) {
      state.config = { ...state.config, ...savedConfig, driveFolderUrl: savedConfig.driveFolderUrl || DEFAULT_DRIVE_FOLDER_URL };
    }
    applyUrlConfigParams();

    const savedUsers = JSON.parse(localStorage.getItem(STORAGE_KEYS.USERS));
    state.users = (Array.isArray(savedUsers) && savedUsers.length > 0) ? savedUsers : DEFAULT_USERS;

    const savedRecords = JSON.parse(localStorage.getItem(STORAGE_KEYS.RECORDS));
    const rawList = (Array.isArray(savedRecords) && savedRecords.length > 0) ? savedRecords : getSeedRecords();
    state.records = rawList.map(sanitizeRecord);

    const savedLogs = JSON.parse(localStorage.getItem(STORAGE_KEYS.LOGS));
    state.logs = Array.isArray(savedLogs) ? savedLogs : [];

    const savedSession = JSON.parse(localStorage.getItem(STORAGE_KEYS.SESSION));
    if (savedSession && savedSession.username) {
      const found = state.users.find(u => u.username === savedSession.username);
      if (found) state.currentUser = found;
    }
  } catch (e) {
    state.users = DEFAULT_USERS;
    state.records = getSeedRecords();
  }
}

function saveLocalCache() {
  localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(state.users));
  localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(state.records));
  localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(state.logs));
  localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(state.config));
}

// =========================================================================
// FIREBASE FIRESTORE REALTIME ENGINE (TỪNG HỒ SƠ LÀ 1 DOCUMENT ĐỘC LẬP)
// =========================================================================
function updateSyncIndicator(mode, label) {
  const btn = document.getElementById('sync-status-btn');
  const dot = document.getElementById('sync-dot');
  const txt = document.getElementById('sync-status-text');
  if (!btn || !dot || !txt) return;

  txt.textContent = label;
  if (mode === 'synced') {
    btn.className = 'text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 font-semibold flex items-center gap-1.5 cursor-pointer';
    dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
  } else if (mode === 'syncing') {
    btn.className = 'text-[11px] px-2.5 py-0.5 rounded-full bg-sky-500/20 text-sky-200 border border-sky-400/40 font-semibold flex items-center gap-1.5 cursor-pointer';
    dot.className = 'w-2 h-2 rounded-full bg-sky-400 animate-ping';
  } else if (mode === 'error') {
    btn.className = 'text-[11px] px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-200 border border-rose-400/40 font-semibold flex items-center gap-1.5 cursor-pointer';
    dot.className = 'w-2 h-2 rounded-full bg-rose-400';
  } else {
    btn.className = 'text-[11px] px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/40 font-semibold flex items-center gap-1.5 cursor-pointer';
    dot.className = 'w-2 h-2 rounded-full bg-amber-400';
  }
}

function initFirebaseRealtime() {
  if (unsubscribeRecords) { unsubscribeRecords(); unsubscribeRecords = null; }
  if (unsubscribeUsers) { unsubscribeUsers(); unsubscribeUsers = null; }
  if (unsubscribeLogs) { unsubscribeLogs(); unsubscribeLogs = null; }

  const cfg = state.config.firebaseConfig;
  if (!cfg || !cfg.projectId || typeof firebase === 'undefined') {
    db = null;
    updateSyncIndicator('off', 'Chưa bật Firebase Cloud');
    return;
  }

  try {
    updateSyncIndicator('syncing', 'Đang kết nối Firebase...');
    const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(cfg);
    db = firebase.firestore(app);

    // 1. Lắng nghe Realtime danh sách hồ sơ (geotask_records)
    unsubscribeRecords = db.collection('geotask_records').onSnapshot(snapshot => {
      if (!snapshot.empty) {
        const list = [];
        snapshot.forEach(doc => list.push(sanitizeRecord(doc.data())));
        state.records = list;
        saveLocalCache();
        populateSelectOptions();
        renderRecords();
        if (state.activeDetailId) {
          const activeRec = state.records.find(r => r.id === state.activeDetailId);
          if (activeRec) openDetailModal(state.activeDetailId);
        }
      }
      const now = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      updateSyncIndicator('synced', `Firebase Live (${now})`);
    }, err => {
      console.error('Firestore records error:', err);
      updateSyncIndicator('error', 'Lỗi quyền Firebase Rules');
    });

    // 2. Lắng nghe Realtime danh sách tài khoản (geotask_users)
    unsubscribeUsers = db.collection('geotask_users').onSnapshot(snapshot => {
      if (!snapshot.empty) {
        const uList = [];
        snapshot.forEach(doc => uList.push(doc.data()));
        state.users = uList;
        saveLocalCache();
        populateSelectOptions();
        renderUsersList();
        renderQuickLoginButtons();
      }
    });

    // 3. Lắng nghe Realtime nhật ký (geotask_logs)
    unsubscribeLogs = db.collection('geotask_logs').orderBy('ts', 'desc').limit(100).onSnapshot(snapshot => {
      if (!snapshot.empty) {
        const lList = [];
        snapshot.forEach(doc => lList.push(doc.data()));
        state.logs = lList;
        saveLocalCache();
        renderSystemLogs();
      }
    });
  } catch (err) {
    console.error('Firebase init error:', err);
    db = null;
    updateSyncIndicator('error', 'Sai cấu hình Firebase');
  }
}

// Lưu riêng lẻ 1 hồ sơ lên Firestore (không đụng tới các hồ sơ khác)
async function upsertRecordToCloud(rec) {
  saveLocalCache();
  if (!db || !rec) return;
  try {
    await db.collection('geotask_records').doc(rec.id).set(sanitizeRecord(rec), { merge: true });
  } catch (err) {
    console.error('Firestore write error:', err);
    showToast('Lỗi đồng bộ hồ sơ lên Firebase!');
  }
}

async function deleteRecordFromCloud(recId) {
  saveLocalCache();
  if (!db || !recId) return;
  try {
    await db.collection('geotask_records').doc(recId).delete();
  } catch (err) {
    console.error('Firestore delete error:', err);
  }
}

async function pushAllLocalToFirebase() {
  if (!db) {
    showToast('Vui lòng dán cấu hình Firebase và bấm Lưu cấu hình trước!');
    return;
  }
  updateSyncIndicator('syncing', 'Đang đẩy dữ liệu lên Firebase...');
  const batch = db.batch();
  state.records.forEach(r => {
    const ref = db.collection('geotask_records').doc(r.id);
    batch.set(ref, sanitizeRecord(r));
  });
  state.users.forEach(u => {
    const ref = db.collection('geotask_users').doc(u.username);
    batch.set(ref, u);
  });
  await batch.commit();
  showToast(`Đã đẩy toàn bộ ${state.records.length} hồ sơ & tài khoản lên Firebase!`);
}

function manualSyncNow(notify = true) {
  if (!db) {
    switchMainTab('cloud');
    if (notify) showToast('Hãy dán cấu hình Firebase Firestore để bật đồng bộ tức thì!');
    return;
  }
  initFirebaseRealtime();
  if (notify) showToast('Đang kết nối luồng dữ liệu Realtime từ Firebase!');
}

function pushSystemLog(text) {
  const entry = {
    ts: Date.now(),
    time: new Date().toLocaleString('vi-VN'),
    user: state.currentUser ? state.currentUser.fullName : 'Hệ thống',
    text
  };
  state.logs.unshift(entry);
  if (state.logs.length > 150) state.logs.length = 150;
  saveLocalCache();
  if (db) {
    db.collection('geotask_logs').doc('log-' + entry.ts + '-' + Math.floor(Math.random() * 999)).set(entry).catch(() => {});
  }
}

// =========================================================================
// GIAO DIỆN & NGHIỆP VỤ (GIỮ NGUYÊN 100% TÍNH NĂNG ĐÃ CÓ)
// =========================================================================
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!document.getElementById('detail-modal').classList.contains('hidden')) closeDetailModal();
    if (!document.getElementById('record-modal').classList.contains('hidden')) closeRecordModal();
    if (!document.getElementById('user-modal').classList.contains('hidden')) document.getElementById('user-modal').classList.add('hidden');
  }
});

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.add('hidden'), 3400);
}

function isAdminUser() { return state.currentUser && state.currentUser.role === 'admin'; }
function isRecordCompleted(rec) { return rec.stage === WORKFLOW_STAGES[4]; }
function hasPinnedNotes(rec) { return Array.isArray(rec.notes) && rec.notes.some(n => n.pinned); }
function getTotalExpense(rec) { return (rec.expenses || []).reduce((sum, item) => sum + (Number(item.amount) || 0), 0); }

function renderQuickLoginButtons() {
  const box = document.getElementById('quick-login-buttons');
  if (!box) return;
  box.innerHTML = state.users.map(u => `
    <button type="button" onclick="quickLogin('${u.username}')" class="text-left p-2 rounded-lg border border-slate-200 hover:border-teal-600 hover:bg-teal-50/60 transition cursor-pointer">
      <div class="text-xs font-bold text-slate-800 truncate">${u.fullName}</div>
      <div class="text-[10px] text-slate-500">${ROLE_LABELS[u.role] || u.role}</div>
    </button>
  `).join('');
}

function quickLogin(username) {
  const user = state.users.find(u => u.username === username);
  if (!user) return;
  document.getElementById('login-username').value = user.username;
  document.getElementById('login-password').value = user.password;
  completeLogin(user);
}

function completeLogin(user) {
  state.currentUser = user;
  localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify({ username: user.username }));
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  document.getElementById('current-user-name').textContent = user.fullName;
  document.getElementById('current-user-role').textContent = ROLE_LABELS[user.role] || user.role;

  document.querySelectorAll('.admin-only').forEach(el => el.classList.toggle('hidden', user.role !== 'admin'));
  document.querySelectorAll('.finance-col').forEach(el => el.classList.toggle('hidden', user.role === 'ctv'));

  populateSelectOptions();
  loadCloudConfigToInputs();
  renderRecords();
  renderCompletedRecords();
  renderUsersList();
  renderSystemLogs();
  initFirebaseRealtime();
  if (window.lucide) lucide.createIcons();
}

function logout() {
  state.currentUser = null;
  if (unsubscribeRecords) unsubscribeRecords();
  localStorage.removeItem(STORAGE_KEYS.SESSION);
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
}

document.getElementById('login-form').addEventListener('submit', function(e) {
  e.preventDefault();
  const uname = document.getElementById('login-username').value.trim().toLowerCase();
  const pwd = document.getElementById('login-password').value;
  const errBox = document.getElementById('login-error');
  const found = state.users.find(u => u.username.toLowerCase() === uname && u.password === pwd);
  if (!found) {
    errBox.textContent = 'Sai tên đăng nhập hoặc mật khẩu. Mật khẩu mặc định là 123456.';
    errBox.classList.remove('hidden');
    return;
  }
  errBox.classList.add('hidden');
  completeLogin(found);
});

function getDeadlineMeta(rec) {
  if (isRecordCompleted(rec)) {
    return { status: 'completed', diff: 999, label: 'Đã trả kết quả', badgeClass: 'bg-emerald-100 text-emerald-800 border border-emerald-200', rowClass: 'bg-emerald-50/40 border-l-4 border-emerald-500', cardClass: 'record-card-green' };
  }
  const isoDue = normalizeIsoDate(rec.dueDate);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(isoDue + 'T00:00:00');
  const diff = Math.round((due - today) / (1000 * 60 * 60 * 24));
  const pinned = hasPinnedNotes(rec);

  if (diff < 0) return { status: 'overdue', diff, label: `Quá hạn ${Math.abs(diff)} ngày`, badgeClass: 'bg-rose-600 text-white font-bold', rowClass: 'record-row-red', cardClass: 'record-card-red' };
  if (diff === 0) return { status: 'due_soon', diff: 0, label: 'Hạn hôm nay!', badgeClass: 'bg-amber-500 text-white font-bold', rowClass: 'record-row-yellow', cardClass: 'record-card-yellow' };
  if (diff <= 3) return { status: 'due_soon', diff, label: `Còn ${diff} ngày`, badgeClass: 'bg-amber-400 text-slate-950 font-bold', rowClass: 'record-row-yellow', cardClass: 'record-card-yellow' };
  return { status: 'green', diff, label: `Còn ${diff} ngày`, badgeClass: 'bg-emerald-600 text-white font-semibold', rowClass: pinned ? 'record-row-yellow' : 'record-row-green', cardClass: pinned ? 'record-card-yellow' : 'record-card-green' };
}

function getVisibleRecords() {
  if (!state.currentUser) return [];
  if (state.currentUser.role === 'ctv') {
    return state.records.filter(r =>
      (r.ctv && r.ctv.toLowerCase().includes(state.currentUser.fullName.toLowerCase())) ||
      r.assignee === state.currentUser.username
    );
  }
  return state.records;
}

function setQuickFilter(filterKey) {
  state.quickFilter = filterKey;
  document.querySelectorAll('.kpi-card').forEach(btn => btn.classList.remove('border-2', 'border-teal-600'));
  const activeKey = filterKey === 'urgent' ? 'overdue' : filterKey;
  const activeBtn = document.getElementById('kpi-' + activeKey);
  if (activeBtn) activeBtn.classList.add('border-2', 'border-teal-600');
  renderRecords();
}

function switchViewMode(mode) {
  state.viewMode = mode;
  document.getElementById('btn-view-table').className = mode === 'table' ? 'px-3 py-2 bg-slate-800 text-white cursor-pointer' : 'px-3 py-2 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer';
  document.getElementById('btn-view-timeline').className = mode === 'timeline' ? 'px-3 py-2 bg-slate-800 text-white cursor-pointer' : 'px-3 py-2 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer';
  document.getElementById('view-table-container').classList.toggle('hidden', mode !== 'table');
  document.getElementById('view-timeline-container').classList.toggle('hidden', mode !== 'timeline');
  renderRecords();
}

function renderRecords() {
  const allVisible = getVisibleRecords();
  const activeRecords = allVisible.filter(r => !isRecordCompleted(r));
  const completedRecords = allVisible.filter(r => isRecordCompleted(r));

  let cOverdue = 0, cDueSoon = 0, cGreen = 0, cPinned = 0;
  activeRecords.forEach(r => {
    if (hasPinnedNotes(r)) cPinned++;
    const meta = getDeadlineMeta(r);
    if (meta.status === 'overdue') cOverdue++;
    else if (meta.status === 'due_soon') cDueSoon++;
    else cGreen++;
  });

  document.getElementById('nav-active-count').textContent = activeRecords.length;
  document.getElementById('nav-completed-count').textContent = completedRecords.length;
  document.getElementById('stat-total').textContent = activeRecords.length;
  document.getElementById('stat-green').textContent = cGreen;
  document.getElementById('stat-due-soon').textContent = cDueSoon;
  document.getElementById('stat-overdue').textContent = cOverdue;
  document.getElementById('stat-pinned').textContent = cPinned;
  document.getElementById('stat-pinned-top').textContent = cPinned;
  document.getElementById('stat-completed').textContent = completedRecords.length;

  const banner = document.getElementById('urgent-banner');
  if (cOverdue > 0 || cDueSoon > 0) {
    banner.classList.remove('hidden');
    document.getElementById('urgent-banner-desc').textContent = `Hiện có ${cOverdue} hồ sơ quá hạn (Đỏ) và ${cDueSoon} hồ sơ sắp đến hạn dưới 3 ngày (Vàng).`;
  } else {
    banner.classList.add('hidden');
  }

  const q = document.getElementById('search-input').value.trim().toLowerCase();
  const fAssignee = document.getElementById('filter-assignee').value;
  const fType = document.getElementById('filter-type').value;

  const filtered = activeRecords.filter(r => {
    const meta = getDeadlineMeta(r);
    if (state.quickFilter === 'pinned' && !hasPinnedNotes(r)) return false;
    if (state.quickFilter === 'overdue' && meta.status !== 'overdue') return false;
    if (state.quickFilter === 'due_soon' && meta.status !== 'due_soon') return false;
    if (state.quickFilter === 'green' && meta.status !== 'green') return false;
    if (state.quickFilter === 'urgent' && meta.status !== 'overdue' && meta.status !== 'due_soon') return false;
    if (fAssignee && r.assignee !== fAssignee) return false;
    if (fType && r.type !== fType) return false;
    if (q) {
      const hay = `${r.code} ${r.owner} ${normalizePhone(r.phone)} ${r.address} ${r.sheetNo || ''} ${r.parcelNo || ''} ${r.type}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => {
    const pinDiff = (hasPinnedNotes(b) ? 1 : 0) - (hasPinnedNotes(a) ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    return getDeadlineMeta(a).diff - getDeadlineMeta(b).diff;
  });

  const tbody = document.getElementById('records-tbody');
  const empty = document.getElementById('empty-state');
  const isCtv = state.currentUser && state.currentUser.role === 'ctv';
  const canDelete = isAdminUser();

  if (filtered.length === 0) {
    tbody.innerHTML = '';
    empty.classList.remove('hidden');
  } else {
    empty.classList.add('hidden');
    tbody.innerHTML = filtered.map(r => {
      const meta = getDeadlineMeta(r);
      const staffObj = state.users.find(u => u.username === r.assignee);
      const staffName = staffObj ? staffObj.fullName : r.assignee;
      const pinnedNotes = (r.notes || []).filter(n => n.pinned);
      const isPinnedRecord = pinnedNotes.length > 0;
      const displayNote = pinnedNotes[0] || (r.notes || [])[0];
      const totalRev = Number(r.totalFee) || 0;
      const totalExp = getTotalExpense(r);
      const netProfit = totalRev - totalExp;
      const driveUrl = (r.drive && r.drive.url) ? r.drive.url : DEFAULT_DRIVE_FOLDER_URL;
      const docCount = (r.drive && r.drive.files) ? r.drive.files.length : 0;

      return `
        <tr onclick="openDetailModal('${r.id}')" class="cursor-pointer transition ${meta.rowClass}">
          <td class="py-3 px-3.5 align-top">
            <div class="flex flex-wrap items-center gap-1.5">
              ${isPinnedRecord ? `<span class="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500 text-white">📌 NỔI BẬT</span>` : ''}
              <span class="font-mono font-bold text-teal-900">${r.code}</span>
              <a href="${driveUrl}" target="_blank" onclick="event.stopPropagation()" class="text-[11px] px-1.5 py-0.2 rounded bg-white/80 hover:bg-teal-100 text-teal-800 border border-teal-300 font-semibold">📁 Drive</a>
              ${docCount > 0 ? `<span class="text-[10px] px-1.5 py-0.2 rounded bg-white/80 text-teal-800 border border-teal-300 font-semibold">${docCount} file</span>` : ''}
            </div>
            <div class="font-semibold text-slate-800 mt-0.5">${r.type}</div>
            ${displayNote ? `<div class="mt-1 inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded ${displayNote.pinned ? 'bg-amber-200 text-amber-950 border border-amber-400 font-semibold' : 'bg-white/80 text-slate-700 border border-slate-300'} max-w-[240px] truncate">📌 ${displayNote.text}</div>` : ''}
          </td>
          <td class="py-3 px-3.5 align-top">
            <div class="font-bold text-slate-900">${r.owner}</div>
            <div class="text-[11px] text-slate-700 font-mono">${normalizePhone(r.phone) || '---'} • <span class="font-sans">DT: ${r.area || '0'} m²</span></div>
            <div class="text-[11px] text-slate-600">${r.address}</div>
          </td>
          <td class="py-3 px-3.5 align-top text-center"><span class="inline-block font-mono font-bold px-2 py-0.5 rounded bg-white/80 border border-slate-300">${r.sheetNo || '---'}</span></td>
          <td class="py-3 px-3.5 align-top text-center"><span class="inline-block font-mono font-bold px-2 py-0.5 rounded bg-white/90 text-teal-900 border border-teal-300">${r.parcelNo || '---'}</span></td>
          <td class="py-3 px-3.5 align-top">
            <span class="inline-block px-2 py-0.5 rounded-md text-[11px] ${meta.badgeClass}">${meta.label}</span>
            <div class="text-[11px] text-slate-700 mt-1">Hạn: <b>${formatDateVN(r.dueDate)}</b></div>
          </td>
          <td class="py-3 px-3.5 align-top">
            <div class="font-semibold text-slate-800">${r.stage}</div>
            <div class="text-[11px] text-slate-600 mt-0.5">PT: ${staffName}${r.ctv ? ` • CTV: ${r.ctv}` : ''}</div>
          </td>
          <td class="py-3 px-3.5 align-top ${isCtv ? 'hidden' : ''}">
            <div class="font-bold text-slate-900">Thu: ${formatMoney(totalRev)}</div>
            <div class="text-[11px] text-rose-700">Chi: ${formatMoney(totalExp)}</div>
            <div class="text-[11px] font-bold ${netProfit >= 0 ? 'text-emerald-800' : 'text-rose-800'}">Lãi: ${formatMoney(netProfit)}</div>
          </td>
          <td class="py-3 px-3.5 align-top text-right whitespace-nowrap" onclick="event.stopPropagation()">
            <div class="inline-flex items-center gap-1.5">
              <button onclick="quickExtendRecord('${r.id}', 3)" class="px-2.5 py-1.5 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold rounded-lg cursor-pointer">+3d</button>
              <button onclick="copyZaloSingle('${r.id}')" class="px-2.5 py-1.5 bg-white hover:bg-sky-100 text-sky-800 border border-sky-300 font-semibold rounded-lg cursor-pointer">Zalo</button>
              ${canDelete ? `<button onclick="deleteRecordById('${r.id}')" class="px-2.5 py-1.5 bg-white hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-300 font-semibold rounded-lg transition cursor-pointer">Xóa</button>` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  renderTimelineView(filtered);
  renderCompletedRecords();
}

function renderCompletedRecords() {
  const tbody = document.getElementById('completed-tbody');
  const empty = document.getElementById('completed-empty-state');
  const totalEl = document.getElementById('completed-tab-total');
  if (!tbody) return;

  const allCompleted = getVisibleRecords().filter(r => isRecordCompleted(r));
  if (totalEl) totalEl.textContent = allCompleted.length;

  const qInput = document.getElementById('completed-search-input');
  const q = qInput ? qInput.value.trim().toLowerCase() : '';
  const filtered = allCompleted.filter(r => !q || `${r.code} ${r.owner} ${normalizePhone(r.phone)} ${r.address} ${r.sheetNo || ''} ${r.parcelNo || ''} ${r.type}`.toLowerCase().includes(q));

  const isCtv = state.currentUser && state.currentUser.role === 'ctv';
  const canDelete = isAdminUser();

  if (filtered.length === 0) {
    tbody.innerHTML = '';
    if (empty) empty.classList.remove('hidden');
    return;
  }
  if (empty) empty.classList.add('hidden');
  tbody.innerHTML = filtered.map(r => {
    const staffObj = state.users.find(u => u.username === r.assignee);
    const staffName = staffObj ? staffObj.fullName : r.assignee;
    const totalRev = Number(r.totalFee) || 0;
    const totalExp = getTotalExpense(r);
    const netProfit = totalRev - totalExp;
    return `
      <tr onclick="openDetailModal('${r.id}')" class="cursor-pointer bg-emerald-50/30 hover:bg-emerald-50/80 border-l-4 border-emerald-500 transition">
        <td class="py-3 px-3.5 align-top"><div class="font-mono font-bold text-teal-900">${r.code}</div><div class="font-semibold text-slate-700 mt-0.5">${r.type}</div></td>
        <td class="py-3 px-3.5 align-top"><div class="font-bold text-slate-900">${r.owner}</div><div class="text-[11px] text-slate-600 font-mono">${normalizePhone(r.phone) || '---'} • DT: ${r.area || '0'} m²</div><div class="text-[11px] text-slate-500">${r.address}</div></td>
        <td class="py-3 px-3.5 align-top text-center"><span class="inline-block font-mono font-bold px-2 py-0.5 rounded bg-slate-100">${r.sheetNo || '---'}</span></td>
        <td class="py-3 px-3.5 align-top text-center"><span class="inline-block font-mono font-bold px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">${r.parcelNo || '---'}</span></td>
        <td class="py-3 px-3.5 align-top"><span class="inline-block px-2 py-0.5 rounded-md text-[11px] bg-emerald-100 text-emerald-800 font-bold">✓ Đã trả kết quả</span><div class="text-[11px] text-slate-500 mt-1">Hạn gốc: ${formatDateVN(r.dueDate)}</div></td>
        <td class="py-3 px-3.5 align-top"><div class="font-semibold text-slate-700">${staffName}</div></td>
        <td class="py-3 px-3.5 align-top ${isCtv ? 'hidden' : ''}"><div class="font-bold text-slate-900">Thu: ${formatMoney(totalRev)}</div><div class="text-[11px] text-rose-600">Chi: ${formatMoney(totalExp)}</div><div class="text-[11px] font-bold ${netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}">Lãi: ${formatMoney(netProfit)}</div></td>
        <td class="py-3 px-3.5 align-top text-right whitespace-nowrap" onclick="event.stopPropagation()">
          <button onclick="reopenCompletedRecord('${r.id}')" class="px-2.5 py-1.5 bg-white hover:bg-amber-50 text-amber-800 border border-amber-300 font-semibold rounded-lg cursor-pointer">Mở lại</button>
          ${canDelete ? `<button onclick="deleteRecordById('${r.id}')" class="px-2.5 py-1.5 bg-white hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-300 font-semibold rounded-lg cursor-pointer">Xóa</button>` : ''}
        </td>
      </tr>
    `;
  }).join('');
}

function reopenCompletedRecord(id) {
  const rec = state.records.find(r => r.id === id);
  if (!rec) return;
  rec.stage = WORKFLOW_STAGES[3];
  rec.history.unshift({ time: new Date().toLocaleString('vi-VN'), user: state.currentUser.fullName, action: 'Mở lại hồ sơ về Đang xử lý.' });
  pushSystemLog(`Mở lại hồ sơ ${rec.code} (${rec.owner}).`);
  upsertRecordToCloud(rec);
  renderRecords();
  showToast(`Đã chuyển hồ sơ ${rec.code} về Đang xử lý!`);
}

function renderTimelineView(list) {
  const container = document.getElementById('view-timeline-container');
  const groups = [
    { title: '🔴 Đỏ — Quá hạn trả kết quả', color: 'border-rose-300 bg-rose-50/50', items: list.filter(r => getDeadlineMeta(r).status === 'overdue') },
    { title: '🟡 Vàng — Sắp đến hạn trong 3 ngày tới', color: 'border-amber-300 bg-amber-50/50', items: list.filter(r => getDeadlineMeta(r).status === 'due_soon') },
    { title: '🟢 Xanh — Còn hạn trên 3 ngày', color: 'border-emerald-300 bg-emerald-50/40', items: list.filter(r => getDeadlineMeta(r).status === 'green') }
  ];
  container.innerHTML = groups.map(g => `
    <div class="rounded-xl border ${g.color} p-4 shadow-sm">
      <h4 class="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">${g.title} (${g.items.length})</h4>
      ${g.items.length === 0 ? '<p class="text-xs text-slate-400">Không có hồ sơ.</p>' : `
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          ${g.items.map(r => {
            const meta = getDeadlineMeta(r);
            return `
              <div onclick="openDetailModal('${r.id}')" class="p-3 rounded-xl cursor-pointer transition ${meta.cardClass}">
                <div class="flex items-center justify-between"><span class="font-mono text-xs font-bold text-teal-900">${r.code}</span><span class="text-[10px] px-2 py-0.5 rounded ${meta.badgeClass}">${meta.label}</span></div>
                <div class="font-bold text-xs text-slate-900 mt-1">${r.owner} — ${r.type}</div>
                <div class="text-[11px] text-slate-700 mt-0.5">${r.address} • Tờ <b>${r.sheetNo || '-'}</b> / Thửa <b>${r.parcelNo || '-'}</b></div>
                <div class="text-[11px] text-slate-700 mt-1.5 pt-1.5 border-t border-black/10 flex justify-between"><span>Hạn: <b>${formatDateVN(r.dueDate)}</b></span><span class="text-teal-800 font-semibold">Chi tiết →</span></div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </div>
  `).join('');
}

function deleteRecordById(id) {
  if (!isAdminUser()) { showToast('Chỉ Quản lý mới có quyền xóa!'); return; }
  const rec = state.records.find(r => r.id === id);
  if (!rec || !confirm(`XÓA VĨNH VIỄN hồ sơ ${rec.code} (${rec.owner})?`)) return;
  state.records = state.records.filter(r => r.id !== id);
  pushSystemLog(`Quản lý ${state.currentUser.fullName} đã xóa hồ sơ ${rec.code}.`);
  deleteRecordFromCloud(id);
  populateSelectOptions();
  renderRecords();
  if (state.activeDetailId === id) closeDetailModal();
  showToast(`Đã xóa hồ sơ ${rec.code}!`);
}

function deleteDetailRecord() { if (state.activeDetailId) deleteRecordById(state.activeDetailId); }

function populateSelectOptions() {
  const fAssignee = document.getElementById('filter-assignee');
  const rAssignee = document.getElementById('rec-assignee');
  const rStage = document.getElementById('rec-stage');
  const edRec = document.getElementById('editor-record-select');
  const staffOptions = state.users.filter(u => u.role !== 'ctv').map(u => `<option value="${u.username}">${u.fullName}</option>`).join('');
  if (fAssignee) fAssignee.innerHTML = '<option value="">Tất cả cán bộ</option>' + staffOptions;
  if (rAssignee) rAssignee.innerHTML = staffOptions;
  if (rStage) rStage.innerHTML = WORKFLOW_STAGES.map(s => `<option value="${s}">${s}</option>`).join('');
  if (edRec) edRec.innerHTML = state.records.map(r => `<option value="${r.id}">${r.code} — ${r.owner} (Tờ ${r.sheetNo || '-'} / Thửa ${r.parcelNo || '-'})</option>`).join('');
}

function regenerateRecordCode() {
  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  document.getElementById('rec-code').value = `HS-${ymd}-${Math.floor(1000 + Math.random() * 9000)}`;
}

function calculateDueDate() {
  const recDate = document.getElementById('rec-receive-date').value;
  const days = parseInt(document.getElementById('rec-days').value || '15', 10);
  if (!recDate) return;
  const d = new Date(recDate + 'T00:00:00');
  d.setDate(d.getDate() + days);
  document.getElementById('rec-due-date').value = d.toISOString().split('T')[0];
}

function setQuickDays(days) { document.getElementById('rec-days').value = days; calculateDueDate(); }

function openCreateModal() {
  document.getElementById('rec-edit-id').value = '';
  document.getElementById('record-modal-title').textContent = 'Tiếp nhận Hồ sơ Đất đai Mới';
  document.getElementById('record-form').reset();
  regenerateRecordCode();
  document.getElementById('rec-receive-date').value = offsetDateStr(0);
  document.getElementById('rec-days').value = 15;
  calculateDueDate();
  document.getElementById('record-modal').classList.remove('hidden');
}

function closeRecordModal() { document.getElementById('record-modal').classList.add('hidden'); }

document.getElementById('record-form').addEventListener('submit', async function(e) {
  e.preventDefault();
  const editId = document.getElementById('rec-edit-id').value;
  const code = document.getElementById('rec-code').value.trim();
  const owner = document.getElementById('rec-owner').value.trim();
  const address = document.getElementById('rec-address').value.trim();
  const initialNote = document.getElementById('rec-initial-note').value.trim();
  const initFilesInput = document.getElementById('rec-init-files');
  const initDocCat = document.getElementById('rec-init-doc-category').value;

  const payload = {
    code,
    type: document.getElementById('rec-type').value,
    owner,
    phone: normalizePhone(document.getElementById('rec-phone').value),
    cccd: document.getElementById('rec-cccd').value.trim(),
    address,
    sheetNo: document.getElementById('rec-sheet-no').value.trim(),
    parcelNo: document.getElementById('rec-parcel-no').value.trim(),
    area: document.getElementById('rec-area').value.trim(),
    receiveDate: normalizeIsoDate(document.getElementById('rec-receive-date').value),
    days: parseInt(document.getElementById('rec-days').value || '15', 10),
    dueDate: normalizeIsoDate(document.getElementById('rec-due-date').value),
    assignee: document.getElementById('rec-assignee').value,
    ctv: document.getElementById('rec-ctv').value.trim(),
    stage: document.getElementById('rec-stage').value,
    totalFee: Number(document.getElementById('rec-total-fee').value || 0),
    paidFee: Number(document.getElementById('rec-paid-fee').value || 0)
  };

  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser ? state.currentUser.fullName : 'Quản lý';
  let targetRecord = null;

  if (editId) {
    const idx = state.records.findIndex(r => r.id === editId);
    if (idx !== -1) {
      const manualDrive = document.getElementById('rec-drive-link').value.trim();
      state.records[idx] = {
        ...state.records[idx],
        ...payload,
        drive: { ...state.records[idx].drive, url: manualDrive || (state.records[idx].drive && state.records[idx].drive.url) || state.config.driveFolderUrl }
      };
      state.records[idx].history.unshift({ time: nowStr, user: actor, action: 'Cập nhật thông tin hồ sơ.' });
      targetRecord = state.records[idx];
      pushSystemLog(`Cập nhật hồ sơ ${code} (${owner}).`);
    }
  } else {
    const driveMeta = buildDefaultDriveMeta(code, owner, address);
    const manualDrive = document.getElementById('rec-drive-link').value.trim();
    driveMeta.url = manualDrive || state.config.driveFolderUrl || DEFAULT_DRIVE_FOLDER_URL;
    const newRec = {
      id: 'rec-' + Date.now(),
      ...payload,
      expenses: [],
      drive: driveMeta,
      notes: initialNote ? [{ id: 'n-' + Date.now(), tag: 'Nội nghiệp', text: initialNote, author: actor, time: nowStr, pinned: true }] : [],
      history: [{ time: nowStr, user: actor, action: `Tiếp nhận hồ sơ ${code}.` }]
    };
    state.records.unshift(newRec);
    targetRecord = newRec;
    pushSystemLog(`Tạo mới hồ sơ ${code} (${owner}).`);
  }

  const uploadedPayloads = [];
  if (targetRecord && initFilesInput && initFilesInput.files && initFilesInput.files.length > 0) {
    targetRecord.drive = targetRecord.drive || buildDefaultDriveMeta(code, owner, address);
    targetRecord.drive.files = targetRecord.drive.files || [];
    for (const f of initFilesInput.files) {
      targetRecord.drive.files.unshift({ name: f.name, label: f.name, subfolder: initDocCat, time: nowStr });
      if (state.config.gasUrl) {
        const b64 = await fileToBase64(f);
        uploadedPayloads.push({ subfolder: initDocCat, fileName: f.name, mimeType: f.type || 'application/octet-stream', base64Data: b64.split(',')[1] });
      }
    }
  }

  await upsertRecordToCloud(targetRecord);
  populateSelectOptions();
  renderRecords();
  closeRecordModal();
  showToast(editId ? 'Đã lưu & đồng bộ tức thì!' : `Đã tạo hồ sơ ${code} & đồng bộ!`);

  if (state.config.gasUrl && targetRecord) {
    fetch(state.config.gasUrl, {
      method: 'POST',
      body: JSON.stringify({ action: editId ? 'upsertRecord' : 'createRecordAndFolder', rootFolderId: extractDriveFolderId(state.config.driveFolderUrl), record: targetRecord, files: uploadedPayloads })
    }).then(r => r.json()).then(resData => {
      if (resData && resData.folderUrl) {
        targetRecord.drive.url = resData.folderUrl;
        upsertRecordToCloud(targetRecord);
      }
    }).catch(() => {});
  }
});

// MODAL CHI TIẾT HỒ SƠ
function openDetailModal(id) {
  const rec = state.records.find(r => r.id === id);
  if (!rec) return;
  state.activeDetailId = id;
  cancelInlineDeadlineEdit();
  document.getElementById('det-rev-edit-box').classList.add('hidden');

  const meta = getDeadlineMeta(rec);
  const isCtv = state.currentUser && state.currentUser.role === 'ctv';

  document.getElementById('det-code').textContent = rec.code;
  const badge = document.getElementById('det-deadline-badge');
  badge.textContent = meta.label;
  badge.className = 'text-xs px-2 py-0.5 rounded ' + meta.badgeClass;

  const pinBadge = document.getElementById('det-pinned-badge');
  if (pinBadge) pinBadge.classList.toggle('hidden', !hasPinnedNotes(rec));

  document.getElementById('det-title').textContent = `${rec.type} — ${rec.owner}`;
  document.getElementById('det-owner').textContent = rec.owner;
  document.getElementById('det-phone').textContent = `${normalizePhone(rec.phone) || '---'}${rec.cccd ? ' • CCCD: ' + rec.cccd : ''}`;
  document.getElementById('det-parcel').textContent = `Tờ số: ${rec.sheetNo || '---'} | Thửa số: ${rec.parcelNo || '---'} (${rec.area || '0'} m²)`;
  document.getElementById('det-address').textContent = rec.address;
  document.getElementById('det-due').textContent = `${formatDateVN(rec.dueDate)} (${meta.label})`;

  const delBtn = document.getElementById('btn-det-delete');
  if (delBtn) delBtn.classList.toggle('hidden', !isAdminUser());

  const finSection = document.getElementById('det-finance-section');
  if (isCtv) finSection.classList.add('hidden');
  else { finSection.classList.remove('hidden'); renderDetailFinance(rec); }

  document.getElementById('det-stage-buttons').innerHTML = WORKFLOW_STAGES.map(st => {
    const active = rec.stage === st;
    return `<button type="button" onclick="updateDetailStage('${st}')" class="text-left px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-between cursor-pointer ${active ? 'bg-teal-700 text-white border-teal-700' : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'}"><span>${st}</span>${active ? '<span>✓ Đang ở bước này</span>' : ''}</button>`;
  }).join('');

  const dMeta = rec.drive || buildDefaultDriveMeta(rec.code, rec.owner, rec.address);
  document.getElementById('det-drive-open').href = dMeta.url || DEFAULT_DRIVE_FOLDER_URL;
  document.getElementById('det-drive-tree').innerHTML = `<div class="font-bold text-teal-800">📁 ${dMeta.parentName}</div>${(dMeta.subfolders || []).map(sf => `<div class="pl-4 text-slate-600">└── 📂 ${sf}</div>`).join('')}`;

  const files = dMeta.files || [];
  document.getElementById('det-uploaded-files').innerHTML = files.length === 0
    ? '<p class="text-[11px] text-slate-400">Chưa có giấy tờ nào được tải lên.</p>'
    : files.map(f => `<div class="text-[11px] bg-white px-2.5 py-1.5 rounded border border-slate-200 flex items-center justify-between gap-2"><div class="truncate"><span class="font-bold text-teal-700">[${f.subfolder}]</span> <span class="font-semibold">${f.label || f.name}</span></div><div class="flex items-center gap-2 shrink-0">${f.fileUrl ? `<a href="${f.fileUrl}" target="_blank" class="text-blue-600 hover:underline font-semibold">Xem</a>` : ''}<span class="text-slate-400">${f.time}</span></div></div>`).join('');

  renderDetailNotes(rec);
  renderDetailHistory(rec);
  document.getElementById('detail-modal').classList.remove('hidden');
}

function closeDetailModal() { document.getElementById('detail-modal').classList.add('hidden'); state.activeDetailId = null; }

function renderDetailFinance(rec) {
  const totalRev = Number(rec.totalFee) || 0;
  const paidRev = Number(rec.paidFee) || 0;
  const totalExp = getTotalExpense(rec);
  const netProfit = totalRev - totalExp;
  document.getElementById('fin-total-rev').textContent = formatMoney(totalRev);
  document.getElementById('fin-remain-rev').textContent = formatMoney(Math.max(0, totalRev - paidRev));
  document.getElementById('fin-total-exp').textContent = formatMoney(totalExp);
  const profitEl = document.getElementById('fin-net-profit');
  profitEl.textContent = formatMoney(netProfit);
  profitEl.className = `font-extrabold text-xs mt-0.5 ${netProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`;

  const expenses = rec.expenses || [];
  document.getElementById('det-expenses-list').innerHTML = expenses.length === 0
    ? '<p class="text-[11px] text-slate-400 italic py-1">Chưa ghi nhận khoản chi phí nào.</p>'
    : expenses.map(exp => `<div class="bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 flex items-center justify-between gap-2 text-xs"><div class="truncate"><span class="font-semibold text-slate-800">${exp.name}</span> <span class="text-[10px] text-slate-400">(${exp.author})</span></div><div class="flex items-center gap-2 shrink-0"><span class="font-bold text-rose-600">-${formatMoney(exp.amount)}</span><button type="button" onclick="deleteRecordExpense('${exp.id}')" class="text-slate-400 hover:text-rose-600 cursor-pointer">🗑️</button></div></div>`).join('');
}

function toggleEditRevenueBox() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const box = document.getElementById('det-rev-edit-box');
  if (box.classList.contains('hidden')) {
    document.getElementById('det-edit-total-fee').value = Number(rec.totalFee) || 0;
    document.getElementById('det-edit-paid-fee').value = Number(rec.paidFee) || 0;
    box.classList.remove('hidden'); box.classList.add('grid');
  } else { box.classList.add('hidden'); box.classList.remove('grid'); }
}

function saveRevenueEdit() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  rec.totalFee = Math.max(0, Number(document.getElementById('det-edit-total-fee').value) || 0);
  rec.paidFee = Math.max(0, Number(document.getElementById('det-edit-paid-fee').value) || 0);
  rec.history.unshift({ time: new Date().toLocaleString('vi-VN'), user: state.currentUser.fullName, action: `Cập nhật thu khách: ${formatMoney(rec.totalFee)}.` });
  upsertRecordToCloud(rec);
  document.getElementById('det-rev-edit-box').classList.add('hidden');
  renderDetailFinance(rec); renderDetailHistory(rec); renderRecords();
  showToast('Đã cập nhật doanh thu!');
}

function addRecordExpense() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  const nameInput = document.getElementById('exp-name-input');
  const amountInput = document.getElementById('exp-amount-input');
  const name = nameInput.value.trim();
  const amount = Number(amountInput.value);
  if (!rec || !name || isNaN(amount) || amount <= 0) { showToast('Nhập tên khoản chi và số tiền hợp lệ!'); return; }
  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser.fullName;
  rec.expenses = rec.expenses || [];
  rec.expenses.unshift({ id: 'exp-' + Date.now(), name, amount, author: actor, time: nowStr });
  rec.history.unshift({ time: nowStr, user: actor, action: `Thêm chi phí [${name}]: ${formatMoney(amount)}.` });
  nameInput.value = ''; amountInput.value = '';
  upsertRecordToCloud(rec);
  renderDetailFinance(rec); renderDetailHistory(rec); renderRecords();
  showToast(`Đã thêm chi phí "${name}"!`);
}

function deleteRecordExpense(expId) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  rec.expenses = (rec.expenses || []).filter(e => e.id !== expId);
  upsertRecordToCloud(rec);
  renderDetailFinance(rec); renderRecords();
  showToast('Đã xóa khoản chi phí!');
}

function openInlineDeadlineEdit() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  document.getElementById('det-due-input').value = normalizeIsoDate(rec.dueDate);
  document.getElementById('det-due-view').classList.add('hidden');
  document.getElementById('det-due-edit').classList.remove('hidden');
  document.getElementById('det-due-edit').classList.add('flex');
}

function cancelInlineDeadlineEdit() {
  const editBox = document.getElementById('det-due-edit');
  const viewBox = document.getElementById('det-due-view');
  if (editBox && viewBox) { editBox.classList.add('hidden'); editBox.classList.remove('flex'); viewBox.classList.remove('hidden'); }
}

function saveInlineDeadlineEdit() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  const newDue = document.getElementById('det-due-input').value;
  if (!rec || !newDue) return;
  rec.dueDate = normalizeIsoDate(newDue);
  rec.history.unshift({ time: new Date().toLocaleString('vi-VN'), user: state.currentUser.fullName, action: `Đổi hạn trả kết quả sang ${formatDateVN(rec.dueDate)}.` });
  upsertRecordToCloud(rec);
  openDetailModal(rec.id); renderRecords();
  showToast(`Đã cập nhật hạn sang ${formatDateVN(rec.dueDate)}!`);
}

function renderDetailNotes(rec) {
  const box = document.getElementById('det-notes-list');
  const sorted = [...(rec.notes || [])].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  box.innerHTML = sorted.length === 0 ? '<p class="text-[11px] text-slate-400 py-2">Chưa có ghi chú nào.</p>' : sorted.map(n => `
    <div class="p-2.5 rounded-lg border ${n.pinned ? 'bg-amber-50 border-amber-400' : 'bg-slate-50 border-slate-200'}">
      <div class="flex items-center justify-between gap-2 mb-1">
        <span class="text-[10px] font-bold px-2 py-0.5 rounded ${NOTE_TAGS[n.tag] || 'bg-slate-200'}">${n.tag}</span>
        <div class="flex items-center gap-1.5">
          <span class="text-[10px] text-slate-400">${n.author} • ${n.time}</span>
          <button type="button" onclick="togglePinNote('${n.id}')" class="px-1.5 py-0.5 rounded text-xs cursor-pointer ${n.pinned ? 'bg-amber-200 text-amber-900 font-bold' : 'text-slate-400'}">📌</button>
          <button type="button" onclick="deleteRecordNote('${n.id}')" class="px-1.5 py-0.5 rounded text-xs cursor-pointer text-slate-400 hover:text-rose-600">🗑️</button>
        </div>
      </div>
      <p class="text-xs text-slate-800">${n.text}</p>
    </div>
  `).join('');
}

function renderDetailHistory(rec) {
  document.getElementById('det-history-list').innerHTML = (rec.history || []).map(h => `
    <div class="relative"><div class="w-2 h-2 rounded-full bg-teal-600 -left-[17px] top-1.5 absolute"></div><div class="text-[10px] text-slate-400">${h.time} — <b>${h.user}</b></div><div class="text-xs text-slate-700">${h.action}</div></div>
  `).join('');
}

function addRecordNote() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  const input = document.getElementById('det-note-input');
  const tag = document.getElementById('det-note-tag').value;
  const text = input.value.trim();
  if (!rec || !text) return;
  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser.fullName;
  rec.notes = rec.notes || [];
  rec.notes.unshift({ id: 'n-' + Date.now(), tag, text, author: actor, time: nowStr, pinned: tag === 'Khẩn cấp' });
  rec.history.unshift({ time: nowStr, user: actor, action: `Thêm ghi chú [${tag}]: "${text}"` });
  input.value = '';
  upsertRecordToCloud(rec);
  openDetailModal(rec.id); renderRecords();
  showToast('Đã lưu ghi chú!');
}

function togglePinNote(noteId) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const note = (rec.notes || []).find(n => n.id === noteId);
  if (note) { note.pinned = !note.pinned; upsertRecordToCloud(rec); openDetailModal(rec.id); renderRecords(); }
}

function deleteRecordNote(noteId) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  rec.notes = (rec.notes || []).filter(n => n.id !== noteId);
  upsertRecordToCloud(rec);
  openDetailModal(rec.id); renderRecords();
}

function updateDetailStage(newStage) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec || rec.stage === newStage) return;
  rec.stage = newStage;
  rec.history.unshift({ time: new Date().toLocaleString('vi-VN'), user: state.currentUser.fullName, action: `Chuyển bước: ${newStage}` });
  upsertRecordToCloud(rec);
  renderRecords();
  if (newStage === WORKFLOW_STAGES[4]) { closeDetailModal(); showToast(`Hồ sơ ${rec.code} đã hoàn thành!`); }
  else { openDetailModal(rec.id); showToast('Đã cập nhật tiến độ!'); }
}

function quickExtendRecord(id, extraDays) {
  const rec = state.records.find(r => r.id === id);
  if (!rec) return;
  const d = new Date(normalizeIsoDate(rec.dueDate) + 'T00:00:00');
  d.setDate(d.getDate() + extraDays);
  rec.dueDate = d.toISOString().split('T')[0];
  rec.history.unshift({ time: new Date().toLocaleString('vi-VN'), user: state.currentUser.fullName, action: `Gia hạn thêm ${extraDays} ngày.` });
  upsertRecordToCloud(rec);
  if (state.activeDetailId === id) openDetailModal(id);
  renderRecords();
  showToast(`Đã gia hạn thêm ${extraDays} ngày!`);
}

function quickExtendDetail(days) { if (state.activeDetailId) quickExtendRecord(state.activeDetailId, days); }
function markDetailCompleted() { if (state.activeDetailId) updateDetailStage(WORKFLOW_STAGES[4]); }

function editCurrentDetail() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  closeDetailModal();
  document.getElementById('rec-edit-id').value = rec.id;
  document.getElementById('record-modal-title').textContent = `Chỉnh sửa Hồ sơ ${rec.code}`;
  document.getElementById('rec-code').value = rec.code;
  document.getElementById('rec-type').value = rec.type;
  document.getElementById('rec-owner').value = rec.owner;
  document.getElementById('rec-phone').value = normalizePhone(rec.phone);
  document.getElementById('rec-cccd').value = rec.cccd || '';
  document.getElementById('rec-address').value = rec.address;
  document.getElementById('rec-sheet-no').value = rec.sheetNo || '';
  document.getElementById('rec-parcel-no').value = rec.parcelNo || '';
  document.getElementById('rec-area').value = rec.area || '';
  document.getElementById('rec-receive-date').value = normalizeIsoDate(rec.receiveDate);
  document.getElementById('rec-days').value = rec.days || 15;
  document.getElementById('rec-due-date').value = normalizeIsoDate(rec.dueDate);
  document.getElementById('rec-assignee').value = rec.assignee;
  document.getElementById('rec-ctv').value = rec.ctv || '';
  document.getElementById('rec-stage').value = rec.stage;
  document.getElementById('rec-total-fee').value = rec.totalFee || 0;
  document.getElementById('rec-paid-fee').value = rec.paidFee || 0;
  document.getElementById('rec-drive-link').value = (rec.drive && rec.drive.url) || '';
  document.getElementById('record-modal').classList.remove('hidden');
}

async function uploadFilesToDrive() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  const input = document.getElementById('det-file-input');
  const subfolder = document.getElementById('det-upload-subfolder').value;
  const customLabel = document.getElementById('det-doc-label').value.trim();
  if (!rec || !input.files || input.files.length === 0) { showToast('Vui lòng chọn file tải lên!'); return; }

  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser.fullName;
  rec.drive = rec.drive || buildDefaultDriveMeta(rec.code, rec.owner, rec.address);
  rec.drive.files = rec.drive.files || [];

  for (const file of input.files) {
    const docTitle = customLabel || file.name;
    const fileEntry = { name: file.name, label: docTitle, subfolder, time: nowStr, fileUrl: '' };
    rec.drive.files.unshift(fileEntry);
    rec.history.unshift({ time: nowStr, user: actor, action: `Upload giấy tờ "${docTitle}" vào ${subfolder}.` });

    if (state.config.gasUrl) {
      try {
        const base64 = await fileToBase64(file);
        const resp = await fetch(state.config.gasUrl, {
          method: 'POST',
          body: JSON.stringify({ action: 'uploadFile', rootFolderId: extractDriveFolderId(state.config.driveFolderUrl), folderName: rec.drive.parentName, subfolder, fileName: `${docTitle}_${file.name}`, mimeType: file.type || 'application/octet-stream', base64Data: b64.split(',')[1] })
        });
        const data = await resp.json();
        if (data && data.fileUrl) fileEntry.fileUrl = data.fileUrl;
      } catch (err) {}
    }
  }
  input.value = ''; document.getElementById('det-doc-label').value = '';
  await upsertRecordToCloud(rec);
  openDetailModal(rec.id); renderRecords();
  showToast('Đã lưu giấy tờ vào hồ sơ!');
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function exportToExcel() {
  if (typeof XLSX === 'undefined') { showToast('Thư viện Excel đang tải...'); return; }
  const rows = getVisibleRecords().map((r, idx) => {
    const meta = getDeadlineMeta(r);
    const staff = state.users.find(u => u.username === r.assignee);
    const totalRev = Number(r.totalFee || 0);
    const totalExp = getTotalExpense(r);
    return {
      'STT': idx + 1, 'Mã hồ sơ': r.code, 'Thủ tục': r.type, 'Chủ sử dụng đất': r.owner,
      'Số điện thoại': normalizePhone(r.phone), 'Số CCCD': r.cccd ? String(r.cccd) : '',
      'Địa chỉ thửa đất': r.address, 'Số tờ': r.sheetNo || '', 'Số thửa': r.parcelNo || '',
      'Diện tích (m2)': r.area || '', 'Ngày nhận': formatDateVN(r.receiveDate),
      'Hạn trả kết quả': formatDateVN(r.dueDate), 'Tình trạng hạn': meta.label,
      'Bước xử lý': r.stage, 'Cán bộ phụ trách': staff ? staff.fullName : r.assignee,
      'Tổng thu khách': totalRev, 'Tổng chi phí': totalExp, 'Lợi nhuận ròng': totalRev - totalExp
    };
  });
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'TheoDoiHoSo');
  XLSX.writeFile(wb, `Bao_Cao_Ho_So_Dat_Dai_${new Date().toISOString().slice(0, 10)}.xlsx`);
  showToast('Đã xuất file Excel (.xlsx)!');
}

function copyZaloSingle(id) {
  const r = state.records.find(item => item.id === id);
  if (!r) return;
  const meta = getDeadlineMeta(r);
  const staff = state.users.find(u => u.username === r.assignee);
  const msg = `[NHẮC HẠN HỒ SƠ ĐỊA CHÍNH]\n- Mã HS: ${r.code}\n- Chủ đất: ${r.owner} (${normalizePhone(r.phone)})\n- Thủ tục: ${r.type}\n- Địa chỉ: ${r.address} (Tờ ${r.sheetNo || '-'} / Thửa ${r.parcelNo || '-'})\n- Hạn trả KQ: ${formatDateVN(r.dueDate)} (${meta.label})\n- Phụ trách: ${staff ? staff.fullName : r.assignee}`;
  navigator.clipboard.writeText(msg);
  showToast('Đã sao chép nhắc hẹn gửi Zalo!');
}

function copyZaloSingleDetail() { if (state.activeDetailId) copyZaloSingle(state.activeDetailId); }

async function sendZaloDigest() {
  const urgentList = getVisibleRecords().filter(r => !isRecordCompleted(r) && ['overdue', 'due_soon'].includes(getDeadlineMeta(r).status));
  if (urgentList.length === 0) { showToast('Không có hồ sơ nào quá hạn hoặc sắp đến hạn.'); return; }
  const lines = urgentList.map((r, i) => `${i + 1}. ${r.code} | ${r.owner} (${r.address}) -> ${getDeadlineMeta(r).label}`);
  await navigator.clipboard.writeText(`📢 BÁO CÁO HỒ SƠ ĐẾN HẠN:\n\n` + lines.join('\n'));
  showToast(`Đã copy danh sách ${urgentList.length} hồ sơ đến hạn!`);
}

function openTemplateForDetail() {
  const id = state.activeDetailId;
  closeDetailModal();
  switchMainTab('editor');
  if (id) { document.getElementById('editor-record-select').value = id; loadTemplateContent(); }
}

function loadTemplateContent() {
  const recId = document.getElementById('editor-record-select').value;
  const tplKey = document.getElementById('editor-template-select').value;
  const rec = state.records.find(r => r.id === recId) || state.records[0];
  const editor = document.getElementById('a4-editor-area');
  if (!rec || !editor) return;
  const today = new Date();
  const dateLine = `ngày ${today.getDate()} tháng ${today.getMonth() + 1} năm ${today.getFullYear()}`;
  const parcelText = `Tờ bản đồ số ${rec.sheetNo || '.....'}, Thửa đất số ${rec.parcelNo || '.....'}`;
  const headerQuocHieu = `<div style="text-align:center; font-weight:bold; margin-bottom:14pt;"><div>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div><div style="text-decoration:underline;">Độc lập - Tự do - Hạnh phúc</div></div>`;
  const templates = {
    mau11: `${headerQuocHieu}<div style="text-align:right; font-style:italic; font-size:11pt;">Mẫu số 11/ĐK (NĐ 101/2024/NĐ-CP)</div><div style="text-align:center; font-weight:bold; font-size:14pt; margin:10pt 0;">ĐƠN ĐĂNG KÝ BIẾN ĐỘNG ĐẤT ĐAI, TÀI SẢN GẮN LIỀN VỚI ĐẤT</div><p><b>1. Người sử dụng đất:</b> Ông/Bà <b>${rec.owner.toUpperCase()}</b> — SĐT: ${normalizePhone(rec.phone)} — CCCD: <b>${rec.cccd || '....................'}</b></p><p><b>2. Thửa đất đăng ký biến động:</b> Tại <b>${rec.address}</b> (${parcelText}, diện tích <b>${rec.area || '.....'} m²</b>).</p><p><b>3. Nội dung đăng ký:</b> ${rec.type} theo Luật Đất đai 2024.</p><div style="margin-top:20pt; text-align:right;"><i>${dateLine}</i><br/><b>NGƯỜI VIẾT ĐƠN</b><br/><br/><br/><b>${rec.owner}</b></div>`,
    ranhgioi: `${headerQuocHieu}<div style="text-align:center; font-weight:bold; font-size:14pt; margin:12pt 0;">BIÊN BẢN XÁC ĐỊNH RANH GIỚI, MỐC GIỚI THỬA ĐẤT</div><p>Hôm nay, ${dateLine}, tiến hành đo đạc thửa đất của Ông/Bà <b>${rec.owner}</b> tại <b>${rec.address}</b> (${parcelText}, diện tích <b>${rec.area || '.....'} m²</b>).</p>`,
    hopdong: `${headerQuocHieu}<div style="text-align:center; font-weight:bold; font-size:14pt; margin:12pt 0;">HỢP ĐỒNG CHUYỂN NHƯỢNG QUYỀN SỬ DỤNG ĐẤT</div><p><b>BÊN A:</b> Ông/Bà <b>${rec.owner.toUpperCase()}</b> — CCCD: ${rec.cccd || '............'} — Địa chỉ: ${rec.address}.</p><p>Chuyển nhượng thửa đất tại <b>${rec.address}</b> (${parcelText}, diện tích <b>${rec.area || '.....'} m²</b>).</p>`,
    thuake: `${headerQuocHieu}<div style="text-align:center; font-weight:bold; font-size:14pt; margin:12pt 0;">VĂN BẢN THỎA THUẬN PHÂN CHIA DI SẢN THỪA KẾ</div><p>Thống nhất giao quyền sử dụng thửa đất tại <b>${rec.address}</b> (${parcelText}) cho Ông/Bà <b>${rec.owner}</b>.</p>`,
    phieuhen: `${headerQuocHieu}<div style="text-align:center; font-weight:bold; font-size:14pt; margin:12pt 0;">PHIẾU TIẾP NHẬN HỒ SƠ VÀ HẸN TRẢ KẾT QUẢ</div><p>Mã HS: <b>${rec.code}</b> — Chủ đất: <b>${rec.owner}</b> — Hẹn trả KQ: <b>${formatDateVN(rec.dueDate)}</b>.</p>`
  };
  editor.innerHTML = templates[tplKey] || templates.mau11;
}

function downloadWordDoc() {
  const content = document.getElementById('a4-editor-area').innerHTML;
  const html = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'><head><meta charset='utf-8'></head><body style="font-family:'Times New Roman',serif;font-size:13pt;">${content}</body></html>`;
  const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Bieu_Mau_Dat_Dai_${new Date().toISOString().slice(0, 10)}.doc`;
  a.click();
}

// CẤU HÌNH FIREBASE & GOOGLE DRIVE
function extractDriveFolderId(url) {
  const m = String(url || '').match(/folders\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : DEFAULT_DRIVE_FOLDER_ID;
}

function loadCloudConfigToInputs() {
  const fbBox = document.getElementById('cfg-firebase-json');
  if (fbBox) fbBox.value = state.config.firebaseConfig ? JSON.stringify(state.config.firebaseConfig, null, 2) : '';
  const driveUrl = state.config.driveFolderUrl || DEFAULT_DRIVE_FOLDER_URL;
  document.getElementById('cfg-drive-folder-url').value = driveUrl;
  const topDrive = document.getElementById('top-drive-link');
  if (topDrive) topDrive.href = driveUrl;
  document.getElementById('cfg-gas-url').value = state.config.gasUrl || '';
  document.getElementById('cfg-zalo-webhook').value = state.config.zaloWebhook || '';
  document.getElementById('gas-code-box').textContent = GAS_DRIVE_ONLY_CODE;
}

function saveCloudConfig() {
  const rawFb = document.getElementById('cfg-firebase-json').value.trim();
  if (rawFb) {
    const parsed = parseFirebaseConfigInput(rawFb);
    if (!parsed || !parsed.projectId) {
      showToast('Đoạn cấu hình Firebase không hợp lệ! Hãy dán nguyên object firebaseConfig.');
      return;
    }
    state.config.firebaseConfig = parsed;
  } else {
    state.config.firebaseConfig = null;
  }
  state.config.driveFolderUrl = document.getElementById('cfg-drive-folder-url').value.trim() || DEFAULT_DRIVE_FOLDER_URL;
  state.config.gasUrl = document.getElementById('cfg-gas-url').value.trim();
  state.config.zaloWebhook = document.getElementById('cfg-zalo-webhook').value.trim();
  saveLocalCache();
  loadCloudConfigToInputs();
  initFirebaseRealtime();
  showToast('Đã lưu cấu hình & kết nối Firebase Realtime!');
}

function copyShareConfigLink() {
  const baseUrl = window.location.origin + window.location.pathname;
  const params = new URLSearchParams();
  if (state.config.firebaseConfig) params.set('fb', JSON.stringify(state.config.firebaseConfig));
  if (state.config.gasUrl) params.set('gas', state.config.gasUrl);
  if (state.config.driveFolderUrl) params.set('drive', state.config.driveFolderUrl);
  if (state.config.zaloWebhook) params.set('zalo', state.config.zaloWebhook);
  const fullShareUrl = params.toString() ? `${baseUrl}?${params.toString()}` : baseUrl;
  navigator.clipboard.writeText(fullShareUrl);
  showToast('Đã copy link đăng nhập đồng bộ! Mở link này trên Điện thoại là tự động kết nối Firebase.');
}

function copyGasCode() { navigator.clipboard.writeText(GAS_DRIVE_ONLY_CODE); showToast('Đã sao chép mã Code.gs!'); }

function renderSystemLogs() {
  const box = document.getElementById('system-audit-list');
  if (!box) return;
  box.innerHTML = state.logs.map(l => `<div class="p-3.5 flex items-center justify-between gap-3 text-xs"><div><span class="font-bold text-slate-800">${l.user}:</span> <span class="text-slate-600">${l.text}</span></div><span class="text-[11px] text-slate-400 shrink-0">${l.time}</span></div>`).join('');
}

function clearSystemLogs() {
  state.logs = [];
  saveLocalCache();
  renderSystemLogs();
}

function renderUsersList() {
  const box = document.getElementById('view-users-container');
  if (!box) return;
  box.innerHTML = state.users.map(u => `
    <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
      <div><div class="font-bold text-sm text-slate-800">${u.fullName}</div><div class="text-xs text-slate-500 mt-0.5">TK: <code class="font-mono font-bold text-teal-700">${u.username}</code> • MK: <code>${u.password}</code></div><span class="inline-block mt-1.5 text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100">${ROLE_LABELS[u.role] || u.role}</span></div>
      ${u.username !== 'trung' ? `<button onclick="deleteUser('${u.username}')" class="px-2.5 py-1.5 text-rose-600 hover:bg-rose-50 border border-rose-200 rounded-lg text-xs font-semibold cursor-pointer">Xóa</button>` : ''}
    </div>
  `).join('');
}

function openAddUserModal() { document.getElementById('user-modal').classList.remove('hidden'); }

document.getElementById('user-form').addEventListener('submit', async function(e) {
  e.preventDefault();
  const fullName = document.getElementById('usr-fullname').value.trim();
  const username = document.getElementById('usr-username').value.trim().toLowerCase();
  const password = document.getElementById('usr-password').value.trim();
  const role = document.getElementById('usr-role').value;
  if (state.users.some(u => u.username === username)) { showToast('Tên đăng nhập đã tồn tại!'); return; }
  const newUser = { username, password, fullName, role };
  state.users.push(newUser);
  saveLocalCache();
  if (db) await db.collection('geotask_users').doc(username).set(newUser);
  populateSelectOptions(); renderUsersList(); renderQuickLoginButtons();
  document.getElementById('user-modal').classList.add('hidden');
  showToast('Đã thêm tài khoản mới!');
});

async function deleteUser(username) {
  state.users = state.users.filter(u => u.username !== username);
  saveLocalCache();
  if (db) await db.collection('geotask_users').doc(username).delete();
  renderUsersList(); renderQuickLoginButtons();
  showToast('Đã xóa tài khoản!');
}

function switchMainTab(tabName) {
  ['records', 'completed', 'editor', 'cloud', 'audit', 'users'].forEach(t => {
    const tabEl = document.getElementById('tab-' + t);
    if (tabEl) tabEl.classList.toggle('hidden', t !== tabName);
    const btn = document.getElementById('nav-' + t);
    if (btn) {
      if (t === tabName) { btn.classList.add('tab-active'); btn.classList.remove('text-slate-300'); }
      else { btn.classList.remove('tab-active'); btn.classList.add('text-slate-300'); }
    }
  });
  if (tabName === 'completed') renderCompletedRecords();
  if (tabName === 'editor') loadTemplateContent();
  if (tabName === 'audit') renderSystemLogs();
  if (tabName === 'users') renderUsersList();
}

function formatDateVN(isoStr) {
  const cleanIso = normalizeIsoDate(isoStr);
  const parts = cleanIso.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : cleanIso;
}

function formatMoney(num) { return Number(num || 0).toLocaleString('vi-VN') + 'đ'; }

window.addEventListener('DOMContentLoaded', () => {
  loadAllState();
  renderQuickLoginButtons();
  if (state.currentUser) completeLogin(state.currentUser);
  else if (window.lucide) lucide.createIcons();
});