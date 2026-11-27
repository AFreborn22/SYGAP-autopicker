# SYGAP Ticket Picker

Userscript (Tampermonkey) untuk **mengambil tiket SYGAP berstatus `ASSIGNED` secara otomatis** dan membagikannya ke PIC shift secara bergiliran (round-robin). Dibuat supaya tiket tidak terlewat saat shift malam.

> Versi dokumen: **v0.5.4**
> Situs: `https://sygap.telkom.co.id`

---

## Daftar isi

1. [Cara kerja singkat](#1-cara-kerja-singkat)
2. [Kebutuhan](#2-kebutuhan)
3. [Instalasi](#3-instalasi)
4. [Mengenal panel](#4-mengenal-panel)
5. [Cara pakai harian](#5-cara-pakai-harian)
6. [Alur per tipe tiket](#6-alur-per-tipe-tiket)
7. [Aturan giliran PIC (round-robin)](#7-aturan-giliran-pic-round-robin)
8. [Mode Dry Run vs Auto](#8-mode-dry-run-vs-auto)
9. [Membaca kotak Status & Log](#9-membaca-kotak-status--log)
10. [Troubleshooting](#10-troubleshooting)
11. [Catatan teknis](#11-catatan-teknis)
12. [Batasan & hal yang perlu diperhatikan](#12-batasan--hal-yang-perlu-diperhatikan)
13. [Riwayat versi](#13-riwayat-versi)

---

## 1. Cara kerja singkat

```
[Halaman Home SYGAP]
   │  setiap 30 detik: reload halaman
   │  setiap 2 detik : baca tabel tiket
   ▼
Ada tiket Status = ASSIGNED dan Assignee kosong?
   │ ya
   ▼
Buka tiket (tab yang sama)
   ├─ INC → Solver = L1 → Work Progress → isi "wip" → Work Progress
   ├─ REQ → Request Coordinator = L1 → Next Stage
   └─ TAS → Assign To = L2 → Status = Work In Progress → Submit → Yes
   ▼
Catat ke log + notifikasi → kembali ke Home → ulangi
```

Script bekerja **langsung di halaman web** (membaca & mengklik elemen HTML) memakai sesi login kamu. Tidak memakai API, tidak menyimpan password.

---

## 2. Kebutuhan

- Browser **Microsoft Edge** atau **Google Chrome**
- Extension **Tampermonkey**
- Sudah **login SYGAP** di browser tersebut
- Izin dari atasan / tim terkait penggunaan automation di SYGAP (disarankan)

---

## 3. Instalasi

### 3.1 Pasang Tampermonkey (Edge)

1. Buka **Edge Add-ons** → cari **Tampermonkey** → **Get**.
2. Buka `edge://extensions` → nyalakan **Developer mode** (kiri bawah).
3. Klik **Details** pada Tampermonkey → nyalakan **Allow user scripts** (jika ada).

> Kalau tombol *Get* abu-abu atau muncul tulisan *managed by your organization*, berarti diblok policy IT kantor.

### 3.2 Pasang script

1. Klik ikon Tampermonkey → **Dashboard** → tombol **＋** (Create a new script).
2. Hapus semua isi bawaan → paste seluruh isi file `sygap-ticket-picker.user.js` → **Ctrl+S**.
3. Pastikan baris berikut ada di bagian atas:
   ```
   // @match        https://sygap.telkom.co.id/*
   ```
4. Buka / refresh (**F5**) tab SYGAP. Panel **Ticket Picker vX.Y.Z** muncul di pojok kanan bawah.

### 3.3 Update ke versi baru

Dashboard Tampermonkey → klik **SYGAP Ticket Picker** → **Ctrl+A** → Delete → paste versi baru → **Ctrl+S** → **F5** di tab SYGAP.
Cek nomor versi di header panel. Setting, slot PIC, dan giliran **tetap tersimpan**.

### 3.4 Pengaturan Edge yang disarankan (penting untuk shift malam)

| Pengaturan | Lokasi | Nilai |
|---|---|---|
| Sound | 🔒 di kiri URL → Permissions for this site | **Allow** |
| Media autoplay | sama | **Allow** |
| Notifications | sama | **Allow** |
| Sleeping tabs | Settings → System and performance → Sleeping tabs → *Never put these sites to sleep* | tambahkan `sygap.telkom.co.id` |
| Power & sleep | Windows Settings | **Never sleep** saat dicolok charger |

> Tanpa izin *Sound/Autoplay*, bunyi alarm bisa tidak keluar setelah halaman di-reload (notifikasi pop-up tetap muncul).

---

## 4. Mengenal panel

```
┌─────────────────────────────────────────┐
│ ● Ticket Picker v0.5.4    🧪 DRY RUN  ▾ │  ← klik header untuk lipat/buka
├─────────────────────────────────────────┤
│ [            ▶ START              ]     │
│ [ 🧪 Dry Run ][ ⚡ Auto ]               │
│                                         │
│ SHIFT     [Shift Malam ▾] ＋ 🗑         │
│ L1 · INC & REQ   ① [nama ▾] … ④         │
│ L2 · TAS         ① [nama ▾] ②           │
│ Giliran berikutnya: L1: … | L2: …       │
│ STATUS    (indikator kesehatan script)  │
│ ▸ ⚙️ Pengaturan                         │
│ ▸ 👥 Kelola anggota tim                 │
│ [ log ]                                 │
└─────────────────────────────────────────┘
```

| Elemen | Fungsi |
|---|---|
| **● (titik)** | Hijau = picker aktif, abu-abu = mati |
| **START / STOP** | Menyalakan / mematikan picker |
| **Dry Run / Auto** | Lihat [bagian 8](#8-mode-dry-run-vs-auto) |
| **Shift** | Pilih preset shift. **＋** tambah preset, **🗑** hapus preset |
| **Slot L1 (1–4)** | PIC untuk INC & REQ. Slot *— kosong —* dilewati |
| **Slot L2 (1–2)** | PIC untuk TAS |
| **Giliran berikutnya** | Siapa yang akan dapat tiket berikutnya |
| **Status** | Indikator apakah script bisa membaca halaman |
| **Log** | Catatan semua aktivitas (60 baris terakhir) |

### ⚙️ Pengaturan

| Item | Fungsi |
|---|---|
| Refresh list setiap … detik | Interval refresh (default 30, minimal 10) |
| Cara refresh | **reload halaman (F5)** (default) atau *reload data tabel saja* |
| Isi Work Progress Note (INC) | Teks catatan INC (default `wip`) |
| ↺ Mulai giliran dari 1 | Tiket berikutnya diberikan ke slot 1 |
| 🔔 Tes bunyi | Tes notifikasi & suara |
| 🧹 Reset riwayat tiket | Script "lupa" tiket yang pernah diproses (dipakai saat testing) |
| 🩺 Copy diagnosa | Salin laporan teknis ke clipboard untuk troubleshooting |

### 👥 Kelola anggota tim

Daftar nama yang muncul di dropdown slot. Daftar awal sudah diisi di source code (`DEFAULT_SETTINGS.members`), dan bisa diubah lewat panel. Perubahan dari panel tersimpan di storage Tampermonkey pada browser masing-masing.

Format **satu baris satu orang**: `NIK - Nama`

```
12345678 - NAMA ANGGOTA SATU
23456789 - NAMA ANGGOTA DUA
```

- NIK **harus sama persis** dengan yang tampil di dropdown SYGAP, karena NIK dipakai untuk mencari & mencocokkan.
- Isi **Anggota L1** (untuk INC & REQ) dan **Anggota L2** (untuk TAS) terpisah, lalu klik **💾 Simpan anggota**.

---

## 5. Cara pakai harian

### Awal shift

1. Login SYGAP → buka halaman **Home** (yang ada kolom *Search Assigne / Request ID / Parent Request ID*).
2. Pastikan filter di atas tabel: **OPEN** dan **Show All**.
3. Di panel, pilih **Shift** yang sedang berjalan.
4. Cek slot **L1** dan **L2** sudah sesuai orang yang bertugas (ubah dropdown kalau perlu — langsung tersimpan).
   Kalau ada anggota baru atau perubahan, edit di **👥 Kelola anggota tim**.
5. Cek kotak **Status**: semua ✅ dan *Tiket terbaca* > 0 (kalau memang ada tiket).
6. Klik **▶ START**. Titik di header berubah hijau.

### Selama shift

- Biarkan tab SYGAP terbuka (boleh pindah tab / aplikasi lain).
- Halaman akan reload otomatis tiap 30 detik — itu normal.
- Saat tiket diambil: bunyi beep + notifikasi + log `✅ … di-pick ke …`.
- Jika gagal 2 kali: **alarm panjang** + notifikasi *Pick manual!* → ambil tiket itu secara manual.

### Akhir shift / ganti shift

- Ganti **Shift** ke preset berikutnya (giliran otomatis mulai dari slot 1), atau
- Klik **⏸ STOP** jika tidak dipakai.

---

## 6. Alur per tipe tiket

Tiket dikenali dari awalan nomor tiket (`INC…`, `REQ…`, `TAS…`).

### INC — Incident

| # | Langkah | Elemen |
|---|---|---|
| 1 | Pilih **Solver** = L1 sesuai giliran | dropdown Select2 |
| 2 | Klik **Work Progress** (tombol hijau di footer) | tombol |
| 3 | Modal *Work Progress* muncul → isi **Work Progress Note** = `wip` | CKEditor |
| 4 | Klik **Work Progress** di dalam modal | tombol (final) |

Jika tombol *Work Progress* tidak ada di footer → tiket dianggap sudah diambil orang → **dilewati**.

### REQ — Request Fulfillment

| # | Langkah | Elemen |
|---|---|---|
| 1 | Pilih **Request Coordinator** = L1 sesuai giliran | `#id_coordinator` (Select2) |
| 2 | Klik **Next Stage** | tombol (final) |

> Bukan *Request Coordinator Group* — field itu tidak disentuh.

### TAS — Task

| # | Langkah | Elemen |
|---|---|---|
| 1 | Modal **Task Info** terbuka | modal |
| 2 | Pilih **Assign To** = L2 sesuai giliran | dropdown |
| 3 | Ubah **Status** = Work In Progress | dropdown |
| 4 | Klik **Submit** | tombol |
| 5 | Popup *Are you sure* → klik **Yes** | SweetAlert2 (final) |

Task **tidak** mengisi Notes.

---

## 7. Aturan giliran PIC (round-robin)

- Giliran berjalan sesuai **nomor slot** (1 → 2 → 3 → 4), slot kosong dilewati, lalu kembali ke 1.
- **INC dan REQ memakai satu antrian L1 bersama.**
  Contoh L1 = Andi, Budi: INC → Andi, REQ → Budi, INC → Andi, …
- **TAS memakai antrian L2 sendiri.**
- Giliran **tersimpan** walau halaman di-reload atau browser ditutup.
- Giliran **direset ke slot 1** saat: ganti preset shift, mengubah isi slot, atau klik *↺ Mulai giliran dari 1*.
- Giliran hanya maju jika tiket **berhasil** diproses (mode Auto).

---

## 8. Mode Dry Run vs Auto

| | 🧪 Dry Run | ⚡ Auto |
|---|---|---|
| Deteksi & buka tiket | ✅ | ✅ |
| Isi form (PIC, status, notes) | ✅ | ✅ |
| Klik tombol final | ❌ — diberi **garis merah**, kamu yang klik | ✅ otomatis |
| Kembali ke Home | ❌ manual | ✅ otomatis |
| Giliran PIC maju | ❌ | ✅ |

**Wajib:** setiap tipe tiket (INC, REQ, TAS) **lolos Dry Run minimal sekali** sebelum memakai Auto.
Saat pindah ke Auto akan muncul konfirmasi.

---

## 9. Membaca kotak Status & Log

### Status

| Indikator | Arti ✅ | Jika ❌ |
|---|---|---|
| Kolom search | Sedang di halaman Home | Normal jika sedang di halaman detail tiket |
| Header tabel | Kolom Request ID & Status terbaca | Bukan di Home, atau tampilan tabel berubah |
| Refresh ringan | Bisa reload data tabel tanpa F5 | Tidak masalah — reload halaman tetap jalan |
| Kolom Assignee | Kolom Assignee terbaca | Tiket yang sudah ada assignee bisa ikut terambil — laporkan |
| Tiket terbaca | Jumlah tiket di tabel | 0 padahal ada tiket → laporkan |
| ASSIGNED | Jumlah tiket ASSIGNED | — |
| Fase | `idle` / `working` / `returning` | — |

### Log yang umum

| Log | Arti |
|---|---|
| `▶️ ON (DRY, Shift Malam)` | Picker dinyalakan |
| `🔄 Refresh list (reload halaman)` | Refresh berkala |
| `Tiket baru INC… (INC) → membuka` | Tiket ASSIGNED ditemukan |
| `INC…: halaman detail terbuka, mulai isi form` | Sudah di halaman tiket |
| `INC…: pilih Solver 400… - NAMA` | Sedang memilih PIC |
| `🧪 DRY RUN INC…: form terisi …` | Dry Run selesai, tinggal klik tombol bergaris merah |
| `✅ INC… di-pick ke 400… - NAMA` | Berhasil (Auto) |
| `⏭️ INC… dilewati` | Tiket sudah diambil orang lain |
| `❌ INC… gagal (percobaan 1): …` | Gagal, akan dicoba sekali lagi |
| `❌ … (percobaan 2)` + alarm | Gagal permanen → **pick manual** |

---

## 10. Troubleshooting

| Gejala | Penyebab umum | Solusi |
|---|---|---|
| Dropdown slot kosong / tertulis *Belum ada anggota* | Daftar anggota kosong | Isi di 👥 Kelola anggota tim |
| Panel tidak muncul | `@match` salah / Developer mode mati | Cek `@match`, aktifkan Developer mode & *Allow user scripts*, F5 |
| Panel muncul tapi tidak ada aksi | Picker **STOP** | Klik START (titik harus hijau) |
| Versi di header masih lama | Script belum tersimpan | Ulangi update (3.3), Ctrl+S, F5 |
| Tiket terbaca = 0 | Bukan di Home / filter berubah | Buka Home, filter **OPEN** + **Show All** |
| Tiket terbuka lalu diam | Script versi < 0.4.4 | Update ke versi terbaru |
| `Gagal pilih Solver / Request Coordinator …` | Dropdown tidak terbaca | Kirim **🩺 Copy diagnosa** dari halaman tiket itu |
| `Field … tidak ketemu` | Label / ID berubah | Kirim diagnosa |
| `Tombol … tidak ketemu` | Teks tombol berubah | Kirim diagnosa + screenshot |
| Tiket tidak diproses ulang setelah test | Sudah tercatat di riwayat | ⚙️ → **🧹 Reset riwayat tiket** |
| Tidak ada bunyi | Izin Sound/Autoplay | Lihat 3.4, lalu **🔔 Tes bunyi** |
| Script berhenti tengah malam | Sesi login SYGAP habis | Login ulang → kembali ke Home (picker lanjut sendiri) |

### Mengirim laporan diagnosa

1. Di halaman tempat masalah terjadi → ⚙️ Pengaturan → **🩺 Copy diagnosa**.
2. Paste hasilnya. Laporan berisi: versi, setting, state, pembacaan tabel, field PIC, tombol yang terlihat, rekaman dropdown terakhir yang gagal, dan 15 baris log terakhir.

> Laporan berisi NIK & nama anggota tim. Samarkan jika akan dibagikan ke luar tim.

---

## 11. Catatan teknis

### 11.1 Cara membaca tiket

- Halaman Home memakai **DataTables**; judul kolom dan isi tabel berada di **dua `<table>` terpisah**.
- Karena itu kolom dicocokkan berdasarkan **posisi horizontal** judul *Request ID*, *Status*, dan *Assignee* di layar, lalu sel di bawahnya dibaca.
- Nomor tiket dikenali dengan regex `\b(INC|REQ|TAS)\d{6,}[A-Z0-9]*`.
- Kandidat = `Status == ASSIGNED` **dan** Assignee kosong **dan** belum ada di riwayat. Yang diambil **baris paling bawah** (paling lama).

### 11.2 Dropdown Select2

Field PIC di SYGAP memakai **Select2 v4** dengan data dari server (`/handle_ajax/getSupportGroupMember`).

```html
<select id="id_coordinator" class="... select2 select2-hidden-accessible">  ← asli, disembunyikan
<span class="select2 select2-container">                                    ← tampilan, di SEBELAHNYA
  <span class="select2-selection" role="combobox">
    <span id="select2-id_coordinator-container" title="NIK - NAMA">…</span>
```

Urutan yang dilakukan script:

1. Ambil `<select>` (lewat ID jika diketahui, jika tidak lewat teks label).
2. Tunggu Select2 siap (`$(sel).data('select2')`).
3. `$(sel).select2('open')` → ketik **NIK** di `.select2-search__field` (cadangan: 2 kata pertama nama).
4. Tunggu opsi `.select2-results__option` yang mengandung NIK → `trigger('mouseup')`.
5. Verifikasi lewat atribut `title` di `#select2-<id>-container`.

### 11.3 Konfigurasi di dalam script (`CFG`)

| Kunci | Isi |
|---|---|
| `ids.reqPic` | `id_coordinator` |
| `ids.incPic` | *(belum diisi — dicari lewat label "Solver")* |
| `ids.taskPic` | *(belum diisi — dicari lewat label "Assign To")* |
| `labels.*` | Teks label field |
| `text.*` | Teks tombol / judul modal (regex) |
| `tickMs` | 2000 ms |
| `ticketTimeoutMs` | 120000 ms per tiket |
| `maxAttempts` | 2 |

Untuk mengetahui ID dropdown Select2 di sebuah halaman, jalankan di Console:

```js
[...document.querySelectorAll('select.select2-hidden-accessible')]
  .map(s => s.id + '  →  ' + (document.getElementById('select2-' + s.id + '-container')?.title || '(kosong)'))
```

### 11.4 Penyimpanan

| Data | Tempat |
|---|---|
| Daftar anggota awal | Source code (`DEFAULT_SETTINGS.members`) |
| Setting, preset, anggota hasil edit | Tampermonkey storage (`settings`) |
| Giliran | Tampermonkey storage (`ptr`) |
| Riwayat tiket (3 hari) | Tampermonkey storage (`done`, `attempts`) |
| Fase proses | Tampermonkey storage **+ sessionStorage** (agar tidak hilang saat pindah halaman) |
| Log (60 baris) | Tampermonkey storage (`log`) |

---

## 12. Batasan & hal yang perlu diperhatikan

- Script **hanya melihat tiket yang tampil di tabel Home**. Tiket di halaman pagination berikutnya atau filter lain tidak terdeteksi.
- **Tidak bisa login sendiri.** Jika sesi habis, script diam sampai kamu login ulang (deteksi sesi habis belum ada).
- Laptop harus menyala, tidak sleep, dan tab SYGAP tetap terbuka.
- Bergantung pada tampilan SYGAP. Jika label, ID, atau teks tombol diubah developer SYGAP, script perlu disesuaikan.
- Script meng-assign tiket **atas nama orang lain** — pastikan anggota shift mengetahuinya.
- Gunakan sesuai kebijakan internal.

### Status pengujian

| Tipe | Deteksi | Pilih PIC | Tombol final |
|---|---|---|---|
| REQ | ✅ | ✅ (diuji via Console) | ⏳ belum diuji |
| INC | ✅ | ✅ (Solver terisi) | ⏳ isi note diperbaiki di v0.5.4 |
| TAS | ✅ | ⏳ belum diuji | ⏳ belum diuji |

---

## 13. Riwayat versi

| Versi | Perubahan |
|---|---|
| 0.1.0 | Versi awal: deteksi ASSIGNED, flow INC/REQ/TAS, panel, round-robin, Dry Run |
| 0.2.0 | Perbaikan input L1/L2 tertimpa, log refresh, kotak status & diagnosa |
| 0.3.x | Slot dropdown L1 (4) & L2 (2), daftar anggota terpisah L1/L2, Task tanpa Notes |
| 0.4.0 | Panel baru (Shadow DOM), setting tersimpan otomatis |
| 0.4.1 | Pembacaan tabel berdasarkan posisi kolom (header & isi tabel terpisah) |
| 0.4.2 | Log tidak mengecil, refresh via DataTables |
| 0.4.3 | Refresh default = reload halaman |
| 0.4.4 | Fase disimpan di sessionStorage (fix: berhenti setelah tiket dibuka) |
| 0.4.5 | REQ memakai **Request Coordinator** + tombol **Next Stage** |
| 0.4.6 | Diagnosa berisi info halaman detail & log |
| 0.4.7 | Dropdown dioperasikan via API Select2, cari NIK lalu nama, rekaman otomatis saat gagal |
| 0.4.8 | Fix: tampilan Select2 dicari di **sebelah** `<select>`, bukan di dalamnya; versi tampil di header |
| 0.4.9 | Field dicari lewat ID (`#id_coordinator`) dengan cadangan label |
| 0.4.10 | Menunggu Select2 selesai dipasang sebelum dipakai |
| 0.5.1 | Dokumentasi tanpa data anggota (daftar anggota awal tetap di source code) |
| 0.5.2 | Tombol Export/Import daftar anggota dihapus |
| 0.5.3 | Penambahan anggota L1 |
| 0.5.4 | Fix INC: editor CKEditor dicari di **sebelah** `<textarea>` (Work Progress Note) |