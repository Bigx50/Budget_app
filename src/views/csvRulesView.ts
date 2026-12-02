import { formatCategoryWithEmoticon } from '../constants';
import type { AppStore } from '../state/store';
import type { TransactionType } from '../types';
import { computeFilteredTotals, filterTransactionsByPeriod } from '../utils/calculations';
import {
  computeTransactionFingerprint,
  exportTransactionsToCsv,
  generateSampleCsvTemplate,
  parseCsvTransactions,
  type CsvParseResult,
  type CsvSignConvention,
  type DetectedColumns,
} from '../utils/csv';
import { formatCurrency } from '../utils/currency';
import { formatMonthLabel, formatShortDate, getTodayIso } from '../utils/date';
import {
  closeModal,
  downloadTextFile,
  escapeHtml,
  openConfirmModal,
  openModal,
  showToast,
} from '../utils/dom';
import { openCategoryManagerModal } from './categoryManagerModal';
import { openResetDataModal } from './resetModal';

interface PendingCsvState {
  filename: string;
  rawText: string;
  signConvention: CsvSignConvention;
  columnOverrides: Partial<DetectedColumns>;
  rowTypeOverrides: Map<number, TransactionType>;
}

let pendingCsv: PendingCsvState | null = null;
let ruleSearchQuery = '';

function conventionLabel(conv: Exclude<CsvSignConvention, 'auto'>): string {
  switch (conv) {
    case 'bank_signed':
      return 'Bank Signed (+ Deposit / − Expense)';
    case 'credit_card_inverted':
      return 'Credit Card (+ Charge / − Refund or Payment)';
    case 'positive_expenses':
      return 'Unsigned Positive Amounts (Type/Category rules)';
  }
}

function buildEffectiveRows(
  result: CsvParseResult,
  overrides: Map<number, TransactionType>
): CsvParseResult['rows'] {
  return result.rows.map((r) => {
    const forcedType = overrides.get(r.rowNumber);
    if (!forcedType || forcedType === r.transaction.type) return r;
    const nextCat =
      forcedType === 'income' && r.transaction.category === 'Other'
        ? 'Other Income'
        : forcedType === 'expense' && r.transaction.category === 'Other Income'
          ? 'Other'
          : r.transaction.category;
    return {
      ...r,
      transaction: {
        ...r.transaction,
        type: forcedType,
        category: nextCat,
      },
    };
  });
}

function buildColumnSelectOptions(headers: readonly string[], selectedIdx: number): string {
  return [
    `<option value="-1" ${selectedIdx === -1 ? 'selected' : ''}>— None —</option>`,
    ...headers.map(
      (h, idx) =>
        `<option value="${idx}" ${idx === selectedIdx ? 'selected' : ''}>Col ${idx + 1}: ${escapeHtml(
          h || '(blank)'
        )}</option>`
    ),
  ].join('');
}

