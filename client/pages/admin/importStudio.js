import './importStudio.scss';
import alert from 'components/dialogs/alert';
import confirm from 'components/dialogs/confirm';
import createRefreshButton from 'components/refreshButton';
import { openPluginStudioEditor } from './importStudioEditor';

const API_BASE = '/api/admin/import-studio';

async function studioFetch(path, { method = 'GET', body } = {}) {
  const headers = { 'X-Requested-With': 'XMLHttpRequest' };
  const opts = { method, headers, credentials: 'same-origin' };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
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

function badge(text, tone = 'muted') {
  return el('span', `studio-badge ${tone}`, text);
}

export default function ImportStudio({ signal } = {}) {
  const root = el('section', 'import-studio');

  let overview = null;
  let listData = { items: [], total: 0, page: 1, limit: 25, totalPages: 1 };
  let filters = { search: '', category: 'all', importStatus: 'all', conversionStatus: 'all', licenseStatus: 'all', publishStatus: 'all', page: 1 };
  const selectedIds = new Set();
  let busy = false;
  let pollTimer = null;
  let activeJobLogs = [];

  signal?.addEventListener('abort', () => {
    if (pollTimer) clearInterval(pollTimer);
  }, { once: true });

  const metricsWrap = el('div', 'studio-metrics');
  const actionsWrap = el('div', 'studio-actions');
  const jobBanner = el('div', 'studio-job-banner');
  jobBanner.hidden = true;
  const filtersWrap = el('div', 'studio-filters');
  const bulkWrap = el('div', 'studio-bulk-bar');
  const tableWrap = el('div', 'studio-table-wrap');
  const paginationWrap = el('div', 'studio-pagination');

  root.append(metricsWrap, actionsWrap, jobBanner, filtersWrap, bulkWrap, tableWrap, paginationWrap);

  const refresh = createRefreshButton({
    label: 'Refresh Studio',
    onRefresh: loadAll,
    signal,
    canRefresh: () => !busy,
  });
  root.refreshButton = refresh.button;

  buildControls();
  loadAll();
  return root;

  function makeBtn(label, cls, onClick) {
    const b = el('button', `studio-btn ${cls || ''}`.trim(), label);
    b.type = 'button';
    b.onclick = onClick;
    return b;
  }

  function buildControls() {
    actionsWrap.replaceChildren(
      makeBtn('Refresh Plugin Catalog', 'primary', async () => {
        if (busy) return;
        busy = true;
        try {
          const res = await studioFetch('/discover', { method: 'POST' });
          await loadAll();
          await alert('Catalog Discovery Complete', `Discovered ${res.report.totalDiscovered} unique free Acode plugins.`);
        } catch (err) {
          await alert('Catalog Discovery Failed', err.message);
        } finally {
          busy = false;
        }
      }),
      makeBtn('Import All Free Plugins', 'primary', () => startImportJob('all')),
      makeBtn('Resume Failed Imports', '', () => startImportJob('resume_failed')),
      makeBtn('Batch Convert Permissive', 'success', async () => {
        const ok = await confirm('Batch Convert Eligible Plugins', 'Convert imported MIT/Apache-2.0/BSD-3-Clause plugins that passed static compatibility checks into sscoding/ workspaces?');
        if (!ok) return;
        busy = true;
        try {
          const res = await studioFetch('/batch-convert', { method: 'POST', body: {} });
          await loadAll();
          await alert('Batch Conversion Finished', `Processed: ${res.job.processed_count}, Converted: ${res.job.success_count}, Skipped: ${res.job.skipped_count}, Failed: ${res.job.failed_count}`);
        } catch (err) {
          await alert('Batch Conversion Failed', err.message);
        } finally {
          busy = false;
        }
      }),
      makeBtn('Export Reports (JSON)', '', async () => {
        try {
          const reports = await studioFetch('/reports');
          const blob = new Blob([JSON.stringify(reports, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `sscoding-acode-import-reports-${new Date().toISOString().slice(0, 10)}.json`;
          a.click();
          URL.revokeObjectURL(url);
        } catch (err) {
          await alert('Export Failed', err.message);
        }
      }),
    );

    const searchIn = el('input', 'studio-input');
    searchIn.placeholder = 'Search plugin ID, name, author, keyword...';
    let searchTimer = null;
    searchIn.oninput = () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        filters.search = searchIn.value;
        filters.page = 1;
        loadPlugins();
      }, 220);
    };

    const catSel = makeSelect('Category', ['all', 'ai-assist', 'git-vcs', 'languages', 'themes', 'terminal', 'snippets', 'tools', 'general'], (v) => {
      filters.category = v;
      filters.page = 1;
      loadPlugins();
    });
    const impSel = makeSelect('Import', ['all', 'discovered', 'imported', 'failed', 'importing'], (v) => {
      filters.importStatus = v;
      filters.page = 1;
      loadPlugins();
    });
    const convSel = makeSelect('Conversion', ['all', 'ready', 'converted', 'manual_required', 'license_blocked', 'not_analyzed'], (v) => {
      filters.conversionStatus = v;
      filters.page = 1;
      loadPlugins();
    });
    const licSel = makeSelect('License', ['all', 'permissive', 'copyleft', 'review_only'], (v) => {
      filters.licenseStatus = v;
      filters.page = 1;
      loadPlugins();
    });
    const pubSel = makeSelect('Publish', ['all', 'not_published', 'draft', 'published', 'unpublished'], (v) => {
      filters.publishStatus = v;
      filters.page = 1;
      loadPlugins();
    });

    filtersWrap.replaceChildren(searchIn, catSel, impSel, convSel, licSel, pubSel);

    bulkWrap.replaceChildren(
      makeBtn('Select Page', '', () => {
        for (const item of listData.items) selectedIds.add(item.id);
        renderTable();
      }),
      makeBtn('Clear Selection', '', () => {
        selectedIds.clear();
        renderTable();
      }),
      makeBtn('Import Selected', 'primary', () => {
        if (!selectedIds.size) return alert('Selection Empty', 'Select one or more plugins first.');
        return startImportJob('selected', [...selectedIds]);
      }),
      makeBtn('Convert Selected Permissive', 'success', async () => {
        if (!selectedIds.size) return alert('Selection Empty', 'Select one or more plugins first.');
        const res = await studioFetch('/batch-convert', { method: 'POST', body: { pluginIds: [...selectedIds] } });
        await loadAll();
        await alert('Selected Conversion Complete', `Converted: ${res.job.success_count}, Skipped: ${res.job.skipped_count}`);
      }),
    );
  }

  function makeSelect(label, options, onChange) {
    const sel = el('select', 'studio-select');
    for (const val of options) {
      const opt = el('option', '', val === 'all' ? `${label}: All` : val);
      opt.value = val;
      sel.append(opt);
    }
    sel.onchange = () => onChange(sel.value);
    return sel;
  }

  async function startImportJob(mode, pluginIds) {
    try {
      const { job } = await studioFetch('/jobs/import', { method: 'POST', body: { mode, pluginIds } });
      renderJob(job, []);
      startPolling(job.id);
    } catch (err) {
      await alert('Import Job Error', err.message);
    }
  }

  function startPolling(jobId) {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      try {
        const res = await studioFetch(`/jobs/${encodeURIComponent(jobId)}`);
        overview = { ...(overview || {}), stats: res.stats };
        activeJobLogs = res.logs || [];
        renderMetrics();
        renderJob(res.job, activeJobLogs);
        if (res.job.status !== 'running') {
          clearInterval(pollTimer);
          pollTimer = null;
          loadAll();
        }
      } catch {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }, 1500);
  }

  async function loadAll() {
    try {
      const [ov, list] = await Promise.all([studioFetch('/overview'), studioFetch(listQuery())]);
      overview = ov;
      listData = list;
      activeJobLogs = ov.recentLogs || [];
      renderMetrics();
      if (ov.stats?.activeJob) {
        renderJob(ov.stats.activeJob, activeJobLogs);
        if (ov.stats.activeJob.status === 'running' && !pollTimer) startPolling(ov.stats.activeJob.id);
      }
      renderTable();
    } catch (err) {
      tableWrap.replaceChildren(el('p', 'error', err.message));
    }
  }

  async function loadPlugins() {
    try {
      listData = await studioFetch(listQuery());
      renderTable();
    } catch (err) {
      tableWrap.replaceChildren(el('p', 'error', err.message));
    }
  }

  function listQuery() {
    const qs = new URLSearchParams({
      search: filters.search,
      category: filters.category,
      importStatus: filters.importStatus,
      conversionStatus: filters.conversionStatus,
      licenseStatus: filters.licenseStatus,
      publishStatus: filters.publishStatus,
      page: String(filters.page),
      limit: String(listData.limit || 25),
    });
    return `/plugins?${qs.toString()}`;
  }

  function renderMetrics() {
    const s = overview?.stats || {};
    const cards = [
      ['Total Discovered', s.totalDiscovered ?? 0, 'accent'],
      ['Imported', s.imported ?? 0, 'success'],
      ['Pending Import', s.pendingImport ?? 0, ''],
      ['Failed', s.failedImport ?? 0, 'danger'],
      ['Processed', s.processed ?? 0, ''],
      ['Ready for Conversion', s.readyForConversion ?? 0, 'accent'],
      ['Converted (SS Coding)', s.converted ?? 0, 'success'],
      ['Manual Required', s.manualRequired ?? 0, 'warn'],
      ['Review-Only License', s.licenseBlocked ?? 0, 'warn'],
      ['Published to Store', s.published ?? 0, 'success'],
    ];
    metricsWrap.replaceChildren(
      ...cards.map(([label, value, cls]) => {
        const card = el('div', `studio-metric-card ${cls}`.trim());
        card.append(el('span', 'metric-label', label), el('span', 'metric-value', String(value)));
        return card;
      }),
    );
  }

  function renderJob(job, logs) {
    if (!job) {
      jobBanner.hidden = true;
      return;
    }
    jobBanner.hidden = false;
    const total = Math.max(Number(job.total_count || 0), 1);
    const pct = Math.min(100, Math.round(((Number(job.processed_count || 0)) / total) * 100));
    const top = el('div', 'job-top');
    top.append(
      el('span', '', `Job ${job.job_type} (${job.status}): ${job.processed_count}/${job.total_count} processed · ${job.success_count} ok · ${job.failed_count} failed · ${job.skipped_count} skipped`),
      el('span', '', job.current_plugin_id ? `Current: ${job.current_plugin_id}` : ''),
    );
    const track = el('div', 'job-bar-track');
    const fill = el('div', 'job-bar-fill');
    fill.style.width = `${pct}%`;
    track.append(fill);

    const logBox = el('pre', 'job-logs', (logs || []).slice(0, 12).map((l) => `[${l.phase}/${l.level}] ${l.message}`).join('\n'));
    jobBanner.replaceChildren(top, track, logBox);
  }

  function renderTable() {
    const table = el('table', 'studio-table');
    const thead = el('thead');
    const hr = el('tr');
    for (const title of ['', 'Plugin', 'Category', 'License', 'Import', 'Compatibility / Conversion', 'Publish', 'Actions']) {
      hr.append(el('th', '', title));
    }
    thead.append(hr);

    const tbody = el('tbody');
    if (!listData.items.length) {
      const tr = el('tr');
      const td = el('td', '', 'No plugins discovered or matching filters yet. Click "Refresh Plugin Catalog".');
      td.colSpan = 8;
      tr.append(td);
      tbody.append(tr);
    }

    for (const item of listData.items) {
      const tr = el('tr');
      const chkTd = el('td');
      const chk = el('input');
      chk.type = 'checkbox';
      chk.checked = selectedIds.has(item.id);
      chk.onchange = () => {
        if (chk.checked) selectedIds.add(item.id);
        else selectedIds.delete(item.id);
      };
      chkTd.append(chk);

      const infoTd = el('td');
      infoTd.append(
        el('strong', '', `${item.ss_name || item.name} `),
        el('small', '', `(${item.id} · v${item.original_version})`),
        el('div', '', `by ${item.author || 'Unknown'} · ${item.downloads_remote} downloads`),
      );

      const catTd = el('td', '', `${item.category} (${item.supported_editor})`);

      const licTone = item.license_status === 'permissive' ? 'ok' : item.license_status === 'copyleft' ? 'info' : 'warn';
      const licTd = el('td');
      licTd.append(badge(`${item.license_name} (${item.license_status})`, licTone));

      const impTone = item.import_status === 'imported' ? 'ok' : item.import_status === 'failed' ? 'err' : 'muted';
      const impTd = el('td');
      impTd.append(badge(item.import_status, impTone));
      if (item.error_message) impTd.append(el('div', '', item.error_message));

      const convTone =
        item.conversion_status === 'converted'
          ? 'ok'
          : item.conversion_status === 'ready'
            ? 'info'
            : item.conversion_status === 'manual_required'
              ? 'warn'
              : 'muted';
      const convTd = el('td');
      convTd.append(badge(item.conversion_status === 'manual_required' ? 'Requires Manual Conversion' : item.conversion_status, convTone));

      const pubTone = item.publish_status === 'published' ? 'ok' : item.publish_status === 'draft' ? 'info' : 'muted';
      const pubTd = el('td');
      pubTd.append(badge(item.publish_status, pubTone));

      const actTd = el('td');
      const actRow = el('div', 'studio-row-actions');
      actRow.append(
        makeBtn('Import', '', async () => {
          try {
            await studioFetch(`/plugins/${encodeURIComponent(item.id)}/import`, { method: 'POST' });
            await loadAll();
          } catch (err) {
            await alert('Import Failed', err.message);
          }
        }),
        makeBtn('Studio', 'primary', () => {
          openPluginStudioEditor({ id: item.id, onUpdated: loadAll, alert, confirm });
        }),
      );
      actTd.append(actRow);

      tr.append(chkTd, infoTd, catTd, licTd, impTd, convTd, pubTd, actTd);
      tbody.append(tr);
    }

    table.append(thead, tbody);
    tableWrap.replaceChildren(table);

    const prev = makeBtn('Previous', '', () => {
      if (filters.page > 1) {
        filters.page -= 1;
        loadPlugins();
      }
    });
    prev.disabled = listData.page <= 1;
    const next = makeBtn('Next', '', () => {
      if (filters.page < listData.totalPages) {
        filters.page += 1;
        loadPlugins();
      }
    });
    next.disabled = listData.page >= listData.totalPages;
    paginationWrap.replaceChildren(
      el('span', '', `Showing page ${listData.page} of ${listData.totalPages} (${listData.total} plugins)`),
      el('div', 'studio-row-actions'),
    );
    paginationWrap.lastChild.append(prev, next);
  }
}
