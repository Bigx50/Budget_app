import {
  DEFAULT_PAYMENT_ACCOUNTS,
  formatCategoryWithEmoticon,
  getCategoriesByType,
} from '../constants';
import type { AppStore } from '../state/store';
import type { CategoryDefinition, Transaction, TransactionType } from '../types';
import { formatInputAmount, parseCurrencyString } from '../utils/currency';
import { getTodayIso } from '../utils/date';
import { closeModal, escapeHtml, openModal, showToast } from '../utils/dom';
import { matchKeywordCategory } from '../utils/keywords';

function buildCategoryOptions(
  type: TransactionType,
  currentCategory: string,
  categories: readonly CategoryDefinition[],
  extraCategories: readonly string[]
): string {
  const base = getCategoriesByType(categories, type).map((c) => c.name);
  const set = new Set<string>([...base, ...extraCategories]);
  if (currentCategory.trim()) set.add(currentCategory.trim());

  return Array.from(set)
    .map(
      (cat) =>
        `<option value="${escapeHtml(cat)}" ${
          cat === currentCategory ? 'selected' : ''
        }>${escapeHtml(formatCategoryWithEmoticon(cat, categories))}</option>`
    )
    .join('');
}

/**
 * Opens the Add or Edit Transaction in-page modal with strict 2-decimal blur formatting
 * and automatic adaptive keyword learning feedback.
 */
