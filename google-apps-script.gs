/**
 * =========================================================================
 *  HỌC CÙNG HOÀNG — TRÌNH LƯU HỆ THỐNG GOOGLE SHEETS + GOOGLE DRIVE (0đ)
 *  Tác giả: Phạm Minh Hoàng
 *  Chức năng:
 *   - Lưu học viên, mật khẩu đã băm SHA-256, trạng thái duyệt 2k / 15k
 *   - Lưu ảnh biên lai & ảnh chụp lỗi vào thư mục Google Drive riêng
 *   - Nhật ký đăng nhập (ai đăng nhập, khi nào, khối lớp, trạng thái)
 *   - Lưu & đồng bộ Chat hỗ trợ, Mã kích hoạt, Bộ đề, Tài liệu, Cấu hình
 *   - Chống ghi đè khi nhiều người gửi cùng lúc bằng LockService
 * =========================================================================
 *
 *  HƯỚNG DẪN NHANH:
 *  1. Mở 1 file Google Sheets mới -> Tiện ích mở rộng -> Apps Script
 *  2. Xóa code cũ, dán TOÀN BỘ file này vào -> Lưu (Ctrl + S)
 *  3. Chọn hàm "setupSheets" ở thanh trên cùng -> bấm "Chạy" (Run) & cấp quyền
 *  4. Bấm "Triển khai" (Deploy) -> "Tùy chọn triển khai mới" -> "Ứng dụng web"
 *     - Thực thi với tư cách: Tôi (chủ Sheet)
 *     - Ai có quyền truy cập: Bất kỳ ai (Anyone)
 *  5. Copy URL kết thúc bằng /exec dán vào Admin -> Cấu hình -> Kết nối Google Sheets
 */

const DRIVE_FOLDER_NAME = 'HocCungHoang_BienLai_Va_AnhHoTro';
const DEFAULT_ADMIN_PASS = 'hoang2026';

const SHEETS = {
  USERS: {
    name: 'HocVien',
    headers: [
      'id', 'fullName', 'username', 'passwordHash', 'grade', 'className',
      'plan', 'status', 'method', 'paidAmount', 'memo', 'txNote',
      'receiptUrl', 'paymentSubmitted', 'paymentSubmittedAt',
      'upgradeRequest', 'upgradeAmount', 'upgradeMemo', 'upgradeTxNote',
      'upgradeReceiptUrl', 'upgradeSubmittedAt', 'createdAt', 'updatedAt'
    ]
  },
  THREADS: {
    name: 'HoiThoai',
    headers: [
      'id', 'userId', 'username', 'fullName', 'grade', 'plan',
      'topic', 'status', 'unreadForAdmin', 'unreadForUser', 'updatedAt'
    ]
  },
  MESSAGES: {
    name: 'TinNhan',
    headers: ['id', 'threadId', 'sender', 'text', 'imageUrl', 'createdAt']
  },
  CODES: {
    name: 'MaKichHoat',
    headers: ['id', 'code', 'plan', 'note', 'maxUses', 'usedCount', 'createdAt']
  },
  DECKS: {
    name: 'BoDe',
    headers: [
      'id', 'grade', 'subject', 'title', 'description', 'emoji',
      'timeLimitMin', 'ownerId', 'updatedAt', 'questionsJson'
    ]
  },
  DOCS: {
    name: 'TaiLieu',
    headers: ['id', 'grade', 'subject', 'title', 'source', 'emoji', 'content', 'createdAt']
  },
  SETTINGS: {
    name: 'CaiDat',
    headers: ['key', 'value']
  },
  LOGS: {
    name: 'NhatKyDangNhap',
    headers: ['time', 'username', 'fullName', 'grade', 'plan', 'status', 'note']
  }
};

/* ------------------------- SETUP & HELPERS ------------------------- */

function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEETS).forEach(function (k) {
    ensureSheet_(ss, SHEETS[k].name, SHEETS[k].headers);
  });
  ensureDefaultSettings_(ss);
  getOrCreateDriveFolder_();
  return 'OK - Đã tạo đầy đủ các trang tính & thư mục Google Drive!';
}

function ensureSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
  }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    const headerRange = sh.getRange(1, 1, 1, headers.length);
    headerRange.setBackground('#0284c7');
    headerRange.setFontColor('#ffffff');
    headerRange.setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function ensureDefaultSettings_(ss) {
  const sh = ensureSheet_(ss, SHEETS.SETTINGS.name, SHEETS.SETTINGS.headers);
  const map = readSettingsMap_(sh);
  const defaults = {
    bankId: 'MB',
    accountNo: '0398328943',
    accountName: 'PHAM MINH HOANG',
    priceQuizVnd: '2000',
    priceFullVnd: '15000',
    zaloContact: 'Liên hệ Phạm Minh Hoàng (0398328943) để được duyệt nhanh!',
    adminPassHash: sha256_(DEFAULT_ADMIN_PASS)
  };
  Object.keys(defaults).forEach(function (key) {
    if (!(key in map)) {
      sh.appendRow([key, defaults[key]]);
    }
  });
}

