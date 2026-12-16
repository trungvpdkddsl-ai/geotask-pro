const DEFAULT_DRIVE_FOLDER_URL = 'https://drive.google.com/drive/folders/13o40Ox6mcWQuzK3YCjXRhgwL6eCb2Y-S';
const DEFAULT_DRIVE_FOLDER_ID = '13o40Ox6mcWQuzK3YCjXRhgwL6eCb2Y-S';

const STORAGE_KEYS = {
  USERS: 'geotask_users_v22',
  RECORDS: 'geotask_records_v22',
  LOGS: 'geotask_logs_v22',
  CONFIG: 'geotask_config_v22',
  SESSION: 'geotask_session_v22'
};

const ROLE_LABELS = {
  admin: 'Quản lý hệ thống (Toàn quyền)',
  ngoai_nghiep: 'Cán bộ Ngoại nghiệp',
  noi_nghiep: 'Cán bộ Nội nghiệp',
  ctv: 'Cộng tác viên'
};

const WORKFLOW_STAGES = [
  '1. Tiếp nhận & Kiểm tra pháp lý',
  '2. Đo đạc ngoại nghiệp / Cắm mốc',
  '3. Biên tập bản đồ & Lập hồ sơ',
  '4. Ký giáp ranh & Nộp 1 cửa / VPĐKĐĐ',
  '5. Hoàn thành & Trả kết quả'
];

const NOTE_TAGS = {
  'Nội nghiệp': 'bg-indigo-100 text-indigo-800',
  'Ngoại nghiệp': 'bg-teal-100 text-teal-800',
  'Bổ sung giấy tờ': 'bg-amber-100 text-amber-800',
  'Tài chính': 'bg-emerald-100 text-emerald-800',
  'Khẩn cấp': 'bg-rose-100 text-rose-800'
};

const DEFAULT_USERS = [
  { username: 'trung', password: '123456', fullName: 'Lê Quang Trung', role: 'admin' },
  { username: 'ducnam', password: '123456', fullName: 'Đức Nam (Đo đạc)', role: 'ngoai_nghiep' },
  { username: 'cuong', password: '123456', fullName: 'Mạnh Cường (Đo đạc)', role: 'ngoai_nghiep' },
  { username: 'thao', password: '123456', fullName: 'Thu Thảo (Nội nghiệp)', role: 'noi_nghiep' },
  { username: 'hanh', password: '123456', fullName: 'Mỹ Hạnh (Hồ sơ)', role: 'noi_nghiep' },
  { username: 'huong', password: '123456', fullName: 'Lan Hương (Kế toán/HS)', role: 'noi_nghiep' },
  { username: 'ctv01', password: '123456', fullName: 'CTV Minh Quân', role: 'ctv' }
];

function offsetDateStr(daysOffset) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.toISOString().split('T')[0];
}

function buildDefaultDriveMeta(code, owner, address) {
  const clean = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');
  const parentName = `${code}_${clean(owner)}_${clean(address)}`;
  return {
    parentName,
    subfolders: [
      '01_CCCD_Giay_to_tuy_than',
      '02_GCN_Bia_do_Ho_so_cu',
      '03_Ban_ve_Do_dac_DXF_DWG',
      '04_Don_tu_Bien_ban_Giap_ranh'
    ],
    url: DEFAULT_DRIVE_FOLDER_URL,
    files: []
  };
}

