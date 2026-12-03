const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const JSZip = require('jszip');
const { isSafePluginId } = require('./catalogDiscovery');
const { analyzePluginLicense } = require('./licenseAnalyzer');
const { analyzePluginCompatibility, SS_CODING_VERSION_CODE } = require('./pluginAnalyzer');
const store = require('./store');

const MAX_ZIP_ENTRIES = 2500;
const MAX_UNCOMPRESSED_BYTES = 80 * 1024 * 1024;

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function resolvePluginWorkspace(id) {
  if (!isSafePluginId(id)) {
    throw new Error(`Unsafe plugin ID: ${id}`);
  }
  const root = store.getWorkspaceRoot();
  const dir = path.resolve(root, id);
  if (dir !== root && !dir.startsWith(`${root}${path.sep}`)) {
    throw new Error('Workspace path escapes studio root');
  }
  return dir;
}

function sanitizeArchiveEntry(rawName) {
  if (!rawName || rawName.includes('\0')) return null;
  const normalized = String(rawName).replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter(Boolean);
  if (!parts.length || parts.some((p) => p === '.' || p === '..')) return null;
  return parts.join('/');
}

function resolveInsideDir(baseDir, relPath) {
  const clean = sanitizeArchiveEntry(relPath);
  if (!clean) throw new Error('Invalid or unsafe relative path');
  const abs = path.resolve(baseDir, clean);
  if (abs !== baseDir && !abs.startsWith(`${baseDir}${path.sep}`)) {
    throw new Error('Path traversal blocked');
  }
  return { clean, abs };
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function extractOriginalZip(id, zipBuffer) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw new Error('Empty or truncated ZIP buffer');
  }
  if (zipBuffer[0] !== 0x50 || zipBuffer[1] !== 0x4b) {
    throw new Error('Corrupted ZIP header (missing PK signature)');
  }

  let zip;
  try {
    zip = await JSZip.loadAsync(zipBuffer);
  } catch (err) {
    throw new Error(`Corrupted ZIP package: ${err.message}`);
  }

  const entryNames = Object.keys(zip.files);
  if (entryNames.length > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP exceeds maximum allowed entries (${entryNames.length} > ${MAX_ZIP_ENTRIES})`);
  }

  const workspaceDir = resolvePluginWorkspace(id);
  const originalDir = path.join(workspaceDir, 'original');
  const srcDir = path.join(originalDir, 'src');
  fs.rmSync(originalDir, { recursive: true, force: true });
  fs.mkdirSync(srcDir, { recursive: true });

  const originalSha256 = sha256Buffer(zipBuffer);
  fs.writeFileSync(path.join(originalDir, 'plugin.zip'), zipBuffer);

  let totalBytes = 0;
  const skippedUnsafe = [];
  const extractedFiles = [];

  for (const rawName of entryNames) {
    const entry = zip.files[rawName];
    if (entry.dir) continue;
    const safeRel = sanitizeArchiveEntry(rawName);
    if (!safeRel) {
      skippedUnsafe.push(rawName);
      continue;
    }

    const buf = await entry.async('nodebuffer');
    totalBytes += buf.length;
    if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
      throw new Error(`ZIP exceeds uncompressed size limit (${MAX_UNCOMPRESSED_BYTES} bytes)`);
    }

    const target = path.resolve(srcDir, safeRel);
    if (!target.startsWith(`${srcDir}${path.sep}`)) {
      skippedUnsafe.push(rawName);
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buf);
    extractedFiles.push(safeRel);
  }

  // Validate plugin.json & entry JS presence
  const manifestPath = path.join(srcDir, 'plugin.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('Invalid Acode plugin ZIP: missing plugin.json');
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid plugin.json JSON: ${err.message}`);
  }

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Invalid plugin.json structure');
  }
  const mainEntry = sanitizeArchiveEntry(manifest.main || 'main.js') || 'main.js';
  if (!fs.existsSync(path.join(srcDir, mainEntry)) && !fs.existsSync(path.join(srcDir, 'main.js'))) {
    throw new Error(`Invalid Acode plugin ZIP: missing JS entry (${mainEntry})`);
  }

  fs.writeFileSync(path.join(originalDir, 'plugin.json'), JSON.stringify(manifest, null, 2));

  const iconRel = sanitizeArchiveEntry(manifest.icon || 'icon.png') || 'icon.png';
  const iconSrc = path.join(srcDir, iconRel);
  if (fs.existsSync(iconSrc)) {
    fs.copyFileSync(iconSrc, path.join(originalDir, 'icon.png'));
  }

  const readmeRel = sanitizeArchiveEntry(manifest.readme || 'readme.md') || 'readme.md';
  const readmeSrc = fs.existsSync(path.join(srcDir, readmeRel))
    ? path.join(srcDir, readmeRel)
    : fs.existsSync(path.join(srcDir, 'README.md'))
      ? path.join(srcDir, 'README.md')
      : null;
  const readmeText = readmeSrc ? fs.readFileSync(readmeSrc, 'utf8') : '';

  const changelogRel = sanitizeArchiveEntry(manifest.changelogs || 'changelogs.md');
  const changelogSrc = changelogRel && fs.existsSync(path.join(srcDir, changelogRel)) ? path.join(srcDir, changelogRel) : null;
  const changelogText = changelogSrc ? fs.readFileSync(changelogSrc, 'utf8') : '';

  return {
    workspaceDir,
    originalDir,
    srcDir,
    originalSha256,
    manifest,
    readmeText,
    changelogText,
    extractedFiles,
    skippedUnsafe,
  };
}

