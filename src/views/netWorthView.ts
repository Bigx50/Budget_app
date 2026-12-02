import {
  renderAssetAllocationDoughnut,
  renderAssetsVsLiabilitiesChart,
} from '../charts/chartFactory';
import {
  ASSET_SUBTYPES,
  LIABILITY_SUBTYPES,
  RETIREMENT_SUBTYPES,
  SUMIE_CHART_COLORS,
} from '../constants';
import type { AppStore } from '../state/store';
import type { AccountGroup, AccountSubtype, NetWorthAccount } from '../types';
import { computeCreditUtilization, computeNetWorthSummary } from '../utils/calculations';
import {
  formatCurrency,
  formatInputAmount,
  formatPercent,
  parseCurrencyString,
} from '../utils/currency';
import {
  closeModal,
  escapeHtml,
  openConfirmModal,
  openModal,
  showToast,
} from '../utils/dom';

function buildSubtypeOptions(group: AccountGroup, selected?: string): string {
  const list = group === 'liability' ? LIABILITY_SUBTYPES : ASSET_SUBTYPES;
  return list
    .map(
      (sub) =>
        `<option value="${escapeHtml(sub)}" ${sub === selected ? 'selected' : ''}>${escapeHtml(
          sub
        )}</option>`
    )
    .join('');
}

