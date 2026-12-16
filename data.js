const STORAGE_KEYS = {
  USERS: 'geotask_pro_v2_users',
  RECORDS: 'geotask_pro_v2_records',
  LOGS: 'geotask_pro_v2_logs',
  CONFIG: 'geotask_pro_v2_config',
  SESSION: 'geotask_pro_v2_session'
};

// Link thư mục Google Drive gốc của bạn
const DEFAULT_DRIVE_FOLDER_ID = '13o40Ox6mcWQuzK3YCjXRhgwL6eCb2Y-S';
const DEFAULT_DRIVE_FOLDER_URL = '[https://drive.google.com/drive/folders/13o40Ox6mcWQuzK3YCjXRhgwL6eCb2Y-S](https://drive.google.com/drive/folders/13o40Ox6mcWQuzK3YCjXRhgwL6eCb2Y-S)';

const WORKFLOW_STAGES = [
  '1. Tiếp nhận & Kiểm tra pháp lý',
  '2. Đo đạc ngoại nghiệp (RTK / Toàn đạc)',
  '3. Biên tập bản đồ & Hoàn thiện hồ sơ',
  '4. Nộp Chi nhánh VPĐKĐĐ / Một cửa',
  '5. Hoàn thành & Trả kết quả'
];

const ROLE_LABELS = {
  admin: 'Quản lý hệ thống (Toàn quyền)',
  noi_nghiep: 'Cán bộ Nội nghiệp',
  ngoai_nghiep: 'Cán bộ Ngoại nghiệp',
  ctv: 'Cộng tác viên (CTV)'
};

const NOTE_TAGS = {
  'Nội nghiệp': 'bg-indigo-100 text-indigo-800',
  'Ngoại nghiệp': 'bg-emerald-100 text-emerald-800',
  'Bổ sung giấy tờ': 'bg-amber-100 text-amber-800',
  'Tài chính': 'bg-purple-100 text-purple-800',
  'Khẩn cấp': 'bg-rose-100 text-rose-800'
};

const DEFAULT_USERS = [
  { username: 'trung', password: '123456', fullName: 'Lê Quang Trung', role: 'admin' },
  { username: 'ducnam', password: '123456', fullName: 'Đức Nam', role: 'ngoai_nghiep' },
  { username: 'cuong', password: '123456', fullName: 'Mạnh Cường', role: 'ngoai_nghiep' },
  { username: 'thao', password: '123456', fullName: 'Phương Thảo', role: 'noi_nghiep' },
  { username: 'hanh', password: '123456', fullName: 'Mỹ Hạnh', role: 'noi_nghiep' },
  { username: 'huong', password: '123456', fullName: 'Thu Hương', role: 'noi_nghiep' },
  { username: 'ctv_minh', password: '123456', fullName: 'CTV Hoàng Minh', role: 'ctv' }
];

function removeVietnameseTones(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9\s_-]/g, '')
    .trim()
    .replace(/\s+/g, '_');
}

