# Panduan Full Endpoint Testing & Dokumentasi di Apidog — Kabiru Backend v2.0

Panduan ini memanfaatkan **2 sumber yang saling melengkapi** agar Apidog memiliki dokumentasi API yang selalu sinkron **sekaligus** skenario uji otomatis untuk seluruh **71 endpoint HTTP** (+ `/docs`, `/docs-json`, dan 6 skenario negatif OWASP/RBAC = **84 request**).

---

## 1. Prasyarat Backend Lokal

Pastikan seluruh stack lokal berjalan di folder `kabiru-web-backend`:

```bash
# 1. Pastikan PostgreSQL & Redis Up (healthy)
docker compose up -d
docker compose ps

# 2. Pastikan database seed sudah tersedia (admin, guru, dev, siswa @kabiru.id / password123)
# 3. Jalankan seluruh microservice + API Gateway
bun run start:dev
```

Cek cepat: buka `http://localhost:3000/docs-json` — harus muncul JSON OpenAPI 3.0.

---

## 2. Workflow di Apidog (2 Import = Docs + Automated Tests)

### Langkah A — Import Spec Dokumentasi (Auto-Sync dari Swagger `/docs-json`)
1. Di proyek Apidog-mu, buka menu **Settings → Import Data → OpenAPI / Swagger**.
2. Pilih tab **URL Import** dan masukkan:
   ```text
   http://localhost:3000/docs-json
   ```
3. Klik **Confirm** → Apidog otomatis membuat seluruh **71 endpoint** terkelompok rapi ke 8 folder domain (`Health`, `Auth & MFA`, `Users & Profile`, `Learning (Student)`, `Learning (Authoring & Assets)`, `Game Module Studio`, `AI Service`, `Progress & Gamification`) lengkap dengan schema `ApiSuccessEnvelope` & `ApiErrorEnvelope`.
4. *(Tip Sync)* Simpan URL ini di fitur **Sync** Apidog — setiap kali ada endpoint baru di backend, cukup 1 klik *Sync* dan dokumentasi Apidog langsung terbarui.

---

### Langkah B — Import Koleksi Test Otomatis (84 Request Berurutan)
1. Buka **Settings → Import Data → Postman**.
2. Pilih file:
   ```text
   docs/kabiru-apidog-collection.postman_collection.json
   ```
3. Import ke proyek Apidog (bisa sebagai **APIs** atau langsung ke tab **Tests → Test Scenarios**).
4. Cek variabel default (sudah langsung cocok untuk backend lokal):

   | Variable | Default Lokal | Jika Nembak VPS |
   |---|---|---|
   | `host` | `http://localhost:3000` | `http://149.41.198.191:3000` |
   | `baseUrl` | `http://localhost:3000/v1` | `http://149.41.198.191:3000/v1` |
   | `adminEmail` | `admin@kabiru.id` | *(email admin VPS)* |
   | `teacherEmail` | `guru@kabiru.id` | *(akun guru VPS)* |
   | `devEmail` | `dev@kabiru.id` | *(akun dev VPS)* |
   | `studentEmail` | `siswa@kabiru.id` | *(akun siswa VPS)* |
   | `seedPassword` | `password123` | *(password masing-masing)* |

5. Jalankan folder **`00` → `09` secara berurutan** lewat **Tests → Run**:
   - **Folder `01`** otomatis login 4 role (`admin`, `teacher`, `developer`, `student`) dan menyimpan `adminToken`, `teacherToken`, `devToken`, `studentToken` ke collection variables.
   - **Folder `02`–`05`** otomatis menangkap `createdUserId`, `createdAssetId`, `createdSubjectId`, `createdTopicId`, `createdMaterialId`, `createdTestId`, `templateId`, `createdModuleId`, `createdVersionId` untuk dipakai di request berikutnya.
   - **Folder `05.14` & `08`** otomatis menghapus kembali data dummy Game Module & Learning (`Test → Material → Topic → Subject`) agar koleksi bisa dijalankan berulang kali secara bersih (*idempotent*).

---

### Langkah C — Publish Dokumentasi dari Apidog
1. Buka tab **Share Docs** di sidebar kiri Apidog.
2. Klik **+ New** → pilih scope seluruh folder hasil import OpenAPI `/docs-json`.
3. Aktifkan **Environment** (`Local` dan `VPS Staging/Prod`), lalu klik **Publish** untuk membagikan link dokumentasi ke tim FE.

---

## 3. Matriks Cakupan Pengujian (84 Request = 100% Endpoint)

| Folder | Jumlah Request | Cakupan Endpoint & Validasi |
|---|---:|---|
| **00. Health & Swagger Docs** | 5 | `/docs`, `/docs-json`, `/v1/health`, `/v1/ai/health`, `/v1/ai/ollama-status` |
| **01. Auth & MFA** | 14 | `username-availability`, `register`, `login` (4 role), `refresh`, `logout`, `google` (negative), `activate` (negative), `mfa/verify` (negative), `mfa/setup`, `mfa/enable` (negative), `mfa/disable` (negative) |
| **02. Users, Profile & Admin** | 9 | `users/me`, `students/me/profile`, `PATCH users/me/profile`, `GET/POST users`, `GET users/:id`, `PATCH users/:id/role`, `resend-activation`, `mfa/reset` |
| **03. Learning — Authoring & Assets** | 11 | `POST/GET assets`, `POST/PATCH subjects`, `POST/PATCH topics`, `POST/PATCH materials`, `GET materials/:id/authoring`, `POST/PATCH tests` |
| **04. Learning — Student & Progress** | 15 | `education-levels`, `subjects`, `curricula`, `topics`, `materials`, `materials?hasPractice=true`, `materials/:id` *(cek tidak bocor `answerKey`)*, `practices`, `quizzes`, `tests/:id`, `hints/1`, `POST quizzes/:id/submit`, re-verify progress naik, `challenges`, `badges` |
| **05. Game Module Studio & Player** | 14 | `GET templates`, `templates/:id`, `GET/POST/GET/PATCH/DELETE modules`, `POST/GET versions`, `PATCH config`, `PUT files` (developer), `reset-template-files`, `publish`, `GET player/:versionId` |
| **06. Progress & Gamification** | 2 | `POST progress/submissions`, `GET progress/leaderboard` |
| **07. AI Service** | 4 | `ai/generate`, `ai/submit`, `ai/hints`, `ai/chat` *(assertion toleran jika Ollama/Gemini offline di lokal)* |
| **08. Cleanup Authoring Data** | 4 | `DELETE tests/:id`, `materials/:id`, `topics/:id`, `subjects/:id` |
| **09. Security & RBAC Negative (OWASP)** | 6 | `401` tanpa token (`users/me`, `leaderboard`, `quizzes/:id/submit`) & `403` lintas role (`student → GET /users`, `admin → students/me/profile`, `student → POST /subjects`) |
| **Total** | **84** | **71/71 endpoint HTTP + `/docs` + `/docs-json` + 6 OWASP RBAC cases** |
