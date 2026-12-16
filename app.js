let state = {
  users: [],
  records: [],
  logs: [],
  config: {
    driveFolderUrl: DEFAULT_DRIVE_FOLDER_URL,
    gasUrl: '',
    zaloWebhook: ''
  },
  currentUser: null,
  quickFilter: 'all',
  viewMode: 'table',
  activeDetailId: null,
  lastUpdatedAt: 0,
  isSyncing: false
};

// Đọc tham số cấu hình đồng bộ nếu mở bằng link chia sẻ sang điện thoại (?gas=...&drive=...)
function applyUrlConfigParams() {
  try {
    const params = new URLSearchParams(window.location.search);
    const gasParam = params.get('gas');
    const driveParam = params.get('drive');
    const zaloParam = params.get('zalo');
    let changed = false;
    if (gasParam) {
      state.config.gasUrl = decodeURIComponent(gasParam);
      changed = true;
    }
    if (driveParam) {
      state.config.driveFolderUrl = decodeURIComponent(driveParam);
      changed = true;
    }
    if (zaloParam) {
      state.config.zaloWebhook = decodeURIComponent(zaloParam);
      changed = true;
    }
    if (changed) {
      localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(state.config));
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  } catch (e) {
    console.warn('URL param parse:', e);
  }
}

// Chuẩn hóa số điện thoại: luôn giữ số 0 ở đầu (VD: 988123456 -> 0988123456)
function normalizePhone(rawPhone) {
  if (rawPhone === null || rawPhone === undefined) return '';
  let str = String(rawPhone).trim();
  if (!str) return '';
  if (/^[1-9]\d{8,9}$/.test(str)) {
    str = '0' + str;
  }
  return str;
}

function normalizeIsoDate(rawVal) {
  if (!rawVal) return offsetDateStr(7);
  const str = String(rawVal).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return offsetDateStr(7);
}

function sanitizeRecordsList(list) {
  return (Array.isArray(list) ? list : []).map(r => ({
    ...r,
    phone: normalizePhone(r.phone),
    receiveDate: normalizeIsoDate(r.receiveDate),
    dueDate: normalizeIsoDate(r.dueDate),
    expenses: Array.isArray(r.expenses) ? r.expenses : [],
    notes: Array.isArray(r.notes) ? r.notes : [],
    history: Array.isArray(r.history) ? r.history : []
  }));
}

function loadAllState() {
  try {
    const savedConfig = JSON.parse(localStorage.getItem(STORAGE_KEYS.CONFIG));
    if (savedConfig) {
      state.config = {
        ...state.config,
        ...savedConfig,
        driveFolderUrl: savedConfig.driveFolderUrl || DEFAULT_DRIVE_FOLDER_URL
      };
    }
    applyUrlConfigParams();

    const savedUsers = JSON.parse(localStorage.getItem(STORAGE_KEYS.USERS));
    state.users = (Array.isArray(savedUsers) && savedUsers.length > 0) ? savedUsers : DEFAULT_USERS;
    if (!savedUsers) localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(state.users));

    const savedRecords = JSON.parse(localStorage.getItem(STORAGE_KEYS.RECORDS));
    const rawList = (Array.isArray(savedRecords) && savedRecords.length > 0) ? savedRecords : getSeedRecords();
    state.records = sanitizeRecordsList(rawList);
    state.lastUpdatedAt = Number(localStorage.getItem('geotask_pro_last_updated') || 0);

    const savedLogs = JSON.parse(localStorage.getItem(STORAGE_KEYS.LOGS));
    state.logs = Array.isArray(savedLogs) ? savedLogs : [
      { time: new Date().toLocaleString('vi-VN'), user: 'Hệ thống', text: 'Khởi tạo dữ liệu GeoTask Pro v2.6.' }
    ];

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

// Lưu cục bộ & tự động đẩy đồng bộ lên Cloud cho thiết bị khác
function saveAllState(skipCloudPush = false) {
  localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(state.users));
  localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(state.records));
  localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(state.logs));
  localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(state.config));

  if (!skipCloudPush) {
    state.lastUpdatedAt = Date.now();
    localStorage.setItem('geotask_pro_last_updated', String(state.lastUpdatedAt));
    scheduleCloudPush();
  }
}

// =========================================================================
// ĐỒNG BỘ 2 CHIỀU TRỰC TIẾP GIỮA MÁY TÍNH & ĐIỆN THOẠI (CLOUD REALTIME SYNC)
// =========================================================================
function updateSyncIndicator(mode, label) {
  const btn = document.getElementById('sync-status-btn');
  const dot = document.getElementById('sync-dot');
  const txt = document.getElementById('sync-status-text');
  if (!btn || !dot || !txt) return;

  txt.textContent = label;
  if (mode === 'synced') {
    btn.className = 'text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-emerald-500/30 transition';
    dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
  } else if (mode === 'syncing') {
    btn.className = 'text-[11px] px-2.5 py-0.5 rounded-full bg-sky-500/20 text-sky-200 border border-sky-400/40 font-semibold flex items-center gap-1.5 cursor-pointer transition';
    dot.className = 'w-2 h-2 rounded-full bg-sky-400 animate-ping';
  } else if (mode === 'error') {
    btn.className = 'text-[11px] px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-200 border border-rose-400/40 font-semibold flex items-center gap-1.5 cursor-pointer transition';
    dot.className = 'w-2 h-2 rounded-full bg-rose-400';
  } else {
    btn.className = 'text-[11px] px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/40 font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-amber-500/30 transition';
    dot.className = 'w-2 h-2 rounded-full bg-amber-400';
  }
}

function scheduleCloudPush() {
  if (!state.config.gasUrl) {
    updateSyncIndicator('off', 'Chưa bật đồng bộ Cloud');
    return;
  }
  clearTimeout(window._cloudPushTimer);
  window._cloudPushTimer = setTimeout(() => {
    pushToCloud();
  }, 600);
}

async function pushToCloud() {
  if (!state.config.gasUrl) return;
  updateSyncIndicator('syncing', 'Đang đồng bộ lên Cloud...');
  try {
    const resp = await fetch(state.config.gasUrl, {
      method: 'POST',
      body: JSON.stringify({
        action: 'syncPush',
        rootFolderId: extractDriveFolderId(state.config.driveFolderUrl),
        updatedAt: state.lastUpdatedAt,
        records: state.records,
        users: state.users,
        logs: state.logs
      })
    });
    const data = await resp.json();
    if (data && data.status === 'ok') {
      const timeStr = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      updateSyncIndicator('synced', `Đã đồng bộ (${timeStr})`);
    } else {
      updateSyncIndicator('error', 'Lỗi đồng bộ Cloud');
    }
  } catch (err) {
    console.warn('Cloud push error:', err);
    updateSyncIndicator('error', 'Mất kết nối Cloud');
  }
}

async function pullFromCloud(notifyUser = false) {
  if (!state.config.gasUrl || state.isSyncing) {
    if (!state.config.gasUrl && notifyUser) {
      switchMainTab('cloud');
      showToast('Hãy dán URL Web App Google Apps Script để bật đồng bộ Máy tính ↔ Điện thoại!');
    }
    return;
  }

  state.isSyncing = true;
  updateSyncIndicator('syncing', 'Đang kiểm tra dữ liệu mới...');
  try {
    const rootId = extractDriveFolderId(state.config.driveFolderUrl);
    const sep = state.config.gasUrl.includes('?') ? '&' : '?';
    const url = `${state.config.gasUrl}${sep}rootFolderId=${encodeURIComponent(rootId)}&t=${Date.now()}`;
    const resp = await fetch(url);
    const remote = await resp.json();

    if (remote && typeof remote.updatedAt === 'number') {
      if (remote.updatedAt > state.lastUpdatedAt && Array.isArray(remote.records)) {
        state.records = sanitizeRecordsList(remote.records);
        if (Array.isArray(remote.users) && remote.users.length > 0) state.users = remote.users;
        if (Array.isArray(remote.logs)) state.logs = remote.logs;
        state.lastUpdatedAt = remote.updatedAt;
        localStorage.setItem('geotask_pro_last_updated', String(state.lastUpdatedAt));
        saveAllState(true);
        populateSelectOptions();
        renderRecords();
        if (state.activeDetailId) {
          const stillExists = state.records.find(r => r.id === state.activeDetailId);
          if (stillExists) openDetailModal(state.activeDetailId);
        }
        if (notifyUser) showToast('Đã cập nhật dữ liệu mới nhất từ thiết bị khác!');
      } else if (remote.updatedAt === 0 && state.records.length > 0) {
        await pushToCloud();
        if (notifyUser) showToast('Đã đẩy dữ liệu hiện tại lên Google Drive!');
      } else if (notifyUser) {
        showToast('Dữ liệu trên máy tính & điện thoại đã khớp mới nhất!');
      }
      const timeStr = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      updateSyncIndicator('synced', `Đã đồng bộ (${timeStr})`);
    }
  } catch (err) {
    console.warn('Cloud pull error:', err);
    updateSyncIndicator('error', 'Lỗi đồng bộ Cloud');
    if (notifyUser) showToast('Không thể kết nối URL Apps Script. Kiểm tra lại đường dẫn!');
  } finally {
    state.isSyncing = false;
  }
}

