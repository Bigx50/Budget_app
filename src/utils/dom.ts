export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

/**
 * Escapes HTML special characters to prevent XSS when building template strings.
 */
export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Generates a compact, collision-resistant unique identifier.
 */
export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Displays a Sumi-e toast notification in the bottom-right / top-center stack.
 */
export function showToast(message: string, tone: ToastTone = 'info', durationMs = 3600): void {
  const root = document.getElementById('toast-root');
  if (!root) return;

  const toast = document.createElement('div');
  toast.className = `toast toast--${tone}`;
  toast.setAttribute('role', 'status');
  toast.innerHTML = `
    <span class="toast__dot" aria-hidden="true"></span>
    <span class="toast__text">${escapeHtml(message)}</span>
  `;

  root.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('is-visible'));

  window.setTimeout(() => {
    toast.classList.remove('is-visible');
    window.setTimeout(() => toast.remove(), 220);
  }, durationMs);
}

let activeModalCleanup: (() => void) | null = null;
let previouslyFocusedEl: HTMLElement | null = null;

/**
 * Closes any currently open in-page modal and restores keyboard focus.
 */
export function closeModal(): void {
  const root = document.getElementById('modal-root');
  if (root) {
    root.innerHTML = '';
    root.classList.remove('is-open');
    root.setAttribute('aria-hidden', 'true');
  }
  if (activeModalCleanup) {
    activeModalCleanup();
    activeModalCleanup = null;
  }
  if (previouslyFocusedEl && document.contains(previouslyFocusedEl)) {
    previouslyFocusedEl.focus();
  }
  previouslyFocusedEl = null;
}

/**
 * Opens an accessible in-page Sumi-e modal dialog with Escape & backdrop close support.
 */
export function openModal(options: {
  title: string;
  subtitle?: string;
  bodyHtml: string;
  width?: 'sm' | 'md' | 'lg';
  onMount?: (dialogEl: HTMLElement) => void;
}): void {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  closeModal();
  previouslyFocusedEl = opener;
  const root = document.getElementById('modal-root');
  if (!root) return;

  const widthClass = options.width ? `modal-dialog--${options.width}` : 'modal-dialog--md';

  root.innerHTML = `
    <div class="modal-backdrop" data-modal-close="true"></div>
    <div class="modal-dialog ${widthClass}" role="dialog" aria-modal="true" aria-labelledby="modal-title-heading">
      <div class="modal-header">
        <div>
          <h2 id="modal-title-heading" class="modal-title">${escapeHtml(options.title)}</h2>
          ${options.subtitle ? `<p class="modal-subtitle">${escapeHtml(options.subtitle)}</p>` : ''}
        </div>
        <button type="button" class="icon-btn" data-modal-close="true" aria-label="Close dialog">&times;</button>
      </div>
      <div class="modal-body">${options.bodyHtml}</div>
    </div>
  `;

  root.classList.add('is-open');
  root.setAttribute('aria-hidden', 'false');

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') closeModal();
  };
  const onClick = (e: Event): void => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-modal-close="true"]')) {
      closeModal();
    }
  };

  window.addEventListener('keydown', onKeyDown);
  root.addEventListener('click', onClick);
  activeModalCleanup = () => {
    window.removeEventListener('keydown', onKeyDown);
    root.removeEventListener('click', onClick);
  };

  const dialog = root.querySelector<HTMLElement>('.modal-dialog');
  if (dialog && options.onMount) {
    options.onMount(dialog);
  }
}

/**
 * In-page Sumi-e confirmation dialog replacing native window.confirm.
 * Focuses Cancel by default when danger=true to prevent accidental Enter confirmations.
 */
export function openConfirmModal(options: {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
}): void {
  openModal({
    title: options.title,
    width: 'sm',
    bodyHtml: `
      <p class="confirm-copy">${escapeHtml(options.message)}</p>
      <div class="modal-actions">
        <button type="button" class="btn btn--ghost" id="confirm-modal-cancel" data-modal-close="true">
          ${escapeHtml(options.cancelLabel ?? 'Cancel')}
        </button>
        <button type="button" class="btn ${options.danger ? 'btn--danger' : 'btn--primary'}" id="confirm-modal-ok">
          ${escapeHtml(options.confirmLabel ?? 'Confirm')}
        </button>
      </div>
    `,
    onMount: (dialog) => {
      const okBtn = dialog.querySelector<HTMLButtonElement>('#confirm-modal-ok');
      const cancelBtn = dialog.querySelector<HTMLButtonElement>('#confirm-modal-cancel');
      (options.danger ? cancelBtn : okBtn)?.focus();
      okBtn?.addEventListener('click', () => {
        closeModal();
        options.onConfirm();
      });
    },
  });
}

/**
 * Triggers a browser file download from string content.
 */
export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  downloadBlobFile(filename, blob);
}

/**
 * Triggers a browser file download from a binary Blob (e.g., .xlsx workbooks).
 */
export function downloadBlobFile(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