function listWorkspaceFiles(id, area = 'sscoding') {
  const workspaceDir = resolvePluginWorkspace(id);
  const srcDir = path.join(workspaceDir, area === 'original' ? 'original' : 'sscoding', 'src');
  if (!fs.existsSync(srcDir)) return [];

  const results = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(srcDir, full).replace(/\\/g, '/');
        const stat = fs.statSync(full);
        const isText = /\.(?:js|mjs|cjs|ts|json|md|txt|css|scss|html|svg|xml|yml|yaml|license)$/i.test(entry.name) || /^(license|copying|notice|readme)$/i.test(entry.name);
        results.push({ path: rel, size: stat.size, isText });
      }
    }
  }
  walk(srcDir);
  results.sort((a, b) => a.path.localeCompare(b.path));
  return results;
}

function readWorkspaceFile(id, area, relPath) {
  const workspaceDir = resolvePluginWorkspace(id);
  const srcDir = path.join(workspaceDir, area === 'original' ? 'original' : 'sscoding', 'src');
  const { clean, abs } = resolveInsideDir(srcDir, relPath);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    throw new Error(`File not found: ${clean}`);
  }
  const stat = fs.statSync(abs);
  if (stat.size > 2 * 1024 * 1024) {
    throw new Error('File exceeds 2 MB viewer limit');
  }
  return { path: clean, content: fs.readFileSync(abs, 'utf8'), size: stat.size };
}

function ensureEditableCopy(id, targetDb) {
  const row = store.getPlugin(id, targetDb);
  if (!row) throw new Error('Plugin not found in studio catalog');
  if (row.license_status === 'review_only' && !row.license_verified_by_admin) {
    throw new Error('License is review_only (missing/unknown/proprietary). Verify license or record author permission before creating an editable SS Coding copy.');
  }

  const workspaceDir = resolvePluginWorkspace(id);
  const origSrc = path.join(workspaceDir, 'original', 'src');
  const ssRoot = path.join(workspaceDir, 'sscoding');
  const ssSrc = path.join(ssRoot, 'src');

  if (!fs.existsSync(origSrc)) {
    throw new Error('Original plugin archive must be imported before creating an editable workspace');
  }
  if (!fs.existsSync(ssSrc)) {
    copyDirRecursive(origSrc, ssSrc);
  }
  if (!fs.existsSync(path.join(ssRoot, 'plugin.json')) && fs.existsSync(path.join(ssSrc, 'plugin.json'))) {
    fs.copyFileSync(path.join(ssSrc, 'plugin.json'), path.join(ssRoot, 'plugin.json'));
  }
  return { workspaceDir, origSrc, ssRoot, ssSrc, row };
}

