let state = {
  users: [],
  records: [],
  logs: [],
  config: {
    firebaseConfig: DEFAULT_FIREBASE_CONFIG,
    driveFolderUrl: DEFAULT_DRIVE_FOLDER_URL,
    gasUrl: (typeof DEFAULT_GAS_URL !== 'undefined' ? DEFAULT_GAS_URL : ''),
    geminiApiKey: (typeof DEFAULT_GEMINI_API_KEY !== 'undefined' ? DEFAULT_GEMINI_API_KEY : ''),
    zaloWebhook: ''
  },
  currentUser: null,
  quickFilter: 'all',
  viewMode: 'table',
  activeDetailId: null
};

let db = null;
let unsubscribeRecords = null;
let unsubscribeUsers = null;
let unsubscribeLogs = null;
let _didAutoSeedRecords = false;
let _didAutoSeedUsers = false;

function formatCurrency(num) {
  return Number(num || 0).toLocaleString('vi-VN') + 'đ';
}

function formatDateVN(dateStr) {
  if (!dateStr) return '---';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function nowTimeStr() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function getDaysRemaining(dueDateStr) {
  if (!dueDateStr) return 999;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(dueDateStr + 'T00:00:00');
  return Math.round((due - today) / (1000 * 60 * 60 * 24));
}

function isRecordCompleted(rec) {
  return rec.stage && rec.stage.startsWith('5.');
}

function isRecordPinned(rec) {
  return Array.isArray(rec.notes) && rec.notes.some(n => n.pinned);
}

function sanitizeRecord(rec) {
  const r = { ...rec };
  if (!r.id) r.id = 'rec-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
  if (!Array.isArray(r.expenses)) r.expenses = [];
  if (!Array.isArray(r.notes)) r.notes = [];
  if (!Array.isArray(r.history)) r.history = [];
  if (!r.drive) r.drive = buildDefaultDriveMeta(r.code || 'HS', r.owner || 'Khach', r.address || '');
  if (!Array.isArray(r.drive.files)) r.drive.files = [];
  r.totalFee = Number(r.totalFee || 0);
  r.paidFee = Number(r.paidFee || 0);
  if (rec && rec.receiptCode) r.receiptCode = rec.receiptCode;
  if (rec && rec.receiptDueDate) r.receiptDueDate = rec.receiptDueDate;
  return r;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function updateSyncIndicator(status, text) {
  const btn = document.getElementById('sync-status-btn');
  const dot = document.getElementById('sync-dot');
  const lbl = document.getElementById('sync-status-text');
  if (!btn || !dot || !lbl) return;
  lbl.textContent = text;
  btn.className = 'text-[11px] px-2.5 py-0.5 rounded-full font-semibold flex items-center gap-1.5 cursor-pointer border ';
  dot.className = 'w-2 h-2 rounded-full ';
  if (status === 'synced') {
    btn.className += 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40';
    dot.className += 'bg-emerald-400';
  } else if (status === 'syncing') {
    btn.className += 'bg-sky-500/20 text-sky-200 border-sky-400/40';
    dot.className += 'bg-sky-400 animate-pulse';
  } else if (status === 'error') {
    btn.className += 'bg-rose-500/20 text-rose-200 border-rose-400/40';
    dot.className += 'bg-rose-400';
  } else {
    btn.className += 'bg-amber-500/20 text-amber-200 border-amber-400/40';
    dot.className += 'bg-amber-400';
  }
}

function saveLocalCache() {
  try {
    localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(state.users));
    localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(state.records));
    localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(state.logs));
    localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(state.config));
  } catch (e) {
    console.warn('LocalStorage warning:', e);
  }
}

