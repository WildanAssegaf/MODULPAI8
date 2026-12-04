# Panduan pemasangan LMS PAI Kelas 8

File: `index.html`, `materi.js`, `app.js` (taruh satu folder), `database.rules.json`, `Code.gs`.

Tanpa pengaturan apa pun, buka `index.html` untuk mode demo (data hanya di browser itu).

## 1. Firebase
1. Buka console.firebase.google.com, buat proyek.
2. Authentication > Sign-in method: aktifkan **Email/Password** dan **Anonymous**.
3. Authentication > Users > Add user: buat akun guru. Salin **User UID**-nya.
4. Realtime Database > Create database (pilih Singapore, mode locked).
5. Tab Rules: ganti semua isinya dengan isi `database.rules.json`, lalu Publish.
6. Tab Data: tambah node `guru`, di dalamnya anak dengan nama = UID guru, nilai = `true` (tipe boolean, bukan teks).
7. Project settings > Your apps > Web: salin config ke `FIREBASE_CONFIG` di `index.html`. Pastikan `databaseURL` terisi.

## 2. Spreadsheet (cadangan)
1. Buat Google Spreadsheet, Ekstensi > Apps Script, tempel isi `Code.gs`.
2. Isi `API_KEY` (apiKey Firebase) dan `EMAIL_GURU`.
3. Deploy > New deployment > Web app. Execute as: **Me**. Who has access: **Anyone**. Beri izin.
4. Salin URL `/exec` ke `APPSCRIPT_URL` di `index.html`.
Setiap mengubah `Code.gs`: Deploy > Manage deployments > Edit > New version.

## 3. Online-kan
Unggah `index.html`, `materi.js`, `app.js` ke Firebase Hosting, Netlify, atau GitHub Pages.
Jika bukan Firebase Hosting, tambahkan domainnya di Authentication > Settings > Authorized domains.

## 4. Pakai pertama kali
1. Laman Guru > masuk.
2. Data siswa: tambah satu per satu atau tempel banyak (`kelas;absen;nama`).
3. Kunci & Spreadsheet: pilih kunci jawaban ulangan, Simpan.

Kunci yang disarankan (guru sebaiknya memeriksa soal dan kunci sebelum dipakai):

| Bab | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|-----|---|---|---|---|---|---|---|---|---|
| Kunci | C | C | B | C | B | C | B | B | C |

Jangan unggah file panduan ini ke hosting, karena berisi kunci.

## Perlu diketahui
- Siswa masuk dengan kelas + absen + nama. Huruf besar/kecil, spasi, dan tanda baca diabaikan, ejaan harus sama.
- Tidak ada kata sandi siswa: teman yang tahu nama dan absen bisa masuk atas namanya. Tanda "2 perangkat/tab" di status online membantu mendeteksi.
- Kunci ulangan baru bisa dibaca siswa setelah ia mengirim jawaban bab itu. Ia masih bisa memberi tahu temannya.
- Kunci latihan ada di `materi.js`, jadi bisa dilihat siswa yang paham teknis.
- Cadangan Spreadsheet berjalan dari laman guru (tombol atau otomatis saat laman terbuka).
- Mengubah nama/absen siswa: hapus lalu tambah lagi (nilai ikut terhapus; cadangkan dulu).
- Ayat di halaman Materi dimuat dari api.alquran.cloud (perlu internet saat pertama dibuka, lalu tersimpan di browser). Cocokkan teks dan terjemahan dengan mushaf atau quran.kemenag.go.id sebelum dipakai.
