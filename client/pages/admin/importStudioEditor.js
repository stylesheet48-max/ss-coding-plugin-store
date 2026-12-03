const API_BASE = '/api/admin/import-studio';

async function apiRequest(path, { method = 'GET', body, isFormData = false } = {}) {
  const headers = { 'X-Requested-With': 'XMLHttpRequest' };
  const opts = { method, headers, credentials: 'same-origin' };
  if (body !== undefined) {
    if (isFormData) {
      opts.body = body;
    } else {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
  }
  const res = await fetch(`${API_BASE}${path}`, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function btn(label, cls, onClick) {
  const b = el('button', `studio-btn ${cls || ''}`.trim(), label);
  b.type = 'button';
  b.onclick = onClick;
  return b;
}

export async function openPluginStudioEditor({ id, onUpdated, alert, confirm }) {
  const overlay = el('div', 'studio-editor-overlay');
  const modal = el('div', 'studio-editor-modal');
  overlay.append(modal);
  document.body.append(overlay);

  let detail = null;
  let activePanel = 'overview';
  let activeArea = 'sscoding';
  let activeFilePath = null;
  let fileContent = '';
  let diffData = null;
  let previewData = null;
  let busy = false;

  const statusText = el('span', 'studio-badge info', 'Loading workspace...');
  const body = el('div', 'editor-body');
  const headerTitle = el('h3', '', id);
  const headerSub = el('small', '', '');
  const header = el('div', 'editor-header');
  const titleWrap = el('div');
  titleWrap.append(headerTitle, headerSub);
  const closeBtn = btn('Close', '', () => overlay.remove());
  header.append(titleWrap, closeBtn);

  const tabsRow = el('div', 'editor-tabs');
  const footer = el('div', 'editor-footer');
  modal.append(header, tabsRow, body, footer);

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) overlay.remove();
  });

  await reload();

  async function reload() {
    detail = await apiRequest(`/plugins/${encodeURIComponent(id)}`);
    const p = detail.plugin;
    headerTitle.textContent = `${p.ss_name || p.name} (${p.id})`;
    headerSub.textContent = `Original v${p.original_version} -> SS Coding v${p.ss_version || p.original_version} · License: ${p.license_name} (${p.license_status}) · Compat: ${p.conversion_status}`;
    if (!activeFilePath) {
      const files = detail.sscodingFiles.length ? detail.sscodingFiles : detail.originalFiles;
      activeArea = detail.sscodingFiles.length ? 'sscoding' : 'original';
      activeFilePath = files.find((f) => f.path === 'plugin.json')?.path || files[0]?.path || null;
      if (activeFilePath) {
        const res = await apiRequest(`/plugins/${encodeURIComponent(id)}/file?area=${activeArea}&path=${encodeURIComponent(activeFilePath)}`);
        fileContent = res.content || '';
      }
    }
    statusText.textContent = `Publish: ${p.publish_status}`;
    render();
  }

  function renderTabs() {
    tabsRow.replaceChildren();
    for (const [key, label] of [
      ['overview', 'Overview & Reports'],
      ['files', 'Source Code & Manifest Editor'],
      ['diff', 'Original vs SS Coding Diff'],
      ['metadata', 'Metadata & Icon'],
      ['license', 'License & Attribution'],
      ['preview', 'Listing Preview & Publish'],
    ]) {
      const tabBtn = el('button', activePanel === key ? 'active' : '', label);
      tabBtn.type = 'button';
      tabBtn.onclick = async () => {
        activePanel = key;
        if (key === 'diff' && activeFilePath) {
          diffData = await apiRequest(`/plugins/${encodeURIComponent(id)}/diff?path=${encodeURIComponent(activeFilePath)}`).catch(() => null);
        }
        if (key === 'preview') {
          previewData = await apiRequest(`/plugins/${encodeURIComponent(id)}/preview`).catch(() => null);
        }
        render();
      };
      tabsRow.append(tabBtn);
    }
  }

  function renderFooter() {
    footer.replaceChildren();
    const p = detail.plugin;
    const leftGroup = el('div', 'studio-row-actions');
    leftGroup.append(statusText);

    const actions = el('div', 'studio-row-actions');
    const canModify = p.license_status !== 'review_only' || Boolean(p.license_verified_by_admin);

    const importBtn = btn(p.import_status === 'imported' ? 'Re-Import Original' : 'Import Original ZIP', '', async () => {
      await runAction(async () => {
        await apiRequest(`/plugins/${encodeURIComponent(id)}/import`, { method: 'POST' });
        await reload();
        onUpdated?.();
      });
    });

    const convertBtn = btn(
      p.conversion_status === 'manual_required' ? 'Force Convert (Manual Reviewed)' : 'Convert to SS Coding',
      'primary',
      async () => {
        await runAction(async () => {
          await apiRequest(`/plugins/${encodeURIComponent(id)}/convert`, {
            method: 'POST',
            body: { allowManualOverride: p.conversion_status === 'manual_required' },
          });
          await reload();
          onUpdated?.();
        });
      },
    );
    convertBtn.disabled = busy || p.import_status !== 'imported' || !canModify;

    const validateBtn = btn('Validate Package', '', async () => {
      await runAction(async () => {
        const res = await apiRequest(`/plugins/${encodeURIComponent(id)}/validate`, { method: 'POST' });
        await alert('Validation Report', res.validation.checks.map((c) => `${c.ok ? 'PASS' : 'FAIL'}: ${c.name} (${c.detail})`).join('\n'));
        await reload();
      });
    });
    validateBtn.disabled = busy || p.import_status !== 'imported';

    const buildBtn = btn('Build New ZIP', '', async () => {
      await runAction(async () => {
        const res = await apiRequest(`/plugins/${encodeURIComponent(id)}/build`, { method: 'POST' });
        await alert('Build Complete', `Built ZIP (${res.built.size} bytes)\nSHA-256: ${res.built.sha256}`);
        await reload();
      });
    });
    buildBtn.disabled = busy || p.import_status !== 'imported' || !canModify;

    const dlBtn = btn('Download Built ZIP', '', () => {
      window.open(`${API_BASE}/plugins/${encodeURIComponent(id)}/download-built`, '_blank');
    });
    dlBtn.disabled = !detail.hasBuiltZip;

    actions.append(importBtn, convertBtn, validateBtn, buildBtn, dlBtn);
    footer.append(leftGroup, actions);
  }

  async function runAction(fn) {
    if (busy) return;
    busy = true;
    statusText.textContent = 'Working...';
    try {
      await fn();
    } catch (err) {
      await alert('Import Studio Error', err.message || 'Operation failed');
    } finally {
      busy = false;
      renderFooter();
    }
  }

  function render() {
    renderTabs();
    renderFooter();
    body.replaceChildren();
    const p = detail.plugin;

    if (activePanel === 'overview') {
      const grid = el('div', 'editor-grid-2');
      const compatCard = el('div', 'editor-card');
      compatCard.append(el('h4', '', 'SS Coding Compatibility Report'));
      const cr = detail.conversionReport;
      compatCard.append(
        el('div', '', `Status: ${p.conversion_status} — ${cr?.recommendation || p.conversion_notes || 'Pending analysis'}`),
        el('div', '', `Supported Editor: ${p.supported_editor} · Min VersionCode: ${p.min_version_code}`),
        el('div', '', `Built-in Modules: ${(cr?.usedBuiltinModules || []).join(', ') || 'None detected'}`),
      );
      if (cr?.manualReasons?.length) {
        const ul = el('ul');
        for (const r of cr.manualReasons) ul.append(el('li', '', r));
        compatCard.append(ul);
      }

      const licCard = el('div', 'editor-card');
      licCard.append(
        el('h4', '', 'License & Attribution Compliance'),
        el('div', '', `License: ${p.license_name} (${p.license_status})`),
        el('div', '', `Author: ${p.author || 'Unknown'} ${p.author_github ? `(@${p.author_github})` : ''}`),
        el('div', '', `Repository: ${p.repository_url || 'Not provided'}`),
        el('div', '', `Original SHA-256: ${p.original_sha256 || 'Not imported'}`),
        el('div', '', `Built ZIP SHA-256: ${p.built_sha256 || 'Not built'}`),
      );
      grid.append(compatCard, licCard);

      const logsCard = el('div', 'editor-card');
      logsCard.append(el('h4', '', 'Workspace Logs'));
      const pre = el('pre', '', detail.logs.map((l) => `[${l.created_at}] (${l.phase}/${l.level}) ${l.message}`).join('\n') || 'No logs yet.');
      pre.style.maxHeight = '180px';
      pre.style.overflow = 'auto';
      pre.style.fontSize = '0.77rem';
      logsCard.append(pre);
      body.append(grid, logsCard);
      return;
    }

    if (activePanel === 'files') {
      const bar = el('div', 'studio-row-actions');
      const areaOrigBtn = btn('Original (Read-Only)', activeArea === 'original' ? 'primary' : '', async () => {
        activeArea = 'original';
        if (activeFilePath) {
          const r = await apiRequest(`/plugins/${encodeURIComponent(id)}/file?area=original&path=${encodeURIComponent(activeFilePath)}`).catch(() => ({ content: '' }));
          fileContent = r.content || '';
        }
        render();
      });
      const areaSsBtn = btn('SS Coding Editable Copy', activeArea === 'sscoding' ? 'primary' : '', async () => {
        activeArea = 'sscoding';
        if (activeFilePath) {
          const r = await apiRequest(`/plugins/${encodeURIComponent(id)}/file?area=sscoding&path=${encodeURIComponent(activeFilePath)}`).catch(() => ({ content: '' }));
          fileContent = r.content || '';
        }
        render();
      });
      areaSsBtn.disabled = detail.sscodingFiles.length === 0;
      bar.append(areaOrigBtn, areaSsBtn);

      const split = el('div', 'editor-files-split');
      const list = el('div', 'editor-file-list');
      const files = activeArea === 'sscoding' ? detail.sscodingFiles : detail.originalFiles;
      for (const f of files) {
        const fb = el('button', f.path === activeFilePath ? 'active' : '', `${f.path} (${f.size}B)`);
        fb.type = 'button';
        fb.onclick = async () => {
          activeFilePath = f.path;
          if (!f.isText) {
            fileContent = `Binary file (${f.size} bytes)`;
          } else {
            const res = await apiRequest(`/plugins/${encodeURIComponent(id)}/file?area=${activeArea}&path=${encodeURIComponent(f.path)}`).catch((e) => ({ content: e.message }));
            fileContent = res.content || '';
          }
          render();
        };
        list.append(fb);
      }

      const editorCol = el('div', 'editor-card');
      editorCol.append(el('h4', '', activeFilePath ? `${activeArea}/src/${activeFilePath}` : 'Select a file'));
      const ta = el('textarea', 'editor-code');
      ta.value = fileContent;
      ta.readOnly = activeArea === 'original';
      ta.oninput = () => {
        fileContent = ta.value;
      };
      editorCol.append(ta);
      if (activeArea === 'sscoding' && activeFilePath) {
        const saveFileBtn = btn('Save File Changes', 'primary', async () => {
          await runAction(async () => {
            await apiRequest(`/plugins/${encodeURIComponent(id)}/file`, {
              method: 'PUT',
              body: { path: activeFilePath, content: fileContent },
            });
            await reload();
          });
        });
        editorCol.append(saveFileBtn);
      }
      split.append(list, editorCol);
      body.append(bar, split);
      return;
    }

    if (activePanel === 'diff') {
      const card = el('div', 'editor-card');
      card.append(el('h4', '', `Line Diff: ${activeFilePath || 'Select a file in Source Editor'}`));
      const selectFile = el('select', 'studio-select');
      for (const f of detail.originalFiles.filter((x) => x.isText)) {
        const opt = el('option', '', f.path);
        opt.value = f.path;
        if (f.path === activeFilePath) opt.selected = true;
        selectFile.append(opt);
      }
      selectFile.onchange = async () => {
        activeFilePath = selectFile.value;
        diffData = await apiRequest(`/plugins/${encodeURIComponent(id)}/diff?path=${encodeURIComponent(activeFilePath)}`).catch(() => null);
        render();
      };
      card.append(selectFile);
      if (diffData) {
        card.append(el('div', '', `Changes: +${diffData.added} / -${diffData.removed} ${diffData.identical ? '(Identical)' : ''}`));
        const box = el('div', 'editor-diff-box');
        for (const l of diffData.lines) {
          const lineEl = el('div', `diff-line ${l.type}`, `${l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '} ${l.line}: ${l.text}`);
          box.append(lineEl);
        }
        card.append(box);
      }
      body.append(card);
      return;
    }

    if (activePanel === 'metadata') {
      const card = el('div', 'editor-card');
      card.append(el('h4', '', 'Edit SS Coding Plugin Metadata & Compatibility'));

      const nameIn = el('input', 'editor-input');
      nameIn.value = p.ss_name || p.name;
      const verIn = el('input', 'editor-input');
      verIn.value = p.ss_version || p.original_version;
      const catIn = el('input', 'editor-input');
      catIn.value = p.category || 'general';
      const edSel = el('select', 'studio-select');
      for (const ed of ['all', 'cm', 'ace']) {
        const o = el('option', '', ed);
        o.value = ed;
        if (ed === p.supported_editor) o.selected = true;
        edSel.append(o);
      }
      const minVcIn = el('input', 'editor-input');
      minVcIn.type = 'number';
      minVcIn.value = String(p.min_version_code ?? 290);
      const descIn = el('textarea', 'editor-textarea');
      descIn.rows = 6;
      descIn.value = p.ss_description || '';
      const clIn = el('textarea', 'editor-textarea');
      clIn.rows = 3;
      clIn.value = p.changelogs || '';

      card.append(
        el('label', '', 'Plugin Name'),
        nameIn,
        el('label', '', 'Version'),
        verIn,
        el('label', '', 'Category'),
        catIn,
        el('label', '', 'Supported Editor'),
        edSel,
        el('label', '', 'Min VersionCode (SS Coding host is 1011)'),
        minVcIn,
        el('label', '', 'Description (Markdown)'),
        descIn,
        el('label', '', 'Changelog'),
        clIn,
      );

      const saveMetaBtn = btn('Save Metadata & Sync Manifest', 'primary', async () => {
        await runAction(async () => {
          await apiRequest(`/plugins/${encodeURIComponent(id)}/metadata`, {
            method: 'PUT',
            body: {
              ssName: nameIn.value,
              ssVersion: verIn.value,
              category: catIn.value,
              supportedEditor: edSel.value,
              minVersionCode: Number(minVcIn.value),
              ssDescription: descIn.value,
              changelogs: clIn.value,
            },
          });
          await reload();
          onUpdated?.();
        });
      });

      const iconForm = el('div', 'studio-row-actions');
      const iconInput = el('input');
      iconInput.type = 'file';
      iconInput.accept = 'image/png,image/jpeg,image/webp';
      const iconBtn = btn('Upload Custom Icon', '', async () => {
        if (!iconInput.files?.[0]) return;
        await runAction(async () => {
          const fd = new FormData();
          fd.append('icon', iconInput.files[0]);
          await apiRequest(`/plugins/${encodeURIComponent(id)}/icon`, { method: 'POST', body: fd, isFormData: true });
          await reload();
        });
      });
      iconForm.append(iconInput, iconBtn);
      card.append(saveMetaBtn, iconForm);
      body.append(card);
      return;
    }

    if (activePanel === 'license') {
      const card = el('div', 'editor-card');
      card.append(
        el('h4', '', 'License Verification & Author Attribution'),
        el('div', '', `Detected Copyright: ${p.copyright_notice || detail.licenseReport?.copyrightNotice || 'Not found'}`),
        el('div', '', `Attribution Notice: ${p.attribution_text || detail.licenseReport?.attributionText || ''}`),
      );
      const licIn = el('input', 'editor-input');
      licIn.value = p.license_name || 'Unknown';
      const permIn = el('textarea', 'editor-textarea');
      permIn.rows = 3;
      permIn.placeholder = 'Record permission URL, email confirmation, or SPDX verification note...';
      permIn.value = p.permission_note || '';
      const chkLabel = el('label');
      const chk = el('input');
      chk.type = 'checkbox';
      chk.checked = Boolean(p.license_verified_by_admin);
      chkLabel.append(chk, ' Explicit permission / OSI license verified by Admin (unlocks editing & publishing)');

      const saveLicBtn = btn('Save License Verification', 'primary', async () => {
        await runAction(async () => {
          await apiRequest(`/plugins/${encodeURIComponent(id)}/license-verify`, {
            method: 'POST',
            body: { licenseName: licIn.value, permissionNote: permIn.value, verified: chk.checked },
          });
          await reload();
          onUpdated?.();
        });
      });
      card.append(el('label', '', 'License SPDX / Name'), licIn, el('label', '', 'Permission Note'), permIn, chkLabel, saveLicBtn);
      body.append(card);
      return;
    }

    if (activePanel === 'preview') {
      const card = el('div', 'editor-card');
      card.append(el('h4', '', 'SS Coding Store Listing Preview & Publishing'));
      if (previewData) {
        card.append(
          el('div', '', `Listing Name: ${previewData.name} (${previewData.id})`),
          el('div', '', `Version: ${previewData.version} · Category: ${previewData.category}`),
          el('div', '', `License: ${previewData.license} (${previewData.licenseStatus})`),
          el('div', '', `Original Author: ${previewData.originalAuthor || 'Unknown'} · Repo: ${previewData.repository || 'None'}`),
          el('div', '', `SHA-256: ${previewData.sha256 || 'Not built'}`),
          el('div', '', `Validation: ${previewData.validation?.valid ? 'PASSED' : 'FAILED'}`),
        );
      }

      const pubActions = el('div', 'studio-row-actions');
      const draftBtn = btn('Save as Draft', '', async () => {
        await runAction(async () => {
          await apiRequest(`/plugins/${encodeURIComponent(id)}/draft`, { method: 'POST', body: {} });
          await reload();
          onUpdated?.();
        });
      });
      const publishBtn = btn(p.publish_status === 'published' ? 'Update Existing Published Plugin' : 'Approve & Publish Plugin', 'success', async () => {
        const ok = await confirm('Publish to SS Coding Store', `Publish "${p.ss_name || p.name}" (${p.id}) with license "${p.license_name}" to your public SS Coding Plugin Store?`);
        if (!ok) return;
        await runAction(async () => {
          await apiRequest(`/plugins/${encodeURIComponent(id)}/publish`, { method: 'POST' });
          await reload();
          onUpdated?.();
        });
      });
      publishBtn.disabled = p.license_status === 'review_only' && !p.license_verified_by_admin;

      const unpublishBtn = btn('Unpublish Plugin', 'danger', async () => {
        await runAction(async () => {
          await apiRequest(`/plugins/${encodeURIComponent(id)}/unpublish`, { method: 'POST' });
          await reload();
          onUpdated?.();
        });
      });
      unpublishBtn.disabled = p.publish_status !== 'published';

      pubActions.append(draftBtn, publishBtn, unpublishBtn);
      card.append(pubActions);
      body.append(card);
    }
  }
}