export function openAccountModal(
  store: AppStore,
  existing?: NetWorthAccount,
  defaultGroup: AccountGroup = 'asset'
): void {
  const isEdit = Boolean(existing);
  const initialGroup: AccountGroup = existing?.group ?? defaultGroup;
  const initialSubtype: AccountSubtype =
    existing?.subtype ?? (initialGroup === 'asset' ? '401(k)' : 'Credit Card');

  openModal({
    title: isEdit ? 'Edit Account' : 'Add Net Worth Account',
    subtitle: 'Track 401(k), Roth IRA, retirement funds, brokerage, savings, loans, and credit cards.',
    width: 'md',
    bodyHtml: `
      <form id="nw-modal-form" class="form-grid" novalidate>
        <div class="field span-2">
          <span class="field-label">Account Group</span>
          <div class="segmented" role="radiogroup" aria-label="Account Group">
            <button type="button" class="segmented__btn ${
              initialGroup === 'asset' ? 'is-active' : ''
            }" data-nw-group="asset">Asset / Investment</button>
            <button type="button" class="segmented__btn ${
              initialGroup === 'liability' ? 'is-active' : ''
            }" data-nw-group="liability">Liability / Debt</button>
          </div>
          <input type="hidden" id="nw-group-input" name="group" value="${initialGroup}" />
        </div>

        <div class="field">
          <label class="field-label" for="nw-subtype-select">Account Type</label>
          <select id="nw-subtype-select" name="subtype" class="select">
            ${buildSubtypeOptions(initialGroup, initialSubtype)}
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="nw-balance-input">Current Balance (USD)</label>
          <div class="money-input-wrap">
            <span class="currency-prefix">$</span>
            <input
              type="number"
              id="nw-balance-input"
              name="balance"
              class="input"
              data-money="true"
              step="0.01"
              min="0"
              placeholder="0.00"
              required
              value="${existing ? formatInputAmount(existing.balance) : ''}"
            />
          </div>
        </div>

        <div class="field span-2">
          <label class="field-label" for="nw-name-input">Account Name / Institution</label>
          <input
            type="text"
            id="nw-name-input"
            name="name"
            class="input"
            placeholder="e.g., Employer 401(k) Plan, Vanguard Roth IRA, Everyday Rewards Card"
            required
            value="${escapeHtml(existing?.name ?? '')}"
          />
        </div>

        <div class="field">
          <label class="field-label" for="nw-apr-input" id="nw-apr-label">
            ${initialGroup === 'asset' ? 'Est. Annual Return % (optional)' : 'APR % (optional)'}
          </label>
          <input
            type="number"
            id="nw-apr-input"
            name="apr"
            class="input tabular"
            step="0.01"
            min="0"
            max="100"
            placeholder="0.00"
            value="${existing && existing.apr > 0 ? existing.apr.toFixed(2) : ''}"
          />
        </div>

        <div class="field" id="nw-limit-field" style="${
          initialGroup === 'liability' ? '' : 'display:none;'
        }">
          <label class="field-label" for="nw-limit-input">Credit Limit (USD, optional)</label>
          <div class="money-input-wrap">
            <span class="currency-prefix">$</span>
            <input
              type="number"
              id="nw-limit-input"
              name="limit"
              class="input"
              data-money="true"
              step="0.01"
              min="0"
              placeholder="0.00"
              value="${existing && existing.limit > 0 ? formatInputAmount(existing.limit) : ''}"
            />
          </div>
        </div>

        <div class="field span-2">
          <label class="field-label" for="nw-notes-input">Notes (optional)</label>
          <input
            type="text"
            id="nw-notes-input"
            name="notes"
            class="input"
            placeholder="Employer match %, payoff target, auto-pay notes..."
            value="${escapeHtml(existing?.notes ?? '')}"
          />
        </div>

        <div class="modal-actions span-2">
          <button type="button" class="btn btn--ghost" data-modal-close="true">Cancel</button>
          <button type="submit" class="btn btn--primary" id="nw-submit-btn">
            ${isEdit ? 'Save Account' : 'Add Account'}
          </button>
        </div>
      </form>
    `,
    onMount: (dialog) => {
      const form = dialog.querySelector<HTMLFormElement>('#nw-modal-form');
      const groupInput = dialog.querySelector<HTMLInputElement>('#nw-group-input');
      const groupBtns = dialog.querySelectorAll<HTMLButtonElement>('[data-nw-group]');
      const subtypeSelect = dialog.querySelector<HTMLSelectElement>('#nw-subtype-select');
      const aprLabel = dialog.querySelector<HTMLElement>('#nw-apr-label');
      const limitField = dialog.querySelector<HTMLElement>('#nw-limit-field');
      const balanceInput = dialog.querySelector<HTMLInputElement>('#nw-balance-input');
      const limitInput = dialog.querySelector<HTMLInputElement>('#nw-limit-input');
      const nameInput = dialog.querySelector<HTMLInputElement>('#nw-name-input');

      balanceInput?.addEventListener('blur', () => {
        if (balanceInput.value.trim() !== '') {
          balanceInput.value = formatInputAmount(balanceInput.value);
        }
      });

      limitInput?.addEventListener('blur', () => {
        if (limitInput.value.trim() !== '') {
          limitInput.value = formatInputAmount(limitInput.value);
        }
      });

      groupBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextGroup = (btn.dataset.nwGroup as AccountGroup) ?? 'asset';
          if (groupInput) groupInput.value = nextGroup;
          groupBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
          if (subtypeSelect) {
            subtypeSelect.innerHTML = buildSubtypeOptions(nextGroup);
          }
          if (aprLabel) {
            aprLabel.textContent =
              nextGroup === 'asset' ? 'Est. Annual Return % (optional)' : 'APR % (optional)';
          }
          if (limitField) {
            limitField.style.display = nextGroup === 'liability' ? '' : 'none';
          }
        });
      });

      (isEdit ? balanceInput : nameInput)?.focus();

      form?.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        const group = (String(fd.get('group') ?? 'asset') as AccountGroup) || 'asset';
        const subtype = String(fd.get('subtype') ?? 'Other Asset') as AccountSubtype;
        const name = String(fd.get('name') ?? '').trim();
        const balance = parseCurrencyString(String(fd.get('balance') ?? ''));
        const aprRaw = Number(String(fd.get('apr') ?? '0'));
        const limitRaw =
          group === 'liability' ? parseCurrencyString(String(fd.get('limit') ?? '0')) ?? 0 : 0;
        const notes = String(fd.get('notes') ?? '').trim();

        if (!name) {
          showToast('Please enter an account name or institution.', 'warning');
          nameInput?.focus();
          return;
        }
        if (balance === null || balance < 0) {
          showToast('Please enter a valid balance ($0.00 or more).', 'warning');
          balanceInput?.focus();
          return;
        }

        const payload = {
          group,
          subtype,
          name,
          balance: Math.max(0, balance),
          apr: Number.isFinite(aprRaw) && aprRaw >= 0 ? aprRaw : 0,
          limit: Math.max(0, limitRaw),
          notes,
        };

        if (isEdit && existing) {
          store.updateAccount(existing.id, payload);
          closeModal();
          showToast(`Updated ${name} (${formatCurrency(payload.balance)})`, 'success');
        } else {
          store.addAccount(payload);
          closeModal();
          showToast(`Added ${name} (*^▽^*)`, 'success');
        }
      });
    },
  });
}

