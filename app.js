(() => {
"use strict";
const DEMO = !FIREBASE_CONFIG.apiKey;
const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const HURUF = ["A","B","C","D","E"];
const XP = { MATERI: 50, LATIHAN: 0, ULANGAN: 100 };
const KKM = 75;
const MAX_REMIDI = 3;
const MAX_KELUAR_TAB = 3;

const LABEL_TIPE = {
  pg: "Pilihan Ganda",
  pgk: "Pilihan Ganda Kompleks (Pilih >1)",
  bs: "Benar / Salah",
  sts: "Setuju / Tidak Setuju"
};

const getDaftarBab = () => {
  if (typeof BAB !== "undefined" && Array.isArray(BAB)) return BAB;
  if (typeof MATERI !== "undefined" && Array.isArray(MATERI)) return MATERI;
  return [];
};

const waktu = t => t ? new Date(t).toLocaleString("id-ID",{dateStyle:"medium",timeStyle:"short"}) : "-";
const waktuJadwal = iso => {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleString("id-ID", {dateStyle:"medium", timeStyle:"short"});
};
const kelasNorm = k => String(k).toUpperCase().replace(/[^0-9A-Z]/g,"");
const kunciMasuk = (kelas, absen, nama) =>
  `${kelasNorm(kelas)}_${Number(absen)}_${String(nama).toLowerCase().replace(/[^\p{L}\p{N}]/gu,"")}`;

function snack(msg){
  const s = $("#snack");
  if (!s) return;
  s.textContent = msg;
  s.classList.add("show");
  clearTimeout(snack.t);
  snack.t = setTimeout(() => s.classList.remove("show"), 4000);
}

/* ---------- Penyimpanan: Firebase, atau demo ---------- */
function demoStore(){
  const KEY = "lmspai-demo", subs = new Set();
  let mem = {};
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return mem; } };
  const save = d => { mem = d; try { localStorage.setItem(KEY, JSON.stringify(d)); } catch {} emit(); };
  const read = p => p.split("/").reduce((o,k) => o?.[k], load()) ?? null;
  const put = (d, p, v) => {
    const ks = p.split("/"), last = ks.pop();
    const o = ks.reduce((o,k) => (o[k] ??= {}), d);
    if (v === null) delete o[last]; else o[last] = v;
  };
  const emit = () => subs.forEach(s => s.cb(read(s.path)));
  addEventListener("storage", emit);
  let online = null;
  const tab = Math.random().toString(36).slice(2);
  addEventListener("pagehide", () => online && api.offline());
  const sesi = v => { try { v ? sessionStorage.setItem(KEY, JSON.stringify(v)) : sessionStorage.removeItem(KEY); } catch {} };
  const api = {
    now: () => Date.now(),
    newId: () => "s" + Date.now().toString(36) + Math.random().toString(36).slice(2,6),
    get: async p => read(p),
    update: async obj => { const d = load(); for (const p in obj) put(d, p, obj[p]); save(d); },
    watch: (path, cb) => { const s = {path, cb}; subs.add(s); cb(read(path)); return () => subs.delete(s); },
    restore: async () => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; } },
    loginSiswa: async key => { const id = read("daftar/" + key); if (id) sesi({role:"siswa", id}); return id; },
    loginGuru: async () => sesi({role:"guru"}),
    logout: async () => sesi(null),
    online: id => { online = id; api.update({[`presence/${id}/${tab}`]: true}); },
    offline: async () => { if (!online) return; const id = online; online = null;
      await api.update({[`presence/${id}/${tab}`]: null, [`lastSeen/${id}`]: Date.now()}); },
    idToken: async () => ""
  };
  return api;
}

async function firebaseStore(){
  for (const m of ["app","auth","database"]) await new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = `https://www.gstatic.com/firebasejs/10.12.2/firebase-${m}-compat.js`;
    s.onload = ok; s.onerror = () => no(new Error("SDK Firebase gagal dimuat. Periksa internet."));
    document.head.appendChild(s);
  });
  firebase.initializeApp(FIREBASE_CONFIG);
  const auth = firebase.auth(), db = firebase.database();
  await auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
  const get = async p => (await db.ref(p).get()).val();
  let conn = null, off = null, onlineId = null;
  return {
    now: () => firebase.database.ServerValue.TIMESTAMP,
    newId: () => db.ref("siswa").push().key,
    get,
    update: obj => db.ref().update(obj),
    watch: (path, cb) => {
      const r = db.ref(path);
      const f = r.on("value", s => cb(s.val()), () => snack("Akses data ditolak. Periksa Rules Firebase."));
      return () => r.off("value", f);
    },
    restore: async () => {
      const u = await new Promise(ok => { const stop = auth.onAuthStateChanged(u => { stop(); ok(u); }); });
      if (!u) return null;
      if (!u.isAnonymous) return (await get("guru/" + u.uid)) ? {role:"guru"} : null;
      const key = await get("sesi/" + u.uid);
      const id = key && await get("daftar/" + key);
      return id ? {role:"siswa", id} : null;
    },
    loginSiswa: async key => {
      if (!auth.currentUser?.isAnonymous) await auth.signInAnonymously();
      const id = await get("daftar/" + key);
      if (id) await db.ref("sesi/" + auth.currentUser.uid).set(key);
      return id;
    },
    loginGuru: async (email, pass) => {
      const {user} = await auth.signInWithEmailAndPassword(email, pass);
      if (!(await get("guru/" + user.uid))) { await auth.signOut(); throw new Error("Akun ini belum terdaftar sebagai guru."); }
    },
    logout: () => auth.signOut(),
    online: id => {
      onlineId = id;
      const c = db.ref(".info/connected");
      off = c.on("value", async s => {
        if (!s.val()) return;
        conn = db.ref("presence/" + id).push();
        await conn.onDisconnect().remove();
        await db.ref("lastSeen/" + id).onDisconnect().set(firebase.database.ServerValue.TIMESTAMP);
        await conn.set(true);
      });
    },
    offline: async () => {
      if (!onlineId) return;
      db.ref(".info/connected").off("value", off);
      if (conn) { await conn.onDisconnect().cancel(); await conn.remove(); }
      await db.ref("lastSeen/" + onlineId).onDisconnect().cancel();
      await db.ref("lastSeen/" + onlineId).set(firebase.database.ServerValue.TIMESTAMP);
      conn = onlineId = null;
    },
    idToken: () => auth.currentUser.getIdToken()
  };
}

/* ---------- Keadaan aplikasi ---------- */
let store, user = null, subs = [], parallax = [];
let data = {siswa:{}, nilai:{}, latihan:{}, materi:{}, presence:{}, lastSeen:{}, kunci:{}, aturanMateri:{}, pelanggaran:{}, klasemen:{}};
let kunciSiswaCache = {};
let guruTab = "pantau", filterKelas = "", csvSep = ";", autoBackup = false, backupTimer, backupInfo = "";
let wakeLockSentinel = null, isAlertOpen = false, lastTabViolationAt = 0, lastLockSnapshot = "";

// State pengerjaan Ulangan Harian (40 soal per bab)
let draftUlangan = {}; // { b1: { 0: 1, 16: [0,2,3], ... } }
let idxUlangan = {};   // { b1: 0 }

// State Generator Latihan Soal Acak berbasis materi.js
let latihanConfig = {
  jumlah: 10,
  babIds: null,   // null = belum diinisialisasi; [] = sengaja dikosongkan user
  tipe: "semua"   // "semua" | "pg" | "pgk" | "bs" | "sts"
};
let latihanSession = {
  soal: [],
  jawaban: {},
  dicek: {},
  idx: 0,
  selesaiSemua: false
};

const ICON = {
  beranda:'<path d="M3 11l9-8 9 8M5 10v10h14V10"/>',
  materi:'<path d="M12 6c-2-2-5-2-9-1v14c4-1 7-1 9 1 2-2 5-2 9-1V5c-4-1-7-1-9 1zm0 0v14"/>',
  ulangan:'<path d="M9 4h6v3H9zM9 5H5v16h14V5h-4M8 13l3 3 5-6"/>',
  latihan:'<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>',
  guru:'<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 5-6 8-6s7 1 8 6"/>'
};
const MENU = [["beranda","Dashboard"],["materi","Materi"],["ulangan","Ulangan Harian"],["latihan","Latihan Soal"],["guru","Laman Guru"]];