function offsetDateStr(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDateVN(isoStr) {
  if (!isoStr) return '---';
  const clean = String(isoStr).trim().slice(0, 10);
  const parts = clean.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : clean;
}

function formatMoney(num) {
  return Number(num || 0).toLocaleString('vi-VN') + 'đ';
}

function buildDefaultDriveMeta(code, owner, address) {
  const cleanOwner = removeVietnameseTones(owner);
  const cleanAddr = removeVietnameseTones(address.split(',')[0] || address);
  return {
    parentName: `${code}_${cleanOwner}_${cleanAddr}`,
    url: DEFAULT_DRIVE_FOLDER_URL,
    subfolders: [
      '01_CCCD_Giay_to_tuy_than',
      '02_GCN_Bia_do_Ho_so_cu',
      '03_Ban_ve_Do_dac_DXF_DWG',
      '04_Don_tu_Bien_ban_Giap_ranh'
    ],
    files: []
  };
}

function getSeedRecords() {
  return [
    {
      id: 'rec-seed-01',
      code: 'HS-20261210-1042',
      type: 'Đo đạc tách thửa',
      owner: 'Nguyễn Văn Hùng',
      phone: '0987654321',
      cccd: '026085001234',
      address: 'Xã Tam Sơn, Phú Thọ',
      sheetNo: '14',
      parcelNo: '128',
      area: '320.5',
      receiveDate: offsetDateStr(-17),
      days: 15,
      dueDate: offsetDateStr(-2),
      assignee: 'ducnam',
      ctv: 'CTV Hoàng Minh',
      stage: '3. Biên tập bản đồ & Hoàn thiện hồ sơ',
      totalFee: 8500000,
      paidFee: 5000000,
      expenses: [
        { id: 'exp-1', name: 'Chi phí đo đạc ngoại nghiệp', amount: 1200000, author: 'Lê Quang Trung', time: '09:00 11/12/2026' },
        { id: 'exp-2', name: 'Tiền công chứng / Chứng thực', amount: 450000, author: 'Lê Quang Trung', time: '14:20 13/12/2026' }
      ],
      drive: buildDefaultDriveMeta('HS-20261210-1042', 'Nguyễn Văn Hùng', 'Xã Tam Sơn'),
      notes: [
        { id: 'n1', tag: 'Khẩn cấp', text: 'Hộ giáp ranh phía Bắc đi làm ăn xa, hẹn chiều nay ký giáp ranh để nộp 1 cửa.', author: 'Đức Nam', time: '08:30 16/12/2026', pinned: true },
        { id: 'n2', tag: 'Nội nghiệp', text: 'Đã xuất trích đo MicroStation V8i, chờ chữ ký giáp ranh là in.', author: 'Phương Thảo', time: '14:15 15/12/2026', pinned: false }
      ],
      history: [
        { time: '08:30 16/12/2026', user: 'Đức Nam', action: 'Thêm ghi chú khẩn cấp về ký giáp ranh.' },
        { time: '09:00 10/12/2026', user: 'Lê Quang Trung', action: 'Tiếp nhận hồ sơ & tự động tạo mã HS-20261210-1042.' }
      ]
    },
    {
      id: 'rec-seed-02',
      code: 'HS-20261214-2088',
      type: 'Cấp đổi / Cấp lại GCN',
      owner: 'Trần Thị Mai Lan',
      phone: '0912345889',
      cccd: '026190005678',
      address: 'Phường Hà Đông, Hà Nội',
      sheetNo: '29',
      parcelNo: '45',
      area: '68.0',
      receiveDate: offsetDateStr(-10),
      days: 12,
      dueDate: offsetDateStr(2),
      assignee: 'thao',
      ctv: '',
      stage: '4. Nộp Chi nhánh VPĐKĐĐ / Một cửa',
      totalFee: 6000000,
      paidFee: 6000000,
      expenses: [
        { id: 'exp-3', name: 'Phí thẩm định / Nộp 1 cửa', amount: 800000, author: 'Phương Thảo', time: '10:00 15/12/2026' }
      ],
      drive: buildDefaultDriveMeta('HS-20261214-2088', 'Trần Thị Mai Lan', 'Phường Hà Đông'),
      notes: [
        { id: 'n3', tag: 'Nội nghiệp', text: 'Đã nộp hồ sơ lên bộ phận Một cửa, giấy hẹn trả sau 2 ngày.', author: 'Phương Thảo', time: '10:20 16/12/2026', pinned: false }
      ],
      history: [
        { time: '10:20 16/12/2026', user: 'Phương Thảo', action: 'Cập nhật bước: 4. Nộp Chi nhánh VPĐKĐĐ / Một cửa.' }
      ]
    },
    {
      id: 'rec-seed-03',
      code: 'HS-20261216-3195',
      type: 'Chuyển nhượng / Tặng cho',
      owner: 'Phạm Đức Toàn',
      phone: '0968112233',
      cccd: '026078009911',
      address: 'Xã Lập Thạch, Phú Thọ',
      sheetNo: '08',
      parcelNo: '312',
      area: '185.0',
      receiveDate: offsetDateStr(-2),
      days: 15,
      dueDate: offsetDateStr(13),
      assignee: 'cuong',
      ctv: '',
      stage: '2. Đo đạc ngoại nghiệp (RTK / Toàn đạc)',
      totalFee: 5500000,
      paidFee: 2000000,
      expenses: [],
      drive: buildDefaultDriveMeta('HS-20261216-3195', 'Phạm Đức Toàn', 'Xã Lập Thạch'),
      notes: [],
      history: [
        { time: '09:15 15/12/2026', user: 'Lê Quang Trung', action: 'Tiếp nhận hồ sơ mới.' }
      ]
    }
  ];
}

// MÃ NGUỒN GOOGLE APPS SCRIPT ĐỒNG BỘ 2 CHIỀU MÁY TÍNH <-> ĐIỆN THOẠI + TẠO FOLDER DRIVE
const GAS_DRIVE_ONLY_CODE = `// =========================================================================
// GEOTASK PRO - GOOGLE APPS SCRIPT ĐỒNG BỘ ĐA THIẾT BỊ & GOOGLE DRIVE
// 1. Vào [https://script.google.com](https://script.google.com) -> Dự án mới -> Dán toàn bộ mã này
// 2. Bấm Triển khai (Deploy) -> Tùy chọn triển khai mới -> Ứng dụng web
// 3. Quyền truy cập: Bất kỳ ai (Anyone) -> Sao chép URL Web App dán vào GeoTask Pro
// =========================================================================

var ROOT_DRIVE_FOLDER_ID = '13o40Ox6mcWQuzK3YCjXRhgwL6eCb2Y-S';
var DB_FILE_NAME = 'GeoTaskPro_Database.json';

function getOrCreateDbFile_(folderId) {
  var rootFolder = DriveApp.getFolderById(folderId || ROOT_DRIVE_FOLDER_ID);
  var files = rootFolder.getFilesByName(DB_FILE_NAME);
  if (files.hasNext()) {
    return files.next();
  }
  var initialData = JSON.stringify({ updatedAt: 0, records: [], users: [], logs: [] });
  return rootFolder.createFile(DB_FILE_NAME, initialData, MimeType.PLAIN_TEXT);
}

// Lấy toàn bộ dữ liệu mới nhất về Máy tính / Điện thoại
function doGet(e) {
  try {
    var folderId = (e && e.parameter && e.parameter.rootFolderId) ? e.parameter.rootFolderId : ROOT_DRIVE_FOLDER_ID;
    var dbFile = getOrCreateDbFile_(folderId);
    var content = dbFile.getBlob().getDataAsString('UTF-8');
    return ContentService.createTextOutput(content).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: 'error', message: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents);
    var action = payload.action;
    var folderId = payload.rootFolderId || ROOT_DRIVE_FOLDER_ID;

    // 1. ĐỒNG BỘ TOÀN BỘ DỮ LIỆU GIỮA MÁY TÍNH & ĐIỆN THOẠI
    if (action === 'syncPush') {
      var dbFile = getOrCreateDbFile_(folderId);
      var saveObj = {
        updatedAt: payload.updatedAt || Date.now(),
        records: payload.records || [],
        users: payload.users || [],
        logs: payload.logs || []
      };
      dbFile.setContent(JSON.stringify(saveObj));
      return jsonResponse_({ status: 'ok', updatedAt: saveObj.updatedAt });
    }

    // 2. TẠO THƯ MỤC HỒ SƠ & UPLOAD GIẤY TỜ LÊN GOOGLE DRIVE
    var rootFolder = DriveApp.getFolderById(folderId);
    if (action === 'createRecordAndFolder' || action === 'upsertRecord') {
      var rec = payload.record;
      var folderName = (rec.drive && rec.drive.parentName) ? rec.drive.parentName : (rec.code + '_' + rec.owner);
      var folder = getOrCreateSubFolder_(rootFolder, folderName);
      var subs = ['01_CCCD_Giay_to_tuy_than', '02_GCN_Bia_do_Ho_so_cu', '03_Ban_ve_Do_dac_DXF_DWG', '04_Don_tu_Bien_ban_Giap_ranh'];
      subs.forEach(function(subName) {
        getOrCreateSubFolder_(folder, subName);
      });

      if (payload.files && payload.files.length > 0) {
        payload.files.forEach(function(f) {
          var targetSub = getOrCreateSubFolder_(folder, f.subfolder || '01_CCCD_Giay_to_tuy_than');
          var blob = Utilities.newBlob(Utilities.base64Decode(f.base64Data), f.mimeType, f.fileName);
          targetSub.createFile(blob);
        });
      }
      return jsonResponse_({ status: 'ok', folderUrl: folder.getUrl(), folderId: folder.getId() });
    }

    if (action === 'uploadFile') {
      var parentFolder = getOrCreateSubFolder_(rootFolder, payload.folderName);
      var subFolder = getOrCreateSubFolder_(parentFolder, payload.subfolder || '01_CCCD_Giay_to_tuy_than');
      var fileBlob = Utilities.newBlob(Utilities.base64Decode(payload.base64Data), payload.mimeType, payload.fileName);
      var createdFile = subFolder.createFile(fileBlob);
      return jsonResponse_({ status: 'ok', fileUrl: createdFile.getUrl(), folderUrl: parentFolder.getUrl() });
    }

    return jsonResponse_({ status: 'error', message: 'Unknown action' });
  } catch (err) {
    return jsonResponse_({ status: 'error', message: err.toString() });
  }
}

function getOrCreateSubFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parent.createFolder(name);
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}`;