function parseFirebaseConfigInput(raw) {
  if (!raw || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    try {
      const match = raw.match(/\{[\s\S]*\}/);
      if (match) {
        const objStr = match[0]
          .replace(/\/\/.*$/gm, '')
          .replace(/([\{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
          .replace(/'/g, '"')
          .replace(/,\s*\}/g, '}');
        return JSON.parse(objStr);
      }
    } catch (e2) {}
  }
  return null;
}

function applyUrlConfigParams() {
  try {
    const params = new URLSearchParams(window.location.search);
    const fb = params.get('fb');
    if (fb) {
      const decoded = JSON.parse(decodeURIComponent(escape(atob(fb))));
      if (decoded && decoded.projectId) {
        state.config.firebaseConfig = decoded;
        saveLocalCache();
      }
    }
    const gas = params.get('gas');
    if (gas) {
      state.config.gasUrl = gas;
      saveLocalCache();
    }
  } catch (e) {
    console.warn('URL param parse failed:', e);
  }
}

function loadAllState() {
  try {
    const savedConfig = JSON.parse(localStorage.getItem(STORAGE_KEYS.CONFIG));
    if (savedConfig) {
      state.config = {
        ...state.config,
        ...savedConfig,
        firebaseConfig: (savedConfig.firebaseConfig && savedConfig.firebaseConfig.projectId)
          ? savedConfig.firebaseConfig
          : DEFAULT_FIREBASE_CONFIG,
        driveFolderUrl: savedConfig.driveFolderUrl || DEFAULT_DRIVE_FOLDER_URL,
        gasUrl: savedConfig.gasUrl || DEFAULT_GAS_URL
      };
    } else {
      state.config.firebaseConfig = DEFAULT_FIREBASE_CONFIG;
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
    state.config.firebaseConfig = DEFAULT_FIREBASE_CONFIG;
    state.users = DEFAULT_USERS;
    state.records = getSeedRecords();
  }
}

function initFirebaseRealtime() {
  if (unsubscribeRecords) { unsubscribeRecords(); unsubscribeRecords = null; }
  if (unsubscribeUsers) { unsubscribeUsers(); unsubscribeUsers = null; }
  if (unsubscribeLogs) { unsubscribeLogs(); unsubscribeLogs = null; }

  const cfg = state.config.firebaseConfig || DEFAULT_FIREBASE_CONFIG;
  if (!cfg || !cfg.projectId || typeof firebase === 'undefined') {
    db = null;
    updateSyncIndicator('off', 'Chưa bật Firebase Cloud');
    return;
  }

  try {
    updateSyncIndicator('syncing', 'Đang kết nối Firebase...');
    const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(cfg);
    db = firebase.firestore(app);

    unsubscribeRecords = db.collection('geotask_records').onSnapshot(async snapshot => {
      if (snapshot.empty) {
        if (!_didAutoSeedRecords && state.records.length > 0) {
          _didAutoSeedRecords = true;
          const batch = db.batch();
          state.records.forEach(r => {
            batch.set(db.collection('geotask_records').doc(r.id), sanitizeRecord(r));
          });
          await batch.commit();
          showToast(`Đã tự động đẩy ${state.records.length} hồ sơ lên Firebase!`);
        }
      } else {
        const list = [];
        snapshot.forEach(doc => list.push(sanitizeRecord(doc.data())));
        state.records = list;
        saveLocalCache();
        populateSelectOptions();
        renderRecords();
        renderCompletedRecords();
        if (state.activeDetailId) {
          const activeRec = state.records.find(r => r.id === state.activeDetailId);
          if (activeRec && !document.getElementById('detail-modal').classList.contains('hidden')) {
            renderDetailModalContent(activeRec);
          }
        }
      }
      const now = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      updateSyncIndicator('synced', `Firebase Live (${now})`);
    }, err => {
      console.error('Firestore records error:', err);
      updateSyncIndicator('error', 'Lỗi quyền Firebase Rules');
    });

    unsubscribeUsers = db.collection('geotask_users').onSnapshot(async snapshot => {
      if (snapshot.empty) {
        if (!_didAutoSeedUsers && state.users.length > 0) {
          _didAutoSeedUsers = true;
          const batch = db.batch();
          state.users.forEach(u => {
            batch.set(db.collection('geotask_users').doc(u.username), u);
          });
          await batch.commit();
        }
      } else {
        const uList = [];
        snapshot.forEach(doc => uList.push(doc.data()));
        state.users = uList;
        saveLocalCache();
        populateSelectOptions();
        renderUsersList();
        renderQuickLoginButtons();
      }
    });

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

async function saveRecordToCloud(rec) {
  const clean = sanitizeRecord(rec);
  saveLocalCache();
  if (db) {
    try {
      await db.collection('geotask_records').doc(clean.id).set(clean);
    } catch (e) {
      console.error('Save record Firestore error:', e);
      showToast('Không ghi được lên Firebase (kiểm tra Rules).');
    }
  }
}

async function deleteRecordFromCloud(recId) {
  saveLocalCache();
  if (db) {
    try {
      await db.collection('geotask_records').doc(recId).delete();
    } catch (e) {
      console.error('Delete record Firestore error:', e);
    }
  }
}

function addSystemLog(action) {
  const entry = {
    id: 'log-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
    ts: Date.now(),
    time: nowTimeStr(),
    user: state.currentUser ? state.currentUser.fullName : 'Hệ thống',
    action
  };
  state.logs.unshift(entry);
  if (state.logs.length > 200) state.logs = state.logs.slice(0, 200);
  saveLocalCache();
  renderSystemLogs();
  if (db) {
    db.collection('geotask_logs').doc(entry.id).set(entry).catch(() => {});
  }
}

function manualSyncNow(verbose) {
  if (db) {
    if (verbose) showToast('Đang kết nối Realtime với Firebase Firestore.');
    initFirebaseRealtime();
  } else {
    showToast('Chưa bật Firebase — vào tab Drive & Đồng bộ để kiểm tra.');
  }
}

function switchAuthTab(tab) {
  const isLogin = tab === 'login';
  document.getElementById('login-form').classList.toggle('hidden', !isLogin);
  document.getElementById('register-form').classList.toggle('hidden', isLogin);
  document.getElementById('auth-tab-login').className = isLogin
    ? 'py-2 rounded-lg bg-white text-teal-800 shadow-sm cursor-pointer transition'
    : 'py-2 rounded-lg text-slate-500 hover:text-slate-700 cursor-pointer transition';
  document.getElementById('auth-tab-register').className = !isLogin
    ? 'py-2 rounded-lg bg-white text-teal-800 shadow-sm cursor-pointer transition'
    : 'py-2 rounded-lg text-slate-500 hover:text-slate-700 cursor-pointer transition';
  const err1 = document.getElementById('login-error');
  const err2 = document.getElementById('register-error');
  const ok2 = document.getElementById('register-success');
  if (err1) err1.classList.add('hidden');
  if (err2) err2.classList.add('hidden');
  if (ok2) ok2.classList.add('hidden');
}

function togglePasswordVisibility(inputId, btn) {
  const el = document.getElementById(inputId);
  if (!el) return;
  if (el.type === 'password') {
    el.type = 'text';
    btn.textContent = '🙈';
  } else {
    el.type = 'password';
    btn.textContent = '👁️';
  }
}

function renderQuickLoginButtons() {
  // Đã gỡ bỏ chức năng đăng nhập nhanh
}

function logout() {
  state.currentUser = null;
  localStorage.removeItem(STORAGE_KEYS.SESSION);
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
}

function enterApp() {
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  document.getElementById('current-user-name').textContent = state.currentUser.fullName;
  document.getElementById('current-user-role').textContent = ROLE_LABELS[state.currentUser.role] || state.currentUser.role;

  const isAdmin = state.currentUser.role === 'admin';
  document.querySelectorAll('.admin-only').forEach(el => {
    el.classList.toggle('hidden', !isAdmin);
  });
  const isCTV = state.currentUser.role === 'ctv';
  document.querySelectorAll('.finance-col').forEach(el => {
    el.classList.toggle('hidden', isCTV);
  });

  populateSelectOptions();
  populateCloudConfigForm();
  renderRecords();
  renderCompletedRecords();
  renderSystemLogs();
  renderUsersList();
  loadTemplateContent();
}

function switchMainTab(tabName) {
  const tabs = ['records', 'completed', 'editor', 'todos', 'cloud', 'audit', 'users'];
  tabs.forEach(t => {
    const sec = document.getElementById('tab-' + t);
    const nav = document.getElementById('nav-' + t);
    if (sec) sec.classList.toggle('hidden', t !== tabName);
    if (nav) {
      if (t === tabName) {
        nav.classList.add('tab-active');
        nav.classList.remove('text-slate-300', 'hover:bg-slate-800');
      } else {
        nav.classList.remove('tab-active');
        nav.classList.add('text-slate-300', 'hover:bg-slate-800');
      }
    }
  });
  if (tabName === 'editor') loadTemplateContent();
  if (tabName === 'completed') renderCompletedRecords();
  if (tabName === 'audit') renderSystemLogs();
  if (tabName === 'users') renderUsersList();
}

function switchViewMode(mode) {
  state.viewMode = mode;
  document.getElementById('view-table-container').classList.toggle('hidden', mode !== 'table');
  document.getElementById('view-timeline-container').classList.toggle('hidden', mode !== 'timeline');
  document.getElementById('btn-view-table').className = mode === 'table' ? 'px-3 py-2 bg-slate-800 text-white cursor-pointer' : 'px-3 py-2 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer';
  document.getElementById('btn-view-timeline').className = mode === 'timeline' ? 'px-3 py-2 bg-slate-800 text-white cursor-pointer' : 'px-3 py-2 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer';
  renderRecords();
}

function setQuickFilter(filter) {
  state.quickFilter = filter;
  ['all', 'green', 'due_soon', 'overdue', 'pinned'].forEach(k => {
    const el = document.getElementById('kpi-' + k);
    if (!el) return;
    el.classList.toggle('ring-2', k === filter);
    el.classList.toggle('ring-teal-600', k === filter);
  });
  renderRecords();
}

function populateSelectOptions() {
  const assigneeFilter = document.getElementById('filter-assignee');
  const recAssignee = document.getElementById('rec-assignee');
  const recStage = document.getElementById('rec-stage');
  const edRec = document.getElementById('editor-record-select');

  if (assigneeFilter) {
    const cur = assigneeFilter.value;
    assigneeFilter.innerHTML = '<option value="">Tất cả cán bộ</option>' +
      state.users.map(u => `<option value="${u.username}">${u.fullName}</option>`).join('');
    assigneeFilter.value = cur;
  }
  if (recAssignee) {
    recAssignee.innerHTML = state.users.map(u => `<option value="${u.username}">${u.fullName}</option>`).join('');
  }
  if (recStage) {
    recStage.innerHTML = WORKFLOW_STAGES.map(s => `<option value="${s}">${s}</option>`).join('');
  }
  if (edRec) {
    const cur = edRec.value;
    edRec.innerHTML = state.records.map(r => `<option value="${r.id}">${r.code} — ${r.owner} (${r.type})</option>`).join('');
    if (cur) edRec.value = cur;
  }
}

function getUserName(username) {
  const u = state.users.find(x => x.username === username);
  return u ? u.fullName : (username || '---');
}

function getVisibleRecords(includeCompleted) {
  return state.records.filter(r => {
    if (includeCompleted ? !isRecordCompleted(r) : isRecordCompleted(r)) return false;
    if (state.currentUser && state.currentUser.role === 'ctv') {
      return r.assignee === state.currentUser.username || (r.ctv || '').includes(state.currentUser.fullName);
    }
    return true;
  });
}

function renderRecords() {
  const activeAll = getVisibleRecords(false);
  const completedAll = getVisibleRecords(true);

  let greenCount = 0, dueSoonCount = 0, overdueCount = 0, pinnedCount = 0;
  activeAll.forEach(r => {
    const days = getDaysRemaining(r.dueDate);
    if (days < 0) overdueCount++;
    else if (days <= 3) dueSoonCount++;
    else greenCount++;
    if (isRecordPinned(r)) pinnedCount++;
  });

  document.getElementById('nav-active-count').textContent = activeAll.length;
  document.getElementById('nav-completed-count').textContent = completedAll.length;
  document.getElementById('stat-total').textContent = activeAll.length;
  document.getElementById('stat-green').textContent = greenCount;
  document.getElementById('stat-due-soon').textContent = dueSoonCount;
  document.getElementById('stat-overdue').textContent = overdueCount;
  document.getElementById('stat-pinned').textContent = pinnedCount;
  document.getElementById('stat-pinned-top').textContent = pinnedCount;
  document.getElementById('stat-completed').textContent = completedAll.length;

  const urgentBanner = document.getElementById('urgent-banner');
  if (overdueCount + dueSoonCount > 0) {
    urgentBanner.classList.remove('hidden');
    document.getElementById('urgent-banner-desc').textContent =
      `Hiện có ${overdueCount} hồ sơ quá hạn và ${dueSoonCount} hồ sơ sắp đến hạn (≤ 3 ngày).`;
  } else {
    urgentBanner.classList.add('hidden');
  }

  const q = (document.getElementById('search-input').value || '').toLowerCase().trim();
  const fAssignee = document.getElementById('filter-assignee').value;
  const fType = document.getElementById('filter-type').value;

  const filtered = activeAll.filter(r => {
    const days = getDaysRemaining(r.dueDate);
    if (state.quickFilter === 'green' && days <= 3) return false;
    if (state.quickFilter === 'due_soon' && (days < 0 || days > 3)) return false;
    if (state.quickFilter === 'overdue' && days >= 0) return false;
    if (state.quickFilter === 'urgent' && days > 3) return false;
    if (state.quickFilter === 'pinned' && !isRecordPinned(r)) return false;
    if (fAssignee && r.assignee !== fAssignee) return false;
    if (fType && r.type !== fType) return false;
    if (q) {
      const hay = `${r.code} ${r.owner} ${r.phone} ${r.address} ${r.sheetNo} ${r.parcelNo} ${r.type}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => {
    const pinDiff = (isRecordPinned(b) ? 1 : 0) - (isRecordPinned(a) ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    return getDaysRemaining(a.dueDate) - getDaysRemaining(b.dueDate);
  });

  const isCTV = state.currentUser && state.currentUser.role === 'ctv';
  const tbody = document.getElementById('records-tbody');
  const empty = document.getElementById('empty-state');

  if (filtered.length === 0) {
    tbody.innerHTML = '';
    empty.classList.remove('hidden');
  } else {
    empty.classList.add('hidden');
    tbody.innerHTML = filtered.map(r => {
      const days = getDaysRemaining(r.dueDate);
      const rowCls = days < 0 ? 'record-row-red' : (days <= 3 ? 'record-row-yellow' : 'record-row-green');
      const badge = days < 0
        ? `<span class="px-2 py-0.5 rounded bg-rose-600 text-white font-bold text-[10px]">Quá ${Math.abs(days)}d</span>`
        : (days <= 3
          ? `<span class="px-2 py-0.5 rounded bg-amber-500 text-white font-bold text-[10px]">Còn ${days}d</span>`
          : `<span class="px-2 py-0.5 rounded bg-emerald-600 text-white font-bold text-[10px]">Còn ${days}d</span>`);
      const totalExp = (r.expenses || []).reduce((s, e) => s + Number(e.amount || 0), 0);
      const remain = Math.max(0, Number(r.totalFee || 0) - Number(r.paidFee || 0));
      const pinnedTag = isRecordPinned(r) ? `<span class="text-amber-600 font-bold ml-1">📌</span>` : '';

      return `
        <tr onclick="openDetailModal('${r.id}')" class="${rowCls} cursor-pointer transition">
          <td class="py-3 px-3.5">
            <div class="font-mono font-extrabold text-teal-800">${r.code}${pinnedTag}</div>
            <div class="text-[11px] text-slate-600 font-medium">${r.type}</div>
          </td>
          <td class="py-3 px-3.5">
            <div class="font-bold text-slate-900">${r.owner}</div>
            <div class="text-[11px] text-slate-500">${r.address || '---'}</div>
            ${r.phone ? `<div class="text-[10px] font-mono text-slate-500">📞 ${r.phone}</div>` : ''}
          </td>
          <td class="py-3 px-3.5 text-center font-mono font-semibold">${r.sheetNo || '-'}</td>
          <td class="py-3 px-3.5 text-center font-mono font-semibold">${r.parcelNo || '-'}</td>
          <td class="py-3 px-3.5">
            <div class="font-bold text-slate-800">${formatDateVN(r.dueDate)}</div>
            <div class="mt-0.5">${badge}</div>
          </td>
          <td class="py-3 px-3.5">
            <div class="text-[11px] font-semibold text-slate-800">${r.stage}</div>
            <div class="text-[10px] text-indigo-700 mt-0.5">👤 Của: <b>${r.sourceOwner || r.ctv || getUserName(r.assignee)}</b></div>
            <div class="text-[10px] text-teal-800">👉 Giao cho: <b>${getUserName(r.assignee)}</b></div>
            ${(() => {
              const pinnedNote = (r.notes || []).find(n => n.pinned) || (r.notes || [])[0];
              if (!pinnedNote) return '';
              return `<div class="mt-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] text-amber-900 truncate max-w-[230px]" title="${pinnedNote.text}">📝 <b>${pinnedNote.tag}:</b> ${pinnedNote.text}</div>`;
            })()}
          </td>
          <td class="py-3 px-3.5 finance-col ${isCTV ? 'hidden' : ''}">
            <div class="font-bold text-slate-800">${formatCurrency(r.totalFee)}</div>
            <div class="text-[10px] ${remain > 0 ? 'text-amber-700' : 'text-emerald-700'}">Nợ: ${formatCurrency(remain)}</div>
            <div class="text-[10px] text-rose-600">Chi: ${formatCurrency(totalExp)}</div>
          </td>
          <td class="py-3 px-3.5 text-right" onclick="event.stopPropagation()">
            <button onclick="openDetailModal('${r.id}')" class="px-2.5 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-[11px] font-semibold cursor-pointer">Chi tiết</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  const timelineEl = document.getElementById('view-timeline-container');
  timelineEl.innerHTML = `<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">` +
    filtered.map(r => {
      const days = getDaysRemaining(r.dueDate);
      const cls = days < 0 ? 'record-card-red' : (days <= 3 ? 'record-card-yellow' : 'record-card-green');
      return `
        <div onclick="openDetailModal('${r.id}')" class="${cls} p-4 rounded-xl shadow-sm cursor-pointer hover:shadow transition space-y-2 text-xs">
          <div class="flex items-center justify-between">
            <span class="font-mono font-extrabold text-teal-800">${r.code}</span>
            <span class="font-bold ${days < 0 ? 'text-rose-700' : 'text-slate-700'}">${formatDateVN(r.dueDate)} (${days < 0 ? 'Quá ' + Math.abs(days) + 'd' : 'Còn ' + days + 'd'})</span>
          </div>
          <div class="font-bold text-sm text-slate-900">${r.owner}</div>
          <div class="text-slate-600">${r.type} — Tờ ${r.sheetNo || '-'}, Thửa ${r.parcelNo || '-'}</div>
          <div class="text-[11px] text-slate-500">${r.address}</div>
          ${(() => {
            const pinnedNote = (r.notes || []).find(n => n.pinned) || (r.notes || [])[0];
            if (!pinnedNote) return '';
            return `<div class="px-2 py-1 rounded bg-amber-50 border border-amber-200 text-[10px] text-amber-900">📝 <b>${pinnedNote.tag}:</b> ${pinnedNote.text}</div>`;
          })()}
          <div class="pt-2 border-t border-slate-200/70 space-y-0.5 text-[11px]">
            <div class="font-semibold text-teal-900">${r.stage}</div>
            <div class="flex justify-between text-[10px]">
              <span class="text-indigo-700">Của: <b>${r.sourceOwner || r.ctv || getUserName(r.assignee)}</b></span>
              <span class="text-teal-800">Giao: <b>${getUserName(r.assignee)}</b></span>
            </div>
          </div>
        </div>
      `;
    }).join('') + `</div>`;
}

function renderCompletedRecords() {
  const list = getVisibleRecords(true);
  document.getElementById('completed-tab-total').textContent = list.length;
  const q = (document.getElementById('completed-search-input').value || '').toLowerCase().trim();
  const filtered = list.filter(r => !q || `${r.code} ${r.owner} ${r.address} ${r.type}`.toLowerCase().includes(q));
  const tbody = document.getElementById('completed-tbody');
  const empty = document.getElementById('completed-empty-state');
  const isCTV = state.currentUser && state.currentUser.role === 'ctv';

  if (filtered.length === 0) {
    tbody.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');
  tbody.innerHTML = filtered.map(r => {
    const totalExp = (r.expenses || []).reduce((s, e) => s + Number(e.amount || 0), 0);
    const profit = Number(r.totalFee || 0) - totalExp;
    return `
      <tr onclick="openDetailModal('${r.id}')" class="hover:bg-emerald-50/60 cursor-pointer">
        <td class="py-3 px-3.5"><div class="font-mono font-bold text-emerald-800">${r.code}</div><div class="text-[11px] text-slate-500">${r.type}</div></td>
        <td class="py-3 px-3.5"><div class="font-bold text-slate-900">${r.owner}</div><div class="text-[11px] text-slate-500">${r.address}</div></td>
        <td class="py-3 px-3.5 text-center font-mono">${r.sheetNo || '-'}</td>
        <td class="py-3 px-3.5 text-center font-mono">${r.parcelNo || '-'}</td>
        <td class="py-3 px-3.5"><span class="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded font-bold text-[10px]">Đã hoàn thành</span></td>
        <td class="py-3 px-3.5">${getUserName(r.assignee)}</td>
        <td class="py-3 px-3.5 finance-col ${isCTV ? 'hidden' : ''}"><div class="font-bold text-emerald-700">Lãi: ${formatCurrency(profit)}</div></td>
        <td class="py-3 px-3.5 text-right"><button onclick="event.stopPropagation(); openDetailModal('${r.id}')" class="px-2.5 py-1 bg-slate-800 text-white rounded text-[11px] cursor-pointer">Xem</button></td>
      </tr>
    `;
  }).join('');
}

function regenerateRecordCode() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const rnd = Math.floor(1000 + Math.random() * 9000);
  document.getElementById('rec-code').value = `HS-${ymd}-${rnd}`;
}

function setQuickDays(days) {
  document.getElementById('rec-days').value = days;
  calculateDueDate();
}

function calculateDueDate() {
  const recv = document.getElementById('rec-receive-date').value;
  const days = parseInt(document.getElementById('rec-days').value || '15', 10);
  if (!recv) return;
  const d = new Date(recv + 'T00:00:00');
  d.setDate(d.getDate() + days);
  document.getElementById('rec-due-date').value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function openCreateModal() {
  document.getElementById('record-modal-title').textContent = 'Tiếp nhận Hồ sơ Đất đai Mới';
  document.getElementById('rec-edit-id').value = '';
  document.getElementById('record-form').reset();
  regenerateRecordCode();
  const today = offsetDateStr(0);
  document.getElementById('rec-receive-date').value = today;
  document.getElementById('rec-days').value = 15;
  calculateDueDate();
  if (document.getElementById('rec-source-owner')) document.getElementById('rec-source-owner').value = state.currentUser ? state.currentUser.fullName : '';
  document.getElementById('rec-assignee').value = state.currentUser ? state.currentUser.username : 'trung';
  document.getElementById('rec-stage').value = WORKFLOW_STAGES[0];
  document.getElementById('record-modal').classList.remove('hidden');
}

function closeRecordModal() {
  document.getElementById('record-modal').classList.add('hidden');
}

document.getElementById('record-form')?.addEventListener('submit', async function (e) {
  e.preventDefault();
  const editId = document.getElementById('rec-edit-id').value;
  const code = document.getElementById('rec-code').value.trim();
  const owner = document.getElementById('rec-owner').value.trim();
  const address = document.getElementById('rec-address').value.trim();
  const initNote = document.getElementById('rec-initial-note').value.trim();

  if (editId) {
    const rec = state.records.find(r => r.id === editId);
    if (!rec) return;
    rec.code = code;
    rec.type = document.getElementById('rec-type').value;
    rec.owner = owner;
    rec.phone = document.getElementById('rec-phone').value.trim();
    rec.cccd = document.getElementById('rec-cccd').value.trim();
    rec.address = address;
    rec.sheetNo = document.getElementById('rec-sheet-no').value.trim();
    rec.parcelNo = document.getElementById('rec-parcel-no').value.trim();
    rec.area = document.getElementById('rec-area').value.trim();
    rec.receiveDate = document.getElementById('rec-receive-date').value;
    rec.days = Number(document.getElementById('rec-days').value || 15);
    rec.dueDate = document.getElementById('rec-due-date').value;
    rec.assignee = document.getElementById('rec-assignee').value;
    const soEl = document.getElementById('rec-source-owner');
    rec.sourceOwner = soEl ? soEl.value.trim() : (rec.sourceOwner || '');
    rec.ctv = document.getElementById('rec-ctv').value.trim();
    rec.stage = document.getElementById('rec-stage').value;
    rec.totalFee = Number(document.getElementById('rec-total-fee').value || 0);
    rec.paidFee = Number(document.getElementById('rec-paid-fee').value || 0);
    const dLink = document.getElementById('rec-drive-link').value.trim();
    if (dLink) rec.drive.url = dLink;
    rec.history.unshift({ time: nowTimeStr(), user: state.currentUser.fullName, action: 'Cập nhật thông tin hồ sơ.' });
    await saveRecordToCloud(rec);
    addSystemLog(`Cập nhật hồ sơ ${rec.code} (${rec.owner})`);
    showToast(`Đã cập nhật hồ sơ ${rec.code}`);
  } else {
    const rec = sanitizeRecord({
      id: 'rec-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      code,
      type: document.getElementById('rec-type').value,
      owner,
      phone: document.getElementById('rec-phone').value.trim(),
      cccd: document.getElementById('rec-cccd').value.trim(),
      address,
      sheetNo: document.getElementById('rec-sheet-no').value.trim(),
      parcelNo: document.getElementById('rec-parcel-no').value.trim(),
      area: document.getElementById('rec-area').value.trim(),
      receiveDate: document.getElementById('rec-receive-date').value,
      days: Number(document.getElementById('rec-days').value || 15),
      dueDate: document.getElementById('rec-due-date').value,
      assignee: document.getElementById('rec-assignee').value,
      sourceOwner: (document.getElementById('rec-source-owner') ? document.getElementById('rec-source-owner').value.trim() : '') || (state.currentUser ? state.currentUser.fullName : ''),
      ctv: document.getElementById('rec-ctv').value.trim(),
      stage: document.getElementById('rec-stage').value,
      totalFee: Number(document.getElementById('rec-total-fee').value || 0),
      paidFee: Number(document.getElementById('rec-paid-fee').value || 0),
      expenses: [],
      drive: buildDefaultDriveMeta(code, owner, address),
      notes: initNote ? [{ id: 'n-' + Date.now(), tag: 'Khẩn cấp', text: initNote, author: state.currentUser.fullName, time: nowTimeStr(), pinned: true }] : [],
      history: [{ time: nowTimeStr(), user: state.currentUser.fullName, action: `Tiếp nhận hồ sơ mới ${code}.` }]
    });
    const dLink = document.getElementById('rec-drive-link').value.trim();
    if (dLink) rec.drive.url = dLink;

    state.records.unshift(rec);
    await saveRecordToCloud(rec);
    addSystemLog(`Tiếp nhận hồ sơ mới ${rec.code} (${rec.owner})`);
    if (state.config && state.config.gasUrl) {
      showToast(`Đã lưu Firebase! Đang tạo thư mục Drive cho ${rec.code}...`);
      syncFolderToDrive(rec, false);
    } else {
      showToast(`Đã lưu Firebase (chưa nhập URL Apps Script nên chưa tự tạo thư mục Drive).`);
    }
  }

  closeRecordModal();
  populateSelectOptions();
  renderRecords();
  renderCompletedRecords();
});

function openDetailModal(recId) {
  const rec = state.records.find(r => r.id === recId);
  if (!rec) return;
  state.activeDetailId = rec.id;
  renderDetailModalContent(rec);
  document.getElementById('detail-modal').classList.remove('hidden');
}

function renderDetailModalContent(rec) {
  const days = getDaysRemaining(rec.dueDate);
  document.getElementById('det-code').textContent = rec.code;
  document.getElementById('det-title').textContent = rec.type;
  document.getElementById('det-owner').textContent = rec.owner;
  document.getElementById('det-phone').textContent = `${rec.phone || 'Chưa có SĐT'} • CCCD: ${rec.cccd || '---'}`;
  document.getElementById('det-parcel').textContent = `Tờ ${rec.sheetNo || '-'} • Thửa ${rec.parcelNo || '-'} • Diện tích: ${rec.area || '-'} m²`;
  document.getElementById('det-address').textContent = rec.address || '---';
  if (document.getElementById('det-source-owner')) document.getElementById('det-source-owner').textContent = rec.sourceOwner || rec.ctv || getUserName(rec.assignee);
  if (document.getElementById('det-assignee-name')) document.getElementById('det-assignee-name').textContent = getUserName(rec.assignee);
  document.getElementById('det-due').textContent = `${formatDateVN(rec.dueDate)} (${days < 0 ? 'Quá ' + Math.abs(days) + ' ngày' : 'Còn ' + days + ' ngày'})`;

  const badge = document.getElementById('det-deadline-badge');
  badge.textContent = isRecordCompleted(rec) ? 'ĐÃ HOÀN THÀNH' : (days < 0 ? `QUÁ ${Math.abs(days)} NGÀY` : `CÒN ${days} NGÀY`);
  badge.className = 'text-xs px-2 py-0.5 rounded text-white font-bold ' + (isRecordCompleted(rec) ? 'bg-emerald-600' : (days < 0 ? 'bg-rose-600' : (days <= 3 ? 'bg-amber-500' : 'bg-emerald-600')));

  document.getElementById('det-pinned-badge').classList.toggle('hidden', !isRecordPinned(rec));
  document.getElementById('btn-det-delete').classList.toggle('hidden', !(state.currentUser && state.currentUser.role === 'admin'));

  document.getElementById('det-stage-buttons').innerHTML = WORKFLOW_STAGES.map(s => {
    const active = rec.stage === s;
    return `<button type="button" onclick="openStageAssignModal('${s.replace(/'/g, "\\'")}')" class="w-full text-left px-3 py-2 rounded-lg border font-semibold transition cursor-pointer ${active ? 'bg-teal-700 text-white border-teal-700' : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'}">${active ? '✓ ' : ''}${s}</button>`;
  }).join('');

  const driveOpenBtn = document.getElementById('det-drive-open');
  if (driveOpenBtn) {
    driveOpenBtn.href = (rec.drive && rec.drive.url) ? rec.drive.url : '#';
    driveOpenBtn.title = (rec.drive && rec.drive.url)
      ? ('Mở đúng thư mục hồ sơ: ' + (rec.drive.parentName || rec.code))
      : 'Chưa có link thư mục riêng — bấm để tự tạo/lấy đúng thư mục của hồ sơ';
  }
  const completeBtn = document.getElementById('det-complete-btn');
  if (completeBtn) {
    const isStep5 = rec.stage === WORKFLOW_STAGES[4];
    completeBtn.disabled = !isStep5;
    completeBtn.className = isStep5
      ? 'px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg cursor-pointer'
      : 'px-3.5 py-2 bg-slate-200 text-slate-400 text-xs font-bold rounded-lg cursor-not-allowed';
    completeBtn.title = isStep5
      ? 'Xác nhận hoàn thành và đóng hồ sơ'
      : 'Chỉ bấm được khi hồ sơ đã chuyển sang bước 5: Hoàn thành & Trả kết quả';
  }
  document.getElementById('det-drive-tree').innerHTML = `<div class="font-bold text-teal-800">📁 ${rec.drive.parentName}</div>` +
    (rec.drive.subfolders || []).map(sf => `<div class="pl-4 text-slate-600">├── 📂 ${sf}</div>`).join('');

  const filesEl = document.getElementById('det-uploaded-files');
  filesEl.innerHTML = (rec.drive.files || []).length === 0
    ? '<div class="text-slate-400 text-[11px]">Chưa có tệp nào được ghi nhận.</div>'
    : rec.drive.files.map(f => `<div class="flex items-center justify-between bg-white px-2.5 py-1.5 rounded border border-slate-200"><a href="${f.url || '#'}" target="_blank" class="text-teal-700 font-semibold truncate hover:underline">📎 ${f.name}</a><span class="text-[10px] text-slate-400">${f.subfolder || ''}</span></div>`).join('');

  const isCTV = state.currentUser && state.currentUser.role === 'ctv';
  document.getElementById('det-finance-section').classList.toggle('hidden', isCTV);
  if (!isCTV) {
    const totalExp = (rec.expenses || []).reduce((s, e) => s + Number(e.amount || 0), 0);
    const remain = Math.max(0, Number(rec.totalFee || 0) - Number(rec.paidFee || 0));
    const profit = Number(rec.totalFee || 0) - totalExp;
    document.getElementById('fin-total-rev').textContent = formatCurrency(rec.totalFee);
    document.getElementById('fin-remain-rev').textContent = formatCurrency(remain);
    document.getElementById('fin-total-exp').textContent = formatCurrency(totalExp);
    document.getElementById('fin-net-profit').textContent = formatCurrency(profit);

    document.getElementById('det-expenses-list').innerHTML = (rec.expenses || []).map((e, idx) => `
      <div class="flex items-center justify-between bg-white px-2.5 py-1.5 rounded border border-slate-200 text-[11px]">
        <div><b>${e.name}</b> <span class="text-slate-400">(${e.time})</span></div>
        <div class="flex items-center gap-2">
          <span class="font-bold text-rose-600">-${formatCurrency(e.amount)}</span>
          <button onclick="removeRecordExpense(${idx})" class="text-slate-400 hover:text-rose-600 cursor-pointer">✕</button>
        </div>
      </div>
    `).join('');
  }

  document.getElementById('det-notes-list').innerHTML = (rec.notes || []).length === 0
    ? '<div class="text-slate-400 text-[11px]">Chưa có ghi chú nội bộ.</div>'
    : rec.notes.map((n, idx) => `
      <div class="p-2.5 rounded-lg border ${n.pinned ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'} space-y-1">
        <div class="flex items-center justify-between">
          <span class="px-2 py-0.5 rounded text-[10px] font-bold ${NOTE_TAGS[n.tag] || 'bg-slate-100 text-slate-700'}">${n.tag}</span>
          <div class="flex items-center gap-2 text-[10px] text-slate-500">
            <span>${n.author} • ${n.time}</span>
            <button onclick="togglePinNote(${idx})" title="Ghim ghi chú" class="cursor-pointer ${n.pinned ? 'text-amber-600 font-bold' : 'text-slate-400'}">📌</button>
          </div>
        </div>
        <div class="text-slate-800">${n.text}</div>
      </div>
    `).join('');

  document.getElementById('det-history-list').innerHTML = (rec.history || []).map(h => `
    <div class="text-[11px]">
      <div class="text-slate-800 font-medium">${h.action}</div>
      <div class="text-[10px] text-slate-400">${h.user} • ${h.time}</div>
    </div>
  `).join('');
}

function closeDetailModal() {
  state.activeDetailId = null;
  document.getElementById('detail-modal').classList.add('hidden');
}


function openStageAssignModal(stage) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  document.getElementById('sa-target-stage').value = stage;
  document.getElementById('sa-stage-label').textContent = stage;
  const sel = document.getElementById('sa-assignee');
  sel.innerHTML = state.users.map(u => `<option value="${u.username}">${u.fullName} (${ROLE_LABELS[u.role] || u.role})</option>`).join('');
  sel.value = rec.assignee || (state.currentUser ? state.currentUser.username : 'trung');
  document.getElementById('sa-note').value = '';
  document.getElementById('stage-assign-modal').classList.remove('hidden');
}

document.getElementById('stage-assign-form')?.addEventListener('submit', async function (e) {
  e.preventDefault();
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const newStage = document.getElementById('sa-target-stage').value;
  const newAssignee = document.getElementById('sa-assignee').value;
  const noteText = document.getElementById('sa-note').value.trim();

  const oldAssigneeName = getUserName(rec.assignee);
  const newAssigneeName = getUserName(newAssignee);

  rec.stage = newStage;
  rec.assignee = newAssignee;
  rec.history = rec.history || [];
  rec.history.unshift({
    time: nowTimeStr(),
    user: state.currentUser ? state.currentUser.fullName : 'Hệ thống',
    action: `Chuyển bước: ${newStage} — Giao cho: ${newAssigneeName}${oldAssigneeName !== newAssigneeName ? ' (từ ' + oldAssigneeName + ')' : ''}${noteText ? ' • Ghi chú: ' + noteText : ''}`
  });

  if (noteText) {
    rec.notes = rec.notes || [];
    rec.notes.unshift({
      id: 'n-' + Date.now(),
      tag: 'Nội nghiệp',
      text: `[Chuyển bước] ${noteText} (Giao: ${newAssigneeName})`,
      author: state.currentUser ? state.currentUser.fullName : 'Hệ thống',
      time: nowTimeStr(),
      pinned: true
    });
  }

  document.getElementById('stage-assign-modal').classList.add('hidden');
  await saveRecordToCloud(rec);
  addSystemLog(`Chuyển bước ${rec.code} → ${newStage} (Giao: ${newAssigneeName})`);
  renderDetailModalContent(rec);
  renderRecords();
  renderCompletedRecords();
  showToast(`✅ Đã chuyển bước & giao cho ${newAssigneeName}!`);
});

async function setRecordStage(stage) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  rec.stage = stage;
  rec.history.unshift({ time: nowTimeStr(), user: state.currentUser.fullName, action: `Chuyển bước xử lý: ${stage}` });
  await saveRecordToCloud(rec);
  renderDetailModalContent(rec);
  renderRecords();
  renderCompletedRecords();
  showToast('Đã cập nhật bước xử lý.');
}

function openInlineDeadlineEdit() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  document.getElementById('det-due-input').value = rec.dueDate;
  document.getElementById('det-due-view').classList.add('hidden');
  document.getElementById('det-due-edit').classList.remove('hidden');
  document.getElementById('det-due-edit').classList.add('flex');
}

function cancelInlineDeadlineEdit() {
  document.getElementById('det-due-view').classList.remove('hidden');
  document.getElementById('det-due-edit').classList.add('hidden');
  document.getElementById('det-due-edit').classList.remove('flex');
}

async function saveInlineDeadlineEdit() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const newDue = document.getElementById('det-due-input').value;
  if (!newDue) return;
  rec.dueDate = newDue;
  rec.history.unshift({ time: nowTimeStr(), user: state.currentUser.fullName, action: `Đổi hạn trả KQ thành ${formatDateVN(newDue)}` });
  cancelInlineDeadlineEdit();
  await saveRecordToCloud(rec);
  renderDetailModalContent(rec);
  renderRecords();
  showToast('Đã cập nhật hạn trả kết quả.');
}

async function quickExtendDetail(days) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const d = new Date((rec.dueDate || offsetDateStr(0)) + 'T00:00:00');
  d.setDate(d.getDate() + days);
  rec.dueDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  rec.history.unshift({ time: nowTimeStr(), user: state.currentUser.fullName, action: `Gia hạn thêm ${days} ngày (mới: ${formatDateVN(rec.dueDate)})` });
  await saveRecordToCloud(rec);
  renderDetailModalContent(rec);
  renderRecords();
  showToast(`Đã gia hạn thêm ${days} ngày.`);
}

function toggleEditRevenueBox() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const box = document.getElementById('det-rev-edit-box');
  box.classList.toggle('hidden');
  document.getElementById('det-edit-total-fee').value = rec.totalFee || 0;
  document.getElementById('det-edit-paid-fee').value = rec.paidFee || 0;
}

async function saveRevenueEdit() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  rec.totalFee = Number(document.getElementById('det-edit-total-fee').value || 0);
  rec.paidFee = Number(document.getElementById('det-edit-paid-fee').value || 0);
  rec.history.unshift({ time: nowTimeStr(), user: state.currentUser.fullName, action: `Cập nhật thu khách: ${formatCurrency(rec.totalFee)} (đã thu ${formatCurrency(rec.paidFee)})` });
  document.getElementById('det-rev-edit-box').classList.add('hidden');
  await saveRecordToCloud(rec);
  renderDetailModalContent(rec);
  renderRecords();
  showToast('Đã cập nhật doanh thu.');
}

async function addRecordExpense() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const name = document.getElementById('exp-name-input').value.trim();
  const amount = Number(document.getElementById('exp-amount-input').value || 0);
  if (!name || amount <= 0) return showToast('Nhập tên khoản chi và số tiền > 0');
  rec.expenses.unshift({ id: 'exp-' + Date.now(), name, amount, author: state.currentUser.fullName, time: nowTimeStr() });
  rec.history.unshift({ time: nowTimeStr(), user: state.currentUser.fullName, action: `Thêm chi phí: ${name} (${formatCurrency(amount)})` });
  document.getElementById('exp-name-input').value = '';
  document.getElementById('exp-amount-input').value = '';
  await saveRecordToCloud(rec);
  renderDetailModalContent(rec);
  renderRecords();
}

async function removeRecordExpense(idx) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  rec.expenses.splice(idx, 1);
  await saveRecordToCloud(rec);
  renderDetailModalContent(rec);
  renderRecords();
}

async function addRecordNote() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const tag = document.getElementById('det-note-tag').value;
  const text = document.getElementById('det-note-input').value.trim();
  if (!text) return;
  rec.notes.unshift({ id: 'n-' + Date.now(), tag, text, author: state.currentUser.fullName, time: nowTimeStr(), pinned: tag === 'Khẩn cấp' });
  document.getElementById('det-note-input').value = '';
  await saveRecordToCloud(rec);
  renderDetailModalContent(rec);
  renderRecords();
}

async function togglePinNote(idx) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec || !rec.notes[idx]) return;
  rec.notes[idx].pinned = !rec.notes[idx].pinned;
  await saveRecordToCloud(rec);
  renderDetailModalContent(rec);
  renderRecords();
}