function renderAccountCard(acc: NetWorthAccount): string {
  const isAsset = acc.group === 'asset';
  const isRetirement = isAsset && RETIREMENT_SUBTYPES.has(acc.subtype);
  const util = computeCreditUtilization(acc);

  let utilHtml = '';
  if (util !== null) {
    const barPct = Math.min(100, Math.max(0, util));
    const fillClass =
      util > 70
        ? 'progress-fill--vermilion'
        : util >= 30
          ? 'progress-fill--ochre'
          : 'progress-fill--pine';
    const badgeClass =
      util > 70 ? 'badge--vermilion' : util >= 30 ? 'badge--ochre' : 'badge--pine';

    utilHtml = `
      <div class="utilization-block">
        <div class="utilization-row">
          <span>Credit Utilization</span>
          <span>
            <span class="money">${formatCurrency(acc.balance)} / ${formatCurrency(acc.limit)}</span>
            <span class="badge ${badgeClass}" style="margin-left:6px;">${util.toFixed(1)}%</span>
          </span>
        </div>
        <div class="progress-track">
          <div class="progress-fill ${fillClass}" style="width:${barPct}%"></div>
        </div>
      </div>
    `;
  }

  return `
    <article class="account-card">
      <div class="account-card__top">
        <div>
          <div class="account-card__name">${escapeHtml(acc.name)}</div>
          <div class="account-card__meta">
            <span class="badge ${
              isRetirement ? 'badge--indigo' : isAsset ? 'badge--pine' : 'badge--vermilion'
            }">${escapeHtml(acc.subtype)}</span>
            ${
              acc.apr > 0
                ? `<span class="tabular">${isAsset ? 'Est. Return' : 'APR'}: ${acc.apr.toFixed(
                    2
                  )}%</span>`
                : ''
            }
            ${acc.notes ? `<span>• ${escapeHtml(acc.notes)}</span>` : ''}
          </div>
        </div>
        <div class="account-card__right">
          <span class="account-card__balance money ${isAsset ? 'tone-pine' : 'tone-vermilion'}">
            ${formatCurrency(acc.balance)}
          </span>
          <div class="row-actions">
            <button
              type="button"
              class="icon-btn"
              data-edit-account="${escapeHtml(acc.id)}"
              title="Edit account"
              aria-label="Edit ${escapeHtml(acc.name)}"
            >✎</button>
            <button
              type="button"
              class="icon-btn icon-btn--danger"
              data-delete-account="${escapeHtml(acc.id)}"
              title="Delete account"
              aria-label="Delete ${escapeHtml(acc.name)}"
            >✕</button>
          </div>
        </div>
      </div>
      ${utilHtml}
    </article>
  `;
}