function getOrCreateDriveFolder_() {
  const it = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  if (it.hasNext()) return it.next();
  return DriveApp.createFolder(DRIVE_FOLDER_NAME);
}

function saveDataUrlToDrive_(dataUrl, prefix) {
  if (!dataUrl || String(dataUrl).indexOf('data:image/') !== 0) {
    return String(dataUrl || '');
  }
  try {
    const match = String(dataUrl).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) return '';
    const mime = match[1];
    const ext = mime.indexOf('png') >= 0 ? 'png' : 'jpg';
    const bytes = Utilities.base64Decode(match[2]);
    const filename = (prefix || 'img') + '_' + new Date().getTime() + '.' + ext;
    const blob = Utilities.newBlob(bytes, mime, filename);
    const folder = getOrCreateDriveFolder_();
    const file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1000';
  } catch (err) {
    return '';
  }
}

function sha256_(text) {
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text || ''));
  return raw.map(function (b) {
    const v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function readSettingsMap_(sh) {
  const out = {};
  const last = sh.getLastRow();
  if (last < 2) return out;
  const rows = sh.getRange(2, 1, last - 1, 2).getValues();
  rows.forEach(function (r) {
    if (r[0] !== '') out[String(r[0])] = String(r[1]);
  });
  return out;
}

function setSetting_(sh, key, value) {
  const last = sh.getLastRow();
  if (last >= 2) {
    const keys = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < keys.length; i++) {
      if (String(keys[i][0]) === key) {
        sh.getRange(i + 2, 2).setValue(String(value));
        return;
      }
    }
  }
  sh.appendRow([key, String(value)]);
}

function readObjects_(sh, headers) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  const rows = sh.getRange(2, 1, last - 1, headers.length).getValues();
  return rows.filter(function (r) { return String(r[0] || '') !== ''; }).map(function (r) {
    const obj = {};
    headers.forEach(function (h, i) { obj[h] = r[i]; });
    return obj;
  });
}

function upsertRowById_(sh, headers, obj) {
  const idVal = String(obj.id || '');
  const rowVals = headers.map(function (h) {
    const v = obj[h];
    if (v === undefined || v === null) return '';
    return v;
  });
  const last = sh.getLastRow();
  if (last >= 2) {
    const ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === idVal) {
        sh.getRange(i + 2, 1, 1, headers.length).setValues([rowVals]);
        return;
      }
    }
  }
  sh.appendRow(rowVals);
}

function deleteRowById_(sh, idVal) {
  const last = sh.getLastRow();
  if (last < 2) return false;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === String(idVal)) {
      sh.deleteRow(i + 2);
      return true;
    }
  }
  return false;
}

function appendLoginLog_(ss, username, fullName, grade, plan, status, note) {
  const sh = ensureSheet_(ss, SHEETS.LOGS.name, SHEETS.LOGS.headers);
  sh.appendRow([
    new Date().toLocaleString('vi-VN'),
    String(username || ''),
    String(fullName || ''),
    String(grade || ''),
    String(plan || ''),
    String(status || ''),
    String(note || '')
  ]);
}

function publicSettings_(map) {
  return {
    bankId: map.bankId || 'MB',
    accountNo: map.accountNo || '0398328943',
    accountName: map.accountName || 'PHAM MINH HOANG',
    priceQuizVnd: Number(map.priceQuizVnd) || 2000,
    priceFullVnd: Number(map.priceFullVnd) || 15000,
    zaloContact: map.zaloContact || 'Liên hệ Phạm Minh Hoàng (0398328943) để được duyệt nhanh!'
  };
}

