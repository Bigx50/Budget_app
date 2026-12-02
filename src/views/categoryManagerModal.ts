import { EMOTICON_DROPDOWN_GROUPS } from '../constants';
import type { AppStore } from '../state/store';
import type { CategoryDefinition, TransactionType } from '../types';
import { escapeHtml, openModal, showToast } from '../utils/dom';

function buildEmoticonSelectOptions(selectedValue: string): string {
  const knownValues = new Set(
    EMOTICON_DROPDOWN_GROUPS.flatMap((g) => g.options.map((o) => o.value))
  );
  const customExtra =
    selectedValue && !knownValues.has(selectedValue)
      ? `<option value="${escapeHtml(selectedValue)}" selected>${escapeHtml(
          selectedValue
        )} (Current)</option>`
      : '';

  const groupsHtml = EMOTICON_DROPDOWN_GROUPS.map(
    (group) => `
      <optgroup label="${escapeHtml(group.label)}">
        ${group.options
          .map(
            (opt) =>
              `<option value="${escapeHtml(opt.value)}" ${
                opt.value === selectedValue ? 'selected' : ''
              }>${escapeHtml(opt.name)}</option>`
          )
          .join('')}
      </optgroup>
    `
  ).join('');

  return `${customExtra}${groupsHtml}`;
}

function renderCategoryRow(cat: CategoryDefinition, usageCount: number): string {
  const isSystemFallback =
    cat.name.toLowerCase() === 'other' || cat.name.toLowerCase() === 'other income';

  return `
    <div class="cat-manager-row" data-cat-row="${escapeHtml(cat.name)}">
      <select
        class="select cat-emo-select"
        data-cat-emo="${escapeHtml(cat.name)}"
        aria-label="Emoticon for ${escapeHtml(cat.name)}"
      >
        ${buildEmoticonSelectOptions(cat.emoticon)}
      </select>

      <div class="cat-name-wrap">
        <input
          type="text"
          class="input cat-name-input"
          data-cat-rename-input="${escapeHtml(cat.name)}"
          value="${escapeHtml(cat.name)}"
          ${isSystemFallback ? 'disabled title="System fallback category"' : ''}
          aria-label="Category name for ${escapeHtml(cat.name)}"
        />
        ${
          usageCount > 0
            ? `<span class="cat-usage-pill">${usageCount} tx</span>`
            : ''
        }
      </div>

      <div class="cat-row-actions">
        ${
          !isSystemFallback
            ? `<button
                 type="button"
                 class="btn btn--secondary btn--sm"
                 data-cat-save-name="${escapeHtml(cat.name)}"
                 title="Save renamed category"
               >Rename</button>
               <button
                 type="button"
                 class="icon-btn icon-btn--danger"
                 data-cat-delete="${escapeHtml(cat.name)}"
                 title="Delete category"
                 aria-label="Delete ${escapeHtml(cat.name)}"
               >✕</button>`
            : `<span class="badge badge--neutral">Default</span>`
        }
      </div>
    </div>
  `;
}

/**
 * Opens the interactive Category & Emoticon Customizer modal where users can add new
 * categories, select emoticons from a categorized dropdown, rename categories (cascading
 * across transactions, budgets, and keyword rules), or remove unused categories.
 */
