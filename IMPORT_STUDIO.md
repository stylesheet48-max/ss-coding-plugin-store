# Acode Plugin Import & Conversion Studio Guide

The **Acode Plugin Import Studio** is built into the SS Coding Plugin Store Admin Panel (`/admin?tab=import-studio`) and backed by `/api/admin/import-studio/*`.

## 1. Catalog Discovery (`Refresh Plugin Catalog`)
- Paginates `https://acode.app/api/plugin?price=free&supported_editor=<all|cm|ace>&limit=100&page=1..N` with exponential backoff on HTTP `429`/5xx.
- Deduplicates across editor buckets by `id`, records exact totals, categories, and license breakdowns in `workspace/acode-plugins/_reports/catalog-inventory.json`.

## 2. Bulk & Resumable Import (`Import All Free Plugins` / `Resume Failed Imports`)
- Downloads each free plugin ZIP without executing plugin code on the server.
- Blocks ZIP path traversal (`..`, absolute entries) and validates `plugin.json` + JS entry files.
- Extracts untouched originals to `workspace/acode-plugins/<id>/original/` and generates `metadata.json`, `license-report.json`, and `conversion-report.json`.
- Failed or interrupted downloads stay marked `failed` with exact error reasons and retry cleanly via **Resume Failed Imports**.

## 3. License Compliance & Compatibility Grading
- **Permissive (`MIT`, `Apache-2.0`, `BSD-3-Clause`, `BSD-2-Clause`, `ISC`)**: eligible for derivative `sscoding/` copy creation when static checks pass.
- **Copyleft (`GPL-*`, `AGPL-*`, `LGPL-*`)**: must preserve copyleft terms and upstream source links; excluded from permissive batch conversion unless reviewed explicitly.
- **Review-Only (`Unknown`, `Proprietary`, missing)**: editing, conversion, and publishing remain blocked until verified license / author permission is recorded under **License & Attribution**.
- **Compatibility**: Ace-only plugins (`supported_editor=ace`, `ace.*`, `editorManager.editor.session`), external unresolved dependencies, or `minVersionCode > 1011` are marked **Requires Manual Conversion**.

## 4. Editing, Diffing, Building & Publishing
- Open **Studio** on any plugin row to inspect read-only `original/src/`, edit `sscoding/src/` JS or `plugin.json`, inspect line diffs, customize metadata/icon, validate the package, and build `dist/<id>.zip` with SHA-256 checksum.
- Nothing is published automatically. Use **Save as Draft**, **Listing Preview**, **Approve & Publish Plugin**, **Update Existing**, or **Unpublish Plugin** inside the Studio modal.