function renderCsvPreview(host: HTMLElement, store: AppStore): void {
  const previewBox = host.querySelector<HTMLElement>('#csv-preview-container');
  if (!previewBox) return;

  if (!pendingCsv) {
    previewBox.innerHTML = '';
    return;
  }

  const parsed = parseCsvTransactions(pendingCsv.rawText, store.getState().keywordRules, {
    signConvention: pendingCsv.signConvention,
    columnOverrides: pendingCsv.columnOverrides,
  });
  const effectiveRows = buildEffectiveRows(parsed, pendingCsv.rowTypeOverrides);

  // Multiset duplicate estimate matching store.importCsvTransactions exactly
  const existingCounts = new Map<string, number>();
  for (const t of store.getState().transactions) {
    const fp = computeTransactionFingerprint(t);
    existingCounts.set(fp, (existingCounts.get(fp) ?? 0) + 1);
  }

  let duplicateEstimate = 0;
  for (const r of effectiveRows) {
    const fp = computeTransactionFingerprint(r.transaction);
    const remaining = existingCounts.get(fp) ?? 0;
    if (remaining > 0) {
      existingCounts.set(fp, remaining - 1);
      duplicateEstimate += 1;
    }
  }
  const newEstimate = effectiveRows.length - duplicateEstimate;

  const previewTotals = computeFilteredTotals(
    effectiveRows.map((r, i) => ({ ...r.transaction, id: `preview_${i}` }))
  );

  const detectedLabels = [
    parsed.columns.date >= 0 ? `Date: "${parsed.headers[parsed.columns.date]}"` : null,
    parsed.columns.description >= 0
      ? `Desc: "${parsed.headers[parsed.columns.description]}"`
      : null,
    parsed.columns.amount >= 0 ? `Amount: "${parsed.headers[parsed.columns.amount]}"` : null,
    parsed.columns.debit >= 0 ? `Debit: "${parsed.headers[parsed.columns.debit]}"` : null,
    parsed.columns.credit >= 0 ? `Credit: "${parsed.headers[parsed.columns.credit]}"` : null,
    parsed.columns.category >= 0 ? `Category: "${parsed.headers[parsed.columns.category]}"` : null,
    parsed.columns.type >= 0 ? `Type: "${parsed.headers[parsed.columns.type]}"` : null,
    parsed.columns.account >= 0 ? `Account: "${parsed.headers[parsed.columns.account]}"` : null,
  ].filter(Boolean);

  const columnRemapperHtml =
    parsed.headers.length > 0
      ? `<details class="details-toggle" style="margin-top:0;">
           <summary>Adjust Detected Columns (${parsed.headers.length} columns found)</summary>
           <div class="form-grid" style="margin-top:10px;">
             ${(
               [
                 ['date', 'Date'],
                 ['description', 'Description / Merchant'],
                 ['amount', 'Amount (Single Column)'],
                 ['type', 'Type / Dr-Cr'],
                 ['debit', 'Debit / Withdrawal'],
                 ['credit', 'Credit / Deposit'],
                 ['category', 'Category'],
                 ['account', 'Account'],
               ] as [keyof DetectedColumns, string][]
             )
               .map(
                 ([colKey, label]) => `
                 <div class="field">
                   <label class="field-label" for="map-col-${colKey}">${label}</label>
                   <select id="map-col-${colKey}" class="select" data-col-map="${colKey}">
                     ${buildColumnSelectOptions(parsed.headers, parsed.columns[colKey])}
                   </select>
                 </div>
               `
               )
               .join('')}
           </div>
         </details>`
      : '';

  const skippedDetailsHtml =
    parsed.skippedRows.length > 0
      ? `<details class="details-toggle" style="margin-top:0;">
           <summary>View ${parsed.skippedRows.length} skipped ${
             parsed.skippedRows.length === 1 ? 'row' : 'rows'
           }</summary>
           <ul class="setup-steps" style="margin-bottom:0;">
             ${parsed.skippedRows
               .slice(0, 25)
               .map(
                 (s) =>
                   `<li>Row ${s.rowNumber}: ${escapeHtml(s.reason)}</li>`
               )
               .join('')}
           </ul>
         </details>`
      : '';

  previewBox.innerHTML = `
    <div class="csv-preview-box">
      <div class="overview-toolbar">
        <div>
          <strong>Parsed: ${escapeHtml(pendingCsv.filename)}</strong>
          <p class="card-subtitle">
            ${effectiveRows.length} valid rows • ${newEstimate} new • ${duplicateEstimate} duplicates •
            ${parsed.autoCategorizedCount} auto-categorized
            ${parsed.skippedRows.length > 0 ? ` • ${parsed.skippedRows.length} skipped` : ''}
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            effectiveRows.length > 0
              ? `<button type="button" class="btn btn--secondary btn--sm" id="btn-csv-flip-all">Flip All Types ⇄</button>`
              : ''
          }
          <button type="button" class="btn btn--ghost btn--sm" id="btn-csv-clear-preview">Clear Preview</button>
        </div>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;justify-content:space-between;">
        <div class="field" style="min-width:250px;flex:1 1 260px;">
          <label class="field-label" for="csv-sign-convention">Amount Sign Convention</label>
          <select id="csv-sign-convention" class="select">
            <option value="auto" ${pendingCsv.signConvention === 'auto' ? 'selected' : ''}>
              Auto-Detected: ${escapeHtml(conventionLabel(parsed.detectedSignConvention))}
            </option>
            <option value="bank_signed" ${pendingCsv.signConvention === 'bank_signed' ? 'selected' : ''}>
              Bank Signed (+ Deposit / − Expense)
            </option>
            <option value="credit_card_inverted" ${
              pendingCsv.signConvention === 'credit_card_inverted' ? 'selected' : ''
            }>
              Credit Card (+ Charge / − Refund or Payment)
            </option>
            <option value="positive_expenses" ${
              pendingCsv.signConvention === 'positive_expenses' ? 'selected' : ''
            }>
              Unsigned Positive Amounts (Type/Category rules)
            </option>
          </select>
        </div>

        <div class="filtered-totals" style="flex:1 1 280px;padding:9px 14px;">
          <div class="filtered-totals__metrics">
            <span>Deposits: <strong class="money tone-pine">${formatCurrency(
              previewTotals.income
            )}</strong></span>
            <span>Expenses: <strong class="money tone-vermilion">${formatCurrency(
              previewTotals.expenses
            )}</strong></span>
            <span>Net: <strong class="money ${
              previewTotals.net >= 0 ? 'tone-pine' : 'tone-vermilion'
            }">${formatCurrency(previewTotals.net, { signed: previewTotals.net !== 0 })}</strong></span>
          </div>
        </div>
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

      ${columnRemapperHtml}
      ${skippedDetailsHtml}

      ${
        effectiveRows.length > 0
          ? `<p class="card-subtitle">Tip: Click any <strong>Income</strong> / <strong>Expense</strong> pill below to flip a row before importing.</p>
             <div class="table-wrap" style="max-height:280px;">
               <table class="ledger-table">
                 <thead>
                   <tr>
                     <th>Date</th>
                     <th>Description</th>
                     <th>Category</th>
                     <th>Type (Click to flip)</th>
                     <th class="is-right">Amount</th>
                   </tr>
                 </thead>
                 <tbody>
                   ${effectiveRows
                     .slice(0, 40)
                     .map((r) => {
                       const isInc = r.transaction.type === 'income';
                       return `
                         <tr>
                           <td class="tabular">${escapeHtml(r.transaction.date)}</td>
                           <td>${escapeHtml(r.transaction.description)}</td>
                           <td>
                             <span class="badge ${
                               r.autoCategorized ? 'badge--indigo' : 'badge--neutral'
                             }">
                               ${escapeHtml(
                                 formatCategoryWithEmoticon(
                                   r.transaction.category,
                                   store.getState().categories
                                 )
                               )}
                               ${r.autoCategorized ? ' ★ auto' : ''}
                             </span>
                           </td>
                           <td>
                             <button
                               type="button"
                               class="badge ${isInc ? 'badge--pine' : 'badge--vermilion'}"
                               data-flip-row="${r.rowNumber}"
                               title="Click to toggle Income / Expense"
                               style="cursor:pointer;border:none;"
                             >
                               ${isInc ? 'Income (Deposit)' : 'Expense'} ⇄
                             </button>
                           </td>
                           <td class="is-right money ${isInc ? 'tone-pine' : 'tone-vermilion'}">
                             <strong>${formatCurrency(
                               isInc ? r.transaction.amount : -r.transaction.amount,
                               { signed: true }
                             )}</strong>
                           </td>
                         </tr>
                       `;
                     })
                     .join('')}
                 </tbody>
               </table>
             </div>
             ${
               effectiveRows.length > 40
                 ? `<p class="card-subtitle">Showing first 40 of ${effectiveRows.length} rows.</p>`
                 : ''
             }
             <div class="csv-actions-row">
               <button type="button" class="btn btn--pine" id="btn-csv-commit-merge">
                 Merge (${newEstimate} new, skip ${duplicateEstimate} duplicates)
               </button>
               <button type="button" class="btn btn--vermilion" id="btn-csv-commit-replace">
                 Replace Entire Ledger (${effectiveRows.length} rows)
               </button>
             </div>`
          : `<p class="tone-vermilion">${escapeHtml(
              parsed.skippedRows[0]?.reason ?? 'No valid transactions detected in this CSV.'
            )}</p>`
      }
    </div>
  `;

  previewBox.querySelector('#btn-csv-clear-preview')?.addEventListener('click', () => {
    pendingCsv = null;
    renderCsvPreview(host, store);
  });

  previewBox.querySelector('#btn-csv-flip-all')?.addEventListener('click', () => {
    if (!pendingCsv) return;
    for (const r of effectiveRows) {
      pendingCsv.rowTypeOverrides.set(
        r.rowNumber,
        r.transaction.type === 'income' ? 'expense' : 'income'
      );
    }
    renderCsvPreview(host, store);
  });

  previewBox.querySelectorAll<HTMLSelectElement>('[data-col-map]').forEach((sel) => {
    sel.addEventListener('change', () => {
      if (!pendingCsv) return;
      const key = sel.dataset.colMap as keyof DetectedColumns;
      pendingCsv.columnOverrides = {
        ...pendingCsv.columnOverrides,
        [key]: Number(sel.value),
      };
      pendingCsv.rowTypeOverrides.clear();
      renderCsvPreview(host, store);
    });
  });

  previewBox
    .querySelector<HTMLSelectElement>('#csv-sign-convention')
    ?.addEventListener('change', (e) => {
      if (!pendingCsv) return;
      pendingCsv.signConvention = (e.target as HTMLSelectElement).value as CsvSignConvention;
      pendingCsv.rowTypeOverrides.clear();
      renderCsvPreview(host, store);
    });

  previewBox.querySelectorAll<HTMLButtonElement>('[data-flip-row]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!pendingCsv) return;
      const rowNum = Number(btn.dataset.flipRow);
      const currentRow = effectiveRows.find((r) => r.rowNumber === rowNum);
      if (!currentRow) return;
      const flipped: TransactionType =
        currentRow.transaction.type === 'income' ? 'expense' : 'income';
      pendingCsv.rowTypeOverrides.set(rowNum, flipped);
      renderCsvPreview(host, store);
    });
  });

  previewBox.querySelector('#btn-csv-commit-merge')?.addEventListener('click', () => {
    if (!pendingCsv) return;
    const rowsToImport = effectiveRows.map((r) => r.transaction);
    const autoCount = parsed.autoCategorizedCount;
    // Clear preview BEFORE store mutation so synchronous re-render doesn't re-draw a stale preview
    pendingCsv = null;
    const report = store.importCsvTransactions(rowsToImport, 'merge');
    if (report.importedCount === 0) {
      renderCsvPreview(host, store);
    }
    showToast(
      `Imported ${report.importedCount} new, skipped ${report.skippedDuplicates} duplicates (${autoCount} auto-categorized) (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`,
      'success',
      4500
    );
  });

  previewBox.querySelector('#btn-csv-commit-replace')?.addEventListener('click', () => {
    if (!pendingCsv) return;
    const filename = pendingCsv.filename;
    const rowsToImport = effectiveRows.map((r) => r.transaction);
    openConfirmModal({
      title: 'Replace Entire Ledger',
      message: `This will replace all ${store.getState().transactions.length} existing transactions with ${rowsToImport.length} rows from "${filename}". Continue?`,
      confirmLabel: 'Replace Ledger',
      danger: true,
      onConfirm: () => {
        pendingCsv = null;
        const report = store.importCsvTransactions(rowsToImport, 'replace');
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

  const categories = store.getState().categories;
  grid.innerHTML = entries
    .map(
      ([kw, cat]) => `
      <span class="rule-chip">
        <span class="rule-chip__kw">${escapeHtml(kw)}</span>
        <span class="rule-chip__arrow">→</span>
        <span class="rule-chip__cat">${escapeHtml(formatCategoryWithEmoticon(cat, categories))}</span>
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

function openApplyKeywordRulesModal(store: AppStore): void {
  const state = store.getState();
  const ui = store.getUi();
  const hasSpecificPeriod = ui.selectedPeriod !== 'all';
  const periodLabel = hasSpecificPeriod ? formatMonthLabel(ui.selectedPeriod, true) : 'All Months';

  let activeScope: 'all' | string = 'all';
  const initialUncat = store.previewKeywordRuleApplication({
    scope: activeScope,
    mode: 'uncategorized_only',
  });
  const initialAll = store.previewKeywordRuleApplication({
    scope: activeScope,
    mode: 'all_matching',
  });
  let activeMode: 'uncategorized_only' | 'all_matching' =
    initialUncat.matches.length > 0 || initialAll.matches.length === 0
      ? 'uncategorized_only'
      : 'all_matching';

  const renderModalInner = (dialog: HTMLElement): void => {
    const body = dialog.querySelector<HTMLElement>('.modal-body');
    if (!body) return;
    const categories = store.getState().categories;
    const uncatPreview = store.previewKeywordRuleApplication({
      scope: activeScope,
      mode: 'uncategorized_only',
    });
    const allPreview = store.previewKeywordRuleApplication({
      scope: activeScope,
      mode: 'all_matching',
    });
    const current = activeMode === 'uncategorized_only' ? uncatPreview : allPreview;
    const shown = current.matches.slice(0, 80);

    body.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:12px;align-items:center;justify-content:space-between;">
        <div class="segmented" role="group" aria-label="Rule update mode">
          <button
            type="button"
            class="segmented__btn ${activeMode === 'uncategorized_only' ? 'is-active' : ''}"
            data-rule-mode="uncategorized_only"
          >Uncategorized Only (${uncatPreview.matches.length})</button>
          <button
            type="button"
            class="segmented__btn ${activeMode === 'all_matching' ? 'is-active' : ''}"
            data-rule-mode="all_matching"
          >All Matching (${allPreview.matches.length})</button>
        </div>

        ${
          hasSpecificPeriod
            ? `<div class="segmented" role="group" aria-label="Rule period scope">
                 <button
                   type="button"
                   class="segmented__btn ${activeScope === 'all' ? 'is-active' : ''}"
                   data-rule-scope="all"
                 >All Months</button>
                 <button
                   type="button"
                   class="segmented__btn ${activeScope === ui.selectedPeriod ? 'is-active' : ''}"
                   data-rule-scope="${escapeHtml(ui.selectedPeriod)}"
                 >${escapeHtml(periodLabel)}</button>
               </div>`
            : ''
        }
      </div>

      <p class="card-subtitle" style="margin-bottom:10px;">
        Type-safe guard active: Income/Expense types, amounts, dates, and manual keyword rules are never altered.
        ${
          current.skippedTypeConflictCount > 0
            ? `<strong>${current.skippedTypeConflictCount}</strong> opposite-type ${
                current.skippedTypeConflictCount === 1 ? 'entry' : 'entries'
              } safely protected.`
            : ''
        }
      </p>

      ${
        current.matches.length === 0
          ? `<div class="empty-state" style="padding:24px 14px;">
               <div class="empty-state__kaomoji kaomoji">(◕‿◕✿)</div>
               <p class="empty-state__desc">
                 ${
                   activeMode === 'uncategorized_only' && allPreview.matches.length > 0
                     ? `All uncategorized entries are up to date. Switch to "All Matching (${allPreview.matches.length})" above to re-categorize previously categorized entries.`
                     : 'Every matching transaction already has the category assigned by your Adaptive Keyword Rules.'
                 }
               </p>
             </div>`
          : `<div class="audit-tx-list">
               ${shown
                 .map(
                   (m) => `
                 <div class="audit-tx-row is-likely" style="cursor:default;">
                   <div class="audit-tx-row__body">
                     <div class="audit-tx-row__top">
                       <span class="ledger-desc">${escapeHtml(m.transaction.description)}</span>
                       <strong class="money ${
                         m.transaction.type === 'income' ? 'tone-pine' : 'tone-vermilion'
                       } audit-tx-row__amt">${formatCurrency(m.transaction.amount)}</strong>
                     </div>
                     <div class="audit-tx-row__meta">
                       <span class="tabular">${escapeHtml(formatShortDate(m.transaction.date))}</span>
                       <span class="badge badge--neutral">${escapeHtml(
                         formatCategoryWithEmoticon(m.oldCategory, categories)
                       )}</span>
                       <span>→</span>
                       <span class="badge badge--pine">${escapeHtml(
                         formatCategoryWithEmoticon(m.newCategory, categories)
                       )}</span>
                       <span>(rule: "${escapeHtml(m.matchedKeyword)}")</span>
                     </div>
                   </div>
                 </div>
               `
                 )
                 .join('')}
               ${
                 current.matches.length > shown.length
                   ? `<p class="card-subtitle" style="text-align:center;padding:6px 0;">
                        + ${current.matches.length - shown.length} additional matching transactions will also be updated.
                      </p>`
                   : ''
               }
             </div>`
      }

      <div class="modal-actions">
        <button type="button" class="btn btn--ghost" data-modal-close="true">Cancel</button>
        <button
          type="button"
          class="btn btn--pine"
          id="btn-confirm-apply-rules"
          ${current.matches.length === 0 ? 'disabled' : ''}
        >
          Apply to ${current.matches.length} ${current.matches.length === 1 ? 'Transaction' : 'Transactions'}
        </button>
      </div>
    `;

    body.querySelectorAll<HTMLButtonElement>('[data-rule-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.ruleMode as 'uncategorized_only' | 'all_matching';
        if (nextMode && nextMode !== activeMode) {
          activeMode = nextMode;
          renderModalInner(dialog);
        }
      });
    });

    body.querySelectorAll<HTMLButtonElement>('[data-rule-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextScope = btn.dataset.ruleScope;
        if (nextScope && nextScope !== activeScope) {
          activeScope = nextScope;
          renderModalInner(dialog);
        }
      });
    });

    body.querySelector('#btn-confirm-apply-rules')?.addEventListener('click', () => {
      const result = store.applyKeywordRulesToTransactions({
        scope: activeScope,
        mode: activeMode,
      });
      closeModal();
      if (result.updatedCount > 0) {
        showToast(
          `Updated ${result.updatedCount} ${
            result.updatedCount === 1 ? 'transaction' : 'transactions'
          } with Adaptive Keyword Rules (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`,
          'success'
        );
      } else {
        showToast('No transactions needed category updates.', 'info');
      }
    });
  };

  openModal({
    title: 'Apply Adaptive Keyword Rules',
    subtitle: `Scan ${state.transactions.length.toLocaleString()} recorded transactions using your ${
      Object.keys(state.keywordRules).length
    } keyword rules (longest-keyword-first).`,
    width: 'lg',
    bodyHtml: '',
    onMount: (dialog) => renderModalInner(dialog),
  });
}