/* ---------- Utilitas Pengacakan & Generator Latihan Soal Berbasis materi.js ---------- */
function acakArray(arr){
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function susunOpsiAcak(opsiList, jumlahBenar = 1){
  const indexed = opsiList.map((teks, i) => ({ teks, benar: i < jumlahBenar }));
  const acak = acakArray(indexed);
  const o = acak.map(x => x.teks);
  if (jumlahBenar === 1) {
    return { o, k: acak.findIndex(x => x.benar) };
  }
  const k = acak.map((x, i) => x.benar ? i : -1).filter(i => i !== -1);
  return { o, k };
}

function bersihkanSubJudul(s){
  return String(s || "").replace(/^\d+\.\s*/, "").trim();
}

function ambilSemuaPoinBab(b){
  const hasil = [];
  if (!b || !Array.isArray(b.isi)) return hasil;
  b.isi.forEach((entry, idx) => {
    let sub = `Pokok Bahasan ${idx + 1}`;
    let isi = entry;
    if (Array.isArray(entry)) {
      sub = bersihkanSubJudul(entry[0] || sub);
      isi = entry[1];
    }
    const list = Array.isArray(isi) ? isi : [isi];
    list.forEach(teks => {
      if (teks !== undefined && teks !== null && String(teks).trim()) {
        hasil.push({ sub, teks: String(teks).trim() });
      }
    });
  });
  return hasil;
}

function generateLatihanDariMateri(selectedBabIds, jumlahDiminta, filterTipe = "semua"){
  const semuaBab = getDaftarBab();
  if (!semuaBab.length) return [];

  const targetBab = semuaBab.filter(b => selectedBabIds.includes(b.id));
  const sumberBab = targetBab.length ? targetBab : semuaBab;
  const jumlah = Math.max(1, Math.min(100, Number(jumlahDiminta) || 10));

  const fallbackDistraktor = [
    "Mengutamakan kepentingan pribadi tanpa memedulikan aturan syariat dan hak sesama manusia",
    "Menolak mempelajari ilmu pengetahuan modern karena dianggap bertentangan dengan ajaran agama",
    "Memaksakan pendapat kelompok sendiri kepada orang lain tanpa musyawarah maupun tabayyun",
    "Menunda pelaksanaan kewajiban amanah hingga batas waktu berakhir tanpa alasan yang sah"
  ];

  const kandidat = [];

  sumberBab.forEach(b => {
    const noBab = semuaBab.findIndex(x => x.id === b.id) + 1;
    const babTag = `Bab ${noBab}`;
    const poinBab = ambilSemuaPoinBab(b);
    const babLain = semuaBab.filter(x => x.id !== b.id);
    const poinLain = babLain.flatMap(x => ambilSemuaPoinBab(x).map(p => ({ ...p, babJudul: x.judul })));

    // 1. PG: Analisis Konsep Utama Sub-Materi
    poinBab.forEach((p, idxP) => {
      const salahPool = acakArray(poinLain.map(x => x.teks).filter(t => t !== p.teks));
      const distraktor = [...salahPool.slice(0, 3), ...fallbackDistraktor].slice(0, 3);
      const { o, k } = susunOpsiAcak([p.teks, ...distraktor], 1);
      const pembuka = [
        `Pada kajian ${babTag} (${b.judul}) khususnya bagian "${p.sub}", pernyataan yang paling tepat sesuai isi materi adalah...`,
        `Perhatikan topik "${p.sub}" dalam ${babTag}. Konsep utama yang harus dipahami dan diamalkan oleh pelajar muslim adalah...`,
        `Berdasarkan uraian materi "${p.sub}" pada ${babTag} (${b.judul}), kesimpulan yang benar adalah...`
      ][idxP % 3];

      kandidat.push({
        babId: b.id,
        babLabel: `${babTag}: ${b.judul}`,
        tipe: "pg",
        level: idxP % 2 === 0 ? "Middle" : "Hard",
        q: pembuka,
        o,
        k,
        pembahasan: `Berdasarkan materi ${babTag} (${b.judul}) bagian "${p.sub}": ${p.teks}`
      });
    });

    // 2. PG: Identifikasi Sub-Pokok Bahasan dari Uraian Materi
    poinBab.forEach((p, idxP) => {
      const subBenar = `${p.sub} (${babTag})`;
      const subLainPool = acakArray(
        babLain.flatMap(x => {
          const n = semuaBab.findIndex(y => y.id === x.id) + 1;
          return (x.isi || []).map(entry => {
            const judulSub = Array.isArray(entry) ? entry[0] : "Pokok Materi";
            return `${bersihkanSubJudul(judulSub)} (Bab ${n})`;
          });
        }).filter(s => s !== subBenar)
      );
      const distraktor = [
        ...subLainPool.slice(0, 3),
        "Sejarah Perdagangan Jalur Sutra Kuno",
        "Tata Cara Ibadah Haji dan Umrah",
        "Ketentuan Pembagian Harta Warisan"
      ].slice(0, 3);
      const { o, k } = susunOpsiAcak([subBenar, ...distraktor], 1);

      kandidat.push({
        babId: b.id,
        babLabel: `${babTag}: ${b.judul}`,
        tipe: "pg",
        level: idxP % 2 === 1 ? "Middle" : "Hard",
        q: `Cermati kutipan inti materi berikut:\n"${p.teks}"\n\nGagasan pokok tersebut dibahas secara khusus pada sub-materi...`,
        o,
        k,
        pembahasan: `Pernyataan tersebut merupakan inti pembahasan pada ${subBenar}.`
      });
    });

    // 3. PG: Keterkaitan Dalil Al-Qur'an dengan Ringkasan Bab
    (b.ayat || []).forEach(ay => {
      const ref = Array.isArray(ay) ? ay[0] : String(ay);
      const surah = Array.isArray(ay) ? (ay[1] || "Al-Qur'an") : "Al-Qur'an";
      const ringkasLain = acakArray(babLain.map(x => x.ringkas).filter(r => r && r !== b.ringkas));
      const distraktor = [...ringkasLain.slice(0, 3), ...fallbackDistraktor].slice(0, 3);

      if (b.ringkas) {
        const { o, k } = susunOpsiAcak([b.ringkas, ...distraktor], 1);
        kandidat.push({
          babId: b.id,
          babLabel: `${babTag}: ${b.judul}`,
          tipe: "pg",
          level: "Hard",
          q: `Dalam ${babTag} (${b.judul}), Q.S. ${surah}/${ref} dijadikan sebagai salah satu landasan utama. Fokus kajian yang selaras dengan dalil tersebut adalah...`,
          o,
          k,
          pembahasan: `Q.S. ${surah}/${ref} merupakan dalil utama pada ${babTag} yang membahas: ${b.ringkas}`
        });
      }

      // 4. PG: Identifikasi Ayat Rujukan dari Fokus Kajian
      const ayatLain = acakArray(
        babLain.flatMap(x => (x.ayat || []).map(a => {
          const r = Array.isArray(a) ? a[0] : String(a);
          const s = Array.isArray(a) ? (a[1] || "Al-Qur'an") : "Al-Qur'an";
          return `Q.S. ${s}/${r}`;
        })).filter(a => a !== `Q.S. ${surah}/${ref}`)
      );
      const distAyat = [...new Set(ayatLain)].slice(0, 3);
      while (distAyat.length < 3) distAyat.push(`Q.S. al-Fatihah/${distAyat.length + 1}`);
      const opsiAyat = susunOpsiAcak([`Q.S. ${surah}/${ref}`, ...distAyat], 1);

      kandidat.push({
        babId: b.id,
        babLabel: `${babTag}: ${b.judul}`,
        tipe: "pg",
        level: "Middle",
        q: `Perhatikan ruang lingkup materi berikut:\n"${b.ringkas || b.judul}"\n\nSalah satu ayat Al-Qur'an yang menjadi rujukan utama dalam materi tersebut adalah...`,
        o: opsiAyat.o,
        k: opsiAyat.k,
        pembahasan: `Q.S. ${surah}/${ref} adalah ayat rujukan yang dipelajari pada ${babTag} (${b.judul}).`
      });
    });

    // 5. PGK (Pilihan Ganda Kompleks): Memilih beberapa prinsip benar dari Bab ini
    if (poinBab.length >= 2) {
      const acakBenar = acakArray(poinBab);
      const jmlBenar = Math.min(3, acakBenar.length);
      const benarList = acakBenar.slice(0, jmlBenar).map(x => x.teks);
      const salahList = acakArray(poinLain.map(x => x.teks)).slice(0, 5 - jmlBenar);
      while (salahList.length < 5 - jmlBenar) {
        salahList.push(fallbackDistraktor[salahList.length % fallbackDistraktor.length]);
      }
      const { o, k } = susunOpsiAcak([...benarList, ...salahList], jmlBenar);

      kandidat.push({
        babId: b.id,
        babLabel: `${babTag}: ${b.judul}`,
        tipe: "pgk",
        level: "Hard",
        q: `Telaah kembali pokok-pokok materi pada ${babTag} tentang "${b.judul}"! Pilihlah DUA atau LEBIH pernyataan di bawah ini yang merupakan kandungan ajaran yang tepat pada bab tersebut:`,
        o,
        k,
        pembahasan: `Pernyataan yang benar berasal dari materi ${babTag} (${b.judul}), sedangkan opsi lainnya berasal dari pembahasan bab berbeda.`
      });
    }

    // 6. BS (Benar / Salah) berbasis fakta materi
    poinBab.forEach((p, idxP) => {
      const buatBenar = idxP % 2 === 0;
      if (buatBenar) {
        kandidat.push({
          babId: b.id,
          babLabel: `${babTag}: ${b.judul}`,
          tipe: "bs",
          level: "Middle",
          q: `Tentukan apakah pernyataan berikut BENAR atau SALAH sesuai materi ${babTag}:\n\n"Dalam pembahasan '${p.sub}', dijelaskan bahwa ${p.teks.charAt(0).toLowerCase() + p.teks.slice(1)}"`,
          o: ["Benar", "Salah"],
          k: 0,
          pembahasan: `BENAR. Pernyataan tersebut sesuai dengan isi materi ${babTag} (${b.judul}) pada bagian "${p.sub}".`
        });
      } else {
        const sampelSalah = acakArray(poinLain)[0];
        const teksSalah = sampelSalah ? sampelSalah.teks : fallbackDistraktor[0];
        kandidat.push({
          babId: b.id,
          babLabel: `${babTag}: ${b.judul}`,
          tipe: "bs",
          level: "Hard",
          q: `Tentukan apakah pernyataan berikut BENAR atau SALAH sesuai materi ${babTag}:\n\n"Fokus utama pembahasan '${p.sub}' pada ${babTag} (${b.judul}) adalah: ${teksSalah}"`,
          o: ["Benar", "Salah"],
          k: 1,
          pembahasan: `SALAH. Pernyataan tersebut bukan pembahasan "${p.sub}" pada ${babTag}, melainkan bagian dari ${sampelSalah?.babJudul || "bab lain"}.`
        });
      }
    });

    // 7. STS (Setuju / Tidak Setuju) berbasis sikap & penerapan materi
    poinBab.forEach((p, idxP) => {
      const positif = idxP % 2 === 1;
      if (positif) {
        kandidat.push({
          babId: b.id,
          babLabel: `${babTag}: ${b.judul}`,
          tipe: "sts",
          level: "Middle",
          q: `Cermati pernyataan sikap berikut:\n\n"Sebagai pengamalan materi ${babTag} (${p.sub}), seorang pelajar muslim berupaya menerapkan prinsip bahwa ${p.teks.charAt(0).toLowerCase() + p.teks.slice(1)}"\n\nApakah kamu SETUJU atau TIDAK SETUJU dengan sikap tersebut?`,
          o: ["Setuju", "Tidak Setuju"],
          k: 0,
          pembahasan: `SETUJU. Sikap tersebut selaras dengan nilai dan tujuan pembelajaran pada ${babTag} (${b.judul}).`
        });
      } else {
        kandidat.push({
          babId: b.id,
          babLabel: `${babTag}: ${b.judul}`,
          tipe: "sts",
          level: "Hard",
          q: `Cermati pandangan berikut:\n\n"Seorang siswa berpendapat bahwa nilai pada ${babTag} (${p.sub}) — yaitu bahwa ${p.teks.charAt(0).toLowerCase() + p.teks.slice(1)} — tidak relevan lagi diterapkan oleh pelajar masa kini."\n\nApakah kamu SETUJU atau TIDAK SETUJU dengan pandangan tersebut?`,
          o: ["Setuju", "Tidak Setuju"],
          k: 1,
          pembahasan: `TIDAK SETUJU. Nilai-nilai Islam dalam ${babTag} (${b.judul}) tetap relevan dan menjadi pedoman karakter pelajar muslim sepanjang masa.`
        });
      }
    });
  });

  const poolTerfilter = filterTipe === "semua"
    ? kandidat
    : kandidat.filter(item => item.tipe === filterTipe);

  const poolAktif = poolTerfilter.length ? poolTerfilter : kandidat;
  if (!poolAktif.length) return [];

  let hasilAcak = acakArray(poolAktif);

  while (hasilAcak.length < jumlah) {
    const tambahan = acakArray(poolAktif).map(item => {
      if (item.tipe === "pg" || item.tipe === "pgk") {
        const jmlB = Array.isArray(item.k) ? item.k.length : 1;
        const benarSet = new Set(Array.isArray(item.k) ? item.k : [item.k]);
        const opsiTerurut = [
          ...item.o.filter((_, idx) => benarSet.has(idx)),
          ...item.o.filter((_, idx) => !benarSet.has(idx))
        ];
        const re = susunOpsiAcak(opsiTerurut, jmlB);
        return { ...item, o: re.o, k: re.k };
      }
      return { ...item };
    });
    hasilAcak = hasilAcak.concat(tambahan);
  }

  return hasilAcak.slice(0, jumlah);
}

function pastikanSesiLatihan(){
  const semuaBab = getDaftarBab();
  const semuaIds = semuaBab.map(b => b.id);
  if (latihanConfig.babIds === null) {
    latihanConfig.babIds = semuaIds;
  } else {
    latihanConfig.babIds = latihanConfig.babIds.filter(id => semuaIds.includes(id));
  }
  if (!latihanSession.soal.length && semuaIds.length) {
    const babAktif = latihanConfig.babIds.length ? latihanConfig.babIds : semuaIds;
    latihanSession = {
      soal: generateLatihanDariMateri(babAktif, latihanConfig.jumlah, latihanConfig.tipe),
      jawaban: {},
      dicek: {},
      idx: 0,
      selesaiSemua: false
    };
  }
}

/* ---------- Logika Penilaian Multi-Tipe Soal (PG, PGK, BS, STS) ---------- */
function cekJawabanItem(item, ans){
  if (ans === undefined || ans === null) return false;
  if (item.tipe === "pgk") {
    if (!Array.isArray(ans) || !Array.isArray(item.k)) return false;
    if (ans.length !== item.k.length) return false;
    const a = [...ans].map(Number).sort((x,y) => x - y);
    const k = [...item.k].map(Number).sort((x,y) => x - y);
    return a.every((v, idx) => v === k[idx]);
  }
  return Number(ans) === Number(item.k);
}

function hitungSkorBankSoal(babObj, jawabanMap){
  const daftar = babObj.soal || [];
  if (!daftar.length) return { benar: 0, total: 0, skor: 0 };
  let benar = 0;
  daftar.forEach((item, idx) => {
    if (cekJawabanItem(item, jawabanMap?.[idx])) benar++;
  });
  const skor = Math.round((benar / daftar.length) * 100);
  return { benar, total: daftar.length, skor };
}

/* ---------- Logika Kunci Materi, Jadwal Bab, & Pelanggaran Tab ---------- */
function isSiswaTerkunciPelanggaran(sid){
  return !!data.pelanggaran[sid]?.terkunci;
}

function cekStatusBab(babId){
  const atr = data.aturanMateri?.[babId] || {};
  const status = atr.status || "auto";
  const now = Date.now();

  if (status === "kunci") {
    return { terkunci: true, alasan: "Materi & ujian bab ini sedang dikunci oleh Guru.", badge: "🔒 Dikunci Guru" };
  }
  if (status === "buka") {
    return { terkunci: false, alasan: "", badge: "🟢 Terbuka" };
  }
  if (atr.bukaMulai) {
    const tBuka = new Date(atr.bukaMulai).getTime();
    if (!isNaN(tBuka) && now < tBuka) {
      return {
        terkunci: true,
        alasan: `Bab ini dijadwalkan dibuka pada ${waktuJadwal(atr.bukaMulai)}.`,
        badge: `🕒 Buka ${waktuJadwal(atr.bukaMulai)}`
      };
    }
  }
  if (atr.kunciMulai) {
    const tKunci = new Date(atr.kunciMulai).getTime();
    if (!isNaN(tKunci) && now >= tKunci) {
      return {
        terkunci: true,
        alasan: `Waktu akses bab ini telah ditutup pada ${waktuJadwal(atr.kunciMulai)}.`,
        badge: `🔒 Ditutup ${waktuJadwal(atr.kunciMulai)}`
      };
    }
  }
  const infoTutup = atr.kunciMulai ? `🕒 Tutup ${waktuJadwal(atr.kunciMulai)}` : "🟢 Terbuka";
  return { terkunci: false, alasan: "", badge: infoTutup };
}

function evaluasiUlanganBab(sid, babId, kunciDict){
  const h = data.nilai[sid]?.[babId];
  if (!h) return { ada: false, percobaan: 0, remidiKe: 0, sisaRemidi: MAX_REMIDI, skor: null, lulus: false, bisaRemidi: false, selesaiFinal: false };
  const percobaan = Number(h.percobaan || 1);
  const remidiKe = Math.max(0, percobaan - 1);
  const sisaRemidi = Math.max(0, MAX_REMIDI - remidiKe);

  let skor = null;
  if (typeof h.skor === "number") {
    skor = h.skor;
  } else {
    const k = kunciDict[babId];
    if (k !== undefined && k !== null) skor = h.jawaban === k ? 100 : 0;
  }

  if (skor === null) {
    return { ada: true, percobaan, remidiKe, sisaRemidi, skor: null, lulus: false, bisaRemidi: false, selesaiFinal: false };
  }
  const lulus = skor >= KKM;
  const bisaRemidi = !lulus && remidiKe < MAX_REMIDI;
  const selesaiFinal = lulus || !bisaRemidi;
  return { ada: true, percobaan, remidiKe, sisaRemidi, skor, lulus, bisaRemidi, selesaiFinal };
}

/* ---------- Perhitungan XP & Skor Podium (40% XP + 60% Nilai UH) ---------- */
function hitungXP(sid){
  const semuaBab = getDaftarBab();
  const mObj = data.materi[sid] || {};
  const lObj = data.latihan[sid] || {};
  const nObj = data.nilai[sid] || {};
  const jmlMateri = semuaBab.filter(b => mObj[b.id]?.selesai).length;
  const jmlLatihan = semuaBab.filter(b => lObj[b.id]?.benar).length;
  const jmlUlangan = semuaBab.filter(b => nObj[b.id] !== undefined).length;

  const xpMateri = jmlMateri * XP.MATERI;
  const xpUlangan = jmlUlangan * XP.ULANGAN;
  const total = xpMateri + xpUlangan;
  const maxXP = Math.max(1, semuaBab.length) * (XP.MATERI + XP.ULANGAN);
  const level = Math.floor(total / 150) + 1;
  const sisaLevel = total % 150;
  return { total, maxXP, level, sisaLevel, jmlMateri, jmlLatihan, jmlUlangan, xpMateri, xpUlangan };
}

function hitungDataKlasemen(sid, kunciDict){
  const semuaBab = getDaftarBab();
  const s = data.siswa[sid] || {};
  const xpObj = hitungXP(sid);
  let sumUH = 0, cntUH = 0;
  for (const b of semuaBab) {
    const ev = evaluasiUlanganBab(sid, b.id, kunciDict);
    if (ev.ada && ev.skor !== null) {
      sumUH += ev.skor;
      cntUH++;
    }
  }
  const rataUH = cntUH ? Math.round((sumUH / cntUH) * 10) / 10 : 0;
  const persenXP = Math.min(100, (xpObj.total / xpObj.maxXP) * 100);
  const skor = Math.round(((0.4 * persenXP) + (0.6 * rataUH)) * 10) / 10;
  return {
    nama: s.nama || "Siswa",
    kelas: s.kelas || "-",
    absen: Number(s.absen || 0),
    xp: xpObj.total,
    rataUH,
    skor
  };
}

async function sinkronKlasemenSiswa(){
  if (user?.role !== "siswa" || !data.siswa[user.id]?.nama) return;
  const baru = hitungDataKlasemen(user.id, kunciSiswaCache);
  const lama = data.klasemen[user.id] || {};
  if (lama.xp !== baru.xp || lama.rataUH !== baru.rataUH || lama.skor !== baru.skor || lama.nama !== baru.nama || lama.kelas !== baru.kelas) {
    try { await store.update({ [`klasemen/${user.id}`]: baru }); } catch {}
  }
}

async function sinkronSemuaKlasemenGuru(){
  if (user?.role !== "guru") return;
  const upd = {};
  for (const id of Object.keys(data.siswa)) {
    if (!data.siswa[id]) continue;
    const baru = hitungDataKlasemen(id, data.kunci);
    const lama = data.klasemen[id] || {};
    if (lama.xp !== baru.xp || lama.rataUH !== baru.rataUH || lama.skor !== baru.skor || lama.nama !== baru.nama || lama.kelas !== baru.kelas) {
      upd[`klasemen/${id}`] = baru;
    }
  }
  if (Object.keys(upd).length) {
    try { await store.update(upd); } catch {}
  }
}

function listen(){
  subs.forEach(f => f()); subs = [];
  data = {siswa:{}, nilai:{}, latihan:{}, materi:{}, presence:{}, lastSeen:{}, kunci:{}, aturanMateri:{}, pelanggaran:{}, klasemen:{}};
  kunciSiswaCache = {};
  if (!user) return;
  const on = (path, apply) => subs.push(store.watch(path, v => { apply(v || {}); refresh(path); }));
  if (user.role === "guru") {
    for (const k of Object.keys(data)) on(k, v => {
      data[k] = v;
      if (/^(siswa|nilai|materi|kunci)$/.test(k)) sinkronSemuaKlasemenGuru();
    });
  } else {
    on("siswa/" + user.id, v => { data.siswa = {[user.id]: v}; sinkronKlasemenSiswa(); });
    on("nilai/" + user.id, v => { data.nilai = {[user.id]: v}; muatKunciSiswa(); });
    on("latihan/" + user.id, v => data.latihan = {[user.id]: v});
    on("materi/" + user.id, v => { data.materi = {[user.id]: v}; sinkronKlasemenSiswa(); });
    on("pelanggaran/" + user.id, v => data.pelanggaran = {[user.id]: v});
    on("aturanMateri", v => data.aturanMateri = v);
    on("klasemen", v => data.klasemen = v);
    store.online(user.id);
  }
}

async function muatKunciSiswa(){
  if (user?.role !== "siswa") return;
  const nObj = data.nilai[user.id] || {};
  let berubah = false;
  for (const babId of Object.keys(nObj)) {
    if (typeof nObj[babId]?.skor === "number") continue;
    try {
      const k = await store.get("kunci/" + babId);
      if (k !== null && k !== undefined && kunciSiswaCache[babId] !== k) {
        kunciSiswaCache[babId] = k;
        berubah = true;
      }
    } catch {}
  }
  await sinkronKlasemenSiswa();
  if (berubah) render();
}

function refresh(path){
  header();
  const page = route().page;
  if (user?.role === "guru") {
    if (/^(nilai|latihan|materi|siswa)/.test(path) && autoBackup) {
      clearTimeout(backupTimer); backupTimer = setTimeout(backup, 15000);
    }
    if (page === "guru") guruBody();
    if (page === "beranda") render();
  } else if (user && (page === "beranda" || page === "materi" || (page === "ulangan" && !sedangUlanganAktif()))) {
    render();
  }
}

function header(){
  const page = route().page;
  $("#nav").innerHTML = MENU.map(([id,label]) =>
    `<a href="#${id}" ${page===id?'aria-current="page"':""}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[id]}</svg><span>${label}</span></a>`).join("");
  if (user?.role === "siswa") {
    const nama = data.siswa[user.id]?.nama?.split(" ")[0] || "";
    const xp = hitungXP(user.id).total;
    $("#who").innerHTML = `<span class="xp-badge">★ ${xp} XP</span><span>${esc(nama)}</span><button class="btn small tonal" data-act="keluar">Keluar</button>`;
  } else if (user?.role === "guru") {
    $("#who").innerHTML = `<span>Guru</span><button class="btn small tonal" data-act="keluar">Keluar</button>`;
  } else {
    $("#who").innerHTML = "";
  }
}

const route = () => { const [page, arg] = location.hash.slice(1).split("/"); return {page: MENU.some(m => m[0]===page) ? page : "beranda", arg}; };

function render(){
  header();
  const {page, arg} = route(), app = $("#app");
  const demo = DEMO ? `<div class="demo">Mode demo: Firebase belum diisi. Data hanya tersimpan di browser ini. Jangan dipakai untuk siswa.</div>` : "";
  if (page === "beranda") app.innerHTML = demo + beranda();
  else app.innerHTML = demo + `<main>${({materi, ulangan: () => soal("ulangan", arg), latihan: () => lamanLatihan(arg), guru: lamanGuru})[page](arg)}</main>`;
  parallax = [...document.querySelectorAll("[data-speed]")];
  document.querySelectorAll("[data-ayat]").forEach(muatAyat);
  if (page === "guru" && user?.role === "guru") guruBody();
  lastLockSnapshot = JSON.stringify(getDaftarBab().map(b => cekStatusBab(b.id).terkunci));
  scrollFx();
  kelolaWakeLock();
}

/* ---------- Screen Wake Lock & Anti-Keluar Tab Saat Ulangan Harian ---------- */
function sedangUlanganAktif(){
  const semuaBab = getDaftarBab();
  if (user?.role !== "siswa" || !semuaBab.length) return false;
  const {page, arg} = route();
  if (page !== "ulangan") return false;
  if (isSiswaTerkunciPelanggaran(user.id)) return false;
  const dipilih = semuaBab.find(b => b.id === arg) || semuaBab[0];
  if (cekStatusBab(dipilih.id).terkunci) return false;
  if (!data.materi[user.id]?.[dipilih.id]?.selesai) return false;
  const ev = evaluasiUlanganBab(user.id, dipilih.id, kunciSiswaCache);
  return !ev.ada || ev.bisaRemidi;
}

async function kelolaWakeLock(){
  const aktif = sedangUlanganAktif();
  const statusEl = $("#wakelock-info");
  if (aktif) {
    if ("wakeLock" in navigator) {
      try {
        if (!wakeLockSentinel) {
          wakeLockSentinel = await navigator.wakeLock.request("screen");
          wakeLockSentinel.addEventListener("release", () => { wakeLockSentinel = null; });
        }
        if (statusEl) statusEl.textContent = "☀️ Layar tetap menyala aktif";
      } catch {
        if (statusEl) statusEl.textContent = "☀️ Mode layar aktif siap";
      }
    } else if (statusEl) {
      statusEl.textContent = "☀️ Tetap di halaman ini selama ulangan";
    }
  } else if (wakeLockSentinel) {
    try { await wakeLockSentinel.release(); } catch {}
    wakeLockSentinel = null;
  }
}

async function catatKeluarTab(){
  if (!sedangUlanganAktif() || isAlertOpen) return;
  const now = Date.now();
  if (now - lastTabViolationAt < 1500) return;
  lastTabViolationAt = now;

  const semuaBab = getDaftarBab();
  const {arg} = route();
  const dipilih = semuaBab.find(b => b.id === arg) || semuaBab[0];
  const prev = Number(data.pelanggaran[user.id]?.jumlah || 0);
  const jumlah = Math.min(MAX_KELUAR_TAB, prev + 1);
  const terkunci = jumlah >= MAX_KELUAR_TAB;

  data.pelanggaran[user.id] = { jumlah, terkunci, bab: dipilih.id, waktu: now };
  try {
    await store.update({
      [`pelanggaran/${user.id}`]: { jumlah, terkunci, bab: dipilih.id, waktu: store.now() }
    });
  } catch {}

  isAlertOpen = true;
  try {
    if (terkunci) {
      alert(
        `🔒 AKSES TERKUNCI (${jumlah}/${MAX_KELUAR_TAB})!\n\n` +
        `Kamu telah keluar dari tab sebanyak ${MAX_KELUAR_TAB} kali saat mengerjakan Ulangan Harian.\n\n` +
        `Akses Materi dan Ulangan Harian kamu sekarang TERKUNCI. Hanya Guru PAI yang dapat mereset dan membuka kunci akunmu.`
      );
    } else {
      alert(
        `⚠️ PERINGATAN KEJUJURAN (${jumlah}/${MAX_KELUAR_TAB})!\n\n` +
        `Kamu terdeteksi keluar dari tab saat mengerjakan Ulangan Harian.\n` +
        `Harap jujur dan fokus mengerjakan soal!\n\n` +
        `Sisa toleransi: ${MAX_KELUAR_TAB - jumlah}x lagi. Jika mencapai ${MAX_KELUAR_TAB}x, Materi dan Ulangan Harian akan TERKUNCI.`
      );
    }
  } finally {
    isAlertOpen = false;
    render();
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    catatKeluarTab();
  } else if (document.visibilityState === "visible") {
    kelolaWakeLock();
  }
});