export function openCategoryManagerModal(store: AppStore): void {
  const renderModalContent = (): void => {
    const state = store.getState();
    const usageCounts = new Map<string, number>();
    for (const tx of state.transactions) {
      const key = tx.category.toLowerCase();
      usageCounts.set(key, (usageCounts.get(key) ?? 0) + 1);
    }

    const expenseCats = state.categories.filter((c) => c.type === 'expense');
    const incomeCats = state.categories.filter((c) => c.type === 'income');

    openModal({
      title: 'Customize Categories & Emoticons',
      subtitle:
        'Choose emoticons from the dropdown, add custom categories, or rename existing ones. Changes sync across devices.',
      width: 'lg',
      bodyHtml: `
        <form id="cat-add-form" class="cat-add-form">
          <div class="field">
            <label class="field-label" for="new-cat-emoticon">Emoticon</label>
            <select id="new-cat-emoticon" name="emoticon" class="select">
              ${buildEmoticonSelectOptions('☕')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="new-cat-name">New Category Name</label>
            <input
              type="text"
              id="new-cat-name"
              name="name"
              class="input"
              placeholder="e.g., Coffee, Pets, Side Hustle"
              required
            />
          </div>
          <div class="field">
            <label class="field-label" for="new-cat-type">Type</label>
            <select id="new-cat-type" name="type" class="select">
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </select>
          </div>
          <button type="submit" class="btn btn--primary" id="btn-add-category">+ Add</button>
        </form>

        <div class="cat-manager-section">
          <h3 class="cat-manager-heading">Expense Categories (${expenseCats.length})</h3>
          <div class="cat-manager-list">
            ${expenseCats
              .map((c) => renderCategoryRow(c, usageCounts.get(c.name.toLowerCase()) ?? 0))
              .join('')}
          </div>
        </div>

        <div class="cat-manager-section">
          <h3 class="cat-manager-heading">Income Categories (${incomeCats.length})</h3>
          <div class="cat-manager-list">
            ${incomeCats
              .map((c) => renderCategoryRow(c, usageCounts.get(c.name.toLowerCase()) ?? 0))
              .join('')}
          </div>
        </div>

        <div class="modal-actions" style="justify-content:space-between;">
          <button type="button" class="btn btn--ghost btn--sm" id="btn-reset-categories">
            Restore Default Categories &amp; Emoticons
          </button>
          <button type="button" class="btn btn--primary btn--sm" data-modal-close="true">
            Done
          </button>
        </div>
      `,
      onMount: (dialog) => {
        // Add new custom category
        dialog.querySelector<HTMLFormElement>('#cat-add-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget as HTMLFormElement);
          const name = String(fd.get('name') ?? '').trim();
          const type = (String(fd.get('type') ?? 'expense') as TransactionType) || 'expense';
          const emoticon = String(fd.get('emoticon') ?? '🏷️');

          const res = store.addCategory(name, type, emoticon);
          if (!res.ok) {
            showToast(res.error ?? 'Could not add category.', 'warning');
            return;
          }
          showToast(`Added ${emoticon} ${name} (*^▽^*)`, 'success');
          renderModalContent();
        });

        // Instant emoticon dropdown update
        dialog.querySelectorAll<HTMLSelectElement>('[data-cat-emo]').forEach((select) => {
          select.addEventListener('change', () => {
            const catName = select.dataset.catEmo;
            if (!catName) return;
            store.updateCategoryEmoticon(catName, select.value);
            showToast(`Updated icon: ${select.value} ${catName}`, 'success', 2000);
          });
        });

        // Rename category (cascades to transactions, budgets, and keyword rules)
        dialog.querySelectorAll<HTMLButtonElement>('[data-cat-save-name]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const oldName = btn.dataset.catSaveName;
            if (!oldName) return;
            const row = btn.closest<HTMLElement>('[data-cat-row]');
            const input = row?.querySelector<HTMLInputElement>('[data-cat-rename-input]');
            const nextName = input?.value.trim() ?? '';
            if (!nextName || nextName === oldName) return;

            const res = store.renameCategory(oldName, nextName);
            if (!res.ok) {
              showToast(res.error ?? 'Rename failed.', 'warning');
              return;
            }
            showToast(`Renamed "${oldName}" → "${nextName}"`, 'success');
            renderModalContent();
          });
        });

        // Pressing Enter inside a rename input triggers rename
        dialog.querySelectorAll<HTMLInputElement>('[data-cat-rename-input]').forEach((input) => {
          input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              const row = input.closest<HTMLElement>('[data-cat-row]');
              row?.querySelector<HTMLButtonElement>('[data-cat-save-name]')?.click();
            }
          });
        });

        // Delete category
        dialog.querySelectorAll<HTMLButtonElement>('[data-cat-delete]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const catName = btn.dataset.catDelete;
            if (!catName) return;
            const res = store.deleteCategory(catName);
            if (!res.ok) {
              showToast(res.error ?? 'Could not delete category.', 'warning');
              return;
            }
            showToast(`Removed category "${catName}".`, 'info');
            renderModalContent();
          });
        });

        // Restore defaults
        dialog.querySelector('#btn-reset-categories')?.addEventListener('click', () => {
          store.resetDefaultCategories();
          showToast('Restored default categories & emoticons.', 'info');
          renderModalContent();
        });
      },
    });
  };

  renderModalContent();
}
