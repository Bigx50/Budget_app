import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../constants';
import type { AppStore } from '../state/store';
import { filterTransactionsByPeriod } from '../utils/calculations';
import {
  computeTransactionFingerprint,
  exportTransactionsToCsv,
  generateSampleCsvTemplate,
  parseCsvTransactions,
  type CsvParseResult,
} from '../utils/csv';
import { formatCurrency } from '../utils/currency';
import { formatMonthLabel, getTodayIso } from '../utils/date';
import { downloadTextFile, escapeHtml, openConfirmModal, showToast } from '../utils/dom';

let pendingPreview: { filename: string; result: CsvParseResult } | null = null;
let ruleSearchQuery = '';

function renderCsvPreview(host: HTMLElement, store: AppStore): void {
  const previewBox = host.querySelector<HTMLElement>('#csv-preview-container');
  if (!previewBox) return;

  if (!pendingPreview) {
    previewBox.innerHTML = '';
    return;
  }

  const { filename, result } = pendingPreview;
  const existingFingerprints = new Set(
    store.getState().transactions.map((t) => computeTransactionFingerprint(t))
  );

  let duplicateEstimate = 0;
  const seenInFile = new Set<string>();
  for (const r of result.rows) {
    const fp = computeTransactionFingerprint(r.transaction);
    if (existingFingerprints.has(fp) || seenInFile.has(fp)) {
      duplicateEstimate += 1;
    } else {
      seenInFile.add(fp);
    }
  }
  const newEstimate = result.rows.length - duplicateEstimate;

  const detectedLabels = [
    result.columns.date >= 0 ? `Date: "${result.headers[result.columns.date]}"` : null,
    result.columns.description >= 0
      ? `Desc: "${result.headers[result.columns.description]}"`
      : null,
    result.columns.amount >= 0 ? `Amount: "${result.headers[result.columns.amount]}"` : null,
    result.columns.debit >= 0 ? `Debit: "${result.headers[result.columns.debit]}"` : null,
    result.columns.credit >= 0 ? `Credit: "${result.headers[result.columns.credit]}"` : null,
    result.columns.category >= 0 ? `Category: "${result.headers[result.columns.category]}"` : null,
    result.columns.type >= 0 ? `Type: "${result.headers[result.columns.type]}"` : null,
  ].filter(Boolean);

  previewBox.innerHTML = `
    <div class="csv-preview-box">
      <div class="overview-toolbar">
        <div>
          <strong>Parsed: ${escapeHtml(filename)}</strong>
          <p class="card-subtitle">
            ${result.rows.length} valid rows • ${newEstimate} new • ${duplicateEstimate} duplicates •
            ${result.autoCategorizedCount} auto-categorized by keyword rules
            ${result.skippedRows.length > 0 ? ` • ${result.skippedRows.length} skipped` : ''}
          </p>
        </div>
        <button type="button" class="btn btn--ghost btn--sm" id="btn-csv-clear-preview">Clear Preview</button>
      </div>

      ${
        detectedLabels.length > 0
          ? `<div style="display:flex;flex-wrap:wrap;gap:6px;">
               ${detectedLabels
                 .map((lbl) => `<span class="badge badge--neutral">${escapeHtml(lbl!)}</span>`)
                 .join('')}
             </div>`
          : ''
      }

      ${
        result.rows.length > 0
          ? `<div class="table-wrap" style="max-height:240px;">
               <table class="ledger-table">
                 <thead>
                   <tr>
                     <th>Date</th>
                     <th>Description</th>
                     <th>Category</th>
                     <th>Type</th>
                     <th class="is-right">Amount</th>
                   </tr>
                 </thead>
                 <tbody>
                   ${result.rows
                     .slice(0, 12)
                     .map(
                       (r) => `
                     <tr>
                       <td class="tabular">${escapeHtml(r.transaction.date)}</td>
                       <td>${escapeHtml(r.transaction.description)}</td>
                       <td>
                         <span class="badge ${
                           r.autoCategorized ? 'badge--indigo' : 'badge--neutral'
                         }">
                           ${escapeHtml(r.transaction.category)}
                           ${r.autoCategorized ? ' ★ auto' : ''}
                         </span>
                       </td>
                       <td>${escapeHtml(r.transaction.type)}</td>
                       <td class="is-right money">${formatCurrency(r.transaction.amount)}</td>
                     </tr>
                   `
                     )
                     .join('')}
                 </tbody>
               </table>
             </div>
             ${
               result.rows.length > 12
                 ? `<p class="card-subtitle">Showing first 12 of ${result.rows.length} rows.</p>`
                 : ''
             }
             <div class="csv-actions-row">
               <button type="button" class="btn btn--pine" id="btn-csv-commit-merge">
                 Merge (${newEstimate} new, skip ${duplicateEstimate} duplicates)
               </button>
               <button type="button" class="btn btn--vermilion" id="btn-csv-commit-replace">
                 Replace Entire Ledger (${result.rows.length} rows)
               </button>
             </div>`
          : `<p class="tone-vermilion">${escapeHtml(
              result.skippedRows[0]?.reason ?? 'No valid transactions detected in this CSV.'
            )}</p>`
      }
    </div>
  `;

  previewBox.querySelector('#btn-csv-clear-preview')?.addEventListener('click', () => {
    pendingPreview = null;
    renderCsvPreview(host, store);
  });

  previewBox.querySelector('#btn-csv-commit-merge')?.addEventListener('click', () => {
    if (!pendingPreview) return;
    const report = store.importCsvTransactions(
      pendingPreview.result.rows.map((r) => r.transaction),
      'merge'
    );
    const autoCount = pendingPreview.result.autoCategorizedCount;
    pendingPreview = null;
    showToast(
      `Imported ${report.importedCount} new, skipped ${report.skippedDuplicates} duplicates (${autoCount} auto-categorized) (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`,
      'success',
      4500
    );
  });

  previewBox.querySelector('#btn-csv-commit-replace')?.addEventListener('click', () => {
    if (!pendingPreview) return;
    const rows = pendingPreview.result.rows.map((r) => r.transaction);
    openConfirmModal({
      title: 'Replace Entire Ledger',
      message: `This will replace all ${store.getState().transactions.length} existing transactions with ${rows.length} rows from "${filename}". Continue?`,
      confirmLabel: 'Replace Ledger',
      danger: true,
      onConfirm: () => {
        const report = store.importCsvTransactions(rows, 'replace');
        pendingPreview = null;
        showToast(
          `Ledger replaced with ${report.importedCount} transactions (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`,
          'success'
        );
      },
    });
  });
}