function sanitizeUserForClient_(u) {
  return {
    id: String(u.id || ''),
    fullName: String(u.fullName || ''),
    username: String(u.username || ''),
    grade: String(u.grade || '12'),
    className: String(u.className || ''),
    plan: u.plan === 'full' ? 'full' : 'quiz',
    status: String(u.status || 'pending'),
    method: String(u.method || 'vietqr'),
    paidAmount: Number(u.paidAmount) || 0,
    memo: String(u.memo || ''),
    txNote: String(u.txNote || ''),
    receiptImg: String(u.receiptUrl || '') || null,
    paymentSubmitted: u.paymentSubmitted === true || String(u.paymentSubmitted).toUpperCase() === 'TRUE',
    paymentSubmittedAt: Number(u.paymentSubmittedAt) || 0,
    upgradeRequest: u.upgradeRequest === true || String(u.upgradeRequest).toUpperCase() === 'TRUE',
    upgradeAmount: Number(u.upgradeAmount) || 0,
    upgradeMemo: String(u.upgradeMemo || ''),
    upgradeTxNote: String(u.upgradeTxNote || ''),
    upgradeReceiptImg: String(u.upgradeReceiptUrl || '') || null,
    upgradeSubmittedAt: Number(u.upgradeSubmittedAt) || 0,
    createdAt: Number(u.createdAt) || Date.now()
  };
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------- HTTP ENTRYPOINTS ------------------------- */

function doGet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sSh = ensureSheet_(ss, SHEETS.SETTINGS.name, SHEETS.SETTINGS.headers);
  ensureDefaultSettings_(ss);
  const map = readSettingsMap_(sSh);
  return jsonOut_({
    ok: true,
    service: 'Hoc Cung Hoang - Google Sheets API',
    settings: publicSettings_(map)
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(body.action || '');
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    ensureDefaultSettings_(ss);

    const sSh = ensureSheet_(ss, SHEETS.SETTINGS.name, SHEETS.SETTINGS.headers);
    const settingsMap = readSettingsMap_(sSh);
    const isAdminValid = body.adminKey && sha256_(body.adminKey) === (settingsMap.adminPassHash || sha256_(DEFAULT_ADMIN_PASS));

    /* ---- PUBLIC ACTIONS ---- */
    if (action === 'ping') {
      return jsonOut_({ ok: true, settings: publicSettings_(settingsMap) });
    }

    if (action === 'getPublicContent') {
      const dSh = ensureSheet_(ss, SHEETS.DECKS.name, SHEETS.DECKS.headers);
      const docSh = ensureSheet_(ss, SHEETS.DOCS.name, SHEETS.DOCS.headers);
      const decks = readObjects_(dSh, SHEETS.DECKS.headers).map(function (d) {
        let qs = [];
        try { qs = JSON.parse(d.questionsJson || '[]'); } catch (err) { qs = []; }
        return {
          id: String(d.id), grade: String(d.grade || '12'), subject: String(d.subject || ''),
          title: String(d.title || ''), description: String(d.description || ''),
          emoji: String(d.emoji || '📘'), timeLimitMin: Number(d.timeLimitMin) || 0,
          ownerId: String(d.ownerId || 'admin'), isSample: false,
          updatedAt: Number(d.updatedAt) || 0, questions: qs
        };
      });
      const docs = readObjects_(docSh, SHEETS.DOCS.headers).map(function (doc) {
        return {
          id: String(doc.id), grade: String(doc.grade || '12'), subject: String(doc.subject || ''),
          title: String(doc.title || ''), source: String(doc.source || ''),
          emoji: String(doc.emoji || '📄'), isUploaded: true,
          content: String(doc.content || ''), createdAt: Number(doc.createdAt) || 0
        };
      });
      return jsonOut_({ ok: true, settings: publicSettings_(settingsMap), customDecks: decks, uploadedDocs: docs });
    }

    if (action === 'register') {
      const uSh = ensureSheet_(ss, SHEETS.USERS.name, SHEETS.USERS.headers);
      const users = readObjects_(uSh, SHEETS.USERS.headers);
      const un = String(body.username || '').trim().toLowerCase();
      if (!un || un === 'admin') return jsonOut_({ ok: false, error: 'Tên đăng nhập không hợp lệ.' });
      if (users.some(function (x) { return String(x.username).toLowerCase() === un; })) {
        return jsonOut_({ ok: false, error: 'Tên đăng nhập này đã tồn tại!' });
      }
      const plan = body.plan === 'full' ? 'full' : 'quiz';
      const method = body.method === 'approval' ? 'approval' : 'vietqr';
      const id = String(body.id || ('u-' + new Date().getTime()));
      const receiptUrl = body.receiptImg ? saveDataUrlToDrive_(body.receiptImg, 'bienlai_' + un) : '';
      const row = {
        id: id,
        fullName: String(body.fullName || '').trim(),
        username: un,
        passwordHash: sha256_(body.password || ''),
        grade: String(body.grade || '12'),
        className: String(body.className || ''),
        plan: plan,
        status: 'pending',
        method: method,
        paidAmount: method === 'vietqr' ? (Number(body.paidAmount) || 0) : 0,
        memo: String(body.memo || ''),
        txNote: String(body.txNote || ''),
        receiptUrl: receiptUrl,
        paymentSubmitted: Boolean(body.paymentSubmitted),
        paymentSubmittedAt: Number(body.paymentSubmittedAt) || 0,
        upgradeRequest: false,
        upgradeAmount: 0,
        upgradeMemo: '',
        upgradeTxNote: '',
        upgradeReceiptUrl: '',
        upgradeSubmittedAt: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      upsertRowById_(uSh, SHEETS.USERS.headers, row);
      appendLoginLog_(ss, un, row.fullName, row.grade, plan, 'pending', 'Đăng ký mới (' + method + ')');
      return jsonOut_({ ok: true, user: sanitizeUserForClient_(row) });
    }

    if (action === 'submitPayment') {
      const uSh = ensureSheet_(ss, SHEETS.USERS.name, SHEETS.USERS.headers);
      const users = readObjects_(uSh, SHEETS.USERS.headers);
      const un = String(body.username || '').trim().toLowerCase();
      const target = users.find(function (x) { return String(x.id) === String(body.userId) || String(x.username).toLowerCase() === un; });
      if (!target) return jsonOut_({ ok: false, error: 'Không tìm thấy tài khoản trên hệ thống.' });
      const isUpgrade = Boolean(body.isUpgrade);
      const imgUrl = body.receiptImg ? saveDataUrlToDrive_(body.receiptImg, (isUpgrade ? 'nangcap15k_' : 'bienlai_') + target.username) : '';
      if (isUpgrade) {
        target.upgradeRequest = true;
        target.upgradeAmount = Number(body.amount) || Number(settingsMap.priceFullVnd) || 15000;
        target.upgradeMemo = String(body.memo || '');
        target.upgradeTxNote = String(body.txNote || '');
        if (imgUrl) target.upgradeReceiptUrl = imgUrl;
        target.upgradeSubmittedAt = Date.now();
      } else {
        target.status = 'pending';
        target.plan = body.plan === 'full' ? 'full' : 'quiz';
        target.method = 'vietqr';
        target.paidAmount = Number(body.amount) || 0;
        target.memo = String(body.memo || '');
        target.txNote = String(body.txNote || '');
        target.paymentSubmitted = true;
        target.paymentSubmittedAt = Date.now();
        if (imgUrl) target.receiptUrl = imgUrl;
      }
      target.updatedAt = Date.now();
      upsertRowById_(uSh, SHEETS.USERS.headers, target);
      appendLoginLog_(ss, target.username, target.fullName, target.grade, isUpgrade ? 'upgrade->15k' : target.plan, 'submitted', target.memo || target.upgradeMemo);
      return jsonOut_({ ok: true, user: sanitizeUserForClient_(target) });
    }

    if (action === 'login') {
      const un = String(body.username || '').trim().toLowerCase();
      const pwHash = sha256_(body.password || '');
      if (un === 'admin') {
        if (pwHash === (settingsMap.adminPassHash || sha256_(DEFAULT_ADMIN_PASS))) {
          appendLoginLog_(ss, 'admin', 'Phạm Hoàng', 'ALL', 'admin', 'ok', 'Admin đăng nhập');
          return jsonOut_({ ok: true, role: 'admin', settings: publicSettings_(settingsMap) });
        }
        appendLoginLog_(ss, 'admin', 'Phạm Hoàng', 'ALL', 'admin', 'fail', 'Sai mật khẩu Admin');
        return jsonOut_({ ok: false, error: 'Sai mật khẩu Admin!' });
      }
      const uSh = ensureSheet_(ss, SHEETS.USERS.name, SHEETS.USERS.headers);
      const users = readObjects_(uSh, SHEETS.USERS.headers);
      const user = users.find(function (x) { return String(x.username).toLowerCase() === un; });
      if (!user || String(user.passwordHash) !== pwHash) {
        appendLoginLog_(ss, un, '', '', '', 'fail', 'Sai tên đăng nhập hoặc mật khẩu');
        return jsonOut_({ ok: false, error: 'Sai tên đăng nhập hoặc mật khẩu.' });
      }
      const clean = sanitizeUserForClient_(user);
      appendLoginLog_(ss, clean.username, clean.fullName, clean.grade, clean.plan, clean.status, 'Đăng nhập');
      return jsonOut_({ ok: true, role: 'student', user: clean });
    }

    if (action === 'redeemCode') {
      const cSh = ensureSheet_(ss, SHEETS.CODES.name, SHEETS.CODES.headers);
      const codes = readObjects_(cSh, SHEETS.CODES.headers);
      const codeStr = String(body.code || '').trim().toUpperCase();
      const found = codes.find(function (c) { return String(c.code).toUpperCase() === codeStr; });
      if (!found) return jsonOut_({ ok: false, error: 'Mã kích hoạt không đúng!' });
      if ((Number(found.usedCount) || 0) >= (Number(found.maxUses) || 1)) {
        return jsonOut_({ ok: false, error: 'Mã kích hoạt đã hết lượt dùng!' });
      }
      found.usedCount = (Number(found.usedCount) || 0) + 1;
      upsertRowById_(cSh, SHEETS.CODES.headers, found);
      const plan = found.plan === 'full' ? 'full' : 'quiz';
      const uSh = ensureSheet_(ss, SHEETS.USERS.name, SHEETS.USERS.headers);
      const u = {
        id: String(body.id || ('u-' + new Date().getTime())),
        fullName: String(body.fullName || 'Bạn học'),
        username: 'key-' + found.usedCount + '-' + String(Date.now()).slice(-4),
        passwordHash: '',
        grade: String(body.grade || '12'),
        className: plan === 'full' ? 'Mã 15k' : 'Mã 2k',
        plan: plan,
        status: 'approved',
        method: 'vietqr',
        paidAmount: plan === 'full' ? (Number(settingsMap.priceFullVnd) || 15000) : (Number(settingsMap.priceQuizVnd) || 2000),
        memo: codeStr,
        txNote: 'Mở khóa bằng mã ' + codeStr,
        receiptUrl: '',
        paymentSubmitted: true,
        paymentSubmittedAt: Date.now(),
        upgradeRequest: false,
        upgradeAmount: 0,
        upgradeMemo: '',
        upgradeTxNote: '',
        upgradeReceiptUrl: '',
        upgradeSubmittedAt: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      upsertRowById_(uSh, SHEETS.USERS.headers, u);
      appendLoginLog_(ss, u.username, u.fullName, u.grade, plan, 'approved', 'Nhập mã ' + codeStr);
      return jsonOut_({ ok: true, user: sanitizeUserForClient_(u) });
    }

    if (action === 'sendChat') {
      const tSh = ensureSheet_(ss, SHEETS.THREADS.name, SHEETS.THREADS.headers);
      const mSh = ensureSheet_(ss, SHEETS.MESSAGES.name, SHEETS.MESSAGES.headers);
      const threads = readObjects_(tSh, SHEETS.THREADS.headers);
      const threadId = String(body.threadId || '');
      if (!threadId) return jsonOut_({ ok: false, error: 'Thiếu threadId.' });
      let thr = threads.find(function (t) { return String(t.id) === threadId; });
      const imgUrl = body.image ? saveDataUrlToDrive_(body.image, 'chat_' + threadId) : '';
      const msg = {
        id: String(body.msgId || ('msg-' + new Date().getTime())),
        threadId: threadId,
        sender: 'user',
        text: String(body.text || ''),
        imageUrl: imgUrl,
        createdAt: Date.now()
      };
      mSh.appendRow(SHEETS.MESSAGES.headers.map(function (h) { return msg[h] || ''; }));
      thr = {
        id: threadId,
        userId: String(body.userId || (thr ? thr.userId : '')),
        username: String(body.username || (thr ? thr.username : 'khach')),
        fullName: String(body.fullName || (thr ? thr.fullName : 'Khách')),
        grade: String(body.grade || (thr ? thr.grade : '12')),
        plan: String(body.plan || (thr ? thr.plan : 'demo')),
        topic: String(body.topic || (thr ? thr.topic : 'Hỗ trợ')),
        status: 'open',
        unreadForAdmin: (thr ? (Number(thr.unreadForAdmin) || 0) : 0) + 1,
        unreadForUser: thr ? (Number(thr.unreadForUser) || 0) : 0,
        updatedAt: Date.now()
      };
      upsertRowById_(tSh, SHEETS.THREADS.headers, thr);
      return jsonOut_({ ok: true, message: { id: msg.id, sender: msg.sender, text: msg.text, image: msg.imageUrl || null, createdAt: msg.createdAt } });
    }

    if (action === 'getUserChat') {
      const mSh = ensureSheet_(ss, SHEETS.MESSAGES.name, SHEETS.MESSAGES.headers);
      const tSh = ensureSheet_(ss, SHEETS.THREADS.name, SHEETS.THREADS.headers);
      const threadId = String(body.threadId || '');
      const msgs = readObjects_(mSh, SHEETS.MESSAGES.headers)
        .filter(function (m) { return String(m.threadId) === threadId; })
        .map(function (m) {
          return { id: String(m.id), sender: String(m.sender), text: String(m.text || ''), image: String(m.imageUrl || '') || null, createdAt: Number(m.createdAt) || 0 };
        });
      if (body.markRead) {
        const threads = readObjects_(tSh, SHEETS.THREADS.headers);
        const thr = threads.find(function (t) { return String(t.id) === threadId; });
        if (thr && Number(thr.unreadForUser) > 0) {
          thr.unreadForUser = 0;
          upsertRowById_(tSh, SHEETS.THREADS.headers, thr);
        }
      }
      return jsonOut_({ ok: true, messages: msgs });
    }

    /* ---- ADMIN ACTIONS (Yêu cầu đúng mật khẩu Admin) ---- */
    if (!isAdminValid) {
      return jsonOut_({ ok: false, error: 'Bạn không có quyền Admin hoặc mật khẩu Admin không khớp!' });
    }

    if (action === 'adminSyncPull') {
      const uSh = ensureSheet_(ss, SHEETS.USERS.name, SHEETS.USERS.headers);
      const tSh = ensureSheet_(ss, SHEETS.THREADS.name, SHEETS.THREADS.headers);
      const mSh = ensureSheet_(ss, SHEETS.MESSAGES.name, SHEETS.MESSAGES.headers);
      const cSh = ensureSheet_(ss, SHEETS.CODES.name, SHEETS.CODES.headers);
      const dSh = ensureSheet_(ss, SHEETS.DECKS.name, SHEETS.DECKS.headers);
      const docSh = ensureSheet_(ss, SHEETS.DOCS.name, SHEETS.DOCS.headers);

      const allMsgs = readObjects_(mSh, SHEETS.MESSAGES.headers);
      const threads = readObjects_(tSh, SHEETS.THREADS.headers).map(function (t) {
        const tMsgs = allMsgs
          .filter(function (m) { return String(m.threadId) === String(t.id); })
          .map(function (m) {
            return { id: String(m.id), sender: String(m.sender), text: String(m.text || ''), image: String(m.imageUrl || '') || null, createdAt: Number(m.createdAt) || 0 };
          });
        return {
          id: String(t.id), userId: String(t.userId || '') || null, username: String(t.username || ''),
          fullName: String(t.fullName || ''), grade: String(t.grade || '12'), plan: String(t.plan || 'quiz'),
          topic: String(t.topic || 'Hỗ trợ'), status: String(t.status || 'open'),
          unreadForAdmin: Number(t.unreadForAdmin) || 0, unreadForUser: Number(t.unreadForUser) || 0,
          updatedAt: Number(t.updatedAt) || 0, messages: tMsgs
        };
      });
      return jsonOut_({
        ok: true,
        settings: publicSettings_(settingsMap),
        users: readObjects_(uSh, SHEETS.USERS.headers).map(sanitizeUserForClient_),
        licenseCodes: readObjects_(cSh, SHEETS.CODES.headers).map(function (c) {
          return { id: String(c.id), code: String(c.code), plan: c.plan === 'full' ? 'full' : 'quiz', note: String(c.note || ''), maxUses: Number(c.maxUses) || 1, usedCount: Number(c.usedCount) || 0, createdAt: Number(c.createdAt) || 0 };
        }),
        supportThreads: threads,
        customDecks: readObjects_(dSh, SHEETS.DECKS.headers).map(function (d) {
          let qs = []; try { qs = JSON.parse(d.questionsJson || '[]'); } catch (err) { qs = []; }
          return { id: String(d.id), grade: String(d.grade || '12'), subject: String(d.subject || ''), title: String(d.title || ''), description: String(d.description || ''), emoji: String(d.emoji || '📘'), timeLimitMin: Number(d.timeLimitMin) || 0, ownerId: String(d.ownerId || 'admin'), isSample: false, updatedAt: Number(d.updatedAt) || 0, questions: qs };
        }),
        uploadedDocs: readObjects_(docSh, SHEETS.DOCS.headers).map(function (doc) {
          return { id: String(doc.id), grade: String(doc.grade || '12'), subject: String(doc.subject || ''), title: String(doc.title || ''), source: String(doc.source || ''), emoji: String(doc.emoji || '📄'), isUploaded: true, content: String(doc.content || ''), createdAt: Number(doc.createdAt) || 0 };
        })
      });
    }

    if (action === 'adminUpdateUser') {
      const uSh = ensureSheet_(ss, SHEETS.USERS.name, SHEETS.USERS.headers);
      if (body.op === 'delete') {
        deleteRowById_(uSh, body.userId);
        return jsonOut_({ ok: true });
      }
      const users = readObjects_(uSh, SHEETS.USERS.headers);
      const u = users.find(function (x) { return String(x.id) === String(body.userId); });
      if (!u) return jsonOut_({ ok: false, error: 'Không tìm thấy học viên.' });
      if (body.op === 'grant') {
        const plan = body.plan === 'full' ? 'full' : 'quiz';
        if (plan === 'full' && (u.upgradeRequest === true || String(u.upgradeRequest).toUpperCase() === 'TRUE')) {
          if (u.upgradeReceiptUrl) u.receiptUrl = u.upgradeReceiptUrl;
          if (u.upgradeMemo) u.memo = u.upgradeMemo;
          if (u.upgradeTxNote) u.txNote = 'Đã nâng cấp 15k: ' + u.upgradeTxNote;
          u.paidAmount = Number(u.upgradeAmount) || Number(settingsMap.priceFullVnd) || 15000;
          u.method = 'vietqr';
        } else if (u.method === 'vietqr') {
          u.paidAmount = plan === 'full' ? (Number(settingsMap.priceFullVnd) || 15000) : (Number(settingsMap.priceQuizVnd) || 2000);
        }
        u.status = 'approved';
        u.plan = plan;
        u.upgradeRequest = false;
        u.upgradeAmount = 0; u.upgradeMemo = ''; u.upgradeTxNote = ''; u.upgradeReceiptUrl = ''; u.upgradeSubmittedAt = 0;
      } else if (body.op === 'rejectUpgrade') {
        u.upgradeRequest = false;
        u.upgradeAmount = 0; u.upgradeMemo = ''; u.upgradeTxNote = ''; u.upgradeReceiptUrl = ''; u.upgradeSubmittedAt = 0;
      } else if (body.op === 'setStatus') {
        u.status = String(body.status || 'approved');
      }
      u.updatedAt = Date.now();
      upsertRowById_(uSh, SHEETS.USERS.headers, u);
      return jsonOut_({ ok: true, user: sanitizeUserForClient_(u) });
    }

    if (action === 'adminReplyChat') {
      const tSh = ensureSheet_(ss, SHEETS.THREADS.name, SHEETS.THREADS.headers);
      const mSh = ensureSheet_(ss, SHEETS.MESSAGES.name, SHEETS.MESSAGES.headers);
      const threads = readObjects_(tSh, SHEETS.THREADS.headers);
      const thr = threads.find(function (t) { return String(t.id) === String(body.threadId); });
      if (!thr) return jsonOut_({ ok: false, error: 'Không tìm thấy hội thoại.' });
      const imgUrl = body.image ? saveDataUrlToDrive_(body.image, 'admin_chat_' + thr.id) : '';
      const msg = { id: String(body.msgId || ('msg-' + new Date().getTime())), threadId: thr.id, sender: 'admin', text: String(body.text || ''), imageUrl: imgUrl, createdAt: Date.now() };
      mSh.appendRow(SHEETS.MESSAGES.headers.map(function (h) { return msg[h] || ''; }));
      thr.unreadForAdmin = 0;
      thr.unreadForUser = (Number(thr.unreadForUser) || 0) + 1;
      thr.updatedAt = Date.now();
      upsertRowById_(tSh, SHEETS.THREADS.headers, thr);
      return jsonOut_({ ok: true, image: imgUrl || null });
    }

    if (action === 'adminResolveChat') {
      const tSh = ensureSheet_(ss, SHEETS.THREADS.name, SHEETS.THREADS.headers);
      const threads = readObjects_(tSh, SHEETS.THREADS.headers);
      const thr = threads.find(function (t) { return String(t.id) === String(body.threadId); });
      if (thr) {
        thr.status = String(body.status || 'resolved');
        thr.unreadForAdmin = 0;
        upsertRowById_(tSh, SHEETS.THREADS.headers, thr);
      }
      return jsonOut_({ ok: true });
    }

    if (action === 'adminSaveCode') {
      const cSh = ensureSheet_(ss, SHEETS.CODES.name, SHEETS.CODES.headers);
      upsertRowById_(cSh, SHEETS.CODES.headers, body.codeObj);
      return jsonOut_({ ok: true });
    }

    if (action === 'adminDeleteCode') {
      deleteRowById_(ensureSheet_(ss, SHEETS.CODES.name, SHEETS.CODES.headers), body.codeId);
      return jsonOut_({ ok: true });
    }

    if (action === 'adminSaveDeck') {
      const d = body.deck;
      const dSh = ensureSheet_(ss, SHEETS.DECKS.name, SHEETS.DECKS.headers);
      upsertRowById_(dSh, SHEETS.DECKS.headers, {
        id: d.id, grade: d.grade || '12', subject: d.subject || '', title: d.title || '',
        description: d.description || '', emoji: d.emoji || '📘',
        timeLimitMin: Number(d.timeLimitMin) || 0, ownerId: d.ownerId || 'admin',
        updatedAt: Date.now(), questionsJson: JSON.stringify(d.questions || [])
      });
      return jsonOut_({ ok: true });
    }

    if (action === 'adminDeleteDeck') {
      deleteRowById_(ensureSheet_(ss, SHEETS.DECKS.name, SHEETS.DECKS.headers), body.deckId);
      return jsonOut_({ ok: true });
    }

    if (action === 'adminSaveDoc') {
      const doc = body.doc;
      const docSh = ensureSheet_(ss, SHEETS.DOCS.name, SHEETS.DOCS.headers);
      upsertRowById_(docSh, SHEETS.DOCS.headers, {
        id: doc.id, grade: doc.grade || '12', subject: doc.subject || '',
        title: doc.title || '', source: doc.source || '', emoji: doc.emoji || '📄',
        content: String(doc.content || '').slice(0, 45000), createdAt: doc.createdAt || Date.now()
      });
      return jsonOut_({ ok: true });
    }

    if (action === 'adminDeleteDoc') {
      deleteRowById_(ensureSheet_(ss, SHEETS.DOCS.name, SHEETS.DOCS.headers), body.docId);
      return jsonOut_({ ok: true });
    }

    if (action === 'adminSaveSettings') {
      const cfg = body.settings || {};
      ['bankId', 'accountNo', 'accountName', 'priceQuizVnd', 'priceFullVnd', 'zaloContact'].forEach(function (k) {
        if (cfg[k] !== undefined) setSetting_(sSh, k, cfg[k]);
      });
      if (body.newAdminPass) {
        setSetting_(sSh, 'adminPassHash', sha256_(body.newAdminPass));
      }
      return jsonOut_({ ok: true });
    }

    if (action === 'adminPushBackup') {
      const uSh = ensureSheet_(ss, SHEETS.USERS.name, SHEETS.USERS.headers);
      const cSh = ensureSheet_(ss, SHEETS.CODES.name, SHEETS.CODES.headers);
      const dSh = ensureSheet_(ss, SHEETS.DECKS.name, SHEETS.DECKS.headers);
      const docSh = ensureSheet_(ss, SHEETS.DOCS.name, SHEETS.DOCS.headers);
      const tSh = ensureSheet_(ss, SHEETS.THREADS.name, SHEETS.THREADS.headers);
      const mSh = ensureSheet_(ss, SHEETS.MESSAGES.name, SHEETS.MESSAGES.headers);

      (body.users || []).forEach(function (u) {
        upsertRowById_(uSh, SHEETS.USERS.headers, {
          id: u.id, fullName: u.fullName || '', username: String(u.username || '').toLowerCase(),
          passwordHash: u.password ? sha256_(u.password) : '', grade: u.grade || '12',
          className: u.className || '', plan: u.plan === 'full' ? 'full' : 'quiz',
          status: u.status || 'pending', method: u.method || 'vietqr',
          paidAmount: Number(u.paidAmount) || 0, memo: u.memo || '', txNote: u.txNote || '',
          receiptUrl: u.receiptImg ? saveDataUrlToDrive_(u.receiptImg, 'bienlai_' + u.username) : '',
          paymentSubmitted: Boolean(u.paymentSubmitted), paymentSubmittedAt: Number(u.paymentSubmittedAt) || 0,
          upgradeRequest: Boolean(u.upgradeRequest), upgradeAmount: Number(u.upgradeAmount) || 0,
          upgradeMemo: u.upgradeMemo || '', upgradeTxNote: u.upgradeTxNote || '',
          upgradeReceiptUrl: u.upgradeReceiptImg ? saveDataUrlToDrive_(u.upgradeReceiptImg, 'nangcap_' + u.username) : '',
          upgradeSubmittedAt: Number(u.upgradeSubmittedAt) || 0,
          createdAt: Number(u.createdAt) || Date.now(), updatedAt: Date.now()
        });
      });
      (body.licenseCodes || []).forEach(function (c) { upsertRowById_(cSh, SHEETS.CODES.headers, c); });
      (body.customDecks || []).forEach(function (d) {
        upsertRowById_(dSh, SHEETS.DECKS.headers, {
          id: d.id, grade: d.grade || '12', subject: d.subject || '', title: d.title || '',
          description: d.description || '', emoji: d.emoji || '📘',
          timeLimitMin: Number(d.timeLimitMin) || 0, ownerId: d.ownerId || 'admin',
          updatedAt: Date.now(), questionsJson: JSON.stringify(d.questions || [])
        });
      });
      (body.uploadedDocs || []).forEach(function (doc) {
        upsertRowById_(docSh, SHEETS.DOCS.headers, {
          id: doc.id, grade: doc.grade || '12', subject: doc.subject || '', title: doc.title || '',
          source: doc.source || '', emoji: doc.emoji || '📄',
          content: String(doc.content || '').slice(0, 45000), createdAt: doc.createdAt || Date.now()
        });
      });
      const existingMsgIds = {};
      readObjects_(mSh, SHEETS.MESSAGES.headers).forEach(function (m) { existingMsgIds[String(m.id)] = true; });
      (body.supportThreads || []).forEach(function (t) {
        upsertRowById_(tSh, SHEETS.THREADS.headers, {
          id: t.id, userId: t.userId || '', username: t.username || '', fullName: t.fullName || '',
          grade: t.grade || '12', plan: t.plan || 'quiz', topic: t.topic || 'Hỗ trợ',
          status: t.status || 'open', unreadForAdmin: Number(t.unreadForAdmin) || 0,
          unreadForUser: Number(t.unreadForUser) || 0, updatedAt: Number(t.updatedAt) || Date.now()
        });
        (t.messages || []).forEach(function (m) {
          if (existingMsgIds[String(m.id)]) return;
          mSh.appendRow(SHEETS.MESSAGES.headers.map(function (h) {
            if (h === 'threadId') return t.id;
            if (h === 'imageUrl') return m.image ? saveDataUrlToDrive_(m.image, 'chat_' + t.id) : '';
            return m[h] || '';
          }));
        });
      });
      return jsonOut_({ ok: true, message: 'Đã đẩy toàn bộ dữ liệu lên Google Sheets thành công!' });
    }

    return jsonOut_({ ok: false, error: 'Hành động không hợp lệ: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}