function getSeedRecords() {
  const samples = [
    {
      id: 'rec-1', code: 'HS-20261201-1042', type: 'Đo đạc tách thửa',
      owner: 'Nguyễn Văn Hùng', phone: '0983412567', cccd: '026078004512',
      address: 'Xã Tam Sơn, Phú Thọ', sheetNo: '14', parcelNo: '128', area: '320.5',
      receiveDate: offsetDateStr(-17), days: 15, dueDate: offsetDateStr(-2),
      assignee: 'ducnam', ctv: 'CTV Minh Quân', stage: WORKFLOW_STAGES[3],
      totalFee: 8500000, paidFee: 5000000,
      notes: [{ id: 'n1', tag: 'Khẩn cấp', text: 'Thiếu chữ ký hộ giáp ranh phía Đông (ông Bình đi vắng, hẹn chiều nay ký).', author: 'Đức Nam (Đo đạc)', time: '09:15 hôm nay', pinned: true }],
      history: [{ time: offsetDateStr(-17) + ' 08:30', user: 'Lê Quang Trung', action: 'Tiếp nhận hồ sơ & lưu thư mục trên Google Drive.' }]
    },
    {
      id: 'rec-2', code: 'HS-20261204-2189', type: 'Cấp đổi / Cấp lại GCN',
      owner: 'Trần Thị Mai Lan', phone: '0912789456', cccd: '026185009123',
      address: 'Xã Đồng Thịnh, Sông Lô, Phú Thọ', sheetNo: '08', parcelNo: '64', area: '185.0',
      receiveDate: offsetDateStr(-15), days: 15, dueDate: offsetDateStr(0),
      assignee: 'thao', ctv: '', stage: WORKFLOW_STAGES[3],
      totalFee: 4500000, paidFee: 4500000,
      notes: [{ id: 'n2', tag: 'Nội nghiệp', text: 'Đã xuất trích lục bản đồ địa chính trên gCadas, chuẩn bị nộp bộ phận 1 cửa.', author: 'Thu Thảo (Nội nghiệp)', time: 'Hôm qua 16:40', pinned: true }],
      history: [{ time: offsetDateStr(-15) + ' 10:00', user: 'Lê Quang Trung', action: 'Tiếp nhận hồ sơ & lưu thư mục trên Google Drive.' }]
    },
    {
      id: 'rec-3', code: 'HS-20261206-3094', type: 'Chuyển nhượng / Tặng cho',
      owner: 'Phạm Quốc Bảo', phone: '0977654321', cccd: '001090012345',
      address: 'Phường Hà Đông, Hà Nội', sheetNo: '22', parcelNo: '91', area: '72.4',
      receiveDate: offsetDateStr(-10), days: 12, dueDate: offsetDateStr(2),
      assignee: 'hanh', ctv: 'CTV Minh Quân', stage: WORKFLOW_STAGES[2],
      totalFee: 6000000, paidFee: 3000000,
      notes: [{ id: 'n3', tag: 'Bổ sung giấy tờ', text: 'Khách hẹn sáng mai mang bản gốc Giấy chứng nhận kết hôn để công chứng.', author: 'Mỹ Hạnh (Hồ sơ)', time: '14:20 hôm nay', pinned: false }],
      history: [{ time: offsetDateStr(-10) + ' 14:15', user: 'Lê Quang Trung', action: 'Tiếp nhận hồ sơ & lưu thư mục trên Google Drive.' }]
    },
    {
      id: 'rec-4', code: 'HS-20261210-4410', type: 'Đo đạc hiện trạng / Cắm mốc',
      owner: 'Công ty TNHH Xây dựng Thành Công', phone: '0904112233', cccd: '2500678910',
      address: 'KCN Bá Thiện, Vĩnh Phúc', sheetNo: '05', parcelNo: '12', area: '2450.0',
      receiveDate: offsetDateStr(-6), days: 14, dueDate: offsetDateStr(8),
      assignee: 'cuong', ctv: '', stage: WORKFLOW_STAGES[1],
      totalFee: 18000000, paidFee: 10000000,
      notes: [{ id: 'n4', tag: 'Ngoại nghiệp', text: 'Đã bay flycam + đo lưới khống chế RTK 6 điểm mốc ranh giới.', author: 'Mạnh Cường (Đo đạc)', time: 'Hôm qua 11:05', pinned: false }],
      history: [{ time: offsetDateStr(-6) + ' 09:00', user: 'Lê Quang Trung', action: 'Tiếp nhận hồ sơ & lưu thư mục trên Google Drive.' }]
    }
  ];
  return samples.map(r => ({
    ...r,
    drive: buildDefaultDriveMeta(r.code, r.owner, r.address)
  }));
}

// Google Apps Script gọn nhẹ: Chỉ tạo thư mục Drive & Upload file (Không dùng Sheets)
const GAS_DRIVE_ONLY_CODE = `// Google Apps Script tạo thư mục & lưu trữ file Google Drive cho GeoTask Pro
const DEFAULT_FOLDER_ID = '13o40Ox6mcWQuzK3YCjXRhgwL6eCb2Y-S';

function doPost(e) {
  const data = JSON.parse(e.postData.contents);
  const rootId = data.rootFolderId || DEFAULT_FOLDER_ID;
  const rootFolder = DriveApp.getFolderById(rootId);

  if (data.action === 'createRecordAndFolder' || data.action === 'upsertRecord') {
    const rec = data.record;
    const parentName = rec.drive.parentName;
    const existing = rootFolder.getFoldersByName(parentName);
    const parentFolder = existing.hasNext() ? existing.next() : rootFolder.createFolder(parentName);

    (rec.drive.subfolders || []).forEach(sub => {
      if (!parentFolder.getFoldersByName(sub).hasNext()) {
        parentFolder.createFolder(sub);
      }
    });

    if (Array.isArray(data.files)) {
      data.files.forEach(f => {
        const subIt = parentFolder.getFoldersByName(f.subfolder);
        const target = subIt.hasNext() ? subIt.next() : parentFolder;
        const blob = Utilities.newBlob(Utilities.base64Decode(f.base64Data), f.mimeType, f.fileName);
        target.createFile(blob);
      });
    }

    return ContentService.createTextOutput(JSON.stringify({ ok: true, folderUrl: parentFolder.getUrl() }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  if (data.action === 'uploadFile') {
    const folders = rootFolder.getFoldersByName(data.folderName);
    const parentFolder = folders.hasNext() ? folders.next() : rootFolder.createFolder(data.folderName);
    const subs = parentFolder.getFoldersByName(data.subfolder);
    const targetFolder = subs.hasNext() ? subs.next() : parentFolder.createFolder(data.subfolder);
    const blob = Utilities.newBlob(Utilities.base64Decode(data.base64Data), data.mimeType, data.fileName);
    const created = targetFolder.createFile(blob);
    return ContentService.createTextOutput(JSON.stringify({ ok: true, fileUrl: created.getUrl() }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  return ContentService.createTextOutput(JSON.stringify({ ok: false }))
    .setMimeType(ContentService.MimeType.JSON);
}`;