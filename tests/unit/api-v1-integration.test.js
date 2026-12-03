import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import cookieParser from 'cookie-parser';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '../..');

describe('SS Coding Store API v1, PWA assets, and security integration', () => {
  it('verifies PWA manifest, service worker, and offline fallback assets', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'server/manifest.json'), 'utf8'));
    expect(manifest.short_name).toBe('SS Coding');
    expect(manifest.name).toBe('SS Coding Plugin Store');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);

    expect(fs.existsSync(path.join(root, 'client/res/logo-192.png'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'client/res/logo-maskable-512.png'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'client/res/offline.html'))).toBe(true);

    const swSource = fs.readFileSync(path.join(root, 'client/res/sw.js'), 'utf8');
    expect(swSource).toContain("'/api/'");
    expect(swSource).toContain("'/oauth/'");
    expect(swSource).toContain("'/admin'");
    expect(swSource).toContain("'/login'");
    expect(swSource).toContain("'/profile'");
    expect(swSource).toContain("OFFLINE_URL = '/offline'");
    expect(swSource).toContain('SKIP_WAITING');
  });

  it('computes deterministic SHA-256 metadata and enriches v1 plugin responses', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ssc-meta-'));
    try {
      const zipPath = path.join(tmpDir, 'demo.plugin.zip');
      const sampleBytes = Buffer.from('PK\x03\x04demo-plugin-archive-payload');
      fs.writeFileSync(zipPath, sampleBytes);
      const expectedHash = crypto.createHash('sha256').update(sampleBytes).digest('hex');

      const { getPluginPackageStats, enrichPluginMetadata } = require(path.join(root, 'server/lib/pluginPackageMeta.js'));
      const stats = getPluginPackageStats('demo.plugin', tmpDir);
      expect(stats.sha256).toBe(expectedHash);
      expect(stats.packageSize).toBe(sampleBytes.length);

      // Traversal ID must be rejected cleanly
      expect(getPluginPackageStats('../etc/passwd', tmpDir).sha256).toBeNull();

      const enriched = enrichPluginMetadata(
        { id: 'demo.plugin', name: 'Demo', version: '1.2.3', supported_editor: 'cm', min_version_code: 1011 },
        { origin: 'https://store.sscoding.test', pluginsDir: tmpDir },
      );
      expect(enriched.sha256).toBe(expectedHash);
      expect(enriched.package_size).toBe(sampleBytes.length);
      expect(enriched.download_url).toBe('https://store.sscoding.test/api/v1/plugin/download/demo.plugin');
      expect(enriched.meta_url).toBe('https://store.sscoding.test/api/v1/plugin/demo.plugin');
      expect(enriched.compatibility).toEqual({
        editor: 'cm',
        compatible_editors: ['cm'],
        min_version_code: 1011,
      });
      expect(enriched.install_deep_link).toContain('sscoding://plugin/install?id=demo.plugin');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves /api/v1/health and rejects unauthenticated /api/v1/app/sync', async () => {
    const v1 = require(path.join(root, 'server/apis/v1.js'));
    const app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.use('/api/v1', v1);

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;
      const fetchOpts = { headers: { connection: 'close' } };

      const healthRes = await fetch(`${base}/api/v1/health`, fetchOpts);
      expect(healthRes.status).toBe(200);
      const health = await healthRes.json();
      expect(health.ok).toBe(true);
      expect(health.status).toBe('ok');
      expect(health.database).toBe('connected');
      expect(health.apiVersion).toBe('v1');
      expect(health.authProvider).toBe('github');
      expect(health.androidPackage).toBe('com.stylesheet.sscoding');
      expect(health.githubReleasesUrl).toContain('github.com/stylesheet48-max/ss-coding-android');

      const syncRes = await fetch(`${base}/api/v1/app/sync`, fetchOpts);
      expect(syncRes.status).toBe(401);
      const syncErr = await syncRes.json();
      expect(syncErr.ok).toBe(false);

      const badIdRes = await fetch(`${base}/api/v1/app/install-info/..bad`, fetchOpts);
      expect(badIdRes.status).toBe(400);

      const badUpdatesRes = await fetch(`${base}/api/v1/plugins/check-updates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', connection: 'close' },
        body: JSON.stringify({ plugins: 'invalid' }),
      });
      expect(badUpdatesRes.status).toBe(400);
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('validates compatibility in /api/v1/app/install-info/:id when appVersionCode and editor are provided', async () => {
    const Module = require('node:module');
    const originalLoad = Module._load;
    const pluginEntityPath = require.resolve(path.join(root, 'server/entities/plugin.js'));
    const helpersPath = require.resolve(path.join(root, 'server/lib/helpers.js'));

    Module._load = function (request, parent, isMain) {
      const resolved = Module._resolveFilename(request, parent, isMain);
      if (resolved === pluginEntityPath) {
        return {
          minColumns: ['id', 'name', 'version', 'min_version_code', 'supported_editor', 'price', 'user_id'],
          DESCRIPTION: 'description',
          CHANGELOGS: 'changelogs',
          CONTRIBUTORS: 'contributors',
          AUTHOR_GITHUB: 'author_github',
          STATUS: 'status',
          ID: 'id',
          STATUS_APPROVED: 1,
          STATUS_DELETED: 3,
          get: async () => [
            {
              id: 'demo.cm.plugin',
              name: 'Demo CM Plugin',
              version: '1.2.0',
              min_version_code: 1011,
              supported_editor: 'cm',
              price: 0,
              user_id: 1,
              status: 1,
            },
          ],
        };
      }
      if (resolved === helpersPath) {
        return { getLoggedInUser: async () => null };
      }
      return originalLoad.call(this, request, parent, isMain);
    };

    delete require.cache[require.resolve(path.join(root, 'server/apis/v1.js'))];
    const v1 = require(path.join(root, 'server/apis/v1.js'));
    Module._load = originalLoad;

    const app = express();
    app.use('/api/v1', v1);
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;
      const okRes = await fetch(`${base}/api/v1/app/install-info/demo.cm.plugin?appVersionCode=1011&editor=cm`, {
        headers: { connection: 'close' },
      });
      expect(okRes.status).toBe(200);
      const okBody = await okRes.json();
      expect(okBody.plugin.compatibility.compatible).toBe(true);
      expect(okBody.plugin.compatibility.reason).toBeNull();

      const oldRes = await fetch(`${base}/api/v1/app/install-info/demo.cm.plugin?appVersionCode=900&editor=cm`, {
        headers: { connection: 'close' },
      });
      const oldBody = await oldRes.json();
      expect(oldBody.plugin.compatibility.compatible).toBe(false);
      expect(oldBody.plugin.compatibility.reason).toMatch(/versionCode >= 1011/);

      const wrongEdRes = await fetch(`${base}/api/v1/app/install-info/demo.cm.plugin?appVersionCode=1011&editor=ace`, {
        headers: { connection: 'close' },
      });
      const wrongEdBody = await wrongEdRes.json();
      expect(wrongEdBody.plugin.compatibility.compatible).toBe(false);
      expect(wrongEdBody.plugin.compatibility.reason).toMatch(/editor 'cm'/);
    } finally {
      delete require.cache[require.resolve(path.join(root, 'server/apis/v1.js'))];
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