setInterval(() => {
  if (user?.role !== "siswa") return;
  const snap = JSON.stringify(getDaftarBab().map(b => cekStatusBab(b.id).terkunci));
  if (snap !== lastLockSnapshot) render();
}, 10000);

/* ---------- Komponen Podium Juara (40% XP + 60% Nilai UH) ---------- */
function blokPodiumJuara(){
  const entries = Object.entries(data.klasemen || {})
    .filter(([, v]) => v && v.nama)
    .map(([id, v]) => ({
      id,
      nama: v.nama,
      kelas: v.kelas || "-",
      xp: Number(v.xp || 0),
      rataUH: Number(v.rataUH || 0),
      skor: Number(v.skor || 0)
    }))
    .sort((a, b) => b.skor - a.skor || b.xp - a.xp || b.rataUH - a.rataUH || a.nama.localeCompare(b.nama));

  const top3 = [entries[0] || null, entries[1] || null, entries[2] || null];
  const medali = ["🥇", "🥈", "🥉"];
  const myIdx = user?.role === "siswa" ? entries.findIndex(x => x.id === user.id) : -1;
  const myData = myIdx >= 0 ? entries[myIdx] : null;

  return `<div class="tile s12">
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">
      <div>
        <h3>🏆 Podium Juara PAI Kelas 8</h3>
        <p class="muted" style="font-size:.84rem">Peringkat dihitung dari <b>40% Perolehan XP</b> + <b>60% Nilai Ulangan Harian</b>.</p>
      </div>
      <span class="xp-tag">40% XP • 60% UH</span>
    </div>
    ${entries.length ? `
      <div class="podium">
        ${top3.map((p, idx) => {
          const rank = idx + 1;
          if (!p) {
            return `<div class="pod-col p${rank}">
              <span class="pod-medal">${medali[idx]}</span>
              <span class="pod-name muted">Juara ${rank}</span>
              <span class="pod-cls">Menunggu peserta</span>
            </div>`;
          }
          return `<div class="pod-col p${rank}">
            <span class="pod-medal">${medali[idx]}</span>
            <span class="pod-name" title="${esc(p.nama)}">${esc(p.nama)}</span>
            <span class="pod-cls">Kelas ${esc(p.kelas)}</span>
            <span class="pod-score">${p.skor}</span>
            <span class="pod-meta">★ ${p.xp} XP • UH ${p.rataUH}</span>
          </div>`;
        }).join("")}
      </div>
      ${myData ? `<div class="pod-rank-bar">
        <span>Peringkatmu saat ini: <b>#${myIdx + 1}</b> dari ${entries.length} siswa</span>
        <span>Skor Gabungan: <b>${myData.skor}</b> (★ ${myData.xp} XP • Rata-rata UH ${myData.rataUH})</span>
      </div>` : ""}
    ` : `<p class="muted" style="margin-top:12px">Belum ada data peringkat. Mulai baca materi (+${XP.MATERI} XP) dan kerjakan ulangan harian (+${XP.ULANGAN} XP) untuk naik ke podium!</p>`}
  </div>`;
}

/* ---------- Halaman Awal (Login) & Dashboard Siswa ---------- */
const ikon = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
const POLA = [["s6","blue"],["s3",""],["s3","sky"],["s4",""],["s4","cyan"],["s4",""],["s3","sky"],["s3",""],["s6","deep"]];

function layarLoginIndex(){
  return `<main>
    <div class="bento" style="margin-top:0">
      <section class="tile blue hero s6">
        <span class="shape o1" data-speed="0.16" data-depth="10"></span>
        <span class="shape o2" data-speed="-0.2" data-depth="26"></span>
        <h1>LMS PAI Kelas 8</h1>
        <p>Masuk untuk membuka Dashboard belajar, membaca materi dari Bab 1, mengerjakan 40 soal HOTS ulangan harian (KKM ${KKM}), dan meraih Podium Juara.</p>
        <div class="flow-bar">
          <span class="flow-step active">1. Login Siswa</span>
          <span class="flow-step">2. Dashboard &amp; Podium</span>
          <span class="flow-step">3. Wajib Baca Materi (+${XP.MATERI} XP)</span>
          <span class="flow-step">4. Ulangan KKM ${KKM} (+${XP.ULANGAN} XP)</span>
        </div>
      </section>
      <form class="card s6" id="f-siswa">
        <h3>Masuk Siswa</h3>
        <p class="muted" style="font-size:.86rem">Isi kelas, nomor absen, dan nama sesuai daftar hadir.</p>
        <div class="fields">
          <div><label for="kls">Kelas</label><input id="kls" required placeholder="8A"></div>
          <div><label for="abs">Nomor absen</label><input id="abs" type="number" min="1" required placeholder="1"></div>
        </div>
        <label for="nm">Nama lengkap</label>
        <input id="nm" required autocomplete="off" placeholder="Contoh: Ahmad Fauzi">
        <p style="margin-top:18px;display:flex;flex-wrap:wrap;gap:10px;align-items:center">
          <button class="btn">Masuk ke Dashboard</button>
          <a class="btn tonal small" href="#guru">Masuk sebagai Guru</a>
        </p>
      </form>
      <div class="tile sky s4">
        <h3>1. Wajib Baca Materi</h3>
        <p style="margin-top:6px;font-size:.9rem">Selesaikan bacaan materi tiap bab untuk mengklaim <b>+${XP.MATERI} XP</b> dan membuka akses Ulangan Harian.</p>
      </div>
      <div class="tile cyan s4">
        <h3>2. Latihan Soal Acak</h3>
        <p style="margin-top:6px;font-size:.9rem">Buka menu <b>Latihan Soal</b> di bilah navigasi atas untuk meng-generate soal acak bebas jumlahnya dari materi.</p>
      </div>
      <div class="tile sun s4">
        <h3>3. Ulangan &amp; Podium</h3>
        <p style="margin-top:6px;font-size:.9rem">Raih nilai minimal <b>${KKM}</b> (+${XP.ULANGAN} XP) dan bersaing di <b>Podium Juara</b> (40% XP + 60% UH).</p>
      </div>
    </div>
  </main>`;
}

function layarTerkunciPelanggaran(){
  const p = data.pelanggaran[user.id] || {};
  return `<div class="tile s12" style="background:var(--bad-bg);color:var(--bad-ink);border:2px solid var(--red)">
    <h2>🔒 Akses Materi &amp; Ulangan Harian Terkunci</h2>
    <p style="margin-top:8px">Kamu telah keluar dari tab sebanyak <b>${p.jumlah || MAX_KELUAR_TAB} dari ${MAX_KELUAR_TAB} kali</b> saat mengerjakan Ulangan Harian.</p>
    <p style="margin-top:6px">Akses Materi dan Ulangan Harian dinonaktifkan sementara. <b>Hanya Guru PAI</b> yang dapat mereset dan membuka kunci akunmu.</p>
    <p style="margin-top:14px"><a class="btn tonal" href="#beranda">Kembali ke Dashboard</a></p>
  </div>`;
}

function tentukanLangkahBerikutnya(sid){
  const semuaBab = getDaftarBab();
  if (isSiswaTerkunciPelanggaran(sid)) {
    return {
      jenis: "terkunci",
      label: "🔒 Akses Terkunci",
      judul: "Akun Terkunci (Keluar Tab 3x)",
      deskripsi: "Kamu keluar tab 3 kali saat mengerjakan Ulangan Harian. Hanya Guru PAI yang dapat mereset kunci akunmu.",
      ctaUtama: { href: "#beranda", teks: "Hubungi Guru PAI" },
      ctaKedua: null
    };
  }

  const mObj = data.materi[sid] || {};
  const babTerbuka = semuaBab.filter(b => !cekStatusBab(b.id).terkunci);

  const babRemidi = babTerbuka.find(b => {
    const ev = evaluasiUlanganBab(sid, b.id, kunciSiswaCache);
    return ev.ada && ev.bisaRemidi;
  });
  if (babRemidi) {
    const idx = semuaBab.indexOf(babRemidi);
    const ev = evaluasiUlanganBab(sid, babRemidi.id, kunciSiswaCache);
    const sudahBaca = !!mObj[babRemidi.id]?.selesai;
    return {
      jenis: "remidi",
      label: `Nilai di bawah KKM ${KKM}`,
      judul: `Remidi Ulangan Bab ${idx + 1} (Ke-${ev.remidiKe + 1}/${MAX_REMIDI})`,
      deskripsi: `${babRemidi.judul} — Nilaimu (${ev.skor}) belum mencapai ${KKM}. Kerjakan remidi sekarang (sisa ${ev.sisaRemidi}x kesempatan).`,
      ctaUtama: { href: sudahBaca ? `#ulangan/${babRemidi.id}` : `#materi/${babRemidi.id}`, teks: sudahBaca ? `Kerjakan Remidi Bab ${idx + 1}` : `Baca Materi Bab ${idx + 1} Dulu` },
      ctaKedua: { href: `#materi/${babRemidi.id}`, teks: `Ulas Materi Bab ${idx + 1}` }
    };
  }

  const babBelumUlangan = babTerbuka.find(b => mObj[b.id]?.selesai && !data.nilai[sid]?.[b.id]);
  if (babBelumUlangan) {
    const idx = semuaBab.indexOf(babBelumUlangan);
    return {
      jenis: "ulangan_tertunda",
      label: `Bab ${idx + 1} sudah dibaca (+${XP.MATERI} XP)`,
      judul: `Lanjutkan Ulangan Harian Bab ${idx + 1}`,
      deskripsi: `${babBelumUlangan.judul} — Syarat baca materi terpenuhi. Kerjakan ulangan sekarang untuk meraih minimal ${KKM} dan +${XP.ULANGAN} XP.`,
      ctaUtama: { href: `#ulangan/${babBelumUlangan.id}`, teks: `Kerjakan Ulangan Bab ${idx + 1}` },
      ctaKedua: { href: `#materi/${babBelumUlangan.id}`, teks: `Ulas Materi Bab ${idx + 1}` }
    };
  }

  const babBelumBaca = babTerbuka.find(b => !mObj[b.id]?.selesai);
  if (babBelumBaca) {
    const idx = semuaBab.indexOf(babBelumBaca);
    const mulaiAwal = idx === 0;
    return {
      jenis: "materi",
      label: mulaiAwal ? "Langkah Pertama (Wajib Baca Materi)" : "Wajib Baca Materi Dulu",
      judul: mulaiAwal ? "Mulai Materi dari Bab 1" : `Lanjutkan Materi: Bab ${idx + 1}`,
      deskripsi: `${babBelumBaca.judul} (${babBelumBaca.ringkas}). Baca materi hingga selesai untuk mengklaim +${XP.MATERI} XP sebelum mengerjakan Ulangan Harian.`,
      ctaUtama: { href: `#materi/${babBelumBaca.id}`, teks: mulaiAwal ? "Mulai Materi Bab 1" : `Baca Materi Bab ${idx + 1}` },
      ctaKedua: null
    };
  }

  if (!babTerbuka.length) {
    return {
      jenis: "menunggu",
      label: "Menunggu Jadwal Guru",
      judul: "Belum Ada Bab Materi yang Dibuka",
      deskripsi: "Semua bab materi saat ini masih dikunci atau menunggu jadwal buka dari Guru PAI. Kamu dapat berlatih melalui menu Latihan Soal di bilah navigasi.",
      ctaUtama: { href: "#materi", teks: "Lihat Jadwal Bab" },
      ctaKedua: null
    };
  }

  return {
    jenis: "tuntas",
    label: "Bab Terbuka Tuntas",
    judul: "Hebat! Semua Bab Terbuka Telah Diselesaikan",
    deskripsi: "Kamu telah membaca materi dan menyelesaikan ulangan harian untuk semua bab yang dibuka. Pantau posisimu di Podium Juara!",
    ctaUtama: { href: "#materi", teks: "Lihat Daftar Materi" },
    ctaKedua: null
  };
}