export function renderCsvRulesView(container: HTMLElement, store: AppStore): void {
  const state = store.getState();
  const ui = store.getUi();
  const activePeriodTx = filterTransactionsByPeriod(state.transactions, ui.selectedPeriod);
  const allCategories = Array.from(
    new Set([...state.categories.map((c) => c.name), ...Object.values(state.keywordRules)])
  ).sort((a, b) => a.localeCompare(b));

  container.innerHTML = `
    <div class="view-stack">
      <!-- CSV Import & Export Card -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Smart CSV Import &amp; Export</h2>
            <p class="card-subtitle">
              RFC-4180 parser with bank/card sign detection, separate Debit/Credit support, word-boundary categorization &amp; duplicate protection
            </p>
          </div>
          <button type="button" class="btn btn--ghost btn--sm" id="btn-download-sample-csv">
            Download Sample CSV
          </button>
        </div>

        <div class="dropzone" id="csv-dropzone" role="button" tabindex="0">
          <input type="file" id="csv-file-input" accept=".csv,text/csv,.tsv" class="sr-only" />
          <div class="dropzone__title">Drop a bank or budget .CSV file here, or click to browse</div>
          <div class="dropzone__sub">
            Recognizes Date (YYYY-MM-DD, MM/DD/YYYY), Description/Merchant/Payee, Category, Type, Amount or Debit/Credit, Account, Notes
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
          <button
            type="button"
            class="btn btn--pine btn--sm"
            id="btn-export-excel-report"
            ${state.transactions.length === 0 && state.netWorthAccounts.length === 0 ? 'disabled' : ''}
          >
            Export Excel Report (.xlsx)
          </button>
          <button
            type="button"
            class="btn btn--ghost btn--sm tone-vermilion"
            id="btn-csv-reset-app"
          >
            Clear &amp; Reset Data…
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
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button
              type="button"
              class="btn btn--pine btn--sm"
              id="btn-apply-keyword-rules"
              ${state.transactions.length === 0 ? 'disabled' : ''}
            >
              Apply Adaptive Key Rules
            </button>
            <button type="button" class="btn btn--secondary btn--sm" id="btn-csv-categories">
              Customize Categories &amp; Icons
            </button>
            <button type="button" class="btn btn--ghost btn--sm" id="btn-reset-rules">
              Restore Default Rules
            </button>
          </div>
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
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c)}">${escapeHtml(
                      formatCategoryWithEmoticon(c, state.categories)
                    )}</option>`
                )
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
      pendingCsv = {
        filename: file.name,
        rawText: String(reader.result ?? ''),
        signConvention: 'auto',
        columnOverrides: {},
        rowTypeOverrides: new Map(),
      };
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

  container.querySelector<HTMLButtonElement>('#btn-export-excel-report')?.addEventListener(
    'click',
    async (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      const originalLabel = btn.textContent ?? '';
      btn.disabled = true;
      btn.textContent = 'Building Excel Report...';
      try {
        const { exportFinancialExcelReport } = await import('../utils/excelReport');
        const filename = await exportFinancialExcelReport(
          store.getState(),
          store.getUi().selectedPeriod
        );
        showToast(`Exported Excel Report: ${filename} (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`, 'success');
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Failed to build Excel report.',
          'danger'
        );
      } finally {
        btn.disabled = false;
        btn.textContent = originalLabel;
      }
    }
  );

  container.querySelector('#btn-csv-reset-app')?.addEventListener('click', () => {
    openResetDataModal(store);
  });

  container.querySelector('#btn-apply-keyword-rules')?.addEventListener('click', () => {
    openApplyKeywordRulesModal(store);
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
    showToast(
      `Saved rule: "${kw.toLowerCase()}" → ${cat}. Click "Apply Adaptive Key Rules" to update past entries.`,
      'success'
    );
  });

  container
    .querySelector<HTMLInputElement>('#rules-filter-input')
    ?.addEventListener('input', (e) => {
      ruleSearchQuery = (e.target as HTMLInputElement).value;
      renderRulesGrid(container, store);
    });

  container.querySelector('#btn-csv-categories')?.addEventListener('click', () => {
    openCategoryManagerModal(store);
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
