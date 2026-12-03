const fs = require('node:fs');
const path = require('node:path');

// Exact built-in module registry from SS Coding Android runtime (Acode/src/lib/acode.js)
const SS_CODING_VERSION_CODE = 1011;

const SS_CODING_BUILTIN_MODULES = new Set([
  'config',
  'Url',
  'page',
  'Color',
  'fonts',
  'toast',
  'alert',
  'select',
  'loader',
  'dialogBox',
  'prompt',
  'intent',
  'fileList', // supported with deprecation warning; prefer fileIndex
  'fileIndex',
  'fs',
  'confirm',
  'helpers',
  'palette',
  'projects',
  'tutorial',
  'aceModes',
  'themes',
  'editorLanguages',
  'editorThemes',
  'lsp',
  'settings',
  'sideButton',
  'EditorFile',
  'inputhints',
  'openfolder',
  'colorPicker',
  'actionStack',
  'multiPrompt',
  'addedfolder',
  'contextMenu',
  'fileBrowser',
  'fsOperation',
  'keyboard',
  'windowResize',
  'encodings',
  'themeBuilder',
  'selectionMenu',
  'sidebarApps',
  'terminal',
  'webview',
  'orientation',
  'fullscreen',
  'codemirror',
  'codeHighlight',
  '@codemirror/autocomplete',
  '@codemirror/commands',
  '@codemirror/language',
  '@codemirror/lint',
  '@codemirror/search',
  '@codemirror/state',
  '@codemirror/view',
  '@lezer/common',
  '@lezer/highlight',
  '@lezer/lr',
  'createKeyboardEvent',
  'toInternalUrl',
  'commands',
]);

function walkJsFiles(dir, out = []) {
  if (!dir || !fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsFiles(full, out);
    } else if (/\.(?:js|mjs|cjs)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Static-only compatibility analyzer against SS Coding runtime (zero code execution).
 */
function analyzePluginCompatibility({ pluginRow, manifest, srcDir, workspaceDir, licenseReport }) {
  const jsFiles = walkJsFiles(srcDir);
  const usedBuiltinModules = new Set();
  const deprecatedModules = new Set();
  const unknownRequiredModules = new Set();
  const aceApiMatches = [];
  const nativeOrUnsupportedMatches = [];

  for (const file of jsFiles) {
    const stat = fs.statSync(file);
    if (stat.size > 4 * 1024 * 1024) continue; // Guard against huge prebundled vendor assets stalling regex scan
    const rel = path.relative(srcDir, file).replace(/\\/g, '/');
    const code = fs.readFileSync(file, 'utf8');

    // Inspect acode.require("...") / acode.require('...')
    const reqRegex = /acode\.require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    let m;
    while ((m = reqRegex.exec(code)) !== null) {
      const modName = m[1].trim();
      if (modName === 'fileList') {
        deprecatedModules.add(modName);
        usedBuiltinModules.add(modName);
      } else if (SS_CODING_BUILTIN_MODULES.has(modName)) {
        usedBuiltinModules.add(modName);
      } else if (!modName.startsWith('.') && !modName.startsWith('/')) {
        unknownRequiredModules.add(`${modName} (${rel})`);
      }
    }

    // Detect direct legacy Ace editor API dependencies incompatible with CodeMirror 6 core
    const aceChecks = [
      ['window.ace / ace.require / ace.define', /\bace\.(?:require|define|edit|config)\b/],
      ['editorManager.editor.session (Ace EditSession)', /editorManager\.editor\.session\b/],
      ['editorManager.editor.getSession (Ace API)', /editorManager\.editor\.getSession\s*\(/],
      ['editorManager.editor.renderer (Ace VirtualRenderer)', /editorManager\.editor\.renderer\b/],
    ];
    for (const [label, pattern] of aceChecks) {
      if (pattern.test(code)) {
        aceApiMatches.push({ file: rel, reason: label });
      }
    }

    if (/\bcordova\.(?:plugins|exec)\b/.test(code) && !/typeof\s+cordova/.test(code)) {
      nativeOrUnsupportedMatches.push({ file: rel, reason: 'Unchecked direct cordova runtime dependency' });
    }
  }

  const supportedEditor = manifest?.supported_editor || pluginRow?.supported_editor || 'cm';
  const minVc = Number(manifest?.minVersionCode ?? pluginRow?.min_version_code ?? -1);
  const externalDeps = Array.isArray(manifest?.dependencies) ? manifest.dependencies.filter(Boolean) : [];
  const manualReasons = [];

  if (supportedEditor === 'ace') {
    manualReasons.push('Plugin targets legacy Ace editor only (supported_editor=ace); SS Coding uses CodeMirror 6.');
  }
  if (aceApiMatches.length > 0 && supportedEditor !== 'all') {
    manualReasons.push(`Direct Ace editor APIs detected (${aceApiMatches.map((x) => x.reason).slice(0, 3).join('; ')}).`);
  }
  if (minVc > SS_CODING_VERSION_CODE) {
    manualReasons.push(`Requires newer host app minVersionCode (${minVc} > SS Coding ${SS_CODING_VERSION_CODE}).`);
  }
  if (externalDeps.length > 0) {
    manualReasons.push(`Declares external Acode plugin dependencies: ${externalDeps.join(', ')}`);
  }
  if (unknownRequiredModules.size > 0) {
    manualReasons.push(`References non-builtin acode.require modules: ${[...unknownRequiredModules].slice(0, 5).join(', ')}`);
  }
  if (jsFiles.length === 0) {
    manualReasons.push('No JavaScript entry or source files found inside extracted archive.');
  }

  const isLicensePermitted =
    Boolean(pluginRow?.license_verified_by_admin) ||
    licenseReport?.licenseStatus === 'permissive' ||
    licenseReport?.licenseStatus === 'copyleft';

  let conversionStatus;
  let recommendation;
  if (manualReasons.length > 0) {
    conversionStatus = 'manual_required';
    recommendation = 'Requires Manual Conversion';
  } else if (!isLicensePermitted) {
    conversionStatus = 'license_blocked';
    recommendation = 'Review-Only (License Verification Required)';
  } else {
    conversionStatus = 'ready';
    recommendation = 'Compatible with SS Coding CodeMirror 6 runtime';
  }

  const report = {
    analyzedAt: new Date().toISOString(),
    ssCodingVersionCode: SS_CODING_VERSION_CODE,
    jsFileCount: jsFiles.length,
    supportedEditor,
    minVersionCode: minVc,
    usedBuiltinModules: [...usedBuiltinModules],
    deprecatedModules: [...deprecatedModules],
    unknownRequiredModules: [...unknownRequiredModules],
    externalDependencies: externalDeps,
    aceApiMatches,
    nativeOrUnsupportedMatches,
    manualReasons,
    conversionStatus,
    recommendation,
  };

  if (workspaceDir && fs.existsSync(workspaceDir)) {
    fs.writeFileSync(path.join(workspaceDir, 'conversion-report.json'), JSON.stringify(report, null, 2));
  }

  return report;
}

module.exports = {
  SS_CODING_VERSION_CODE,
  SS_CODING_BUILTIN_MODULES,
  analyzePluginCompatibility,
};
