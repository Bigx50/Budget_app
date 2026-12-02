import './styles/tokens.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/views.css';

import { destroyAllCharts } from './charts/chartFactory';
import { AppStore } from './state/store';
import { FirebaseSyncEngine } from './sync/firebaseSync';
import type { AppTab } from './types';
import { getAvailableMonths } from './utils/calculations';
import { formatMonthLabel, getTodayIso } from './utils/date';
import { escapeHtml } from './utils/dom';
import { renderBudgetsView } from './views/budgetsView';
import { renderCsvRulesView } from './views/csvRulesView';
import { renderNetWorthView } from './views/netWorthView';
import { renderOverviewView } from './views/overviewView';
import { renderSyncView } from './views/syncView';
import { openTransactionModal } from './views/transactionModal';
import { renderTransactionsView } from './views/transactionsView';

interface NavSpec {
  id: AppTab;
  label: string;
  mobileLabel: string;
  title: string;
  subtitle: string;
  iconSvg: string;
  hiddenInNav?: boolean;
}

const NAV_ITEMS: readonly NavSpec[] = [
  {
    id: 'overview',
    label: 'Overview',
    mobileLabel: 'Overview',
    title: 'Overview',
    subtitle: 'Cash flow, retirement snapshot, smart insights & customizable layout',
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>`,
  },
  {
    id: 'transactions',
    label: 'Transactions',
    mobileLabel: 'Ledger',
    title: 'Transactions Ledger',
    subtitle: 'Manual entries, search, filters, and adaptive merchant categorization',
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,
  },
  {
    id: 'budgets',
    label: 'Budgets',
    mobileLabel: 'Budgets',
    title: 'Monthly Category Budgets',
    subtitle: 'Spending caps, live progress bars, and on-track health indicators',
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>`,
  },
  {
    id: 'networth',
    label: 'Net Worth',
    mobileLabel: 'Wealth',
    title: 'Net Worth & Retirement',
    subtitle: 'Checking, Savings, 401(k), Roth IRA, retirement funds, loans, and credit utilization',
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>`,
  },
  {
    id: 'csv',
    label: 'CSV & Rules',
    mobileLabel: 'Settings',
    title: 'Settings — CSV & Rules',
    subtitle: 'RFC-4180 import/export, Excel reports, duplicate protection & adaptive rule manager',
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`,
    hiddenInNav: true,
  },
  {
    id: 'sync',
    label: 'Settings',
    mobileLabel: 'Settings',
    title: 'Settings',
    subtitle: 'Cross-device sync, CSV & adaptive rules, Excel reports, backups & reset',
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  },
];

const PRIMARY_NAV_ITEMS = NAV_ITEMS.filter((item) => !item.hiddenInNav);

function getSyncPillLabel(status: string, email: string | null): string {
  switch (status) {
    case 'synced':
      return email ? `Synced • ${email}` : 'Cloud Synced';
    case 'connecting':
      return 'Syncing cloud...';
    case 'offline_queued':
      return 'Offline (Queued)';
    case 'signed_out':
      return 'Firebase Ready';
    case 'error':
      return 'Sync Attention';
    default:
      return 'Local-First Mode';
  }
}

