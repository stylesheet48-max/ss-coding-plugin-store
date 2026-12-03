# SS Coding Android IDE & Plugin Store — Integration, API v1, Security & Deployment Reference

## 1. End-to-End Architecture & Integration Map

```
+-------------------------------------+        HTTPS (REST / JSON / ZIP + SHA-256)       +----------------------------------------+
|  SS Coding Android IDE (Cordova)    | <----------------------------------------------> | SS Coding Plugin Store (Express 5.3)   |
|  Package: com.stylesheet.sscoding   |                                                  | Entry: app.js / server/main.js         |
|  Editor: CodeMirror 6 (cm)          |   Deep Links & Verified Android App Links:       | DB: SQLite via better-sqlite3          |
|  versionCode: 1011 (1.13.5)         |   - sscoding://plugin/(install|open|update)?id=  | Storage: data/plugins/, data/icons/,   |
|                                     |   - https://sscoding.app/plugin/<id>/install     |          data/import-workspaces/       |
|  - config.js (__SSC_STORE_BASE_URL__)|  - sscoding://auth/callback?code=...&state=... |                                        |
|  - polyfill.js (X-Requested-With,   |   - /.well-known/assetlinks.json                 | - server/apis/v1.js (/api/v1/*)        |
|    x-auth-token, credentials)       |                                                  | - server/apis/oauth.js (/oauth/github) |
|  - auth.js + Authenticator.java     |   System Browser (Custom Tabs + PKCE S256):      | - server/apis/plugin.js                |
|  - intent.js + System.java          |   /login?redirect=app&authFlow=app-code          | - server/apis/user.js                  |
|  - installPlugin.js / loadPlugin.js |     -> /oauth/github -> GitHub OAuth             | - server/apis/importStudio.js (Admin)  |
|  - checkPluginsUpdate.js            |     <- sscoding://auth/callback                  | - server/routes/apis.js (/api/* alias) |
+-------------------------------------+                                                  +----------------------------------------+
```

### Android Runtime Configuration (`Acode/src/lib/config.js`)
- Production base URL injected at build time via `SSC_STORE_BASE_URL` (default `https://sscoding.app`).
- Overridable at runtime for self-hosted testing via `localStorage.getItem('ssc_store_base_url')`.
- Canonical endpoints:
  - `BASE_URL`: Resolved store origin
  - `API_BASE`: `${BASE_URL}/api/v1`
  - `LEGACY_API_BASE`: `${BASE_URL}/api`
  - `STORE_URL`: `${BASE_URL}/plugins`
- Strict SSRF / untrusted origin checks: `isTrustedStoreUrl(url)` & `isStoreApiUrl(url)` verify parsed URL origin matches `BASE_URL` before attaching session credentials or fetching remote plugin archives.

---

## 2. Versioned API v1 Reference (`/api/v1/*`)

Legacy unversioned paths under `/api/*` remain mounted for backward compatibility; all new integrations use `/api/v1/*`.

### Health & Capabilities

#### `GET /api/v1/health`
- **Auth**: Public (`Cache-Control: no-store`)
- **200 OK**:
  ```json
  {
    "ok": true,
    "apiVersion": "v1",
    "service": "ss-coding-plugin-store",
    "origin": "https://sscoding.app",
    "authProvider": "github",
    "githubOAuthConfigured": true,
    "androidPackage": "com.stylesheet.sscoding",
    "apkDownloadUrl": "/download",
    "timestamp": "2026-12-03T02:50:00.000Z"
  }
  ```

---

### Plugin Catalog, Metadata, Downloads & Updates

#### `GET /api/v1/plugins` (`GET /api/v1/plugin`)
- **Auth**: Public (`type=owned` requires authenticated session)
- **Query Params**: `name`, `limit`, `page`, `orderBy` (`newest`, `downloads`, `rating`, `updated`), `type` (`featured`, `paid`, `free`, `owned`), `user`, `status` (admin/owner only)
- **200 OK**: Array of approved plugin metadata records.

#### `GET /api/v1/plugin/:id`
- **Auth**: Public for approved plugins (`status = 1`); pending/rejected/deleted require owner or admin session.
- **200 OK**: Plugin metadata record including `id`, `name`, `version`, `description`, `changelogs`, `contributors`, `license`, `min_version_code`, `supported_editor`, `price`, `owned` (when authenticated).
- **404 Not Found**: Unknown or unpublished plugin.

