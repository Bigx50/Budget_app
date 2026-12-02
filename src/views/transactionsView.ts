import { formatCategoryWithEmoticon } from '../constants';
import type { AppStore } from '../state/store';
import type { Transaction } from '../types';
import { computeFilteredTotals, filterTransactionsByPeriod } from '../utils/calculations';
import { looksLikeDepositDescription } from '../utils/csv';
import { formatCurrency } from '../utils/currency';
import { formatMonthLabel, formatShortDate } from '../utils/date';
import { closeModal, escapeHtml, openConfirmModal, openModal, showToast } from '../utils/dom';
import { openCategoryManagerModal } from './categoryManagerModal';
import { openTransactionModal } from './transactionModal';

type SortOption = 'newest' | 'oldest' | 'highest' | 'lowest';

const filterState = {
  search: '',
  type: 'all' as 'all' | 'expense' | 'income',
  category: 'all',
  sort: 'newest' as SortOption,
};

function applyLedgerFilters(transactions: readonly Transaction[]): Transaction[] {
  const query = filterState.search.trim().toLowerCase();

  const filtered = transactions.filter((tx) => {
    if (filterState.type !== 'all' && tx.type !== filterState.type) return false;
    if (filterState.category !== 'all' && tx.category !== filterState.category) return false;
    if (query) {
      const hay = `${tx.description} ${tx.category} ${tx.account} ${tx.notes} ${tx.date}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    switch (filterState.sort) {
      case 'oldest':
        return a.date.localeCompare(b.date);
      case 'highest':
        return b.amount - a.amount || b.date.localeCompare(a.date);
      case 'lowest':
        return a.amount - b.amount || b.date.localeCompare(a.date);
      case 'newest':
      default:
        return b.date.localeCompare(a.date);
    }
  });

  return filtered;
}

function renderLedgerRowsAndTotals(host: HTMLElement, store: AppStore): void {
  const state = store.getState();
  const ui = store.getUi();
  const periodTx = filterTransactionsByPeriod(state.transactions, ui.selectedPeriod);
  const filtered = applyLedgerFilters(periodTx);
  const totals = computeFilteredTotals(filtered);

  const totalsEl = host.querySelector<HTMLElement>('#ledger-filtered-totals');
  const resultsEl = host.querySelector<HTMLElement>('#ledger-results-region');

  if (totalsEl) {
    totalsEl.innerHTML = `
      <span>
        Showing <strong>${filtered.length}</strong> of ${periodTx.length} ${
          periodTx.length === 1 ? 'transaction' : 'transactions'
        }
      </span>
      <div class="filtered-totals__metrics">
        <span>Income: <strong class="money tone-pine">${formatCurrency(totals.income)}</strong></span>
        <span>Expenses: <strong class="money tone-vermilion">${formatCurrency(totals.expenses)}</strong></span>
        <span>Net: <strong class="money ${totals.net >= 0 ? 'tone-pine' : 'tone-vermilion'}">${formatCurrency(
          totals.net,
          { signed: totals.net !== 0 }
        )}</strong></span>
      </div>
    `;
  }

  if (!resultsEl) return;

  if (filtered.length === 0) {
    resultsEl.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__kaomoji kaomoji">(・_・;)</div>
        <h3 class="empty-state__title">${
          periodTx.length === 0 ? 'No transactions in this period' : 'No matching transactions'
        }</h3>
        <p class="empty-state__desc">
          ${
            periodTx.length === 0
              ? 'Add an entry manually, import a CSV file, or load sample data to get started.'
              : 'Try clearing your search term or widening the Type and Category filters.'
          }
        </p>
        <div class="empty-state__actions">
          <button type="button" class="btn btn--primary btn--sm" data-ledger-add="true">+ Add Transaction</button>
          ${
            periodTx.length > 0
              ? `<button type="button" class="btn btn--ghost btn--sm" id="btn-clear-ledger-filters">Clear Filters</button>`
              : `<button type="button" class="btn btn--ghost btn--sm" id="btn-ledger-load-sample">Load Sample Data</button>`
          }
        </div>
      </div>
    `;

    resultsEl.querySelector('[data-ledger-add]')?.addEventListener('click', () => {
      openTransactionModal(store);
    });
    resultsEl.querySelector('#btn-clear-ledger-filters')?.addEventListener('click', () => {
      filterState.search = '';
      filterState.type = 'all';
      filterState.category = 'all';
      renderTransactionsView(host, store);
    });
    resultsEl.querySelector('#btn-ledger-load-sample')?.addEventListener('click', () => {
      store.loadSampleData();
      showToast('Sample data loaded (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
    });
    return;
  }

  const desktopTableHtml = `
    <div class="card ledger-desktop">
      <div class="table-wrap">
        <table class="ledger-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Description</th>
              <th>Category</th>
              <th>Account</th>
              <th class="is-right">Amount</th>
              <th class="is-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
              .map((tx) => {
                const isInc = tx.type === 'income';
                return `
                  <tr>
                    <td class="tabular">${escapeHtml(formatShortDate(tx.date))}</td>
                    <td>
                      <div class="ledger-desc">${escapeHtml(tx.description)}</div>
                      ${tx.notes ? `<div class="ledger-notes">${escapeHtml(tx.notes)}</div>` : ''}
                    </td>
                    <td>
                      <span class="badge ${isInc ? 'badge--pine' : 'badge--neutral'}">${escapeHtml(
                        formatCategoryWithEmoticon(tx.category, state.categories)
                      )}</span>
                    </td>
                    <td class="tone-muted">${escapeHtml(tx.account)}</td>
                    <td class="is-right money ${isInc ? 'tone-pine' : 'tone-vermilion'}">
                      <strong>${formatCurrency(isInc ? tx.amount : -tx.amount, {
                        signed: true,
                      })}</strong>
                    </td>
                    <td class="is-right">
                      <div class="row-actions">
                        <button
                          type="button"
                          class="icon-btn"
                          data-flip-id="${escapeHtml(tx.id)}"
                          title="Flip between Income (Deposit) and Expense"
                          aria-label="Flip type for ${escapeHtml(tx.description)}"
                        >⇄</button>
                        <button
                          type="button"
                          class="icon-btn"
                          data-edit-id="${escapeHtml(tx.id)}"
                          title="Edit transaction"
                          aria-label="Edit ${escapeHtml(tx.description)}"
                        >✎</button>
                        <button
                          type="button"
                          class="icon-btn icon-btn--danger"
                          data-delete-id="${escapeHtml(tx.id)}"
                          title="Delete transaction"
                          aria-label="Delete ${escapeHtml(tx.description)}"
                        >✕</button>
                      </div>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  const mobileCardsHtml = `
    <div class="mobile-tx-list">
      ${filtered
        .map((tx) => {
          const isInc = tx.type === 'income';
          return `
            <article class="mobile-tx-card">
              <div class="mobile-tx-card__top">
                <div>
                  <div class="ledger-desc">${escapeHtml(tx.description)}</div>
                  <div class="ledger-notes">
                    ${escapeHtml(formatShortDate(tx.date))} • ${escapeHtml(tx.account)}
                  </div>
                </div>
                <strong class="money ${isInc ? 'tone-pine' : 'tone-vermilion'}">
                  ${formatCurrency(isInc ? tx.amount : -tx.amount, { signed: true })}
                </strong>
              </div>
              ${tx.notes ? `<div class="ledger-notes">${escapeHtml(tx.notes)}</div>` : ''}
              <div class="mobile-tx-card__bottom">
                <span class="badge ${isInc ? 'badge--pine' : 'badge--neutral'}">${escapeHtml(
                  formatCategoryWithEmoticon(tx.category, state.categories)
                )}</span>
                <div class="row-actions">
                  <button
                    type="button"
                    class="btn btn--ghost btn--sm"
                    data-flip-id="${escapeHtml(tx.id)}"
                    title="Flip between Deposit and Expense"
                  >⇄ ${isInc ? 'Expense' : 'Deposit'}</button>
                  <button
                    type="button"
                    class="btn btn--ghost btn--sm"
                    data-edit-id="${escapeHtml(tx.id)}"
                  >Edit</button>
                  <button
                    type="button"
                    class="btn btn--ghost btn--sm tone-vermilion"
                    data-delete-id="${escapeHtml(tx.id)}"
                  >Delete</button>
                </div>
              </div>
            </article>
          `;
        })
        .join('')}
    </div>
  `;

  resultsEl.innerHTML = `${desktopTableHtml}${mobileCardsHtml}`;

  resultsEl.querySelectorAll<HTMLElement>('[data-flip-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.flipId;
      if (!id) return;
      const updated = store.toggleTransactionType(id);
      if (updated) {
        showToast(
          `Marked "${updated.description}" as ${
            updated.type === 'income' ? 'Income (Deposit)' : 'Expense'
          }`,
          'success',
          2200
        );
      }
    });
  });

  resultsEl.querySelectorAll<HTMLElement>('[data-edit-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.editId;
      const tx = store.getState().transactions.find((t) => t.id === id);
      if (tx) openTransactionModal(store, tx);
    });
  });

  resultsEl.querySelectorAll<HTMLElement>('[data-delete-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.deleteId;
      const tx = store.getState().transactions.find((t) => t.id === id);
      if (!tx) return;
      openConfirmModal({
        title: 'Delete Transaction',
        message: `Remove "${tx.description}" (${formatCurrency(tx.amount)}) from ${formatShortDate(
          tx.date
        )}?`,
        confirmLabel: 'Delete',
        danger: true,
        onConfirm: () => {
          store.deleteTransaction(tx.id);
          showToast('Transaction removed.', 'info');
        },
      });
    });
  });
}