function saveWorkingFile(id, relPath, content, targetDb) {
  const { ssRoot, ssSrc } = ensureEditableCopy(id, targetDb);
  const { clean, abs } = resolveInsideDir(ssSrc, relPath);

  if (/^(license|copying)(\..*)?$/i.test(path.basename(clean)) && !String(content || '').trim()) {
    throw new Error('Cannot empty original LICENSE/COPYING file; license notice preservation is required');
  }

  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, String(content ?? ''), 'utf8');

  if (clean === 'plugin.json') {
    fs.writeFileSync(path.join(ssRoot, 'plugin.json'), String(content ?? ''), 'utf8');
    try {
      const parsed = JSON.parse(String(content ?? ''));
      store.updatePlugin(
        id,
        {
          ss_name: parsed.name || undefined,
          ss_version: parsed.version || undefined,
          min_version_code: Number.isFinite(Number(parsed.minVersionCode)) ? Number(parsed.minVersionCode) : undefined,
        },
        targetDb,
      );
    } catch {
      // Allow saving WIP manifest edits; validator catches JSON issues cleanly
    }
  }

  return { path: clean, size: Buffer.byteLength(String(content ?? ''), 'utf8') };
}

function computeLineDiff(originalText, modifiedText) {
  const a = String(originalText ?? '').split(/\r?\n/);
  const b = String(modifiedText ?? '').split(/\r?\n/);
  const maxLines = Math.max(a.length, b.length);
  const lines = [];
  let added = 0;
  let removed = 0;

  for (let i = 0; i < Math.min(maxLines, 2000); i++) {
    const left = a[i];
    const right = b[i];
    if (left === right) {
      lines.push({ line: i + 1, type: 'same', text: right ?? '' });
    } else {
      if (left !== undefined) {
        lines.push({ line: i + 1, type: 'del', text: left });
        removed++;
      }
      if (right !== undefined) {
        lines.push({ line: i + 1, type: 'add', text: right });
        added++;
      }
    }
  }

  return { added, removed, identical: added === 0 && removed === 0, lines, truncated: maxLines > 2000 };
}

function diffWorkspaceFile(id, relPath) {
  const workspaceDir = resolvePluginWorkspace(id);
  const origFile = path.join(workspaceDir, 'original', 'src');
  const ssFile = path.join(workspaceDir, 'sscoding', 'src');
  const { clean, abs: origAbs } = resolveInsideDir(origFile, relPath);
  const { abs: ssAbs } = resolveInsideDir(ssFile, relPath);
  const origText = fs.existsSync(origAbs) ? fs.readFileSync(origAbs, 'utf8') : '';
  const ssText = fs.existsSync(ssAbs) ? fs.readFileSync(ssAbs, 'utf8') : origText;
  return { path: clean, existsOriginal: fs.existsSync(origAbs), existsModified: fs.existsSync(ssAbs), ...computeLineDiff(origText, ssText) };
}

function updateWorkingIcon(id, iconBuffer, targetDb) {
  const { ssRoot, ssSrc } = ensureEditableCopy(id, targetDb);
  if (!Buffer.isBuffer(iconBuffer) || iconBuffer.length < 8) {
    throw new Error('Invalid icon image');
  }
  const manifestFile = path.join(ssSrc, 'plugin.json');
  let iconRel = 'icon.png';
  if (fs.existsSync(manifestFile)) {
    try {
      const mj = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
      iconRel = sanitizeArchiveEntry(mj.icon || 'icon.png') || 'icon.png';
    } catch {
      iconRel = 'icon.png';
    }
  }
  const target = resolveInsideDir(ssSrc, iconRel).abs;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, iconBuffer);
  fs.writeFileSync(path.join(ssRoot, 'icon.png'), iconBuffer);
  return { iconPath: iconRel, size: iconBuffer.length };
}