function renderRulesGrid(host: HTMLElement, store: AppStore): void {
  const grid = host.querySelector<HTMLElement>('#rules-chips-grid');
  const countEl = host.querySelector<HTMLElement>('#rules-count-label');
  if (!grid) return;

  const rules = store.getState().keywordRules;
  const query = ruleSearchQuery.trim().toLowerCase();
  const entries = Object.entries(rules)
    .filter(([kw, cat]) => !query || kw.includes(query) || cat.toLowerCase().includes(query))
    .sort((a, b) => b[0].length - a[0].length || a[0].localeCompare(b[0]));

  if (countEl) {
    countEl.textContent = `${entries.length} of ${Object.keys(rules).length} rules (sorted longest-keyword-first)`;
  }

  if (entries.length === 0) {
    grid.innerHTML = `<p class="card-subtitle">No matching keyword rules (・_・;)</p>`;
    return;
  }

  grid.innerHTML = entries
    .map(
      ([kw, cat]) => `
      <span class="rule-chip">
        <span class="rule-chip__kw">${escapeHtml(kw)}</span>
        <span class="rule-chip__arrow">→</span>
        <span class="rule-chip__cat">${escapeHtml(cat)}</span>
        <button
          type="button"
          class="rule-chip__del"
          data-del-rule="${escapeHtml(kw)}"
          title="Remove rule"
          aria-label="Remove keyword rule ${escapeHtml(kw)}"
        >&times;</button>
      </span>
    `
    )
    .join('');

  grid.querySelectorAll<HTMLButtonElement>('[data-del-rule]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kw = btn.dataset.delRule;
      if (kw) {
        store.deleteKeywordRule(kw);
        showToast(`Removed keyword rule "${kw}".`, 'info');
      }
    });
  });
}