function openAuditDepositsModal(store: AppStore): void {
  const state = store.getState();
  const ui = store.getUi();
  const scopeTx = filterTransactionsByPeriod(state.transactions, ui.selectedPeriod);
  const expenses = scopeTx
    .filter((t) => t.type === 'expense')
    .sort((a, b) => b.amount - a.amount);

  const likelyDeposits = expenses.filter((t) => looksLikeDepositDescription(t.description));
  const likelyIds = new Set(likelyDeposits.map((t) => t.id));
  const largestOthers = expenses.filter((t) => !likelyIds.has(t.id)).slice(0, 20);
  const displayList = [...likelyDeposits, ...largestOthers];

  const periodTitle =
    ui.selectedPeriod === 'all' ? 'All Months' : formatMonthLabel(ui.selectedPeriod);

  openModal({
    title: `Audit & Fix Deposits (${periodTitle})`,
    subtitle:
      'Likely misclassified deposits are pre-checked below. Check any other payroll, Zelle, transfer, or refund rows currently marked as Expense to convert them to Income.',
    width: 'lg',
    bodyHtml:
      displayList.length === 0
        ? `<div class="empty-state">
             <div class="empty-state__kaomoji kaomoji">(◕‿◕✿)</div>
             <p class="empty-state__desc">No expenses found in ${escapeHtml(periodTitle)} to audit.</p>
           </div>`
        : `<p class="card-subtitle" style="margin-bottom:10px;">
             Found <strong>${likelyDeposits.length}</strong> auto-detected deposit ${
               likelyDeposits.length === 1 ? 'match' : 'matches'
             } (plus top ${largestOthers.length} largest outflows for quick inspection).
           </p>
           <div class="table-wrap" style="max-height:340px;">
             <table class="ledger-table">
               <thead>
                 <tr>
                   <th style="width:36px;">Fix</th>
                   <th>Date</th>
                   <th>Description</th>
                   <th class="is-right">Amount</th>
                 </tr>
               </thead>
               <tbody>
                 ${displayList
                   .map((tx) => {
                     const preChecked = likelyIds.has(tx.id);
                     return `
                       <tr>
                         <td>
                           <input
                             type="checkbox"
                             data-audit-tx="${escapeHtml(tx.id)}"
                             ${preChecked ? 'checked' : ''}
                             style="width:16px;height:16px;accent-color:var(--pine-wash);"
                           />
                         </td>
                         <td class="tabular">${escapeHtml(formatShortDate(tx.date))}</td>
                         <td>
                           <div class="ledger-desc">${escapeHtml(tx.description)}</div>
                           ${
                             preChecked
                               ? `<span class="badge badge--pine">Likely deposit</span>`
                               : `<span class="ledger-notes">${escapeHtml(tx.category)}</span>`
                           }
                         </td>
                         <td class="is-right money tone-vermilion"><strong>${formatCurrency(
                           tx.amount
                         )}</strong></td>
                       </tr>
                     `;
                   })
                   .join('')}
               </tbody>
             </table>
           </div>
           <div class="modal-actions">
             <button type="button" class="btn btn--ghost" data-modal-close="true">Cancel</button>
             <button type="button" class="btn btn--pine" id="btn-audit-apply">
               Convert Checked to Income (Deposit)
             </button>
           </div>`,
    onMount: (dialog) => {
      dialog.querySelector('#btn-audit-apply')?.addEventListener('click', () => {
        const checkedIds = Array.from(
          dialog.querySelectorAll<HTMLInputElement>('[data-audit-tx]:checked')
        )
          .map((cb) => cb.dataset.auditTx)
          .filter((id): id is string => Boolean(id));

        if (checkedIds.length === 0) {
          showToast('Check at least one row to convert to Income.', 'warning');
          return;
        }
        const count = store.bulkSetTransactionType(checkedIds, 'income');
        closeModal();
        showToast(
          `Converted ${count} ${count === 1 ? 'entry' : 'entries'} to Income (Deposit) (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`,
          'success'
        );
      });
    },
  });
}