function updateMetadataFields(id, fields, targetDb) {
  const row = store.getPlugin(id, targetDb);
  if (!row) throw new Error('Plugin not found');

  const patch = {};
  if (typeof fields.ssName === 'string' && fields.ssName.trim()) patch.ss_name = fields.ssName.trim();
  if (typeof fields.ssDescription === 'string') patch.ss_description = fields.ssDescription;
  if (typeof fields.ssVersion === 'string' && fields.ssVersion.trim()) patch.ss_version = fields.ssVersion.trim();
  if (typeof fields.changelogs === 'string') patch.changelogs = fields.changelogs;
  if (typeof fields.category === 'string' && fields.category.trim()) patch.category = fields.category.trim();
  if (Array.isArray(fields.keywords)) patch.keywords_json = JSON.stringify(fields.keywords);
  if (typeof fields.supportedEditor === 'string' && ['all', 'cm', 'ace'].includes(fields.supportedEditor)) {
    patch.supported_editor = fields.supportedEditor;
  }
  if (fields.minVersionCode !== undefined && Number.isFinite(Number(fields.minVersionCode))) {
    patch.min_version_code = Number(fields.minVersionCode);
  }
  if (typeof fields.conversionNotes === 'string') patch.conversion_notes = fields.conversionNotes;

  const updated = store.updatePlugin(id, patch, targetDb);

  // Also sync editable sscoding/src/plugin.json when permitted and working copy exists
  const workspaceDir = resolvePluginWorkspace(id);
  const ssManifest = path.join(workspaceDir, 'sscoding', 'src', 'plugin.json');
  if (fs.existsSync(ssManifest) && (updated.license_status !== 'review_only' || updated.license_verified_by_admin)) {
    const manifest = JSON.parse(fs.readFileSync(ssManifest, 'utf8'));
    if (patch.ss_name) manifest.name = patch.ss_name;
    if (patch.ss_version) manifest.version = patch.ss_version;
    if (patch.min_version_code !== undefined) manifest.minVersionCode = patch.min_version_code;
    if (patch.keywords_json) manifest.keywords = JSON.parse(patch.keywords_json);
    fs.writeFileSync(ssManifest, JSON.stringify(manifest, null, 2));
    fs.writeFileSync(path.join(workspaceDir, 'sscoding', 'plugin.json'), JSON.stringify(manifest, null, 2));
  }

  return updated;
}

function validateWorkingPackage(id, targetDb) {
  const workspaceDir = resolvePluginWorkspace(id);
  const row = store.getPlugin(id, targetDb);
  const ssSrc = path.join(workspaceDir, 'sscoding', 'src');
  const origSrc = path.join(workspaceDir, 'original', 'src');
  const targetSrc = fs.existsSync(ssSrc) ? ssSrc : origSrc;

  const checks = [];
  let valid = true;

  const addCheck = (name, ok, detail) => {
    checks.push({ name, ok, detail });
    if (!ok) valid = false;
  };

  addCheck('Workspace source exists', fs.existsSync(targetSrc), targetSrc);

  const manifestFile = path.join(targetSrc, 'plugin.json');
  let manifest = null;
  if (fs.existsSync(manifestFile)) {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
      addCheck('Valid plugin.json', Boolean(manifest.id && manifest.name && manifest.version), `${manifest.id}@${manifest.version}`);
    } catch (e) {
      addCheck('Valid plugin.json', false, e.message);
    }
  } else {
    addCheck('Valid plugin.json', false, 'Missing plugin.json');
  }

  if (manifest) {
    const mainRel = sanitizeArchiveEntry(manifest.main || 'main.js') || 'main.js';
    const hasMain = fs.existsSync(path.join(targetSrc, mainRel)) || fs.existsSync(path.join(targetSrc, 'main.js'));
    addCheck('JS entry point present', hasMain, mainRel);

    const iconRel = sanitizeArchiveEntry(manifest.icon || 'icon.png') || 'icon.png';
    const hasIcon = fs.existsSync(path.join(targetSrc, iconRel));
    addCheck('Icon asset present', hasIcon, iconRel);

    const minVc = Number(manifest.minVersionCode ?? -1);
    addCheck('SS Coding minVersionCode compatible', minVc <= SS_CODING_VERSION_CODE, `minVersionCode=${minVc} (host=${SS_CODING_VERSION_CODE})`);
  }

  const licenseOk = Boolean(row?.license_verified_by_admin) || row?.license_status === 'permissive' || row?.license_status === 'copyleft';
  addCheck('License permits derivative/redistribution', licenseOk, `${row?.license_name || 'Unknown'} (${row?.license_status || 'review_only'})`);

  const report = {
    validatedAt: new Date().toISOString(),
    pluginId: id,
    valid,
    checks,
  };
  fs.writeFileSync(path.join(workspaceDir, 'validation-report.json'), JSON.stringify(report, null, 2));
  return report;
}