#### `GET /api/v1/app/install-info/:id`
Trusted pre-install metadata endpoint called by SS Coding Android before prompting the user.
- **Auth**: Optional session (computes `owned` for paid plugins). Unapproved plugins return `404` unless requested by owner/admin.
- **Query Params**:
  - `appVersionCode` (integer, optional, e.g. `1011`)
  - `editor` (string, optional: `cm` | `ace` | `all`)
- **200 OK**:
  ```json
  {
    "ok": true,
    "plugin": {
      "id": "acode.ai.agent",
      "name": "...",
      "version": "0.6.0",
      "price": 0,
      "owned": true,
      "sha256": "<64-char hex digest>",
      "package_size": 4571534,
      "icon_url": "https://sscoding.app/plugin-icon/acode.ai.agent",
      "meta_url": "https://sscoding.app/api/v1/plugin/acode.ai.agent",
      "download_url": "https://sscoding.app/api/v1/plugin/download/acode.ai.agent",
      "permissions_summary": "Runs JavaScript inside the SS Coding workspace runtime...",
      "compatibility": {
        "editor": "cm",
        "compatible_editors": ["cm"],
        "min_version_code": 1011,
        "compatible": true,
        "reason": null
      },
      "install_deep_link": "sscoding://plugin/install?id=acode.ai.agent&meta=...&source=..."
    }
  }
  ```
- **400 Bad Request**: `{ "ok": false, "error": "Invalid plugin ID format." }`
- **404 Not Found**: `{ "ok": false, "error": "Plugin not found or not published." }`

#### `GET /api/v1/plugin/download/:id`
Streams the validated `.zip` package with integrity headers.
- **Auth**: Public for free approved plugins; paid plugins require purchase verification (`Order` row, Play token, or admin `app` token). Path traversal IDs rejected via `fileInDir()`.
- **Response Headers**:
  - `X-Plugin-Id`: `<id>`
  - `X-Plugin-Version`: `<version>`
  - `X-Plugin-Sha256`: `<64-char hex digest>`
- **400 / 403 / 404**: JSON `{ "error": "..." }` (including `404 { "error": "Plugin package file not found." }` if ZIP missing on disk).

#### `POST /api/v1/plugins/check-updates`
Batch update & compatibility check invoked by `checkPluginsUpdate.js`.
- **Auth**: Public (`Cache-Control: no-store`)
- **Request Body**:
  ```json
  {
    "plugins": [{ "id": "acode.ai.agent", "version": "0.5.0" }],
    "appVersionCode": 1011,
    "editor": "cm"
  }
  ```
- **Validation**: `plugins` array required (`<= 200` items), IDs validated against `/^[a-z0-9][a-z0-9._-]{1,98}[a-z0-9]$/i`.
- **200 OK**:
  ```json
  {
    "ok": true,
    "checkedCount": 1,
    "updates": [
      {
        "id": "acode.ai.agent",
        "name": "...",
        "currentVersion": "0.5.0",
        "latestVersion": "0.6.0",
        "sha256": "...",
        "package_size": 4571534,
        "min_version_code": -1,
        "supported_editor": "cm",
        "compatible": true,
        "price": 0,
        "meta_url": "https://sscoding.app/api/v1/plugin/acode.ai.agent",
        "download_url": "https://sscoding.app/api/v1/plugin/download/acode.ai.agent"
      }
    ]
  }
  ```

---

### GitHub-Only Authentication & Android PKCE Session Sync

Password login (`POST /api/login`), registration (`POST /api/user`), OTP (`POST/PUT /api/otp`), and password reset (`PUT /api/password/reset`, `PUT /api/password`) all return **`410 Gone`** with `"Sign in with GitHub."`.