function bootstrap(): void {
  const appRoot = document.getElementById('app');
  if (!appRoot) return;

  const store = new AppStore();
  const firebaseEngine = new FirebaseSyncEngine({
    getLocalState: () => store.getState(),
    applyRemoteState: (next) => store.applyRemoteCloudSnapshot(next),
    onStatusChange: (info) => store.setSyncStatus(info),
  });

  store.attachCloudBridge({
    upsertTransaction: (tx) => firebaseEngine.upsertTransaction(tx),
    upsertTransactionsBatch: (txs) => firebaseEngine.upsertTransactionsBatch(txs),
    deleteTransaction: (id) => firebaseEngine.deleteTransaction(id),
    upsertAccount: (acc) => firebaseEngine.upsertAccount(acc),
    deleteAccount: (id) => firebaseEngine.deleteAccount(id),
    pushConfig: (state) => firebaseEngine.pushConfig(state),
    pushFullState: (state) => firebaseEngine.pushFullState(state),
  });

  // Render static outer app shell once so navigation chrome remains rock-solid
  appRoot.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar" aria-label="Primary Navigation">
        <div class="brand-lockup">
          <div class="hanko-seal" aria-hidden="true">墨</div>
          <div class="brand-text">
            <div class="brand-title">Anti-Gravity Budget</div>
            <div class="brand-subtitle">墨絵 Budget &amp; Sync</div>
          </div>
        </div>

        <nav class="sidebar-nav" id="sidebar-nav">
          ${PRIMARY_NAV_ITEMS.map(
            (item) => `
            <button type="button" class="nav-item" data-nav-tab="${item.id}">
              ${item.iconSvg}
              <span>${escapeHtml(item.label)}</span>
            </button>
          `
          ).join('')}
        </nav>

        <div class="sidebar-footer">
          <button type="button" class="btn btn--primary btn--block" id="sidebar-add-btn">
            + Add Transaction
          </button>
          <button type="button" class="sync-pill" id="sidebar-sync-pill" data-nav-tab="sync">
            <span class="sync-dot" id="sidebar-sync-dot"></span>
            <span class="sync-pill__text" id="sidebar-sync-label">Local-First Mode</span>
          </button>
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-left">
            <div class="mobile-brand">
              <div class="hanko-seal" aria-hidden="true">墨</div>
            </div>
            <div class="topbar-heading">
              <h1 class="page-title" id="topbar-title">Overview</h1>
              <p class="page-subtitle" id="topbar-subtitle"></p>
            </div>
          </div>

          <div class="topbar-actions">
            <div class="period-control" id="global-period-wrap">
              <label class="period-label" for="global-period-select">Period</label>
              <select id="global-period-select" class="select period-select" aria-label="Filter period">
                <option value="all">All Months</option>
              </select>
            </div>
            <button type="button" class="btn btn--primary btn--sm" id="topbar-add-btn">
              + <span class="topbar-add-label">Add Transaction</span>
            </button>
          </div>
        </header>

        <main class="workspace-content" id="workspace-main"></main>
      </div>

      <nav class="mobile-nav" aria-label="Mobile Navigation">
        <div class="mobile-nav-grid">
          ${PRIMARY_NAV_ITEMS.map(
            (item) => `
            <button type="button" class="mobile-nav-btn" data-nav-tab="${item.id}">
              ${item.iconSvg}
              <span>${escapeHtml(item.mobileLabel)}</span>
            </button>
          `
          ).join('')}
        </div>
      </nav>
    </div>
  `;

  const workspace = appRoot.querySelector<HTMLElement>('#workspace-main')!;
  const titleEl = appRoot.querySelector<HTMLElement>('#topbar-title')!;
  const subtitleEl = appRoot.querySelector<HTMLElement>('#topbar-subtitle')!;
  const periodSelect = appRoot.querySelector<HTMLSelectElement>('#global-period-select')!;
  const periodWrap = appRoot.querySelector<HTMLElement>('#global-period-wrap')!;
  const syncDot = appRoot.querySelector<HTMLElement>('#sidebar-sync-dot')!;
  const syncLabel = appRoot.querySelector<HTMLElement>('#sidebar-sync-label')!;

  const renderSettingsShell = (activeSubTab: 'sync' | 'csv'): HTMLElement => {
    workspace.innerHTML = `
      <div class="settings-subnav" role="tablist" aria-label="Settings sections">
        <div class="segmented">
          <button
            type="button"
            role="tab"
            aria-selected="${activeSubTab === 'sync' ? 'true' : 'false'}"
            class="segmented__btn ${activeSubTab === 'sync' ? 'is-active' : ''}"
            data-settings-tab="sync"
          >Sync &amp; Vault</button>
          <button
            type="button"
            role="tab"
            aria-selected="${activeSubTab === 'csv' ? 'true' : 'false'}"
            class="segmented__btn ${activeSubTab === 'csv' ? 'is-active' : ''}"
            data-settings-tab="csv"
          >CSV &amp; Rules</button>
        </div>
      </div>
      <div id="settings-panel-host"></div>
    `;

    workspace.querySelectorAll<HTMLButtonElement>('[data-settings-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.settingsTab as AppTab;
        if (next) store.setActiveTab(next);
      });
    });

    return workspace.querySelector<HTMLElement>('#settings-panel-host')!;
  };

  const render = (): void => {
    const state = store.getState();
    const ui = store.getUi();
    const activeNav = NAV_ITEMS.find((n) => n.id === ui.activeTab) ?? NAV_ITEMS[0]!;

    titleEl.innerHTML = `<span class="topbar-title-desktop">${escapeHtml(
      activeNav.title
    )}</span><span class="topbar-title-mobile">${escapeHtml(activeNav.mobileLabel)}</span>`;
    subtitleEl.textContent = activeNav.subtitle;

    // Update active nav styling (CSV & Rules lives under Settings)
    const highlightedPrimaryTab: AppTab = ui.activeTab === 'csv' ? 'sync' : ui.activeTab;
    appRoot.querySelectorAll<HTMLElement>('[data-nav-tab]').forEach((el) => {
      el.classList.toggle('is-active', el.dataset.navTab === highlightedPrimaryTab);
    });

    // Show global period filter where period-scoped
    const showPeriod =
      ui.activeTab === 'overview' ||
      ui.activeTab === 'transactions' ||
      ui.activeTab === 'csv';
    periodWrap.style.display = showPeriod ? '' : 'none';

    // Update period dropdown: newest months first (always including current month), All Months LAST
    const currentMonth = getTodayIso().slice(0, 7);
    const months = Array.from(
      new Set([currentMonth, ...getAvailableMonths(state.transactions)])
    ).sort((a, b) => b.localeCompare(a));

    periodSelect.innerHTML = [
      ...months.map((m) => {
        const suffix = m === currentMonth ? ' ★' : '';
        return `<option value="${escapeHtml(m)}" ${
          ui.selectedPeriod === m ? 'selected' : ''
        }>${escapeHtml(formatMonthLabel(m, true))}${suffix}</option>`;
      }),
      `<option value="all" ${ui.selectedPeriod === 'all' ? 'selected' : ''}>All Months</option>`,
    ].join('');

    // Update sidebar sync status indicator
    syncDot.className = `sync-dot sync-dot--${ui.syncStatus.status}`;
    syncLabel.textContent = getSyncPillLabel(ui.syncStatus.status, ui.syncStatus.userEmail);

    // Destroy previous Chart.js instances before rendering next view
    destroyAllCharts();

    switch (ui.activeTab) {
      case 'overview':
        renderOverviewView(workspace, store);
        break;
      case 'transactions':
        renderTransactionsView(workspace, store);
        break;
      case 'budgets':
        renderBudgetsView(workspace, store);
        break;
      case 'networth':
        renderNetWorthView(workspace, store);
        break;
      case 'csv':
        renderCsvRulesView(renderSettingsShell('csv'), store);
        break;
      case 'sync':
        renderSyncView(renderSettingsShell('sync'), store, firebaseEngine);
        break;
    }
  };

  // Wire global chrome listeners
  appRoot.querySelectorAll<HTMLElement>('[data-nav-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.navTab as AppTab;
      if (tab) {
        store.setActiveTab(tab);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  });

  periodSelect.addEventListener('change', () => {
    store.setSelectedPeriod(periodSelect.value);
  });

  appRoot.querySelector('#sidebar-add-btn')?.addEventListener('click', () => {
    openTransactionModal(store);
  });
  appRoot.querySelector('#topbar-add-btn')?.addEventListener('click', () => {
    openTransactionModal(store);
  });

  const updateSyncChrome = (): void => {
    const info = store.getUi().syncStatus;
    syncDot.className = `sync-dot sync-dot--${info.status}`;
    syncLabel.textContent = getSyncPillLabel(info.status, info.userEmail);
  };

  store.subscribe(render);
  store.subscribeSyncStatus(updateSyncChrome);
  render();

  // Hydrate IndexedDB backup BEFORE initializing Firebase so local offline data is never raced
  void store.hydrateFromIndexedDbFallback().finally(() => {
    void firebaseEngine.initialize();
  });

  // Register offline PWA Service Worker with instant update checks for iOS/Android Home Screen PWAs
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    let hasReloadedForSw = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hasReloadedForSw) return;
      hasReloadedForSw = true;
      window.location.reload();
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          void reg.update();
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              void reg.update();
            }
          });
        })
        .catch(() => {
          // Non-blocking if SW registration fails in restricted iframe/host
        });
    });
  }
}

bootstrap();