async function openRecordDriveFolder(e) {
  if (e) e.preventDefault();
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  if (rec.drive && rec.drive.url) {
    window.open(rec.drive.url, '_blank', 'noopener');
    return;
  }
  showToast(`Đang lấy / tạo đúng thư mục Drive cho hồ sơ ${rec.code}...`);
  const ok = await syncFolderToDrive(rec, true);
  if (ok && rec.drive && rec.drive.url) {
    const btn = document.getElementById('det-drive-open');
    if (btn) btn.href = rec.drive.url;
    window.open(rec.drive.url, '_blank', 'noopener');
  } else {
    showToast('Chưa lấy được link thư mục riêng của hồ sơ. Vui lòng kiểm tra Google Apps Script!');
  }
}

async function markDetailCompleted() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  if (rec.stage !== WORKFLOW_STAGES[4]) {
    showToast('⚠️ Chỉ có thể bấm Hoàn thành khi hồ sơ đang ở bước 5: Hoàn thành & Trả kết quả!');
    return;
  }
  await setRecordStage(WORKFLOW_STAGES[4]);
  closeDetailModal();
}

async function deleteDetailRecord() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  if (!confirm(`Xóa vĩnh viễn hồ sơ ${rec.code} (${rec.owner})?`)) return;
  state.records = state.records.filter(r => r.id !== rec.id);
  await deleteRecordFromCloud(rec.id);
  addSystemLog(`Xóa hồ sơ ${rec.code} (${rec.owner})`);
  closeDetailModal();
  renderRecords();
  renderCompletedRecords();
  showToast(`Đã xóa hồ sơ ${rec.code}.`);
}