export function renderTransactionsView(container: HTMLElement, store: AppStore): void {
  const state = store.getState();
  const ui = store.getUi();
  const periodTx = filterTransactionsByPeriod(state.transactions, ui.selectedPeriod);
  const categories = Array.from(new Set(periodTx.map((t) => t.category))).sort((a, b) =>
    a.localeCompare(b)
  );
  if (filterState.category !== 'all' && !categories.includes(filterState.category)) {
    filterState.category = 'all';
  }

  container.innerHTML = `
    <div class="view-stack">
      <div class="card">
        <div class="filters-bar">
          <div class="field">
            <label class="field-label" for="ledger-search">Search Ledger</label>
            <input
              type="search"
              id="ledger-search"
              class="input"
              placeholder="Merchant, category, account, notes..."
              value="${escapeHtml(filterState.search)}"
            />
          </div>

          <div class="field">
            <label class="field-label" for="ledger-type-filter">Type</label>
            <select id="ledger-type-filter" class="select">
              <option value="all" ${filterState.type === 'all' ? 'selected' : ''}>All Types</option>
              <option value="expense" ${filterState.type === 'expense' ? 'selected' : ''}>Expenses</option>
              <option value="income" ${filterState.type === 'income' ? 'selected' : ''}>Income</option>
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="ledger-category-filter">Category</label>
            <select id="ledger-category-filter" class="select">
              <option value="all">All Categories</option>
              ${categories
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c)}" ${
                      filterState.category === c ? 'selected' : ''
                    }>${escapeHtml(formatCategoryWithEmoticon(c, state.categories))}</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="ledger-sort">Sort By</label>
            <select id="ledger-sort" class="select">
              <option value="newest" ${filterState.sort === 'newest' ? 'selected' : ''}>Newest First</option>
              <option value="oldest" ${filterState.sort === 'oldest' ? 'selected' : ''}>Oldest First</option>
              <option value="highest" ${filterState.sort === 'highest' ? 'selected' : ''}>Highest Amount</option>
              <option value="lowest" ${filterState.sort === 'lowest' ? 'selected' : ''}>Lowest Amount</option>
            </select>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn--secondary btn--sm" id="btn-ledger-audit-deposits">Audit Deposits</button>
            <button type="button" class="btn btn--secondary btn--sm" id="btn-ledger-categories">Categories &amp; Icons</button>
            <button type="button" class="btn btn--primary btn--sm" id="btn-ledger-new">+ Add Entry</button>
          </div>
        </div>
      </div>

      <div class="filtered-totals" id="ledger-filtered-totals"></div>
      <div id="ledger-results-region"></div>
    </div>
  `;

  renderLedgerRowsAndTotals(container, store);

  container.querySelector<HTMLInputElement>('#ledger-search')?.addEventListener('input', (e) => {
    filterState.search = (e.target as HTMLInputElement).value;
    renderLedgerRowsAndTotals(container, store);
  });

  container
    .querySelector<HTMLSelectElement>('#ledger-type-filter')
    ?.addEventListener('change', (e) => {
      filterState.type = (e.target as HTMLSelectElement).value as 'all' | 'expense' | 'income';
      renderLedgerRowsAndTotals(container, store);
    });

  container
    .querySelector<HTMLSelectElement>('#ledger-category-filter')
    ?.addEventListener('change', (e) => {
      filterState.category = (e.target as HTMLSelectElement).value;
      renderLedgerRowsAndTotals(container, store);
    });

  container.querySelector<HTMLSelectElement>('#ledger-sort')?.addEventListener('change', (e) => {
    filterState.sort = (e.target as HTMLSelectElement).value as SortOption;
    renderLedgerRowsAndTotals(container, store);
  });

  container.querySelector('#btn-ledger-audit-deposits')?.addEventListener('click', () => {
    openAuditDepositsModal(store);
  });

  container.querySelector('#btn-ledger-categories')?.addEventListener('click', () => {
    openCategoryManagerModal(store);
  });

  container.querySelector('#btn-ledger-new')?.addEventListener('click', () => {
    openTransactionModal(store);
  });
}
