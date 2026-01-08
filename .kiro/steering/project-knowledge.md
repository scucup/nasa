# NATA SYSTEM HVAC - Project Knowledge

## Overview
Aplikasi ini adalah sistem manajemen HVAC yang dibuat menggunakan tools vibecoding dari anything.com dengan database Neon DB.

## Tech Stack
- **Framework**: React Router + Hono Server
- **Database**: Neon DB (PostgreSQL serverless)
- **Auth**: Auth.js dengan custom Neon Adapter
- **UI**: Chakra UI, Tailwind CSS
- **State**: Zustand, TanStack Query

## Database Configuration

### Connection
- File konfigurasi: `apps/web/.env`
- Environment variable: `DATABASE_URL`
- Driver: `@neondatabase/serverless`
- Adapter: `apps/web/__create/adapter.ts`

### Migration System
- File: `/apps/web/src/app/api/utils/migrations.js`
- Total: 15 migrations

#### Endpoints
| Method | Endpoint | Deskripsi |
|--------|----------|-----------|
| POST | `/api/migrations/run` | Jalankan migrasi |
| GET | `/api/migrations/export` | Download SQL schema |
| GET | `/api/migrations/audit` | Health check database |

## Database Schema (20 Tables)

### Auth Tables (4)
- `auth_users` - Data user
- `auth_accounts` - Provider accounts (credentials, OAuth)
- `auth_sessions` - Session management
- `auth_verification_token` - Email verification

### Master Data (2)
- `materials` - Data material/bahan
- `company_settings` - Pengaturan perusahaan

### CRM (1)
- `customers` - Data pelanggan

### Sales (3)
- `quotations` - Penawaran harga
- `quotation_line_items` - Item penawaran
- `quotation_scope_work` - Scope pekerjaan

### Projects (6)
- `projects` - Data proyek
- `material_requests` - Permintaan material
- `material_request_items` - Item permintaan material
- `approval_workflows` - Alur persetujuan
- `project_costs` - Biaya proyek
- `project_labor` - Tenaga kerja proyek

### Financial (3)
- `invoices` - Faktur
- `invoice_line_items` - Item faktur
- `payments` - Pembayaran

### Reports (1)
- `project_reports` - Laporan proyek

## Export SQL Schema
```javascript
// Via browser (login as leader)
fetch('/api/migrations/export')
  .then(r => r.blob())
  .then(blob => {
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'database-schema.sql';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  });
```

## Migrasi ke Neon DB Baru

### Langkah-langkah:
1. Buat project di [Neon Console](https://console.neon.tech)
2. Copy connection string
3. Update `apps/web/.env` dengan DATABASE_URL baru
4. Export schema dari database lama via `/api/migrations/export`
5. Import schema ke database baru
6. Jalankan `/api/migrations/run` untuk memastikan semua migrasi applied

### Format Connection String Neon:
```
postgresql://[user]:[password]@[host].neon.tech/[database]?sslmode=require
```