function editCurrentDetail() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  closeDetailModal();
  document.getElementById('record-modal-title').textContent = `Sửa hồ sơ ${rec.code}`;
  document.getElementById('rec-edit-id').value = rec.id;
  document.getElementById('rec-code').value = rec.code;
  document.getElementById('rec-type').value = rec.type;
  document.getElementById('rec-owner').value = rec.owner;
  document.getElementById('rec-phone').value = rec.phone || '';
  document.getElementById('rec-cccd').value = rec.cccd || '';
  document.getElementById('rec-address').value = rec.address || '';
  document.getElementById('rec-sheet-no').value = rec.sheetNo || '';
  document.getElementById('rec-parcel-no').value = rec.parcelNo || '';
  document.getElementById('rec-area').value = rec.area || '';
  document.getElementById('rec-receive-date').value = rec.receiveDate || offsetDateStr(0);
  document.getElementById('rec-days').value = rec.days || 15;
  document.getElementById('rec-due-date').value = rec.dueDate || offsetDateStr(15);
  document.getElementById('rec-assignee').value = rec.assignee || 'trung';
  if (document.getElementById('rec-source-owner')) document.getElementById('rec-source-owner').value = rec.sourceOwner || rec.ctv || '';
  document.getElementById('rec-ctv').value = rec.ctv || '';
  document.getElementById('rec-stage').value = rec.stage || WORKFLOW_STAGES[0];
  document.getElementById('rec-total-fee').value = rec.totalFee || 0;
  document.getElementById('rec-paid-fee').value = rec.paidFee || 0;
  document.getElementById('rec-drive-link').value = (rec.drive && rec.drive.url) ? rec.drive.url : '';
  document.getElementById('record-modal').classList.remove('hidden');
}


async function syncFolderToDrive(rec, silent = false) {
  const gasUrl = ((state.config && state.config.gasUrl) || (typeof DEFAULT_GAS_URL !== 'undefined' ? DEFAULT_GAS_URL : '')).trim();
  if (!gasUrl) {
    if (!silent) {
      showToast('Chưa cấu hình URL Google Apps Script trong tab Drive & Đồng bộ!');
    }
    return false;
  }
  try {
    if (!silent) showToast(`Đang tạo thư mục Drive cho ${rec.code}...`);
    const res = await fetch(gasUrl, {
      method: 'POST',
      body: JSON.stringify({
        action: 'createRecordAndFolder',
        rootFolderId: DEFAULT_DRIVE_FOLDER_ID,
        record: rec
      })
    });
    const json = await res.json();
    if (json && json.status === 'ok' && json.folderUrl) {
      rec.drive = rec.drive || buildDefaultDriveMeta(rec.code, rec.owner, rec.address);
      rec.drive.url = json.folderUrl;
      rec.history = rec.history || [];
      rec.history.unshift({
        time: nowTimeStr(),
        user: state.currentUser ? state.currentUser.fullName : 'Hệ thống',
        action: `Đã tạo thư mục Google Drive: ${rec.drive.parentName}`
      });
      await saveRecordToCloud(rec);
      if (state.activeDetailId === rec.id) {
        renderDetailModalContent(rec);
      }
      if (!silent) showToast(`✅ Đã tạo thư mục Drive cho ${rec.code}!`);
      return true;
    } else {
      if (!silent) showToast(`Lỗi tạo Drive: ${(json && json.message) || 'Không rõ'}`);
      return false;
    }
  } catch (e) {
    console.error('Drive create folder error:', e);
    if (!silent) showToast('Không gọi được Google Apps Script (kiểm tra URL hoặc quyền Deploy: Anyone).');
    return false;
  }
}

async function createDriveFolderForCurrentDetail() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  await syncFolderToDrive(rec, false);
}

async function uploadFilesToDrive() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const input = document.getElementById('det-file-input');
  const subfolder = document.getElementById('det-upload-subfolder').value;
  if (!input.files || input.files.length === 0) return showToast('Vui lòng chọn file trước khi tải lên.');
  const gasUrl = state.config.gasUrl;
  if (!gasUrl) {
    Array.from(input.files).forEach(f => {
      rec.drive.files.unshift({ name: f.name, subfolder, url: rec.drive.url || DEFAULT_DRIVE_FOLDER_URL, time: nowTimeStr() });
    });
    input.value = '';
    await saveRecordToCloud(rec);
    renderDetailModalContent(rec);
    return showToast('Đã lưu tên tệp. Nhập URL Apps Script để tải file thật lên Drive.');
  }
  showToast('Đang tải file lên Google Drive...');
  for (const file of Array.from(input.files)) {
    const base64 = await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.readAsDataURL(file);
    });
    try {
      const res = await fetch(gasUrl, {
        method: 'POST',
        body: JSON.stringify({
          action: 'uploadFile',
          rootFolderId: DEFAULT_DRIVE_FOLDER_ID,
          folderName: rec.drive.parentName,
          subfolder,
          fileName: file.name,
          mimeType: file.type,
          base64Data: base64
        })
      });
      const json = await res.json();
      if (json.status === 'ok') {
        rec.drive.files.unshift({ name: file.name, subfolder, url: json.fileUrl, time: nowTimeStr() });
      }
    } catch (e) {
      console.error('Upload error:', e);
    }
  }
  input.value = '';
  await saveRecordToCloud(rec);
  renderDetailModalContent(rec);
  showToast('Tải file lên Drive hoàn tất!');
}

function sendZaloDigest() {
  const urgent = getVisibleRecords(false).filter(r => getDaysRemaining(r.dueDate) <= 3);
  const text = urgent.length === 0
    ? '✅ Không có hồ sơ nào quá hạn hoặc sắp đến hạn.'
    : '⚠️ CẢNH BÁO HỒ SƠ GẤP (GeoTask Pro):\n' + urgent.map(r => `- ${r.code} | ${r.owner} (${r.type}) | Hạn: ${formatDateVN(r.dueDate)} | PT: ${getUserName(r.assignee)}`).join('\n');
  navigator.clipboard.writeText(text).then(() => showToast('Đã copy danh sách nhắc hạn Zalo!'));
}

function copyZaloSingleDetail() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const text = `📌 Hồ sơ ${rec.code} — ${rec.owner} (${rec.type})\nThửa ${rec.parcelNo || '-'}, Tờ ${rec.sheetNo || '-'} — ${rec.address}\nBước: ${rec.stage} | Hạn: ${formatDateVN(rec.dueDate)}`;
  navigator.clipboard.writeText(text).then(() => showToast('Đã copy thông tin hồ sơ để dán Zalo!'));
}