export function openTransactionModal(store: AppStore, existing?: Transaction): void {
  const state = store.getState();
  const isEdit = Boolean(existing);
  const initialType: TransactionType = existing?.type ?? 'expense';
  const defaultForType =
    getCategoriesByType(state.categories, initialType)[0]?.name ??
    (initialType === 'income' ? 'Salary' : 'Groceries');
  const initialCategory =
    existing?.category ?? (initialType === 'income' ? 'Salary' : defaultForType);
  const initialDate = existing?.date ?? getTodayIso();
  const initialAmount = existing ? formatInputAmount(existing.amount) : '';

  const extraExpenseCats = state.transactions
    .filter((t) => t.type === 'expense')
    .map((t) => t.category);
  const extraIncomeCats = state.transactions
    .filter((t) => t.type === 'income')
    .map((t) => t.category);

  const paymentOptions = Array.from(
    new Set([
      ...DEFAULT_PAYMENT_ACCOUNTS,
      ...state.netWorthAccounts.map((a) => a.name),
      ...state.transactions.map((t) => t.account),
    ])
  ).filter(Boolean);

  openModal({
    title: isEdit ? 'Edit Transaction' : 'Add Transaction',
    subtitle: isEdit
      ? 'Updating the category automatically teaches the CSV keyword rule engine.'
      : 'Amounts format strictly to two decimal places ($0.00).',
    width: 'md',
    bodyHtml: `
      <form id="tx-modal-form" class="form-grid" novalidate>
        <div class="field span-2">
          <span class="field-label">Transaction Type</span>
          <div class="segmented" role="radiogroup" aria-label="Transaction Type">
            <button type="button" class="segmented__btn ${
              initialType === 'expense' ? 'is-active' : ''
            }" data-tx-type="expense">Expense</button>
            <button type="button" class="segmented__btn ${
              initialType === 'income' ? 'is-active' : ''
            }" data-tx-type="income">Income</button>
          </div>
          <input type="hidden" name="type" id="tx-type-input" value="${initialType}" />
        </div>

        <div class="field">
          <label class="field-label" for="tx-date-input">Date</label>
          <input
            type="date"
            id="tx-date-input"
            name="date"
            class="input"
            required
            value="${escapeHtml(initialDate)}"
          />
        </div>

        <div class="field">
          <label class="field-label" for="tx-amount-input">Amount (USD)</label>
          <div class="money-input-wrap">
            <span class="currency-prefix">$</span>
            <input
              type="number"
              id="tx-amount-input"
              name="amount"
              class="input"
              data-money="true"
              step="0.01"
              min="0.01"
              placeholder="0.00"
              required
              value="${escapeHtml(initialAmount)}"
            />
          </div>
        </div>

        <div class="field span-2">
          <label class="field-label" for="tx-desc-input">Description / Merchant</label>
          <input
            type="text"
            id="tx-desc-input"
            name="description"
            class="input"
            placeholder="e.g., Trader Joe's, Starbucks Reserve, Biweekly Payroll"
            required
            value="${escapeHtml(existing?.description ?? '')}"
          />
          <span id="tx-keyword-hint" class="card-subtitle"></span>
        </div>

        <div class="field">
          <label class="field-label" for="tx-category-select">Category</label>
          <select id="tx-category-select" name="category" class="select">
            ${buildCategoryOptions(
              initialType,
              initialCategory,
              state.categories,
              initialType === 'income' ? extraIncomeCats : extraExpenseCats
            )}
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="tx-account-input">Account / Payment Method</label>
          <input
            type="text"
            id="tx-account-input"
            name="account"
            class="input"
            list="tx-account-datalist"
            placeholder="Credit Card, Checking..."
            value="${escapeHtml(existing?.account ?? 'Credit Card')}"
          />
          <datalist id="tx-account-datalist">
            ${paymentOptions.map((acc) => `<option value="${escapeHtml(acc)}"></option>`).join('')}
          </datalist>
        </div>

        <div class="field span-2">
          <label class="field-label" for="tx-notes-input">Notes (optional)</label>
          <input
            type="text"
            id="tx-notes-input"
            name="notes"
            class="input"
            placeholder="Optional context or memo..."
            value="${escapeHtml(existing?.notes ?? '')}"
          />
        </div>

        <div class="modal-actions span-2">
          <button type="button" class="btn btn--ghost" data-modal-close="true">Cancel</button>
          <button type="submit" class="btn btn--primary" id="tx-submit-btn">
            ${isEdit ? 'Save Changes' : 'Add Transaction'}
          </button>
        </div>
      </form>
    `,
    onMount: (dialog) => {
      const form = dialog.querySelector<HTMLFormElement>('#tx-modal-form');
      const typeInput = dialog.querySelector<HTMLInputElement>('#tx-type-input');
      const typeBtns = dialog.querySelectorAll<HTMLButtonElement>('[data-tx-type]');
      const amountInput = dialog.querySelector<HTMLInputElement>('#tx-amount-input');
      const descInput = dialog.querySelector<HTMLInputElement>('#tx-desc-input');
      const catSelect = dialog.querySelector<HTMLSelectElement>('#tx-category-select');
      const hintEl = dialog.querySelector<HTMLElement>('#tx-keyword-hint');

      let userTouchedCategory = isEdit;

      catSelect?.addEventListener('change', () => {
        userTouchedCategory = true;
      });

      // Strict 2-decimal auto-format on blur
      amountInput?.addEventListener('blur', () => {
        if (amountInput.value.trim() !== '') {
          amountInput.value = formatInputAmount(amountInput.value);
        }
      });

      // Live keyword rule preview while typing a new transaction description
      descInput?.addEventListener('input', () => {
        const matched = matchKeywordCategory(descInput.value, store.getState().keywordRules);
        if (matched && hintEl) {
          hintEl.textContent = `Keyword match: "${formatCategoryWithEmoticon(
            matched,
            store.getState().categories
          )}"`;
          if (!userTouchedCategory && catSelect) {
            const exists = Array.from(catSelect.options).some((o) => o.value === matched);
            if (exists) catSelect.value = matched;
          }
        } else if (hintEl) {
          hintEl.textContent = '';
        }
      });

      typeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextType = (btn.dataset.txType as TransactionType) ?? 'expense';
          if (typeInput) typeInput.value = nextType;
          typeBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
          if (catSelect) {
            const cats = store.getState().categories;
            const defaultCat =
              getCategoriesByType(cats, nextType)[0]?.name ??
              (nextType === 'income' ? 'Salary' : 'Groceries');
            catSelect.innerHTML = buildCategoryOptions(
              nextType,
              defaultCat,
              cats,
              nextType === 'income' ? extraIncomeCats : extraExpenseCats
            );
          }
        });
      });

      (isEdit ? descInput : amountInput)?.focus();

      form?.addEventListener('submit', (e) => {
        e.preventDefault();
        const formData = new FormData(form);
        const date = String(formData.get('date') ?? '').trim();
        const type = (String(formData.get('type') ?? 'expense') as TransactionType) || 'expense';
        const parsedAmount = parseCurrencyString(String(formData.get('amount') ?? ''));
        const description = String(formData.get('description') ?? '').trim();
        const category = String(formData.get('category') ?? '').trim();
        const account = String(formData.get('account') ?? '').trim() || 'Checking';
        const notes = String(formData.get('notes') ?? '').trim();

        if (!date) {
          showToast('Please select a valid date.', 'warning');
          return;
        }
        if (parsedAmount === null || parsedAmount <= 0) {
          showToast('Please enter a valid amount greater than $0.00.', 'warning');
          amountInput?.focus();
          return;
        }
        if (!description) {
          showToast('Please enter a description or merchant name.', 'warning');
          descInput?.focus();
          return;
        }

        const payload = {
          date,
          type,
          category,
          description,
          amount: Math.abs(parsedAmount),
          account,
          notes,
        };

        if (isEdit && existing) {
          const { learnedKeyword } = store.updateTransaction(existing.id, payload);
          closeModal();
          if (learnedKeyword) {
            showToast(
              `Saved & learned rule: "${learnedKeyword}" → ${category} (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`,
              'success'
            );
          } else {
            showToast('Transaction updated.', 'success');
          }
        } else {
          const { learnedKeyword } = store.addTransaction(payload);
          closeModal();
          if (learnedKeyword) {
            showToast(
              `Added & learned rule: "${learnedKeyword}" → ${category} (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`,
              'success'
            );
          } else {
            showToast('Transaction added (*^▽^*)', 'success');
          }
        }
      });
    },
  });
}
