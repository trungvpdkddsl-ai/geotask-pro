// DÙNG ĐỂ TẠO THƯ MỤC, UPLOAD FILE DRIVE, QUÉT OCR (ẢNH/PDF) & AI ĐIỀN BIỂU MẪU
var ROOT_DRIVE_FOLDER_ID = '13o40Ox6mcWQuzK3YCjXRhgwL6eCb2Y-S';
var GEMINI_API_KEY = 'AQ.Ab8RN6K50EKn8Y3UAAXsAGhyOZEU-mROC-k6i8m0UBOhBLIFYQ';

function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents);
    var action = payload.action;

    // 1. QUÉT OCR ẢNH HOẶC FILE PDF BẰNG GEMINI VISION
    if (action === 'ocrDocument') {
      var promptText =
        'Bạn là trợ lý OCR chuyên đọc giấy tờ đất đai Việt Nam (Sổ đỏ/GCN QSDĐ, CCCD/CMND, trích lục, file PDF scan). ' +
        'Hãy đọc kỹ tài liệu này và trả về DUY NHẤT 1 đối tượng JSON hợp lệ (không kèm markdown): ' +
        '{"docType": "Sổ đỏ / GCN" hoặc "CCCD / CMND" hoặc "Tài liệu PDF / Khác", ' +
        '"owner": "Họ và tên đầy đủ (chủ sử dụng đất hoặc người trên CCCD)", ' +
        '"cccd": "Số CCCD/CMND nếu có, không thì để trống", ' +
        '"address": "Địa chỉ thửa đất hoặc nơi thường trú", ' +
        '"sheetNo": "Số tờ bản đồ (nếu có)", ' +
        '"parcelNo": "Số thửa đất (nếu có)", ' +
        '"area": "Diện tích bằng số m2 (nếu có)", ' +
        '"note": "Tóm tắt thêm: số phát hành GCN, số vào sổ, ngày cấp, mục đích sử dụng đất nếu có"}';

      var endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' + encodeURIComponent(GEMINI_API_KEY);
      var reqBody = {
        contents: [{
          parts: [
            { text: promptText },
            { inline_data: { mime_type: payload.mimeType || 'image/jpeg', data: payload.base64Data } }
          ]
        }]
      };

      var resp = UrlFetchApp.fetch(endpoint, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify(reqBody),
        muteHttpExceptions: true
      });

      var resJson = JSON.parse(resp.getContentText());
      var rawText = '';
      if (resJson && resJson.candidates && resJson.candidates[0] && resJson.candidates[0].content && resJson.candidates[0].content.parts && resJson.candidates[0].content.parts[0]) {
        rawText = resJson.candidates[0].content.parts[0].text;
      }
      if (!rawText) {
        return jsonResponse_({ status: 'error', message: (resJson && resJson.error && resJson.error.message) || 'Không nhận được phản hồi từ Gemini Vision.' });
      }
      var cleaned = rawText.replace(/\x60\x60\x60json/gi, '').replace(/\x60\x60\x60/g, '').trim();
      var parsed = JSON.parse(cleaned);
      return jsonResponse_({ status: 'ok', data: parsed });
    }

    // 2. AI TỰ ĐỘNG ĐIỀN & CHUẨN HÓA VĂN BẢN MẪU
    if (action === 'aiFillTemplate') {
      var recJson = JSON.stringify(payload.record || {});
      var fillPrompt =
        'Bạn là chuyên gia pháp lý đất đai Việt Nam (am hiểu Luật Đất đai 2024 & Nghị định 101/2024/NĐ-CP, thể thức văn bản hành chính Nghị định 30/2020/NĐ-CP). ' +
        'Dựa vào dữ liệu hồ sơ sau (gồm cả ghi chú nếu có):\n' + recJson + '\n\n' +
        'Yêu cầu bổ sung của người dùng: ' + (payload.instruction || 'Điền đầy đủ các trường còn trống phù hợp và giữ nguyên bố cục HTML đẹp, chuẩn hành chính.') + '\n\n' +
        'Hãy trả về DUY NHẤT mã HTML hoàn chỉnh bên trong trang A4 (không kèm markdown ```html):\n' + (payload.templateHtml || '');

      var ep2 = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' + encodeURIComponent(GEMINI_API_KEY);
      var resp2 = UrlFetchApp.fetch(ep2, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify({ contents: [{ parts: [{ text: fillPrompt }] }] }),
        muteHttpExceptions: true
      });
      var resJson2 = JSON.parse(resp2.getContentText());
      var htmlOut = '';
      if (resJson2 && resJson2.candidates && resJson2.candidates[0] && resJson2.candidates[0].content && resJson2.candidates[0].content.parts && resJson2.candidates[0].content.parts[0]) {
        htmlOut = resJson2.candidates[0].content.parts[0].text;
      }
      if (!htmlOut) {
        return jsonResponse_({ status: 'error', message: (resJson2 && resJson2.error && resJson2.error.message) || 'Không nhận được phản hồi từ AI.' });
      }
      htmlOut = htmlOut.replace(/\x60\x60\x60html/gi, '').replace(/\x60\x60\x60/g, '').trim();
      return jsonResponse_({ status: 'ok', html: htmlOut });
    }

    var rootFolder = DriveApp.getFolderById(payload.rootFolderId || ROOT_DRIVE_FOLDER_ID);

    // 3. TẠO THƯ MỤC HỒ SƠ & 4 THƯ MỤC CON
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

    // 4. UPLOAD FILE LÊN DRIVE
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
}