function exportToExcel() {
  if (typeof XLSX === 'undefined') return showToast('Thiếu thư viện xuất Excel.');
  const rows = state.records.map(r => ({
    'Mã HS': r.code,
    'Loại thủ tục': r.type,
    'Chủ sử dụng đất': r.owner,
    'SĐT': r.phone,
    'Địa chỉ': r.address,
    'Tờ': r.sheetNo,
    'Thửa': r.parcelNo,
    'Diện tích (m2)': r.area,
    'Ngày nhận': formatDateVN(r.receiveDate),
    'Hạn trả KQ': formatDateVN(r.dueDate),
    'Bước xử lý': r.stage,
    'Hồ sơ của ai': r.sourceOwner || r.ctv || getUserName(r.assignee),
    'Đang giao cho': getUserName(r.assignee),
    'Ghi chú mới nhất': ((r.notes || []).find(n => n.pinned) || (r.notes || [])[0] || {}).text || '',
    'Tổng phí': r.totalFee,
    'Đã thu': r.paidFee
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'HoSoDatDai');
  XLSX.writeFile(wb, `GeoTask_HoSo_${offsetDateStr(0)}.xlsx`);
  showToast('Đã xuất file Excel thành công!');
}

function openTemplateForDetail() {
  const id = state.activeDetailId;
  closeDetailModal();
  switchMainTab('editor');
  if (id) {
    document.getElementById('editor-record-select').value = id;
    loadTemplateContent();
  }
}

function loadTemplateContent() {
  const recSel = document.getElementById('editor-record-select');
  const tplSel = document.getElementById('editor-template-select');
  const area = document.getElementById('a4-editor-area');
  if (!area || !tplSel) return;

  const recId = recSel ? recSel.value : '';
  const tpl = tplSel.value;
  const rec = state.records.find(r => r.id === recId) || state.records[0] || {};
  refreshCustomTemplatesDropdown();
  renderDocComponents();
  fillExtraFieldsInputs(rec);
  if (tpl && tpl.startsWith('custom:')) {
    const cid = tpl.replace('custom:', '');
    const found = getCustomTemplates().find(t => t.id === cid);
    if (found) { area.innerHTML = found.html; return; }
  }
  const ex = rec.extra || {};
  const coOwnerLine = ex.coOwner ? `<p><b>Người đồng sở hữu / Liên quan:</b> ${ex.coOwner}${ex.coCccd ? ' &nbsp;&nbsp; <b>CCCD:</b> ' + ex.coCccd : ''}${ex.relation ? ' &nbsp;&nbsp; <b>Quan hệ:</b> ' + ex.relation : ''}</p>` : '';
  const gcnLine = (ex.gcnSerial || ex.gcnDate) ? `<p><b>Giấy chứng nhận đã cấp:</b> Số phát hành <b>${ex.gcnSerial || '....'}</b>${ex.gcnDate ? ', ngày cấp <b>' + ex.gcnDate + '</b>' : ''}.</p>` : '';
  const today = new Date();
  const d = String(today.getDate()).padStart(2, '0');
  const m = String(today.getMonth() + 1).padStart(2, '0');
  const y = today.getFullYear();
  const owner = rec.owner || '...........................';
  const cccd = rec.cccd || '...........................';
  const phone = rec.phone || '...........................';
  const address = rec.address || '...........................';
  const sheetNo = rec.sheetNo || '....';
  const parcelNo = rec.parcelNo || '....';
  const areaM2 = rec.area || '....';
  const code = rec.code || '........';
  const type = rec.type || '........................';
  const assignee = getUserName(rec.assignee);
  const dueDate = formatDateVN(rec.dueDate);

  const header = `
    <div style="text-align:center; font-weight:bold; margin-bottom:16px;">
      <div style="font-size:12pt;">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
      <div style="font-size:12pt; text-decoration:underline;">Độc lập - Tự do - Hạnh phúc</div>
    </div>
  `;
  const signRight = `
    <div style="margin-top:24px; text-align:right;">
      <div style="font-style:italic;">Ngày ${d} tháng ${m} năm ${y}</div>
      <div style="font-weight:bold; margin-top:6px;">NGƯỜI LÀM ĐƠN / NGƯỜI KÝ</div>
      <div style="font-style:italic; font-size:11pt;">(Ký, ghi rõ họ tên)</div>
      <div style="height:55px;"></div>
      <div style="font-weight:bold;">${owner}</div>
    </div>
  `;

  if (tpl === 'mau11') {
    area.innerHTML = `${header}
      <h2 style="text-align:center; font-size:14pt; margin:14px 0 4px;">ĐƠN ĐĂNG KÝ BIẾN ĐỘNG ĐẤT ĐAI, TÀI SẢN GẮN LIỀN VỚI ĐẤT</h2>
      <p style="text-align:center; font-style:italic; margin-top:0;">(Mẫu số 11/ĐK ban hành kèm theo Nghị định số 101/2024/NĐ-CP)</p>
      <p><b>Kính gửi:</b> Chi nhánh Văn phòng Đăng ký đất đai</p>
      <p><b>1. Người sử dụng đất, chủ sở hữu tài sản gắn liền với đất:</b> ${owner}</p>
      <p><b>2. Giấy tờ nhân thân (CCCD/CMND):</b> ${cccd} &nbsp;&nbsp;&nbsp; <b>Số điện thoại:</b> ${phone}</p>
      <p><b>3. Địa chỉ liên hệ / Thường trú:</b> ${address}</p>
      ${coOwnerLine}${gcnLine}<p><b>4. Nội dung đăng ký biến động:</b> ${type}</p>
      <p><b>5. Thông tin thửa đất đăng ký biến động:</b> Thửa đất số <b>${parcelNo}</b>, tờ bản đồ số <b>${sheetNo}</b>, diện tích <b>${areaM2} m²</b>, tại địa chỉ: ${address}.</p>
      <p><b>6. Giấy tờ nộp kèm theo đơn:</b> Bản gốc Giấy chứng nhận đã cấp; bản sao CCCD; hồ sơ kỹ thuật thửa đất (nếu có).</p>
      <p>Tôi xin cam đoan nội dung kê khai trên đơn là hoàn toàn đúng sự thật và chịu trách nhiệm trước pháp luật.</p>
      ${signRight}`;
  } else if (tpl === 'mau04') {
    area.innerHTML = `${header}
      <h2 style="text-align:center; font-size:14pt; margin:14px 0 4px;">ĐƠN ĐĂNG KÝ ĐẤT ĐAI, TÀI SẢN GẮN LIỀN VỚI ĐẤT</h2>
      <p style="text-align:center; font-style:italic; margin-top:0;">(Mẫu số 04/ĐK — Cấp GCN lần đầu theo Nghị định 101/2024/NĐ-CP)</p>
      <p><b>Kính gửi:</b> Ủy ban nhân dân xã/phường .................................</p>
      <p><b>1. Người sử dụng đất:</b> ${owner}</p>
      <p><b>2. Số CCCD:</b> ${cccd} &nbsp;&nbsp;&nbsp; <b>SĐT:</b> ${phone}</p>
      <p><b>3. Địa chỉ thường trú:</b> ${address}</p>
      <p><b>4. Thửa đất đề nghị đăng ký:</b> Thửa số <b>${parcelNo}</b>, tờ bản đồ số <b>${sheetNo}</b>, diện tích <b>${areaM2} m²</b>.</p>
      <p><b>5. Địa chỉ thửa đất:</b> ${address}</p>
      <p><b>6. Mục đích &amp; Nguồn gốc sử dụng đất:</b> ${ex.purpose || '....................'} — ${ex.origin || '..................................................'}</p>
      <p><b>7. Tình trạng tranh chấp:</b> Sử dụng ổn định, không có tranh chấp.</p>
      ${signRight}`;
  } else if (tpl === 'dinhchinh') {
    area.innerHTML = `${header}
      <h2 style="text-align:center; font-size:14pt; margin:14px 0 4px;">ĐƠN ĐỀ NGHỊ ĐÍNH CHÍNH GIẤY CHỨNG NHẬN</h2>
      <p style="text-align:center; font-style:italic; margin-top:0;">(Đính chính sai sót thông tin trên GCN quyền sử dụng đất, quyền sở hữu tài sản gắn liền với đất)</p>
      <p><b>Kính gửi:</b> Chi nhánh Văn phòng Đăng ký đất đai</p>
      <p><b>1. Người sử dụng đất:</b> ${owner}</p>
      <p><b>2. Số CCCD/CMND:</b> ${cccd} &nbsp;&nbsp;&nbsp; <b>Số điện thoại:</b> ${phone}</p>
      <p><b>3. Địa chỉ liên hệ / Thường trú:</b> ${address}</p>
      <p><b>4. Thông tin thửa đất trên GCN đã cấp:</b> Thửa đất số <b>${parcelNo}</b>, tờ bản đồ số <b>${sheetNo}</b>, diện tích <b>${areaM2} m²</b>, tại địa chỉ: ${address}.</p>
      <p><b>5. Nội dung đề nghị đính chính sai sót:</b></p>
      <p>- Thông tin ghi sai trên GCN: ................................................................................................</p>
      <p>- Thông tin đề nghị đính chính lại thành: ................................................................................</p>
      <p>- Lý do đính chính: ...........................................................................................................</p>
      <p><b>6. Giấy tờ nộp kèm theo:</b> Bản gốc Giấy chứng nhận đã cấp; bản sao CCCD và giấy tờ chứng minh thông tin đúng.</p>
      <p>Tôi xin cam đoan nội dung kê khai trên đơn là hoàn toàn đúng sự thật và chịu trách nhiệm trước pháp luật.</p>
      ${signRight}`;
  } else if (tpl === 'mau14a') {
    area.innerHTML = `${header}
      <h2 style="text-align:center; font-size:14pt; margin:14px 0 4px;">DANH SÁCH NGƯỜI SỬ DỤNG CHUNG THỬA ĐẤT, CHỦ SỞ HỮU CHUNG TÀI SẢN</h2>
      <p style="text-align:center; font-style:italic; margin-top:0;">(Mẫu số 14a/ĐK kèm theo Đơn đăng ký thửa số ${parcelNo}, tờ ${sheetNo})</p>
      <table style="width:100%; border-collapse:collapse; margin-top:12px;" border="1">
        <thead>
          <tr style="background:#f1f5f9;">
            <th style="padding:6px;">STT</th>
            <th style="padding:6px;">Họ và tên</th>
            <th style="padding:6px;">Số CCCD</th>
            <th style="padding:6px;">Địa chỉ thường trú</th>
            <th style="padding:6px;">Ghi chú</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="padding:6px; text-align:center;">1</td>
            <td style="padding:6px;">${owner}</td>
            <td style="padding:6px;">${cccd}</td>
            <td style="padding:6px;">${address}</td>
            <td style="padding:6px;">Người đại diện</td>
          </tr>
          <tr>
            <td style="padding:6px; text-align:center;">2</td>
            <td style="padding:6px;">&nbsp;</td>
            <td style="padding:6px;">&nbsp;</td>
            <td style="padding:6px;">&nbsp;</td>
            <td style="padding:6px;">&nbsp;</td>
          </tr>
        </tbody>
      </table>
      ${signRight}`;
  } else if (tpl === 'ranhgioi' || tpl === 'motaranhgioi') {
    const title = tpl === 'ranhgioi'
      ? 'BIÊN BẢN XÁC ĐỊNH RANH GIỚI, MỐC GIỚI THỬA ĐẤT'
      : 'BẢN MÔ TẢ RANH GIỚI, MỐC GIỚI THỬA ĐẤT';
    area.innerHTML = `${header}
      <h2 style="text-align:center; font-size:14pt; margin:14px 0;">${title}</h2>
      <p>Hôm nay, ngày ${d} tháng ${m} năm ${y}, tại thửa đất số <b>${parcelNo}</b>, tờ bản đồ số <b>${sheetNo}</b>, địa chỉ: ${address}.</p>
      <p><b>1. Chủ sử dụng đất:</b> ${owner} &nbsp;&nbsp; <b>CCCD:</b> ${cccd} &nbsp;&nbsp; <b>SĐT:</b> ${phone}</p>
      <p><b>2. Đơn vị / Cán bộ đo đạc:</b> ${assignee}</p>
      <p><b>3. Diện tích hiện trạng đo đạc:</b> <b>${areaM2} m²</b></p>
      <p><b>4. Mô tả ranh giới tiếp giáp:</b></p>
      <p>- Phía Bắc giáp: ${ex.north || '...........................................................'}</p>
      <p>- Phía Nam giáp: ${ex.south || '...........................................................'}</p>
      <p>- Phía Đông giáp: ${ex.east || '..........................................................'}</p>
      <p>- Phía Tây giáp: ${ex.west || '...........................................................'}</p>
      <p>Các bên đã thống nhất ranh giới, mốc giới sử dụng ổn định, không có tranh chấp và cùng ký tên xác nhận dưới đây.</p>
      ${signRight}`;
  } else if (tpl === 'hopdong' || tpl === 'tangcho') {
    const isTC = tpl === 'tangcho';
    area.innerHTML = `${header}
      <h2 style="text-align:center; font-size:14pt; margin:14px 0;">${isTC ? 'HỢP ĐỒNG TẶNG CHO QUYỀN SỬ DỤNG ĐẤT' : 'HỢP ĐỒNG CHUYỂN NHƯỢNG QUYỀN SỬ DỤNG ĐẤT'}</h2>
      <p>Hôm nay, ngày ${d} tháng ${m} năm ${y}, chúng tôi gồm có:</p>
      <p><b>BÊN ${isTC ? 'TẶNG CHO' : 'CHUYỂN NHƯỢNG'} (BÊN A):</b></p>
      <p>Ông/Bà: <b>${owner}</b> &nbsp;&nbsp; CCCD: <b>${cccd}</b> &nbsp;&nbsp; SĐT: ${phone}</p>
      <p>Địa chỉ: ${address}</p>
      <p><b>BÊN ${isTC ? 'NHẬN TẶNG CHO' : 'NHẬN CHUYỂN NHƯỢNG'} (BÊN B):</b></p>
      <p>Ông/Bà: .................................... &nbsp;&nbsp; CCCD: ..............................</p>
      <p><b>ĐỐI TƯỢNG HỢP ĐỒNG:</b> Thửa đất số <b>${parcelNo}</b>, tờ bản đồ số <b>${sheetNo}</b>, diện tích <b>${areaM2} m²</b> tại ${address}.</p>
      ${isTC ? '' : '<p><b>GIÁ CHUYỂN NHƯỢNG:</b> ................................. VNĐ (Bằng chữ: ..........................................)</p>'}
      <p>Hai bên cam kết thực hiện đúng các thỏa thuận và quy định của Luật Đất đai 2024.</p>
      ${signRight}`;
  } else if (tpl === 'thuake') {
    area.innerHTML = `${header}
      <h2 style="text-align:center; font-size:14pt; margin:14px 0;">VĂN BẢN THỎA THUẬN PHÂN CHIA DI SẢN THỪA KẾ</h2>
      <p>Hôm nay, ngày ${d} tháng ${m} năm ${y}, chúng tôi là những người thừa kế hợp pháp gồm có:</p>
      <p><b>Người đại diện / Kê khai:</b> ${owner} &nbsp;&nbsp; CCCD: ${cccd} &nbsp;&nbsp; SĐT: ${phone}</p>
      <p><b>Di sản thừa kế là quyền sử dụng đất:</b> Thửa đất số <b>${parcelNo}</b>, tờ bản đồ số <b>${sheetNo}</b>, diện tích <b>${areaM2} m²</b> tại ${address}.</p>
      <p>Chúng tôi thống nhất thỏa thuận phân chia di sản thừa kế nêu trên theo đúng quy định của Bộ luật Dân sự và Luật Đất đai 2024.</p>
      ${signRight}`;
  } else if (tpl === 'uyquyen') {
    area.innerHTML = `${header}
      <h2 style="text-align:center; font-size:14pt; margin:14px 0;">GIẤY ỦY QUYỀN THỰC HIỆN THỦ TỤC ĐẤT ĐAI</h2>
      <p><b>BÊN ỦY QUYỀN (BÊN A):</b> ${owner} &nbsp;&nbsp; CCCD: ${cccd} &nbsp;&nbsp; SĐT: ${phone}</p>
      <p>Địa chỉ: ${address}</p>
      <p><b>BÊN ĐƯỢC ỦY QUYỀN (BÊN B):</b> ${assignee}</p>
      <p><b>NỘI DUNG ỦY QUYỀN:</b> Liên hệ Chi nhánh VPĐKĐĐ, cơ quan thuế và bộ phận Một cửa để nộp hồ sơ, nhận thông báo thuế và nhận kết quả đối với thửa đất số <b>${parcelNo}</b>, tờ bản đồ số <b>${sheetNo}</b>, diện tích <b>${areaM2} m²</b> tại ${address} (Thủ tục: ${type}).</p>
      ${signRight}`;
  } else {
    area.innerHTML = `${header}
      <h2 style="text-align:center; font-size:14pt; margin:14px 0;">PHIẾU TIẾP NHẬN HỒ SƠ &amp; HẸN TRẢ KẾT QUẢ</h2>
      <p><b>Mã hồ sơ:</b> ${code}</p>
      <p><b>Chủ sử dụng đất:</b> ${owner} &nbsp;&nbsp; <b>SĐT:</b> ${phone} &nbsp;&nbsp; <b>CCCD:</b> ${cccd}</p>
      <p><b>Loại thủ tục:</b> ${type}</p>
      <p><b>Thửa đất số:</b> ${parcelNo} &nbsp;&nbsp; <b>Tờ bản đồ số:</b> ${sheetNo} &nbsp;&nbsp; <b>Diện tích:</b> ${areaM2} m²</p>
      <p><b>Địa chỉ thửa đất:</b> ${address}</p>
      <p><b>Cán bộ tiếp nhận / phụ trách:</b> ${assignee}</p>
      <p><b>Ngày hẹn trả kết quả dự kiến:</b> <b>${dueDate}</b></p>
      ${signRight}`;
  }
}

async function runAiFillTemplate() {
  const gasUrl = ((state.config && state.config.gasUrl) || (typeof DEFAULT_GAS_URL !== 'undefined' ? DEFAULT_GAS_URL : '')).trim();
  if (!gasUrl) {
    return showToast('Chưa cấu hình URL Google Apps Script!');
  }
  const recSel = document.getElementById('editor-record-select');
  const rec = state.records.find(r => r.id === (recSel ? recSel.value : '')) || state.records[0];
  if (!rec) return showToast('Vui lòng chọn 1 hồ sơ trước khi nhờ AI điền.');

  const area = document.getElementById('a4-editor-area');
  const btn = document.getElementById('btn-ai-fill-template');
  const customPrompt = (document.getElementById('ai-editor-prompt') ? document.getElementById('ai-editor-prompt').value.trim() : '');

  const oldBtnText = btn.textContent;
  btn.textContent = '⏳ AI đang điền & chuẩn hóa...';
  btn.disabled = true;

  try {
    const res = await fetch(gasUrl, {
      method: 'POST',
      body: JSON.stringify({
        action: 'aiFillTemplate',
        record: rec,
        templateHtml: area.innerHTML,
        instruction: customPrompt
      })
    });
    const json = await res.json();
    if (json && json.status === 'ok' && json.html) {
      area.innerHTML = json.html;
      showToast('✨ AI đã tự động điền & chuẩn hóa văn bản mẫu!');
    } else {
      throw new Error((json && json.message) || 'Chưa cập nhật hàm aiFillTemplate trong Apps Script.');
    }
  } catch (err) {
    console.error('AI Fill Error:', err);
    showToast('Lỗi AI điền mẫu: ' + (err.message || 'Kiểm tra lại Google Apps Script.'));
  } finally {
    btn.textContent = oldBtnText;
    btn.disabled = false;
  }
}

function downloadWordDoc() {
  const html = `<html><head><meta charset="utf-8"></head><body>${document.getElementById('a4-editor-area').innerHTML}</body></html>`;
  const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `BieuMau_${offsetDateStr(0)}.doc`;
  a.click();
}

function populateCloudConfigForm() {
  const cfgBox = document.getElementById('cfg-firebase-json');
  if (cfgBox) cfgBox.value = JSON.stringify(state.config.firebaseConfig || DEFAULT_FIREBASE_CONFIG, null, 2);
  const dUrl = document.getElementById('cfg-drive-folder-url');
  if (dUrl) dUrl.value = state.config.driveFolderUrl || DEFAULT_DRIVE_FOLDER_URL;
  const gUrl = document.getElementById('cfg-gas-url');
  if (gUrl) gUrl.value = state.config.gasUrl || DEFAULT_GAS_URL;
  const gmEl = document.getElementById('cfg-gemini-key');
  if (gmEl) gmEl.value = state.config.geminiApiKey || (typeof DEFAULT_GEMINI_API_KEY !== 'undefined' ? DEFAULT_GEMINI_API_KEY : '');
  const zUrl = document.getElementById('cfg-zalo-webhook');
  if (zUrl) zUrl.value = state.config.zaloWebhook || '';
  const codeBox = document.getElementById('gas-code-box');
  if (codeBox) codeBox.textContent = GAS_DRIVE_ONLY_CODE;
}

function saveCloudConfig() {
  const parsed = parseFirebaseConfigInput(document.getElementById('cfg-firebase-json').value);
  if (!parsed || !parsed.projectId) {
    return showToast('Đoạn cấu hình Firebase chưa đúng định dạng JSON/JS Object!');
  }
  state.config.firebaseConfig = parsed;
  state.config.driveFolderUrl = document.getElementById('cfg-drive-folder-url').value.trim() || DEFAULT_DRIVE_FOLDER_URL;
  state.config.gasUrl = document.getElementById('cfg-gas-url').value.trim();
  const gmIn = document.getElementById('cfg-gemini-key');
  if (gmIn) state.config.geminiApiKey = gmIn.value.trim();
  state.config.zaloWebhook = document.getElementById('cfg-zalo-webhook').value.trim();
  saveLocalCache();
  _didAutoSeedRecords = false;
  _didAutoSeedUsers = false;
  initFirebaseRealtime();
  showToast('Đã lưu cấu hình & đang kết nối Firebase!');
}

async function pushAllLocalToFirebase() {
  if (!db) return showToast('Firebase chưa kết nối.');
  const batch = db.batch();
  state.records.forEach(r => batch.set(db.collection('geotask_records').doc(r.id), sanitizeRecord(r)));
  state.users.forEach(u => batch.set(db.collection('geotask_users').doc(u.username), u));
  await batch.commit();
  showToast(`Đã đẩy ${state.records.length} hồ sơ & ${state.users.length} tài khoản lên Firebase!`);
}

function copyShareConfigLink() {
  const base = window.location.origin + window.location.pathname;
  const fb = btoa(unescape(encodeURIComponent(JSON.stringify(state.config.firebaseConfig || DEFAULT_FIREBASE_CONFIG))));
  const url = `${base}?fb=${encodeURIComponent(fb)}` + (state.config.gasUrl ? `&gas=${encodeURIComponent(state.config.gasUrl)}` : '');
  navigator.clipboard.writeText(url).then(() => showToast('Đã copy link mở nhanh trên Điện thoại!'));
}

function copyGasCode() {
  navigator.clipboard.writeText(GAS_DRIVE_ONLY_CODE).then(() => showToast('Đã sao chép mã Google Apps Script!'));
}

function renderSystemLogs() {
  const el = document.getElementById('system-audit-list');
  if (!el) return;
  el.innerHTML = state.logs.length === 0
    ? '<div class="p-6 text-center text-slate-400 text-xs">Chưa có nhật ký thao tác.</div>'
    : state.logs.map(l => `<div class="px-4 py-2.5 flex items-center justify-between text-xs"><div><b>${l.user}:</b> ${l.action}</div><span class="text-[11px] text-slate-400 font-mono">${l.time}</span></div>`).join('');
}

function clearSystemLogs() {
  state.logs = [];
  saveLocalCache();
  renderSystemLogs();
  showToast('Đã dọn nhật ký trên máy này.');
}

function renderUsersList() {
  const el = document.getElementById('view-users-container');
  if (!el) return;
  const searchEl = document.getElementById('users-search-input');
  const q = (searchEl ? searchEl.value : '').toLowerCase().trim();
  const isAdmin = state.currentUser && state.currentUser.role === 'admin';

  const filtered = state.users.filter(u => {
    if (!q) return true;
    return `${u.fullName} ${u.username} ${u.phone || ''} ${ROLE_LABELS[u.role] || ''}`.toLowerCase().includes(q);
  });

  if (filtered.length === 0) {
    el.innerHTML = '<div class="col-span-full bg-white p-8 rounded-xl border border-slate-200 text-center text-slate-400 text-xs">Không tìm thấy tài khoản nào phù hợp.</div>';
    return;
  }

  el.innerHTML = filtered.map(u => {
    const isSelf = state.currentUser && state.currentUser.username === u.username;
    const isDefaultAdmin = u.username === 'trung';
    const isLocked = u.status === 'locked';
    const canDelete = isAdmin && !isSelf && !isDefaultAdmin;
    const canToggleLock = isAdmin && !isSelf && !isDefaultAdmin;
    const assignedCount = state.records.filter(r => r.assignee === u.username && !isRecordCompleted(r)).length;
    const initials = (u.fullName || 'U').split(' ').slice(-2).map(w => w[0]).join('').toUpperCase();

    return `
      <div class="bg-white p-4 rounded-xl border ${isLocked ? 'border-rose-200 bg-rose-50/30' : 'border-slate-200'} shadow-sm space-y-3 text-xs">
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-9 h-9 rounded-full ${isLocked ? 'bg-slate-400' : 'bg-teal-700'} text-white font-bold flex items-center justify-center text-xs shrink-0">${initials}</div>
            <div class="min-w-0">
              <div class="font-bold text-slate-900 text-sm truncate">${u.fullName}</div>
              <div class="font-mono text-teal-700 text-[11px]">@${u.username} ${u.phone ? `• ${u.phone}` : ''}</div>
            </div>
          </div>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${isLocked ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}">
            ${isLocked ? '🔒 Đã khóa' : '🟢 Hoạt động'}
          </span>
        </div>

        <div class="bg-slate-50 rounded-lg p-2.5 border border-slate-100 space-y-1 text-[11px]">
          <div class="flex justify-between"><span class="text-slate-500">Vai trò:</span><b class="text-slate-800">${ROLE_LABELS[u.role] || u.role}</b></div>
          <div class="flex justify-between"><span class="text-slate-500">Mật khẩu:</span><span class="font-mono font-semibold text-slate-700">${isAdmin ? u.password : '••••••'}</span></div>
          <div class="flex justify-between"><span class="text-slate-500">HS đang phụ trách:</span><b class="text-teal-700">${assignedCount} hồ sơ</b></div>
          ${u.lastLogin ? `<div class="flex justify-between"><span class="text-slate-500">Đăng nhập gần nhất:</span><span class="text-slate-600 font-mono text-[10px]">${u.lastLogin}</span></div>` : ''}
        </div>

        ${isAdmin ? `
        <div class="flex flex-wrap items-center gap-1.5 pt-1">
          <button type="button" onclick="openEditUserModal('${u.username}')" class="flex-1 px-2.5 py-1.5 bg-teal-50 hover:bg-teal-700 text-teal-800 hover:text-white border border-teal-200 rounded-lg font-semibold text-[11px] transition cursor-pointer">✏️ Sửa / Đổi MK</button>
          ${canToggleLock ? `<button type="button" onclick="toggleLockUser('${u.username}')" class="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-500 text-amber-800 hover:text-white border border-amber-200 rounded-lg font-semibold text-[11px] transition cursor-pointer" title="${isLocked ? 'Mở khóa tài khoản' : 'Khóa đăng nhập'}">${isLocked ? '🔓 Mở' : '🔒 Khóa'}</button>` : ''}
          ${canDelete ? `<button type="button" onclick="deleteUser('${u.username}')" class="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 rounded-lg font-semibold text-[11px] transition cursor-pointer">🗑️</button>` : ''}
        </div>` : ''}
      </div>
    `;
  }).join('');
}

function openEditUserModal(username) {
  const u = state.users.find(x => x.username === username);
  if (!u) return;
  document.getElementById('edit-usr-username').value = u.username;
  document.getElementById('edit-usr-username-label').textContent = '@' + u.username;
  document.getElementById('edit-usr-fullname').value = u.fullName || '';
  document.getElementById('edit-usr-phone').value = u.phone || '';
  document.getElementById('edit-usr-password').value = u.password || '';
  document.getElementById('edit-usr-role').value = u.role || 'noi_nghiep';
  document.getElementById('edit-usr-status').value = u.status || 'active';
  document.getElementById('edit-user-modal').classList.remove('hidden');
}

document.getElementById('edit-user-form')?.addEventListener('submit', async function (e) {
  e.preventDefault();
  const username = document.getElementById('edit-usr-username').value;
  const u = state.users.find(x => x.username === username);
  if (!u) return;
  u.fullName = document.getElementById('edit-usr-fullname').value.trim();
  u.phone = document.getElementById('edit-usr-phone').value.trim();
  u.password = document.getElementById('edit-usr-password').value.trim();
  u.role = document.getElementById('edit-usr-role').value;
  u.status = document.getElementById('edit-usr-status').value;

  if (state.currentUser && state.currentUser.username === u.username) {
    state.currentUser = u;
    document.getElementById('current-user-name').textContent = u.fullName;
    document.getElementById('current-user-role').textContent = ROLE_LABELS[u.role] || u.role;
  }

  saveLocalCache();
  if (db) {
    await db.collection('geotask_users').doc(u.username).set(u);
  }
  addSystemLog(`Cập nhật thông tin & mật khẩu tài khoản: ${u.fullName} (@${u.username})`);
  document.getElementById('edit-user-modal').classList.add('hidden');
  populateSelectOptions();
  renderUsersList();
  renderRecords();
  showToast(`Đã lưu thay đổi cho tài khoản @${u.username}!`);
});

async function toggleLockUser(username) {
  const u = state.users.find(x => x.username === username);
  if (!u) return;
  u.status = u.status === 'locked' ? 'active' : 'locked';
  saveLocalCache();
  if (db) {
    await db.collection('geotask_users').doc(u.username).set(u);
  }
  addSystemLog(`${u.status === 'locked' ? 'Khóa' : 'Mở khóa'} tài khoản: ${u.fullName} (@${u.username})`);
  renderUsersList();
  showToast(`Đã ${u.status === 'locked' ? 'khóa' : 'mở khóa'} tài khoản @${u.username}.`);
}

function openMyProfileModal() {
  if (!state.currentUser) return;
  const u = state.currentUser;
  const initials = (u.fullName || 'U').split(' ').slice(-2).map(w => w[0]).join('').toUpperCase();
  document.getElementById('my-prof-avatar').textContent = initials;
  document.getElementById('my-prof-name-display').textContent = u.fullName;
  document.getElementById('my-prof-meta').textContent = `@${u.username} • ${ROLE_LABELS[u.role] || u.role}`;
  document.getElementById('my-prof-fullname').value = u.fullName || '';
  document.getElementById('my-prof-phone').value = u.phone || '';
  document.getElementById('my-prof-old-pass').value = '';
  document.getElementById('my-prof-new-pass').value = '';
  document.getElementById('my-prof-confirm-pass').value = '';
  document.getElementById('my-prof-error').classList.add('hidden');
  document.getElementById('my-profile-modal').classList.remove('hidden');
}

document.getElementById('my-profile-form')?.addEventListener('submit', async function (e) {
  e.preventDefault();
  if (!state.currentUser) return;
  const u = state.users.find(x => x.username === state.currentUser.username);
  if (!u) return;
  const errEl = document.getElementById('my-prof-error');
  errEl.classList.add('hidden');

  const oldPass = document.getElementById('my-prof-old-pass').value;
  const newPass = document.getElementById('my-prof-new-pass').value;
  const confirmPass = document.getElementById('my-prof-confirm-pass').value;

  if (newPass || oldPass || confirmPass) {
    if (oldPass !== u.password) {
      errEl.textContent = 'Mật khẩu hiện tại không đúng!';
      errEl.classList.remove('hidden');
      return;
    }
    if (newPass.length < 6) {
      errEl.textContent = 'Mật khẩu mới phải có ít nhất 6 ký tự!';
      errEl.classList.remove('hidden');
      return;
    }
    if (newPass !== confirmPass) {
      errEl.textContent = 'Xác nhận mật khẩu mới không khớp!';
      errEl.classList.remove('hidden');
      return;
    }
    u.password = newPass;
  }

  u.fullName = document.getElementById('my-prof-fullname').value.trim();
  u.phone = document.getElementById('my-prof-phone').value.trim();
  state.currentUser = u;
  document.getElementById('current-user-name').textContent = u.fullName;

  saveLocalCache();
  if (db) {
    await db.collection('geotask_users').doc(u.username).set(u);
  }
  addSystemLog(`Người dùng ${u.fullName} (@${u.username}) tự cập nhật hồ sơ cá nhân.`);
  document.getElementById('my-profile-modal').classList.add('hidden');
  populateSelectOptions();
  renderUsersList();
  showToast('Đã cập nhật hồ sơ cá nhân & mật khẩu!');
});

async function deleteUser(username) {
  if (!state.currentUser || state.currentUser.role !== 'admin') {
    return showToast('Chỉ Quản lý hệ thống mới có quyền xóa nhân sự!');
  }
  if (username === 'trung' || username === state.currentUser.username) {
    return showToast('Không thể xóa tài khoản quản trị mặc định hoặc chính bạn!');
  }
  const target = state.users.find(u => u.username === username);
  if (!target) return;
  if (!confirm(`Xóa tài khoản ${target.fullName} (@${username})?`)) return;

  state.users = state.users.filter(u => u.username !== username);
  saveLocalCache();
  if (db) {
    try {
      await db.collection('geotask_users').doc(username).delete();
    } catch (e) {
      console.error('Delete user Firestore error:', e);
    }
  }
  addSystemLog(`Xóa tài khoản nhân sự: ${target.fullName} (@${username})`);
  populateSelectOptions();
  renderUsersList();
  renderQuickLoginButtons();
  showToast(`Đã xóa tài khoản @${username}`);
}

function openAddUserModal() {
  document.getElementById('user-modal').classList.remove('hidden');
}

document.getElementById('user-form')?.addEventListener('submit', async function (e) {
  e.preventDefault();
  const u = {
    fullName: document.getElementById('usr-fullname').value.trim(),
    username: document.getElementById('usr-username').value.trim().toLowerCase(),
    password: document.getElementById('usr-password').value.trim() || '123456',
    role: document.getElementById('usr-role').value
  };
  if (state.users.some(x => x.username === u.username)) return showToast('Tên đăng nhập đã tồn tại!');
  state.users.push(u);
  saveLocalCache();
  if (db) await db.collection('geotask_users').doc(u.username).set(u);
  document.getElementById('user-modal').classList.add('hidden');
  document.getElementById('user-form').reset();
  populateSelectOptions();
  renderUsersList();
  renderQuickLoginButtons();
  showToast(`Đã tạo tài khoản @${u.username}`);
});

document.getElementById('login-form')?.addEventListener('submit', async function (e) {
  e.preventDefault();
  const uName = document.getElementById('login-username').value.trim().toLowerCase();
  const pass = document.getElementById('login-password').value;
  const remember = document.getElementById('login-remember') ? document.getElementById('login-remember').checked : true;
  const user = state.users.find(u => u.username === uName && u.password === pass);
  const errEl = document.getElementById('login-error');
  if (!user) {
    errEl.textContent = 'Sai tên đăng nhập hoặc mật khẩu.';
    errEl.classList.remove('hidden');
    return;
  }
  if (user.status === 'locked') {
    errEl.textContent = 'Tài khoản này đang bị tạm khóa. Vui lòng liên hệ Quản lý hệ thống!';
    errEl.classList.remove('hidden');
    return;
  }
  errEl.classList.add('hidden');
  user.lastLogin = nowTimeStr();
  saveLocalCache();
  if (db) {
    db.collection('geotask_users').doc(user.username).set(user).catch(() => {});
  }
  state.currentUser = user;
  if (remember) {
    localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify({ username: user.username }));
  } else {
    localStorage.removeItem(STORAGE_KEYS.SESSION);
  }
  enterApp();
});

document.getElementById('register-form')?.addEventListener('submit', async function (e) {
  e.preventDefault();
  const errEl = document.getElementById('register-error');
  const okEl = document.getElementById('register-success');
  errEl.classList.add('hidden');
  okEl.classList.add('hidden');

  const fullName = document.getElementById('reg-fullname').value.trim();
  const username = document.getElementById('reg-username').value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  const phone = document.getElementById('reg-phone').value.trim();
  const role = document.getElementById('reg-role').value;
  const password = document.getElementById('reg-password').value;
  const confirmPass = document.getElementById('reg-password-confirm').value;

  if (!username || username.length < 3) {
    errEl.textContent = 'Tên đăng nhập tối thiểu 3 ký tự (chữ thường, số, dấu gạch dưới).';
    errEl.classList.remove('hidden');
    return;
  }
  if (state.users.some(u => u.username === username)) {
    errEl.textContent = `Tên đăng nhập @${username} đã tồn tại, vui lòng chọn tên khác!`;
    errEl.classList.remove('hidden');
    return;
  }
  if (password.length < 6) {
    errEl.textContent = 'Mật khẩu phải có ít nhất 6 ký tự!';
    errEl.classList.remove('hidden');
    return;
  }
  if (password !== confirmPass) {
    errEl.textContent = 'Xác nhận mật khẩu không khớp!';
    errEl.classList.remove('hidden');
    return;
  }

  const newUser = {
    username,
    password,
    fullName,
    phone,
    role,
    status: 'active',
    lastLogin: nowTimeStr()
  };

  state.users.push(newUser);
  saveLocalCache();
  if (db) {
    await db.collection('geotask_users').doc(newUser.username).set(newUser);
  }
  addSystemLog(`Đăng ký tài khoản mới: ${newUser.fullName} (@${newUser.username})`);
  document.getElementById('register-form').reset();
  okEl.textContent = `Đăng ký thành công @${username}! Đang chuyển vào hệ thống...`;
  okEl.classList.remove('hidden');
  setTimeout(() => {
    state.currentUser = newUser;
    localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify({ username: newUser.username }));
    enterApp();
  }, 800);
});

