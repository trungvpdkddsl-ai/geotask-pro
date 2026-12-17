const STORAGE_KEYS = {
  USERS: 'geotask_pro_v3_users',
  RECORDS: 'geotask_pro_v3_records',
  LOGS: 'geotask_pro_v3_logs',
  CONFIG: 'geotask_pro_v3_config',
  SESSION: 'geotask_pro_v3_session'
};

// Cấu hình Firebase mặc định (tự động kết nối trên mọi thiết bị)
const DEFAULT_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyCxRp2-j7ZIcO9NCCsGaWuyq4zN_hMENkU',
  authDomain: 'geotask-5068a.firebaseapp.com',
  projectId: 'geotask-5068a',
  storageBucket: 'geotask-5068a.firebasestorage.app',
  messagingSenderId: '821775388876',
  appId: '1:821775388876:web:ba67d2897525d7112bf269'
};

const DEFAULT_DRIVE_FOLDER_ID = '13o40Ox6mcWQuzK3YCjXRhgwL6eCb2Y-S';
const DEFAULT_DRIVE_FOLDER_URL = 'https://drive.google.com/drive/folders/13o40Ox6mcWQuzK3YCjXRhgwL6eCb2Y-S';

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
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function buildDefaultDriveMeta(code, owner, address) {
  const cleanOwner = removeVietnameseTones(owner);
  const cleanAddr = removeVietnameseTones((address || '').split(',')[0] || address);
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
        { id: 'exp-1', name: 'Chi phí đo đạc ngoại nghiệp', amount: 1200000, author: 'Lê Quang Trung', time: '09:00 11/12/2026' }
      ],
      drive: buildDefaultDriveMeta('HS-20261210-1042', 'Nguyễn Văn Hùng', 'Xã Tam Sơn'),
      notes: [
        { id: 'n1', tag: 'Khẩn cấp', text: 'Hộ giáp ranh phía Bắc hẹn chiều nay ký giáp ranh để nộp 1 cửa.', author: 'Đức Nam', time: '08:30 16/12/2026', pinned: true }
      ],
      history: [
        { time: '09:00 10/12/2026', user: 'Lê Quang Trung', action: 'Tiếp nhận hồ sơ & tự động tạo mã HS-20261210-1042.' }
      ]
    }
  ];
}

const GAS_DRIVE_ONLY_CODE = `// CHỈ DÙNG ĐỂ TẠO THƯ MỤC & UPLOAD FILE LÊN GOOGLE DRIVE
var ROOT_DRIVE_FOLDER_ID = '13o40Ox6mcWQuzK3YCjXRhgwL6eCb2Y-S';

function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents);
    var action = payload.action;
    var rootFolder = DriveApp.getFolderById(payload.rootFolderId || ROOT_DRIVE_FOLDER_ID);

    if (action === 'createRecordAndFolder' || action === 'upsertRecord') {
      var rec = payload.record;
      var folderName = (rec.drive && rec.drive.parentName) ? rec.drive.parentName : (rec.code + '_' + rec.owner);
      var folder = getOrCreateSubFolder_(rootFolder, folderName);
      ['01_CCCD_Giay_to_tuy_than', '02_GCN_Bia_do_Ho_so_cu', '03_Ban_ve_Do_dac_DXF_DWG', '04_Don_tu_Bien_ban_Giap_ranh'].forEach(function(sub) {
        getOrCreateSubFolder_(folder, sub);
      });
      if (payload.files && payload.files.length > 0) {
        payload.files.forEach(function(f) {
          var targetSub = getOrCreateSubFolder_(folder, f.subfolder || '01_CCCD_Giay_to_tuy_than');
          var blob = Utilities.newBlob(Utilities.base64Decode(f.base64Data), f.mimeType, f.fileName);
          targetSub.createFile(blob);
        });
      }
      return jsonResponse_({ status: 'ok', folderUrl: folder.getUrl() });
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
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}`;
