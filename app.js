(() => {
"use strict";
const DEMO = !FIREBASE_CONFIG.apiKey;
const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const HURUF = ["A","B","C","D"];
const waktu = t => t ? new Date(t).toLocaleString("id-ID",{dateStyle:"medium",timeStyle:"short"}) : "-";
const kelasNorm = k => String(k).toUpperCase().replace(/[^0-9A-Z]/g,"");
const kunciMasuk = (kelas, absen, nama) =>
  `${kelasNorm(kelas)}_${Number(absen)}_${String(nama).toLowerCase().replace(/[^\p{L}\p{N}]/gu,"")}`;

function snack(msg){
  const s = $("#snack"); s.textContent = msg; s.classList.add("show");
  clearTimeout(snack.t); snack.t = setTimeout(() => s.classList.remove("show"), 3800);
}

/* ---------- Penyimpanan: Firebase, atau demo (hanya di browser ini) ---------- */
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
  // login hilang saat tab ditutup, aman untuk komputer sekolah yang dipakai bergantian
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
let data = {siswa:{}, nilai:{}, latihan:{}, presence:{}, lastSeen:{}, kunci:{}};
let guruTab = "pantau", filterKelas = "", autoBackup = false, backupTimer, backupInfo = "";

const ICON = {
  beranda:'<path d="M3 11l9-8 9 8M5 10v10h14V10"/>',
  materi:'<path d="M12 6c-2-2-5-2-9-1v14c4-1 7-1 9 1 2-2 5-2 9-1V5c-4-1-7-1-9 1zm0 0v14"/>',
  ulangan:'<path d="M9 4h6v3H9zM9 5H5v16h14V5h-4M8 13l3 3 5-6"/>',
  latihan:'<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>',
  guru:'<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 5-6 8-6s7 1 8 6"/>'
};
const MENU = [["beranda","Beranda"],["materi","Materi"],["ulangan","Ulangan Harian"],["latihan","Latihan Soal"],["guru","Laman Guru"]];

function listen(){
  subs.forEach(f => f()); subs = [];
  data = {siswa:{}, nilai:{}, latihan:{}, presence:{}, lastSeen:{}, kunci:{}};
  if (!user) return;
  const on = (path, apply) => subs.push(store.watch(path, v => { apply(v || {}); refresh(path); }));
  if (user.role === "guru") {
    for (const k of Object.keys(data)) on(k, v => data[k] = v);
  } else {
    on("siswa/" + user.id, v => data.siswa = {[user.id]: v});
    on("nilai/" + user.id, v => data.nilai = {[user.id]: v});
    on("latihan/" + user.id, v => data.latihan = {[user.id]: v});
    store.online(user.id);
  }
}

function refresh(path){
  header();
  const page = route().page;
  if (user?.role === "guru") {
    if (/^(nilai|latihan|siswa)/.test(path) && autoBackup) {
      clearTimeout(backupTimer); backupTimer = setTimeout(backup, 15000);
    }
    // jangan hapus ketikan guru saat data realtime berubah
    if (page === "guru") guruBody();
  } else if (user && (page === "ulangan" || page === "beranda" || (page === "latihan" && !$("input[type=radio]:checked")))) render();
}

function header(){
  const page = route().page;
  $("#nav").innerHTML = MENU.map(([id,label]) =>
    `<a href="#${id}" ${page===id?'aria-current="page"':""}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[id]}</svg><span>${label}</span></a>`).join("");
  const nama = user?.role === "guru" ? "Guru" : data.siswa[user?.id]?.nama?.split(" ")[0];
  $("#who").innerHTML = user ? `<span>${esc(nama || "")}</span><button class="btn small tonal" data-act="keluar">Keluar</button>` : "";
}

const route = () => { const [page, arg] = location.hash.slice(1).split("/"); return {page: MENU.some(m => m[0]===page) ? page : "beranda", arg}; };

function render(){
  header();
  const {page, arg} = route(), app = $("#app");
  const demo = DEMO ? `<div class="demo">Mode demo: Firebase belum diisi. Data hanya tersimpan di browser ini. Jangan dipakai untuk siswa.</div>` : "";
  if (page === "beranda") app.innerHTML = demo + beranda();
  else app.innerHTML = demo + `<main>${({materi, ulangan: () => soal("ulangan", arg), latihan: () => soal("latihan", arg), guru: lamanGuru})[page](arg)}</main>`;
  parallax = [...document.querySelectorAll("[data-speed]")];
  document.querySelectorAll("[data-ayat]").forEach(muatAyat);
  if (page === "guru" && user?.role === "guru") guruBody();
  scrollFx();
}

/* ---------- Beranda bento ---------- */
const ikon = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
// lebar dan warna kotak bab, tiap baris berjumlah 12 kolom
const POLA = [["s6","blue"],["s3",""],["s3","sky"],["s4",""],["s4","cyan"],["s4",""],["s3","sky"],["s3",""],["s6","deep"]];
const daftarBab = tujuan => `<div class="bento">${BAB.map((b,i) =>
  `<a class="tile chap ${POLA[i%9].join(" ")}" href="#${tujuan}/${b.id}"><span class="num">${i+1}</span><h3>${esc(b.judul)}</h3><span class="d">${esc(b.ringkas)}</span></a>`).join("")}</div>`;

function kotakKemajuan(){
  if (user?.role === "guru") return `<a class="tile deep s4" href="#guru"><h3>Anda masuk sebagai guru</h3><p style="margin-top:8px">Buka Laman Guru untuk melihat status online dan nilai siswa.</p></a>`;
  if (!user) return `<a class="tile deep s4" href="#ulangan"><h3>Belum masuk</h3><p style="margin-top:8px">Masuk dengan kelas, nomor absen, dan nama supaya nilaimu tercatat.</p></a>`;
  const n = Object.keys(data.nilai[user.id] || {}).length, m = Object.keys(data.latihan[user.id] || {}).length;
  const baris = (label, x) => `<p style="margin-top:12px">${label}: ${x} dari ${BAB.length} bab</p><div class="meter"><i style="width:${x/BAB.length*100}%"></i></div>`;
  return `<div class="tile deep s4"><h3>Halo, ${esc(data.siswa[user.id]?.nama || "")}</h3>${baris("Ulangan terkirim", n)}${baris("Latihan dicoba", m)}</div>`;
}

function beranda(){
  const pintas = (href, warna, icon, judul, ket) =>
    `<a class="tile short s3 ${warna}" href="#${href}"><span class="badge">${ikon(icon)}</span><h3>${judul}</h3><small>${ket}</small></a>`;
  return `<main><div class="bento" style="margin-top:0">
    <section class="tile blue hero s8 r2">
      <span class="shape o1" data-speed="0.16" data-depth="10"></span><span class="shape o2" data-speed="-0.2" data-depth="26"></span>
      <svg class="shape o3" data-speed="0.3" data-depth="18" viewBox="0 0 100 100" aria-hidden="true" fill="none" stroke="#fff" stroke-width="2.5" opacity=".75"><path d="M22 22h56v56H22zM50 10l40 40-40 40-40-40z"/><circle cx="50" cy="50" r="14"/></svg>
      <h1>Belajar PAI kelas 8</h1><p>Pilih bab, baca materinya, berlatih, lalu kerjakan ulangan harian.</p>
      <div><a class="btn" href="#materi">Buka materi</a><a class="btn outline" href="#ulangan">${user?.role==="siswa" ? "Kerjakan ulangan" : "Masuk sebagai siswa"}</a></div>
    </section>
    ${kotakKemajuan()}
    <div class="tile sun s4"><h3>“Allah akan meninggikan orang yang beriman dan berilmu beberapa derajat.”</h3><p style="margin-top:8px;font-size:.84rem">Makna QS. Al-Mujadalah/58:11</p></div>
    ${pintas("materi","","materi","Materi","Baca ringkasan tiap bab")}
    ${pintas("latihan","sky","latihan","Latihan Soal","Boleh diulang kapan saja")}
    ${pintas("ulangan","cyan","ulangan","Ulangan Harian","Dikirim satu kali per bab")}
    ${pintas("guru","","guru","Laman Guru","Data siswa dan nilai")}
  </div></main>`;
}

function materi(id){
  const b = BAB.find(x => x.id === id);
  if (!b) return `<h2>Materi</h2><p class="sub">Pilih bab yang ingin dipelajari.</p>${daftarBab("materi")}`;
  const i = BAB.indexOf(b), n = b.isi.length;
  return `<a class="btn outline small" href="#materi">Semua bab</a>
  <div class="bento read">
  <div class="tile blue s12"><p>Bab ${i+1}</p><h2>${esc(b.judul)}</h2><p>${esc(b.ringkas)}</p></div>
  ${b.isi.map(([h,t],j) => `<section class="tile ${n%2 && j===n-1 ? "s12" : "s6"}"><h3>${esc(h)}</h3>` + (Array.isArray(t) ? `<ul>${t.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>` : `<p>${esc(t)}</p>`) + `</section>`).join("")}
  <h2 class="s12" style="margin-top:14px">Ayat Al-Qur'an</h2>
  ${b.ayat.map(([ref,nama]) => `<figure class="tile s12 ayat" data-ayat="${ref}"><figcaption>QS. ${esc(nama)}/${ref}</figcaption><div class="isi-ayat" aria-live="polite">Memuat ayat...</div></figure>`).join("")}
  <p class="s12 muted">Teks Arab dan terjemahan Indonesia dimuat dari api.alquran.cloud.</p>
  <div class="tile deep s12"><h3>Sudah paham?</h3><p style="margin-top:10px"><a class="btn" href="#latihan/${b.id}">Latihan bab ini</a> ${BAB[i+1] ? `<a class="btn tonal" href="#materi/${BAB[i+1].id}">Bab berikutnya</a>` : ""}</p></div></div>`;
}

/* ---------- Ayat Al-Qur'an: tidak diketik manual, diambil dari sumber lalu disimpan di browser ---------- */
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

/* ---------- Masuk siswa, ulangan, latihan ---------- */
function formSiswa(){
  return `<div class="bento"><form class="card s7" id="f-siswa"><h3>Masuk siswa</h3>
  <div class="fields"><div><label for="kls">Kelas</label><input id="kls" required placeholder="8A"></div>
  <div><label for="abs">Nomor absen</label><input id="abs" type="number" min="1" required></div></div>
  <label for="nm">Nama lengkap</label><input id="nm" required autocomplete="off">
  <p style="margin-top:18px"><button class="btn">Masuk</button></p></form>
  <div class="tile sky s5"><h3>Tidak bisa masuk?</h3><p style="margin-top:8px">Tulis nama sesuai daftar hadir. Periksa kelas dan nomor absen. Jika masih gagal, hubungi guru PAI.</p></div></div>`;
}

function soal(jenis, id){
  const judul = jenis === "ulangan" ? "Ulangan Harian" : "Latihan Soal";
  if (user?.role !== "siswa") return `<h2>${judul}</h2>` + (user ? `<p>Anda masuk sebagai guru. Keluar dulu untuk mencoba sebagai siswa.</p>` : formSiswa());
  const hasil = data[jenis === "ulangan" ? "nilai" : "latihan"][user.id] || {};
  const info = jenis === "ulangan" ? "Satu bab hanya bisa dikirim satu kali. Periksa jawaban sebelum mengirim." : "Boleh diulang sebanyak yang kamu mau.";
  const dipilih = BAB.find(b => b.id === id) || BAB[0], s = dipilih[jenis], h = hasil[dipilih.id], i0 = BAB.indexOf(dipilih);
  const terkunci = jenis === "ulangan" && h, lanjut = BAB[i0+1];
  return `<h2>${judul}</h2><p class="sub">${info}</p>
  <div class="bento" style="align-items:start">
  <div class="tile s4"><h3>Pilih bab</h3><div class="picker">${BAB.map((b,i) => `<button class="pick ${hasil[b.id]?"done":""}" aria-pressed="${b===dipilih}" aria-label="Bab ${i+1}: ${esc(b.judul)}${hasil[b.id]?", sudah dikerjakan":""}" title="${esc(b.judul)}" data-act="pilih" data-jenis="${jenis}" data-bab="${b.id}">${i+1}<small>${hasil[b.id] ? "✓" : ""}</small></button>`).join("")}</div></div>
  <form class="card s8" id="f-soal" data-jenis="${jenis}" data-bab="${dipilih.id}"><p class="muted">Bab ${i0+1}. ${esc(dipilih.judul)}</p><h3 class="q">${esc(s.q)}</h3>
  ${s.o.map((o,i) => `<label class="opt"><input type="radio" name="j" value="${i}" required ${terkunci ? "disabled" : ""} ${terkunci && h.jawaban===i ? "checked" : ""}><b>${HURUF[i]}</b><span>${esc(o)}</span></label>`).join("")}
  <div id="umpan">${terkunci ? `<div class="result">Jawaban terkirim ${waktu(h.waktu)}. <span id="skor"></span></div>` : ""}</div>
  <p style="margin-top:18px">${terkunci ? "" : `<button class="btn">${jenis==="ulangan" ? "Kirim jawaban" : "Periksa jawaban"}</button> `}${lanjut ? `<a class="btn tonal" href="#${jenis}/${lanjut.id}">Bab berikutnya</a>` : ""}</p></form></div>`;
}

async function tampilSkor(){
  const f = $("#f-soal");
  if (!f || f.dataset.jenis !== "ulangan") return;
  const h = data.nilai[user.id]?.[f.dataset.bab];
  if (!h) return;
  let k = null; try { k = await store.get("kunci/" + f.dataset.bab); } catch {}
  const el = $("#skor"); if (el) el.textContent = k === null ? "Nilai muncul setelah guru memasang kunci." : `Nilaimu: ${h.jawaban === k ? 100 : 0}`;
}

/* ---------- Laman guru ---------- */
function lamanGuru(){
  if (user?.role !== "guru") return `<h2>Laman Guru</h2>
    <div class="bento"><form class="card s7" id="f-guru">
    ${DEMO ? `<p class="muted">Mode demo: isi email dan sandi apa saja.</p>` : ""}
    <label for="em">Email guru</label><input id="em" type="email" required autocomplete="username">
    <label for="pw" style="margin-top:12px">Kata sandi</label><input id="pw" type="password" required autocomplete="current-password">
    <p style="margin-top:18px"><button class="btn">Masuk sebagai guru</button></p></form>
    <div class="tile blue s5"><h3>Khusus guru</h3><p style="margin-top:8px">Tambah data siswa, lihat siapa yang online, periksa nilai, dan cadangkan ke Spreadsheet.</p></div></div>`;
  const tabs = [["pantau","Status online"],["siswa","Data siswa"],["nilai","Nilai"],["atur","Kunci & Spreadsheet"]];
  return `<h2>Laman Guru</h2>
  <div class="chips">${tabs.map(([id,l]) => `<button class="chip" aria-pressed="${guruTab===id}" data-act="tab" data-tab="${id}">${l}</button>`).join("")}</div>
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
  <form class="card" id="f-kunci"><h3>Kunci jawaban ulangan</h3><p class="muted">Disimpan di database, tidak ditulis di file aplikasi.</p>
    <div class="fields">${BAB.map((b,i) => `<div><label for="k-${b.id}">Bab ${i+1}</label><select id="k-${b.id}" name="${b.id}"><option value="">Belum dipasang</option>${HURUF.map((h,j)=>`<option value="${j}" ${data.kunci[b.id]===j?"selected":""}>${h}. ${esc(b.ulangan.o[j])}</option>`).join("")}</select></div>`).join("")}</div>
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
  // pilihan kunci diperbarui hanya jika guru tidak sedang memilih
  if (guruTab === "atur") {
    for (const b of BAB) { const s = $("#k-" + b.id); if (s && !s.dataset.edit) s.value = data.kunci[b.id] ?? ""; }
    return;
  }
  const kelas = [...new Set(Object.values(data.siswa).map(s => s.kelas))].sort();
  const list = urutSiswa();
  const online = id => Object.keys(data.presence[id] || {}).length;
  const filter = `<div class="fields" style="max-width:240px"><div><label for="flt">Tampilkan kelas</label><select id="flt"><option value="">Semua kelas</option>${kelas.map(k=>`<option ${k===filterKelas?"selected":""}>${esc(k)}</option>`).join("")}</select></div></div>`;
  let head, rows, atas = "";
  if (guruTab === "pantau") {
    const n = list.filter(([id]) => online(id)).length;
    atas = `<div class="bento" style="margin-bottom:14px"><div class="tile blue s4"><div class="big">${n}</div>Online</div><div class="tile sky s4"><div class="big">${list.length - n}</div>Tidak online</div><div class="tile deep s4"><div class="big">${list.length}</div>Jumlah siswa</div></div>`;
    head = ["Absen","Nama","Kelas","Status","Terakhir online"];
    rows = list.map(([id,s]) => { const c = online(id);
      return [s.absen, esc(s.nama), esc(s.kelas), `<span class="dot ${c?"on":""}"></span>${c ? "Online" + (c>1 ? ` (${c} perangkat/tab)` : "") : "Tidak online"}`, c ? "Sekarang" : waktu(data.lastSeen[id])]; });
  } else if (guruTab === "siswa") {
    head = ["Absen","Nama","Kelas",""];
    rows = list.map(([id,s]) => [s.absen, esc(s.nama), esc(s.kelas), `<button class="btn small danger" data-act="hapus" data-id="${esc(id)}">Hapus</button>`]);
  } else {
    atas = `<p class="muted">Nilai ulangan per bab. Angka dalam rata-rata hanya dari bab yang sudah dikerjakan. Klik nilai untuk mengizinkan siswa mengulang.</p>`;
    head = ["Absen","Nama","Kelas",...BAB.map((_,i)=>"Bab "+(i+1)),"Rata-rata"];
    rows = list.map(([id,s]) => {
      const dinilai = [];
      const sel = BAB.map(b => { const h = data.nilai[id]?.[b.id]; if (!h) return "-";
        const k = data.kunci[b.id], v = k === undefined ? null : (h.jawaban === k ? 100 : 0);
        if (v !== null) dinilai.push(v);
        return `<button class="btn small outline" data-act="ulang" data-id="${esc(id)}" data-bab="${b.id}">${v ?? "?"}</button>`; });
      return [s.absen, esc(s.nama), esc(s.kelas), ...sel, dinilai.length ? Math.round(dinilai.reduce((a,b)=>a+b,0)/dinilai.length) : "-"];
    });
  }
  el.innerHTML = `<div class="card">${filter}${atas}${rows.length ? `<div class="table"><table><thead><tr>${head.map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<p>Belum ada siswa. Tambahkan lewat tab Data siswa.</p>`}</div>`;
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
  }
  const jumlah = Object.keys(upd).length / 2;
  if (jumlah) await store.update(upd);
  snack(`${jumlah} siswa disimpan.` + (gagal.length ? ` ${gagal.length} dilewati (data kurang atau absen sudah dipakai).` : ""));
  return gagal;
}

async function backup(){
  if (!APPSCRIPT_URL || DEMO) return snack("Isi FIREBASE_CONFIG dan APPSCRIPT_URL di index.html dulu.");
  const info = t => { backupInfo = t; const e = $("#b-info"); if (e) e.textContent = t; };
  info("Mengirim data...");
  const orang = id => { const s = data.siswa[id]; return s ? [s.kelas, s.absen, s.nama] : null; };
  const iso = t => t ? new Date(t).toISOString() : "";
  const sheets = {Siswa: [], Ulangan: [], Latihan: []};
  for (const id in data.siswa) sheets.Siswa.push([id, ...orang(id)]);
  for (const id in data.nilai) for (const bab in data.nilai[id]) {
    const o = orang(id), h = data.nilai[id][bab], k = data.kunci[bab];
    if (o) sheets.Ulangan.push([`${id}_${bab}_${h.waktu}`, ...o, BAB.findIndex(b=>b.id===bab)+1, HURUF[h.jawaban], k === undefined ? "" : (h.jawaban===k?100:0), iso(h.waktu)]);
  }
  for (const id in data.latihan) for (const bab in data.latihan[id]) {
    const o = orang(id), h = data.latihan[id][bab];
    if (o) sheets.Latihan.push([`${id}_${bab}`, ...o, BAB.findIndex(b=>b.id===bab)+1, h.percobaan, h.benar ? "Benar" : "Salah", iso(h.waktu)]);
  }
  try {
    // text/plain agar Apps Script tidak terkena preflight CORS
    const r = await fetch(APPSCRIPT_URL, {method:"POST", headers:{"Content-Type":"text/plain;charset=utf-8"}, body: JSON.stringify({idToken: await store.idToken(), sheets})});
    const j = await r.json();
    if (!j.ok) throw new Error(j.error);
    info("Tercadangkan " + waktu(Date.now())); snack("Data dicadangkan ke Spreadsheet.");
  } catch (e) { info("Gagal mencadangkan: " + e.message); snack("Cadangan gagal. Periksa deployment Apps Script."); }
}

/* ---------- Kejadian ---------- */
document.addEventListener("submit", async e => {
  e.preventDefault();
  const f = e.target, btn = $("button.btn", f); if (btn) btn.disabled = true;
  try {
    if (f.id === "f-siswa") {
      const id = await store.loginSiswa(kunciMasuk($("#kls").value, $("#abs").value, $("#nm").value));
      if (!id) return snack("Data tidak cocok. Periksa kelas, nomor absen, dan ejaan nama, atau hubungi guru.");
      user = {role:"siswa", id}; listen(); render();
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
      await store.update(upd); snack("Kunci disimpan.");
    } else if (f.id === "f-soal") {
      const {jenis, bab} = f.dataset, j = Number(new FormData(f).get("j"));
      if (jenis === "ulangan") {
        if (!confirm(`Kirim jawaban ${HURUF[j]}? Jawaban tidak bisa diubah.`)) return;
        await store.update({[`nilai/${user.id}/${bab}`]: {jawaban: j, waktu: store.now()}});
        snack("Jawaban terkirim.");
      } else {
        const s = BAB.find(b => b.id === bab).latihan, benar = j === s.k;
        $("#umpan").innerHTML = `<div class="result ${benar?"":"bad"}">${benar ? "Benar." : "Belum tepat. Baca lagi materinya, lalu coba lagi."}</div>`;
        const n = (data.latihan[user.id]?.[bab]?.percobaan || 0) + 1;
        await store.update({[`latihan/${user.id}/${bab}`]: {percobaan: n, benar, waktu: store.now()}});
      }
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
  const {act, id, bab, tab, jenis} = b.dataset;
  try {
    if (act === "keluar") {
      subs.forEach(f => f()); subs = [];
      if (user.role === "siswa") await store.offline();
      await store.logout(); user = null; autoBackup = false; clearTimeout(backupTimer); listen(); location.hash = "beranda"; render();
    } else if (act === "pilih") { location.hash = `${jenis}/${bab}`; }
    else if (act === "tab") { guruTab = tab; render(); }
    else if (act === "backup") backup();
    else if (act === "ayat") muatAyat(b.closest("[data-ayat]"));
    else if (act === "hapus") {
      const s = data.siswa[id];
      if (!confirm(`Hapus ${s.nama}? Nilai dan data latihannya ikut terhapus dari Firebase.`)) return;
      await store.update({["siswa/"+id]:null, ["daftar/"+kunciMasuk(s.kelas,s.absen,s.nama)]:null, ["nilai/"+id]:null, ["latihan/"+id]:null, ["presence/"+id]:null, ["lastSeen/"+id]:null});
      snack("Siswa dihapus.");
    } else if (act === "ulang") {
      if (confirm("Hapus jawaban ini agar siswa bisa mengulang?")) await store.update({[`nilai/${id}/${bab}`]: null});
    }
  } catch (err) { snack("Gagal: " + err.message); }
});

document.addEventListener("change", e => {
  const t = e.target;
  if (t.id === "flt") { filterKelas = t.value; guruBody(); }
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
// bentuk di kotak utama ikut bergerak mengikuti kursor
addEventListener("pointermove", e => {
  if (diam.matches || e.pointerType !== "mouse") return;
  const x = e.clientX / innerWidth - .5, y = e.clientY / innerHeight - .5;
  for (const el of parallax) { el.style.setProperty("--x", x * el.dataset.depth + "px"); el.style.setProperty("--y", y * el.dataset.depth + "px"); }
}, {passive:true});

const asli = render;
render = () => { asli(); tampilSkor(); };
addEventListener("hashchange", () => { scrollTo(0,0); render(); });

(async () => {
  try {
    store = DEMO ? demoStore() : await firebaseStore();
    user = await store.restore(); listen(); render();
  } catch (e) { $("#app").innerHTML = `<main><h2>Aplikasi belum bisa dibuka</h2><p>${esc(e.message)}</p></main>`; }
})();
})();