// KHỞI ĐỘNG
loadAllState();
renderQuickLoginButtons();
initFirebaseRealtime();
if (state.currentUser) enterApp();


let _ocrTargetMode = 'create'; // 'create' | 'detail'

function getGeminiApiKey() {
  return ((state.config && state.config.geminiApiKey) || (typeof DEFAULT_GEMINI_API_KEY !== 'undefined' ? DEFAULT_GEMINI_API_KEY : '')).trim();
}

async function runGeminiOcrOnFile(file, mode) {
  const gasUrl = ((state.config && state.config.gasUrl) || (typeof DEFAULT_GAS_URL !== 'undefined' ? DEFAULT_GAS_URL : '')).trim();
  if (!gasUrl) {
    showToast('Chưa cấu hình URL Google Apps Script trong tab ☁️ Drive & Đồng bộ!');
    return;
  }
  _ocrTargetMode = mode;
  document.getElementById('ocr-result-modal').classList.remove('hidden');
  document.getElementById('ocr-loading-box').classList.remove('hidden');
  document.getElementById('ocr-fields-box').classList.add('hidden');

  try {
    const base64Data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    const res = await fetch(gasUrl, {
      method: 'POST',
      body: JSON.stringify({
        action: 'ocrDocument',
        mimeType: file.type || (file.name && file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
        base64Data: base64Data
      })
    });

    const json = await res.json();
    if (!json || json.status !== 'ok' || !json.data) {
      throw new Error((json && json.message) || 'Không nhận được kết quả OCR từ Google Apps Script.');
    }

    const parsed = json.data;
    document.getElementById('ocr-doc-type').textContent = parsed.docType || 'Giấy tờ';
    document.getElementById('ocr-res-owner').value = parsed.owner || '';
    document.getElementById('ocr-res-cccd').value = parsed.cccd || '';
    document.getElementById('ocr-res-address').value = parsed.address || '';
    document.getElementById('ocr-res-sheet').value = parsed.sheetNo || '';
    document.getElementById('ocr-res-parcel').value = parsed.parcelNo || '';
    document.getElementById('ocr-res-area').value = parsed.area || '';
    document.getElementById('ocr-res-note').value = parsed.note || '';

    document.getElementById('ocr-loading-box').classList.add('hidden');
    document.getElementById('ocr-fields-box').classList.remove('hidden');
  } catch (err) {
    console.error('OCR Error:', err);
    document.getElementById('ocr-result-modal').classList.add('hidden');
    showToast('Lỗi quét OCR: ' + (err.message || 'Kiểm tra lại Google Apps Script hoặc chất lượng ảnh.'));
  }
}

function handleQuickOcrFromCreate(input) {
  if (!input.files || !input.files[0]) return;
  const file = input.files[0];
  input.value = '';
  runGeminiOcrOnFile(file, 'create');
}

function scanOcrFromDetail() {
  const input = document.getElementById('det-file-input');
  if (!input || !input.files || !input.files[0]) {
    return showToast('Hãy chọn 1 file ảnh (Sổ đỏ / CCCD) ở ô Chọn tệp trước khi bấm Quét OCR!');
  }
  runGeminiOcrOnFile(input.files[0], 'detail');
}

async function applyOcrResult() {
  const chk = document.getElementById('ocr-verify-checkbox');
  if (chk && !chk.checked) {
    return showToast('⚠️ Vui lòng tick xác nhận thông tin kê khai từ OCR là chuẩn xác trước khi áp dụng!');
  }
  const owner = document.getElementById('ocr-res-owner').value.trim();
  const cccd = document.getElementById('ocr-res-cccd').value.trim();
  const address = document.getElementById('ocr-res-address').value.trim();
  const sheetNo = document.getElementById('ocr-res-sheet').value.trim();
  const parcelNo = document.getElementById('ocr-res-parcel').value.trim();
  const area = document.getElementById('ocr-res-area').value.trim();
  const note = document.getElementById('ocr-res-note').value.trim();
  const docType = document.getElementById('ocr-doc-type').textContent || 'Giấy tờ';

  if (_ocrTargetMode === 'create') {
    if (owner) document.getElementById('rec-owner').value = owner;
    if (cccd) document.getElementById('rec-cccd').value = cccd;
    if (address) document.getElementById('rec-address').value = address;
    if (sheetNo) document.getElementById('rec-sheet-no').value = sheetNo;
    if (parcelNo) document.getElementById('rec-parcel-no').value = parcelNo;
    if (area) document.getElementById('rec-area').value = area;
    if (note) {
      const noteEl = document.getElementById('rec-initial-note');
      noteEl.value = (noteEl.value ? noteEl.value + ' | ' : '') + `[OCR ${docType}] ${note}`;
    }
    showToast('✅ Đã điền thông tin OCR vào biểu mẫu tiếp nhận!');
  } else {
    const rec = state.records.find(r => r.id === state.activeDetailId);
    if (!rec) return;
    if (owner && !rec.owner) rec.owner = owner;
    if (cccd) rec.cccd = cccd;
    if (address && !rec.address) rec.address = address;
    if (sheetNo) rec.sheetNo = sheetNo;
    if (parcelNo) rec.parcelNo = parcelNo;
    if (area) rec.area = area;
    if (note) {
      rec.notes = rec.notes || [];
      rec.notes.unshift({
        id: 'n-ocr-' + Date.now(),
        tag: 'Bổ sung giấy tờ',
        text: `[OCR ${docType}] ${note}`,
        author: state.currentUser ? state.currentUser.fullName : 'AI OCR',
        time: nowTimeStr(),
        pinned: true
      });
    }
    rec.history = rec.history || [];
    rec.history.unshift({
      time: nowTimeStr(),
      user: state.currentUser ? state.currentUser.fullName : 'AI OCR',
      action: `Quét OCR (${docType}) và cập nhật thông tin thửa đất / CCCD.`
    });
    await saveRecordToCloud(rec);
    renderDetailModalContent(rec);
    renderRecords();
    showToast('✅ Đã cập nhật thông tin OCR vào hồ sơ!');
  }
  document.getElementById('ocr-result-modal').classList.add('hidden');
}


// =========================================================
// QUẢN LÝ THÀNH PHẦN HỒ SƠ, MẪU TÙY CHỈNH & THÔNG TIN BỔ SUNG
// =========================================================
const DEFAULT_DOC_COMPONENTS = [
  'Đơn đăng ký biến động / cấp GCN (bản chính)',
  'Bản gốc Giấy chứng nhận (Sổ đỏ) đã cấp',
  'Bản sao CCCD/CMND chủ sử dụng đất',
  'Hồ sơ kỹ thuật thửa đất / Trích lục bản đồ',
  'Biên bản xác định ranh giới, mốc giới thửa đất',
  'Hợp đồng / Văn bản công chứng liên quan'
];

function getCustomTemplates() {
  try { return JSON.parse(localStorage.getItem('geotask_custom_templates') || '[]'); }
  catch (e) { return []; }
}
function saveCustomTemplates(list) {
  localStorage.setItem('geotask_custom_templates', JSON.stringify(list));
}
function refreshCustomTemplatesDropdown() {
  const sel = document.getElementById('editor-template-select');
  if (!sel) return;
  const oldGroup = document.getElementById('custom-tpl-optgroup');
  if (oldGroup) oldGroup.remove();
  const customs = getCustomTemplates();
  if (customs.length === 0) return;
  const grp = document.createElement('optgroup');
  grp.id = 'custom-tpl-optgroup';
  grp.label = 'V. Mẫu tùy chỉnh của bạn';
  customs.forEach(t => {
    const opt = document.createElement('option');
    opt.value = 'custom:' + t.id;
    opt.textContent = t.name;
    grp.appendChild(opt);
  });
  sel.appendChild(grp);
}
function saveCurrentAsCustomTemplate() {
  const name = prompt('Nhập tên mẫu hồ sơ mới để lưu vào kho:');
  if (!name || !name.trim()) return;
  const area = document.getElementById('a4-editor-area');
  if (!area) return;
  const list = getCustomTemplates();
  const id = 'tpl_' + Date.now();
  list.push({ id, name: name.trim(), html: area.innerHTML });
  saveCustomTemplates(list);
  refreshCustomTemplatesDropdown();
  const sel = document.getElementById('editor-template-select');
  if (sel) sel.value = 'custom:' + id;
  showToast('💾 Đã lưu mẫu tùy chỉnh: ' + name.trim());
}
function deleteSelectedCustomTemplate() {
  const sel = document.getElementById('editor-template-select');
  if (!sel || !sel.value.startsWith('custom:')) {
    return showToast('Chỉ có thể xóa các mẫu tùy chỉnh (nhóm V).');
  }
  const id = sel.value.replace('custom:', '');
  const list = getCustomTemplates().filter(t => t.id !== id);
  saveCustomTemplates(list);
  refreshCustomTemplatesDropdown();
  sel.value = 'mau11';
  loadTemplateContent();
  showToast('🗑️ Đã xóa mẫu tùy chỉnh.');
}

function getActiveEditorRecord() {
  const recSel = document.getElementById('editor-record-select');
  const recId = recSel ? recSel.value : '';
  return state.records.find(r => r.id === recId) || state.records[0] || null;
}

function renderDocComponents() {
  const box = document.getElementById('doc-components-list');
  if (!box) return;
  const rec = getActiveEditorRecord();
  const items = (rec && Array.isArray(rec.docComponents) && rec.docComponents.length)
    ? rec.docComponents
    : DEFAULT_DOC_COMPONENTS.map(t => ({ text: t, checked: true }));
  box.innerHTML = items.map((it, idx) => `
    <div class="flex items-center justify-between gap-1.5 bg-slate-50 px-2 py-1 rounded border border-slate-200">
      <label class="flex items-center gap-1.5 cursor-pointer flex-1 truncate">
        <input type="checkbox" ${it.checked ? 'checked' : ''} onchange="toggleDocComponent(${idx})" class="accent-teal-700" />
        <span class="truncate" title="${it.text}">${it.text}</span>
      </label>
      <button type="button" onclick="removeDocComponent(${idx})" class="text-rose-500 hover:text-rose-700 font-bold px-1 cursor-pointer" title="Bớt mục này">×</button>
    </div>
  `).join('');
}

async function persistDocComponents(items) {
  const rec = getActiveEditorRecord();
  if (!rec) return;
  rec.docComponents = items;
  await saveRecordToCloud(rec);
}

async function toggleDocComponent(idx) {
  const rec = getActiveEditorRecord();
  const items = (rec && Array.isArray(rec.docComponents) && rec.docComponents.length)
    ? [...rec.docComponents]
    : DEFAULT_DOC_COMPONENTS.map(t => ({ text: t, checked: true }));
  if (items[idx]) items[idx].checked = !items[idx].checked;
  await persistDocComponents(items);
  renderDocComponents();
}

async function addDocComponent() {
  const input = document.getElementById('doc-component-new');
  const txt = input ? input.value.trim() : '';
  if (!txt) return showToast('Vui lòng nhập tên thành phần hồ sơ cần thêm.');
  const rec = getActiveEditorRecord();
  const items = (rec && Array.isArray(rec.docComponents) && rec.docComponents.length)
    ? [...rec.docComponents]
    : DEFAULT_DOC_COMPONENTS.map(t => ({ text: t, checked: true }));
  items.push({ text: txt, checked: true });
  input.value = '';
  await persistDocComponents(items);
  renderDocComponents();
  showToast('Đã thêm thành phần hồ sơ.');
}

async function removeDocComponent(idx) {
  const rec = getActiveEditorRecord();
  const items = (rec && Array.isArray(rec.docComponents) && rec.docComponents.length)
    ? [...rec.docComponents]
    : DEFAULT_DOC_COMPONENTS.map(t => ({ text: t, checked: true }));
  items.splice(idx, 1);
  await persistDocComponents(items);
  renderDocComponents();
}

function insertSelectedAttachmentsToDoc() {
  const rec = getActiveEditorRecord();
  const items = (rec && Array.isArray(rec.docComponents) && rec.docComponents.length)
    ? rec.docComponents
    : DEFAULT_DOC_COMPONENTS.map(t => ({ text: t, checked: true }));
  const checked = items.filter(i => i.checked);
  if (checked.length === 0) return showToast('Chưa tích chọn thành phần hồ sơ nào.');
  const area = document.getElementById('a4-editor-area');
  if (!area) return;
  const html = `<div style="margin-top:10px;"><b>Thành phần hồ sơ kèm theo:</b><ul style="margin:4px 0 0 18px;">${checked.map(i => `<li>${i.text}</li>`).join('')}</ul></div>`;
  area.innerHTML += html;
  showToast('Đã chèn danh sách thành phần hồ sơ vào trang A4.');
}

function fillExtraFieldsInputs(rec) {
  const ex = (rec && rec.extra) || {};
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  setVal('ext-co-owner', ex.coOwner);
  setVal('ext-co-cccd', ex.coCccd);
  setVal('ext-relation', ex.relation);
  setVal('ext-purpose', ex.purpose);
  setVal('ext-gcn-serial', ex.gcnSerial);
  setVal('ext-gcn-date', ex.gcnDate);
  setVal('ext-origin', ex.origin);
  setVal('ext-north', ex.north);
  setVal('ext-south', ex.south);
  setVal('ext-east', ex.east);
  setVal('ext-west', ex.west);
}

async function saveExtraFieldsToRecord() {
  const rec = getActiveEditorRecord();
  if (!rec) return showToast('Chưa chọn hồ sơ.');
  const getVal = id => (document.getElementById(id) ? document.getElementById(id).value.trim() : '');
  rec.extra = {
    coOwner: getVal('ext-co-owner'),
    coCccd: getVal('ext-co-cccd'),
    relation: getVal('ext-relation'),
    purpose: getVal('ext-purpose'),
    gcnSerial: getVal('ext-gcn-serial'),
    gcnDate: getVal('ext-gcn-date'),
    origin: getVal('ext-origin'),
    north: getVal('ext-north'),
    south: getVal('ext-south'),
    east: getVal('ext-east'),
    west: getVal('ext-west')
  };
  await saveRecordToCloud(rec);
  showToast('💾 Đã lưu thông tin bổ sung vào hồ sơ ' + rec.code);
}


// =========================================================
// QUẢN LÝ TAB VIỆC CẦN LÀM & THANH TREO KHOA HỌC TRÊN ĐẦU
// =========================================================
let _todoFilter = 'all';
let _todoBarHidden = false;

function getTodos() {
  try { return JSON.parse(localStorage.getItem('geotask_todos_v1') || '[]'); }
  catch (e) { return []; }
}
function saveTodos(list) {
  localStorage.setItem('geotask_todos_v1', JSON.stringify(list));
  renderTodos();
  renderPinnedTodoBar();
}

function addTodoItem(e) {
  if (e) e.preventDefault();
  const textEl = document.getElementById('todo-input-text');
  const text = textEl ? textEl.value.trim() : '';
  if (!text) return;
  const priority = (document.getElementById('todo-input-priority') || {}).value || 'high';
  const dueDate = (document.getElementById('todo-input-due') || {}).value || '';
  const pinned = !!(document.getElementById('todo-input-pin') || {}).checked;

  const list = getTodos();
  list.unshift({
    id: 'td-' + Date.now(),
    text,
    priority,
    dueDate,
    pinned,
    done: false,
    createdAt: new Date().toLocaleString('vi-VN')
  });
  textEl.value = '';
  const dueEl = document.getElementById('todo-input-due'); if (dueEl) dueEl.value = '';
  _todoBarHidden = false;
  saveTodos(list);
  showToast(pinned ? '📌 Đã thêm & treo lên thanh đầu trang!' : '✓ Đã thêm việc cần làm!');
}

function toggleTodoDone(id) {
  const list = getTodos();
  const item = list.find(t => t.id === id);
  if (!item) return;
  item.done = !item.done;
  saveTodos(list);
}

function toggleTodoPin(id) {
  const list = getTodos();
  const item = list.find(t => t.id === id);
  if (!item) return;
  item.pinned = !item.pinned;
  _todoBarHidden = false;
  saveTodos(list);
}

function deleteTodoItem(id) {
  const list = getTodos().filter(t => t.id !== id);
  saveTodos(list);
}

function clearDoneTodos() {
  const list = getTodos().filter(t => !t.done);
  saveTodos(list);
  showToast('Đã xóa các việc đã hoàn thành.');
}

function setTodoFilter(f) {
  _todoFilter = f;
  ['all', 'pending', 'pinned', 'done'].forEach(k => {
    const btn = document.getElementById('todo-f-' + k);
    if (!btn) return;
    btn.className = (k === f)
      ? 'px-3 py-1 rounded-lg bg-slate-800 text-white font-bold cursor-pointer'
      : 'px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer';
  });
  renderTodos();
}

function togglePinnedBarCollapse() {
  _todoBarHidden = !_todoBarHidden;
  renderPinnedTodoBar();
}

function priorityWeight(p) {
  return p === 'urgent' ? 0 : (p === 'high' ? 1 : 2);
}

function sortTodosScientifically(list) {
  return [...list].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const pw = priorityWeight(a.priority) - priorityWeight(b.priority);
    if (pw !== 0) return pw;
    if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    if (a.dueDate) return -1;
    if (b.dueDate) return 1;
    return 0;
  });
}

