import {
  destroyAllCharts,
  renderCashFlowChart,
  renderCategoryDoughnut,
  renderDailyTrendChart,
  renderWeekdayPatternChart,
} from '../charts/chartFactory';
import { formatCategoryWithEmoticon, SUMIE_CHART_COLORS } from '../constants';
import type { AppStore } from '../state/store';
import type { DashboardSectionConfig, DashboardSectionId, PatternMode } from '../types';
import {
  computeCategoryBreakdown,
  computeMonthlyCashFlowSeries,
  computeMonthOverMonthComparison,
  computeNetWorthSummary,
  computePeriodSummary,
  computeSmartInsights,
  computeSpendingPatterns,
  detectRecurringExpenses,
  filterTransactionsByPeriod,
  formatExpenseOfIncomeDisplay,
  formatSavingsRateDisplay,
  getSavingsKaomoji,
} from '../utils/calculations';
import { formatCurrency, formatPercent } from '../utils/currency';
import { formatMonthLabel, formatShortDate } from '../utils/date';
import { escapeHtml, showToast } from '../utils/dom';
import { openTransactionModal } from './transactionModal';

function renderNetWorthSnapshotSection(store: AppStore): string {
  const nw = computeNetWorthSummary(store.getState().netWorthAccounts);
  const nwTone = nw.netWorth >= 0 ? 'tone-pine' : 'tone-vermilion';

  return `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Net Worth &amp; Retirement Snapshot</h2>
          <p class="card-subtitle">Live balance across 401(k), Roth IRA, retirement funds, cash, and liabilities</p>
        </div>
        <button type="button" class="btn btn--ghost btn--sm" data-goto-tab="networth">
          Manage Accounts →
        </button>
      </div>
      <div class="snapshot-grid">
        <div class="snapshot-tile">
          <div class="snapshot-tile__label">Total Net Worth</div>
          <div class="snapshot-tile__value money ${nwTone}">${formatCurrency(nw.netWorth)}</div>
          <div class="snapshot-tile__sub">Assets minus liabilities</div>
        </div>
        <div class="snapshot-tile">
          <div class="snapshot-tile__label">Retirement Total</div>
          <div class="snapshot-tile__value money tone-indigo">${formatCurrency(nw.retirementTotal)}</div>
          <div class="snapshot-tile__sub">401(k) • Roth • IRA • Funds</div>
        </div>
        <div class="snapshot-tile">
          <div class="snapshot-tile__label">Total Assets</div>
          <div class="snapshot-tile__value money tone-pine">${formatCurrency(nw.totalAssets)}</div>
          <div class="snapshot-tile__sub">Cash: <strong class="money">${formatCurrency(nw.cashTotal)}</strong> • ${nw.assetCount} ${nw.assetCount === 1 ? 'acct' : 'accts'}</div>
        </div>
        <div class="snapshot-tile">
          <div class="snapshot-tile__label">Loans &amp; Credit Cards</div>
          <div class="snapshot-tile__value money tone-vermilion">${formatCurrency(nw.totalLiabilities)}</div>
          <div class="snapshot-tile__sub">Debt/Asset: ${formatPercent(nw.debtToAssetRatioPct)}</div>
        </div>
      </div>
    </div>
  `;
}

