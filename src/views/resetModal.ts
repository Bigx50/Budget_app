import type { AppStore } from '../state/store';
import { exportJsonSnapshot } from '../sync/localSync';
import { getTodayIso } from '../utils/date';
import { closeModal, downloadTextFile, escapeHtml, openModal, showToast } from '../utils/dom';

/**
 * Opens a guided warning modal with simple confirmation prompts to safely clear and reset
 * app data — supporting both a "New Year Refresh" (keep rules, categories & budgets) and a
 * "Complete Factory Reset" (erase everything).
 */
export function openResetDataModal(store: AppStore): void {
  const state = store.getState();
  const ui = store.getUi();
  const txCount = state.transactions.length;
  const nwCount = state.netWorthAccounts.length;
  const budgetCount = Object.keys(state.budgets).length;
  const ruleCount = Object.keys(state.keywordRules).length;
  const nextYear = Number(getTodayIso().slice(0, 4)) + 1;

  openModal({
    title: 'Clear & Reset Financial Data',
    subtitle: 'Archive your current year first, then confirm how you want to refresh the app.',
    width: 'md',
    bodyHtml: `
      <div class="reset-warning-banner" role="alert">
        <div class="reset-warning-banner__title">⚠ Warning: This action clears saved data</div>
        <p class="reset-warning-banner__body">
          You currently have <strong>${txCount.toLocaleString()}</strong> transactions,
          <strong>${nwCount}</strong> Net Worth accounts, <strong>${budgetCount}</strong> budget caps,
          and <strong>${ruleCount}</strong> keyword rules. Clearing will also sync to your connected Firebase cloud.
        </p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
          <button type="button" class="btn btn--pine btn--sm" id="btn-reset-backup-xlsx">
            1. Export Excel Report (.xlsx)
          </button>
          <button type="button" class="btn btn--secondary btn--sm" id="btn-reset-backup-json">
            Download Backup (.json)
          </button>
        </div>
      </div>

      <div class="reset-mode-group" role="radiogroup" aria-label="Reset mode">
        <label class="reset-mode-card is-selected" data-reset-card="new_year">
          <input
            type="radio"
            name="resetMode"
            value="new_year"
            checked
            class="audit-tx-row__check"
          />
          <div>
            <div class="ledger-desc">New Year Refresh (e.g., Fresh Start for ${nextYear})</div>
            <div class="ledger-notes">
              Clears all <strong>${txCount.toLocaleString()} transactions</strong>, while
              <strong>keeping</strong> your ${ruleCount} Adaptive Keyword Rules, custom Categories &amp; Emoticons, and Budget Caps.
            </div>
            <div class="reset-sub-options" id="reset-new-year-opts">
              <label class="reset-sub-check">
                <input type="checkbox" id="reset-clear-nw" />
                <span>Also clear Net Worth &amp; Debt accounts (${nwCount})</span>
              </label>
              <label class="reset-sub-check">
                <input type="checkbox" id="reset-clear-budgets" />
                <span>Also clear Monthly Budget Caps (${budgetCount})</span>
              </label>
            </div>
          </div>
        </label>

        <label class="reset-mode-card" data-reset-card="factory_reset">
          <input
            type="radio"
            name="resetMode"
            value="factory_reset"
            class="audit-tx-row__check"
          />
          <div>
            <div class="ledger-desc">Full Factory Reset (Erase Everything)</div>
            <div class="ledger-notes">
              Erases all transactions, Net Worth accounts, budget caps, custom categories, and resets keyword rules back to starter defaults.
            </div>
          </div>
        </label>
      </div>

      <div class="reset-confirm-box">
        <label class="reset-sub-check" style="margin-bottom:10px;">
          <input type="checkbox" id="reset-ack-checkbox" />
          <span>I understand the selected data will be permanently cleared on this device and synced cloud.</span>
        </label>
        <div class="field">
          <label class="field-label" for="reset-confirm-input">
            Type <strong>RESET</strong> to unlock the clear button
          </label>
          <input
            type="text"
            id="reset-confirm-input"
            class="input"
            autocomplete="off"
            spellcheck="false"
            placeholder="Type RESET here..."
          />
        </div>
      </div>

      <div class="modal-actions">
        <button type="button" class="btn btn--ghost" id="btn-reset-cancel" data-modal-close="true">
          Cancel
        </button>
        <button type="button" class="btn btn--danger" id="btn-reset-confirm" disabled>
          Clear &amp; Reset Data
        </button>
      </div>
    `,
    onMount: (dialog) => {
      const cancelBtn = dialog.querySelector<HTMLButtonElement>('#btn-reset-cancel');
      const confirmBtn = dialog.querySelector<HTMLButtonElement>('#btn-reset-confirm');
      const ackCheck = dialog.querySelector<HTMLInputElement>('#reset-ack-checkbox');
      const textInput = dialog.querySelector<HTMLInputElement>('#reset-confirm-input');
      const newYearOpts = dialog.querySelector<HTMLElement>('#reset-new-year-opts');
      const clearNwCheck = dialog.querySelector<HTMLInputElement>('#reset-clear-nw');
      const clearBudgetsCheck = dialog.querySelector<HTMLInputElement>('#reset-clear-budgets');
      const modeRadios = dialog.querySelectorAll<HTMLInputElement>('input[name="resetMode"]');
      const modeCards = dialog.querySelectorAll<HTMLElement>('[data-reset-card]');

      cancelBtn?.focus();

      const getSelectedMode = (): 'new_year' | 'factory_reset' => {
        const checked = dialog.querySelector<HTMLInputElement>('input[name="resetMode"]:checked');
        return checked?.value === 'factory_reset' ? 'factory_reset' : 'new_year';
      };

      const updateConfirmState = (): void => {
        const ackOk = Boolean(ackCheck?.checked);
        const textOk = (textInput?.value.trim().toUpperCase() ?? '') === 'RESET';
        if (confirmBtn) {
          confirmBtn.disabled = !(ackOk && textOk);
        }
      };

      modeRadios.forEach((radio) => {
        radio.addEventListener('change', () => {
          const mode = getSelectedMode();
          modeCards.forEach((card) => {
            card.classList.toggle('is-selected', card.dataset.resetCard === mode);
          });
          if (newYearOpts) {
            newYearOpts.style.display = mode === 'new_year' ? '' : 'none';
          }
        });
      });

      ackCheck?.addEventListener('change', updateConfirmState);
      textInput?.addEventListener('input', updateConfirmState);

      // Quick backup buttons right inside the warning modal
      dialog.querySelector<HTMLButtonElement>('#btn-reset-backup-xlsx')?.addEventListener(
        'click',
        async (e) => {
          const btn = e.currentTarget as HTMLButtonElement;
          const prevLabel = btn.textContent ?? '';
          btn.disabled = true;
          btn.textContent = 'Generating Excel...';
          try {
            const { exportFinancialExcelReport } = await import('../utils/excelReport');
            const filename = await exportFinancialExcelReport(store.getState(), ui.selectedPeriod);
            showToast(`Saved Excel report: ${filename} (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`, 'success');
          } catch (err) {
            showToast(
              err instanceof Error ? err.message : 'Excel export failed.',
              'danger'
            );
          } finally {
            btn.disabled = false;
            btn.textContent = prevLabel;
          }
        }
      );

      dialog.querySelector('#btn-reset-backup-json')?.addEventListener('click', () => {
        const json = exportJsonSnapshot(store.getState());
        downloadTextFile(
          `antigravity-budget-backup-${getTodayIso()}.json`,
          json,
          'application/json'
        );
        showToast('Saved full .json backup snapshot.', 'success');
      });

      confirmBtn?.addEventListener('click', () => {
        if (confirmBtn.disabled) return;
        const mode = getSelectedMode();
        store.resetAppData({
          mode,
          clearNetWorth: mode === 'factory_reset' ? true : Boolean(clearNwCheck?.checked),
          clearBudgets: mode === 'factory_reset' ? true : Boolean(clearBudgetsCheck?.checked),
        });
        closeModal();
        showToast(
          mode === 'new_year'
            ? `Refreshed for a clean slate! Your ${ruleCount} keyword rules & custom categories were kept (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`
            : 'All financial data has been cleared and reset.',
          'info',
          4200
        );
      });
    },
  });
}

// Re-export helper so callers can use escapeHtml cleanly if needed
export { escapeHtml };