function renderPinnedTodoBar() {
  const bar = document.getElementById('pinned-todo-bar');
  const chips = document.getElementById('pinned-todo-chips');
  const recBox = document.getElementById('records-pinned-todos-box');
  const recList = document.getElementById('records-pinned-todos-list');
  const navCount = document.getElementById('nav-todo-count');

  const all = getTodos();
  const pending = all.filter(t => !t.done);
  if (navCount) navCount.textContent = pending.length;

  const pinnedPending = sortTodosScientifically(pending.filter(t => t.pinned));

  // 1) Cập nhật khối ghim NGAY TRONG màn hình "Đang xử lý"
  if (recBox && recList) {
    if (pinnedPending.length === 0) {
      recBox.classList.add('hidden');
      recList.innerHTML = '';
    } else {
      recBox.classList.remove('hidden');
      recList.innerHTML = pinnedPending.map(t => {
        const cls = t.priority === 'urgent'
          ? 'bg-rose-100 border-rose-300 text-rose-900'
          : (t.priority === 'high' ? 'bg-white border-amber-300 text-amber-950' : 'bg-white border-emerald-300 text-emerald-900');
        const dot = t.priority === 'urgent' ? '🔴' : (t.priority === 'high' ? '🟡' : '🟢');
        const dueTxt = t.dueDate ? ` <span class="text-[10px] opacity-75">(${t.dueDate.split('-').reverse().join('/')})</span>` : '';
        return `<div class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border ${cls} text-xs font-semibold shadow-sm">
          <span>${dot}</span>
          <span>${t.text}${dueTxt}</span>
          <button type="button" onclick="toggleTodoDone('${t.id}')" class="ml-1 px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer" title="Đánh dấu đã xong">✓ Xong</button>
        </div>`;
      }).join('');
    }
  }

  // 2) Cập nhật thanh ghim mảnh trên đầu trang
  if (!bar || !chips) return;
  if (pinnedPending.length === 0 || _todoBarHidden) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  chips.innerHTML = pinnedPending.map(t => {
    const colorCls = t.priority === 'urgent'
      ? 'bg-rose-100 border-rose-300 text-rose-900'
      : (t.priority === 'high' ? 'bg-amber-100 border-amber-300 text-amber-950' : 'bg-white border-slate-300 text-slate-800');
    const dot = t.priority === 'urgent' ? '🔴' : (t.priority === 'high' ? '🟡' : '🟢');
    const dueTxt = t.dueDate ? ` <span class="opacity-70 font-normal">(${t.dueDate.slice(5).split('-').reverse().join('/')})</span>` : '';
    return `<button type="button" onclick="toggleTodoDone('${t.id}')" title="Bấm để đánh dấu hoàn thành" class="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full border ${colorCls} font-semibold text-[11px] hover:opacity-80 cursor-pointer transition">
      <span>${dot}</span>
      <span>${t.text}${dueTxt}</span>
    </button>`;
  }).join('');
}

