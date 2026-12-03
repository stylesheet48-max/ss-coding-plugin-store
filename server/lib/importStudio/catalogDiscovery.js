const fs = require('node:fs');
const path = require('node:path');
const { classifyLicense } = require('./licenseAnalyzer');
const store = require('./store');

const ACODE_ORIGIN = 'https://acode.app';
const EDITOR_BUCKETS = ['all', 'cm', 'ace'];

const CATEGORY_RULES = [
  ['ai-assist', /\b(ai|llm|gpt|claude|gemini|codex|copilot|opencode|agent|chat|ollama|deepseek)\b/i],
  ['git-vcs', /\b(git|github|gitlab|vcs|scm|commit|diff|branch)\b/i],
  ['themes', /\b(theme|themes|colorscheme|palette|dark|light|catppuccin|dracula|monokai|gruvbox|tokyo)\b/i],
  ['languages', /\b(language|syntax|linter|lsp|eslint|prettier|formatter|python|rust|typescript|java|c\+\+|go|php|kotlin|svelte|zig|markdown)\b/i],
  ['terminal', /\b(terminal|shell|ssh|sftp|bash|zsh|tmux|cli|termux|acodex)\b/i],
  ['snippets', /\b(snippet|snippets|emmet|template|boilerplate|autocomplete|intellisense)\b/i],
  ['tools', /\b(server|live\s*server|preview|browser|debug|console|eruda|minimap|file|explorer|finder|bookmark|todo|tools)\b/i],
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isSafePluginId(id) {
  return typeof id === 'string' && /^[a-z0-9._-]+$/i.test(id) && !id.includes('..') && id.length <= 160;
}

function parseKeywords(raw) {
  if (Array.isArray(raw)) return raw.map((k) => String(k).trim()).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((k) => String(k).trim()).filter(Boolean);
    } catch {
      return raw
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
    }
  }
  return [];
}

function inferCategory(plugin) {
  const haystack = `${plugin.id || ''} ${plugin.name || ''} ${parseKeywords(plugin.keywords).join(' ')}`;
  for (const [cat, pattern] of CATEGORY_RULES) {
    if (pattern.test(haystack)) return cat;
  }
  return 'general';
}

