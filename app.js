let records = loadRecords();
let currentFilter = 'ALL';
let activeRecordId = null;

// Khởi tạo khi tải trang
document.addEventListener('DOMContentLoaded', () => {
  renderRecordList();
});

// Chuyển tab lọc
function setFilter(filterName) {
  currentFilter = filterName;
  document.querySelectorAll('.filter-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.filter === filterName);
  });
  renderRecordList();
}

// Cập nhật số lượng trên các nút lọc
function updateFilterCounts() {
  const pinnedCount = records.filter((r) => r.notes && r.notes.some((n) => n.pinned)).length;
  const urgentCount = records.filter((r) => calculateDaysLeft(r.deadline).days <= 6).length;
  const completedCount = records.filter((r) => r.currentStep === 5).length;

  document.querySelector('[data-filter="ALL"]').textContent = `Tất cả (${records.length})`;
  document.querySelector('[data-filter="PINNED"]').textContent = `📌 Nổi bật (${pinnedCount})`;
  document.querySelector('[data-filter="URGENT"]').textContent = `⏰ Sắp / Quá hạn (${urgentCount})`;
  document.querySelector('[data-filter="COMPLETED"]').textContent = `✅ Hoàn thành (${completedCount})`;
}

// Render danh sách hồ sơ ngoài màn hình chính
function renderRecordList() {
  updateFilterCounts();
  const keyword = document.getElementById('searchInput').value.trim().toLowerCase();
  const container = document.getElementById('recordList');

  // Lọc và đẩy hồ sơ có ghim lên trên cùng
  const filtered = records
    .filter((rec) => {
      const hasPinned = rec.notes && rec.notes.some((n) => n.pinned);
      const dInfo = calculateDaysLeft(rec.deadline);

      if (currentFilter === 'PINNED' && !hasPinned) return false;
      if (currentFilter === 'URGENT' && dInfo.days > 6) return false;
      if (currentFilter === 'COMPLETED' && rec.currentStep !== 5) return false;

      if (!keyword) return true;
      return (
        rec.id.toLowerCase().includes(keyword) ||
        rec.ownerName.toLowerCase().includes(keyword) ||
        rec.address.toLowerCase().includes(keyword) ||
        rec.title.toLowerCase().includes(keyword)
      );
    })
    .sort((a, b) => {
      const aPin = a.notes && a.notes.some((n) => n.pinned) ? 1 : 0;
      const bPin = b.notes && b.notes.some((n) => n.pinned) ? 1 : 0;
      return bPin - aPin;
    });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="bg-white rounded-xl p-10 text-center border border-slate-200 text-slate-500 text-sm">Không tìm thấy hồ sơ nào phù hợp.</div>`;
    return;
  }

  container.innerHTML = filtered
    .map((rec) => {
      const pinnedNotes = (rec.notes || []).filter((n) => n.pinned);
      const isHighlighted = pinnedNotes.length > 0;
      const dInfo = calculateDaysLeft(rec.deadline);
      const stepObj = WORKFLOW_STEPS.find((s) => s.step === rec.currentStep);

      return `
        <div onclick="openDetailModal('${rec.id}')" class="cursor-pointer bg-white rounded-xl p-4 border border-slate-200 hover:border-emerald-500 transition-all shadow-sm ${isHighlighted ? 'record-pinned' : ''}">
          <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div class="space-y-1.5">
              <div class="flex flex-wrap items-center gap-2">
                ${
                  isHighlighted
                    ? `<span class="bg-amber-500 text-white text-xs font-bold px-2.5 py-0.5 rounded-full">📌 NỔI BẬT (${pinnedNotes.length} ghim)</span>`
                    : ''
                }
                <span class="bg-emerald-700 text-white text-xs font-bold px-2.5 py-0.5 rounded-md">${rec.id}</span>
                <span class="text-xs font-semibold px-2.5 py-0.5 rounded-md ${dInfo.badgeClass}">
                  Hạn: ${formatDateVN(rec.deadline)} (${dInfo.text})
                </span>
              </div>

              <h2 class="font-bold text-slate-900 text-base">
                ${rec.title} — <span class="text-emerald-800">${rec.ownerName}</span>
              </h2>

              <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                <span>📍 ${rec.address}</span>
                <span>Tờ: <b>${rec.sheetNumber}</b> | Thửa: <b>${rec.parcelNumber}</b> (${rec.area} m²)</span>
                <span class="text-emerald-700 font-semibold">${stepObj ? stepObj.label : ''}</span>
              </div>
            </div>

            <div class="flex items-center justify-between lg:justify-end gap-3">
              ${
                isHighlighted
                  ? `<div class="bg-white/95 border border-amber-300 rounded-lg px-3 py-2 max-w-md">
                      <p class="text-[11px] font-bold text-amber-800 uppercase">📌 ${pinnedNotes[0].category}:</p>
                      <p class="text-xs text-slate-800 line-clamp-1">${pinnedNotes[0].content}</p>
                    </div>`
                  : ''
              }
              <span class="text-slate-400 font-bold text-lg">&rsaquo;</span>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

// ================= XỬ LÝ MODAL CHI TIẾT =================
function openDetailModal(id) {
  activeRecordId = id;
  cancelDeadlineEdit();
  renderDetailModal();
  const modal = document.getElementById('detailModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeDetailModal() {
  activeRecordId = null;
  const modal = document.getElementById('detailModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  renderRecordList();
}

function renderDetailModal() {
  const rec = records.find((r) => r.id === activeRecordId);
  if (!rec) return;

  const dInfo = calculateDaysLeft(rec.deadline);
  const hasPinned = rec.notes && rec.notes.some((n) => n.pinned);

  // Header Badges
  document.getElementById('modalBadges').innerHTML = `
    <span class="bg-emerald-600 text-white text-xs font-bold px-2.5 py-1 rounded">${rec.id}</span>
    <span class="bg-white text-slate-800 text-xs font-semibold px-2.5 py-1 rounded">${dInfo.text}</span>
    ${hasPinned ? `<span class="bg-amber-400 text-slate-950 text-xs font-bold px-2.5 py-1 rounded">📌 Hồ sơ nổi bật</span>` : ''}
  `;
  document.getElementById('modalTitle').textContent = `${rec.title} — ${rec.ownerName}`;

  // Thông tin thửa đất
  document.getElementById('infoOwner').textContent = rec.ownerName;
  document.getElementById('infoPhone').textContent = rec.phoneOrCccd;
  document.getElementById('infoParcel').textContent = `Tờ số: ${rec.sheetNumber} | Thửa số: ${rec.parcelNumber} (${rec.area} m²)`;
  document.getElementById('infoAddress').textContent = rec.address;
  document.getElementById('infoDeadline').textContent = `${formatDateVN(rec.deadline)} (${dInfo.text})`;
  document.getElementById('infoFee').textContent = `${rec.totalFee.toLocaleString()}đ / ${rec.paidFee.toLocaleString()}đ / Còn ${(rec.totalFee - rec.paidFee).toLocaleString()}đ`;

  // Bước xử lý
  document.getElementById('workflowStepsBox').innerHTML = WORKFLOW_STEPS.map((s) => {
    const isActive = rec.currentStep === s.step;
    return `
      <button onclick="updateStep(${s.step})" class="w-full text-left px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center justify-between transition border ${
        isActive ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400'
      }">
        <span>${s.label}</span>
        ${isActive ? '<span class="text-xs font-bold">✓ Đang ở bước này</span>' : ''}
      </button>
    `;
  }).join('');

  // Thư mục Drive
  const folderName = `${rec.id}_${removeVietnameseTones(rec.ownerName)}_${removeVietnameseTones(rec.address)}`;
  document.getElementById('driveLink').href = rec.driveFolderUrl || 'https://drive.google.com';
  document.getElementById('driveTree').innerHTML = `
    <p class="font-bold text-amber-700">📁 ${folderName}</p>
    <p class="pl-4">└── 📂 01_CCCD_Giay_to_tuy_than</p>
    <p class="pl-4">└── 📂 02_GCN_Bia_do_Ho_so_cu</p>
    <p class="pl-4">└── 📂 03_Ban_ve_Do_dac_DXF_DWG</p>
  `;

  // Danh sách Ghi chú (Sắp xếp ghi chú ghim lên đầu)
  const sortedNotes = [...(rec.notes || [])].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const notesContainer = document.getElementById('notesList');

  if (sortedNotes.length === 0) {
    notesContainer.innerHTML = `<p class="text-xs text-slate-400 italic text-center py-4">Chưa có ghi chú nào cho hồ sơ này.</p>`;
  } else {
    notesContainer.innerHTML = sortedNotes
      .map(
        (n) => `
        <div class="p-3 rounded-xl border transition ${n.pinned ? 'note-pinned' : 'bg-slate-50 border-slate-200'}">
          <div class="flex items-center justify-between gap-2 mb-1.5">
            <span class="bg-emerald-100 text-emerald-800 text-[11px] font-bold px-2 py-0.5 rounded">${n.category}</span>
            <div class="flex items-center gap-1.5">
              <span class="text-[11px] text-slate-400">${n.author} • ${n.createdAt}</span>
              <button onclick="togglePinNote('${n.id}')" title="${n.pinned ? 'Bỏ ghim nổi bật' : 'Ghim làm nổi bật hồ sơ'}" class="px-1.5 py-0.5 rounded text-xs ${
                n.pinned ? 'bg-rose-100 text-rose-600 font-bold' : 'bg-slate-200 text-slate-600 hover:bg-amber-200'
              }">📌</button>
              <button onclick="deleteNote('${n.id}')" title="Xóa ghi chú" class="px-1.5 py-0.5 rounded text-xs bg-slate-200 text-slate-600 hover:bg-rose-100 hover:text-rose-600">🗑️</button>
            </div>
          </div>
          <p class="text-xs text-slate-800 whitespace-pre-wrap">${n.content}</p>
        </div>
      `
      )
      .join('');
  }

  // Lịch sử hồ sơ (Audit Trail)
  document.getElementById('auditTrailList').innerHTML = (rec.auditTrail || [])
    .map(
      (log) => `
      <div class="relative pl-2">
        <span class="w-2 h-2 rounded-full bg-emerald-600 absolute -left-[17px] top-1.5"></span>
        <p class="text-[11px] text-slate-400 font-medium">${log.time} — ${log.author}</p>
        <p class="text-xs text-slate-700">${log.action}</p>
      </div>
    `
    )
    .join('');
}

// ================= TÙY CHỈNH NGÀY HẾT HẠN =================
function enableDeadlineEdit() {
  const rec = records.find((r) => r.id === activeRecordId);
  if (!rec) return;
  document.getElementById('deadlineInput').value = rec.deadline || '';
  document.getElementById('deadlineViewBox').classList.add('hidden');
  document.getElementById('deadlineEditBox').classList.remove('hidden');
  document.getElementById('deadlineEditBox').classList.add('flex');
}

function cancelDeadlineEdit() {
  document.getElementById('deadlineEditBox').classList.add('hidden');
  document.getElementById('deadlineEditBox').classList.remove('flex');
  document.getElementById('deadlineViewBox').classList.remove('hidden');
}

function saveDeadlineEdit() {
  const rec = records.find((r) => r.id === activeRecordId);
  const newDate = document.getElementById('deadlineInput').value;
  if (!rec || !newDate) return;

  const oldDateStr = formatDateVN(rec.deadline);
  const newDateStr = formatDateVN(newDate);
  rec.deadline = newDate;

  appendAuditLog(rec, `Điều chỉnh hạn trả kết quả từ ${oldDateStr} sang ${newDateStr}.`);
  saveRecords(records);
  cancelDeadlineEdit();
  renderDetailModal();
  renderRecordList();
}

// ================= THÊM / GHIM / XÓA GHI CHÚ =================
function addNote(event) {
  event.preventDefault();
  const rec = records.find((r) => r.id === activeRecordId);
  const category = document.getElementById('noteCategory').value;
  const input = document.getElementById('noteInput');
  const content = input.value.trim();
  if (!rec || !content) return;

  rec.notes.unshift({
    id: 'note-' + Date.now(),
    category,
    content,
    author: 'Lê Quang Trung',
    createdAt: getCurrentTimestamp(),
    pinned: false,
  });

  appendAuditLog(rec, `Thêm ghi chú [${category}]: "${content}"`);
  saveRecords(records);
  input.value = '';
  renderDetailModal();
  renderRecordList();
}

function togglePinNote(noteId) {
  const rec = records.find((r) => r.id === activeRecordId);
  if (!rec) return;
  const note = rec.notes.find((n) => n.id === noteId);
  if (!note) return;

  note.pinned = !note.pinned;
  appendAuditLog(rec, `${note.pinned ? 'Ghim nổi bật' : 'Bỏ ghim'} ghi chú: "${note.content}"`);
  saveRecords(records);
  renderDetailModal();
  renderRecordList();
}

function deleteNote(noteId) {
  const rec = records.find((r) => r.id === activeRecordId);
  if (!rec) return;
  const note = rec.notes.find((n) => n.id === noteId);
  if (!note) return;

  if (!confirm(`Xóa ghi chú "${note.content}"?`)) return;

  rec.notes = rec.notes.filter((n) => n.id !== noteId);
  appendAuditLog(rec, `Xóa ghi chú [${note.category}]: "${note.content}"`);
  saveRecords(records);
  renderDetailModal();
  renderRecordList();
}

// ================= CẬP NHẬT BƯỚC XỬ LÝ =================
function updateStep(stepNum) {
  const rec = records.find((r) => r.id === activeRecordId);
  if (!rec || rec.currentStep === stepNum) return;

  rec.currentStep = stepNum;
  const stepObj = WORKFLOW_STEPS.find((s) => s.step === stepNum);
  appendAuditLog(rec, `Chuyển tiến độ sang: ${stepObj ? stepObj.label : stepNum}`);
  saveRecords(records);
  renderDetailModal();
  renderRecordList();
}

// ================= TẠO HỒ SƠ MỚI =================
function openCreateModal() {
  const defaultDate = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
  document.getElementById('newDeadline').value = defaultDate;
  const modal = document.getElementById('createModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeCreateModal() {
  const modal = document.getElementById('createModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function createNewRecord(event) {
  event.preventDefault();
  const title = document.getElementById('newTitle').value.trim();
  const ownerName = document.getElementById('newOwner').value.trim();
  const phoneOrCccd = document.getElementById('newPhone').value.trim() || '---';
  const sheetNumber = document.getElementById('newSheet').value.trim() || '---';
  const parcelNumber = document.getElementById('newParcel').value.trim() || '---';
  const area = Number(document.getElementById('newArea').value) || 0;
  const address = document.getElementById('newAddress').value.trim() || '---';
  const deadline = document.getElementById('newDeadline').value;

  const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomCode = Math.floor(1000 + Math.random() * 9000);
  const id = `HS-${todayStr}-${randomCode}`;
  const folderName = `${id}_${removeVietnameseTones(ownerName)}_${removeVietnameseTones(address)}`;

  const newRec = {
    id,
    title,
    ownerName,
    phoneOrCccd,
    sheetNumber,
    parcelNumber,
    area,
    address,
    deadline,
    totalFee: 0,
    paidFee: 0,
    currentStep: 1,
    driveFolderUrl: 'https://drive.google.com',
    notes: [],
    auditTrail: [
      {
        id: 'log-' + Date.now(),
        time: getCurrentTimestamp(),
        author: 'Lê Quang Trung',
        action: `Tự động tạo mã ${id} & lập thư mục Drive: ${folderName}.`,
      },
    ],
  };

  records.unshift(newRec);
  saveRecords(records);
  closeCreateModal();
  renderRecordList();
  event.target.reset();
}