function beranda(){
  if (!user) return layarLoginIndex();

  if (user.role === "guru") {
    return `<main><div class="bento" style="margin-top:0">
      <section class="tile blue hero s8">
        <h1>Dashboard Guru PAI</h1>
        <p>Kelola jadwal buka/kunci materi tiap bab, pantau pelanggaran keluar tab, lihat nilai KKM ${KKM} &amp; remidi, serta unduh rekap CSV.</p>
        <div><a class="btn" href="#guru">Buka Laman Guru</a></div>
      </section>
      <div class="tile deep s4">
        <h3>Aturan Sistem</h3>
        <p style="margin-top:8px;font-size:.88rem">• Materi: <b>+${XP.MATERI} XP</b> (wajib sebelum UH)</p>
        <p style="margin-top:4px;font-size:.88rem">• Ulangan: <b>+${XP.ULANGAN} XP</b> (KKM ${KKM}, remidi ${MAX_REMIDI}x)</p>
        <p style="margin-top:4px;font-size:.88rem">• Latihan: <b>0 XP</b> (Generator acak via Navbar)</p>
        <p style="margin-top:4px;font-size:.88rem">• Podium: <b>40% XP + 60% Nilai UH</b></p>
      </div>
      ${blokPodiumJuara()}
    </div></main>`;
  }

  const semuaBab = getDaftarBab();
  const s = data.siswa[user.id] || {};
  const xp = hitungXP(user.id);
  const langkah = tentukanLangkahBerikutnya(user.id);
  const mObj = data.materi[user.id] || {};
  const terkunciGlobal = isSiswaTerkunciPelanggaran(user.id);
  const jmlKeluar = Number(data.pelanggaran[user.id]?.jumlah || 0);

  return `<main>
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:6px">
      <div>
        <p class="sub">Kelas ${esc(s.kelas || "-")} • Absen ${esc(s.absen || "-")}</p>
        <h2>Dashboard Belajar, ${esc(s.nama || "")}</h2>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
        ${jmlKeluar > 0 ? `<span class="xp-tag" style="background:var(--bad-bg);color:var(--bad-ink)">⚠ Keluar Tab: ${jmlKeluar}/${MAX_KELUAR_TAB}</span>` : ""}
        <span class="xp-badge" style="font-size:.92rem;padding:7px 16px">★ Level ${xp.level} • ${xp.total} XP</span>
      </div>
    </div>

    ${terkunciGlobal ? `<div style="margin-top:12px">${layarTerkunciPelanggaran()}</div>` : ""}

    <div class="bento">
      <section class="tile blue hero s8">
        <span class="shape o1" data-speed="0.16" data-depth="10"></span>
        <span class="shape o2" data-speed="-0.2" data-depth="26"></span>
        <span class="xp-tag" style="width:fit-content;margin-bottom:10px">${esc(langkah.label)}</span>
        <h1 style="max-width:22ch;font-size:clamp(1.6rem,3.2vw,2.3rem)">${esc(langkah.judul)}</h1>
        <p>${esc(langkah.deskripsi)}</p>
        <div>
          <a class="btn" href="${langkah.ctaUtama.href}">${esc(langkah.ctaUtama.teks)} →</a>
          ${langkah.ctaKedua ? `<a class="btn outline" href="${langkah.ctaKedua.href}">${esc(langkah.ctaKedua.teks)}</a>` : ""}
        </div>
      </section>

      <div class="tile deep s4">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <h3>Perolehan XP</h3>
          <span class="xp-tag">Level ${xp.level}</span>
        </div>
        <div class="big" style="margin-top:8px">${xp.total} <span style="font-size:1.1rem;font-weight:700">XP</span></div>
        <div class="meter"><i style="width:${(xp.sisaLevel / 150) * 100}%"></i></div>
        <p style="font-size:.78rem;opacity:.85">${150 - xp.sisaLevel} XP lagi menuju Level ${xp.level + 1}</p>
        <div style="margin-top:14px;display:grid;gap:6px;font-size:.86rem">
          <div style="display:flex;justify-content:space-between"><span>Materi (${xp.jmlMateri}/${semuaBab.length} bab)</span><b>+${xp.xpMateri} XP</b></div>
          <div style="display:flex;justify-content:space-between"><span>Ulangan (${xp.jmlUlangan}/${semuaBab.length} bab)</span><b>+${xp.xpUlangan} XP</b></div>
        </div>
      </div>

      ${blokPodiumJuara()}

      <div class="tile s12">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">
          <h3>Rekap Progres Materi &amp; Nilai Ulangan Harian (KKM ${KKM})</h3>
          <div class="icon-legend">
            <span>📖 Belum baca</span>
            <span>✅ Materi selesai</span>
            <span>🏆 Tuntas (≥${KKM})</span>
            <span>🔄 Remidi</span>
            <span>🔒 Terkunci</span>
          </div>
        </div>
        <div class="icon-grid">
          ${semuaBab.map((b, i) => {
            const baca = !!mObj[b.id]?.selesai;
            const stBab = cekStatusBab(b.id);
            const ev = evaluasiUlanganBab(user.id, b.id, kunciSiswaCache);
            const locked = terkunciGlobal || stBab.terkunci;
            const tujuan = locked ? "#materi" : (!baca ? `#materi/${b.id}` : `#ulangan/${b.id}`);

            const iconMateri = locked ? "🔒" : (baca ? "✅" : "📖");
            let iconUH = "➖";
            let badgeSkor = "";
            let ketUH = "Belum ulangan";

            if (locked && !ev.ada) {
              iconUH = "🔒";
              ketUH = "Terkunci";
            } else if (!baca && !ev.ada) {
              iconUH = "🔒";
              ketUH = "Wajib baca materi dulu";
            } else if (ev.ada) {
              if (ev.skor === null) {
                iconUH = "⏳";
                ketUH = "Menunggu kunci guru";
              } else if (ev.lulus) {
                iconUH = "🏆";
                badgeSkor = `${ev.skor}`;
                ketUH = `Tuntas (${ev.skor})`;
              } else if (ev.bisaRemidi) {
                iconUH = "🔄";
                badgeSkor = `${ev.skor}`;
                ketUH = `Remidi (${ev.remidiKe}/${MAX_REMIDI})`;
              } else {
                iconUH = "❌";
                badgeSkor = `${ev.skor}`;
                ketUH = `Remidi habis (${ev.skor})`;
              }
            }

            const titleText = `Bab ${i + 1}: ${b.judul} • Materi: ${baca ? "Selesai" : "Belum"} • Ulangan: ${ketUH}`;
            return `<a class="icon-tile ${ev.lulus ? "tuntas" : ""} ${locked ? "locked" : ""}" href="${tujuan}" title="${esc(titleText)}" aria-label="${esc(titleText)}">
              <span class="icon-bab">Bab ${i + 1}</span>
              <div class="icon-pair">
                <span>${iconMateri}</span>
                <span>${iconUH}</span>
              </div>
              ${badgeSkor ? `<span class="icon-score">${badgeSkor}</span>` : ""}
            </a>`;
          }).join("")}
        </div>
      </div>

      <a class="tile short s6" href="#materi">
        <span class="badge">${ikon("materi")}</span>
        <h3>Materi (${xp.jmlMateri}/${semuaBab.length})</h3>
        <small>Wajib dibaca sebelum ulangan (+${XP.MATERI} XP)</small>
      </a>
      <a class="tile short s6 sky" href="#ulangan">
        <span class="badge">${ikon("ulangan")}</span>
        <h3>Ulangan Harian (KKM ${KKM})</h3>
        <small>Minimal ${KKM}, remidi maks ${MAX_REMIDI}x (+${XP.ULANGAN} XP)</small>
      </a>
    </div>
  </main>`;
}

/* ---------- Materi ---------- */
const daftarBab = tujuan => `<div class="bento">${getDaftarBab().map((b,i) => {
  const isSiswa = user?.role === "siswa";
  const stBab = isSiswa ? cekStatusBab(b.id) : { terkunci: false, badge: `+${XP.MATERI} XP` };
  const mDone = isSiswa && data.materi[user.id]?.[b.id]?.selesai;
  const uDone = isSiswa && data.nilai[user.id]?.[b.id];
  const ket = isSiswa
    ? (stBab.terkunci ? stBab.alasan : `${mDone ? "✓ Materi dibaca" : "Belum dibaca"} • ${uDone ? "✓ Ulangan ada" : "Ulangan menanti"}`)
    : b.ringkas;
  return `<a class="tile chap ${stBab.terkunci ? "" : POLA[i%9].join(" ")}" href="#${tujuan}/${b.id}" style="${stBab.terkunci ? "opacity:.68" : ""}">
    <div style="display:flex;justify-content:space-between;align-items:center;width:100%;gap:6px">
      <span class="num">${i+1}</span>
      <span class="xp-tag">${esc(stBab.badge)}</span>
    </div>
    <h3>${esc(b.judul)}</h3>
    <span class="d">${esc(ket)}</span>
  </a>`;
}).join("")}</div>`;

function materi(id){
  if (!user) return `<h2>Materi PAI Kelas 8</h2><p class="sub">Silakan masuk terlebih dahulu agar progres bacaan dan XP tersimpan.</p>${formSiswa()}`;
  if (user.role === "siswa" && isSiswaTerkunciPelanggaran(user.id)) {
    return `<h2>Materi PAI Kelas 8</h2><div style="margin-top:14px">${layarTerkunciPelanggaran()}</div>`;
  }
  const semuaBab = getDaftarBab();
  const b = semuaBab.find(x => x.id === id);
  if (!b) return `<h2>Materi</h2><p class="sub">Pilih bab yang dibuka oleh guru. Selesaikan bacaan (+${XP.MATERI} XP) untuk membuka Ulangan Harian.</p>${daftarBab("materi")}`;

  const i = semuaBab.indexOf(b), n = b.isi.length;
  const stBab = user.role === "siswa" ? cekStatusBab(b.id) : { terkunci: false };
  if (stBab.terkunci) {
    return `<a class="btn outline small" href="#materi">← Semua bab</a>
    <div class="tile s12" style="margin-top:14px;background:var(--warn-bg);color:var(--warn-ink)">
      <h2>🔒 Materi Bab ${i+1} Belum Dapat Diakses</h2>
      <p style="margin-top:8px">${esc(stBab.alasan)}</p>
      <p style="margin-top:14px"><a class="btn" href="#materi">Kembali ke Daftar Bab</a></p>
    </div>`;
  }

  const sudahBaca = user.role === "siswa" && !!data.materi[user.id]?.[b.id]?.selesai;
  const sudahUlangan = user.role === "siswa" && !!data.nilai[user.id]?.[b.id];

  return `<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px">
    <a class="btn outline small" href="#materi">← Semua bab</a>
    <div class="flow-bar" style="margin:0">
      <span class="flow-step ${sudahBaca ? "done" : "active"}">1. Wajib Baca Materi (+${XP.MATERI} XP) ${sudahBaca ? "✓" : ""}</span>
      <span class="flow-step ${sudahUlangan ? "done" : (sudahBaca ? "active" : "")}">2. Ulangan KKM ${KKM} (+${XP.ULANGAN} XP) ${sudahUlangan ? "✓" : ""}</span>
    </div>
  </div>

  <div class="bento read">
    <div class="tile blue s12">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">
        <p>Bab ${i+1}</p>
        <span class="xp-badge">${sudahBaca ? `✓ Selesai Dibaca (+${XP.MATERI} XP)` : `Target: +${XP.MATERI} XP`}</span>
      </div>
      <h2 style="margin-top:4px">${esc(b.judul)}</h2>
      <p>${esc(b.ringkas)}</p>
    </div>

    ${b.isi.map(([h,t],j) => `<section class="tile ${n%2 && j===n-1 ? "s12" : "s6"}"><h3>${esc(h)}</h3>` + (Array.isArray(t) ? `<ul>${t.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>` : `<p>${esc(t)}</p>`) + `</section>`).join("")}

    <h2 class="s12" style="margin-top:14px">Ayat Al-Qur'an</h2>
    ${b.ayat.map(([ref,nama]) => `<figure class="tile s12 ayat" data-ayat="${ref}"><figcaption>QS. ${esc(nama)}/${ref}</figcaption><div class="isi-ayat" aria-live="polite">Memuat ayat...</div></figure>`).join("")}
    <p class="s12 muted">Teks Arab dan terjemahan Indonesia dimuat dari api.alquran.cloud.</p>

    <div class="tile deep s12">
      ${user.role === "siswa" ? (
        !sudahBaca ? `
          <h3>Selesai membaca materi Bab ${i+1}?</h3>
          <p style="margin-top:6px;opacity:.9">Klik tombol di bawah untuk mengklaim <b>+${XP.MATERI} XP</b> dan membuka akses <b>Ulangan Harian Bab ${i+1}</b> (KKM ${KKM}).</p>
          <p style="margin-top:14px;display:flex;flex-wrap:wrap;gap:10px">
            <button class="btn" data-act="selesai-materi" data-bab="${b.id}">Selesai Membaca (+${XP.MATERI} XP) &amp; Lanjut Ulangan Harian →</button>
          </p>
        ` : `
          <h3>Materi Bab ${i+1} sudah selesai dibaca (+${XP.MATERI} XP)</h3>
          <p style="margin-top:6px;opacity:.9">${sudahUlangan ? "Kamu sudah mengirim Ulangan Harian bab ini." : `Akses Ulangan Harian Bab ${i+1} sudah terbuka (KKM ${KKM}).`}</p>
          <p style="margin-top:14px;display:flex;flex-wrap:wrap;gap:10px">
            <a class="btn" href="#ulangan/${b.id}">${sudahUlangan ? `Buka Ulangan Bab ${i+1}` : `Lanjut Ulangan Harian Bab ${i+1} →`}</a>
            ${semuaBab[i+1] ? `<a class="btn outline" style="background:transparent;color:#fff;border-color:#fff8" href="#materi/${semuaBab[i+1].id}">Materi Bab ${i+2}</a>` : `<a class="btn outline" style="background:transparent;color:#fff;border-color:#fff8" href="#beranda">Kembali ke Dashboard</a>`}
          </p>
        `
      ) : `
        <h3>Pratinjau Mode Guru</h3>
        <p style="margin-top:10px"><a class="btn" href="#ulangan/${b.id}">Lihat Soal Ulangan Bab ${i+1}</a></p>
      `}
    </div>
  </div>`;
}

/* ---------- Ayat Al-Qur'an ---------- */
async function muatAyat(el){
  const ref = el.dataset.ayat, box = $(".isi-ayat", el), simpanan = "lmspai-ayat-" + ref;
  let t = null;
  try { t = JSON.parse(localStorage.getItem(simpanan)); } catch {}
  if (!t) {
    box.textContent = "Memuat ayat...";
    try {
      const r = await fetch(`https://api.alquran.cloud/v1/ayah/${ref}/editions/quran-uthmani,id.indonesian`);
      const j = await r.json();
      t = {arab: j.data[0].text, arti: j.data[1].text};
      if (!t.arab || !t.arti) throw new Error("kosong");
      try { localStorage.setItem(simpanan, JSON.stringify(t)); } catch {}
    } catch {
      box.innerHTML = `<p>Ayat belum bisa dimuat. Periksa koneksi internet.</p><p style="margin-top:10px"><button class="btn small" data-act="ayat">Coba lagi</button> <a class="btn small tonal" target="_blank" rel="noopener" href="https://quran.com/${ref.replace(":","/")}">Buka di quran.com</a></p>`;
      return;
    }
  }
  box.innerHTML = `<p class="arab" lang="ar" dir="rtl">${esc(t.arab)}</p><p class="arti"><b>Artinya:</b> ${esc(t.arti)}</p>`;
}

