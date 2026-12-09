(() => {
"use strict";
const DEMO = !FIREBASE_CONFIG.apiKey;
const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const HURUF = ["A","B","C","D"];
const XP = { MATERI: 50, LATIHAN: 30, ULANGAN: 100 };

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
let data = {siswa:{}, nilai:{}, latihan:{}, materi:{}, presence:{}, lastSeen:{}, kunci:{}};
let guruTab = "pantau", filterKelas = "", csvSep = ",", autoBackup = false, backupTimer, backupInfo = "";

const ICON = {
  beranda:'<path d="M3 11l9-8 9 8M5 10v10h14V10"/>',
  materi:'<path d="M12 6c-2-2-5-2-9-1v14c4-1 7-1 9 1 2-2 5-2 9-1V5c-4-1-7-1-9 1zm0 0v14"/>',
  ulangan:'<path d="M9 4h6v3H9zM9 5H5v16h14V5h-4M8 13l3 3 5-6"/>',
  latihan:'<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>',
  guru:'<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 5-6 8-6s7 1 8 6"/>'
};
const MENU = [["beranda","Dashboard"],["materi","Materi"],["ulangan","Ulangan Harian"],["latihan","Latihan Soal"],["guru","Laman Guru"]];

/* ---------- Perhitungan XP & Progres ---------- */
function hitungXP(sid){
  const mObj = data.materi[sid] || {};
  const lObj = data.latihan[sid] || {};
  const nObj = data.nilai[sid] || {};
  const jmlMateri = BAB.filter(b => mObj[b.id]?.selesai).length;
  const jmlLatihan = BAB.filter(b => lObj[b.id]?.benar).length;
  const jmlUlangan = BAB.filter(b => nObj[b.id] !== undefined).length;

  const xpMateri = jmlMateri * XP.MATERI;
  const xpLatihan = jmlLatihan * XP.LATIHAN;
  const xpUlangan = jmlUlangan * XP.ULANGAN;
  const total = xpMateri + xpLatihan + xpUlangan;
  const level = Math.floor(total / 150) + 1;
  const sisaLevel = total % 150;
  return { total, level, sisaLevel, jmlMateri, jmlLatihan, jmlUlangan, xpMateri, xpLatihan, xpUlangan };
}

function listen(){
  subs.forEach(f => f()); subs = [];
  data = {siswa:{}, nilai:{}, latihan:{}, materi:{}, presence:{}, lastSeen:{}, kunci:{}};
  if (!user) return;
  const on = (path, apply) => subs.push(store.watch(path, v => { apply(v || {}); refresh(path); }));
  if (user.role === "guru") {
    for (const k of Object.keys(data)) on(k, v => data[k] = v);
  } else {
    on("siswa/" + user.id, v => data.siswa = {[user.id]: v});
    on("nilai/" + user.id, v => data.nilai = {[user.id]: v});
    on("latihan/" + user.id, v => data.latihan = {[user.id]: v});
    on("materi/" + user.id, v => data.materi = {[user.id]: v});
    store.online(user.id);
  }
}

function refresh(path){
  header();
  const page = route().page;
  if (user?.role === "guru") {
    if (/^(nilai|latihan|materi|siswa)/.test(path) && autoBackup) {
      clearTimeout(backupTimer); backupTimer = setTimeout(backup, 15000);
    }
    if (page === "guru") guruBody();
  } else if (user && (page === "ulangan" || page === "beranda" || page === "materi" || (page === "latihan" && !$("input[type=radio]:checked")))) {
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
  else app.innerHTML = demo + `<main>${({materi, ulangan: () => soal("ulangan", arg), latihan: () => soal("latihan", arg), guru: lamanGuru})[page](arg)}</main>`;
  parallax = [...document.querySelectorAll("[data-speed]")];
  document.querySelectorAll("[data-ayat]").forEach(muatAyat);
  if (page === "guru" && user?.role === "guru") guruBody();
  scrollFx();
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
        <p>Masuk terlebih dahulu untuk membuka Dashboard belajar, membaca materi dari Bab 1, mengerjakan ulangan harian, dan mengumpulkan XP.</p>
        <div class="flow-bar">
          <span class="flow-step active">1. Login Siswa</span>
          <span class="flow-step">2. Dashboard</span>
          <span class="flow-step">3. Materi (+${XP.MATERI} XP)</span>
          <span class="flow-step">4. Ulangan (+${XP.ULANGAN} XP)</span>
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
        <h3>Materi Bab 1–${BAB.length}</h3>
        <p style="margin-top:6px;font-size:.9rem">Selesaikan bacaan tiap bab untuk mendapatkan <b>+${XP.MATERI} XP</b> dan lanjut ke Ulangan Harian.</p>
      </div>
      <div class="tile cyan s4">
        <h3>Latihan Soal</h3>
        <p style="margin-top:6px;font-size:.9rem">Asah pemahamanmu sebelum ulangan dan raih <b>+${XP.LATIHAN} XP</b> saat menjawab benar.</p>
      </div>
      <div class="tile sun s4">
        <h3>Ulangan Harian</h3>
        <p style="margin-top:6px;font-size:.9rem">Dapatkan <b>+${XP.ULANGAN} XP</b> saat mengirim jawaban serta rekaman <b>Nilai Ulangan Harian</b>.</p>
      </div>
    </div>
  </main>`;
}

function tentukanLangkahBerikutnya(sid){
  const mObj = data.materi[sid] || {};
  const nObj = data.nilai[sid] || {};

  const babBelumUlangan = BAB.find(b => mObj[b.id]?.selesai && !nObj[b.id]);
  if (babBelumUlangan) {
    const idx = BAB.indexOf(babBelumUlangan);
    const babMateriBerikut = BAB.find(b => !mObj[b.id]?.selesai);
    return {
      jenis: "ulangan_tertunda",
      label: `Bab ${idx + 1} sudah selesai dibaca`,
      judul: `Lanjutkan Ulangan Harian Bab ${idx + 1}`,
      deskripsi: `${babBelumUlangan.judul} — Kerjakan ulangan hariannya untuk meraih +${XP.ULANGAN} XP dan nilai ulangan.`,
      ctaUtama: { href: `#ulangan/${babBelumUlangan.id}`, teks: `Kerjakan Ulangan Bab ${idx + 1}` },
      ctaKedua: babMateriBerikut ? { href: `#materi/${babMateriBerikut.id}`, teks: `Lanjut Materi Bab ${BAB.indexOf(babMateriBerikut) + 1}` } : null
    };
  }

  const babBelumBaca = BAB.find(b => !mObj[b.id]?.selesai);
  if (babBelumBaca) {
    const idx = BAB.indexOf(babBelumBaca);
    const mulaiAwal = idx === 0;
    return {
      jenis: "materi",
      label: mulaiAwal ? "Langkah Pertama" : "Lanjutkan Belajar",
      judul: mulaiAwal ? "Mulai Materi dari Bab 1" : `Lanjutkan Materi: Bab ${idx + 1}`,
      deskripsi: `${babBelumBaca.judul} (${babBelumBaca.ringkas}). Selesaikan bacaan (+${XP.MATERI} XP) lalu lanjutkan ke Ulangan Harian (+${XP.ULANGAN} XP).`,
      ctaUtama: { href: `#materi/${babBelumBaca.id}`, teks: mulaiAwal ? "Mulai Materi Bab 1" : `Lanjutkan Materi Bab ${idx + 1}` },
      ctaKedua: { href: `#latihan/${babBelumBaca.id}`, teks: `Latihan Bab ${idx + 1}` }
    };
  }

  const ulanganSisa = BAB.find(b => !nObj[b.id]);
  if (ulanganSisa) {
    const idx = BAB.indexOf(ulanganSisa);
    return {
      jenis: "ulangan",
      label: "Semua Materi Selesai",
      judul: `Selesaikan Ulangan Harian Bab ${idx + 1}`,
      deskripsi: `${ulanganSisa.judul} — Lengkapi nilai ulangan harianmu (+${XP.ULANGAN} XP).`,
      ctaUtama: { href: `#ulangan/${ulanganSisa.id}`, teks: `Kerjakan Ulangan Bab ${idx + 1}` },
      ctaKedua: { href: "#materi", teks: "Ulas Materi" }
    };
  }

  return {
    jenis: "tuntas",
    label: "Semua Target Tuntas",
    judul: "Hebat! Semua Materi & Ulangan Selesai",
    deskripsi: "Kamu telah membaca seluruh bab dan menyelesaikan semua ulangan harian. Ulangi latihan soal kapan saja untuk memantapkan pemahaman.",
    ctaUtama: { href: "#materi", teks: "Baca Ulang Materi" },
    ctaKedua: { href: "#latihan", teks: "Latihan Soal" }
  };
}

function beranda(){
  if (!user) return layarLoginIndex();

  if (user.role === "guru") {
    return `<main><div class="bento" style="margin-top:0">
      <section class="tile blue hero s8">
        <h1>Dashboard Guru PAI</h1>
        <p>Pantau kehadiran siswa secara langsung, kelola data kelas, atur kunci jawaban, dan unduh rekap nilai CSV (Bab 1–10 + PSAS & Akhir Semester).</p>
        <div><a class="btn" href="#guru">Buka Laman Guru</a></div>
      </section>
      <div class="tile deep s4">
        <h3>Panduan Sistem XP</h3>
        <p style="margin-top:8px;font-size:.9rem">• Baca Materi: <b>+${XP.MATERI} XP</b> / bab</p>
        <p style="margin-top:4px;font-size:.9rem">• Latihan Benar: <b>+${XP.LATIHAN} XP</b> / bab</p>
        <p style="margin-top:4px;font-size:.9rem">• Ulangan Harian: <b>+${XP.ULANGAN} XP</b> / bab</p>
      </div>
    </div></main>`;
  }

  const s = data.siswa[user.id] || {};
  const xp = hitungXP(user.id);
  const langkah = tentukanLangkahBerikutnya(user.id);
  const mObj = data.materi[user.id] || {};
  const nObj = data.nilai[user.id] || {};

  return `<main>
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:6px">
      <div>
        <p class="sub">Kelas ${esc(s.kelas || "-")} • Absen ${esc(s.absen || "-")}</p>
        <h2>Dashboard Belajar, ${esc(s.nama || "")}</h2>
      </div>
      <span class="xp-badge" style="font-size:.92rem;padding:7px 16px">★ Level ${xp.level} • ${xp.total} XP</span>
    </div>

    <div class="bento">
      <section class="tile blue hero s8">
        <span class="shape o1" data-speed="0.16" data-depth="10"></span>
        <span class="shape o2" data-speed="-0.2" data-depth="26"></span>
        <span class="xp-tag" style="width:fit-content;margin-bottom:10px">${esc(langkah.label)}</span>
        <h1 style="max-width:20ch;font-size:clamp(1.6rem,3.2vw,2.3rem)">${esc(langkah.judul)}</h1>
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
          <div style="display:flex;justify-content:space-between"><span>Materi (${xp.jmlMateri}/${BAB.length} bab)</span><b>+${xp.xpMateri} XP</b></div>
          <div style="display:flex;justify-content:space-between"><span>Latihan (${xp.jmlLatihan}/${BAB.length} bab)</span><b>+${xp.xpLatihan} XP</b></div>
          <div style="display:flex;justify-content:space-between"><span>Ulangan (${xp.jmlUlangan}/${BAB.length} bab)</span><b>+${xp.xpUlangan} XP</b></div>
        </div>
      </div>

      <a class="tile short s4" href="#materi">
        <span class="badge">${ikon("materi")}</span>
        <h3>Daftar Materi (${xp.jmlMateri}/${BAB.length})</h3>
        <small>Baca materi (+${XP.MATERI} XP/bab)</small>
      </a>
      <a class="tile short s4 sky" href="#ulangan">
        <span class="badge">${ikon("ulangan")}</span>
        <h3>Ulangan Harian (${xp.jmlUlangan}/${BAB.length})</h3>
        <small>Kerjakan ulangan (+${XP.ULANGAN} XP + Nilai Harian)</small>
      </a>
      <a class="tile short s4 cyan" href="#latihan">
        <span class="badge">${ikon("latihan")}</span>
        <h3>Latihan Soal (${xp.jmlLatihan}/${BAB.length})</h3>
        <small>Berlatih sebelum ulangan (+${XP.LATIHAN} XP/bab)</small>
      </a>

      <div class="tile s12">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">
          <div>
            <h3>Rekap Progres Materi & Nilai Ulangan Harian</h3>
            <p class="muted" style="font-size:.86rem">Selesaikan bacaan materi tiap bab untuk mendapatkan +${XP.MATERI} XP, lalu kerjakan Ulangan Harian untuk mendapat +${XP.ULANGAN} XP dan Nilai Ulangan.</p>
          </div>
        </div>
        <div class="score-grid" id="dash-scores">
          ${BAB.map((b, i) => {
            const baca = !!mObj[b.id]?.selesai;
            const u = nObj[b.id];
            const tujuan = !baca ? `#materi/${b.id}` : `#ulangan/${b.id}`;
            return `<a class="score-item" href="${tujuan}" style="text-decoration:none;color:inherit">
              <span style="font-size:.76rem;font-weight:700;color:var(--link)">Bab ${i + 1}</span>
              <span style="font-size:.82rem;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(b.judul)}">${esc(b.judul)}</span>
              <div style="margin-top:4px;font-size:.76rem">
                <div>Materi: <b>${baca ? `Selesai (+${XP.MATERI} XP)` : "Belum dibaca"}</b></div>
                <div>Ulangan: <b id="dash-u-${b.id}">${u ? "Terkirim" : "Belum"}</b></div>
              </div>
            </a>`;
          }).join("")}
        </div>
      </div>
    </div>
  </main>`;
}

async function muatNilaiDashboard(){
  if (user?.role !== "siswa" || route().page !== "beranda") return;
  const nObj = data.nilai[user.id] || {};
  for (const b of BAB) {
    const h = nObj[b.id];
    const el = $("#dash-u-" + b.id);
    if (!h || !el) continue;
    let k = null;
    try { k = await store.get("kunci/" + b.id); } catch {}
    el.textContent = k === null ? `Terkirim (+${XP.ULANGAN} XP)` : `Nilai ${h.jawaban === k ? 100 : 0}`;
  }
}

/* ---------- Materi ---------- */
const daftarBab = tujuan => `<div class="bento">${BAB.map((b,i) => {
  const mDone = user?.role === "siswa" && data.materi[user.id]?.[b.id]?.selesai;
  const uDone = user?.role === "siswa" && data.nilai[user.id]?.[b.id];
  const ket = user?.role === "siswa"
    ? `${mDone ? "✓ Materi dibaca" : "Belum dibaca"} • ${uDone ? "✓ Ulangan selesai" : "Ulangan menanti"}`
    : b.ringkas;
  return `<a class="tile chap ${POLA[i%9].join(" ")}" href="#${tujuan}/${b.id}">
    <div style="display:flex;justify-content:space-between;align-items:center;width:100%">
      <span class="num">${i+1}</span>
      <span class="xp-tag">+${XP.MATERI} XP</span>
    </div>
    <h3>${esc(b.judul)}</h3>
    <span class="d">${esc(ket)}</span>
  </a>`;
}).join("")}</div>`;

function materi(id){
  if (!user) return `<h2>Materi PAI Kelas 8</h2><p class="sub">Silakan masuk terlebih dahulu agar progres bacaan dan XP tersimpan.</p>${formSiswa()}`;
  const b = BAB.find(x => x.id === id);
  if (!b) return `<h2>Materi</h2><p class="sub">Pilih bab yang ingin dipelajari. Setiap bab yang selesai dibaca memberi +${XP.MATERI} XP.</p>${daftarBab("materi")}`;

  const i = BAB.indexOf(b), n = b.isi.length;
  const sudahBaca = user.role === "siswa" && !!data.materi[user.id]?.[b.id]?.selesai;
  const sudahUlangan = user.role === "siswa" && !!data.nilai[user.id]?.[b.id];

  return `<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px">
    <a class="btn outline small" href="#materi">← Semua bab</a>
    <div class="flow-bar" style="margin:0">
      <span class="flow-step ${sudahBaca ? "done" : "active"}">1. Baca Materi (+${XP.MATERI} XP) ${sudahBaca ? "✓" : ""}</span>
      <span class="flow-step ${sudahUlangan ? "done" : (sudahBaca ? "active" : "")}">2. Ulangan Harian (+${XP.ULANGAN} XP) ${sudahUlangan ? "✓" : ""}</span>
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
          <p style="margin-top:6px;opacity:.9">Klik tombol di bawah untuk mengklaim <b>+${XP.MATERI} XP</b> dan langsung melanjutkan ke <b>Ulangan Harian Bab ${i+1}</b>.</p>
          <p style="margin-top:14px;display:flex;flex-wrap:wrap;gap:10px">
            <button class="btn" data-act="selesai-materi" data-bab="${b.id}">Selesai Membaca (+${XP.MATERI} XP) & Lanjut Ulangan Harian →</button>
            <a class="btn tonal" href="#latihan/${b.id}">Latihan Soal Dulu (+${XP.LATIHAN} XP)</a>
          </p>
        ` : `
          <h3>Materi Bab ${i+1} sudah selesai dibaca (+${XP.MATERI} XP)</h3>
          <p style="margin-top:6px;opacity:.9">${sudahUlangan ? "Kamu juga sudah mengerjakan Ulangan Harian bab ini." : `Langkah berikutnya: kerjakan Ulangan Harian Bab ${i+1} (+${XP.ULANGAN} XP).`}</p>
          <p style="margin-top:14px;display:flex;flex-wrap:wrap;gap:10px">
            <a class="btn" href="#ulangan/${b.id}">${sudahUlangan ? `Lihat Hasil Ulangan Bab ${i+1}` : `Lanjut Ulangan Harian Bab ${i+1} →`}</a>
            <a class="btn tonal" href="#latihan/${b.id}">Latihan Soal (+${XP.LATIHAN} XP)</a>
            ${BAB[i+1] ? `<a class="btn outline" style="background:transparent;color:#fff;border-color:#fff8" href="#materi/${BAB[i+1].id}">Materi Bab ${i+2}</a>` : `<a class="btn outline" style="background:transparent;color:#fff;border-color:#fff8" href="#beranda">Kembali ke Dashboard</a>`}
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
  const info = jenis === "ulangan"
    ? `Satu bab hanya bisa dikirim satu kali. Dapatkan +${XP.ULANGAN} XP dan skor masuk ke Nilai Ulangan Harian.`
    : `Boleh diulang kapan saja. Jawaban benar memberi +${XP.LATIHAN} XP (1x per bab).`;
  const dipilih = BAB.find(b => b.id === id) || BAB[0], s = dipilih[jenis], h = hasil[dipilih.id], i0 = BAB.indexOf(dipilih);
  const terkunci = jenis === "ulangan" && h, lanjut = BAB[i0+1];
  const sudahBacaMateri = !!data.materi[user.id]?.[dipilih.id]?.selesai;

  const peringatanMateri = (jenis === "ulangan" && !terkunci && !sudahBacaMateri)
    ? `<div class="notice"><span>Kamu belum menyelesaikan bacaan materi <b>Bab ${i0+1}</b>. Baca materi dulu untuk meraih <b>+${XP.MATERI} XP</b>!</span><a class="btn small" href="#materi/${dipilih.id}">Baca Materi Bab ${i0+1}</a></div>`
    : "";

  return `<h2>${judul}</h2><p class="sub">${info}</p>
  <div class="bento" style="align-items:start">
  <div class="tile s4"><h3>Pilih bab</h3><div class="picker">${BAB.map((b,i) => `<button class="pick ${hasil[b.id]?"done":""}" aria-pressed="${b===dipilih}" aria-label="Bab ${i+1}: ${esc(b.judul)}${hasil[b.id]?", sudah dikerjakan":""}" title="${esc(b.judul)}" data-act="pilih" data-jenis="${jenis}" data-bab="${b.id}">${i+1}<small>${hasil[b.id] ? "✓" : ""}</small></button>`).join("")}</div></div>
  <form class="card s8" id="f-soal" data-jenis="${jenis}" data-bab="${dipilih.id}">
  ${peringatanMateri}
  <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">
    <p class="muted">Bab ${i0+1}. ${esc(dipilih.judul)}</p>
    <span class="xp-tag">+${jenis === "ulangan" ? XP.ULANGAN : XP.LATIHAN} XP</span>
  </div>
  <h3 class="q">${esc(s.q)}</h3>
  ${s.o.map((o,i) => `<label class="opt"><input type="radio" name="j" value="${i}" required ${terkunci ? "disabled" : ""} ${terkunci && h.jawaban===i ? "checked" : ""}><b>${HURUF[i]}</b><span>${esc(o)}</span></label>`).join("")}
  <div id="umpan">${terkunci ? `<div class="result">Jawaban terkirim ${waktu(h.waktu)} (+${XP.ULANGAN} XP). <span id="skor"></span></div>` : ""}</div>
  <p style="margin-top:18px;display:flex;flex-wrap:wrap;gap:10px">
    ${terkunci ? "" : `<button class="btn">${jenis==="ulangan" ? `Kirim Jawaban (+${XP.ULANGAN} XP)` : "Periksa Jawaban"}</button>`}
    ${lanjut ? `<a class="btn tonal" href="#${jenis === "ulangan" ? "materi" : "latihan"}/${lanjut.id}">${jenis === "ulangan" ? `Lanjut Materi Bab ${i0+2} →` : `Latihan Bab ${i0+2}`}</a>` : `<a class="btn tonal" href="#beranda">Kembali ke Dashboard</a>`}
  </p></form></div>`;
}

