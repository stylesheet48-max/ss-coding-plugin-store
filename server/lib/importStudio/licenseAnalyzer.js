const fs = require('node:fs');
const path = require('node:path');

const PERMISSIVE_LICENSES = new Map([
  ['mit', 'MIT'],
  ['mit license', 'MIT'],
  ['apache-2.0', 'Apache-2.0'],
  ['apache 2.0', 'Apache-2.0'],
  ['apache license 2.0', 'Apache-2.0'],
  ['bsd-3-clause', 'BSD-3-Clause'],
  ['bsd 3-clause', 'BSD-3-Clause'],
  ['bsd-2-clause', 'BSD-2-Clause'],
  ['isc', 'ISC'],
]);

const COPYLEFT_LICENSES = new Map([
  ['gpl-3.0', 'GPL-3.0'],
  ['gpl-3.0-only', 'GPL-3.0-only'],
  ['gpl-3.0-or-later', 'GPL-3.0-or-later'],
  ['gpl-2.0', 'GPL-2.0'],
  ['agpl-3.0', 'AGPL-3.0'],
  ['agpl-3.0-only', 'AGPL-3.0-only'],
  ['lgpl-3.0', 'LGPL-3.0'],
]);

function normalizeLicenseName(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned || /^unknown$/i.test(cleaned)) return 'Unknown';
  const lower = cleaned.toLowerCase();
  if (PERMISSIVE_LICENSES.has(lower)) return PERMISSIVE_LICENSES.get(lower);
  if (COPYLEFT_LICENSES.has(lower)) return COPYLEFT_LICENSES.get(lower);
  return cleaned;
}

function classifyLicense(rawLicense) {
  const licenseName = normalizeLicenseName(rawLicense);
  const lower = licenseName.toLowerCase();

  if (PERMISSIVE_LICENSES.has(lower)) {
    return {
      licenseName,
      licenseStatus: 'permissive',
      redistributionAllowed: true,
      modificationAllowed: true,
      attributionRequired: true,
      requirements: 'Preserve original copyright notice and license text; credit original author in derivative listing.',
    };
  }

  if (COPYLEFT_LICENSES.has(lower)) {
    return {
      licenseName,
      licenseStatus: 'copyleft',
      redistributionAllowed: true,
      modificationAllowed: true,
      attributionRequired: true,
      requirements: 'Copyleft license: derivative distribution must carry identical copyleft license, copyright notice, and source code availability.',
    };
  }

  return {
    licenseName,
    licenseStatus: 'review_only',
    redistributionAllowed: false,
    modificationAllowed: false,
    attributionRequired: true,
    requirements: 'License is missing, unknown, or restrictive/proprietary. Keep in review-only state until explicit author permission or valid OSI license verification.',
  };
}

function detectLicenseInSourceTree(srcDir) {
  if (!srcDir || !fs.existsSync(srcDir)) return { detectedLicense: null, copyrightLines: [], licenseFiles: [] };

  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  const licenseFiles = [];
  const copyrightLines = [];
  let detectedLicense = null;

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!/^(license|copying|notice)(\..*)?$/i.test(entry.name)) continue;

    licenseFiles.push(entry.name);
    const full = path.join(srcDir, entry.name);
    const text = fs.readFileSync(full, 'utf8').slice(0, 12000);

    for (const line of text.split(/\r?\n/)) {
      if (/copyright|\(c\)|©/i.test(line)) {
        const clean = line.trim();
        if (clean && copyrightLines.length < 8) copyrightLines.push(clean);
      }
    }

    if (!detectedLicense) {
      if (/permission is hereby granted, free of charge/i.test(text) || /\bMIT License\b/i.test(text)) {
        detectedLicense = 'MIT';
      } else if (/apache license[\s\S]{0,40}version 2\.0/i.test(text)) {
        detectedLicense = 'Apache-2.0';
      } else if (/gnu affero general public license/i.test(text)) {
        detectedLicense = 'AGPL-3.0';
      } else if (/gnu general public license[\s\S]{0,80}version 3/i.test(text)) {
        detectedLicense = 'GPL-3.0-or-later';
      } else if (/redistribution and use in source and binary forms[\s\S]{0,400}neither the name/i.test(text)) {
        detectedLicense = 'BSD-3-Clause';
      }
    }
  }

  return { detectedLicense, copyrightLines, licenseFiles };
}

function analyzePluginLicense({ apiLicense, manifest, srcDir, workspaceDir, repositoryUrl }) {
  const sourceScan = detectLicenseInSourceTree(srcDir);
  const rawCandidate =
    (manifest?.license && !/^unknown$/i.test(String(manifest.license).trim()) ? manifest.license : null) ||
    (apiLicense && !/^unknown$/i.test(String(apiLicense).trim()) ? apiLicense : null) ||
    sourceScan.detectedLicense ||
    'Unknown';

  const classified = classifyLicense(rawCandidate);
  const authorObj = manifest?.author && typeof manifest.author === 'object' ? manifest.author : {};
  const authorName = authorObj.name || (typeof manifest?.author === 'string' ? manifest.author : null) || 'Original Author';
  const authorGithub = authorObj.github || null;
  const authorUrl = authorObj.url || null;

  const copyrightNotice =
    sourceScan.copyrightLines.join(' | ') || `Copyright (c) ${authorName}${repositoryUrl ? ` (${repositoryUrl})` : ''}`;
  const attributionText = `Original plugin "${manifest?.name || ''}" by ${authorName}${authorGithub ? ` (@${authorGithub})` : ''}. Licensed under ${classified.licenseName}.${repositoryUrl ? ` Source: ${repositoryUrl}` : ''}`;

  const report = {
    analyzedAt: new Date().toISOString(),
    licenseName: classified.licenseName,
    licenseStatus: classified.licenseStatus,
    redistributionAllowed: classified.redistributionAllowed,
    modificationAllowed: classified.modificationAllowed,
    attributionRequired: classified.attributionRequired,
    requirements: classified.requirements,
    originalAuthor: authorName,
    authorGithub,
    authorUrl,
    repositoryUrl: repositoryUrl || manifest?.repository || null,
    copyrightNotice,
    attributionText,
    licenseFilesFound: sourceScan.licenseFiles,
    detectedFromSourceFile: sourceScan.detectedLicense,
  };

  if (workspaceDir && fs.existsSync(workspaceDir)) {
    fs.writeFileSync(path.join(workspaceDir, 'license-report.json'), JSON.stringify(report, null, 2));
  }

  return report;
}

module.exports = {
  normalizeLicenseName,
  classifyLicense,
  detectLicenseInSourceTree,
  analyzePluginLicense,
};