export function renderNetWorthView(container: HTMLElement, store: AppStore): void {
  const accounts = store.getState().netWorthAccounts;
  const summary = computeNetWorthSummary(accounts);
  const assets = accounts
    .filter((a) => a.group === 'asset')
    .sort((a, b) => b.balance - a.balance);
  const liabilities = accounts
    .filter((a) => a.group === 'liability')
    .sort((a, b) => b.balance - a.balance);

  const allocLegendHtml = summary.assetAllocation
    .map(
      (item, idx) => `
      <div class="legend-row">
        <div class="legend-left">
          <span class="legend-swatch" style="background:${
            SUMIE_CHART_COLORS[idx % SUMIE_CHART_COLORS.length]
          }"></span>
          <span class="legend-name">${escapeHtml(item.subtype)}</span>
        </div>
        <div class="legend-right">
          <strong class="money">${formatCurrency(item.amount)}</strong>
          <span class="legend-pct tabular">${item.sharePct.toFixed(1)}%</span>
        </div>
      </div>
    `
    )
    .join('');

  container.innerHTML = `
    <div class="view-stack">
      <div class="overview-toolbar">
        <div class="overview-toolbar__meta">
          <span class="badge badge--indigo">401(k) • Roth IRA • Retirement Funds • Debt</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn--pine btn--sm" id="btn-add-asset">+ Add Asset / Retirement</button>
          <button type="button" class="btn btn--vermilion btn--sm" id="btn-add-liability">+ Add Loan / Card</button>
        </div>
      </div>

      <!-- KPI Summary Row -->
      <div class="kpi-grid">
        <article class="kpi-card">
          <span class="kpi-label">Total Net Worth</span>
          <div class="kpi-value money ${summary.netWorth >= 0 ? 'tone-pine' : 'tone-vermilion'}">
            ${formatCurrency(summary.netWorth)}
          </div>
          <div class="kpi-sub">Total Assets minus Liabilities</div>
        </article>

        <article class="kpi-card">
          <span class="kpi-label">Retirement Total</span>
          <div class="kpi-value money tone-indigo">${formatCurrency(summary.retirementTotal)}</div>
          <div class="kpi-sub">401(k) + Roth IRA + Trad IRA + Funds</div>
        </article>

        <article class="kpi-card">
          <span class="kpi-label">Total Assets</span>
          <div class="kpi-value money tone-pine">${formatCurrency(summary.totalAssets)}</div>
          <div class="kpi-sub">${summary.assetCount} asset ${
            summary.assetCount === 1 ? 'account' : 'accounts'
          }</div>
        </article>

        <article class="kpi-card">
          <span class="kpi-label">Total Liabilities</span>
          <div class="kpi-value money tone-vermilion">${formatCurrency(summary.totalLiabilities)}</div>
          <div class="kpi-sub">Debt-to-Asset Ratio: <strong class="tabular">${formatPercent(
            summary.debtToAssetRatioPct
          )}</strong></div>
        </article>
      </div>

      <!-- Visualizations -->
      <div class="two-col-even">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Assets vs. Liabilities</h2>
              <p class="card-subtitle">Overall balance sheet comparison</p>
            </div>
          </div>
          ${
            accounts.length > 0
              ? `<div class="chart-canvas-wrap"><canvas id="chart-nw-bar"></canvas></div>`
              : `<div class="empty-state">
                   <div class="empty-state__kaomoji kaomoji">(・_・;)</div>
                   <p class="empty-state__desc">Add your first asset or liability account to visualize your balance sheet.</p>
                 </div>`
          }
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Investment &amp; Asset Allocation</h2>
              <p class="card-subtitle">Portfolio breakdown by account type</p>
            </div>
          </div>
          ${
            summary.assetAllocation.length > 0
              ? `<div class="doughnut-layout">
                   <div class="chart-canvas-wrap chart-canvas-wrap--doughnut">
                     <canvas id="chart-nw-alloc"></canvas>
                   </div>
                   <div class="custom-legend">${allocLegendHtml}</div>
                 </div>`
              : `<div class="empty-state">
                   <div class="empty-state__kaomoji kaomoji">(・_・;)</div>
                   <p class="empty-state__desc">Add 401(k), Roth IRA, brokerage, or savings accounts to view allocation.</p>
                 </div>`
          }
        </div>
      </div>

      <!-- Grouped Account Lists -->
      <div class="two-col-even">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Assets &amp; Retirement</h2>
              <p class="card-subtitle">${assets.length} ${
                assets.length === 1 ? 'account' : 'accounts'
              } • <strong class="money tone-pine">${formatCurrency(summary.totalAssets)}</strong></p>
            </div>
            <button type="button" class="btn btn--ghost btn--sm" data-quick-add="asset">+ Add</button>
          </div>
          ${
            assets.length > 0
              ? `<div class="accounts-list">${assets.map(renderAccountCard).join('')}</div>`
              : `<div class="empty-state">
                   <div class="empty-state__kaomoji kaomoji">(・_・;)</div>
                   <p class="empty-state__desc">No assets tracked yet. Add a 401(k), Roth IRA, brokerage, or savings account.</p>
                 </div>`
          }
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Liabilities &amp; Credit Cards</h2>
              <p class="card-subtitle">${liabilities.length} ${
                liabilities.length === 1 ? 'account' : 'accounts'
              } • <strong class="money tone-vermilion">${formatCurrency(
                summary.totalLiabilities
              )}</strong></p>
            </div>
            <button type="button" class="btn btn--ghost btn--sm" data-quick-add="liability">+ Add</button>
          </div>
          ${
            liabilities.length > 0
              ? `<div class="accounts-list">${liabilities.map(renderAccountCard).join('')}</div>`
              : `<div class="empty-state">
                   <div class="empty-state__kaomoji kaomoji">(◕‿◕✿)</div>
                   <p class="empty-state__desc">No loans or credit card balances recorded.</p>
                 </div>`
          }
        </div>
      </div>
    </div>
  `;

  container.querySelector('#btn-add-asset')?.addEventListener('click', () => {
    openAccountModal(store, undefined, 'asset');
  });
  container.querySelector('#btn-add-liability')?.addEventListener('click', () => {
    openAccountModal(store, undefined, 'liability');
  });
  container.querySelectorAll<HTMLElement>('[data-quick-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openAccountModal(store, undefined, (btn.dataset.quickAdd as AccountGroup) ?? 'asset');
    });
  });

  container.querySelectorAll<HTMLElement>('[data-edit-account]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const acc = store.getState().netWorthAccounts.find((a) => a.id === btn.dataset.editAccount);
      if (acc) openAccountModal(store, acc);
    });
  });

  container.querySelectorAll<HTMLElement>('[data-delete-account]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const acc = store.getState().netWorthAccounts.find((a) => a.id === btn.dataset.deleteAccount);
      if (!acc) return;
      openConfirmModal({
        title: 'Delete Account',
        message: `Remove "${acc.name}" (${formatCurrency(acc.balance)}) from Net Worth tracking?`,
        confirmLabel: 'Delete',
        danger: true,
        onConfirm: () => {
          store.deleteAccount(acc.id);
          showToast('Account removed.', 'info');
        },
      });
    });
  });

  const barCanvas = container.querySelector<HTMLCanvasElement>('#chart-nw-bar');
  if (barCanvas && accounts.length > 0) {
    renderAssetsVsLiabilitiesChart(barCanvas, summary);
  }

  const allocCanvas = container.querySelector<HTMLCanvasElement>('#chart-nw-alloc');
  if (allocCanvas && summary.assetAllocation.length > 0) {
    renderAssetAllocationDoughnut(allocCanvas, summary.assetAllocation);
  }
}