function manualSyncNow(notify = true) {
  pullFromCloud(notify);
}

function startRealtimeAutoSync() {
  clearInterval(window._autoSyncInterval);
  if (!state.config.gasUrl) {
    updateSyncIndicator('off', 'Chưa bật đồng bộ Cloud');
    return;
  }
  pullFromCloud(false);
  window._autoSyncInterval = setInterval(() => {
    if (!document.hidden && state.config.gasUrl) {
      pullFromCloud(false);
    }
  }, 12000);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.config.gasUrl) {
    pullFromCloud(false);
  }
});

// Hỗ trợ phím ESC để đóng nhanh bất kỳ cửa sổ nào đang mở
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!document.getElementById('detail-modal').classList.contains('hidden')) closeDetailModal();
    if (!document.getElementById('record-modal').classList.contains('hidden')) closeRecordModal();
    if (!document.getElementById('user-modal').classList.contains('hidden')) {
      document.getElementById('user-modal').classList.add('hidden');
    }
  }
});

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.add('hidden'), 3400);
}

function pushSystemLog(text) {
  state.logs.unshift({
    time: new Date().toLocaleString('vi-VN'),
    user: state.currentUser ? state.currentUser.fullName : 'Hệ thống',
    text
  });
  if (state.logs.length > 250) state.logs.length = 250;
}

function isAdminUser() {
  return state.currentUser && state.currentUser.role === 'admin';
}

function isRecordCompleted(rec) {
  return rec.stage === WORKFLOW_STAGES[4];
}

function hasPinnedNotes(rec) {
  return Array.isArray(rec.notes) && rec.notes.some(n => n.pinned);
}

function getTotalExpense(rec) {
  return (rec.expenses || []).reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
}

// AUTHENTICATION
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

  document.querySelectorAll('.admin-only').forEach(el => {
    el.classList.toggle('hidden', user.role !== 'admin');
  });
  document.querySelectorAll('.finance-col').forEach(el => {
    el.classList.toggle('hidden', user.role === 'ctv');
  });

  populateSelectOptions();
  loadCloudConfigToInputs();
  renderRecords();
  renderCompletedRecords();
  renderUsersList();
  renderSystemLogs();
  startRealtimeAutoSync();
  if (window.lucide) lucide.createIcons();
}