function renderTodos() {
  const box = document.getElementById('todo-list-container');
  if (!box) return;
  const all = sortTodosScientifically(getTodos());
  const urgentCount = all.filter(t => !t.done && t.priority === 'urgent').length;
  const pendingCount = all.filter(t => !t.done).length;
  const doneCount = all.filter(t => t.done).length;

  const sUrg = document.getElementById('todo-stat-urgent');
  const sPen = document.getElementById('todo-stat-pending');
  const sDon = document.getElementById('todo-stat-done');
  if (sUrg) sUrg.textContent = urgentCount;
  if (sPen) sPen.textContent = pendingCount;
  if (sDon) sDon.textContent = doneCount;

  const filtered = all.filter(t => {
    if (_todoFilter === 'pending') return !t.done;
    if (_todoFilter === 'pinned') return t.pinned && !t.done;
    if (_todoFilter === 'done') return t.done;
    return true;
  });

  if (filtered.length === 0) {
    box.innerHTML = `<div class="text-center py-8 text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
      Chưa có việc cần làm nào trong mục này.
    </div>`;
    return;
  }

  box.innerHTML = filtered.map(t => {
    const pBadge = t.priority === 'urgent'
      ? '<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[10px]">🔴 Khẩn cấp</span>'
      : (t.priority === 'high'
        ? '<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">🟡 Quan trọng</span>'
        : '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">🟢 Bình thường</span>');
    const dueBadge = t.dueDate
      ? `<span class="text-[10px] font-semibold text-slate-500">⏰ Hạn: ${t.dueDate.split('-').reverse().join('/')}</span>`
      : '';
    return `<div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border ${t.done ? 'bg-slate-50 border-slate-200 opacity-65' : 'bg-white border-slate-200 shadow-sm'} text-xs">
      <div class="flex items-center gap-2.5 flex-1 min-w-[200px]">
        <input type="checkbox" ${t.done ? 'checked' : ''} onchange="toggleTodoDone('${t.id}')" class="w-4 h-4 accent-teal-700 cursor-pointer" />
        <div>
          <div class="font-semibold ${t.done ? 'line-through text-slate-400' : 'text-slate-800'}">${t.text}</div>
          <div class="flex items-center gap-2 mt-1">${pBadge} ${dueBadge} <span class="text-[10px] text-slate-400">${t.createdAt || ''}</span></div>
        </div>
      </div>
      <div class="flex items-center gap-1.5">
        <button type="button" onclick="toggleTodoPin('${t.id}')" class="px-2.5 py-1 rounded-lg font-bold text-[11px] cursor-pointer ${t.pinned ? 'bg-amber-100 text-amber-900 border border-amber-300' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}" title="Ghim / Bỏ ghim lên thanh đầu trang">
          📌 ${t.pinned ? 'Đang ghim' : 'Ghim'}
        </button>
        <button type="button" onclick="deleteTodoItem('${t.id}')" class="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold text-[11px] cursor-pointer">
          🗑️
        </button>
      </div>
    </div>`;
  }).join('');
}

// Khởi chạy hiển thị thanh ghim & danh sách việc khi mở trang
document.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => {
    renderTodos();
    renderPinnedTodoBar();
  }, 200);
});


// =========================================================
// BẢN VÁ AN TOÀN TUYỆT ĐỐI CHO THÊM VIỆC & HIỂN THỊ TỨC THÌ
// =========================================================
window.addTodoItem = function(e) {
  try {
    if (e && e.preventDefault) e.preventDefault();
    const textEl = document.getElementById('todo-input-text');
    const text = textEl ? textEl.value.trim() : '';
    if (!text) {
      showToast('Vui lòng nhập nội dung việc cần làm!');
      if (textEl) textEl.focus();
      return;
    }
    const priEl = document.getElementById('todo-input-priority');
    const dueEl = document.getElementById('todo-input-due');
    const pinEl = document.getElementById('todo-input-pin');
    const priority = priEl ? priEl.value : 'high';
    const dueDate = dueEl ? dueEl.value : '';
    const pinned = pinEl ? !!pinEl.checked : true;

    let list = [];
    try { list = JSON.parse(localStorage.getItem('geotask_todos_v1') || '[]'); } catch (err) { list = []; }
    if (!Array.isArray(list)) list = [];

    list.unshift({
      id: 'td-' + Date.now(),
      text: text,
      priority: priority,
      dueDate: dueDate,
      pinned: pinned,
      done: false,
      createdAt: new Date().toLocaleString('vi-VN')
    });

    localStorage.setItem('geotask_todos_v1', JSON.stringify(list));
    if (textEl) textEl.value = '';
    if (dueEl) dueEl.value = '';
    _todoBarHidden = false;

    renderTodos();
    renderPinnedTodoBar();
    showToast(pinned ? '📌 Đã thêm & treo lên đầu tab Đang xử lý!' : '✓ Đã thêm việc cần làm!');
  } catch (err) {
    alert('Lỗi khi thêm việc: ' + (err && err.message ? err.message : err));
  }
};


// =========================================================
// PATCH v1.1: ĐẢM BẢO TAB VIỆC CẦN LÀM & THANH GHIM HOẠT ĐỘNG 100%
// =========================================================
(function() {
  function safeShowToast(msg) {
    try {
      if (typeof showToast === 'function') { showToast(msg); return; }
    } catch (_) {}
    const el = document.getElementById('toast');
    if (el) {
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(window.__toastTimer);
      window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
    }
  }

  function readTodosSafe() {
    try {
      const raw = localStorage.getItem('geotask_todos_v1');
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function writeTodosSafe(list) {
    try {
      localStorage.setItem('geotask_todos_v1', JSON.stringify(list));
    } catch (_) {}
  }

  window.addTodoItem = function(e) {
    try {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      const textEl = document.getElementById('todo-input-text');
      const priEl = document.getElementById('todo-input-priority');
      const dueEl = document.getElementById('todo-input-due');
      const pinEl = document.getElementById('todo-input-pin');

      const text = textEl ? textEl.value.trim() : '';
      if (!text) {
        safeShowToast('⚠️ Vui lòng nhập nội dung việc cần làm!');
        if (textEl) textEl.focus();
        return false;
      }

      const list = readTodosSafe();
      const pinned = pinEl ? !!pinEl.checked : true;
      list.unshift({
        id: 'td-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        text: text,
        priority: priEl ? priEl.value : 'high',
        dueDate: dueEl ? dueEl.value : '',
        pinned: pinned,
        done: false,
        createdAt: new Date().toLocaleString('vi-VN')
      });

      writeTodosSafe(list);
      if (textEl) textEl.value = '';
      if (dueEl) dueEl.value = '';
      if (typeof _todoBarHidden !== 'undefined') _todoBarHidden = false;

      try { if (typeof renderTodos === 'function') renderTodos(); } catch (err) { console.error('renderTodos err:', err); }
      try { if (typeof renderPinnedTodoBar === 'function') renderPinnedTodoBar(); } catch (err) { console.error('renderPinnedTodoBar err:', err); }

      safeShowToast(pinned ? '📌 Đã thêm & treo lên đầu trang!' : '✓ Đã thêm việc cần làm!');
      return false;
    } catch (err) {
      alert('Lỗi khi thêm việc: ' + (err && err.message ? err.message : err));
      return false;
    }
  };

  function bindTodoForm() {
    const form = document.getElementById('todo-form');
    if (form && !form.dataset.boundV11) {
      form.dataset.boundV11 = '1';
      form.addEventListener('submit', function(ev) {
        ev.preventDefault();
        window.addTodoItem(ev);
      });
    }
    const btn = form ? form.querySelector('button') : null;
    if (btn && !btn.dataset.boundV11) {
      btn.dataset.boundV11 = '1';
      btn.setAttribute('type', 'button');
      btn.addEventListener('click', function(ev) {
        ev.preventDefault();
        window.addTodoItem(ev);
      });
    }
    try { if (typeof renderTodos === 'function') renderTodos(); } catch (_) {}
    try { if (typeof renderPinnedTodoBar === 'function') renderPinnedTodoBar(); } catch (_) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindTodoForm);
  } else {
    bindTodoForm();
  }
})();




// =========================================================
// PATCH v1.4: MÃ TRA CỨU, TỰ ĐỘNG GIA HẠN PHIẾU HẸN & HIỆU ỨNG BƯỚC 4
// =========================================================
(function() {
  function isStep4(rec) {
    return !!(rec && typeof rec.stage === 'string' && rec.stage.startsWith('4.'));
  }

  function syncStep4ModalBox(stage) {
    const box = document.getElementById('sa-step4-box');
    const codeInp = document.getElementById('sa-receipt-code');
    const dueInp = document.getElementById('sa-receipt-due-date');
    const rec = (typeof state !== 'undefined' && Array.isArray(state.records))
      ? state.records.find(r => r.id === state.activeDetailId)
      : null;

    const is4 = typeof stage === 'string' && stage.startsWith('4.');
    if (box) box.classList.toggle('hidden', !is4);
    if (is4 && rec) {
      if (codeInp) codeInp.value = rec.receiptCode || '';
      if (dueInp) dueInp.value = rec.receiptDueDate || rec.dueDate || '';
    }
  }

  const baseOpenStageAssignModal = typeof openStageAssignModal === 'function' ? openStageAssignModal : null;
  window.openStageAssignModal = function(stage) {
    if (baseOpenStageAssignModal) baseOpenStageAssignModal(stage);
    syncStep4ModalBox(stage);
  };

  function applyStep4Visuals() {
    if (typeof state === 'undefined' || !Array.isArray(state.records)) return;
    const byId = new Map(state.records.map(r => [r.id, r]));

    document.querySelectorAll('#records-tbody tr[onclick]').forEach(tr => {
      const m = (tr.getAttribute('onclick') || '').match(/openDetailModal\('([^']+)'\)/);
      if (!m) return;
      const rec = byId.get(m[1]);
      if (!rec) return;
      const step4 = isStep4(rec);
      tr.classList.toggle('record-step4-glow', step4);

      const firstCell = tr.cells && tr.cells[0];
      if (!firstCell) return;
      let chip = firstCell.querySelector('.step4-receipt-chip');
      if (rec.receiptCode || step4) {
        if (!chip) {
          chip = document.createElement('div');
          chip.className = 'step4-receipt-chip mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-300 text-[10px] font-mono font-bold step4-badge-pulse';
          firstCell.appendChild(chip);
        }
        chip.textContent = rec.receiptCode ? ('🏛️ Mã nộp: ' + rec.receiptCode) : '🏛️ Đã nộp Một cửa';
      } else if (chip) {
        chip.remove();
      }
    });

    document.querySelectorAll('#view-timeline-container [onclick]').forEach(card => {
      const m = (card.getAttribute('onclick') || '').match(/openDetailModal\('([^']+)'\)/);
      if (!m) return;
      const rec = byId.get(m[1]);
      if (!rec) return;
      card.classList.toggle('record-card-step4', isStep4(rec));
    });

    const detCodeEl = document.getElementById('det-code');
    if (detCodeEl && state.activeDetailId) {
      const rec = byId.get(state.activeDetailId);
      let badge = document.getElementById('det-step4-receipt-badge');
      if (rec && (rec.receiptCode || isStep4(rec))) {
        if (!badge) {
          badge = document.createElement('span');
          badge.id = 'det-step4-receipt-badge';
          badge.className = 'ml-2 px-2 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-300 text-[11px] font-mono font-bold step4-badge-pulse';
          detCodeEl.insertAdjacentElement('afterend', badge);
        }
        badge.textContent = rec.receiptCode
          ? ('🏛️ Mã nộp: ' + rec.receiptCode + (rec.receiptDueDate ? ' • Hẹn: ' + rec.receiptDueDate.split('-').reverse().join('/') : ''))
          : '🏛️ Đã nộp Một cửa';
      } else if (badge) {
        badge.remove();
      }
    }
  }

  document.addEventListener('submit', function(e) {
    if (!e.target || e.target.id !== 'stage-assign-form') return;
    if (typeof state === 'undefined' || !Array.isArray(state.records)) return;
    const rec = state.records.find(r => r.id === state.activeDetailId);
    const stageEl = document.getElementById('sa-target-stage');
    const newStage = stageEl ? stageEl.value : '';
    if (!rec || !newStage.startsWith('4.')) return;

    const codeInp = document.getElementById('sa-receipt-code');
    const dueInp = document.getElementById('sa-receipt-due-date');
    const receiptCode = codeInp ? codeInp.value.trim() : '';
    const receiptDueDate = dueInp ? dueInp.value : '';

    if (receiptCode) rec.receiptCode = receiptCode;
    if (receiptDueDate) {
      rec.receiptDueDate = receiptDueDate;
      rec.dueDate = receiptDueDate;
      rec.history = rec.history || [];
      rec.history.unshift({
        time: (typeof nowTimeStr === 'function') ? nowTimeStr() : new Date().toLocaleString('vi-VN'),
        user: (state.currentUser && state.currentUser.fullName) ? state.currentUser.fullName : 'Hệ thống',
        action: 'Tự động gia hạn hạn hồ sơ theo phiếu hẹn: ' + receiptDueDate.split('-').reverse().join('/') + (receiptCode ? ' (Mã nộp: ' + receiptCode + ')' : '')
      });
    }
    if (typeof saveRecordToCloud === 'function') {
      saveRecordToCloud(rec);
    }
    setTimeout(applyStep4Visuals, 150);
    setTimeout(applyStep4Visuals, 600);
  }, true);

  const baseRenderRecords = typeof renderRecords === 'function' ? renderRecords : null;
  window.renderRecords = function() {
    if (baseRenderRecords) baseRenderRecords.apply(this, arguments);
    applyStep4Visuals();
  };

  const baseRenderDetail = typeof renderDetailModalContent === 'function' ? renderDetailModalContent : null;
  window.renderDetailModalContent = function() {
    if (baseRenderDetail) baseRenderDetail.apply(this, arguments);
    applyStep4Visuals();
  };

  const tbody = document.getElementById('records-tbody');
  if (tbody && typeof MutationObserver !== 'undefined') {
    new MutationObserver(() => applyStep4Visuals()).observe(tbody, { childList: true, subtree: true });
  }

  setTimeout(applyStep4Visuals, 400);
})();
