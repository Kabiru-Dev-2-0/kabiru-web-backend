# Sistematika Autentikasi & Otorisasi Kabiru Backend

Dokumen ini menjelaskan arsitektur autentikasi, manajemen token JWT, integrasi **Google OAuth 2.0 (SPA Authorization Code Flow)**, penyimpanan token di database PostgreSQL (`kabiru_auth`), serta mekanisme RBAC pada `kabiru-web-backend`.

---

## 1. Batas Tanggung Jawab Service

| Service | Peran dalam Autentikasi | Penyimpanan |
|---|---|---|
| **API Gateway** (`:3000`) | Entry point HTTP (`/v1/auth/*`), ekstraksi Bearer token, pemanggilan `auth.verify`, penegakan RBAC (`ADMIN_ROLES`, `AUTHORING_ROLES`), dan orkestrasi pembuatan profil ke `user-service`. | Stateless |
| **Auth Service** (`:4011` TCP) | Pemilik tunggal identitas kredensial (`app_user`), verifikasi password (`bcryptjs`), penukaran & verifikasi Google OAuth (`oauth_account`), penerbitan JWT Kabiru, serta rotasi/revokasi refresh token (`refresh_token`). | PostgreSQL `kabiru_auth` |
| **User Service** (`:4012` TCP) | Pemilik data profil aplikasi (`fullName`, `schoolName`, `educationLevel`, `phone`, `avatarUrl`). Disinkronkan secara idempotent oleh Gateway setelah register / login Google. | Profil pengguna |

---

## 2. Skema Database (`kabiru_auth`)

Didefinisikan di [apps/auth-service/prisma/schema.prisma](../apps/auth-service/prisma/schema.prisma) dengan isolated Prisma client (`node_modules/.prisma/auth-client`) agar tidak bentrok dengan service lain di monorepo.

```mermaid
erDiagram
    app_user ||--o{ oauth_account : "has many"
    app_user ||--o{ refresh_token : "has many"

    app_user {
        uuid id PK
        varchar email UK "lowercase normalized"
        varchar username UK "nullable, lowercase"
        text password_hash "nullable (Google-only LMS)"
        varchar full_name
        text avatar_url
        text school_name "registration profile snapshot"
        text education_level "registration profile snapshot"
        boolean email_verified
        user_role role "student|teacher|admin|developer"
        boolean is_active
        boolean must_change_password "Fase 2 dashboard onboarding"
        boolean mfa_enabled "Fase 2 dashboard MFA"
        text mfa_secret_enc "Fase 2 AES-256-GCM"
        timestamptz created_at
        timestamptz updated_at
        timestamptz deleted_at "soft-delete"
    }

    oauth_account {
        uuid id PK
        uuid user_id FK
        oauth_provider provider "google"
        varchar provider_account_id "Google sub"
        text access_token_enc "AES-256-GCM"
        text refresh_token_enc "AES-256-GCM"
        varchar token_type
        text scope
        timestamptz token_expires_at
        timestamptz created_at
        timestamptz updated_at
    }

    refresh_token {
        uuid id PK "jti claim"
        uuid user_id FK
        uuid family_id "token rotation family"
        char token_hash UK "SHA-256 hex"
        timestamptz expires_at
        timestamptz revoked_at
        uuid replaced_by_token_id
        timestamptz created_at
    }
```

---

## 3. Alur Autentikasi

### A. Google OAuth 2.0 — SPA Authorization Code Flow (Opsi B)

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant FE as Frontend (Next.js / React)
    participant Google as Google OAuth 2.0
    participant GW as API Gateway (/v1/auth/google)
    participant Auth as Auth Service (TCP :4011)
    participant DB as Postgres (kabiru_auth)
    participant UserSvc as User Service (TCP :4012)

    User->>FE: Klik "Masuk dengan Google"
    FE->>Google: Popup OAuth (flow: auth-code, scope: openid email profile)
    Google-->>FE: authorization code
    FE->>GW: POST /v1/auth/google { code }
    GW->>Auth: TCP auth.google { code }
    Auth->>Google: OAuth2Client.getToken(code, redirect_uri="postmessage")
    Google-->>Auth: { id_token, access_token, refresh_token, expiry_date, scope }
    Auth->>Google: verifyIdToken(id_token, audience=GOOGLE_CLIENT_ID)
    Auth->>Auth: Validasi email_verified === true
    Auth->>Auth: Enkripsi access_token & refresh_token (AES-256-GCM)
    Auth->>DB: Transaction: Upsert app_user + oauth_account + create refresh_token (SHA-256)
    Auth-->>GW: { userId, email, fullName, avatarUrl, role, accessToken, refreshToken, expiresIn, isNewUser }
    GW->>UserSvc: TCP user.profile.create (idempotent sync profil + avatarUrl)
    GW-->>FE: 200 OK { data: { ... }, meta: { requestId } }