/* ---------- Masuk siswa, Komponen Opsi, & Ulangan Harian (Tanpa Tombol Latihan Soal) ---------- */
function formSiswa(){
  return `<div class="bento"><form class="card s7" id="f-siswa"><h3>Masuk siswa</h3>
  <div class="fields"><div><label for="kls">Kelas</label><input id="kls" required placeholder="8A"></div>
  <div><label for="abs">Nomor absen</label><input id="abs" type="number" min="1" required></div></div>
  <label for="nm">Nama lengkap</label><input id="nm" required autocomplete="off">
  <p style="margin-top:18px"><button class="btn">Masuk</button></p></form>
  <div class="tile sky s5"><h3>Tidak bisa masuk?</h3><p style="margin-top:8px">Tulis nama sesuai daftar hadir. Periksa kelas dan nomor absen. Jika masih gagal, hubungi guru PAI.</p></div></div>`;
}

function renderOpsiSoal(item, namaInput, jawabanTersimpan, disabled){
  const isPgk = item.tipe === "pgk";
  const isBinary = item.tipe === "bs" || item.tipe === "sts";
  const selectedArr = Array.isArray(jawabanTersimpan) ? jawabanTersimpan.map(Number) : [];
  const selectedSingle = !isPgk && jawabanTersimpan !== undefined && jawabanTersimpan !== null ? Number(jawabanTersimpan) : -1;

  return item.o.map((o, i) => {
    const checked = isPgk ? selectedArr.includes(i) : selectedSingle === i;
    const badgeLabel = isBinary ? (i === 0 ? "✓" : "✕") : HURUF[i];
    return `<label class="opt" style="${isPgk ? "padding-left:14px" : ""}">
      <input type="${isPgk ? "checkbox" : "radio"}" name="${namaInput}" value="${i}" ${disabled ? "disabled" : ""} ${checked ? "checked" : ""}>
      <b>${badgeLabel}</b>
      <span>${esc(o)}</span>
    </label>`;
  }).join("");
}

function formatTeksSoal(teks){
  return esc(teks).replace(/\n/g, "<br>");
}

function soal(jenis, id){
  const judul = "Ulangan Harian";
  if (user?.role !== "siswa") return `<h2>${judul}</h2>` + (user ? `<p>Anda masuk sebagai guru. Keluar dulu untuk mencoba sebagai siswa.</p>` : formSiswa());

  if (isSiswaTerkunciPelanggaran(user.id)) {
    return `<h2>${judul}</h2><div style="margin-top:14px">${layarTerkunciPelanggaran()}</div>`;
  }

  const semuaBab = getDaftarBab();
  const hasil = data.nilai[user.id] || {};
  const info = `Wajib baca materi dulu (+${XP.MATERI} XP). KKM minimal ${KKM} (remidi maksimal ${MAX_REMIDI}x). Dilarang keluar tab (3x = terkunci).`;

  const dipilih = semuaBab.find(b => b.id === id) || semuaBab[0];
  if (!dipilih) return `<h2>${judul}</h2><p class="sub">Data materi belum tersedia.</p>`;

  const h = hasil[dipilih.id], i0 = semuaBab.indexOf(dipilih);
  const stBab = cekStatusBab(dipilih.id);
  const sudahBacaMateri = !!data.materi[user.id]?.[dipilih.id]?.selesai;

  const pickerHtml = `<div class="tile s4"><h3>Pilih bab</h3><div class="picker">${semuaBab.map((b,i) => {
    const lk = cekStatusBab(b.id).terkunci || (!data.materi[user.id]?.[b.id]?.selesai && !hasil[b.id]);
    return `<button class="pick ${hasil[b.id]?"done":""}" aria-pressed="${b===dipilih}" aria-label="Bab ${i+1}: ${esc(b.judul)}" title="${esc(b.judul)}" data-act="pilih" data-jenis="ulangan" data-bab="${b.id}">${i+1}<small>${lk ? "🔒" : (hasil[b.id] ? "✓" : "")}</small></button>`;
  }).join("")}</div></div>`;

  if (stBab.terkunci) {
    return `<h2>${judul}</h2><p class="sub">${info}</p>
    <div class="bento" style="align-items:start">
      ${pickerHtml}
      <div class="card s8" style="background:var(--warn-bg);color:var(--warn-ink)">
        <h3>🔒 Ulangan Harian Bab ${i0+1} Belum Dibuka</h3>
        <p style="margin-top:8px">${esc(stBab.alasan)}</p>
      </div>
    </div>`;
  }

  if (!sudahBacaMateri) {
    return `<h2>${judul}</h2><p class="sub">${info}</p>
    <div class="bento" style="align-items:start">
      ${pickerHtml}
      <div class="card s8" style="background:var(--warn-bg);color:var(--warn-ink)">
        <h3>📖 Wajib Membaca Materi Bab ${i0+1} Terlebih Dahulu</h3>
        <p style="margin-top:8px">Sebelum mengerjakan <b>Ulangan Harian Bab ${i0+1} (${esc(dipilih.judul)})</b>, kamu wajib membaca materinya sampai selesai dan mengklaim <b>+${XP.MATERI} XP</b>.</p>
        <p style="margin-top:16px;display:flex;flex-wrap:wrap;gap:10px">
          <a class="btn" href="#materi/${dipilih.id}">Baca Materi Bab ${i0+1} (+${XP.MATERI} XP) →</a>
        </p>
      </div>
    </div>`;
  }

  /* ---- MODE BANK SOAL 40 SOAL HOTS ULANGAN HARIAN ---- */
  if (Array.isArray(dipilih.soal) && dipilih.soal.length > 0) {
    const bank = dipilih.soal;
    const totalSoal = bank.length;
    const ev = evaluasiUlanganBab(user.id, dipilih.id, kunciSiswaCache);
    const terkunci = ev.ada && !ev.bisaRemidi;
    const sedangRemidi = ev.ada && ev.bisaRemidi;
    const lanjut = semuaBab[i0+1];
    const jmlKeluar = Number(data.pelanggaran[user.id]?.jumlah || 0);

    draftUlangan[dipilih.id] ??= {};
    const mapAns = draftUlangan[dipilih.id];
    const curIdx = Math.min(totalSoal - 1, Math.max(0, Number(idxUlangan[dipilih.id] || 0)));
    const item = bank[curIdx];

    const terjawabCount = bank.filter((it, idx) => {
      const v = mapAns[idx];
      return it.tipe === "pgk" ? (Array.isArray(v) && v.length > 0) : (v !== undefined && v !== null);
    }).length;

    const barPengawas = !terkunci
      ? `<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:10px 14px;border-radius:14px;background:var(--ice);margin-bottom:12px;font-size:.82rem;font-weight:700;color:var(--strong)">
          <span id="wakelock-info">☀️ Menjaga layar tetap menyala...</span>
          <span style="color:${jmlKeluar > 0 ? "var(--red)" : "var(--strong)"}">🛡 Pengawas Tab: ${jmlKeluar}/${MAX_KELUAR_TAB} pelanggaran</span>
        </div>`
      : "";

    let blokUmpan = "";
    if (ev.ada) {
      if (ev.lulus) {
        blokUmpan = `<div class="result">🎉 Tuntas! Nilai Ulangan Harian: <b>${ev.skor}</b> (${h.benar ?? "-"} / ${h.total ?? totalSoal} benar • KKM ${KKM}${ev.remidiKe > 0 ? ` • Lulus pada Remidi ke-${ev.remidiKe}` : ""}).</div>`;
      } else if (ev.bisaRemidi) {
        blokUmpan = `<div class="result bad">⚠️ Nilai kamu <b>${ev.skor}</b> (${h.benar ?? "-"} / ${h.total ?? totalSoal} benar • di bawah KKM ${KKM}). Silakan kerjakan <b>Remidi ke-${ev.remidiKe + 1} dari ${MAX_REMIDI}</b> (sisa kesempatan: ${ev.sisaRemidi}x).</div>`;
      } else {
        blokUmpan = `<div class="result bad">Nilai Ulangan Harian: <b>${ev.skor}</b> (${h.benar ?? "-"} / ${h.total ?? totalSoal} benar). Kesempatan remidi (${MAX_REMIDI}/${MAX_REMIDI}) telah habis.</div>`;
      }
    }

    const navGrid = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(36px,1fr));gap:6px;margin-top:10px">
      ${bank.map((it, idx) => {
        const v = mapAns[idx];
        const filled = it.tipe === "pgk" ? (Array.isArray(v) && v.length > 0) : (v !== undefined && v !== null);
        const active = idx === curIdx;
        const bg = active ? "var(--blue)" : (filled ? "var(--cyan)" : "var(--ice)");
        const fg = active ? "#fff" : (filled ? "#06284d" : "var(--strong)");
        return `<button type="button" data-act="nav-soal" data-jenis="ulangan" data-bab="${dipilih.id}" data-idx="${idx}" style="font:700 .78rem var(--head);padding:7px 0;border:0;border-radius:10px;background:${bg};color:${fg};cursor:pointer">${idx + 1}</button>`;
      }).join("")}
    </div>`;

    const labelTombolKirim = sedangRemidi
      ? `Kirim Jawaban Remidi ke-${ev.remidiKe + 1}/${MAX_REMIDI} (${terjawabCount}/${totalSoal})`
      : `Kirim Semua Jawaban (${terjawabCount}/${totalSoal} Soal • +${XP.ULANGAN} XP)`;

    return `<h2>${judul}</h2><p class="sub">${info}</p>
    <div class="bento" style="align-items:start">
      <div class="tile s4">
        <h3>Pilih bab</h3>
        <div class="picker">${semuaBab.map((b,i) => {
          const lk = cekStatusBab(b.id).terkunci || (!data.materi[user.id]?.[b.id]?.selesai && !hasil[b.id]);
          return `<button class="pick ${hasil[b.id]?"done":""}" aria-pressed="${b===dipilih}" data-act="pilih" data-jenis="ulangan" data-bab="${b.id}">${i+1}<small>${lk ? "🔒" : (hasil[b.id] ? "✓" : "")}</small></button>`;
        }).join("")}</div>
        ${!terkunci ? `<div style="margin-top:18px">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <h3>Navigasi Soal</h3>
            <span class="xp-tag">${terjawabCount}/${totalSoal}</span>
          </div>
          ${navGrid}
        </div>` : ""}
      </div>

      <form class="card s8" id="f-soal-bank" data-jenis="ulangan" data-bab="${dipilih.id}">
        ${barPengawas}
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">
          <p class="muted">Bab ${i0+1}. ${esc(dipilih.judul)}</p>
          <span class="xp-tag">KKM ${KKM} • ${totalSoal} Soal HOTS • +${XP.ULANGAN} XP</span>
        </div>
        ${blokUmpan}
        ${!terkunci ? `
          <div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)">
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
              <span style="font-weight:800;color:var(--link)">Soal No. ${curIdx + 1} dari ${totalSoal}</span>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <span class="xp-tag">${esc(LABEL_TIPE[item.tipe] || "Pilihan Ganda")}</span>
                <span class="xp-tag" style="background:${item.level==="Hard"?"var(--bad-bg)":"var(--warn-bg)"};color:${item.level==="Hard"?"var(--bad-ink)":"var(--warn-ink)"}">HOTS • ${esc(item.level || "Middle")}</span>
              </div>
            </div>
            <h3 class="q" style="font-size:1.08rem;line-height:1.65">${formatTeksSoal(item.q)}</h3>
            <div data-soal-box data-jenis="ulangan" data-bab="${dipilih.id}" data-idx="${curIdx}" data-tipe="${item.tipe}">
              ${renderOpsiSoal(item, `u_${curIdx}`, mapAns[curIdx], false)}
            </div>
            <div style="margin-top:16px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px">
              <button type="button" class="btn tonal small" data-act="nav-soal" data-jenis="ulangan" data-bab="${dipilih.id}" data-idx="${curIdx - 1}" ${curIdx === 0 ? "disabled" : ""}>← Sebelumnya</button>
              <button type="button" class="btn tonal small" data-act="nav-soal" data-jenis="ulangan" data-bab="${dipilih.id}" data-idx="${curIdx + 1}" ${curIdx === totalSoal - 1 ? "disabled" : ""}>Selanjutnya →</button>
            </div>
          </div>
          <p style="margin-top:20px;padding-top:16px;border-top:1px solid var(--line);display:flex;flex-wrap:wrap;gap:10px">
            <button class="btn">${labelTombolKirim}</button>
          </p>
        ` : `
          <p style="margin-top:18px;display:flex;flex-wrap:wrap;gap:10px">
            ${lanjut ? `<a class="btn" href="#materi/${lanjut.id}">Lanjut Materi Bab ${i0+2} →</a>` : `<a class="btn" href="#beranda">Kembali ke Dashboard</a>`}
          </p>
        `}
      </form>
    </div>`;
  }

  /* ---- FALLBACK JIKA BAB BELUM MEMILIKI ARRAY `soal` ---- */
  const s = dipilih.ulangan;
  const ev = evaluasiUlanganBab(user.id, dipilih.id, kunciSiswaCache);
  const terkunci = ev.ada && !ev.bisaRemidi;
  const sedangRemidi = ev.ada && ev.bisaRemidi;
  const lanjut = semuaBab[i0+1];
  const jmlKeluar = Number(data.pelanggaran[user.id]?.jumlah || 0);

  const barPengawas = !terkunci
    ? `<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:10px 14px;border-radius:14px;background:var(--ice);margin-bottom:12px;font-size:.82rem;font-weight:700;color:var(--strong)">
        <span id="wakelock-info">☀️ Menjaga layar tetap menyala...</span>
        <span style="color:${jmlKeluar > 0 ? "var(--red)" : "var(--strong)"}">🛡 Pengawas Tab: ${jmlKeluar}/${MAX_KELUAR_TAB} pelanggaran</span>
      </div>`
    : "";

  let blokUmpan = "";
  if (ev.ada) {
    if (ev.skor === null) {
      blokUmpan = `<div class="result">Jawaban terkirim ${waktu(h.waktu)} (+${XP.ULANGAN} XP). Nilai muncul setelah guru memasang kunci.</div>`;
    } else if (ev.lulus) {
      blokUmpan = `<div class="result">🎉 Tuntas! Nilai Ulangan Harian: <b>${ev.skor}</b> (KKM ${KKM}).</div>`;
    } else if (ev.bisaRemidi) {
      blokUmpan = `<div class="result bad">⚠️ Nilai kamu <b>${ev.skor}</b> (di bawah KKM ${KKM}). Kerjakan <b>Remidi ke-${ev.remidiKe + 1}/${MAX_REMIDI}</b>.</div>`;
    } else {
      blokUmpan = `<div class="result bad">Nilai Ulangan Harian: <b>${ev.skor}</b>. Kesempatan remidi habis.</div>`;
    }
  }

  return `<h2>${judul}</h2><p class="sub">${info}</p>
  <div class="bento" style="align-items:start">
  ${pickerHtml}
  <form class="card s8" id="f-soal" data-jenis="ulangan" data-bab="${dipilih.id}">
  ${barPengawas}
  <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">
    <p class="muted">Bab ${i0+1}. ${esc(dipilih.judul)}</p>
    <span class="xp-tag">KKM ${KKM} • +${XP.ULANGAN} XP</span>
  </div>
  <h3 class="q">${esc(s.q)}</h3>
  ${s.o.map((o,i) => `<label class="opt"><input type="radio" name="j" value="${i}" required ${terkunci ? "disabled" : ""} ${terkunci && h.jawaban===i ? "checked" : ""}><b>${HURUF[i]}</b><span>${esc(o)}</span></label>`).join("")}
  <div id="umpan">${blokUmpan}</div>
  <p style="margin-top:18px;display:flex;flex-wrap:wrap;gap:10px">
    ${terkunci ? "" : `<button class="btn">${sedangRemidi ? `Kirim Remidi ke-${ev.remidiKe + 1}/${MAX_REMIDI}` : `Kirim Jawaban (+${XP.ULANGAN} XP)`}</button>`}
    ${lanjut ? `<a class="btn tonal" href="#materi/${lanjut.id}">Lanjut Materi Bab ${i0+2} →</a>` : `<a class="btn tonal" href="#beranda">Kembali ke Dashboard</a>`}
  </p></form></div>`;
}

/* ---------- Laman Latihan Soal (Generator Acak Bebas Jumlah Berbasis materi.js) ---------- */
function lamanLatihan(){
  const semuaBab = getDaftarBab();
  if (!semuaBab.length) {
    return `<h2>Latihan Soal Acak</h2><div class="card"><p>Data materi pada <code>materi.js</code> belum dimuat.</p></div>`;
  }

  pastikanSesiLatihan();
  const daftarSoal = latihanSession.soal;
  const totalSoal = daftarSoal.length;
  const curIdx = Math.min(Math.max(0, totalSoal - 1), Math.max(0, Number(latihanSession.idx || 0)));
  const item = daftarSoal[curIdx];
  const ansCur = latihanSession.jawaban[curIdx];
  const isCheckedCur = !!latihanSession.dicek[curIdx];

  const terjawabCount = daftarSoal.filter((it, idx) => {
    const v = latihanSession.jawaban[idx];
    return it.tipe === "pgk" ? (Array.isArray(v) && v.length > 0) : (v !== undefined && v !== null);
  }).length;
  const dicekCount = Object.keys(latihanSession.dicek).length;
  const benarCount = daftarSoal.filter((it, idx) => latihanSession.dicek[idx] && cekJawabanItem(it, latihanSession.jawaban[idx])).length;
  const skorAkhir = totalSoal ? Math.round((benarCount / totalSoal) * 100) : 0;

  let umpanLatihan = "";
  if (item && isCheckedCur) {
    const benar = cekJawabanItem(item, ansCur);
    const kunciTeks = Array.isArray(item.k)
      ? item.k.map(idx => `${HURUF[idx]}. ${item.o[idx]}`).join("; ")
      : `${item.tipe === "bs" || item.tipe === "sts" ? "" : HURUF[item.k] + ". "}${item.o[item.k]}`;
    umpanLatihan = `<div class="result ${benar ? "" : "bad"}">
      <div><b>${benar ? "✅ Jawaban Tepat!" : "❌ Belum Tepat."}</b> Kunci jawaban: <b>${esc(kunciTeks)}</b></div>
      ${item.pembahasan ? `<p style="margin-top:6px;font-weight:500;font-size:.9rem"><b>Pembahasan:</b> ${esc(item.pembahasan)}</p>` : ""}
    </div>`;
  }

  const navGrid = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(36px,1fr));gap:6px;margin-top:10px">
    ${daftarSoal.map((it, idx) => {
      const active = idx === curIdx;
      const v = latihanSession.jawaban[idx];
      const filled = it.tipe === "pgk" ? (Array.isArray(v) && v.length > 0) : (v !== undefined && v !== null);
      let bg = "var(--ice)", fg = "var(--strong)";
      if (active) { bg = "var(--blue)"; fg = "#fff"; }
      else if (latihanSession.dicek[idx]) {
        const ok = cekJawabanItem(it, v);
        bg = ok ? "var(--ok-bg)" : "var(--bad-bg)";
        fg = ok ? "var(--ok-ink)" : "var(--bad-ink)";
      } else if (filled) {
        bg = "var(--cyan)";
        fg = "#06284d";
      }
      return `<button type="button" data-act="nav-latihan-acak" data-idx="${idx}" style="font:700 .78rem var(--head);padding:7px 0;border:0;border-radius:10px;background:${bg};color:${fg};cursor:pointer">${idx + 1}</button>`;
    }).join("")}
  </div>`;

  return `<h2>Latihan Soal Acak (Berbasis Materi)</h2>
  <p class="sub">Generate soal latihan mandiri secara acak dari materi Bab 1–${semuaBab.length}. Jumlah soal bebas, urutan tidak baku, dan berbeda dari soal Ulangan Harian (tanpa XP).</p>

  <div class="bento" style="align-items:start">
    <form class="card s12" id="f-gen-latihan">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px">
        <div>
          <h3>🎲 Pengaturan Generator Soal Acak</h3>
          <p class="muted" style="font-size:.84rem">Atur jumlah soal, pilih cakupan bab dari <code>materi.js</code>, lalu klik <b>Generate Soal Acak</b>.</p>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
          <span class="muted" style="font-size:.8rem;font-weight:700">Preset cepat:</span>
          ${[5, 10, 15, 20, 30].map(n => `<button type="button" class="btn small ${Number(latihanConfig.jumlah)===n ? "" : "tonal"}" data-act="preset-jumlah" data-jml="${n}">${n} Soal</button>`).join("")}
        </div>
      </div>

      <div class="fields" style="align-items:end">
        <div>
          <label for="lat-jumlah">Jumlah soal bebas (1–100)</label>
          <input id="lat-jumlah" type="number" min="1" max="100" required value="${esc(latihanConfig.jumlah)}">
        </div>
        <div>
          <label for="lat-tipe">Variasi tipe soal</label>
          <select id="lat-tipe">
            <option value="semua" ${latihanConfig.tipe==="semua"?"selected":""}>Semua Tipe (Acak PG, PGK, BS, STS)</option>
            <option value="pg" ${latihanConfig.tipe==="pg"?"selected":""}>Pilihan Ganda (PG)</option>
            <option value="pgk" ${latihanConfig.tipe==="pgk"?"selected":""}>Pilihan Ganda Kompleks (&gt;1 Jawaban)</option>
            <option value="bs" ${latihanConfig.tipe==="bs"?"selected":""}>Benar / Salah</option>
            <option value="sts" ${latihanConfig.tipe==="sts"?"selected":""}>Setuju / Tidak Setuju</option>
          </select>
        </div>
        <div>
          <button type="submit" class="btn" style="width:100%">🎲 Generate Soal Acak</button>
        </div>
      </div>

      <div style="margin-top:14px">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
          <label style="margin:0">Cakupan Materi Bab (${latihanConfig.babIds.length}/${semuaBab.length} bab dipilih):</label>
          <div style="display:flex;gap:8px">
            <button type="button" class="btn small outline" data-act="lat-bab-all">Pilih Semua Bab</button>
            <button type="button" class="btn small outline" data-act="lat-bab-clear">Kosongkan Pilihan</button>
          </div>
        </div>
        <div class="chips" style="margin:0">
          ${semuaBab.map((b, i) => {
            const aktif = latihanConfig.babIds.includes(b.id);
            return `<button type="button" class="chip" aria-pressed="${aktif}" data-act="toggle-lat-bab" data-bab="${b.id}" title="${esc(b.judul)}">Bab ${i+1}</button>`;
          }).join("")}
        </div>
      </div>
    </form>

    ${latihanSession.selesaiSemua ? `
      <div class="tile s12" style="background:var(--ok-bg);color:var(--ok-ink);border:2px solid var(--cyan)">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px">
          <div>
            <h3>📊 Hasil Latihan Soal Acak</h3>
            <p style="margin-top:4px">Kamu menjawab benar <b>${benarCount} dari ${totalSoal} soal</b> (Skor Latihan: <b>${skorAkhir}</b>).</p>
          </div>
          <button type="button" class="btn" data-act="regen-latihan">🔄 Generate Ulang Soal Baru</button>
        </div>
      </div>
    ` : ""}

    <div class="tile s4" id="area-soal-latihan">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <h3>Navigasi Soal</h3>
        <span class="xp-tag">${terjawabCount}/${totalSoal} diisi</span>
      </div>
      <p class="muted" style="font-size:.82rem;margin-top:4px">Diperiksa: ${dicekCount}/${totalSoal} • Benar: ${benarCount}</p>
      ${navGrid}
      <p style="margin-top:16px">
        <button type="button" class="btn tonal small" style="width:100%" data-act="selesai-latihan-acak">Selesai &amp; Koreksi Semua (${totalSoal} Soal)</button>
      </p>
    </div>

    ${item ? `
      <form class="card s8" id="f-latihan-acak" data-idx="${curIdx}">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">
          <span class="xp-tag" style="background:var(--ice);color:var(--strong)">Sumber: ${esc(item.babLabel)}</span>
          <span class="xp-tag">Soal Acak • Tanpa XP</span>
        </div>

        <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
            <span style="font-weight:800;color:var(--link)">Soal No. ${curIdx + 1} dari ${totalSoal}</span>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <span class="xp-tag">${esc(LABEL_TIPE[item.tipe] || "Pilihan Ganda")}</span>
              <span class="xp-tag" style="background:${item.level==="Hard"?"var(--bad-bg)":"var(--warn-bg)"};color:${item.level==="Hard"?"var(--bad-ink)":"var(--warn-ink)"}">${esc(item.level || "Middle")}</span>
            </div>
          </div>
          <h3 class="q" style="font-size:1.08rem;line-height:1.65">${formatTeksSoal(item.q)}</h3>
          <div data-latihan-acak-box data-idx="${curIdx}" data-tipe="${item.tipe}">
            ${renderOpsiSoal(item, `la_${curIdx}`, ansCur, false)}
          </div>
          <div id="umpan">${umpanLatihan}</div>
          <div style="margin-top:16px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px">
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="submit" class="btn">Periksa Jawaban</button>
              <button type="button" class="btn tonal" data-act="regen-latihan">🔄 Acak Ulang</button>
            </div>
            <div style="display:flex;gap:8px">
              <button type="button" class="btn outline small" data-act="nav-latihan-acak" data-idx="${curIdx - 1}" ${curIdx === 0 ? "disabled" : ""}>← Sebelumnya</button>
              <button type="button" class="btn outline small" data-act="nav-latihan-acak" data-idx="${curIdx + 1}" ${curIdx === totalSoal - 1 ? "disabled" : ""}>Selanjutnya →</button>
            </div>
          </div>
        </div>
      </form>
    ` : ""}
  </div>`;
}

