// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const JSZip = require('jszip');

const isolatedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sscoding-studio-suite-'));
process.env.DB_PATH = path.join(isolatedRoot, 'test-studio.sqlite3');

const store = require(path.join(root, 'server/lib/importStudio/store.js'));
const catalogDiscovery = require(path.join(root, 'server/lib/importStudio/catalogDiscovery.js'));
const workspace = require(path.join(root, 'server/lib/importStudio/workspaceManager.js'));
const importRunner = require(path.join(root, 'server/lib/importStudio/importRunner.js'));
const publisher = require(path.join(root, 'server/lib/importStudio/publisher.js'));
const db = require(path.join(root, 'server/lib/db.js'));
require(path.join(root, 'server/entities/user.js'));
require(path.join(root, 'server/entities/comment.js'));
const Plugin = require(path.join(root, 'server/entities/plugin.js'));

async function makeZip(files) {
  const zip = new JSZip();
  for (const [k, v] of Object.entries(files)) {
    zip.file(k, v);
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('Acode Plugin Import & Conversion Studio', () => {
  let tmpWorkspace;
  const createdPluginIds = [];

  beforeEach(() => {
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'sscoding-studio-test-'));
    vi.stubEnv('IMPORT_STUDIO_WORKSPACE', tmpWorkspace);
    store.ensureSchema(db);
    db.prepare(`INSERT OR IGNORE INTO "user" (id, name, email, password, role, primary_auth) VALUES (1, 'Admin', 'admin@sscoding.test', '!', 'admin', 'github')`).run();
    db.exec('DELETE FROM acode_import_log; DELETE FROM acode_import_job; DELETE FROM acode_import_plugin;');
  });

  afterEach(async () => {
    for (const id of createdPluginIds) {
      db.prepare('DELETE FROM plugin WHERE id = ?').run(id);
    }
    createdPluginIds.length = 0;
    vi.unstubAllEnvs();
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  });

  afterAll(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(isolatedRoot, { recursive: true, force: true });
  });

  it('discovers paginated free plugins across all/cm/ace buckets, retries 429, deduplicates, and excludes paid plugins', async () => {
    const fetchMock = vi.fn(async (url) => {
      const u = new URL(url);
      const ed = u.searchParams.get('supported_editor');
      const page = Number(u.searchParams.get('page'));
      if (ed === 'all' && page === 1 && fetchMock.mock.calls.length === 1) {
        return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } });
      }
      if (ed === 'all' && page === 1) {
        return Response.json([
          { id: 'test.cm.shared', name: 'Shared Tool', price: 0, license: 'MIT', supported_editor: 'all', downloads: 120, keywords: '["tools"]' },
          { id: 'test.paid.item', name: 'Paid Tool', price: 49, license: 'MIT', supported_editor: 'all', downloads: 500 },
        ]);
      }
      if (ed === 'cm' && page === 1) {
        return Response.json([
          { id: 'test.cm.shared', name: 'Shared Tool', price: 0, license: 'MIT', supported_editor: 'all', downloads: 120 },
          { id: 'test.unknown.lic', name: 'Mystery Plugin', price: 0, license: 'Unknown', supported_editor: 'cm', downloads: 2 },
        ]);
      }
      if (ed === 'ace' && page === 1) {
        return Response.json([
          { id: 'test.ace.only', name: 'Legacy Ace Helper', price: 0, license: 'Apache-2.0', supported_editor: 'ace', downloads: 15 },
        ]);
      }
      return Response.json([]);
    });

    const report = await catalogDiscovery.discoverFreePlugins({ fetchImpl: fetchMock });
    expect(report.totalDiscovered).toBe(3);
    expect(report.skippedCount).toBe(1);
    expect(fs.existsSync(path.join(tmpWorkspace, '_reports/catalog-inventory.json'))).toBe(true);

    const stats = store.getOverviewStats();
    expect(stats.totalDiscovered).toBe(3);
    expect(stats.pendingImport).toBe(3);
  });

  it('blocks ZIP path traversal, detects Ace incompatibility, preserves original source, edits/builds/publishes safely', async () => {
    const pluginId = 'test.studio.cm6';
    const aceId = 'test.studio.ace';
    const unknownId = 'test.studio.unknown';

    store.upsertDiscoveredPlugins([
      {
        id: pluginId,
        name: 'CM6 Sample',
        author: 'Jane Doe',
        author_github: null,
        repository_url: 'https://github.com/example/cm6-sample',
        source_zip_url: `https://acode.app/api/plugin/download/${pluginId}`,
        source_icon_url: `https://acode.app/plugin-icon/${pluginId}`,
        original_version: '1.0.0',
        category: 'tools',
        keywords_json: '["tools"]',
        supported_editor: 'cm',
        min_version_code: 290,
        downloads_remote: 10,
        votes_up_remote: 1,
        license_name: 'MIT',
        license_status: 'permissive',
        redistribution_allowed: 1,
        modification_allowed: 1,
        workspace_path: path.join(tmpWorkspace, pluginId),
      },
      {
        id: aceId,
        name: 'Ace Sample',
        author: 'Ace Author',
        author_github: null,
        repository_url: 'https://github.com/example/ace-sample',
        source_zip_url: `https://acode.app/api/plugin/download/${aceId}`,
        source_icon_url: `https://acode.app/plugin-icon/${aceId}`,
        original_version: '1.0.0',
        category: 'tools',
        keywords_json: '[]',
        supported_editor: 'ace',
        min_version_code: 290,
        downloads_remote: 5,
        votes_up_remote: 0,
        license_name: 'MIT',
        license_status: 'permissive',
        redistribution_allowed: 1,
        modification_allowed: 1,
        workspace_path: path.join(tmpWorkspace, aceId),
      },
      {
        id: unknownId,
        name: 'Unknown License Sample',
        author: 'Mystery',
        author_github: null,
        repository_url: null,
        source_zip_url: `https://acode.app/api/plugin/download/${unknownId}`,
        source_icon_url: `https://acode.app/plugin-icon/${unknownId}`,
        original_version: '1.0.0',
        category: 'general',
        keywords_json: '[]',
        supported_editor: 'cm',
        min_version_code: 290,
        downloads_remote: 1,
        votes_up_remote: 0,
        license_name: 'Unknown',
        license_status: 'review_only',
        redistribution_allowed: 0,
        modification_allowed: 0,
        workspace_path: path.join(tmpWorkspace, unknownId),
      },
    ]);

    const cmZip = await makeZip({
      'plugin.json': JSON.stringify({ id: pluginId, name: 'CM6 Sample', main: 'main.js', version: '1.0.0', minVersionCode: 290, license: 'MIT', icon: 'icon.png', readme: 'readme.md', author: { name: 'Jane Doe', github: 'janedoe' } }),
      'main.js': 'const toast = acode.require("toast"); export function init() { toast("hi"); }',
      'icon.png': Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      'readme.md': '# CM6 Sample',
      'LICENSE': 'MIT License\nCopyright (c) 2025 Jane Doe',
      '../../evil.txt': 'should never write outside src',
    });

    const aceZip = await makeZip({
      'plugin.json': JSON.stringify({ id: aceId, name: 'Ace Sample', main: 'main.js', version: '1.0.0', supported_editor: 'ace', license: 'MIT', icon: 'icon.png' }),
      'main.js': 'const s = editorManager.editor.getSession(); ace.require("ace/range");',
      'icon.png': Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    });

    const unknownZip = await makeZip({
      'plugin.json': JSON.stringify({ id: unknownId, name: 'Unknown License Sample', main: 'main.js', version: '1.0.0', license: 'Unknown', icon: 'icon.png' }),
      'main.js': 'acode.require("toast");',
      'icon.png': Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    });

    const fetchZipMock = async (url) => {
      if (url.endsWith(pluginId)) return new Response(cmZip, { status: 200 });
      if (url.endsWith(aceId)) return new Response(aceZip, { status: 200 });
      if (url.endsWith(unknownId)) return new Response(unknownZip, { status: 200 });
      return new Response('missing', { status: 404 });
    };

    const batch = await importRunner.runImportBatch({ jobType: 'import_all', fetchImpl: fetchZipMock });
    const res = await batch.execute();
    expect(res.job.success_count).toBe(3);

    // Path traversal blocked
    expect(fs.existsSync(path.join(tmpWorkspace, 'evil.txt'))).toBe(false);

    // Ace-only marked Requires Manual Conversion; Unknown kept license_blocked
    expect(store.getPlugin(aceId).conversion_status).toBe('manual_required');
    expect(store.getPlugin(unknownId).conversion_status).toBe('license_blocked');
    expect(() => workspace.saveWorkingFile(unknownId, 'main.js', 'hack')).toThrow(/review_only/i);

    // Permissive batch conversion converts only CM6 MIT plugin, keeping Ace & Unknown untouched
    const convBatch = await importRunner.runBatchConvertPermissive();
    expect(convBatch.job.success_count).toBe(1);
    expect(store.getPlugin(pluginId).conversion_status).toBe('converted');
    expect(store.getPlugin(pluginId).publish_status).toBe('not_published');

    // Original source unchanged while editable copy supports edits + diff
    workspace.saveWorkingFile(pluginId, 'main.js', 'const toast = acode.require("toast"); export function init() { toast("ss coding!"); }');
    const orig = workspace.readWorkspaceFile(pluginId, 'original', 'main.js');
    const mod = workspace.readWorkspaceFile(pluginId, 'sscoding', 'main.js');
    expect(orig.content).toContain('toast("hi")');
    expect(mod.content).toContain('toast("ss coding!")');

    const diff = workspace.diffWorkspaceFile(pluginId, 'main.js');
    expect(diff.identical).toBe(false);
    expect(diff.added).toBeGreaterThan(0);

    // Build & publish requires explicit publish call; check publish, attribution, unpublish
    await workspace.buildWorkingZip(pluginId);
    const dataPluginsDir = path.join(tmpWorkspace, '_pub_plugins');
    const dataIconsDir = path.join(tmpWorkspace, '_pub_icons');
    createdPluginIds.push(pluginId);
    const published = await publisher.publishToStore(pluginId, { adminUserId: 1, dataPluginsDir, dataIconsDir });
    expect(published.plugin.publish_status).toBe('published');
    expect(fs.existsSync(path.join(dataPluginsDir, `${pluginId}.zip`))).toBe(true);
    const [dbPlugin] = await Plugin.get([Plugin.ID, Plugin.STATUS, Plugin.DESCRIPTION], [Plugin.ID, pluginId]);
    expect(dbPlugin.status).toBe(Plugin.STATUS_APPROVED);
    expect(dbPlugin.description).toContain('Jane Doe');

    const unpub = await publisher.unpublishFromStore(pluginId);
    expect(unpub.publish_status).toBe('unpublished');
    const [dbPluginAfter] = await Plugin.get([Plugin.ID, Plugin.STATUS], [Plugin.ID, pluginId]);
    expect(dbPluginAfter.status).toBe(Plugin.STATUS_PENDING);
  });
});
