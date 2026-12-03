# SS Coding Plugin Store — Architecture & Hosting Evaluation

## Origin & Attribution
This project is cloned directly from the official `Acode-Foundation/acode.app` repository (`https://github.com/Acode-Foundation/acode.app`) and rebranded/redesigned into the **SS Coding Plugin Store** without rewriting the backend into PHP or inventing a custom marketplace from scratch.

Required open-source copyright and attribution (`MIT License`, Copyright © 2020 Ajit Kumar / Acode Foundation) are preserved in `LICENSE` and displayed in the site footer and `/about` page.

---

## Architecture Summary

### 1. Frontend Build System (`/client` -> `/public`)
- Framework/Runtime: `html-tag-js` JSX + SCSS compiled by **Webpack 5** (`webpack.config.js`).
- Build command: `npm run build` (`node ./dev/config p && webpack --mode production`) outputs bundled JS, CSS, compressed `.gz`/`.br` assets, fonts, and icons into `/public`.
- Design System: Centralized **Light Glassmorphism** theme tokens in `client/main.scss` (`:root` CSS custom properties `--ss-*` and `--page-*`) and `client/themes/light.js`, with a responsive sticky frosted-glass top navigation header and **no bottom navigation bar**.
- Direct Android App Handoff (`sscoding://`): Plugin detail pages (`client/pages/plugin/index.js`) expose a visible **Install in SS Coding** CTA launching:
  `sscoding://plugin/install?id=<id>&meta=<origin>/api/plugin/<id>&source=<origin>/api/plugin/download/<id>`
  plus a **Download ZIP** package link and a timed `1.4s` inline fallback helper if the SS Coding app does not intercept the URI scheme.

### 2. Backend Server (`/server`)
- Runtime: **Node.js** (`package.json` specifies `^24.11.0 || >=26.0.0`; verified locally compiling native modules and running on `v22.23.4`) + **Express 5.3** (`server/main.js`).
- Database: Embedded **SQLite** via native C++ addon **`better-sqlite3`** (`data/db.sqlite3`), schema & migrations in `server/entities/` and `server/migrations/`.
- Image & Package Processing:
  - `sharp` (libvips native binary) for dynamic Open Graph cards (`/og/default.png`, `/og/plugins.png`, `/og/plugin/:id.png`).
  - `jszip` + `express-fileupload` for plugin ZIP validation, storage (`data/plugins/`), and downloads.
  - Optional Rust `plugin_scanner` binary (`PLUGIN_SCANNER_BIN`) for security scanning plugin uploads/updates.
- Background Cron Jobs (`server/crons/`): Scheduled tasks using `cron` for DB cleanup, order reconciliation, earnings calculation, and sponsor expiration.
- Environment Configuration (`.env.example`):
  `PORT`, `HOST`, `SALT`, `NODE_ENV`, `ADMIN_*`, `EMAIL_*`, `GITHUB_*`, `GOOGLE_*`, `APPLE_*`, `TOKEN_ENCRYPTION_KEY`, `PG_*` (Razorpay), `BUCKET_*` (optional object storage), `PLUGIN_SCANNER_BIN`.

---

## InfinityFree Shared Hosting Compatibility Evaluation

**Verdict: The cloned `acode.app` / SS Coding Plugin Store full stack CANNOT run directly on InfinityFree shared hosting.**

### Specific Technical Limitations on InfinityFree:
1. **No Node.js Runtime**: InfinityFree only provides Apache + PHP + MySQL (`if0_*` cPanel shared hosting). It cannot execute `node ./server/main` (`Express 5.3`) or bind a long-running HTTP server on `PORT`.
2. **Native C++ Addons (`better-sqlite3`, `sharp`)**: Both rely on compiled native shared libraries (`.node` binaries + `libvips`), which require a full Node.js Linux environment / VPS / PaaS container rather than restricted shared PHP hosting.
3. **Database Engine Difference**: The cloned repository uses **SQLite** (`better-sqlite3` -> `data/db.sqlite3`) throughout `server/lib/db.js`, `server/entities/`, and `server/migrations/` — not MySQL (`mysqli`/`PDO`).
4. **No Background Cron Daemons or Rust Scanner Binary**: `server/crons/` runs inside the Node process, and `plugin_scanner` expects a native ELF binary (`PLUGIN_SCANNER_BIN`).
5. **Why Static `/public` Upload Alone Is Not Enough**: Uploading only the built `/public/` files to InfinityFree `htdocs` would NOT work standalone because `/plugins`, `/plugin/:id`, `/api/plugin/...`, `/plugin-icon/:id`, `/og/...`, authentication, uploads, and downloads are dynamically served by the Express backend.

### Recommended Deployment Architecture
- **Full Stack Node Host (Recommended)**: Deploy this entire repository (`npm ci && npm run build && npm start`) to a Node.js-capable host such as a Linux VPS (Nginx reverse proxy + PM2/systemd), Railway, Render, Fly.io, or DigitalOcean App Platform with persistent disk storage mounted at `/data`.
- **Legacy PHP Backup**: If you specifically need pure Apache + PHP + MySQL hosting on InfinityFree, your previous PHP implementation has been safely preserved (unmodified) inside `/storage/emulated/0/newapp/backups/php-plugin-store-backup/`.