/* ---------- Export CSV Progres & Nilai (Kompatibel Excel Indonesia: ; & 80% / 20%) ---------- */
function downloadCSV(sep = ";"){
  const list = urutSiswa();
  if (!list.length) return snack("Belum ada data siswa untuk diunduh.");

  const semuaBab = getDaftarBab();
  const argSep = sep === ";" ? ";" : ",";
  const csvEscape = v => {
    const s = String(v ?? "");
    if (s.includes(sep) || s.includes('"') || s.includes("\n")) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const amanTeks = v => {
    const s = String(v ?? "");
    return /^[=+\-@]/.test(s) ? "'" + s : s;
  };

  const header = [
    "Kelas",
    "Absen",
    "Nama Siswa",
    "Progres Materi",
    "Total XP",
    "UH Bab 1",
    "UH Bab 2",
    "UH Bab 3",
    "UH Bab 4",
    "UH Bab 5",
    "Rata-rata UH Sem 1",
    "PSAS Sem 1 (Awal Semester)",
    "Akhir Semester 1",
    "Nilai Fix Sem 1 (80% UH + 20% PSAS)",
    "UH Bab 6",
    "UH Bab 7",
    "UH Bab 8",
    "UH Bab 9",
    "UH Bab 10",
    "Rata-rata UH Sem 2",
    "PSAS Sem 2 (Awal Semester)",
    "Akhir Semester 2",
    "Nilai Fix Sem 2 (80% UH + 20% PSAS)",
    "Nilai Fix Akhir"
  ];

  const rows = [header.map(csvEscape).join(sep)];

  list.forEach(([id, s], idx) => {
    const r = idx + 2;
    const xp = hitungXP(id);
    const nilaiUH = babNo => {
      const bid = "b" + babNo;
      const ev = evaluasiUlanganBab(id, bid, data.kunci);
      return (!ev.ada || ev.skor === null) ? "" : ev.skor;
    };

    const fAvgSem1  = `=IFERROR(AVERAGE(F${r}:J${r})${argSep}0)`;
    const fFixSem1  = `=ROUND((80%*K${r})+(20%*L${r})${argSep}2)`;
    const fAvgSem2  = `=IFERROR(AVERAGE(O${r}:S${r})${argSep}0)`;
    const fFixSem2  = `=ROUND((80%*T${r})+(20%*U${r})${argSep}2)`;
    const fFixAkhir = `=IF(W${r}=0${argSep}N${r}${argSep}ROUND((N${r}+W${r})/2${argSep}2))`;

    const row = [
      amanTeks(s.kelas),
      s.absen,
      amanTeks(s.nama),
      `${xp.jmlMateri}/${semuaBab.length}`,
      xp.total,
      nilaiUH(1),
      nilaiUH(2),
      nilaiUH(3),
      nilaiUH(4),
      nilaiUH(5),
      fAvgSem1,
      "",
      "",
      fFixSem1,
      nilaiUH(6),
      nilaiUH(7),
      nilaiUH(8),
      nilaiUH(9),
      nilaiUH(10),
      fAvgSem2,
      "",
      "",
      fFixSem2,
      fFixAkhir
    ];
    rows.push(row.map(csvEscape).join(sep));
  });

  const bom = "\uFEFF";
  const blob = new Blob([bom + rows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const tgl = new Date().toISOString().slice(0, 10);
  const labelKelas = filterKelas ? `Kelas_${filterKelas}` : "Semua_Kelas";
  a.href = url;
  a.download = `Progres_Nilai_PAI_${labelKelas}_${tgl}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  snack(`File CSV (${labelKelas.replace("_", " ")}) berhasil diunduh.`);
}

/* ---------- Laman guru ---------- */
function lamanGuru(){
  if (user?.role !== "guru") return `<h2>Laman Guru</h2>
    <div class="bento"><form class="card s7" id="f-guru">
    ${DEMO ? `<p class="muted">Mode demo: isi email dan sandi apa saja.</p>` : ""}
    <label for="em">Email guru</label><input id="em" type="email" required autocomplete="username">
    <label for="pw" style="margin-top:12px">Kata sandi</label><input id="pw" type="password" required autocomplete="current-password">
    <p style="margin-top:18px"><button class="btn">Masuk sebagai guru</button></p></form>
    <div class="tile blue s5"><h3>Khusus guru</h3><p style="margin-top:8px">Atur jadwal &amp; kunci materi tiap bab, reset pelanggaran keluar tab, kelola data siswa, dan unduh CSV nilai.</p></div></div>`;
  const semuaBab = getDaftarBab();
  const tabs = [
    ["pantau","Status online"],
    ["akses","Akses & Jadwal Materi"],
    ["siswa","Data siswa"],
    ["nilai","Nilai & XP"],
    ["atur","Kunci & Spreadsheet"]
  ];
  const daftarBabKunci = Array.from({length: Math.max(10, semuaBab.length)}, (_, idx) => {
    const bid = "b" + (idx + 1);
    const b = semuaBab.find(x => x.id === bid);
    return {
      id: bid,
      no: idx + 1,
      judul: b?.judul || `Materi Bab ${idx + 1}`,
      hasBank: Array.isArray(b?.soal) && b.soal.length > 0,
      opsi: b?.ulangan?.o || ["Pilihan A", "Pilihan B", "Pilihan C", "Pilihan D"]
    };
  });

  return `<h2>Laman Guru</h2>
  <div class="chips">${tabs.map(([id,l]) => `<button class="chip" aria-pressed="${guruTab===id}" data-act="tab" data-tab="${id}">${l}</button>`).join("")}</div>
  ${guruTab === "akses" ? `
  <form class="card" id="f-akses-materi">
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px">
      <div>
        <h3>Kunci &amp; Jadwal Buka/Tutup Materi Tiap Bab</h3>
        <p class="muted">Pilih mode <b>Ikuti Jadwal</b> agar materi otomatis terbuka dan terkunci sesuai tanggal &amp; jam, atau pilih <b>Buka / Kunci Manual</b>.</p>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px">
        <button type="button" class="btn small tonal" data-act="semua-bab" data-mode="buka">Buka Semua Bab</button>
        <button type="button" class="btn small danger" data-act="semua-bab" data-mode="kunci">Kunci Semua Bab</button>
      </div>
    </div>
    <div class="table">
      <table>
        <thead>
          <tr>
            <th>Bab</th>
            <th>Judul Materi</th>
            <th>Status Saat Ini</th>
            <th>Mode Akses</th>
            <th>Jadwal Buka</th>
            <th>Jadwal Kunci</th>
          </tr>
        </thead>
        <tbody>
          ${daftarBabKunci.map(b => {
            const atr = data.aturanMateri?.[b.id] || {};
            const st = cekStatusBab(b.id);
            const mode = atr.status || "auto";
            return `<tr>
              <td><b>Bab ${b.no}</b></td>
              <td>${esc(b.judul)}</td>
              <td><span class="xp-tag" style="${st.terkunci ? "background:var(--bad-bg);color:var(--bad-ink)" : "background:var(--ok-bg);color:var(--ok-ink)"}">${esc(st.badge)}</span></td>
              <td>
                <select name="status_${b.id}" style="min-width:165px;padding:7px 10px">
                  <option value="auto" ${mode==="auto"?"selected":""}>Ikuti Jadwal / Otomatis</option>
                  <option value="buka" ${mode==="buka"?"selected":""}>Buka Paksa (Terbuka)</option>
                  <option value="kunci" ${mode==="kunci"?"selected":""}>Kunci Manual (Terkunci)</option>
                </select>
              </td>
              <td><input type="datetime-local" name="buka_${b.id}" value="${esc(atr.bukaMulai || "")}" style="padding:7px 10px"></td>
              <td><input type="datetime-local" name="kunci_${b.id}" value="${esc(atr.kunciMulai || "")}" style="padding:7px 10px"></td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>
    <p style="margin-top:16px"><button class="btn">Simpan Pengaturan Materi</button></p>
  </form>` : ""}
  ${guruTab === "siswa" ? `
  <form class="card" id="f-tambah"><h3>Tambah satu siswa</h3><div class="fields">
    <div><label for="t-k">Kelas</label><input id="t-k" required placeholder="8A"></div>
    <div><label for="t-a">Nomor absen</label><input id="t-a" type="number" min="1" required></div>
    <div><label for="t-n">Nama lengkap</label><input id="t-n" required></div></div><button class="btn">Simpan siswa</button></form>
  <form class="card" id="f-massal"><h3>Tambah banyak sekaligus</h3>
    <p class="muted">Satu siswa per baris: kelas, absen, nama. Bisa disalin langsung dari tiga kolom Excel.</p>
    <textarea id="massal" rows="6" required placeholder="8A;1;Ahmad Fauzi&#10;8A;2;Aisyah Putri"></textarea>
    <p style="margin-top:12px"><button class="btn">Simpan daftar</button></p></form>` : ""}
  ${guruTab === "atur" ? `
  <form class="card" id="f-kunci"><h3>Kunci jawaban ulangan (Bab 1–10)</h3><p class="muted">Bab yang sudah menggunakan Bank 40 Soal HOTS dikoreksi otomatis oleh sistem. Bab lainnya menggunakan kunci pilihan di bawah.</p>
    <div class="fields">${daftarBabKunci.map(b => b.hasBank
      ? `<div><label>Bab ${b.no}</label><input disabled value="Otomatis (40 Soal HOTS)"></div>`
      : `<div><label for="k-${b.id}">Bab ${b.no}</label><select id="k-${b.id}" name="${b.id}"><option value="">Belum dipasang</option>${["A","B","C","D"].map((h,j)=>`<option value="${j}" ${data.kunci[b.id]===j?"selected":""}>${h}. ${esc(b.opsi[j])}</option>`).join("")}</select></div>`
    ).join("")}</div>
    <button class="btn">Simpan kunci</button></form>
  <div class="card"><h3>Cadangan ke Google Spreadsheet</h3>
    <p class="muted">Data dibaca dari Firebase, lalu ditulis ke Spreadsheet lewat Apps Script.</p>
    <p style="margin:12px 0"><button class="btn" data-act="backup">Cadangkan sekarang</button></p>
    <label class="opt check"><input type="checkbox" id="auto" ${autoBackup?"checked":""}>Cadangkan otomatis saat ada data baru (selama laman guru terbuka)</label>
    <p class="muted" id="b-info">${esc(backupInfo)}</p></div>` : ""}
  <div id="guru-body"></div>`;
}

const urutSiswa = () => Object.entries(data.siswa).filter(([,s]) => s && (!filterKelas || s.kelas === filterKelas))
  .sort(([,a],[,b]) => a.kelas.localeCompare(b.kelas) || a.absen - b.absen);

function guruBody(){
  const el = $("#guru-body"); if (!el) return;
  const semuaBab = getDaftarBab();
  if (guruTab === "akses") { el.innerHTML = ""; return; }
  if (guruTab === "atur") {
    for (let i = 1; i <= Math.max(10, semuaBab.length); i++) {
      const bid = "b" + i;
      const s = $("#k-" + bid);
      if (s && !s.dataset.edit) s.value = data.kunci[bid] ?? "";
    }
    return;
  }
  const kelas = [...new Set(Object.values(data.siswa).map(s => s.kelas))].sort();
  const list = urutSiswa();
  const online = id => Object.keys(data.presence[id] || {}).length;
  const filter = `<div class="fields" style="max-width:520px;align-items:end">
    <div><label for="flt">Tampilkan kelas</label><select id="flt"><option value="">Semua kelas</option>${kelas.map(k=>`<option ${k===filterKelas?"selected":""}>${esc(k)}</option>`).join("")}</select></div>
    ${guruTab === "nilai" ? `<div><label for="csv-sep">Pemisah kolom CSV</label><select id="csv-sep"><option value=";" ${csvSep===";"?"selected":""}>Titik Koma (;) — Excel Indonesia</option><option value="," ${csvSep===","?"selected":""}>Koma (,) — Google Sheets / Excel English</option></select></div>` : ""}
  </div>`;
  let head, rows, atas = "";
  if (guruTab === "pantau") {
    const n = list.filter(([id]) => online(id)).length;
    atas = `<div class="bento" style="margin-bottom:14px"><div class="tile blue s4"><div class="big">${n}</div>Online</div><div class="tile sky s4"><div class="big">${list.length - n}</div>Tidak online</div><div class="tile deep s4"><div class="big">${list.length}</div>Jumlah siswa</div></div>`;
    head = ["Absen","Nama","Kelas","Materi","Total XP","Pelanggaran Tab (Reset Guru)","Status","Terakhir online"];
    rows = list.map(([id,s]) => {
      const c = online(id);
      const xp = hitungXP(id);
      const pel = data.pelanggaran[id];
      const infoTab = pel?.jumlah
        ? `<span style="color:${pel.terkunci ? "var(--red)" : "var(--warn-ink)"};font-weight:700">${pel.terkunci ? "🔒 Terkunci" : "⚠ Peringatan"} (${pel.jumlah}/${MAX_KELUAR_TAB}x)</span> <button class="btn small outline" data-act="buka-kunci-siswa" data-id="${esc(id)}">Reset Pelanggaran</button>`
        : "Aman (0/3)";
      return [s.absen, esc(s.nama), esc(s.kelas), `${xp.jmlMateri}/${semuaBab.length} bab`, `<b>${xp.total} XP</b>`, infoTab, `<span class="dot ${c?"on":""}"></span>${c ? "Online" + (c>1 ? ` (${c} perangkat/tab)` : "") : "Tidak online"}`, c ? "Sekarang" : waktu(data.lastSeen[id])];
    });
  } else if (guruTab === "siswa") {
    head = ["Absen","Nama","Kelas",""];
    rows = list.map(([id,s]) => [s.absen, esc(s.nama), esc(s.kelas), `<button class="btn small danger" data-act="hapus" data-id="${esc(id)}">Hapus</button>`]);
  } else {
    const jmlBabKolom = Math.max(10, semuaBab.length);
    atas = `<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px">
      <p class="muted" style="max-width:65ch">KKM Ulangan Harian = <b>${KKM}</b> (remidi maks <b>${MAX_REMIDI}x</b>). Tanda <code>R1..R3</code> menunjukkan remidi ke-berapa. Klik nilai bab untuk mereset jawaban siswa.</p>
      <button class="btn" data-act="download-csv">⬇ Download CSV Progres &amp; Nilai</button>
    </div>`;
    head = ["Absen","Nama","Kelas","Materi","Total XP",...Array.from({length: jmlBabKolom}, (_,i)=>"Bab "+(i+1)),"Rata-rata UH"];
    rows = list.map(([id,s]) => {
      const xp = hitungXP(id);
      const dinilai = [];
      const sel = Array.from({length: jmlBabKolom}, (_, idx) => {
        const bid = "b" + (idx + 1);
        const ev = evaluasiUlanganBab(id, bid, data.kunci);
        if (!ev.ada) return "-";
        if (ev.skor !== null) dinilai.push(ev.skor);
        const remidiTag = (ev.percobaan && ev.percobaan > 1) ? ` (R${ev.percobaan - 1})` : "";
        return `<button class="btn small outline" data-act="ulang" data-id="${esc(id)}" data-bab="${bid}">${ev.skor ?? "?"}${remidiTag}</button>`;
      });
      return [s.absen, esc(s.nama), esc(s.kelas), `${xp.jmlMateri}/${semuaBab.length}`, `<b>${xp.total} XP</b>`, ...sel, dinilai.length ? Math.round(dinilai.reduce((a,b)=>a+b,0)/dinilai.length) : "-"];
    });
  }
  el.innerHTML = `<div class="card">${filter}${atas}${rows.length ? `<div class="table"><table><thead><tr>${head.map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join("")}</tbody></table></div>` : `<p>Belum ada siswa. Tambahkan lewat tab Data siswa.</p>`}</div>`;
}

async function tambahSiswa(daftar){
  const upd = {}, gagal = [];
  const dipakai = new Set(Object.values(data.siswa).map(s => s.kelas + "_" + s.absen));
  for (const [k, a, nama] of daftar) {
    const kelas = kelasNorm(k || ""), absen = Number(a), n = String(nama || "").trim().replace(/\s+/g," ");
    const tanda = kelas + "_" + absen;
    if (!kelas || !Number.isInteger(absen) || absen < 1 || !n || dipakai.has(tanda)) { gagal.push([k,a,nama].join(";")); continue; }
    dipakai.add(tanda);
    const id = store.newId();
    upd["siswa/" + id] = {kelas, absen, nama: n};
    upd["daftar/" + kunciMasuk(kelas, absen, n)] = id;
    upd["klasemen/" + id] = {nama: n, kelas, absen, xp: 0, rataUH: 0, skor: 0};
  }
  const jumlah = Object.keys(upd).length / 3;
  if (jumlah) await store.update(upd);
  snack(`${jumlah} siswa disimpan.` + (gagal.length ? ` ${gagal.length} dilewati (data kurang atau absen sudah dipakai).` : ""));
  return gagal;
}

async function backup(){
  if (!APPSCRIPT_URL || DEMO) return snack("Isi FIREBASE_CONFIG dan APPSCRIPT_URL di index.html dulu.");
  const semuaBab = getDaftarBab();
  const info = t => { backupInfo = t; const e = $("#b-info"); if (e) e.textContent = t; };
  info("Mengirim data...");
  const orang = id => { const s = data.siswa[id]; return s ? [s.kelas, s.absen, s.nama] : null; };
  const iso = t => t ? new Date(t).toISOString() : "";
  const sheets = {Siswa: [], Materi: [], Ulangan: [], Latihan: [], Rekap_Nilai: []};
  let rowIdx = 2;
  for (const [id, s] of urutSiswa()) {
    const xp = hitungXP(id);
    sheets.Siswa.push([id, s.kelas, s.absen, s.nama, `${xp.jmlMateri}/${semuaBab.length}`, xp.total]);
    const uh = n => {
      const bid = "b" + n, ev = evaluasiUlanganBab(id, bid, data.kunci);
      return (!ev.ada || ev.skor === null) ? "" : ev.skor;
    };
    const r = rowIdx++;
    sheets.Rekap_Nilai.push([
      s.kelas, s.absen, s.nama, `${xp.jmlMateri}/${semuaBab.length}`, xp.total,
      uh(1), uh(2), uh(3), uh(4), uh(5),
      `=IFERROR(AVERAGE(F${r}:J${r}),0)`, "", "", `=ROUND((80%*K${r})+(20%*L${r}),2)`,
      uh(6), uh(7), uh(8), uh(9), uh(10),
      `=IFERROR(AVERAGE(O${r}:S${r}),0)`, "", "", `=ROUND((80%*T${r})+(20%*U${r}),2)`,
      `=IF(W${r}=0,N${r},ROUND((N${r}+W${r})/2,2))`
    ]);
  }
  for (const id in data.materi) for (const bab in data.materi[id]) {
    const o = orang(id), h = data.materi[id][bab];
    if (o && h?.selesai) sheets.Materi.push([`${id}_${bab}`, ...o, Number(bab.replace("b","")), XP.MATERI, iso(h.waktu)]);
  }
  for (const id in data.nilai) for (const bab in data.nilai[id]) {
    const o = orang(id), h = data.nilai[id][bab], ev = evaluasiUlanganBab(id, bab, data.kunci);
    const ketJwb = typeof h.skor === "number" ? `${h.benar ?? "-"}/${h.total ?? "-"} benar` : HURUF[h.jawaban];
    if (o) sheets.Ulangan.push([`${id}_${bab}_${h.waktu}`, ...o, Number(bab.replace("b","")), ketJwb, ev.skor ?? "", iso(h.waktu)]);
  }
  for (const id in data.latihan) for (const bab in data.latihan[id]) {
    const o = orang(id), h = data.latihan[id][bab];
    if (o) sheets.Latihan.push([`${id}_${bab}`, ...o, Number(bab.replace("b","")), h.percobaan, h.benar ? "Benar" : "Salah", iso(h.waktu)]);
  }
  try {
    const r = await fetch(APPSCRIPT_URL, {method:"POST", headers:{"Content-Type":"text/plain;charset=utf-8"}, body: JSON.stringify({idToken: await store.idToken(), sheets})});
    const j = await r.json();
    if (!j.ok) throw new Error(j.error);
    info("Tercadangkan " + waktu(Date.now())); snack("Data dicadangkan ke Spreadsheet.");
  } catch (e) { info("Gagal mencadangkan: " + e.message); snack("Cadangan gagal. Periksa deployment Apps Script."); }
}

/* ---------- Helper Generate Latihan ---------- */
function jalankanGenerateLatihan(){
  if (!latihanConfig.babIds?.length) {
    snack("Pilih minimal satu Bab materi terlebih dahulu.");
    return false;
  }
  const jmlEl = $("#lat-jumlah");
  const tipeEl = $("#lat-tipe");
  const jmlInput = Math.max(1, Math.min(100, Number(jmlEl ? jmlEl.value : latihanConfig.jumlah) || 10));
  const tipeInput = tipeEl ? tipeEl.value : latihanConfig.tipe;

  latihanConfig.jumlah = jmlInput;
  latihanConfig.tipe = tipeInput;
  latihanSession = {
    soal: generateLatihanDariMateri(latihanConfig.babIds, jmlInput, tipeInput),
    jawaban: {},
    dicek: {},
    idx: 0,
    selesaiSemua: false
  };
  snack(`Berhasil meng-generate ${latihanSession.soal.length} soal latihan acak dari materi!`);
  render();
  const target = $("#area-soal-latihan");
  if (target) target.scrollIntoView({ behavior: "smooth", block: "nearest" });
  return true;
}

/* ---------- Kejadian ---------- */
document.addEventListener("submit", async e => {
  e.preventDefault();
  const f = e.target, btn = $("button.btn", f); if (btn) btn.disabled = true;
  try {
    if (f.id === "f-siswa") {
      const id = await store.loginSiswa(kunciMasuk($("#kls").value, $("#abs").value, $("#nm").value));
      if (!id) return snack("Data tidak cocok. Periksa kelas, nomor absen, dan ejaan nama, atau hubungi guru.");
      user = {role:"siswa", id};
      location.hash = "beranda";
      listen();
      render();
      snack("Berhasil masuk! Selamat datang di Dashboard.");
    } else if (f.id === "f-guru") {
      await store.loginGuru($("#em").value, $("#pw").value);
      user = {role:"guru"}; listen(); render();
    } else if (f.id === "f-tambah") {
      const gagal = await tambahSiswa([[$("#t-k").value, $("#t-a").value, $("#t-n").value]]);
      if (!gagal.length) { $("#t-a").value = Number($("#t-a").value) + 1; $("#t-n").value = ""; $("#t-n").focus(); }
    } else if (f.id === "f-massal") {
      const baris = $("#massal").value.split("\n").filter(x => x.trim()).map(x => x.split(/[;\t]/));
      $("#massal").value = (await tambahSiswa(baris)).join("\n");
    } else if (f.id === "f-kunci") {
      const upd = {};
      f.querySelectorAll("select").forEach(s => { upd["kunci/" + s.name] = s.value === "" ? null : Number(s.value); delete s.dataset.edit; });
      await store.update(upd);
      await sinkronSemuaKlasemenGuru();
      snack("Kunci disimpan.");
    } else if (f.id === "f-akses-materi") {
      const fd = new FormData(f);
      const upd = {};
      const jml = Math.max(10, getDaftarBab().length);
      for (let i = 1; i <= jml; i++) {
        const bid = "b" + i;
        upd["aturanMateri/" + bid] = {
          status: String(fd.get("status_" + bid) || "auto"),
          bukaMulai: String(fd.get("buka_" + bid) || ""),
          kunciMulai: String(fd.get("kunci_" + bid) || "")
        };
      }
      await store.update(upd);
      snack("Pengaturan akses & jadwal materi berhasil disimpan.");
      render();
    } else if (f.id === "f-gen-latihan") {
      jalankanGenerateLatihan();
    } else if (f.id === "f-latihan-acak") {
      const curIdx = Number(f.dataset.idx || 0);
      const item = latihanSession.soal[curIdx];
      if (!item) return;
      const ans = latihanSession.jawaban[curIdx];
      const hasVal = item.tipe === "pgk"
        ? (Array.isArray(ans) && ans.length > 0)
        : (ans !== undefined && ans !== null);
      if (!hasVal) return snack("Pilih jawaban terlebih dahulu sebelum memeriksa.");

      latihanSession.dicek[curIdx] = true;
      const benar = cekJawabanItem(item, ans);
      if (user?.role === "siswa") {
        const bab = item.babId;
        const sudahPernahBenar = !!data.latihan[user.id]?.[bab]?.benar;
        const n = (data.latihan[user.id]?.[bab]?.percobaan || 0) + 1;
        await store.update({[`latihan/${user.id}/${bab}`]: {percobaan: n, benar: benar || sudahPernahBenar, waktu: store.now()}});
      }
      render();
    } else if (f.id === "f-soal-bank") {
      const {bab} = f.dataset;
      const babObj = getDaftarBab().find(b => b.id === bab);
      if (!babObj?.soal) return;

      if (isSiswaTerkunciPelanggaran(user.id)) return snack("Akses ulangan kamu terkunci.");
      if (cekStatusBab(bab).terkunci) return snack("Bab ini sedang dikunci oleh guru.");
      if (!data.materi[user.id]?.[bab]?.selesai) return snack("Wajib baca materi bab ini terlebih dahulu!");

      const mapAns = draftUlangan[bab] || {};
      const belumIdx = babObj.soal.findIndex((it, idx) => {
        const v = mapAns[idx];
        return it.tipe === "pgk" ? (!Array.isArray(v) || v.length === 0) : (v === undefined || v === null);
      });
      if (belumIdx !== -1) {
        idxUlangan[bab] = belumIdx;
        render();
        return snack(`Soal No. ${belumIdx + 1} belum dijawab. Lengkapi semua ${babObj.soal.length} soal terlebih dahulu.`);
      }

      const prev = data.nilai[user.id]?.[bab];
      const nextPercobaan = prev ? Number(prev.percobaan || 1) + 1 : 1;
      if (nextPercobaan > MAX_REMIDI + 1) return snack("Kesempatan remidi sudah habis.");

      const labelKonfirmasi = nextPercobaan === 1
        ? `Kirim semua ${babObj.soal.length} jawaban Ulangan Harian sekarang?`
        : `Kirim semua ${babObj.soal.length} jawaban Remidi ke-${nextPercobaan - 1}?`;

      isAlertOpen = true;
      const ok = confirm(labelKonfirmasi);
      isAlertOpen = false;
      if (!ok) return;

      const hasilSkor = hitungSkorBankSoal(babObj, mapAns);
      const record = {
        skor: hasilSkor.skor,
        benar: hasilSkor.benar,
        total: hasilSkor.total,
        percobaan: nextPercobaan,
        waktu: store.now()
      };
      data.nilai[user.id] = { ...(data.nilai[user.id] || {}), [bab]: { ...record, waktu: Date.now() } };
      const kl = hitungDataKlasemen(user.id, kunciSiswaCache);

      await store.update({
        [`nilai/${user.id}/${bab}`]: record,
        [`klasemen/${user.id}`]: kl
      });

      delete draftUlangan[bab];
      delete idxUlangan[bab];

      if (hasilSkor.skor >= KKM) {
        snack(`Selamat! Nilaimu ${hasilSkor.skor} (Tuntas KKM ${KKM}) +${XP.ULANGAN} XP.`);
      } else if (nextPercobaan <= MAX_REMIDI) {
        snack(`Nilai ${hasilSkor.skor} (belum KKM ${KKM}). Kamu masih punya ${MAX_REMIDI - (nextPercobaan - 1)}x kesempatan remidi.`);
      } else {
        snack(`Nilai akhir ${hasilSkor.skor}. Kesempatan remidi telah habis.`);
      }
      render();
    } else if (f.id === "f-soal") {
      const {bab} = f.dataset, j = Number(new FormData(f).get("j"));
      if (isSiswaTerkunciPelanggaran(user.id)) return snack("Akses ulangan kamu terkunci.");
      if (cekStatusBab(bab).terkunci) return snack("Bab ini sedang dikunci oleh guru.");
      if (!data.materi[user.id]?.[bab]?.selesai) return snack("Wajib baca materi bab ini terlebih dahulu!");

      const prev = data.nilai[user.id]?.[bab];
      const nextPercobaan = prev ? Number(prev.percobaan || 1) + 1 : 1;
      if (nextPercobaan > MAX_REMIDI + 1) return snack("Kesempatan remidi sudah habis.");

      isAlertOpen = true;
      const ok = confirm(nextPercobaan === 1 ? `Kirim jawaban ${HURUF[j]}?` : `Kirim jawaban Remidi ke-${nextPercobaan - 1} (${HURUF[j]})?`);
      isAlertOpen = false;
      if (!ok) return;

      await store.update({
        [`nilai/${user.id}/${bab}`]: { jawaban: j, percobaan: nextPercobaan, waktu: store.now() }
      });
      await muatKunciSiswa();
      render();
    }
  } catch (err) {
    snack(/auth\/(invalid|wrong|user)/.test(err.code) ? "Email atau kata sandi salah." : "Gagal: " + err.message);
  } finally { if (btn) btn.disabled = false; }
});

document.addEventListener("click", async e => {
  const b = e.target.closest("[data-act]"), r = e.target.closest(".btn");
  if (r) {
    const box = r.getBoundingClientRect(), s = document.createElement("span"), d = box.width;
    s.className = "ripple"; s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX-box.left-d/2}px;top:${e.clientY-box.top-d/2}px`;
    r.appendChild(s); setTimeout(() => s.remove(), 600);
  }
  if (!b) return;
  const {act, id, bab, tab, jenis, mode, idx, jml} = b.dataset;
  try {
    if (act === "keluar") {
      subs.forEach(f => f()); subs = [];
      if (user.role === "siswa") await store.offline();
      await store.logout(); user = null; autoBackup = false; clearTimeout(backupTimer);
      latihanSession = { soal: [], jawaban: {}, dicek: {}, idx: 0, selesaiSemua: false };
      listen(); location.hash = "beranda"; render();
    } else if (act === "pilih") { location.hash = `${jenis}/${bab}`; }
    else if (act === "nav-soal") {
      idxUlangan[bab] = Number(idx);
      render();
    }
    else if (act === "preset-jumlah") {
      latihanConfig.jumlah = Number(jml);
      const inp = $("#lat-jumlah");
      if (inp) inp.value = latihanConfig.jumlah;
      if (!latihanConfig.babIds?.length) latihanConfig.babIds = getDaftarBab().map(x => x.id);
      jalankanGenerateLatihan();
    }
    else if (act === "toggle-lat-bab") {
      const semuaBab = getDaftarBab();
      if (latihanConfig.babIds === null) latihanConfig.babIds = semuaBab.map(x => x.id);
      const set = new Set(latihanConfig.babIds);
      if (set.has(bab)) set.delete(bab); else set.add(bab);
      latihanConfig.babIds = semuaBab.map(x => x.id).filter(x => set.has(x));
      render();
    }
    else if (act === "lat-bab-all") {
      latihanConfig.babIds = getDaftarBab().map(x => x.id);
      render();
    }
    else if (act === "lat-bab-clear") {
      latihanConfig.babIds = [];
      render();
    }
    else if (act === "regen-latihan") {
      if (!latihanConfig.babIds?.length) latihanConfig.babIds = getDaftarBab().map(x => x.id);
      jalankanGenerateLatihan();
    }
    else if (act === "nav-latihan-acak") {
      latihanSession.idx = Number(idx);
      render();
    }
    else if (act === "selesai-latihan-acak") {
      latihanSession.soal.forEach((_, i) => { latihanSession.dicek[i] = true; });
      latihanSession.selesaiSemua = true;
      render();
    }
    else if (act === "tab") { guruTab = tab; render(); }
    else if (act === "backup") backup();
    else if (act === "download-csv") downloadCSV(csvSep);
    else if (act === "ayat") muatAyat(b.closest("[data-ayat]"));
    else if (act === "selesai-materi") {
      if (user?.role !== "siswa") return;
      if (isSiswaTerkunciPelanggaran(user.id) || cekStatusBab(bab).terkunci) return snack("Akses bab sedang dikunci.");
      b.disabled = true;
      data.materi[user.id] = { ...(data.materi[user.id] || {}), [bab]: { selesai: true, waktu: Date.now() } };
      const kl = hitungDataKlasemen(user.id, kunciSiswaCache);
      await store.update({
        [`materi/${user.id}/${bab}`]: { selesai: true, waktu: store.now() },
        [`klasemen/${user.id}`]: kl
      });
      snack(`Materi selesai! +${XP.MATERI} XP diperoleh. Membuka Ulangan Harian...`);
      location.hash = `ulangan/${bab}`;
    } else if (act === "semua-bab") {
      if (user?.role !== "guru") return;
      const upd = {};
      const jmlBab = Math.max(10, getDaftarBab().length);
      for (let i = 1; i <= jmlBab; i++) {
        const bid = "b" + i;
        const lama = data.aturanMateri?.[bid] || {};
        upd["aturanMateri/" + bid] = { status: mode, bukaMulai: lama.bukaMulai || "", kunciMulai: lama.kunciMulai || "" };
      }
      await store.update(upd);
      snack(mode === "buka" ? "Semua bab dibuka." : "Semua bab dikunci.");
      render();
    } else if (act === "buka-kunci-siswa") {
      if (user?.role !== "guru") return snack("Hanya guru yang dapat mereset pelanggaran.");
      const s = data.siswa[id];
      if (!confirm(`Reset pelanggaran keluar tab dan buka kembali kunci untuk ${s?.nama || "siswa ini"}?`)) return;
      await store.update({[`pelanggaran/${id}`]: null});
      snack("Pelanggaran keluar tab direset & kunci siswa dibuka.");
    } else if (act === "hapus") {
      if (user?.role !== "guru") return;
      const s = data.siswa[id];
      if (!confirm(`Hapus ${s.nama}? Nilai, progres materi, dan data latihannya ikut terhapus dari Firebase.`)) return;
      await store.update({["siswa/"+id]:null, ["daftar/"+kunciMasuk(s.kelas,s.absen,s.nama)]:null, ["materi/"+id]:null, ["nilai/"+id]:null, ["latihan/"+id]:null, ["pelanggaran/"+id]:null, ["klasemen/"+id]:null, ["presence/"+id]:null, ["lastSeen/"+id]:null});
      snack("Siswa dihapus.");
    } else if (act === "ulang") {
      if (user?.role !== "guru") return;
      if (confirm("Reset jawaban ulangan bab ini agar siswa bisa mengerjakan ulang dari awal?")) {
        await store.update({[`nilai/${id}/${bab}`]: null});
        await sinkronSemuaKlasemenGuru();
      }
    }
  } catch (err) { snack("Gagal: " + err.message); }
});

document.addEventListener("input", e => {
  const t = e.target;
  if (t.id === "lat-jumlah") {
    latihanConfig.jumlah = Math.max(1, Math.min(100, Number(t.value) || 10));
  }
});

document.addEventListener("change", e => {
  const t = e.target;
  const latBox = t.closest("[data-latihan-acak-box]");
  if (latBox) {
    const {idx, tipe} = latBox.dataset;
    const qIdx = Number(idx);
    latihanSession.jawaban[qIdx] = tipe === "pgk"
      ? [...latBox.querySelectorAll("input:checked")].map(el => Number(el.value))
      : Number(t.value);
    delete latihanSession.dicek[qIdx];
    return;
  }
  const box = t.closest("[data-soal-box]");
  if (box) {
    const {bab, idx, tipe} = box.dataset;
    const qIdx = Number(idx);
    draftUlangan[bab] ??= {};
    if (tipe === "pgk") {
      draftUlangan[bab][qIdx] = [...box.querySelectorAll("input:checked")].map(el => Number(el.value));
    } else {
      draftUlangan[bab][qIdx] = Number(t.value);
    }
    return;
  }
  if (t.id === "lat-jumlah") { latihanConfig.jumlah = Math.max(1, Math.min(100, Number(t.value) || 10)); }
  if (t.id === "lat-tipe") { latihanConfig.tipe = t.value; }
  if (t.id === "flt") { filterKelas = t.value; guruBody(); }
  if (t.id === "csv-sep") { csvSep = t.value; }
  if (t.id === "auto") { autoBackup = t.checked; if (autoBackup) backup(); else clearTimeout(backupTimer); }
  if (t.closest("#f-kunci")) t.dataset.edit = "1";
});

/* ---------- Parallax ---------- */
const diam = matchMedia("(prefers-reduced-motion: reduce)");
function scrollFx(){
  if (diam.matches) return;
  for (const el of parallax) el.style.transform = `translateY(${Math.min(scrollY, 600) * el.dataset.speed}px)`;
}
let tunggu = false;
addEventListener("scroll", () => { if (tunggu) return; tunggu = true; requestAnimationFrame(() => { scrollFx(); tunggu = false; }); }, {passive:true});
addEventListener("pointermove", e => {
  if (diam.matches || e.pointerType !== "mouse") return;
  const x = e.clientX / innerWidth - .5, y = e.clientY / innerHeight - .5;
  for (const el of parallax) { el.style.setProperty("--x", x * el.dataset.depth + "px"); el.style.setProperty("--y", y * el.dataset.depth + "px"); }
}, {passive:true});

addEventListener("hashchange", () => { scrollTo(0,0); render(); });

(async () => {
  try {
    store = DEMO ? demoStore() : await firebaseStore();
    user = await store.restore(); listen(); render();
  } catch (e) { $("#app").innerHTML = `<main><h2>Aplikasi belum bisa dibuka</h2><p>${esc(e.message)}</p></main>`; }
})();
})();