```

**Aturan Account Linking, Pemisahan Kebijakan LMS vs Dashboard, & Penyimpanan Token Google:**
- **LMS Siswa (`student`):** Boleh daftar mandiri via email/password maupun Google OAuth.
- **Dashboard (`teacher`, `developer`, `admin`):** **Tidak diizinkan** login melalui Google OAuth (`403 AUTH_GOOGLE_NOT_ALLOWED_FOR_ROLE`). Wajib login via email/username & password (+ MFA pada Fase 2).
- Jika Google `sub` (`provider_account_id`) sudah ada di `oauth_account`, token Google diperbarui. Jika Google tidak mengirim `refresh_token` baru saat login ulang, `refresh_token_enc` lama **dipertahankan**.
- Jika Google `sub` belum ada tetapi `email` siswa sudah terdaftar sebelumnya (email/password), akun ditautkan ke `app_user` tersebut **hanya jika `email_verified === true`**.
- Jika akun benar-benar baru, `role` selalu ditetapkan ke `student` (OWASP A01).

---

### B. Verifikasi Request Terproteksi & RBAC

```mermaid
sequenceDiagram
    participant Client
    participant GW as API Gateway
    participant Auth as Auth Service
    participant Target as Downstream Service

    Client->>GW: Request + Header "Authorization: Bearer <accessToken>"
    GW->>Auth: TCP auth.verify { accessToken }
    Auth->>Auth: Verify JWT pakai JWT_ACCESS_SECRET & cek type === "access"
    Auth-->>GW: { valid: true, userId, role }
    GW->>GW: Cek allowedRoles (RBAC)
    GW->>Target: TCP pattern + meta.actor { userId, role }
    Target-->>GW: Result
    GW-->>Client: 200 OK { data, meta }
```

---

### C. Refresh Token Rotation & Reuse Detection

```mermaid
sequenceDiagram
    participant Client
    participant GW as API Gateway
    participant Auth as Auth Service
    participant DB as Postgres (kabiru_auth)

    Client->>GW: POST /v1/auth/refresh { refreshToken }
    GW->>Auth: TCP auth.refresh { refreshToken }
    Auth->>Auth: Verify JWT pakai JWT_REFRESH_SECRET & hash SHA-256
    Auth->>DB: Cari refresh_token berdasarkan token_hash
    alt Token sudah pernah di-revoke (Reuse Detected!)
        Auth->>DB: Revoke SEMUA token dalam family_id yang sama
        Auth-->>GW: 401 AUTH_INVALID_TOKEN
    else Token valid & aktif
        Auth->>DB: Transaction: Buat token baru (family_id sama) & revoke token lama
        Auth-->>GW: { userId, role, accessToken, refreshToken, expiresIn }
    end