function logout() {
  state.currentUser = null;
  clearInterval(window._autoSyncInterval);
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

// DEADLINE CALCULATION & 3-COLOR CLASSIFICATION (GREEN / YELLOW / RED)
function getDeadlineMeta(rec) {
  if (isRecordCompleted(rec)) {
    return {
      status: 'completed',
      diff: 999,
      label: 'Đã trả kết quả',
      badgeClass: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
      rowClass: 'bg-emerald-50/40 border-l-4 border-emerald-500',
      cardClass: 'record-card-green'
    };
  }
  const isoDue = normalizeIsoDate(rec.dueDate);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(isoDue + 'T00:00:00');
  const diff = Math.round((due - today) / (1000 * 60 * 60 * 24));
  const pinned = hasPinnedNotes(rec);

  if (diff < 0) {
    return {
      status: 'overdue',
      diff,
      label: `Quá hạn ${Math.abs(diff)} ngày`,
      badgeClass: 'bg-rose-600 text-white font-bold',
      rowClass: 'record-row-red',
      cardClass: 'record-card-red'
    };
  }
  if (diff === 0) {
    return {
      status: 'due_soon',
      diff: 0,
      label: 'Hạn hôm nay!',
      badgeClass: 'bg-amber-500 text-white font-bold',
      rowClass: 'record-row-yellow',
      cardClass: 'record-card-yellow'
    };
  }
  if (diff <= 3) {
    return {
      status: 'due_soon',
      diff,
      label: `Còn ${diff} ngày`,
      badgeClass: 'bg-amber-400 text-slate-950 font-bold',
      rowClass: 'record-row-yellow',
      cardClass: 'record-card-yellow'
    };
  }
  return {
    status: 'green',
    diff,
    label: `Còn ${diff} ngày`,
    badgeClass: 'bg-emerald-600 text-white font-semibold',
    rowClass: pinned ? 'record-row-yellow' : 'record-row-green',
    cardClass: pinned ? 'record-card-yellow' : 'record-card-green'
  };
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
  document.querySelectorAll('.kpi-card').forEach(btn => {
    btn.classList.remove('border-2', 'border-teal-600');
  });
  const activeKey = filterKey === 'urgent' ? 'overdue' : filterKey;
  const activeBtn = document.getElementById('kpi-' + activeKey);
  if (activeBtn) {
    activeBtn.classList.add('border-2', 'border-teal-600');
  }
  renderRecords();
}

function switchViewMode(mode) {
  state.viewMode = mode;
  document.getElementById('btn-view-table').className = mode === 'table'
    ? 'px-3 py-2 bg-slate-800 text-white cursor-pointer'
    : 'px-3 py-2 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer';
  document.getElementById('btn-view-timeline').className = mode === 'timeline'
    ? 'px-3 py-2 bg-slate-800 text-white cursor-pointer'
    : 'px-3 py-2 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer';
  document.getElementById('view-table-container').classList.toggle('hidden', mode !== 'table');
  document.getElementById('view-timeline-container').classList.toggle('hidden', mode !== 'timeline');
  renderRecords();
}

// RENDER TAB 1: CHỈ HỒ SƠ ĐANG XỬ LÝ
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
      const phoneStr = normalizePhone(r.phone);
      const hay = `${r.code} ${r.owner} ${phoneStr} ${r.address} ${r.sheetNo || ''} ${r.parcelNo || ''} ${r.type}`.toLowerCase();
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
      const phoneDisplay = normalizePhone(r.phone);

      return `
        <tr onclick="openDetailModal('${r.id}')" title="Bấm vào thanh hồ sơ để xem chi tiết" class="cursor-pointer transition ${meta.rowClass}">
          <td class="py-3 px-3.5 align-top">
            <div class="flex flex-wrap items-center gap-1.5">
              ${isPinnedRecord ? `<span class="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500 text-white shadow-2xs">📌 NỔI BẬT</span>` : ''}
              <span class="font-mono font-bold text-teal-900">${r.code}</span>
              <a href="${driveUrl}" target="_blank" onclick="event.stopPropagation()" title="Mở thư mục Google Drive" class="text-[11px] px-1.5 py-0.2 rounded bg-white/80 hover:bg-teal-100 text-teal-800 border border-teal-300 font-semibold">📁 Drive</a>
              ${docCount > 0 ? `<span class="text-[10px] px-1.5 py-0.2 rounded bg-white/80 text-teal-800 border border-teal-300 font-semibold">${docCount} file</span>` : ''}
            </div>
            <div class="font-semibold text-slate-800 mt-0.5">${r.type}</div>
            ${displayNote ? `<div class="mt-1 inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded ${displayNote.pinned ? 'bg-amber-200 text-amber-950 border border-amber-400 font-semibold' : 'bg-white/80 text-slate-700 border border-slate-300'} max-w-[240px] truncate" title="${displayNote.text}">📌 ${displayNote.text}</div>` : ''}
          </td>
          <td class="py-3 px-3.5 align-top">
            <div class="font-bold text-slate-900">${r.owner}</div>
            <div class="text-[11px] text-slate-700 font-mono">${phoneDisplay || '---'} • <span class="font-sans">DT: ${r.area || '0'} m²</span></div>
            <div class="text-[11px] text-slate-600">${r.address}</div>
          </td>
          <td class="py-3 px-3.5 align-top text-center">
            <span class="inline-block font-mono font-bold px-2 py-0.5 rounded bg-white/80 border border-slate-300 text-slate-800">${r.sheetNo || '---'}</span>
          </td>
          <td class="py-3 px-3.5 align-top text-center">
            <span class="inline-block font-mono font-bold px-2 py-0.5 rounded bg-white/90 text-teal-900 border border-teal-300">${r.parcelNo || '---'}</span>
          </td>
          <td class="py-3 px-3.5 align-top">
            <span class="inline-block px-2 py-0.5 rounded-md text-[11px] shadow-2xs ${meta.badgeClass}">${meta.label}</span>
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
              <button onclick="quickExtendRecord('${r.id}', 3)" title="Gia hạn thêm 3 ngày" class="px-2.5 py-1.5 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold rounded-lg shadow-2xs cursor-pointer">+3d</button>
              <button onclick="copyZaloSingle('${r.id}')" title="Sao chép nhắc hạn Zalo" class="px-2.5 py-1.5 bg-white hover:bg-sky-100 text-sky-800 border border-sky-300 font-semibold rounded-lg shadow-2xs cursor-pointer">Zalo</button>
              ${canDelete ? `<button onclick="deleteRecordById('${r.id}')" title="Xóa hồ sơ" class="px-2.5 py-1.5 bg-white hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-300 font-semibold rounded-lg shadow-2xs transition cursor-pointer">Xóa</button>` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  renderTimelineView(filtered);
  renderCompletedRecords();
  if (window.lucide) lucide.createIcons();
}

// RENDER TAB 1B: HỒ SƠ ĐÃ HOÀN THÀNH
function renderCompletedRecords() {
  const tbody = document.getElementById('completed-tbody');
  const empty = document.getElementById('completed-empty-state');
  const totalEl = document.getElementById('completed-tab-total');
  if (!tbody) return;

  const allCompleted = getVisibleRecords().filter(r => isRecordCompleted(r));
  if (totalEl) totalEl.textContent = allCompleted.length;

  const qInput = document.getElementById('completed-search-input');
  const q = qInput ? qInput.value.trim().toLowerCase() : '';

  const filtered = allCompleted.filter(r => {
    if (!q) return true;
    const phoneStr = normalizePhone(r.phone);
    const hay = `${r.code} ${r.owner} ${phoneStr} ${r.address} ${r.sheetNo || ''} ${r.parcelNo || ''} ${r.type}`.toLowerCase();
    return hay.includes(q);
  });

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
    const phoneDisplay = normalizePhone(r.phone);

    return `
      <tr onclick="openDetailModal('${r.id}')" title="Bấm vào thanh hồ sơ để xem chi tiết" class="cursor-pointer bg-emerald-50/30 hover:bg-emerald-50/80 border-l-4 border-emerald-500 transition">
        <td class="py-3 px-3.5 align-top">
          <div class="font-mono font-bold text-teal-900">${r.code}</div>
          <div class="font-semibold text-slate-700 mt-0.5">${r.type}</div>
        </td>
        <td class="py-3 px-3.5 align-top">
          <div class="font-bold text-slate-900">${r.owner}</div>
          <div class="text-[11px] text-slate-600 font-mono">${phoneDisplay || '---'} • <span class="font-sans">DT: ${r.area || '0'} m²</span></div>
          <div class="text-[11px] text-slate-500">${r.address}</div>
        </td>
        <td class="py-3 px-3.5 align-top text-center">
          <span class="inline-block font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800">${r.sheetNo || '---'}</span>
        </td>
        <td class="py-3 px-3.5 align-top text-center">
          <span class="inline-block font-mono font-bold px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">${r.parcelNo || '---'}</span>
        </td>
        <td class="py-3 px-3.5 align-top">
          <span class="inline-block px-2 py-0.5 rounded-md text-[11px] bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold">✓ Đã trả kết quả</span>
          <div class="text-[11px] text-slate-500 mt-1">Hạn gốc: ${formatDateVN(r.dueDate)}</div>
        </td>
        <td class="py-3 px-3.5 align-top">
          <div class="font-semibold text-slate-700">${staffName}</div>
          ${r.ctv ? `<div class="text-[11px] text-slate-500">CTV: ${r.ctv}</div>` : ''}
        </td>
        <td class="py-3 px-3.5 align-top ${isCtv ? 'hidden' : ''}">
          <div class="font-bold text-slate-900">Thu: ${formatMoney(totalRev)}</div>
          <div class="text-[11px] text-rose-600">Chi: ${formatMoney(totalExp)}</div>
          <div class="text-[11px] font-bold ${netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}">Lãi: ${formatMoney(netProfit)}</div>
        </td>
        <td class="py-3 px-3.5 align-top text-right whitespace-nowrap" onclick="event.stopPropagation()">
          <div class="inline-flex items-center gap-1.5">
            <button onclick="reopenCompletedRecord('${r.id}')" title="Chuyển lại về Đang xử lý" class="px-2.5 py-1.5 bg-white hover:bg-amber-50 text-amber-800 border border-amber-300 font-semibold rounded-lg cursor-pointer">Mở lại</button>
            ${canDelete ? `<button onclick="deleteRecordById('${r.id}')" title="Xóa hồ sơ" class="px-2.5 py-1.5 bg-white hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-300 font-semibold rounded-lg transition cursor-pointer">Xóa</button>` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function reopenCompletedRecord(id) {
  const rec = state.records.find(r => r.id === id);
  if (!rec) return;
  rec.stage = WORKFLOW_STAGES[3];
  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser ? state.currentUser.fullName : 'Cán bộ';
  rec.history.unshift({ time: nowStr, user: actor, action: 'Khôi phục hồ sơ từ tab Đã hoàn thành về Đang xử lý.' });
  pushSystemLog(`Mở lại hồ sơ ${rec.code} (${rec.owner}).`);
  saveAllState();
  renderRecords();
  showToast(`Đã chuyển hồ sơ ${rec.code} về danh sách Đang xử lý!`);
}

function renderTimelineView(list) {
  const container = document.getElementById('view-timeline-container');
  const groups = [
    { title: '🔴 Đỏ — Quá hạn trả kết quả (Xử lý ngay)', color: 'border-rose-300 bg-rose-50/50', items: list.filter(r => getDeadlineMeta(r).status === 'overdue') },
    { title: '🟡 Vàng — Sắp đến hạn trong 3 ngày tới', color: 'border-amber-300 bg-amber-50/50', items: list.filter(r => getDeadlineMeta(r).status === 'due_soon') },
    { title: '🟢 Xanh — Còn hạn trên 3 ngày', color: 'border-emerald-300 bg-emerald-50/40', items: list.filter(r => getDeadlineMeta(r).status === 'green') }
  ];

  container.innerHTML = groups.map(g => `
    <div class="rounded-xl border ${g.color} p-4 shadow-sm">
      <h4 class="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">${g.title} (${g.items.length})</h4>
      ${g.items.length === 0 ? '<p class="text-xs text-slate-400">Không có hồ sơ trong nhóm này.</p>' : `
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          ${g.items.map(r => {
            const meta = getDeadlineMeta(r);
            const isPinned = hasPinnedNotes(r);
            return `
              <div onclick="openDetailModal('${r.id}')" class="p-3 rounded-xl cursor-pointer transition shadow-2xs ${meta.cardClass}">
                <div class="flex items-center justify-between gap-1">
                  <div class="flex items-center gap-1.5">
                    ${isPinned ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500 text-white">📌</span>` : ''}
                    <span class="font-mono text-xs font-bold text-teal-900">${r.code}</span>
                  </div>
                  <span class="text-[10px] px-2 py-0.5 rounded ${meta.badgeClass}">${meta.label}</span>
                </div>
                <div class="font-bold text-xs text-slate-900 mt-1">${r.owner} — ${r.type}</div>
                <div class="text-[11px] text-slate-700 mt-0.5">${r.address} • Tờ <b>${r.sheetNo || '-'}</b> / Thửa <b>${r.parcelNo || '-'}</b></div>
                <div class="text-[11px] text-slate-700 mt-1.5 pt-1.5 border-t border-black/10 flex justify-between">
                  <span>Hạn: <b>${formatDateVN(r.dueDate)}</b></span>
                  <span class="text-teal-800 font-semibold">Mở chi tiết →</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </div>
  `).join('');
}

// DELETE RECORD (ADMIN ONLY)
function deleteRecordById(id) {
  if (!isAdminUser()) {
    showToast('Chỉ tài khoản Quản lý mới có quyền xóa hồ sơ!');
    return;
  }
  const rec = state.records.find(r => r.id === id);
  if (!rec) return;
  if (!confirm(`Bạn có chắc chắn muốn XÓA VĨNH VIỄN hồ sơ ${rec.code} của chủ đất "${rec.owner}" không?`)) return;

  state.records = state.records.filter(r => r.id !== id);
  pushSystemLog(`Quản lý ${state.currentUser.fullName} đã xóa hồ sơ ${rec.code} (${rec.owner}).`);
  saveAllState();
  populateSelectOptions();
  renderRecords();
  if (state.activeDetailId === id) closeDetailModal();
  showToast(`Đã xóa hồ sơ ${rec.code}!`);
}

function deleteDetailRecord() {
  if (state.activeDetailId) deleteRecordById(state.activeDetailId);
}

// CREATE / EDIT MODAL
function populateSelectOptions() {
  const fAssignee = document.getElementById('filter-assignee');
  const rAssignee = document.getElementById('rec-assignee');
  const rStage = document.getElementById('rec-stage');
  const edRec = document.getElementById('editor-record-select');

  const staffOptions = state.users.filter(u => u.role !== 'ctv').map(u => `<option value="${u.username}">${u.fullName}</option>`).join('');
  fAssignee.innerHTML = '<option value="">Tất cả cán bộ</option>' + staffOptions;
  rAssignee.innerHTML = staffOptions;
  rStage.innerHTML = WORKFLOW_STAGES.map(s => `<option value="${s}">${s}</option>`).join('');
  edRec.innerHTML = state.records.map(r => `<option value="${r.id}">${r.code} — ${r.owner} (Tờ ${r.sheetNo || '-'} / Thửa ${r.parcelNo || '-'})</option>`).join('');
}

function regenerateRecordCode() {
  const d = new Date();
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  document.getElementById('rec-code').value = `HS-${ymd}-${rand}`;
}

function calculateDueDate() {
  const recDate = document.getElementById('rec-receive-date').value;
  const days = parseInt(document.getElementById('rec-days').value || '15', 10);
  if (!recDate) return;
  const d = new Date(recDate + 'T00:00:00');
  d.setDate(d.getDate() + days);
  document.getElementById('rec-due-date').value = d.toISOString().split('T')[0];
}

function setQuickDays(days) {
  document.getElementById('rec-days').value = days;
  calculateDueDate();
}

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

function closeRecordModal() {
  document.getElementById('record-modal').classList.add('hidden');
}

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
        drive: {
          ...state.records[idx].drive,
          url: manualDrive || (state.records[idx].drive && state.records[idx].drive.url) || state.config.driveFolderUrl
        }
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
      history: [{
        time: nowStr,
        user: actor,
        action: `Tự động tạo mã ${code} & lập thư mục Drive: ${driveMeta.parentName}.`
      }]
    };

    state.records.unshift(newRec);
    targetRecord = newRec;
    pushSystemLog(`Tạo mới hồ sơ ${code} (${owner}) — Tờ ${payload.sheetNo} / Thửa ${payload.parcelNo}.`);
  }

  const uploadedPayloads = [];
  if (targetRecord && initFilesInput && initFilesInput.files && initFilesInput.files.length > 0) {
    targetRecord.drive = targetRecord.drive || buildDefaultDriveMeta(code, owner, address);
    targetRecord.drive.files = targetRecord.drive.files || [];
    for (const f of initFilesInput.files) {
      targetRecord.drive.files.unshift({ name: f.name, label: f.name, subfolder: initDocCat, time: nowStr });
      targetRecord.history.unshift({ time: nowStr, user: actor, action: `Đính kèm giấy tờ "${f.name}" vào mục ${initDocCat}.` });
      if (state.config.gasUrl) {
        const b64 = await fileToBase64(f);
        uploadedPayloads.push({
          subfolder: initDocCat,
          fileName: f.name,
          mimeType: f.type || 'application/octet-stream',
          base64Data: b64.split(',')[1]
        });
      }
    }
  }

  saveAllState();
  populateSelectOptions();
  renderRecords();
  closeRecordModal();
  showToast(editId ? 'Đã lưu cập nhật hồ sơ!' : `Đã tạo hồ sơ ${code} & đồng bộ!`);

  if (state.config.gasUrl && targetRecord) {
    try {
      const resp = await fetch(state.config.gasUrl, {
        method: 'POST',
        body: JSON.stringify({
          action: editId ? 'upsertRecord' : 'createRecordAndFolder',
          rootFolderId: extractDriveFolderId(state.config.driveFolderUrl),
          record: targetRecord,
          files: uploadedPayloads
        })
      });
      const resData = await resp.json();
      if (resData && resData.folderUrl) {
        targetRecord.drive.url = resData.folderUrl;
        saveAllState();
        renderRecords();
      }
    } catch (err) {
      console.warn('Drive sync fallback:', err);
    }
  }
});

// DETAIL MODAL
function openDetailModal(id) {
  const rec = state.records.find(r => r.id === id);
  if (!rec) return;
  state.activeDetailId = id;
  cancelInlineDeadlineEdit();
  document.getElementById('det-rev-edit-box').classList.add('hidden');

  const meta = getDeadlineMeta(rec);
  const isCtv = state.currentUser && state.currentUser.role === 'ctv';
  const isPinned = hasPinnedNotes(rec);
  const phoneDisplay = normalizePhone(rec.phone);

  document.getElementById('det-code').textContent = rec.code;
  const badge = document.getElementById('det-deadline-badge');
  badge.textContent = meta.label;
  badge.className = 'text-xs px-2 py-0.5 rounded ' + meta.badgeClass;

  const pinBadge = document.getElementById('det-pinned-badge');
  if (pinBadge) pinBadge.classList.toggle('hidden', !isPinned);

  document.getElementById('det-title').textContent = `${rec.type} — ${rec.owner}`;
  document.getElementById('det-owner').textContent = rec.owner;
  document.getElementById('det-phone').textContent = `${phoneDisplay || '---'}${rec.cccd ? ' • CCCD: ' + rec.cccd : ''}`;
  document.getElementById('det-parcel').textContent = `Tờ số: ${rec.sheetNo || '---'} | Thửa số: ${rec.parcelNo || '---'} (${rec.area || '0'} m²)`;
  document.getElementById('det-address').textContent = rec.address;
  document.getElementById('det-due').textContent = `${formatDateVN(rec.dueDate)} (${meta.label})`;

  const delBtn = document.getElementById('btn-det-delete');
  if (delBtn) delBtn.classList.toggle('hidden', !isAdminUser());

  const finSection = document.getElementById('det-finance-section');
  if (isCtv) {
    finSection.classList.add('hidden');
  } else {
    finSection.classList.remove('hidden');
    renderDetailFinance(rec);
  }

  document.getElementById('det-stage-buttons').innerHTML = WORKFLOW_STAGES.map(st => {
    const active = rec.stage === st;
    return `
      <button type="button" onclick="updateDetailStage('${st}')" class="text-left px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-between cursor-pointer ${active ? 'bg-teal-700 text-white border-teal-700' : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'}">
        <span>${st}</span>
        ${active ? '<span>✓ Đang ở bước này</span>' : ''}
      </button>
    `;
  }).join('');

  const dMeta = rec.drive || buildDefaultDriveMeta(rec.code, rec.owner, rec.address);
  document.getElementById('det-drive-open').href = dMeta.url || DEFAULT_DRIVE_FOLDER_URL;
  document.getElementById('det-drive-tree').innerHTML = `
    <div class="font-bold text-teal-800">📁 ${dMeta.parentName}</div>
    ${(dMeta.subfolders || []).map(sf => `<div class="pl-4 text-slate-600">└── 📂 ${sf}</div>`).join('')}
  `;

  const filesBox = document.getElementById('det-uploaded-files');
  const files = dMeta.files || [];
  filesBox.innerHTML = files.length === 0
    ? '<p class="text-[11px] text-slate-400">Chưa có giấy tờ nào được tải lên. Hãy chọn loại giấy tờ và tải lên ngay.</p>'
    : files.map(f => `
      <div class="text-[11px] bg-white px-2.5 py-1.5 rounded border border-slate-200 flex items-center justify-between gap-2">
        <div class="truncate">
          <span class="font-bold text-teal-700">[${f.subfolder}]</span>
          <span class="font-semibold text-slate-800">${f.label || f.name}</span>
          <span class="text-slate-400">(${f.name})</span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          ${f.fileUrl ? `<a href="${f.fileUrl}" target="_blank" class="text-blue-600 hover:underline font-semibold">Xem</a>` : ''}
          <span class="text-slate-400">${f.time}</span>
        </div>
      </div>
    `).join('');

  renderDetailNotes(rec);
  renderDetailHistory(rec);

  document.getElementById('detail-modal').classList.remove('hidden');
}

function closeDetailModal() {
  document.getElementById('detail-modal').classList.add('hidden');
  state.activeDetailId = null;
}

// QUẢN LÝ CHI PHÍ & DOANH THU TỪNG HỒ SƠ
function renderDetailFinance(rec) {
  const totalRev = Number(rec.totalFee) || 0;
  const paidRev = Number(rec.paidFee) || 0;
  const remainRev = Math.max(0, totalRev - paidRev);
  const totalExp = getTotalExpense(rec);
  const netProfit = totalRev - totalExp;

  document.getElementById('fin-total-rev').textContent = formatMoney(totalRev);
  document.getElementById('fin-remain-rev').textContent = formatMoney(remainRev);
  document.getElementById('fin-total-exp').textContent = formatMoney(totalExp);
  const profitEl = document.getElementById('fin-net-profit');
  profitEl.textContent = formatMoney(netProfit);
  profitEl.className = `font-extrabold text-xs mt-0.5 ${netProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`;

  const listBox = document.getElementById('det-expenses-list');
  const expenses = rec.expenses || [];
  if (expenses.length === 0) {
    listBox.innerHTML = '<p class="text-[11px] text-slate-400 italic py-1">Chưa ghi nhận khoản chi phí nào (đo đạc, công chứng, phong bì...).</p>';
    return;
  }

  listBox.innerHTML = expenses.map(exp => `
    <div class="bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 flex items-center justify-between gap-2 text-xs">
      <div class="truncate">
        <span class="font-semibold text-slate-800">${exp.name}</span>
        <span class="text-[10px] text-slate-400 ml-1">(${exp.author} • ${exp.time})</span>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <span class="font-bold text-rose-600">-${formatMoney(exp.amount)}</span>
        <button type="button" onclick="deleteRecordExpense('${exp.id}')" title="Xóa khoản chi" class="text-slate-400 hover:text-rose-600 cursor-pointer">🗑️</button>
      </div>
    </div>
  `).join('');
}

function toggleEditRevenueBox() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const box = document.getElementById('det-rev-edit-box');
  const willOpen = box.classList.contains('hidden');
  if (willOpen) {
    document.getElementById('det-edit-total-fee').value = Number(rec.totalFee) || 0;
    document.getElementById('det-edit-paid-fee').value = Number(rec.paidFee) || 0;
    box.classList.remove('hidden');
    box.classList.add('grid');
  } else {
    box.classList.add('hidden');
    box.classList.remove('grid');
  }
}

function saveRevenueEdit() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const newTotal = Math.max(0, Number(document.getElementById('det-edit-total-fee').value) || 0);
  const newPaid = Math.max(0, Number(document.getElementById('det-edit-paid-fee').value) || 0);

  rec.totalFee = newTotal;
  rec.paidFee = newPaid;

  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser ? state.currentUser.fullName : 'Cán bộ';
  rec.history.unshift({
    time: nowStr,
    user: actor,
    action: `Cập nhật doanh thu hồ sơ: Tổng thu ${formatMoney(newTotal)} (Đã tạm ứng ${formatMoney(newPaid)}).`
  });
  pushSystemLog(`Cập nhật thu khách hồ sơ ${rec.code}: ${formatMoney(newTotal)}.`);
  saveAllState();
  document.getElementById('det-rev-edit-box').classList.add('hidden');
  renderDetailFinance(rec);
  renderDetailHistory(rec);
  renderRecords();
  showToast('Đã cập nhật số tiền thu khách!');
}

function addRecordExpense() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  const nameInput = document.getElementById('exp-name-input');
  const amountInput = document.getElementById('exp-amount-input');
  const name = nameInput.value.trim();
  const amount = Number(amountInput.value);

  if (!rec || !name || isNaN(amount) || amount <= 0) {
    showToast('Vui lòng nhập tên khoản chi và số tiền hợp lệ!');
    return;
  }

  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser ? state.currentUser.fullName : 'Cán bộ';
  rec.expenses = rec.expenses || [];
  rec.expenses.unshift({
    id: 'exp-' + Date.now(),
    name,
    amount,
    author: actor,
    time: nowStr
  });

  rec.history.unshift({
    time: nowStr,
    user: actor,
    action: `Thêm khoản chi phí [${name}]: ${formatMoney(amount)}.`
  });
  pushSystemLog(`Thêm chi phí "${name}" (${formatMoney(amount)}) vào hồ sơ ${rec.code}.`);

  nameInput.value = '';
  amountInput.value = '';
  saveAllState();
  renderDetailFinance(rec);
  renderDetailHistory(rec);
  renderRecords();
  showToast(`Đã thêm chi phí "${name}": ${formatMoney(amount)}`);
}

function deleteRecordExpense(expId) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const target = (rec.expenses || []).find(e => e.id === expId);
  if (!target) return;
  if (!confirm(`Xóa khoản chi "${target.name}" (${formatMoney(target.amount)})?`)) return;

  rec.expenses = (rec.expenses || []).filter(e => e.id !== expId);
  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser ? state.currentUser.fullName : 'Cán bộ';
  rec.history.unshift({
    time: nowStr,
    user: actor,
    action: `Xóa khoản chi phí [${target.name}]: ${formatMoney(target.amount)}.`
  });
  pushSystemLog(`Xóa chi phí "${target.name}" tại hồ sơ ${rec.code}.`);
  saveAllState();
  renderDetailFinance(rec);
  renderDetailHistory(rec);
  renderRecords();
  showToast('Đã xóa khoản chi phí!');
}

// TÙY CHỈNH NGÀY HẾT HẠN HỒ SƠ TRỰC TIẾP TRONG CHI TIẾT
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
  if (editBox && viewBox) {
    editBox.classList.add('hidden');
    editBox.classList.remove('flex');
    viewBox.classList.remove('hidden');
  }
}

function saveInlineDeadlineEdit() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  const newDue = document.getElementById('det-due-input').value;
  if (!rec || !newDue) return;

  const oldStr = formatDateVN(rec.dueDate);
  const newStr = formatDateVN(newDue);
  rec.dueDate = normalizeIsoDate(newDue);

  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser ? state.currentUser.fullName : 'Cán bộ';
  rec.history.unshift({
    time: nowStr,
    user: actor,
    action: `Tùy chỉnh hạn trả kết quả từ ${oldStr} sang ${newStr}.`
  });
  pushSystemLog(`Điều chỉnh hạn hồ sơ ${rec.code} sang ${newStr}.`);
  saveAllState();
  openDetailModal(rec.id);
  renderRecords();
  showToast(`Đã cập nhật hạn trả kết quả sang ${newStr}!`);
}

// GHI CHÚ: THÊM, GHIM NỔI BẬT HỒ SƠ, XÓA GHI CHÚ
function renderDetailNotes(rec) {
  const box = document.getElementById('det-notes-list');
  const sorted = [...(rec.notes || [])].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  if (sorted.length === 0) {
    box.innerHTML = '<p class="text-[11px] text-slate-400 py-2">Chưa có ghi chú nào cho hồ sơ này.</p>';
    return;
  }
  box.innerHTML = sorted.map(n => `
    <div class="p-2.5 rounded-lg border ${n.pinned ? 'bg-amber-50 border-amber-400 shadow-2xs' : 'bg-slate-50 border-slate-200'}">
      <div class="flex items-center justify-between gap-2 mb-1">
        <span class="text-[10px] font-bold px-2 py-0.5 rounded ${NOTE_TAGS[n.tag] || 'bg-slate-200 text-slate-700'}">${n.tag}</span>
        <div class="flex items-center gap-1.5">
          <span class="text-[10px] text-slate-400">${n.author} • ${n.time}</span>
          <button type="button" onclick="togglePinNote('${n.id}')" title="${n.pinned ? 'Bỏ ghim nổi bật' : 'Ghim để làm nổi bật hồ sơ'}" class="px-1.5 py-0.5 rounded text-xs cursor-pointer ${n.pinned ? 'bg-amber-200 text-amber-900 font-bold' : 'text-slate-400 hover:bg-slate-200 hover:text-slate-700'}">📌</button>
          <button type="button" onclick="deleteRecordNote('${n.id}')" title="Xóa ghi chú" class="px-1.5 py-0.5 rounded text-xs cursor-pointer text-slate-400 hover:bg-rose-100 hover:text-rose-600">🗑️</button>
        </div>
      </div>
      <p class="text-xs text-slate-800 leading-snug">${n.text}</p>
    </div>
  `).join('');
}

function renderDetailHistory(rec) {
  const box = document.getElementById('det-history-list');
  const items = rec.history || [];
  box.innerHTML = items.map(h => `
    <div class="relative">
      <div class="w-2 h-2 rounded-full bg-teal-600 -left-[17px] top-1.5 absolute"></div>
      <div class="text-[10px] text-slate-400">${h.time} — <b>${h.user}</b></div>
      <div class="text-xs text-slate-700">${h.action}</div>
    </div>
  `).join('');
}

function addRecordNote() {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  const input = document.getElementById('det-note-input');
  const tag = document.getElementById('det-note-tag').value;
  const text = input.value.trim();
  if (!rec || !text) return;

  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser ? state.currentUser.fullName : 'Cán bộ';
  rec.notes = rec.notes || [];
  rec.notes.unshift({ id: 'n-' + Date.now(), tag, text, author: actor, time: nowStr, pinned: tag === 'Khẩn cấp' });
  rec.history.unshift({ time: nowStr, user: actor, action: `Thêm ghi chú [${tag}]: "${text}"` });
  pushSystemLog(`Ghi chú hồ sơ ${rec.code}: ${text}`);
  input.value = '';
  saveAllState();
  openDetailModal(rec.id);
  renderRecords();
  showToast('Đã lưu ghi chú vào hồ sơ!');
}

function togglePinNote(noteId) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const note = (rec.notes || []).find(n => n.id === noteId);
  if (note) {
    note.pinned = !note.pinned;
    const nowStr = new Date().toLocaleString('vi-VN');
    const actor = state.currentUser ? state.currentUser.fullName : 'Cán bộ';
    rec.history.unshift({
      time: nowStr,
      user: actor,
      action: `${note.pinned ? 'Ghim nổi bật' : 'Bỏ ghim'} ghi chú: "${note.text}"`
    });
    saveAllState();
    openDetailModal(rec.id);
    renderRecords();
    showToast(note.pinned ? 'Đã ghim ghi chú & làm nổi bật hồ sơ!' : 'Đã bỏ ghim ghi chú.');
  }
}

function deleteRecordNote(noteId) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec) return;
  const note = (rec.notes || []).find(n => n.id === noteId);
  if (!note) return;
  if (!confirm(`Xóa ghi chú "${note.text}"?`)) return;

  rec.notes = (rec.notes || []).filter(n => n.id !== noteId);
  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser ? state.currentUser.fullName : 'Cán bộ';
  rec.history.unshift({
    time: nowStr,
    user: actor,
    action: `Xóa ghi chú [${note.tag}]: "${note.text}"`
  });
  pushSystemLog(`Xóa ghi chú tại hồ sơ ${rec.code}: "${note.text}"`);
  saveAllState();
  openDetailModal(rec.id);
  renderRecords();
  showToast('Đã xóa ghi chú!');
}

function updateDetailStage(newStage) {
  const rec = state.records.find(r => r.id === state.activeDetailId);
  if (!rec || rec.stage === newStage) return;
  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser ? state.currentUser.fullName : 'Cán bộ';
  rec.stage = newStage;
  rec.history.unshift({ time: nowStr, user: actor, action: `Chuyển bước xử lý sang: ${newStage}` });
  pushSystemLog(`Hồ sơ ${rec.code} chuyển sang "${newStage}".`);
  saveAllState();
  renderRecords();

  if (newStage === WORKFLOW_STAGES[4]) {
    closeDetailModal();
    showToast(`Hồ sơ ${rec.code} đã hoàn thành và tự động chuyển sang tab "Đã hoàn thành"!`);
  } else {
    openDetailModal(rec.id);
    showToast('Đã cập nhật tiến độ hồ sơ!');
  }
}

function quickExtendRecord(id, extraDays) {
  const rec = state.records.find(r => r.id === id);
  if (!rec) return;
  const d = new Date(normalizeIsoDate(rec.dueDate) + 'T00:00:00');
  d.setDate(d.getDate() + extraDays);
  rec.dueDate = d.toISOString().split('T')[0];
  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser ? state.currentUser.fullName : 'Cán bộ';
  rec.history.unshift({ time: nowStr, user: actor, action: `Gia hạn thêm ${extraDays} ngày (Hạn mới: ${formatDateVN(rec.dueDate)}).` });
  pushSystemLog(`Gia hạn hồ sơ ${rec.code} thêm ${extraDays} ngày.`);
  saveAllState();
  if (state.activeDetailId === id) openDetailModal(id);
  renderRecords();
  showToast(`Đã gia hạn thêm ${extraDays} ngày!`);
}

function quickExtendDetail(days) {
  if (state.activeDetailId) quickExtendRecord(state.activeDetailId, days);
}

function markDetailCompleted() {
  if (state.activeDetailId) updateDetailStage(WORKFLOW_STAGES[4]);
}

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

  if (!rec || !input.files || input.files.length === 0) {
    showToast('Vui lòng chọn ít nhất 1 tệp giấy tờ để tải lên!');
    return;
  }
  const nowStr = new Date().toLocaleString('vi-VN');
  const actor = state.currentUser ? state.currentUser.fullName : 'Cán bộ';
  rec.drive = rec.drive || buildDefaultDriveMeta(rec.code, rec.owner, rec.address);
  rec.drive.files = rec.drive.files || [];

  for (const file of input.files) {
    const docTitle = customLabel || file.name;
    const fileEntry = { name: file.name, label: docTitle, subfolder, time: nowStr, fileUrl: '' };
    rec.drive.files.unshift(fileEntry);
    rec.history.unshift({ time: nowStr, user: actor, action: `Upload giấy tờ "${docTitle}" (${file.name}) vào thư mục ${subfolder}.` });
    pushSystemLog(`Upload giấy tờ "${docTitle}" vào hồ sơ ${rec.code}.`);

    if (state.config.gasUrl) {
      try {
        const base64 = await fileToBase64(file);
        const resp = await fetch(state.config.gasUrl, {
          method: 'POST',
          body: JSON.stringify({
            action: 'uploadFile',
            rootFolderId: extractDriveFolderId(state.config.driveFolderUrl),
            folderName: rec.drive.parentName,
            subfolder,
            fileName: `${docTitle}_${file.name}`,
            mimeType: file.type || 'application/octet-stream',
            base64Data: base64.split(',')[1]
          })
        });
        const data = await resp.json();
        if (data && data.fileUrl) fileEntry.fileUrl = data.fileUrl;
      } catch (err) {
        console.warn('Upload Cloud fallback local:', err);
      }
    }
  }
  input.value = '';
  document.getElementById('det-doc-label').value = '';
  saveAllState();
  openDetailModal(rec.id);
  renderRecords();
  showToast('Đã lưu giấy tờ liên quan vào thư mục hồ sơ!');
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// EXCEL EXPORT (.XLSX)
function exportToExcel() {
  if (typeof XLSX === 'undefined') {
    showToast('Thư viện xuất Excel đang tải, vui lòng thử lại sau 2 giây.');
    return;
  }
  const rows = getVisibleRecords().map((r, idx) => {
    const meta = getDeadlineMeta(r);
    const staff = state.users.find(u => u.username === r.assignee);
    const totalRev = Number(r.totalFee || 0);
    const totalExp = getTotalExpense(r);
    const expSummary = (r.expenses || []).map(e => `${e.name}: ${e.amount.toLocaleString('vi-VN')}đ`).join('; ');

    return {
      'STT': idx + 1,
      'Mã hồ sơ': r.code,
      'Thủ tục': r.type,
      'Chủ sử dụng đất': r.owner,
      'Số điện thoại': normalizePhone(r.phone),
      'Số CCCD': r.cccd ? String(r.cccd) : '',
      'Địa chỉ thửa đất': r.address,
      'Số tờ': r.sheetNo || '',
      'Số thửa': r.parcelNo || '',
      'Diện tích (m2)': r.area || '',
      'Ngày nhận': formatDateVN(r.receiveDate),
      'Hạn trả kết quả': formatDateVN(r.dueDate),
      'Tình trạng hạn': meta.label,
      'Bước xử lý': r.stage,
      'Cán bộ phụ trách': staff ? staff.fullName : r.assignee,
      'Cộng tác viên': r.ctv || '',
      'Tổng thu khách': totalRev,
      'Đã tạm ứng': Number(r.paidFee || 0),
      'Còn phải thu': Math.max(0, totalRev - Number(r.paidFee || 0)),
      'Tổng chi phí': totalExp,
      'Lợi nhuận ròng': totalRev - totalExp,
      'Chi tiết khoản chi': expSummary,
      'Thư mục Drive': (r.drive && r.drive.parentName) || ''
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const range = XLSX.utils.decode_range(ws['!ref']);
  for (let R = range.s.r + 1; R <= range.e.r; ++R) {
    ['E', 'F'].forEach(col => {
      const cellRef = col + (R + 1);
      if (ws[cellRef]) {
        ws[cellRef].t = 's';
        ws[cellRef].z = '@';
      }
    });
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'TheoDoiHoSo');
  const today = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Bao_Cao_Ho_So_Dat_Dai_${today}.xlsx`);
  pushSystemLog('Xuất báo cáo danh sách hồ sơ & chi phí ra tệp Excel (.xlsx).');
  saveAllState();
  showToast('Đã xuất tệp Excel (.xlsx) thành công!');
}

// ZALO ALERTS
function copyZaloSingle(id) {
  const r = state.records.find(item => item.id === id);
  if (!r) return;
  const meta = getDeadlineMeta(r);
  const staff = state.users.find(u => u.username === r.assignee);
  const phoneDisplay = normalizePhone(r.phone);
  const msg = `[NHẮC HẠN HỒ SƠ ĐỊA CHÍNH]\n- Mã HS: ${r.code}\n- Chủ đất: ${r.owner} (${phoneDisplay})\n- Thủ tục: ${r.type}\n- Địa chỉ: ${r.address} (Tờ ${r.sheetNo || '-'} / Thửa ${r.parcelNo || '-'})\n- Hạn trả KQ: ${formatDateVN(r.dueDate)} (${meta.label})\n- Phụ trách: ${staff ? staff.fullName : r.assignee}\n- Tiến độ: ${r.stage}`;
  navigator.clipboard.writeText(msg);
  showToast('Đã sao chép nội dung nhắc hẹn gửi Zalo!');
}

function copyZaloSingleDetail() {
  if (state.activeDetailId) copyZaloSingle(state.activeDetailId);
}

async function sendZaloDigest() {
  const urgentList = getVisibleRecords().filter(r => {
    if (isRecordCompleted(r)) return false;
    const st = getDeadlineMeta(r).status;
    return st === 'overdue' || st === 'due_soon';
  });
  if (urgentList.length === 0) {
    showToast('Tuyệt vời! Hiện không có hồ sơ nào quá hạn hoặc sắp đến hạn.');
    return;
  }
  const lines = urgentList.map((r, i) => {
    const meta = getDeadlineMeta(r);
    const staff = state.users.find(u => u.username === r.assignee);
    return `${i + 1}. ${r.code} | ${r.owner} (Tờ ${r.sheetNo || '-'}/Thửa ${r.parcelNo || '-'} - ${r.address}) -> ${meta.label} (Hạn ${formatDateVN(r.dueDate)}) - PT: ${staff ? staff.fullName : r.assignee}`;
  });
  const summary = `📢 BÁO CÁO HỒ SƠ ĐẾN HẠN / QUÁ HẠN (${formatDateVN(offsetDateStr(0))}):\n\n` + lines.join('\n');

  await navigator.clipboard.writeText(summary);
  if (state.config.zaloWebhook && state.config.zaloWebhook.startsWith('http')) {
    if (state.config.zaloWebhook.includes('zalo.me')) {
      window.open(state.config.zaloWebhook, '_blank');
      showToast('Đã copy danh sách hồ sơ đến hạn & mở nhóm Zalo!');
    } else {
      try {
        await fetch(state.config.zaloWebhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: summary })
        });
        showToast('Đã bắn cảnh báo qua Zalo Webhook & sao chép bộ nhớ tạm!');
      } catch (e) {
        showToast('Đã copy báo cáo hạn vào bộ nhớ tạm để dán vào Zalo!');
      }
    }
  } else {
    showToast(`Đã copy danh sách ${urgentList.length} hồ sơ đến hạn! Mở Zalo và nhấn Ctrl+V.`);
  }
}

// DOCUMENT TEMPLATE EDITOR (LUAT DAT DAI 2024)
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
  const recId = document.getElementById('editor-record-select').value;
  const tplKey = document.getElementById('editor-template-select').value;
  const rec = state.records.find(r => r.id === recId) || state.records[0];
  const editor = document.getElementById('a4-editor-area');
  if (!rec) return;

  const phoneDisplay = normalizePhone(rec.phone);
  const today = new Date();
  const dateLine = `ngày ${today.getDate()} tháng ${today.getMonth() + 1} năm ${today.getFullYear()}`;
  const parcelText = `Tờ bản đồ số ${rec.sheetNo || '.....'}, Thửa đất số ${rec.parcelNo || '.....'}`;
  const headerQuocHieu = `
    <div style="text-align:center; font-weight:bold; margin-bottom:14pt;">
      <div>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
      <div style="text-decoration:underline;">Độc lập - Tự do - Hạnh phúc</div>
    </div>
  `;

  const templates = {
    mau11: `
      ${headerQuocHieu}
      <div style="text-align:right; font-style:italic; font-size:11pt;">Mẫu số 11/ĐK (Nghị định số 101/2024/NĐ-CP)</div>
      <div style="text-align:center; font-weight:bold; font-size:14pt; margin:10pt 0;">
        ĐƠN ĐĂNG KÝ BIẾN ĐỘNG ĐẤT ĐAI, TÀI SẢN GẮN LIỀN VỚI ĐẤT
      </div>
      <p><b>Kính gửi:</b> Văn phòng Đăng ký đất đai / Chi nhánh Văn phòng Đăng ký đất đai khu vực.</p>
      <p><b>1. Người sử dụng đất, chủ sở hữu tài sản gắn liền với đất:</b></p>
      <p>- Họ và tên: <b>${rec.owner.toUpperCase()}</b>; Số điện thoại: ${phoneDisplay}</p>
      <p>- Số định danh cá nhân / CCCD: <b>${rec.cccd || '........................................'}</b></p>
      <p>- Địa chỉ thường trú: ${rec.address}</p>
      <p><b>2. Thửa đất đăng ký biến động:</b></p>
      <p>- Vị trí thửa đất: <b>${rec.address}</b></p>
      <p>- Thông tin thửa đất: <b>${parcelText}</b>; Diện tích: <b>${rec.area || '.....'} m²</b></p>
      <p><b>3. Nội dung đăng ký biến động:</b> ${rec.type} theo quy định của Luật Đất đai năm 2024.</p>
      <p><b>4. Giấy tờ nộp kèm theo đơn:</b> Bản gốc Giấy chứng nhận quyền sử dụng đất; Bản trích đo địa chính thửa đất (Mã hồ sơ: ${rec.code}); Căn cước công dân.</p>
      <p>Tôi xin cam đoan nội dung kê khai trên đơn là đúng sự thật và chịu trách nhiệm trước pháp luật.</p>
      <div style="margin-top:20pt; display:flex; justify-content:space-between; text-align:center;">
        <div style="width:45%;"><b>XÁC NHẬN CỦA UBND CẤP XÃ</b><br/><i>(Ký, ghi rõ họ tên và đóng dấu)</i></div>
        <div style="width:45%;"><i>${rec.address.split(',')[0]}, ${dateLine}</i><br/><b>NGƯỜI VIẾT ĐƠN</b><br/><i>(Ký, ghi rõ họ tên)</i><br/><br/><br/><b>${rec.owner}</b></div>
      </div>
    `,
    hopdong: `
      ${headerQuocHieu}
      <div style="text-align:center; font-weight:bold; font-size:14pt; margin:12pt 0;">
        HỢP ĐỒNG CHUYỂN NHƯỢNG QUYỀN SỬ DỤNG ĐẤT
      </div>
      <p>Hôm nay, ${dateLine}, tại Văn phòng Công chứng / UBND xã, chúng tôi gồm có:</p>
      <p><b>BÊN CHUYỂN NHƯỢNG (BÊN A):</b> Ông/Bà <b>${rec.owner.toUpperCase()}</b> — Số CCCD: ${rec.cccd || '....................'} — Địa chỉ: ${rec.address} — ĐT: ${phoneDisplay}.</p>
      <p><b>BÊN NHẬN CHUYỂN NHƯỢNG (BÊN B):</b> Ông/Bà .................................................. — Số CCCD: ............................ — Địa chỉ: ....................................................</p>
      <p><b>Điều 1. Đối tượng của hợp đồng:</b> Bên A đồng ý chuyển nhượng cho Bên B quyền sử dụng thửa đất tại địa chỉ: <b>${rec.address}</b>, thuộc <b>${parcelText}</b>, diện tích <b>${rec.area || '.....'} m²</b>.</p>
      <p><b>Điều 2. Giá chuyển nhượng và phương thức thanh toán:</b> Giá chuyển nhượng theo thỏa thuận là .............................. đồng, thanh toán bằng tiền mặt hoặc chuyển khoản.</p>
      <p><b>Điều 3. Cam đoan của các bên:</b> Thửa đất không có tranh chấp, không bị kê biên để bảo đảm thi hành án.</p>
      <div style="margin-top:24pt; display:flex; justify-content:space-between; text-align:center;">
        <div style="width:45%;"><b>BÊN CHUYỂN NHƯỢNG (BÊN A)</b><br/><i>(Ký, điểm chỉ, ghi rõ họ tên)</i><br/><br/><br/><b>${rec.owner}</b></div>
        <div style="width:45%;"><b>BÊN NHẬN CHUYỂN NHƯỢNG (BÊN B)</b><br/><i>(Ký, điểm chỉ, ghi rõ họ tên)</i></div>
      </div>
    `,
    thuake: `
      ${headerQuocHieu}
      <div style="text-align:center; font-weight:bold; font-size:14pt; margin:12pt 0;">
        VĂN BẢN THỎA THUẬN PHÂN CHIA DI SẢN THỪA KẾ
      </div>
      <p>Hôm nay, ${dateLine}, những người thừa kế theo pháp luật của ông/bà ........................................ gồm:</p>
      <p>1. Ông/Bà <b>${rec.owner.toUpperCase()}</b> — CCCD: ${rec.cccd || '....................'} — Địa chỉ: ${rec.address}.</p>
      <p>2. Ông/Bà .................................................. — CCCD: ............................ — Địa chỉ: ....................................................</p>
      <p><b>Nội dung thỏa thuận:</b> Thống nhất giao toàn bộ quyền sử dụng thửa đất tại <b>${rec.address}</b> (<b>${parcelText}</b>, diện tích <b>${rec.area || '.....'} m²</b>) cho Ông/Bà <b>${rec.owner}</b> toàn quyền đứng tên trên Giấy chứng nhận quyền sử dụng đất.</p>
      <div style="margin-top:24pt; text-align:right; padding-right:20pt;">
        <b>NHỮNG NGƯỜI THỪA KẾ KÝ TÊN</b><br/><i>(Ký, điểm chỉ và ghi rõ họ tên)</i>
      </div>
    `,
    ranhgioi: `
      ${headerQuocHieu}
      <div style="text-align:center; font-weight:bold; font-size:14pt; margin:12pt 0;">
        BIÊN BẢN XÁC ĐỊNH RANH GIỚI, MỐC GIỚI THỬA ĐẤT
      </div>
      <p>Hôm nay, ${dateLine}, đơn vị đo đạc tiến hành đo đạc xác định ranh giới thửa đất của Ông/Bà <b>${rec.owner}</b> tại địa chỉ: <b>${rec.address}</b> (<b>${parcelText}</b>, diện tích dự kiến <b>${rec.area || '.....'} m²</b>).</p>
      <p>Sau khi dẫn đạc ngoài thực địa cùng các chủ sử dụng đất liền kề, các bên thống nhất ranh giới sử dụng đất ổn định, không có tranh chấp:</p>
      <table border="1" cellspacing="0" cellpadding="6" style="width:100%; border-collapse:collapse; margin-top:10pt; font-size:12pt;">
        <tr style="font-weight:bold; text-align:center;">
          <td>Hướng tiếp giáp</td><td>Họ tên chủ sử dụng đất liền kề</td><td>Số tờ / Số thửa liền kề</td><td>Chữ ký xác nhận</td>
        </tr>
        <tr><td>Phía Bắc</td><td>........................................</td><td>....................</td><td style="height:28pt;"></td></tr>
        <tr><td>Phía Nam</td><td>........................................</td><td>....................</td><td style="height:28pt;"></td></tr>
        <tr><td>Phía Đông</td><td>........................................</td><td>....................</td><td style="height:28pt;"></td></tr>
        <tr><td>Phía Tây</td><td>........................................</td><td>....................</td><td style="height:28pt;"></td></tr>
      </table>
      <div style="margin-top:20pt; display:flex; justify-content:space-between; text-align:center;">
        <div style="width:45%;"><b>CÁN BỘ ĐO ĐẠC</b><br/><i>(Ký, ghi rõ họ tên)</i></div>
        <div style="width:45%;"><b>CHỦ SỬ DỤNG ĐẤT</b><br/><i>(Ký, ghi rõ họ tên)</i><br/><br/><br/><b>${rec.owner}</b></div>
      </div>
    `,
    phieuhen: `
      ${headerQuocHieu}
      <div style="text-align:center; font-weight:bold; font-size:14pt; margin:12pt 0;">
        PHIẾU TIẾP NHẬN HỒ SƠ VÀ HẸN TRẢ KẾT QUẢ
      </div>
      <p style="text-align:center;"><b>Mã số hồ sơ: ${rec.code}</b></p>
      <p>- Đã tiếp nhận hồ sơ của Ông/Bà: <b>${rec.owner}</b> — Điện thoại: <b>${phoneDisplay}</b></p>
      <p>- Nội dung yêu cầu giải quyết: <b>${rec.type}</b></p>
      <p>- Địa chỉ thửa đất: <b>${rec.address}</b> (<b>${parcelText}</b>)</p>
      <p>- Ngày nhận hồ sơ: <b>${formatDateVN(rec.receiveDate)}</b></p>
      <p>- Ngày hẹn trả kết quả dự kiến: <b>${formatDateVN(rec.dueDate)}</b></p>
      <p>- Tổng chi phí dịch vụ: <b>${formatMoney(rec.totalFee)} VNĐ</b> (Đã tạm ứng: <b>${formatMoney(rec.paidFee)} VNĐ</b>).</p>
      <div style="margin-top:24pt; display:flex; justify-content:space-between; text-align:center;">
        <div style="width:45%;"><b>KHÁCH HÀNG</b><br/><i>(Ký, ghi rõ họ tên)</i><br/><br/><br/><b>${rec.owner}</b></div>
        <div style="width:45%;"><i>${dateLine}</i><br/><b>NGƯỜI TIẾP NHẬN HỒ SƠ</b><br/><i>(Ký, ghi rõ họ tên)</i></div>
      </div>
    `
  };

  editor.innerHTML = templates[tplKey] || templates.mau11;
}

function downloadWordDoc() {
  const content = document.getElementById('a4-editor-area').innerHTML;
  const html = `
    <html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='[http://www.w3.org/TR/REC-html40](http://www.w3.org/TR/REC-html40)'>
    <head><meta charset='utf-8'><title>Ho So Dat Dai</title>
    <style>body { font-family: "Times New Roman", serif; font-size: 13pt; line-height: 1.5; }</style>
    </head><body>${content}</body></html>
  `;
  const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Bieu_Mau_Dat_Dai_${new Date().toISOString().slice(0, 10)}.doc`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Đã tải tệp Word (.doc) chuẩn khổ A4!');
}

// GOOGLE DRIVE & CLOUD SYNC CONFIG
function extractDriveFolderId(url) {
  if (!url) return DEFAULT_DRIVE_FOLDER_ID;
  const m = url.match(/folders\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : DEFAULT_DRIVE_FOLDER_ID;
}

function loadCloudConfigToInputs() {
  const driveUrl = state.config.driveFolderUrl || DEFAULT_DRIVE_FOLDER_URL;
  document.getElementById('cfg-drive-folder-url').value = driveUrl;
  const topDrive = document.getElementById('top-drive-link');
  if (topDrive) topDrive.href = driveUrl;

  document.getElementById('cfg-gas-url').value = state.config.gasUrl || '';
  document.getElementById('cfg-zalo-webhook').value = state.config.zaloWebhook || '';
  document.getElementById('gas-code-box').textContent = GAS_DRIVE_ONLY_CODE;
}

function saveCloudConfig() {
  state.config.driveFolderUrl = document.getElementById('cfg-drive-folder-url').value.trim() || DEFAULT_DRIVE_FOLDER_URL;
  state.config.gasUrl = document.getElementById('cfg-gas-url').value.trim();
  state.config.zaloWebhook = document.getElementById('cfg-zalo-webhook').value.trim();
  saveAllState(true);
  loadCloudConfigToInputs();
  startRealtimeAutoSync();
  showToast('Đã lưu cấu hình & bật đồng bộ đa thiết bị!');
}

function copyShareConfigLink() {
  const baseUrl = window.location.origin + window.location.pathname;
  const params = new URLSearchParams();
  if (state.config.gasUrl) params.set('gas', state.config.gasUrl);
  if (state.config.driveFolderUrl) params.set('drive', state.config.driveFolderUrl);
  if (state.config.zaloWebhook) params.set('zalo', state.config.zaloWebhook);
  const fullShareUrl = params.toString() ? `${baseUrl}?${params.toString()}` : baseUrl;
  navigator.clipboard.writeText(fullShareUrl);
  showToast('Đã copy link đăng nhập đồng bộ! Gửi link này mở trên Điện thoại là tự động kết nối.');
}

function copyGasCode() {
  navigator.clipboard.writeText(GAS_DRIVE_ONLY_CODE);
  showToast('Đã sao chép mã Code.gs!');
}

// SYSTEM AUDIT & USERS
function renderSystemLogs() {
  const box = document.getElementById('system-audit-list');
  if (!box) return;
  box.innerHTML = state.logs.map(l => `
    <div class="p-3.5 flex items-center justify-between gap-3 text-xs">
      <div>
        <span class="font-bold text-slate-800">${l.user}:</span>
        <span class="text-slate-600">${l.text}</span>
      </div>
      <span class="text-[11px] text-slate-400 shrink-0">${l.time}</span>
    </div>
  `).join('');
}

function clearSystemLogs() {
  state.logs = [{ time: new Date().toLocaleString('vi-VN'), user: state.currentUser.fullName, text: 'Đã dọn dẹp nhật ký hệ thống.' }];
  saveAllState();
  renderSystemLogs();
}

function renderUsersList() {
  const box = document.getElementById('view-users-container');
  if (!box) return;
  box.innerHTML = state.users.map(u => `
    <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
      <div>
        <div class="font-bold text-sm text-slate-800">${u.fullName}</div>
        <div class="text-xs text-slate-500 mt-0.5">Tài khoản: <code class="font-mono font-bold text-teal-700">${u.username}</code> • MK: <code>${u.password}</code></div>
        <span class="inline-block mt-1.5 text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">${ROLE_LABELS[u.role] || u.role}</span>
      </div>
      ${u.username !== 'trung' ? `<button onclick="deleteUser('${u.username}')" class="px-2.5 py-1.5 text-rose-600 hover:bg-rose-50 border border-rose-200 rounded-lg text-xs font-semibold cursor-pointer">Xóa</button>` : ''}
    </div>
  `).join('');
}

function openAddUserModal() {
  document.getElementById('user-modal').classList.remove('hidden');
}

document.getElementById('user-form').addEventListener('submit', function(e) {
  e.preventDefault();
  const fullName = document.getElementById('usr-fullname').value.trim();
  const username = document.getElementById('usr-username').value.trim().toLowerCase();
  const password = document.getElementById('usr-password').value.trim();
  const role = document.getElementById('usr-role').value;
  if (state.users.some(u => u.username === username)) {
    showToast('Tên đăng nhập đã tồn tại!');
    return;
  }
  state.users.push({ username, password, fullName, role });
  pushSystemLog(`Tạo tài khoản mới: ${fullName} (${username}).`);
  saveAllState();
  populateSelectOptions();
  renderUsersList();
  renderQuickLoginButtons();
  document.getElementById('user-modal').classList.add('hidden');
  showToast('Đã thêm tài khoản mới thành công!');
});

function deleteUser(username) {
  state.users = state.users.filter(u => u.username !== username);
  pushSystemLog(`Xóa tài khoản ${username}.`);
  saveAllState();
  renderUsersList();
  renderQuickLoginButtons();
  showToast('Đã xóa tài khoản!');
}

// NAVIGATION & HELPERS
function switchMainTab(tabName) {
  ['records', 'completed', 'editor', 'cloud', 'audit', 'users'].forEach(t => {
    const tabEl = document.getElementById('tab-' + t);
    if (tabEl) tabEl.classList.toggle('hidden', t !== tabName);
    const btn = document.getElementById('nav-' + t);
    if (btn) {
      if (t === tabName) {
        btn.classList.add('tab-active');
        btn.classList.remove('text-slate-300');
      } else {
        btn.classList.remove('tab-active');
        btn.classList.add('text-slate-300');
      }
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

function formatMoney(num) {
  return Number(num || 0).toLocaleString('vi-VN') + 'đ';
}

// INIT APP
window.addEventListener('DOMContentLoaded', () => {
  loadAllState();
  renderQuickLoginButtons();
  if (state.currentUser) {
    completeLogin(state.currentUser);
  } else if (window.lucide) {
    lucide.createIcons();
  }
});