#### `GET /oauth/github`
- Initiates GitHub OAuth 2.0 flow with server-generated random `oauth_state` cookie (`HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS).
- When `redirect=app` or `/login?redirect=app...`, appends `prompt=select_account` so Android users can choose/confirm their GitHub account cleanly.
- Rate limited (`oauthLimiter`). Returns `503` if `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` are not configured.

#### `GET /oauth/github/callback`
- Verifies `state` query param against `oauth_state` cookie (constant-time / exact match), clears temporary OAuth cookies immediately, exchanges code server-side using `GITHUB_CLIENT_SECRET`, creates DB row in `login` table (`type='web'`, 7-day expiry), and sets session `token` cookie (`HttpOnly`, `SameSite=Lax`, `Secure` when HTTPS).
- Handles user cancellation (`?error=access_denied`), missing state, or provider failure cleanly with user-friendly redirects back to `/login`.

#### `POST /api/v1/user/app-auth-code` (Web Session + CSRF Required)
- Used by `/login?redirect=app&authFlow=app-code` after GitHub sign-in to mint a short-lived one-time PKCE authorization code (`app_auth_code` table) bound to `challenge = SHA-256(verifier)` and `state`.

#### `POST /api/v1/user/app-token/exchange` (Android Native `Authenticator.java`)
- Body: `{ "code": "...", "state": "...", "verifier": "..." }`
- Verifies one-time code, checks expiration, atomically marks code `used`, checks `SHA-256(verifier) === challenge`, inserts an `app` session in `login`, and returns `{ "token": "..." }` over HTTPS. Replay attempts fail cleanly (`400`/`401`).
- Native `Authenticator.java` stores the token inside Android `EncryptedSharedPreferences` (`AES256-GCM`) and syncs `CookieManager` (`HttpOnly`, `Secure`, `SameSite=None` on HTTPS) for in-app WebView/fetch calls. Zero OAuth client secrets are ever stored in the APK.

#### `GET /api/v1/app/sync` (App or Web Auth Required)
- **200 OK**: Returns synchronized user identity (`id`, `name`, `github`, `avatar_url`, `role`, `verified`, `acode_pro`, `isAdmin`), `ownedPluginIds`, `storeOrigin`, and `syncedAt`.
- **401 Unauthorized**: Invalid, missing, or expired session.

#### `DELETE /api/v1/login`
- Deletes current session token from `login` table and clears cookie (`Max-Age=0`).

---

### Admin Panel & Import Studio (`/api/admin/import-studio/*`)

Requires an authenticated **web** admin session (`getWebLoggedInUser` -> `user.role === 'admin'`; rejects app tokens and non-admins with `401 Unauthorized`).
- `GET /overview`: Aggregate counts (`totalDiscovered`, `imported`, `converted`, `manualRequired`, `licenseBlocked`, `published`, category/license breakdowns), recent jobs, recent logs.
- `GET /plugins` / `GET /plugins/:id`: Filterable catalog, workspace file listing/inspection (`workspaceManager` with path traversal guards & size limits), and license report.
- `POST /discover`, `POST /import`, `POST /convert`, `POST /plugins/:id/convert`: Server-side static AST/source inspection & safe template adaptation — **never executes third-party plugin code on the server**.
- `PUT /plugins/:id/workspace/file`, `POST /plugins/:id/build`, `POST /plugins/:id/publish`, `POST /plugins/:id/unpublish`, `POST /plugins/:id/reject`: Explicit admin-approved build & publication writing validated `.zip` + `.png` assets, computing SHA-256/package size, and preserving MIT/upstream license attribution.

---

## 3. Deep Linking, App Links & Plugin Installation Flow

### Supported URIs
1. **Verified Android App Links** (`Acode/config.xml` + `/.well-known/assetlinks.json`):
   - `https://sscoding.app/plugin/<id>`
   - `https://sscoding.app/plugin/<id>/install`
   - `https://sscoding.app/plugin/<id>/open`
   - `https://sscoding.app/plugin/<id>/update`
   - `https://sscoding.app/plugins`
   - (`mahesh356.us.cc` host also declared in `config.xml` while migrating domains)
2. **Custom URI Scheme** (`sscoding://` / legacy `acode://`):
   - `sscoding://plugin/install?id=<id>&meta=<encodedUrl>&source=<encodedUrl>`
   - `sscoding://plugin/open?id=<id>`
   - `sscoding://plugin/update?id=<id>`
   - `sscoding://plugins`
   - `sscoding://auth/callback?code=...&state=...` (intercepted exclusively by `System.java` -> `Authenticator.java`)

### End-to-End 12-Step Install Flow
1. On website plugin page, clicking **Install in SS Coding** / **Update in SS Coding** invokes `sscoding://...` or App Link with embedded fallback timer redirecting to `/download?plugin=<id>` if SS Coding is not installed.
2. Android routes intent via `System.java` -> `intent.js` -> opens `pages/plugin/plugin.js` directly (never the Home screen).
3. `plugin.js` validates any deep-linked URL against `config.isTrustedStoreUrl()` and fetches `GET /api/v1/app/install-info/:id?appVersionCode=...&editor=...`.
4. Compatibility (`min_version_code`, `supported_editor`) and pricing/ownership checks run before enabling install.
5. Clicking Install/Update displays a mandatory **explicit confirmation dialog** showing plugin name, author, version transition, source host, truncated SHA-256 checksum, permissions summary, and compatibility warnings. Never silently installs.
6. `installPlugin.js` downloads package, verifies ZIP `PK` magic bytes, computes `crypto.subtle.digest('SHA-256', ...)` matching `expectedSha256`, enforces `plugin.json.id === expectedId` and `minVersionCode`, resolves dependencies, and extracts safely (blocking `..`/absolute paths) into `PLUGIN_DIR`.
7. After success, `onInstall()` clears any pending update badge in the plugin manager UI and prompts the user to open the plugin (`openInstalledPlugin()`).

---

## 4. PWA & Android Web App Support

- **Manifest**: `server/manifest.json` (`name: "SS Coding Plugin Store"`, `short_name: "SS Coding"`, `start_url: "/"`, `scope: "/"`, `display: "standalone"`, `192x192` + `512x512` regular & maskable icons).
- **Service Worker**: `client/res/sw.js` caches static/shell assets cleanly, uses network-first with `/offline` navigation fallback (`client/res/offline.html`), explicitly skips caching `/api/`, `/oauth/`, `/admin`, `/login`, `/profile` so auth/admin state never serves stale responses, and supports `SKIP_WAITING` update activation without losing user sessions.

---

## 5. Production Environment, GitHub Actions & cPanel Deployment Checklist

1. **Hosting Compatibility**:
   - **Supported**: cPanel with **Node.js App Selector (Phusion Passenger / `lsnode` pointing Startup File to `app.js`)**, Node >= 20, and native compilation support (`better-sqlite3`, `sharp`). A `.cpanel.yml` deployment task file is included and restarts Passenger cleanly via `tmp/restart.txt` without touching `.env` or `data/db.sqlite3`.
   - **Unsupported**: Shared PHP-only hosting without Node.js (e.g. InfinityFree), which cannot run Express 5.3, SQLite native bindings, or GitHub server-side token exchange.
2. **GitHub Actions Workflows & Secrets**:
   - **Android APK/AAB Build (`Acode/.github/workflows/build-apk.yml`)**: Set repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` so release builds always use a consistent signing key matching `ANDROID_APP_SHA256_FINGERPRINTS`. Optional repository variable: `SSC_STORE_BASE_URL` (defaults to `https://sscoding.app`).
   - **Website CI & Deploy (`SS-Coding-Plugin-Store-App/.github/workflows/deploy.yml`)**: Runs `npm run build` + `vitest` on every push/PR, and deploys over SSH using `SSH_HOST`, `SSH_USER`, `SSH_KEY`, optional `SSH_PORT`/`DEPLOY_PATH` (touching `tmp/restart.txt` for cPanel Passenger or restarting `vars.PM2_APP_NAME` if configured).
3. **Required Production `.env` Variables**:
   - `NODE_ENV=production`
   - `HOST=https://mahesh356.us.cc` (or `https://sscoding.app`)
   - `PORT=3000` (or Passenger-assigned socket)
   - `GITHUB_CLIENT_ID=<real GitHub OAuth App Client ID>`
   - `GITHUB_CLIENT_SECRET=<real GitHub OAuth App Client Secret>`
   - `GITHUB_CALLBACK_URL=https://mahesh356.us.cc/oauth/github/callback`
   - `TOKEN_ENCRYPTION_KEY=<64-char hex 32-byte key>`
   - `ADMIN_GITHUB_USERNAMES=<comma-separated GitHub logins>`
   - `ANDROID_APP_PACKAGE=com.stylesheet.sscoding`
   - `ANDROID_APP_SHA256_FINGERPRINTS=<uppercase colon-separated release APK SHA-256 certificate fingerprint(s) from release-sha256.txt>`
   - `SS_CODING_APK_URL=https://github.com/stylesheet48-max/ss-coding-android/releases/latest/download/ss-coding-release.apk`
4. **Database Migrations**: Run automatically on server startup via `server/lib/migrationRunner.js` (currently at schema version **22**).
5. **Release Signing Verification**: Keep `ANDROID_APP_SHA256_FINGERPRINTS` synchronized with your signing keystore so Android App Links (`/.well-known/assetlinks.json`) auto-verify on Android 12+.