async function buildWorkingZip(id, targetDb) {
  const { workspaceDir, ssSrc } = ensureEditableCopy(id, targetDb);
  const validation = validateWorkingPackage(id, targetDb);
  if (!validation.valid) {
    throw new Error(`Package validation failed: ${validation.checks.filter((c) => !c.ok).map((c) => c.name).join(', ')}`);
  }

  const zip = new JSZip();
  function addDir(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        addDir(full);
      } else if (entry.isFile()) {
        const rel = path.relative(ssSrc, full).replace(/\\/g, '/');
        zip.file(rel, fs.readFileSync(full));
      }
    }
  }
  addDir(ssSrc);

  const outBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
  const distDir = path.join(workspaceDir, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  const distZipPath = path.join(distDir, `${id}.zip`);
  fs.writeFileSync(distZipPath, outBuf);
  const builtSha256 = sha256Buffer(outBuf);

  store.updatePlugin(id, { built_sha256: builtSha256 }, targetDb);
  return { distZipPath, size: outBuf.length, sha256: builtSha256, validation };
}

/**
 * Create a clean SS Coding derivative workspace for an eligible plugin without altering original/.
 */
async function convertPluginToSSCoding(id, { allowManualOverride = false, targetDb } = {}) {
  const row = store.getPlugin(id, targetDb);
  if (!row) throw new Error('Plugin not found');

  const workspaceDir = resolvePluginWorkspace(id);
  const origSrc = path.join(workspaceDir, 'original', 'src');
  if (!fs.existsSync(origSrc)) throw new Error('Plugin source is not imported yet');

  const origManifest = JSON.parse(fs.readFileSync(path.join(workspaceDir, 'original', 'plugin.json'), 'utf8'));
  const licenseReport = analyzePluginLicense({
    apiLicense: row.license_name,
    manifest: origManifest,
    srcDir: origSrc,
    workspaceDir,
    repositoryUrl: row.repository_url,
  });

  const compatReport = analyzePluginCompatibility({
    pluginRow: row,
    manifest: origManifest,
    srcDir: origSrc,
    workspaceDir,
    licenseReport,
  });

  if (licenseReport.licenseStatus === 'review_only' && !row.license_verified_by_admin) {
    store.updatePlugin(
      id,
      {
        conversion_status: 'license_blocked',
        conversion_notes: licenseReport.requirements,
      },
      targetDb,
    );
    return { status: 'license_blocked', licenseReport, compatReport };
  }

  if (compatReport.conversionStatus === 'manual_required' && !allowManualOverride) {
    store.updatePlugin(
      id,
      {
        conversion_status: 'manual_required',
        conversion_notes: compatReport.manualReasons.join(' | '),
      },
      targetDb,
    );
    return { status: 'manual_required', licenseReport, compatReport };
  }

  // Create separate editable copy (keep original/ untouched)
  const { ssRoot, ssSrc } = ensureEditableCopy(id, targetDb);
  const ssManifestPath = path.join(ssSrc, 'plugin.json');
  const ssManifest = JSON.parse(fs.readFileSync(ssManifestPath, 'utf8'));

  // Preserve original author + license + repository and record SS Coding compatibility adaptation
  const origAuthor = ssManifest.author;
  if (!ssManifest.repository && row.repository_url) ssManifest.repository = row.repository_url;
  if (!ssManifest.license || /^unknown$/i.test(String(ssManifest.license))) ssManifest.license = licenseReport.licenseName;
  if (origAuthor) {
    const existingContribs = Array.isArray(ssManifest.contributors) ? ssManifest.contributors : [];
    const hasSsNote = existingContribs.some((c) => /ss\s*coding/i.test(String(c?.name || c)));
    if (!hasSsNote) {
      ssManifest.contributors = [...existingContribs, { name: 'SS Coding Distribution (Derivative Packaging)', role: 'maintainer' }];
    }
  }
  ssManifest.sscoding = {
    adaptedFrom: 'acode',
    originalId: id,
    originalVersion: origManifest.version || row.original_version,
    targetMinVersionCode: Math.min(Number(origManifest.minVersionCode ?? 290), SS_CODING_VERSION_CODE),
    license: licenseReport.licenseName,
    attribution: licenseReport.attributionText,
  };

  fs.writeFileSync(ssManifestPath, JSON.stringify(ssManifest, null, 2));
  fs.writeFileSync(path.join(ssRoot, 'plugin.json'), JSON.stringify(ssManifest, null, 2));

  // Preserve attribution notice inside sscoding/src/ATTRIBUTION.md if not already documented
  const attrPath = path.join(ssSrc, 'ATTRIBUTION.md');
  if (!fs.existsSync(attrPath)) {
    fs.writeFileSync(
      attrPath,
      [
        `# Attribution & License Notice`,
        '',
        `- **Original Plugin:** ${origManifest.name || row.name} (${id})`,
        `- **Original Author:** ${licenseReport.originalAuthor}${licenseReport.authorGithub ? ` (@${licenseReport.authorGithub})` : ''}`,
        `- **License:** ${licenseReport.licenseName}`,
        `- **Copyright:** ${licenseReport.copyrightNotice}`,
        licenseReport.repositoryUrl ? `- **Upstream Repository:** ${licenseReport.repositoryUrl}` : '',
        '',
        `This SS Coding package preserves original authorship and license terms.`,
        '',
      ]
        .filter((l) => l !== '')
        .join('\n'),
    );
  }

  const built = await buildWorkingZip(id, targetDb);
  const readmeRel = sanitizeArchiveEntry(ssManifest.readme || 'readme.md') || 'readme.md';
  const readmeFile = fs.existsSync(path.join(ssSrc, readmeRel)) ? path.join(ssSrc, readmeRel) : path.join(ssSrc, 'README.md');
  const ssDescription = fs.existsSync(readmeFile) ? fs.readFileSync(readmeFile, 'utf8') : row.ss_description || '';

  const metadataSnapshot = {
    id,
    originalVersion: row.original_version,
    ssVersion: ssManifest.version || row.original_version,
    supportedEditor: row.supported_editor,
    minVersionCode: ssManifest.minVersionCode ?? row.min_version_code,
    originalSha256: row.original_sha256,
    builtSha256: built.sha256,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(workspaceDir, 'metadata.json'), JSON.stringify(metadataSnapshot, null, 2));

  store.updatePlugin(
    id,
    {
      conversion_status: 'converted',
      conversion_notes: allowManualOverride && compatReport.manualReasons.length ? `Manually verified & converted: ${compatReport.manualReasons.join(' | ')}` : compatReport.recommendation,
      ss_name: ssManifest.name || row.name,
      ss_version: ssManifest.version || row.original_version,
      ss_description: ssDescription,
      built_sha256: built.sha256,
      converted_at: new Date().toISOString(),
    },
    targetDb,
  );

  return { status: 'converted', built, licenseReport, compatReport };
}

module.exports = {
  sha256Buffer,
  resolvePluginWorkspace,
  sanitizeArchiveEntry,
  resolveInsideDir,
  extractOriginalZip,
  listWorkspaceFiles,
  readWorkspaceFile,
  saveWorkingFile,
  diffWorkspaceFile,
  updateWorkingIcon,
  updateMetadataFields,
  validateWorkingPackage,
  buildWorkingZip,
  convertPluginToSSCoding,
};