export function renderCsvRulesView(container: HTMLElement, store: AppStore): void {
  const state = store.getState();
  const ui = store.getUi();
  const activePeriodTx = filterTransactionsByPeriod(state.transactions, ui.selectedPeriod);
  const allCategories = Array.from(
    new Set([...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES, ...Object.values(state.keywordRules)])
  ).sort((a, b) => a.localeCompare(b));

  container.innerHTML = `
    <div class="view-stack">
      <!-- CSV Import & Export Card -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Smart CSV Import &amp; Export</h2>
            <p class="card-subtitle">
              RFC-4180 parser with auto column detection, longest-keyword categorization, and duplicate-safe Merge mode
            </p>
          </div>
          <button type="button" class="btn btn--ghost btn--sm" id="btn-download-sample-csv">
            Download Sample CSV
          </button>
        </div>

        <div class="dropzone" id="csv-dropzone" role="button" tabindex="0">
          <input type="file" id="csv-file-input" accept=".csv,text/csv" class="sr-only" />
          <div class="dropzone__title">Drop a bank or budget .CSV file here, or click to browse</div>
          <div class="dropzone__sub">
            Recognizes Date (YYYY-MM-DD, MM/DD/YYYY), Description/Merchant/Payee, Category, Type, Amount/Debit/Credit, Account, Notes
          </div>
        </div>

        <div id="csv-preview-container"></div>

        <div class="csv-actions-row">
          <button
            type="button"
            class="btn btn--secondary btn--sm"
            id="btn-export-all-csv"
            ${state.transactions.length === 0 ? 'disabled' : ''}
          >
            Export All Transactions (${state.transactions.length})
          </button>
          <button
            type="button"
            class="btn btn--secondary btn--sm"
            id="btn-export-period-csv"
            ${activePeriodTx.length === 0 ? 'disabled' : ''}
          >
            Export ${
              ui.selectedPeriod === 'all'
                ? 'Active Selection'
                : escapeHtml(formatMonthLabel(ui.selectedPeriod, true))
            } (${activePeriodTx.length})
          </button>
        </div>
      </div>

      <!-- Adaptive Keyword Rule Manager -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Adaptive Keyword Rule Manager</h2>
            <p class="card-subtitle" id="rules-count-label"></p>
          </div>
          <button type="button" class="btn btn--ghost btn--sm" id="btn-reset-rules">
            Restore Default Rules
          </button>
        </div>

        <form id="add-rule-form" class="rules-toolbar">
          <div class="field">
            <label class="field-label" for="rule-keyword-input">Merchant Keyword</label>
            <input
              type="text"
              id="rule-keyword-input"
              class="input"
              placeholder="e.g., blue bottle, trader joe, gym"
              required
            />
          </div>
          <div class="field">
            <label class="field-label" for="rule-category-select">Auto-Assign Category</label>
            <select id="rule-category-select" class="select">
              ${allCategories
                .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
                .join('')}
            </select>
          </div>
          <button type="submit" class="btn btn--primary">+ Save Rule</button>
        </form>

        <div class="field" style="margin-top:14px;max-width:340px;">
          <label class="field-label" for="rules-filter-input">Filter Rules</label>
          <input
            type="search"
            id="rules-filter-input"
            class="input"
            placeholder="Search keyword or category..."
            value="${escapeHtml(ruleSearchQuery)}"
          />
        </div>

        <div class="rules-grid" id="rules-chips-grid"></div>
      </div>
    </div>
  `;

  renderCsvPreview(container, store);
  renderRulesGrid(container, store);

  const fileInput = container.querySelector<HTMLInputElement>('#csv-file-input');
  const dropzone = container.querySelector<HTMLElement>('#csv-dropzone');

  const handleFile = (file: File): void => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      const result = parseCsvTransactions(text, store.getState().keywordRules);
      pendingPreview = { filename: file.name, result };
      renderCsvPreview(container, store);
    };
    reader.readAsText(file);
  };

  dropzone?.addEventListener('click', () => fileInput?.click());
  dropzone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput?.click();
    }
  });
  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });
  dropzone?.addEventListener('dragleave', () => {
    dropzone.classList.remove('is-dragover');
  });
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
    const file = e.dataTransfer?.files[0];
    if (file) handleFile(file);
  });

  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) handleFile(file);
    fileInput.value = '';
  });

  container.querySelector('#btn-download-sample-csv')?.addEventListener('click', () => {
    downloadTextFile('antigravity-budget-sample.csv', generateSampleCsvTemplate(), 'text/csv');
    showToast('Downloaded sample CSV template.', 'info');
  });

  container.querySelector('#btn-export-all-csv')?.addEventListener('click', () => {
    const csv = exportTransactionsToCsv(store.getState().transactions);
    downloadTextFile(`antigravity-budget-all-${getTodayIso()}.csv`, csv, 'text/csv');
    showToast('Exported all transactions to CSV (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
  });

  container.querySelector('#btn-export-period-csv')?.addEventListener('click', () => {
    const period = store.getUi().selectedPeriod;
    const rows = filterTransactionsByPeriod(store.getState().transactions, period);
    const csv = exportTransactionsToCsv(rows);
    downloadTextFile(`antigravity-budget-${period}-${getTodayIso()}.csv`, csv, 'text/csv');
    showToast('Exported active period to CSV (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
  });

  container.querySelector<HTMLFormElement>('#add-rule-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const kwInput = container.querySelector<HTMLInputElement>('#rule-keyword-input');
    const catSelect = container.querySelector<HTMLSelectElement>('#rule-category-select');
    const kw = kwInput?.value.trim() ?? '';
    const cat = catSelect?.value ?? '';
    if (!kw) {
      showToast('Enter a merchant keyword.', 'warning');
      return;
    }
    store.setKeywordRule(kw, cat);
    if (kwInput) kwInput.value = '';
    showToast(`Saved rule: "${kw.toLowerCase()}" → ${cat}`, 'success');
  });

  container
    .querySelector<HTMLInputElement>('#rules-filter-input')
    ?.addEventListener('input', (e) => {
      ruleSearchQuery = (e.target as HTMLInputElement).value;
      renderRulesGrid(container, store);
    });

  container.querySelector('#btn-reset-rules')?.addEventListener('click', () => {
    openConfirmModal({
      title: 'Restore Default Keyword Rules',
      message: 'Replace your current keyword dictionary with the starter default rules?',
      confirmLabel: 'Restore Defaults',
      onConfirm: () => {
        store.resetDefaultKeywordRules();
        showToast('Default keyword rules restored.', 'info');
      },
    });
  });
}