async function fetchJsonWithRetry(url, { fetchImpl = fetch, maxRetries = 4, baseDelayMs = 600 } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetchImpl(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'sscoding-plugin-store-import-studio/1.0',
        },
      });
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get('retry-after')) || 0;
        const waitMs = Math.max(retryAfter * 1000, baseDelayMs * 2 ** attempt);
        lastError = new Error(`HTTP ${res.status} from ${url}`);
        if (attempt < maxRetries) {
          await sleep(Math.min(waitMs, 15000));
          continue;
        }
        throw lastError;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${url}`);
      }
      return await res.json();
    } catch (error) {
      lastError = error;
      if (attempt < maxRetries) {
        await sleep(Math.min(baseDelayMs * 2 ** attempt, 10000));
        continue;
      }
    }
  }
  throw lastError;
}

/**
 * Discover 100% of free plugins from https://acode.app/api/plugin by paginating
 * across all editor compatibility buckets ('all', 'cm', 'ace') and deduplicating by id.
 * Note: acode.app filters out 'ace' unless supported_editor=ace is passed explicitly,
 * and /api/plugin/count ignores price filters — so complete discovery must inspect pages.
 */
async function discoverFreePlugins({ origin = ACODE_ORIGIN, fetchImpl = fetch, pageLimit = 100, jobId = null, targetDb } = {}) {
  store.ensureDirectories();
  const discovered = new Map();
  const skipped = [];
  const errors = [];
  const pagesPerBucket = {};

  for (const editor of EDITOR_BUCKETS) {
    let page = 1;
    let bucketRows = 0;

    while (true) {
      const url = `${origin}/api/plugin?price=free&supported_editor=${encodeURIComponent(editor)}&limit=${pageLimit}&page=${page}`;
      let rows;
      try {
        rows = await fetchJsonWithRetry(url, { fetchImpl });
      } catch (error) {
        errors.push({ editor, page, url, error: error.message });
        if (targetDb !== null) {
          store.addLog({ jobId, level: 'error', phase: 'discover', message: `Failed fetching ${url}: ${error.message}` }, targetDb);
        }
        break;
      }

      if (!Array.isArray(rows) || rows.length === 0) break;
      bucketRows += rows.length;

      for (const item of rows) {
        if (!item || !isSafePluginId(item.id)) {
          skipped.push({ id: item?.id || null, reason: 'Invalid or unsafe plugin ID' });
          continue;
        }
        const price = Number(item.price || 0);
        if (price > 0) {
          skipped.push({ id: item.id, reason: `Paid plugin (price=${price})` });
          continue;
        }

        const existing = discovered.get(item.id);
        if (!existing) {
          discovered.set(item.id, item);
        } else if (existing.supported_editor === 'all' && item.supported_editor !== 'all') {
          // Keep 'all' if already set
        }
      }

      if (rows.length < pageLimit) break;
      page += 1;
    }

    pagesPerBucket[editor] = { pages: page, rows: bucketRows };
  }

  const dbRecords = [];
  const byCategory = {};
  const byLicense = {};

  for (const item of discovered.values()) {
    const keywords = parseKeywords(item.keywords);
    const category = inferCategory({ ...item, keywords });
    const licenseInfo = classifyLicense(item.license);
    byCategory[category] = (byCategory[category] || 0) + 1;
    byLicense[licenseInfo.licenseName] = (byLicense[licenseInfo.licenseName] || 0) + 1;

    dbRecords.push({
      id: item.id,
      name: String(item.name || item.id).trim(),
      author: item.author ? String(item.author).trim() : null,
      author_github: null,
      repository_url: item.repository ? String(item.repository).trim() : null,
      source_zip_url: `${origin}/api/plugin/download/${encodeURIComponent(item.id)}`,
      source_icon_url: item.icon || `${origin}/plugin-icon/${encodeURIComponent(item.id)}`,
      original_version: String(item.version || '0.0.0').trim(),
      category,
      keywords_json: JSON.stringify(keywords),
      supported_editor: ['ace', 'cm', 'all'].includes(item.supported_editor) ? item.supported_editor : 'cm',
      min_version_code: Number.isFinite(Number(item.min_version_code)) ? Number(item.min_version_code) : -1,
      downloads_remote: Number(item.downloads || 0),
      votes_up_remote: Number(item.votes_up || 0),
      license_name: licenseInfo.licenseName,
      license_status: licenseInfo.licenseStatus,
      redistribution_allowed: licenseInfo.redistributionAllowed ? 1 : 0,
      modification_allowed: licenseInfo.modificationAllowed ? 1 : 0,
      workspace_path: path.join(store.getWorkspaceRoot(), item.id),
    });
  }

  if (dbRecords.length && targetDb !== null) {
    store.upsertDiscoveredPlugins(dbRecords, targetDb);
  }

  const inventoryReport = {
    generatedAt: new Date().toISOString(),
    sourceOrigin: origin,
    totalDiscovered: dbRecords.length,
    skippedCount: skipped.length,
    errorCount: errors.length,
    pagesPerBucket,
    byCategory,
    byLicense,
    errors,
    skipped: skipped.slice(0, 200),
    plugins: dbRecords.map((r) => ({
      id: r.id,
      name: r.name,
      version: r.original_version,
      category: r.category,
      author: r.author,
      license: r.license_name,
      licenseStatus: r.license_status,
      supportedEditor: r.supported_editor,
      minVersionCode: r.min_version_code,
      downloads: r.downloads_remote,
      repository: r.repository_url,
    })),
  };

  fs.writeFileSync(path.join(store.getReportsDir(), 'catalog-inventory.json'), JSON.stringify(inventoryReport, null, 2));
  return inventoryReport;
}

module.exports = {
  ACODE_ORIGIN,
  EDITOR_BUCKETS,
  isSafePluginId,
  parseKeywords,
  inferCategory,
  fetchJsonWithRetry,
  discoverFreePlugins,
};