async function tampilSkor(){
  const f = $("#f-soal");
  if (!f || f.dataset.jenis !== "ulangan" || user?.role !== "siswa") return;
  const h = data.nilai[user.id]?.[f.dataset.bab];
  if (!h) return;
  let k = null; try { k = await store.get("kunci/" + f.dataset.bab); } catch {}
  const el = $("#skor"); if (el) el.textContent = k === null ? "Nilai Ulangan Harian muncul setelah guru memasang kunci." : `Nilai Ulangan Harian: ${h.jawaban === k ? 100 : 0}`;
}

/* ---------- Export CSV Progres & Nilai (Bab 1–10 + PSAS & Akhir Semester) ---------- */
function downloadCSV(sep = ","){
  const list = urutSiswa();
  if (!list.length) return snack("Belum ada data siswa untuk diunduh.");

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
    const r = idx + 2; // baris Excel/Sheets (Baris 1 = Header)
    const xp = hitungXP(id);
    const nilaiUH = babNo => {
      const bid = "b" + babNo;
      const h = data.nilai[id]?.[bid];
      if (!h) return "";
      const k = data.kunci[bid];
      if (k === undefined || k === null) return "";
      return h.jawaban === k ? 100 : 0;
    };

    const fAvgSem1  = `=IFERROR(AVERAGE(F${r}:J${r})${argSep}0)`;
    const fFixSem1  = `=ROUND((0.8*K${r})+(0.2*L${r})${argSep}2)`;
    const fAvgSem2  = `=IFERROR(AVERAGE(O${r}:S${r})${argSep}0)`;
    const fFixSem2  = `=ROUND((0.8*T${r})+(0.2*U${r})${argSep}2)`;
    const fFixAkhir = `=IF(W${r}=0${argSep}N${r}${argSep}ROUND((N${r}+W${r})/2${argSep}2))`;

    const row = [
      amanTeks(s.kelas),
      s.absen,
      amanTeks(s.nama),
      `${xp.jmlMateri}/${BAB.length}`,
      xp.total,
      nilaiUH(1),
      nilaiUH(2),
      nilaiUH(3),
      nilaiUH(4),
      nilaiUH(5),
      fAvgSem1,
      "", // PSAS Sem 1 (Awal Semester) - kosong siap diisi manual
      "", // Akhir Semester 1 - kosong siap diisi manual
      fFixSem1,
      nilaiUH(6),
      nilaiUH(7),
      nilaiUH(8),
      nilaiUH(9),
      nilaiUH(10),
      fAvgSem2,
      "", // PSAS Sem 2 (Awal Semester) - kosong siap diisi manual
      "", // Akhir Semester 2 - kosong siap diisi manual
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
    <div class="tile blue s5"><h3>Khusus guru</h3><p style="margin-top:8px">Tambah data siswa, lihat siapa yang online, periksa nilai ulangan & XP, dan unduh rekap CSV.</p></div></div>`;
  const tabs = [["pantau","Status online"],["siswa","Data siswa"],["nilai","Nilai & XP"],["atur","Kunci & Spreadsheet"]];
  const daftarBabKunci = Array.from({length: Math.max(10, BAB.length)}, (_, idx) => {
    const bid = "b" + (idx + 1);
    const b = BAB.find(x => x.id === bid);
    return { id: bid, no: idx + 1, opsi: b?.ulangan?.o || ["Pilihan A", "Pilihan B", "Pilihan C", "Pilihan D"] };
  });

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
  <form class="card" id="f-kunci"><h3>Kunci jawaban ulangan (Bab 1–10)</h3><p class="muted">Disimpan di database, tidak ditulis di file aplikasi.</p>
    <div class="fields">${daftarBabKunci.map(b => `<div><label for="k-${b.id}">Bab ${b.no}</label><select id="k-${b.id}" name="${b.id}"><option value="">Belum dipasang</option>${HURUF.map((h,j)=>`<option value="${j}" ${data.kunci[b.id]===j?"selected":""}>${h}. ${esc(b.opsi[j])}</option>`).join("")}</select></div>`).join("")}</div>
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
  if (guruTab === "atur") {
    for (let i = 1; i <= Math.max(10, BAB.length); i++) {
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
    ${guruTab === "nilai" ? `<div><label for="csv-sep">Pemisah kolom CSV</label><select id="csv-sep"><option value="," ${csvSep===","?"selected":""}>Koma (,) — Google Sheets / Excel Standar</option><option value=";" ${csvSep===";"?"selected":""}>Titik Koma (;) — Excel Indonesia</option></select></div>` : ""}
  </div>`;
  let head, rows, atas = "";
  if (guruTab === "pantau") {
    const n = list.filter(([id]) => online(id)).length;
    atas = `<div class="bento" style="margin-bottom:14px"><div class="tile blue s4"><div class="big">${n}</div>Online</div><div class="tile sky s4"><div class="big">${list.length - n}</div>Tidak online</div><div class="tile deep s4"><div class="big">${list.length}</div>Jumlah siswa</div></div>`;
    head = ["Absen","Nama","Kelas","Progres Materi","Total XP","Status","Terakhir online"];
    rows = list.map(([id,s]) => {
      const c = online(id);
      const xp = hitungXP(id);
      return [s.absen, esc(s.nama), esc(s.kelas), `${xp.jmlMateri}/${BAB.length} bab`, `<b>${xp.total} XP</b>`, `<span class="dot ${c?"on":""}"></span>${c ? "Online" + (c>1 ? ` (${c} perangkat/tab)` : "") : "Tidak online"}`, c ? "Sekarang" : waktu(data.lastSeen[id])];
    });
  } else if (guruTab === "siswa") {
    head = ["Absen","Nama","Kelas",""];
    rows = list.map(([id,s]) => [s.absen, esc(s.nama), esc(s.kelas), `<button class="btn small danger" data-act="hapus" data-id="${esc(id)}">Hapus</button>`]);
  } else {
    const jmlBabKolom = Math.max(10, BAB.length);
    atas = `<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px">
      <p class="muted" style="max-width:65ch">File CSV mencakup <b>UH Bab 1–10</b>, kolom kosong <b>PSAS (Awal Semester)</b> &amp; <b>Akhir Semester</b> untuk Semester 1 dan 2, serta rumus otomatis <b>Nilai Fix = 80% UH + 20% PSAS</b>. Klik nilai bab di tabel untuk mengizinkan siswa mengulang.</p>
      <button class="btn" data-act="download-csv">⬇ Download CSV Progres &amp; Nilai</button>
    </div>`;
    head = ["Absen","Nama","Kelas","Materi","Total XP",...Array.from({length: jmlBabKolom}, (_,i)=>"Bab "+(i+1)),"Rata-rata UH"];
    rows = list.map(([id,s]) => {
      const xp = hitungXP(id);
      const dinilai = [];
      const sel = Array.from({length: jmlBabKolom}, (_, idx) => {
        const bid = "b" + (idx + 1);
        const h = data.nilai[id]?.[bid];
        if (!h) return "-";
        const k = data.kunci[bid], v = k === undefined ? null : (h.jawaban === k ? 100 : 0);
        if (v !== null) dinilai.push(v);
        return `<button class="btn small outline" data-act="ulang" data-id="${esc(id)}" data-bab="${bid}">${v ?? "?"}</button>`;
      });
      return [s.absen, esc(s.nama), esc(s.kelas), `${xp.jmlMateri}/${BAB.length}`, `<b>${xp.total} XP</b>`, ...sel, dinilai.length ? Math.round(dinilai.reduce((a,b)=>a+b,0)/dinilai.length) : "-"];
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
  const sheets = {Siswa: [], Materi: [], Ulangan: [], Latihan: [], Rekap_Nilai: []};
  let rowIdx = 2;
  for (const [id, s] of urutSiswa()) {
    const xp = hitungXP(id);
    sheets.Siswa.push([id, s.kelas, s.absen, s.nama, `${xp.jmlMateri}/${BAB.length}`, xp.total]);
    const uh = n => {
      const bid = "b" + n, h = data.nilai[id]?.[bid], k = data.kunci[bid];
      return (!h || k === undefined || k === null) ? "" : (h.jawaban === k ? 100 : 0);
    };
    const r = rowIdx++;
    sheets.Rekap_Nilai.push([
      s.kelas, s.absen, s.nama, `${xp.jmlMateri}/${BAB.length}`, xp.total,
      uh(1), uh(2), uh(3), uh(4), uh(5),
      `=IFERROR(AVERAGE(F${r}:J${r}),0)`, "", "", `=ROUND((0.8*K${r})+(0.2*L${r}),2)`,
      uh(6), uh(7), uh(8), uh(9), uh(10),
      `=IFERROR(AVERAGE(O${r}:S${r}),0)`, "", "", `=ROUND((0.8*T${r})+(0.2*U${r}),2)`,
      `=IF(W${r}=0,N${r},ROUND((N${r}+W${r})/2,2))`
    ]);
  }
  for (const id in data.materi) for (const bab in data.materi[id]) {
    const o = orang(id), h = data.materi[id][bab];
    if (o && h?.selesai) sheets.Materi.push([`${id}_${bab}`, ...o, Number(bab.replace("b","")), XP.MATERI, iso(h.waktu)]);
  }
  for (const id in data.nilai) for (const bab in data.nilai[id]) {
    const o = orang(id), h = data.nilai[id][bab], k = data.kunci[bab];
    if (o) sheets.Ulangan.push([`${id}_${bab}_${h.waktu}`, ...o, Number(bab.replace("b","")), HURUF[h.jawaban], k === undefined ? "" : (h.jawaban===k?100:0), iso(h.waktu)]);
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
      await store.update(upd); snack("Kunci disimpan.");
    } else if (f.id === "f-soal") {
      const {jenis, bab} = f.dataset, j = Number(new FormData(f).get("j"));
      if (jenis === "ulangan") {
        if (!confirm(`Kirim jawaban ${HURUF[j]}? Jawaban tidak bisa diubah.`)) return;
        await store.update({[`nilai/${user.id}/${bab}`]: {jawaban: j, waktu: store.now()}});
        snack(`Jawaban terkirim! +${XP.ULANGAN} XP ditambahkan.`);
      } else {
        const s = BAB.find(b => b.id === bab).latihan, benar = j === s.k;
        const sudahPernahBenar = !!data.latihan[user.id]?.[bab]?.benar;
        $("#umpan").innerHTML = `<div class="result ${benar?"":"bad"}">${benar ? (sudahPernahBenar ? "Benar! (XP latihan bab ini sudah diklaim sebelumnya)." : `Benar! +${XP.LATIHAN} XP diperoleh.`) : "Belum tepat. Baca lagi materinya, lalu coba lagi."}</div>`;
        const n = (data.latihan[user.id]?.[bab]?.percobaan || 0) + 1;
        await store.update({[`latihan/${user.id}/${bab}`]: {percobaan: n, benar: benar || sudahPernahBenar, waktu: store.now()}});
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
    else if (act === "download-csv") downloadCSV(csvSep);
    else if (act === "ayat") muatAyat(b.closest("[data-ayat]"));
    else if (act === "selesai-materi") {
      if (user?.role !== "siswa") return;
      b.disabled = true;
      await store.update({[`materi/${user.id}/${bab}`]: {selesai: true, waktu: store.now()}});
      snack(`Materi selesai! +${XP.MATERI} XP diperoleh. Membuka Ulangan Harian...`);
      location.hash = `ulangan/${bab}`;
    } else if (act === "hapus") {
      const s = data.siswa[id];
      if (!confirm(`Hapus ${s.nama}? Nilai, progres materi, dan data latihannya ikut terhapus dari Firebase.`)) return;
      await store.update({["siswa/"+id]:null, ["daftar/"+kunciMasuk(s.kelas,s.absen,s.nama)]:null, ["materi/"+id]:null, ["nilai/"+id]:null, ["latihan/"+id]:null, ["presence/"+id]:null, ["lastSeen/"+id]:null});
      snack("Siswa dihapus.");
    } else if (act === "ulang") {
      if (confirm("Hapus jawaban ini agar siswa bisa mengulang?")) await store.update({[`nilai/${id}/${bab}`]: null});
    }
  } catch (err) { snack("Gagal: " + err.message); }
});

document.addEventListener("change", e => {
  const t = e.target;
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

const asli = render;
render = () => { asli(); tampilSkor(); muatNilaiDashboard(); };
addEventListener("hashchange", () => { scrollTo(0,0); render(); });

(async () => {
  try {
    store = DEMO ? demoStore() : await firebaseStore();
    user = await store.restore(); listen(); render();
  } catch (e) { $("#app").innerHTML = `<main><h2>Aplikasi belum bisa dibuka</h2><p>${esc(e.message)}</p></main>`; }
})();
})();
