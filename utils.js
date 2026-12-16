const STORAGE_KEY = 'geotask_records_clean_v1';

const WORKFLOW_STEPS = [
  { step: 1, label: '1. Tiếp nhận & Kiểm tra pháp lý' },
  { step: 2, label: '2. Đo đạc ngoại nghiệp / Cắm mốc' },
  { step: 3, label: '3. Biên tập bản đồ & Lập hồ sơ' },
  { step: 4, label: '4. Ký giáp ranh & Nộp 1 cửa / VPĐKĐĐ' },
  { step: 5, label: '5. Hoàn thành & Trả kết quả' },
];

// Dữ liệu mẫu khởi tạo lần đầu
const DEFAULT_RECORDS = [
  {
    id: 'HS-20261216-7565',
    title: 'Cấp đổi / Cấp lại GCN',
    ownerName: 'Nguyễn Anh Quyển',
    phoneOrCccd: '0',
    sheetNumber: '---',
    parcelNumber: '---',
    area: 0,
    address: 'Vân Trục',
    deadline: '2026-12-22',
    totalFee: 0,
    paidFee: 0,
    currentStep: 1,
    driveFolderUrl: 'https://drive.google.com',
    notes: [
      {
        id: 'note-1',
        category: 'Ngoại nghiệp',
        content: 'đã nộp lại về vpdk',
        author: 'Lê Quang Trung',
        createdAt: '23:29:10 16/12/2026',
        pinned: true,
      },
    ],
    auditTrail: [
      {
        id: 'log-3',
        time: '23:29:29 16/12/2026',
        author: 'Lê Quang Trung',
        action: 'Cập nhật thông tin hồ sơ.',
      },
      {
        id: 'log-2',
        time: '23:29:10 16/12/2026',
        author: 'Lê Quang Trung',
        action: 'Thêm ghi chú [Ngoại nghiệp]: "đã nộp lại về vpdk"',
      },
      {
        id: 'log-1',
        time: '23:27:48 16/12/2026',
        author: 'Lê Quang Trung',
        action: 'Tự động tạo mã HS-20261216-7565 & lập thư mục Drive: HS-20261216-7565_Nguyen-Anh-Quyen_Van-Truc.',
      },
    ],
  },
];

// Đọc & Lưu dữ liệu
function loadRecords() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    saveRecords(DEFAULT_RECORDS);
    return DEFAULT_RECORDS;
  }
  return JSON.parse(raw);
}

function saveRecords(records) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
}

// Xóa dấu tiếng Việt để tạo tên thư mục Drive chuẩn
function removeVietnameseTones(str) {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim()
    .replace(/\s+/g, '-');
}

// Lấy thời gian hiện tại dạng HH:mm:ss DD/MM/YYYY
function getCurrentTimestamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())} ${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`;
}

// Format YYYY-MM-DD -> DD/MM/YYYY
function formatDateVN(isoDate) {
  if (!isoDate) return '---';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

// Tính số ngày còn lại đến hạn
function calculateDaysLeft(deadlineStr) {
  if (!deadlineStr) return { text: 'Chưa đặt hạn', days: 999, badgeClass: 'bg-slate-100 text-slate-700' };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(deadlineStr);
  target.setHours(0, 0, 0, 0);
  const diffDays = Math.ceil((target - today) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return { text: `Quá hạn ${Math.abs(diffDays)} ngày`, days: diffDays, badgeClass: 'bg-rose-100 text-rose-700' };
  }
  if (diffDays === 0) {
    return { text: 'Hết hạn hôm nay', days: 0, badgeClass: 'bg-amber-100 text-amber-800' };
  }
  if (diffDays <= 6) {
    return { text: `Còn ${diffDays} ngày`, days: diffDays, badgeClass: 'bg-amber-100 text-amber-800' };
  }
  return { text: `Còn ${diffDays} ngày`, days: diffDays, badgeClass: 'bg-slate-100 text-slate-700' };
}

// Ghi nhận lịch sử Audit Trail
function appendAuditLog(record, actionText) {
  record.auditTrail.unshift({
    id: 'log-' + Date.now(),
    time: getCurrentTimestamp(),
    author: 'Lê Quang Trung',
    action: actionText,
  });
}