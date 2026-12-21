# Hotel QR Menu & Guest Wi-Fi Captive Portal

A lightweight, zero-dependency, offline-first module combining a mobile-first **QR Digital Menu** and a **Guest Wi-Fi Captive Portal** with real **MikroTik RouterOS** integration.

## Why This Architecture
- **Zero external runtime dependencies**: Runs natively on Node.js (`>=22.5`, using built-in `node:http`, `node:sqlite`, `node:crypto`, `node:zlib`).
- **Ultra-fast FCP**: Guest pages (`/menu`, `/m/:zone`, `/wifi`) are server-rendered with inlined critical CSS (~2.5 KB), gzipped on the wire, and enhanced by a Service Worker (`public/sw.js`) for offline menu resilience.
- **Honest Captive Portal Integration**: Wi-Fi internet access is enforced by the router, never faked by a webpage. Supports:
  - **MikroTik RouterOS HTTP-CHAP + REST API** (`mikrotik-chap` / `mikrotik-api`)
  - **Downloadable `login.html`** redirect template & **Walled Garden CLI script** so `/menu` and `/m/:zone` work **without internet access**
  - **Local Simulation Mode** (`simulation`) for standalone development/testing without router hardware.
- **Built-in QR Code Engine**: Pure JavaScript ISO/IEC 18004 QR generator (`src/qr.js`) producing crisp SVG, downloadable PNG, and printable Table Tent cards (`/admin/print-qr`).

## Quick Start
```bash
cd hotel-portal
npm start
```
Default URLs (port `3100`, configurable via `PORT`):
- **Digital Menu**: `http://localhost:3100/menu` (or table QR: `http://localhost:3100/m/pool-cabana-2`)
- **Guest Wi-Fi Portal**: `http://localhost:3100/wifi`
- **Admin Dashboard**: `http://localhost:3100/admin` (default login: `admin` / `hotel2026`)

## PMS / Main Hotel System Integration
Configure your hotel's main system webhook in **Admin -> PMS Integration & Settings**, or call the standardized REST API using header `X-Portal-Key`:
- `GET /api/integration/summary`
- `GET /api/integration/menu`
- `GET /api/integration/orders`
- `POST /api/integration/vouchers` (issue room Wi-Fi passes automatically on check-in)

## Testing
```bash
npm test
```