function renderInsightsSection(store: AppStore): string {
  const state = store.getState();
  const ui = store.getUi();
  const periodTx = filterTransactionsByPeriod(state.transactions, ui.selectedPeriod);
  const budgetMonthTx = filterTransactionsByPeriod(state.transactions, ui.budgetMonth);
  const insights = computeSmartInsights(periodTx, budgetMonthTx, state.budgets);

  const healthBadgeClass =
    insights.budgetHealth.tone === 'healthy'
      ? 'badge--pine'
      : insights.budgetHealth.tone === 'warning'
        ? 'badge--ochre'
        : insights.budgetHealth.tone === 'danger'
          ? 'badge--vermilion'
          : 'badge--neutral';

  return `
    <div class="insights-grid" aria-label="Smart Insights">
      <div class="insight-card">
        <div class="insight-card__eyebrow">Top Expense Category</div>
        <div class="insight-card__headline">
          <span>${
            insights.topCategory
              ? escapeHtml(
                  formatCategoryWithEmoticon(insights.topCategory.category, state.categories)
                )
              : 'No expenses yet'
          }</span>
          ${
            insights.topCategory
              ? `<span class="money tone-vermilion">${formatCurrency(insights.topCategory.amount)}</span>`
              : '<span class="kaomoji tone-muted">(・_・;)</span>'
          }
        </div>
        <div class="insight-card__detail">
          ${
            insights.topCategory
              ? `${insights.topCategory.sharePct.toFixed(1)}% of expenses in this period`
              : 'Add or import expenses to see top spending drivers'
          }
        </div>
      </div>

      <div class="insight-card">
        <div class="insight-card__eyebrow">Peak Spending Weekday</div>
        <div class="insight-card__headline">
          <span>${insights.peakWeekday ? insights.peakWeekday.dayName : 'No pattern yet'}</span>
          ${
            insights.peakWeekday
              ? `<span class="money tone-indigo">${formatCurrency(insights.peakWeekday.amount)}</span>`
              : '<span class="kaomoji tone-muted">(・_・;)</span>'
          }
        </div>
        <div class="insight-card__detail">
          ${
            insights.peakWeekday
              ? `Across ${insights.peakWeekday.count} ${
                  insights.peakWeekday.count === 1 ? 'outflow' : 'outflows'
                }`
              : 'Weekday vs. weekend habits appear once expenses exist'
          }
        </div>
      </div>

      <div class="insight-card">
        <div class="insight-card__eyebrow">Budget Health (${escapeHtml(formatMonthLabel(ui.budgetMonth, true))})</div>
        <div class="insight-card__headline">
          <span>${escapeHtml(insights.budgetHealth.label)}</span>
          <span class="badge ${healthBadgeClass} kaomoji">${escapeHtml(insights.budgetHealth.kaomoji)}</span>
        </div>
        <div class="insight-card__detail">${escapeHtml(insights.budgetHealth.detail)}</div>
      </div>
    </div>
    ${(() => {
      const recurring = detectRecurringExpenses(state.transactions);
      if (recurring.items.length === 0) return '';
      const topItems = recurring.items.slice(0, 6);
      return `
        <div class="recurring-strip" aria-label="Detected Recurring Bills and Subscriptions">
          <div class="recurring-strip__head">
            <div>
              <span class="insight-card__eyebrow">Detected Recurring &amp; Subscriptions</span>
              <span class="recurring-strip__total money">${formatCurrency(
                recurring.estimatedMonthlyTotal
              )}/mo</span>
            </div>
            <span class="card-subtitle">${recurring.items.length} recurring ${
              recurring.items.length === 1 ? 'charge' : 'charges'
            } auto-detected across months • Click any to inspect</span>
          </div>
          <div class="recurring-strip__chips">
            ${topItems
              .map(
                (item) => `
              <button
                type="button"
                class="recurring-chip"
                data-drill-search="${escapeHtml(item.merchantKey)}"
                title="View all ${escapeHtml(item.label)} transactions across months"
              >
                <span class="recurring-chip__name">${escapeHtml(item.label)}</span>
                <strong class="money tone-vermilion">${formatCurrency(item.averageAmount)}/mo</strong>
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      `;
    })()}
  `;
}

let cashFlowViewMode: 'chart' | 'table' = 'chart';

function renderChartsSection(store: AppStore): string {
  const state = store.getState();
  const ui = store.getUi();
  const periodTx = filterTransactionsByPeriod(state.transactions, ui.selectedPeriod);
  const breakdown = computeCategoryBreakdown(periodTx);
  const monthlySeries = computeMonthlyCashFlowSeries(state.transactions);

  const legendHtml =
    breakdown.length > 0
      ? breakdown
          .map(
            (item, idx) => `
          <button
            type="button"
            class="legend-row legend-row--clickable"
            data-drill-category="${escapeHtml(item.category)}"
            title="Click to inspect ${escapeHtml(item.category)} transactions"
          >
            <div class="legend-left">
              <span class="legend-swatch" style="background:${
                SUMIE_CHART_COLORS[idx % SUMIE_CHART_COLORS.length]
              }"></span>
              <span class="legend-name">${escapeHtml(
                formatCategoryWithEmoticon(item.category, state.categories)
              )}</span>
            </div>
            <div class="legend-right">
              <strong class="money">${formatCurrency(item.amount)}</strong>
              <span class="legend-pct tabular">${item.sharePct.toFixed(1)}% →</span>
            </div>
          </button>
        `
          )
          .join('')
      : `<p class="card-subtitle">No categorized expenses in this period yet (・_・;)</p>`;

  const reversedMonths = [...monthlySeries].reverse();
  const monthlyTableHtml =
    reversedMonths.length > 0
      ? `<div class="monthly-desktop">
           <div class="table-wrap" style="max-height:290px;">
             <table class="ledger-table">
               <thead>
                 <tr>
                   <th>Month</th>
                   <th class="is-right">Deposits</th>
                   <th class="is-right">Expenses</th>
                   <th class="is-right">Net</th>
                 </tr>
               </thead>
               <tbody>
                 ${reversedMonths
                   .map((m) => {
                     const isSelected = ui.selectedPeriod === m.monthKey;
                     return `
                       <tr
                         data-select-month="${escapeHtml(m.monthKey)}"
                         style="cursor:pointer;${isSelected ? 'background:var(--washi-hover);font-weight:600;' : ''}"
                         title="Click to inspect ${escapeHtml(formatMonthLabel(m.monthKey))}"
                       >
                         <td>
                           ${escapeHtml(formatMonthLabel(m.monthKey, true))}
                           <div class="ledger-notes">${m.incomeCount} in • ${m.expenseCount} out</div>
                         </td>
                         <td class="is-right money tone-pine">${formatCurrency(m.income)}</td>
                         <td class="is-right money tone-vermilion">${formatCurrency(m.expenses)}</td>
                         <td class="is-right money ${m.net >= 0 ? 'tone-pine' : 'tone-vermilion'}">
                           <strong>${formatCurrency(m.net, { signed: m.net !== 0 })}</strong>
                         </td>
                       </tr>
                     `;
                   })
                   .join('')}
               </tbody>
             </table>
           </div>
         </div>
         <div class="monthly-mobile-list">
           ${reversedMonths
             .map((m) => {
               const isSelected = ui.selectedPeriod === m.monthKey;
               return `
                 <button
                   type="button"
                   class="monthly-mobile-card ${isSelected ? 'is-selected' : ''}"
                   data-select-month="${escapeHtml(m.monthKey)}"
                 >
                   <div class="monthly-mobile-card__top">
                     <div>
                       <span class="monthly-mobile-card__title">${escapeHtml(
                         formatMonthLabel(m.monthKey, true)
                       )}</span>
                       <span class="ledger-notes"> • ${m.incomeCount} in • ${m.expenseCount} out</span>
                     </div>
                     <strong class="money ${m.net >= 0 ? 'tone-pine' : 'tone-vermilion'}">
                       ${formatCurrency(m.net, { signed: m.net !== 0 })}
                     </strong>
                   </div>
                   <div class="monthly-mobile-card__sub">
                     <span>In: <strong class="money tone-pine">${formatCurrency(m.income)}</strong></span>
                     <span>Out: <strong class="money tone-vermilion">${formatCurrency(m.expenses)}</strong></span>
                   </div>
                 </button>
               `;
             })
             .join('')}
         </div>`
      : '';

  return `
    <div class="two-col-grid">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Cash Flow Trend</h2>
            <p class="card-subtitle">${
              cashFlowViewMode === 'chart'
                ? 'All-time monthly Income, Expenses, and Net Savings'
                : 'Tap any month row to inspect that month'
            }</p>
          </div>
          ${
            monthlySeries.length > 0
              ? `<div class="segmented" role="group" aria-label="Cash flow display mode">
                   <button type="button" class="segmented__btn ${
                     cashFlowViewMode === 'chart' ? 'is-active' : ''
                   }" data-cf-mode="chart">Chart</button>
                   <button type="button" class="segmented__btn ${
                     cashFlowViewMode === 'table' ? 'is-active' : ''
                   }" data-cf-mode="table">By Month</button>
                 </div>`
              : ''
          }
        </div>
        ${
          monthlySeries.length > 0
            ? cashFlowViewMode === 'chart'
              ? `<div class="chart-canvas-wrap"><canvas id="chart-cashflow"></canvas></div>`
              : monthlyTableHtml
            : `<div class="empty-state">
                 <div class="empty-state__kaomoji kaomoji">(・_・;)</div>
                 <p class="empty-state__desc">Add transactions across one or more months to reveal your cash flow trend.</p>
               </div>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Spending by Category</h2>
            <p class="card-subtitle">${
              ui.selectedPeriod === 'all'
                ? 'All Months breakdown'
                : `${escapeHtml(formatMonthLabel(ui.selectedPeriod))} breakdown`
            }</p>
          </div>
        </div>
        ${
          breakdown.length > 0
            ? `<div class="doughnut-layout">
                 <div class="chart-canvas-wrap chart-canvas-wrap--doughnut">
                   <canvas id="chart-categories"></canvas>
                 </div>
                 <div class="custom-legend">${legendHtml}</div>
               </div>`
            : `<div class="empty-state">
                 <div class="empty-state__kaomoji kaomoji">(・_・;)</div>
                 <p class="empty-state__desc">No expenses recorded for this period yet.</p>
               </div>`
        }
      </div>
    </div>
  `;
}

