import { formatCategoryWithEmoticon, getCategoriesByType } from '../constants';
import type { AppStore } from '../state/store';
import {
  computeBudgetStats,
  computeMonthPaceInfo,
  filterTransactionsByPeriod,
  getAvailableMonths,
} from '../utils/calculations';
import { formatCurrency, formatInputAmount, parseCurrencyString } from '../utils/currency';
import { formatMonthLabel, getTodayIso } from '../utils/date';
import { escapeHtml, showToast } from '../utils/dom';
import { openCategoryManagerModal } from './categoryManagerModal';

export function renderBudgetsView(container: HTMLElement, store: AppStore): void {
  const state = store.getState();
  const ui = store.getUi();
  const months = getAvailableMonths(state.transactions);
  const currentMonthFallback = getTodayIso().slice(0, 7);
  const allMonthChoices = Array.from(new Set([currentMonthFallback, ui.budgetMonth, ...months])).sort(
    (a, b) => b.localeCompare(a)
  );

  const monthTx = filterTransactionsByPeriod(state.transactions, ui.budgetMonth);
  const expenseCategoryNames = getCategoriesByType(state.categories, 'expense').map((c) => c.name);
  const stats = computeBudgetStats(monthTx, state.budgets, expenseCategoryNames);
  const pace = computeMonthPaceInfo(ui.budgetMonth);
  const dailySafeSpend =
    pace.isCurrentMonth && stats.totalRemaining > 0 && pace.daysRemaining > 0
      ? stats.totalRemaining / pace.daysRemaining
      : null;

  let overallKaomoji = '(・_・;)';
  let overallBadgeClass = 'badge--neutral';
  let overallLabel = 'Set caps below';
  const activeCount = stats.onTrackCount + stats.nearLimitCount + stats.overBudgetCount;

  if (activeCount > 0) {
    if (stats.overBudgetCount > 0) {
      overallKaomoji = '(╥﹏╥)';
      overallBadgeClass = 'badge--vermilion';
      overallLabel = `${stats.overBudgetCount} Over Budget`;
    } else if (stats.nearLimitCount > 0) {
      overallKaomoji = '(・_・;)';
      overallBadgeClass = 'badge--ochre';
      overallLabel = `${stats.nearLimitCount} Near Limit`;
    } else {
      overallKaomoji = '(◕‿◕✿)';
      overallBadgeClass = 'badge--pine';
      overallLabel = 'All Caps On Track';
    }
  }

  const remainingTone = stats.totalRemaining >= 0 ? 'tone-pine' : 'tone-vermilion';

  container.innerHTML = `
    <div class="view-stack">
      <div class="overview-toolbar">
        <div class="overview-toolbar__meta">
          <span class="field-label">Evaluating Month:</span>
          <select id="budget-month-select" class="select" style="width:auto;min-width:140px;">
            ${allMonthChoices
              .map((m) => {
                const label =
                  m === currentMonthFallback
                    ? `${formatMonthLabel(m, true)} ★`
                    : formatMonthLabel(m, true);
                return `<option value="${escapeHtml(m)}" ${
                  m === ui.budgetMonth ? 'selected' : ''
                }>${escapeHtml(label)}</option>`;
              })
              .join('')}
          </select>
          <span class="badge ${overallBadgeClass}">
            ${escapeHtml(overallLabel)} <span class="kaomoji">${escapeHtml(overallKaomoji)}</span>
          </span>
          ${
            pace.isCurrentMonth
              ? `<span class="badge badge--indigo tabular" title="Vertical tick on each bar marks today's ideal spending pace">
                   Today: Day ${pace.dayOfMonth}/${pace.daysInMonth} (${pace.pacePct.toFixed(0)}% pace)
                 </span>`
              : ''
          }
        </div>

        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <button type="button" class="btn btn--secondary btn--sm" id="btn-budgets-categories">
            Customize Categories &amp; Icons
          </button>
          <form id="custom-budget-form" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <input
              type="text"
              id="custom-budget-cat"
              class="input"
              placeholder="Custom category..."
              style="width:155px;min-height:34px;"
            />
            <div class="money-input-wrap" style="width:112px;">
              <span class="currency-prefix">$</span>
              <input
                type="number"
                id="custom-budget-cap"
                class="input"
                data-money="true"
                step="0.01"
                min="0.01"
                placeholder="0.00"
                style="min-height:34px;"
              />
            </div>
            <button type="submit" class="btn btn--secondary btn--sm">+ Add Cap</button>
          </form>
        </div>
      </div>

      <!-- Aggregate Summary Banner -->
      <div class="budget-banner">
        <article class="kpi-card">
          <span class="kpi-label">Total Monthly Limit</span>
          <div class="kpi-value money">${formatCurrency(stats.totalLimit)}</div>
          <div class="kpi-sub">${activeCount} budgeted ${activeCount === 1 ? 'category' : 'categories'}</div>
        </article>

        <article class="kpi-card">
          <span class="kpi-label">Total Spent</span>
          <div class="kpi-value money tone-vermilion">${formatCurrency(stats.totalSpent)}</div>
          <div class="kpi-sub">${stats.usedPct.toFixed(1)}% of total monthly cap</div>
        </article>

        <article class="kpi-card">
          <span class="kpi-label">Total Remaining</span>
          <div class="kpi-value money ${remainingTone}">${formatCurrency(stats.totalRemaining, {
            signed: stats.totalRemaining < 0,
          })}</div>
          <div class="kpi-sub">${
            dailySafeSpend !== null
              ? `<strong class="money tone-pine">${formatCurrency(dailySafeSpend)}/day</strong> safe across ${pace.daysRemaining} ${
                  pace.daysRemaining === 1 ? 'day' : 'days'
                } left`
              : stats.totalRemaining >= 0
                ? 'Headroom left this month'
                : 'Over aggregate monthly limit'
          }</div>
        </article>

        <article class="kpi-card">
          <span class="kpi-label">Category Health</span>
          <div class="kpi-value tabular">${stats.onTrackCount} / ${activeCount}</div>
          <div class="kpi-sub">${stats.nearLimitCount} near limit • ${stats.overBudgetCount} over</div>
        </article>
      </div>

      <!-- Category Cap Cards -->
      <div class="budget-grid">
        ${stats.rows
          .map((row) => {
            const barWidth = row.limit > 0 ? Math.min(100, Math.max(0, row.usedPct)) : 0;
            let statusBadge = `<span class="badge badge--neutral">No Cap</span>`;
            let fillClass = 'progress-fill--indigo';

            if (row.status === 'on_track') {
              statusBadge = `<span class="badge badge--pine">On Track (◕‿◕✿)</span>`;
              fillClass = 'progress-fill--pine';
            } else if (row.status === 'near_limit') {
              statusBadge = `<span class="badge badge--ochre">Near Limit (・_・;)</span>`;
              fillClass = 'progress-fill--ochre';
            } else if (row.status === 'over_budget') {
              statusBadge = `<span class="badge badge--vermilion">Over Budget (╥﹏╥)</span>`;
              fillClass = 'progress-fill--vermilion';
            }

            const remainingCopy =
              row.limit <= 0
                ? `<span class="tone-muted">Set a monthly cap above</span>`
                : row.remaining >= 0
                  ? `<span class="tone-pine money">${formatCurrency(row.remaining)} left</span>`
                  : `<span class="tone-vermilion money">${formatCurrency(
                      Math.abs(row.remaining)
                    )} over</span>`;

            const inputId = `cap-${row.category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
            const paceMarkerHtml =
              pace.isCurrentMonth && row.limit > 0
                ? `<div
                     class="progress-pace-marker"
                     style="left:${Math.min(98, Math.max(2, pace.pacePct))}%"
                     title="Today: Day ${pace.dayOfMonth} of ${pace.daysInMonth} (${pace.pacePct.toFixed(0)}% ideal pace)"
                   ></div>`
                : '';

            return `
              <article class="budget-card">
                <div class="budget-card__head">
                  <h3 class="budget-card__name">${escapeHtml(
                    formatCategoryWithEmoticon(row.category, state.categories)
                  )}</h3>
                  ${statusBadge}
                </div>

                <div class="budget-card__cap-row">
                  <label class="field-label" for="${inputId}">Monthly Cap</label>
                  <div class="money-input-wrap budget-cap-input">
                    <span class="currency-prefix">$</span>
                    <input
                      type="number"
                      id="${inputId}"
                      class="input"
                      data-budget-category="${escapeHtml(row.category)}"
                      data-money="true"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value="${row.limit > 0 ? formatInputAmount(row.limit) : ''}"
                    />
                  </div>
                </div>

                <div class="progress-track progress-track--paced" aria-hidden="true">
                  <div class="progress-fill ${fillClass}" style="width:${barWidth}%"></div>
                  ${paceMarkerHtml}
                </div>

                <div class="budget-card__metrics">
                  <span class="money">
                    <strong>${formatCurrency(row.spent)}</strong>
                    <span class="tone-muted"> / ${formatCurrency(row.limit)}</span>
                  </span>
                  <span>
                    ${remainingCopy}
                    ${
                      row.limit > 0
                        ? `<span class="tone-muted tabular"> (${row.usedPct.toFixed(0)}%)</span>`
                        : ''
                    }
                  </span>
                </div>
                ${
                  row.spent > 0
                    ? `<div style="display:flex;justify-content:flex-end;margin-top:4px;">
                         <button
                           type="button"
                           class="budget-drill-link"
                           data-budget-drill="${escapeHtml(row.category)}"
                         >View transactions →</button>
                       </div>`
                    : ''
                }
              </article>
            `;
          })
          .join('')}
      </div>
    </div>
  `;

  container.querySelector('#btn-budgets-categories')?.addEventListener('click', () => {
    openCategoryManagerModal(store);
  });

  container.querySelectorAll<HTMLElement>('[data-budget-drill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cat = btn.dataset.budgetDrill;
      if (cat) {
        store.openLedgerFiltered({ category: cat, type: 'expense', search: '' }, ui.budgetMonth);
      }
    });
  });

  container
    .querySelector<HTMLSelectElement>('#budget-month-select')
    ?.addEventListener('change', (e) => {
      store.setBudgetMonth((e.target as HTMLSelectElement).value);
    });

  // Strict 2-decimal blur formatting + immediate persistence
  container.querySelectorAll<HTMLInputElement>('[data-budget-category]').forEach((input) => {
    const commit = (): void => {
      const cat = input.dataset.budgetCategory;
      if (!cat) return;
      const trimmed = input.value.trim();
      if (trimmed === '') {
        store.setCategoryBudget(cat, 0);
        return;
      }
      const parsed = parseCurrencyString(trimmed);
      if (parsed === null || parsed < 0) {
        input.value = formatInputAmount(store.getState().budgets[cat] ?? 0);
        return;
      }
      input.value = parsed > 0 ? formatInputAmount(parsed) : '';
      store.setCategoryBudget(cat, parsed);
    };

    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        input.blur();
      }
    });
  });

  const customCapInput = container.querySelector<HTMLInputElement>('#custom-budget-cap');
  customCapInput?.addEventListener('blur', () => {
    if (customCapInput.value.trim() !== '') {
      customCapInput.value = formatInputAmount(customCapInput.value);
    }
  });

  container.querySelector<HTMLFormElement>('#custom-budget-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const catInput = container.querySelector<HTMLInputElement>('#custom-budget-cat');
    const cat = catInput?.value.trim() ?? '';
    const cap = parseCurrencyString(customCapInput?.value ?? '');
    if (!cat) {
      showToast('Enter a category name for the new budget cap.', 'warning');
      return;
    }
    if (cap === null || cap <= 0) {
      showToast('Enter a valid monthly cap greater than $0.00.', 'warning');
      return;
    }
    store.setCategoryBudget(cat, cap);
    showToast(`Budget cap saved: ${cat} (${formatCurrency(cap)}/mo)`, 'success');
  });
}
