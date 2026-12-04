// Tempel di Spreadsheet: Ekstensi > Apps Script
const API_KEY = 'ISI_apiKey_FIREBASE';
const EMAIL_GURU = 'ISI_email_guru@contoh.com';

const HEADER = {
  Siswa:   ['ID', 'Kelas', 'Absen', 'Nama'],
  Ulangan: ['ID', 'Kelas', 'Absen', 'Nama', 'Bab', 'Jawaban', 'Nilai', 'Waktu'],
  Latihan: ['ID', 'Kelas', 'Absen', 'Nama', 'Bab', 'Percobaan', 'Hasil terakhir', 'Waktu']
};

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse(e.postData.contents);
    cekGuru_(body.idToken);
    lock.waitLock(20000);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    Object.keys(HEADER).forEach(function (nama) {
      simpan_(ss, nama, (body.sheets && body.sheets[nama]) || []);
    });
    return jawab_({ ok: true });
  } catch (err) {
    return jawab_({ ok: false, error: String(err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

// Hanya akun guru yang sedang login di Firebase yang boleh menulis
function cekGuru_(idToken) {
  const res = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, {
    method: 'post', contentType: 'application/json',
    payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true
  });
  const user = (JSON.parse(res.getContentText()).users || [])[0];
  if (!user || String(user.email).toLowerCase() !== EMAIL_GURU.toLowerCase()) throw new Error('Akses ditolak');
}

// Baris dengan ID sama diperbarui, ID baru ditambahkan, baris lama tidak dihapus
function simpan_(ss, nama, rows) {
  const header = HEADER[nama];
  const sh = ss.getSheetByName(nama) || ss.insertSheet(nama);
  const lama = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, header.length).getValues() : [];
  const posisi = {};
  lama.forEach(function (r, i) { posisi[r[0]] = i; });
  rows.forEach(function (r) {
    const baris = header.map(function (_, i) { return r[i] === undefined ? '' : r[i]; });
    if (posisi[baris[0]] === undefined) { posisi[baris[0]] = lama.length; lama.push(baris); }
    else lama[posisi[baris[0]]] = baris;
  });
  sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  sh.setFrozenRows(1);
  if (lama.length) {
    // cegah teks diperlakukan sebagai rumus
    const aman = lama.map(function (r) {
      return r.map(function (v) { return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v; });
    });
    sh.getRange(2, 1, aman.length, header.length).setValues(aman);
  }
}

function jawab_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