function renderPatternsSection(store: AppStore): string {
  const state = store.getState();
  const ui = store.getUi();
  const periodTx = filterTransactionsByPeriod(state.transactions, ui.selectedPeriod);
  const { byWeekday, dailyTrend } = computeSpendingPatterns(periodTx);
  const hasExpenses = byWeekday.some((d) => d.amount > 0);
  const recent = [...periodTx].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 7);

  const recentHtml =
    recent.length > 0
      ? `<div class="activity-list">
          ${recent
            .map((tx) => {
              const isInc = tx.type === 'income';
              return `
                <div class="activity-row" data-edit-tx="${escapeHtml(tx.id)}" role="button" tabindex="0">
                  <div class="activity-main">
                    <div class="activity-desc">${escapeHtml(tx.description)}</div>
                    <div class="activity-meta">
                      ${escapeHtml(formatShortDate(tx.date))} • ${escapeHtml(
                        formatCategoryWithEmoticon(tx.category, state.categories)
                      )} • ${escapeHtml(tx.account)}
                    </div>
                  </div>
                  <div class="activity-amount money ${isInc ? 'tone-pine' : 'tone-vermilion'}">
                    ${formatCurrency(isInc ? tx.amount : -tx.amount, { signed: true })}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>`
      : `<div class="empty-state">
           <div class="empty-state__kaomoji kaomoji">(・_・;)</div>
           <p class="empty-state__desc">No recent activity in this period.</p>
         </div>`;

  return `
    <div class="two-col-grid">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Spending Patterns</h2>
            <p class="card-subtitle">${
              ui.patternMode === 'weekday'
                ? 'Weekday (indigo) vs. Weekend (vermilion) habits'
                : `Daily expense trend (${dailyTrend.length} active days)`
            }</p>
          </div>
          <div class="segmented" role="group" aria-label="Pattern view mode">
            <button type="button" class="segmented__btn ${
              ui.patternMode === 'weekday' ? 'is-active' : ''
            }" data-pattern-mode="weekday">By Weekday</button>
            <button type="button" class="segmented__btn ${
              ui.patternMode === 'daily' ? 'is-active' : ''
            }" data-pattern-mode="daily">Daily Trend</button>
          </div>
        </div>
        ${
          hasExpenses
            ? `<div class="chart-canvas-wrap"><canvas id="chart-patterns"></canvas></div>`
            : `<div class="empty-state">
                 <div class="empty-state__kaomoji kaomoji">(・_・;)</div>
                 <p class="empty-state__desc">Spending patterns illuminate automatically once expenses are logged.</p>
               </div>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Recent Activity</h2>
            <p class="card-subtitle">Click any entry to quick-edit</p>
          </div>
          <button type="button" class="btn btn--ghost btn--sm" data-goto-tab="transactions">
            View All →
          </button>
        </div>
        ${recentHtml}
      </div>
    </div>
  `;
}