```

---

## 4. Desain Keamanan Token

| Jenis Token | Masa Berlaku | Mekanisme Pengamanan |
|---|---|---|
| **Kabiru Access Token (JWT)** | `15 menit` (`900s`) | Ditandatangani dengan `JWT_ACCESS_SECRET` (terpisah dari refresh secret), klaim `type: "access"`. Stateless, tidak disimpan di DB. |
| **Kabiru Refresh Token (JWT)** | `7 hari` | Ditandatangani dengan `JWT_REFRESH_SECRET`, klaim `type: "refresh"` + `jti`. Disimpan di DB sebagai **hash SHA-256** (`token_hash`) dengan `family_id` untuk rotasi & deteksi replay. |
| **Google Access & Refresh Token** | Sesuai Google (`expiry_date`) | Dienkripsi **at-rest** memakai **AES-256-GCM** (`v1:<iv>:<authTag>:<ciphertext>`) dengan key 32-byte dari `TOKEN_ENCRYPTION_KEY`. IV acak 96-bit per enkripsi + integrity check `authTag`. |
| **Password Lokal** | — | Di-hash dengan `bcryptjs` (cost factor `10`). Nullable untuk user yang mendaftar khusus lewat Google. |

---

## 5. Daftar Endpoint Auth (API Gateway `/v1`)

| Method | Endpoint | Akses | Request Body | Fungsi |
|---|---|---|---|---|
| `POST` | `/v1/auth/register` | Publik | `{ email, password, username, schoolName?, educationLevel?, avatarUrl? }` | Registrasi akun baru (role otomatis `student`) + sinkronisasi profil. |
| `GET` | `/v1/auth/username-availability?username=...` | Publik | — | Memeriksa ketersediaan username (case-insensitive). |
| `POST` | `/v1/auth/login` | Publik | `{ email, password }` | Login dengan email & password. |
| `POST` | `/v1/auth/google` | Publik | `{ code, redirectUri? }` | Login / registrasi dengan Google Authorization Code (Opsi B) + simpan token Google terenkripsi. |
| `POST` | `/v1/auth/refresh` | Publik | `{ refreshToken }` | Rotasi refresh token → pasangan `accessToken` & `refreshToken` baru. |
| `POST` | `/v1/auth/logout` | Publik | `{ refreshToken }` | Mencabut (`revoked_at`) refresh token di database secara idempotent. |

### Kode Error Utama Auth
- `400 VALIDATION_ERROR` — Input tidak lengkap, format email/password salah, atau `redirectUri` di luar whitelist.
- `401 AUTH_INVALID_CREDENTIALS` — Email atau password salah.
- `401 AUTH_INVALID_TOKEN` — Access/refresh token tidak valid, kedaluwarsa, atau sudah dicabut.
- `401 AUTH_GOOGLE_EXCHANGE_FAILED` / `AUTH_GOOGLE_INVALID_TOKEN` — Code Google gagal ditukar atau `id_token` tidak valid.
- `403 AUTH_EMAIL_NOT_VERIFIED` — Akun Google belum memiliki email terverifikasi.
- `403 AUTH_GOOGLE_NOT_ALLOWED_FOR_ROLE` — Akun dashboard (`teacher`/`developer`/`admin`) mencoba login via Google OAuth.
- `403 AUTH_ACCOUNT_INACTIVE` — Akun dinonaktifkan (`is_active = false`) atau dihapus (`deleted_at != null`).
- `409 AUTH_EMAIL_TAKEN` — Email sudah terdaftar saat registrasi lokal.
- `409 AUTH_USERNAME_TAKEN` — Username sudah digunakan saat registrasi lokal.
- `503 AUTH_GOOGLE_NOT_CONFIGURED` — Env `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` belum terpasang.

---

## 6. Roadmap Fase 2 — Dashboard Account Request, Activation Link & MFA

Setelah Fase 1 terverifikasi, alur khusus akun Dashboard (`teacher`, `developer`) akan dibangun di atas kolom yang sudah disiapkan pada `app_user` (`must_change_password`, `mfa_enabled`, `mfa_secret_enc`):

1. **Request Account & Admin Approval (`account_request`):**
   - Calon Guru/Developer mengajukan permintaan akun → Admin meninjau (`approve` / `reject`).
2. **One-Time Activation Link (OWASP Best Practice):**
   - Saat di-approve, backend membuat akun `app_user` (`is_active = false`, `must_change_password = true`) dan mengirim **email berisi Activation Link sekali pakai** (`/activate?token=...`, TTL 24 jam) sehingga password tidak pernah melintas dalam bentuk plaintext di email.
3. **Login 2-Tahap dengan MFA:**
   - Login dashboard menghasilkan temporary `mfaToken` (5 menit) sebelum diverifikasi dengan MFA (TOTP / Email OTP) untuk menerbitkan `accessToken` + `refreshToken`.
4. **First-Login Credential Enforcement:**
   - API Gateway memblokir endpoint dashboard (`403 PASSWORD_CHANGE_REQUIRED`) selama `must_change_password = true` sampai user menyelesaikan setup password & profil awal.

---

## 6. Matriks RBAC (`packages/contracts`)

| Role | Hak Akses Utama |
|---|---|
| `student` | Akses belajar, practice, quiz, game player, submission, leaderboard, AI hints, profil sendiri. |
| `teacher` | Semua akses `student` + `AUTHORING_ROLES` (CRUD Subject/Topic/Material/Test, upload asset, Game Module Studio). |
| `developer` | Semua akses `AUTHORING_ROLES` (khususnya pengembangan custom Game Module & versioning). |
| `admin` | Akses penuh termasuk `ADMIN_ROLES` (`GET/POST /v1/users`, `PATCH /v1/users/:userId/role`). |

---

## 7. Konfigurasi Environment (`.env`)

```env
# Database khusus auth-service
AUTH_DATABASE_URL="postgresql://kabiru:<password>@localhost:5432/kabiru_auth?schema=public"

# JWT Secrets terpisah (min 32 bytes random hex: openssl rand -hex 32)
JWT_ACCESS_SECRET="<64-char-hex>"
JWT_REFRESH_SECRET="<64-char-hex-berbeda>"

# Enkripsi AES-256-GCM untuk token Google di DB (wajib tepat 32 bytes = 64 char hex)
TOKEN_ENCRYPTION_KEY="<64-char-hex>"

# Google OAuth 2.0 Credentials (Opsi B: SPA Auth Code Flow)
GOOGLE_CLIENT_ID="<client-id>.apps.googleusercontent.com"
GOOGLE_CLIENT_SECRET="<client-secret>"
GOOGLE_REDIRECT_URI="postmessage"
# Opsional jika frontend juga memakai callback URL non-popup (pisahkan koma):
# GOOGLE_ALLOWED_REDIRECT_URIS="postmessage,http://localhost:3001/auth/callback"
```

### Catatan Dev Mode Bypass
Header simulasi role (`x-dev-role`) di API Gateway **hanya aktif** bila kedua syarat terpenuhi:
`NODE_ENV !== 'production'` **DAN** `ENABLE_DEV_ACTOR_HEADERS=true`.
Di production, `compose.prod.yaml` secara eksplisit mengunci `ENABLE_DEV_ACTOR_HEADERS: "false"`.