function renderCustomizerPanel(layout: readonly DashboardSectionConfig[]): string {
  return `
    <div class="customizer-panel" id="layout-customizer-panel">
      <div class="customizer-panel__header">
        <div>
          <h2 class="card-title">Customize Dashboard Layout</h2>
          <p class="customizer-panel__hint">
            Drag and drop any layout card — or drag any Overview section directly onto another section below — to swap positions.
          </p>
        </div>
        <button type="button" class="btn btn--ghost btn--sm" id="btn-reset-layout">
          Reset Default Order
        </button>
      </div>
      <div class="customizer-cards">
        ${layout
          .map(
            (sec, idx) => `
          <div
            class="layout-mini-card ${sec.visible ? '' : 'is-hidden'}"
            draggable="true"
            data-drag-card="${sec.id}"
          >
            <div class="layout-mini-card__top">
              <span class="layout-mini-card__title">
                <span aria-hidden="true">⋮⋮</span>
                ${escapeHtml(sec.label)}
              </span>
              <span class="badge badge--neutral">#${idx + 1}</span>
            </div>
            <div class="layout-mini-card__controls">
              <label class="checkbox-label">
                <input
                  type="checkbox"
                  data-toggle-section="${sec.id}"
                  ${sec.visible ? 'checked' : ''}
                />
                Visible
              </label>
              <div class="arrow-group">
                <button
                  type="button"
                  class="arrow-btn"
                  data-move-section="${sec.id}"
                  data-move-dir="up"
                  ${idx === 0 ? 'disabled' : ''}
                  aria-label="Move ${escapeHtml(sec.label)} up"
                >↑</button>
                <button
                  type="button"
                  class="arrow-btn"
                  data-move-section="${sec.id}"
                  data-move-dir="down"
                  ${idx === layout.length - 1 ? 'disabled' : ''}
                  aria-label="Move ${escapeHtml(sec.label)} down"
                >↓</button>
              </div>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    </div>
  `;
}

export function renderOverviewView(container: HTMLElement, store: AppStore): void {
  const state = store.getState();
  const ui = store.getUi();
  const periodTx = filterTransactionsByPeriod(state.transactions, ui.selectedPeriod);
  const summary = computePeriodSummary(periodTx);
  const kaomoji = getSavingsKaomoji(summary);

  const isBrandNewEmpty =
    state.transactions.length === 0 &&
    state.netWorthAccounts.length === 0 &&
    Object.keys(state.budgets).length === 0;

  const welcomeScrollHtml = isBrandNewEmpty
    ? `
      <div class="empty-state" id="empty-onboarding-banner">
        <div class="empty-state__kaomoji kaomoji">(・_・;)</div>
        <h2 class="empty-state__title">Your ink scroll is ready</h2>
        <p class="empty-state__desc">
          Start fresh by adding your first transaction or importing a bank CSV, or explore every chart,
          retirement tracker, and budget bar instantly with sample data.
        </p>
        <div class="empty-state__actions">
          <button type="button" class="btn btn--primary" id="btn-empty-add">+ Add Transaction</button>
          <button type="button" class="btn btn--secondary" data-goto-tab="csv">Import CSV</button>
          <button type="button" class="btn btn--ghost" id="btn-empty-sample">Load Sample Data</button>
        </div>
      </div>
    `
    : '';

  const netTone = summary.netCashFlow >= 0 ? 'tone-pine' : 'tone-vermilion';
  const kaomojiBadgeClass =
    summary.netCashFlow < 0
      ? 'badge--vermilion'
      : summary.netCashFlow > 0
        ? 'badge--pine'
        : 'badge--neutral';
  const savingsTone =
    summary.totalIncome <= 0
      ? 'tone-muted'
      : summary.netCashFlow < 0
        ? 'tone-vermilion'
        : summary.savingsRatePct >= 20
          ? 'tone-pine'
          : 'tone-indigo';
  const savingsDisplay = formatSavingsRateDisplay(summary);
  const expenseRatioText = formatExpenseOfIncomeDisplay(summary);

  const sectionRenderers: Record<DashboardSectionId, () => string> = {
    networth_snapshot: () => renderNetWorthSnapshotSection(store),
    insights: () => renderInsightsSection(store),
    charts: () => renderChartsSection(store),
    patterns: () => renderPatternsSection(store),
  };

  const visibleSections = state.dashboardLayout.filter((s) => s.visible);
  const sectionsHtml =
    visibleSections.length > 0
      ? visibleSections
          .map(
            (sec) => `
          <section
            class="dashboard-section ${ui.isCustomizingLayout ? 'is-customizing' : ''}"
            data-section-id="${sec.id}"
            ${ui.isCustomizingLayout ? 'draggable="true"' : ''}
          >
            ${
              ui.isCustomizingLayout
                ? `<div class="section-drag-badge">⋮⋮ Drag to swap • ${escapeHtml(sec.label)}</div>`
                : ''
            }
            ${sectionRenderers[sec.id]()}
          </section>
        `
          )
          .join('')
      : `<div class="empty-state">
           <div class="empty-state__kaomoji kaomoji">(・_・;)</div>
           <p class="empty-state__desc">All Overview sections are hidden. Enable them in Customize Layout above.</p>
         </div>`;

  container.innerHTML = `
    <div class="view-stack">
      ${welcomeScrollHtml}

      <div class="overview-toolbar">
        <div class="overview-toolbar__meta">
          <span class="badge badge--neutral">
            ${
              ui.selectedPeriod === 'all'
                ? 'Showing All Months'
                : `Period: ${escapeHtml(formatMonthLabel(ui.selectedPeriod))}`
            }
          </span>
          <span class="badge ${kaomojiBadgeClass} kaomoji">${escapeHtml(kaomoji)}</span>
        </div>
        <button
          type="button"
          id="btn-customize-layout"
          class="btn ${ui.isCustomizingLayout ? 'btn--vermilion' : 'btn--secondary'} btn--sm"
        >
          ${ui.isCustomizingLayout ? 'Done Customizing' : 'Customize Layout'}
        </button>
      </div>

      <!-- Always-Pinned Top KPI Row -->
      ${(() => {
        const mom = computeMonthOverMonthComparison(state.transactions, ui.selectedPeriod);
        const renderPctPill = (
          pct: number | null,
          prevShort: string,
          invertGood: boolean
        ): string => {
          if (pct === null) return '';
          const arrow = pct > 0 ? '↑' : pct < 0 ? '↓' : '→';
          const isGood = invertGood ? pct <= 0 : pct >= 0;
          const cls =
            pct === 0 ? 'badge--neutral' : isGood ? 'badge--pine' : 'badge--vermilion';
          return `<span class="badge ${cls} mom-pill tabular">${arrow} ${Math.abs(pct).toFixed(
            1
          )}% vs ${escapeHtml(prevShort)}</span>`;
        };
        const netMomPill =
          mom && mom.netDeltaAmount !== 0
            ? `<span class="badge ${
                mom.netDeltaAmount > 0 ? 'badge--pine' : 'badge--vermilion'
              } mom-pill tabular">${mom.netDeltaAmount > 0 ? '↑' : '↓'} ${formatCurrency(
                Math.abs(mom.netDeltaAmount)
              )} vs ${escapeHtml(mom.prevMonthShort)}</span>`
            : '';

        return `
      <div class="kpi-grid" aria-label="Key Financial Metrics">
        <article class="kpi-card">
          <div class="kpi-card__top">
            <span class="kpi-label">Net Cash Flow</span>
            <span class="kaomoji ${summary.netCashFlow < 0 ? 'tone-vermilion' : 'tone-muted'}">${escapeHtml(kaomoji)}</span>
          </div>
          <div class="kpi-value money ${netTone}">${formatCurrency(summary.netCashFlow, {
            signed: summary.netCashFlow !== 0,
          })}</div>
          <div class="kpi-sub">
            ${netMomPill || 'Total Income minus Total Expenses'}
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card__top">
            <span class="kpi-label">Total Income</span>
            ${mom ? renderPctPill(mom.incomeDeltaPct, mom.prevMonthShort, false) : ''}
          </div>
          <div class="kpi-value money tone-pine">${formatCurrency(summary.totalIncome)}</div>
          <div class="kpi-sub">
            ${summary.incomeCount} ${summary.incomeCount === 1 ? 'deposit' : 'deposits'}
            ${
              summary.incomeCount === 0 && summary.expenseCount > 0
                ? ` • <button type="button" data-goto-tab="transactions" style="border:none;background:none;padding:0;color:var(--indigo-ink);text-decoration:underline;font-size:inherit;">Audit ledger →</button>`
                : ''
            }
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card__top">
            <span class="kpi-label">Total Expenses</span>
            ${mom ? renderPctPill(mom.expenseDeltaPct, mom.prevMonthShort, true) : ''}
          </div>
          <div class="kpi-value money tone-vermilion">${formatCurrency(summary.totalExpenses)}</div>
          <div class="kpi-sub">${summary.expenseCount} ${
            summary.expenseCount === 1 ? 'outflow' : 'outflows'
          } • ${escapeHtml(expenseRatioText)}</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card__top">
            <span class="kpi-label">Savings Rate</span>
          </div>
          <div class="kpi-value tabular ${savingsTone}" title="${escapeHtml(
            savingsDisplay.exactTitle
          )}">${escapeHtml(savingsDisplay.text)}</div>
          <div class="kpi-sub">${
            summary.totalIncome > 0
              ? summary.savingsRatePct >= 20
                ? 'Strong momentum (◕‿◕✿)'
                : summary.netCashFlow >= 0
                  ? 'Positive net savings (*^▽^*)'
                  : `Deficit of ${formatCurrency(Math.abs(summary.netCashFlow))} (╥﹏╥)`
              : summary.totalExpenses > 0
                ? 'No deposits logged in this period'
                : 'Zero-guarded until income logged'
          }</div>
        </article>
      </div>`;
      })()}

      ${ui.isCustomizingLayout ? renderCustomizerPanel(state.dashboardLayout) : ''}

      <div class="dashboard-sections" id="overview-sections-stack">
        ${sectionsHtml}
      </div>
    </div>
  `;

  // ---- Wire Interactive Controls ----
  container.querySelector('#btn-customize-layout')?.addEventListener('click', () => {
    store.setCustomizingLayout(!store.getUi().isCustomizingLayout);
  });

  container.querySelector('#btn-empty-add')?.addEventListener('click', () => {
    openTransactionModal(store);
  });

  container.querySelector('#btn-empty-sample')?.addEventListener('click', () => {
    store.loadSampleData();
    showToast('Sample Sumi-e dataset loaded (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
  });

  container.querySelectorAll<HTMLElement>('[data-goto-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      const tab = el.dataset.gotoTab as Parameters<AppStore['setActiveTab']>[0];
      if (tab) store.setActiveTab(tab);
    });
  });

  container.querySelectorAll<HTMLElement>('[data-drill-category]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (store.getUi().isCustomizingLayout) return;
      const cat = btn.dataset.drillCategory;
      if (cat) {
        store.openLedgerFiltered({ category: cat, type: 'expense', search: '' });
      }
    });
  });

  container.querySelectorAll<HTMLElement>('[data-drill-search]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (store.getUi().isCustomizingLayout) return;
      const needle = btn.dataset.drillSearch;
      if (needle) {
        store.openLedgerFiltered({ category: 'all', type: 'expense', search: needle }, 'all');
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-cf-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.cfMode as 'chart' | 'table';
      if (mode && mode !== cashFlowViewMode) {
        cashFlowViewMode = mode;
        destroyAllCharts();
        renderOverviewView(container, store);
      }
    });
  });

  container.querySelectorAll<HTMLElement>('[data-select-month]').forEach((row) => {
    row.addEventListener('click', () => {
      if (store.getUi().isCustomizingLayout) return;
      const monthKey = row.dataset.selectMonth;
      if (monthKey) {
        store.setSelectedPeriod(monthKey);
        showToast(`Viewing ${formatMonthLabel(monthKey)}`, 'info', 1800);
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-pattern-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.patternMode as PatternMode;
      if (mode) store.setPatternMode(mode);
    });
  });

  container.querySelectorAll<HTMLElement>('[data-edit-tx]').forEach((row) => {
    const triggerEdit = (): void => {
      if (store.getUi().isCustomizingLayout) return;
      const id = row.dataset.editTx;
      const tx = store.getState().transactions.find((t) => t.id === id);
      if (tx) openTransactionModal(store, tx);
    };
    row.addEventListener('click', triggerEdit);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        triggerEdit();
      }
    });
  });

  // ---- Wire Customizer Controls & Drag-and-Drop Swapping ----
  if (ui.isCustomizingLayout) {
    container.querySelector('#btn-reset-layout')?.addEventListener('click', () => {
      store.resetDashboardLayout();
      showToast('Dashboard layout reset to default.', 'info');
    });

    container.querySelectorAll<HTMLInputElement>('[data-toggle-section]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.dataset.toggleSection as DashboardSectionId;
        store.toggleDashboardSection(id, cb.checked);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-move-section]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.moveSection as DashboardSectionId;
        const dir = btn.dataset.moveDir as 'up' | 'down';
        store.moveDashboardSection(id, dir);
      });
    });

    let activeDragId: DashboardSectionId | null = null;

    const bindDragSwap = (el: HTMLElement, id: DashboardSectionId): void => {
      el.addEventListener('dragstart', (e) => {
        activeDragId = id;
        el.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', id);
        }
      });

      el.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (activeDragId && activeDragId !== id) {
          el.classList.add('is-drop-target');
        }
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      });

      el.addEventListener('dragleave', () => {
        el.classList.remove('is-drop-target');
      });

      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('is-drop-target');
        const sourceId =
          (e.dataTransfer?.getData('text/plain') as DashboardSectionId) || activeDragId;
        if (sourceId && sourceId !== id) {
          store.swapDashboardSections(sourceId, id);
          showToast('Dashboard sections swapped & saved (*^▽^*)', 'success', 2200);
        }
        activeDragId = null;
      });

      el.addEventListener('dragend', () => {
        el.classList.remove('is-dragging');
        container
          .querySelectorAll('.is-drop-target')
          .forEach((n) => n.classList.remove('is-drop-target'));
        activeDragId = null;
      });
    };

    container.querySelectorAll<HTMLElement>('[data-section-id]').forEach((secEl) => {
      const id = secEl.dataset.sectionId as DashboardSectionId;
      bindDragSwap(secEl, id);
    });

    container.querySelectorAll<HTMLElement>('[data-drag-card]').forEach((cardEl) => {
      const id = cardEl.dataset.dragCard as DashboardSectionId;
      bindDragSwap(cardEl, id);
    });
  }

  // ---- Render Chart.js Graphs ----
  const cashflowCanvas = container.querySelector<HTMLCanvasElement>('#chart-cashflow');
  if (cashflowCanvas) {
    const monthlySeries = computeMonthlyCashFlowSeries(state.transactions);
    if (monthlySeries.length > 0) {
      renderCashFlowChart(cashflowCanvas, monthlySeries);
    }
  }

  const categoryCanvas = container.querySelector<HTMLCanvasElement>('#chart-categories');
  if (categoryCanvas) {
    const breakdown = computeCategoryBreakdown(periodTx);
    if (breakdown.length > 0) {
      renderCategoryDoughnut(categoryCanvas, breakdown, state.categories);
    }
  }

  const patternsCanvas = container.querySelector<HTMLCanvasElement>('#chart-patterns');
  if (patternsCanvas) {
    const { byWeekday, dailyTrend } = computeSpendingPatterns(periodTx);
    if (ui.patternMode === 'weekday') {
      renderWeekdayPatternChart(patternsCanvas, byWeekday);
    } else {
      renderDailyTrendChart(patternsCanvas, dailyTrend);
    }
  }
}
