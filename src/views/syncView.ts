import type { AppStore } from '../state/store';
import {
  clearRuntimeFirebaseConfig,
  isValidFirebaseConfig,
  saveRuntimeFirebaseConfig,
  type FirebaseSyncEngine,
} from '../sync/firebaseSync';
import {
  decodeSyncCode,
  encodeSyncCode,
  exportJsonSnapshot,
  parseJsonSnapshot,
} from '../sync/localSync';
import type { AppState, FirebaseConfig } from '../types';
import { getTodayIso } from '../utils/date';
import { downloadTextFile, escapeHtml, openConfirmModal, showToast } from '../utils/dom';
import { openResetDataModal } from './resetModal';

let decodedPreview: AppState | null = null;

function statusBadgeMeta(status: string): { label: string; cls: string } {
  switch (status) {
    case 'synced':
      return { label: 'Cloud Synced (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', cls: 'badge--pine' };
    case 'connecting':
      return { label: 'Connecting...', cls: 'badge--ochre' };
    case 'offline_queued':
      return { label: 'Offline — Queued', cls: 'badge--ochre' };
    case 'signed_out':
      return { label: 'Firebase Ready (Signed Out)', cls: 'badge--indigo' };
    case 'error':
      return { label: 'Sync Error', cls: 'badge--vermilion' };
    default:
      return { label: 'Stage 1 Local-First', cls: 'badge--neutral' };
  }
}

export function renderSyncView(
  container: HTMLElement,
  store: AppStore,
  firebaseEngine: FirebaseSyncEngine
): void {
  const state = store.getState();
  const syncInfo = store.getUi().syncStatus;
  const activeCfg = firebaseEngine.getActiveConfig();
  const badge = statusBadgeMeta(syncInfo.status);

  const initials = (syncInfo.userDisplayName || syncInfo.userEmail || '墨')
    .slice(0, 1)
    .toUpperCase();

  const safePhotoUrl =
    syncInfo.userPhotoUrl && /^https?:\/\//i.test(syncInfo.userPhotoUrl)
      ? syncInfo.userPhotoUrl
      : null;

  container.innerHTML = `
    <div class="view-stack">
      <!-- Stage 2: Firebase Real-Time Cloud Sync -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Stage 2: Real-Time Computer ↔ Phone Sync (Firebase)</h2>
            <p class="card-subtitle">
              Google Sign-In + Cloud Firestore subcollections with offline IndexedDB queue &amp; strict per-user security rules
            </p>
          </div>
          <span class="badge ${badge.cls}">${escapeHtml(badge.label)}</span>
        </div>

        <div class="sync-status-card">
          <div class="sync-user-info">
            <div class="sync-avatar">
              ${
                safePhotoUrl
                  ? `<img src="${escapeHtml(safePhotoUrl)}" alt="" referrerpolicy="no-referrer" />`
                  : escapeHtml(initials)
              }
            </div>
            <div>
              <div style="font-weight:600;">
                ${
                  syncInfo.userEmail
                    ? escapeHtml(syncInfo.userDisplayName || syncInfo.userEmail)
                    : 'Not signed in to Firebase'
                }
              </div>
              <div class="card-subtitle">
                ${escapeHtml(syncInfo.message)}
                ${
                  syncInfo.userEmail && syncInfo.userDisplayName
                    ? ` • ${escapeHtml(syncInfo.userEmail)}`
                    : ''
                }
              </div>
            </div>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${
              syncInfo.status === 'unconfigured'
                ? `<span class="badge badge--neutral">Configure Firebase below</span>`
                : syncInfo.userEmail
                  ? `<button type="button" class="btn btn--secondary btn--sm" id="btn-fb-force-sync">Sync Now</button>
                     <button type="button" class="btn btn--ghost btn--sm" id="btn-fb-signout">Sign Out</button>`
                  : `<button type="button" class="btn btn--primary" id="btn-fb-signin">Sign in with Google</button>`
            }
          </div>
        </div>

        <details class="details-toggle" ${syncInfo.status === 'unconfigured' ? 'open' : ''}>
          <summary>
            ${
              activeCfg.source === 'env'
                ? 'Firebase configured via .env environment variables'
                : activeCfg.source === 'local'
                  ? `Firebase configured on this device (Project: ${escapeHtml(
                      activeCfg.config?.projectId ?? ''
                    )})`
                  : 'Configure Firebase Project (Paste Web App Config)'
            }
          </summary>

          <ol class="setup-steps">
            <li>Create a free Firebase project, enable <strong>Authentication → Google</strong>, and create a <strong>Cloud Firestore</strong> database.</li>
            <li>Deploy the included <code>firestore.rules</code> file so every record under <code>users/{uid}/**</code> is private to your account.</li>
            <li>Paste your Firebase Web App config below (or set <code>VITE_FIREBASE_*</code> in <code>.env.local</code>) on both computer and phone.</li>
          </ol>

          <form id="firebase-config-form" class="form-grid">
            <div class="field span-2">
              <label class="field-label" for="fb-json-paste">Quick Paste Firebase Config JSON (optional)</label>
              <textarea
                id="fb-json-paste"
                class="textarea code-textarea"
                style="min-height:70px;"
                placeholder='{"apiKey":"...","authDomain":"...","projectId":"...","storageBucket":"...","messagingSenderId":"...","appId":"..."}'
              ></textarea>
            </div>

            <div class="field">
              <label class="field-label" for="fb-apiKey">apiKey</label>
              <input id="fb-apiKey" name="apiKey" class="input" value="${escapeHtml(
                activeCfg.config?.apiKey ?? ''
              )}" placeholder="AIza..." />
            </div>
            <div class="field">
              <label class="field-label" for="fb-authDomain">authDomain</label>
              <input id="fb-authDomain" name="authDomain" class="input" value="${escapeHtml(
                activeCfg.config?.authDomain ?? ''
              )}" placeholder="your-app.firebaseapp.com" />
            </div>
            <div class="field">
              <label class="field-label" for="fb-projectId">projectId</label>
              <input id="fb-projectId" name="projectId" class="input" value="${escapeHtml(
                activeCfg.config?.projectId ?? ''
              )}" placeholder="your-project-id" />
            </div>
            <div class="field">
              <label class="field-label" for="fb-appId">appId</label>
              <input id="fb-appId" name="appId" class="input" value="${escapeHtml(
                activeCfg.config?.appId ?? ''
              )}" placeholder="1:123456:web:abcdef" />
            </div>
            <div class="field">
              <label class="field-label" for="fb-storageBucket">storageBucket (optional)</label>
              <input id="fb-storageBucket" name="storageBucket" class="input" value="${escapeHtml(
                activeCfg.config?.storageBucket ?? ''
              )}" />
            </div>
            <div class="field">
              <label class="field-label" for="fb-messagingSenderId">messagingSenderId (optional)</label>
              <input id="fb-messagingSenderId" name="messagingSenderId" class="input" value="${escapeHtml(
                activeCfg.config?.messagingSenderId ?? ''
              )}" />
            </div>

            <div class="span-2" style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="submit" class="btn btn--primary btn--sm">Save &amp; Connect Firebase</button>
              ${
                activeCfg.source === 'local'
                  ? `<button type="button" class="btn btn--ghost btn--sm tone-vermilion" id="btn-fb-clear-cfg">Disconnect Local Config</button>`
                  : ''
              }
            </div>
          </form>
        </details>
      </div>

      <!-- Stage 1: Instant Sync Code (AGB2:<base64>) -->
      <div class="two-col-even">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Stage 1: Instant Sync Code (AGB2)</h2>
              <p class="card-subtitle">
                Copy-pasteable token encoding transactions, budgets, Net Worth, keyword rules &amp; layout for AirDrop, Messages, or Notes
              </p>
            </div>
          </div>

          <div class="field">
            <label class="field-label" for="sync-code-output">Export This Device's Sync Code</label>
            <textarea
              id="sync-code-output"
              class="textarea code-textarea"
              readonly
              placeholder="Click Generate Sync Code below..."
            ></textarea>
          </div>
          <div class="csv-actions-row">
            <button type="button" class="btn btn--primary btn--sm" id="btn-generate-sync-code">
              Generate &amp; Copy Sync Code
            </button>
          </div>

          <div class="field" style="margin-top:16px;">
            <label class="field-label" for="sync-code-input">Import Sync Code From Another Device</label>
            <textarea
              id="sync-code-input"
              class="textarea code-textarea"
              placeholder="Paste AGB2:... token here"
            ></textarea>
          </div>
          <div class="csv-actions-row">
            <button type="button" class="btn btn--secondary btn--sm" id="btn-preview-sync-code">
              Decode &amp; Preview Token
            </button>
          </div>

          <div id="sync-code-preview-slot"></div>
        </div>

        <!-- Stage 1: JSON Snapshot & Local Data Controls -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Sync Snapshot (.json) &amp; Data Tools</h2>
              <p class="card-subtitle">
                Save or load a complete snapshot via iCloud Drive, Google Drive, or OneDrive
              </p>
            </div>
          </div>

          <div class="snapshot-tile" style="margin-bottom:14px;">
            <div class="snapshot-tile__label">Current Local Vault</div>
            <div class="snapshot-tile__sub" style="margin-top:6px;color:var(--sumi-dark);">
              <strong>${state.transactions.length}</strong> transactions •
              <strong>${state.netWorthAccounts.length}</strong> Net Worth accounts •
              <strong>${Object.keys(state.budgets).length}</strong> budget caps •
              <strong>${Object.keys(state.keywordRules).length}</strong> keyword rules
            </div>
          </div>

          <div class="csv-actions-row" style="margin-top:0;">
            <button type="button" class="btn btn--primary btn--sm" id="btn-export-json">
              Download .json Snapshot
            </button>
            <button
              type="button"
              class="btn btn--pine btn--sm"
              id="btn-sync-export-excel"
              ${state.transactions.length === 0 && state.netWorthAccounts.length === 0 ? 'disabled' : ''}
            >
              Export Excel Report (.xlsx)
            </button>
            <button type="button" class="btn btn--secondary btn--sm" id="btn-import-json-merge">
              Import .json (Merge)
            </button>
            <button type="button" class="btn btn--ghost btn--sm" id="btn-import-json-replace">
              Import .json (Replace)
            </button>
            <input type="file" id="json-file-input" accept=".json,application/json" class="sr-only" />
          </div>

          <hr style="border:none;border-top:1px solid var(--border-hairline);margin:20px 0;" />

          <h3 class="card-title" style="font-size:0.95rem;margin-bottom:6px;">Sample Data &amp; Clean Reset</h3>
          <p class="card-subtitle" style="margin-bottom:12px;">
            Load a sample dataset to explore charts, or refresh for a new year (e.g., 2027) while keeping your custom keyword rules &amp; categories.
          </p>
          <div class="csv-actions-row" style="margin-top:0;">
            <button type="button" class="btn btn--secondary btn--sm" id="btn-sync-load-sample">
              Load Sample Data
            </button>
            <button type="button" class="btn btn--ghost btn--sm tone-vermilion" id="btn-sync-clear-all">
              Clear &amp; Reset Data…
            </button>
          </div>

          <hr style="border:none;border-top:1px solid var(--border-hairline);margin:20px 0;" />

          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div>
              <strong style="font-size:0.86rem;">App Build v2.10 (PWA)</strong>
              <p class="card-subtitle">Force-refresh offline cache on iPhone/Android without losing your data</p>
            </div>
            <button type="button" class="btn btn--secondary btn--sm" id="btn-force-pwa-refresh">
              Refresh App Version
            </button>
          </div>
        </div>
      </div>
    </div>
  `;

  // ---- Wire Firebase Stage 2 Controls ----
  container.querySelector('#btn-fb-signin')?.addEventListener('click', async () => {
    try {
      await firebaseEngine.signInWithGoogle();
      showToast('Signed in & syncing with Firestore (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Google Sign-In failed.', 'danger');
    }
  });

  container.querySelector('#btn-fb-signout')?.addEventListener('click', async () => {
    await firebaseEngine.signOutUser();
    showToast('Signed out of cloud sync.', 'info');
  });

  container.querySelector('#btn-fb-force-sync')?.addEventListener('click', async () => {
    try {
      await firebaseEngine.reconcileWithCloud();
      showToast('Merged & synced with cloud ledger (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cloud sync failed.', 'danger');
    }
  });

  // Auto-populate individual fields when pasting raw Firebase JSON or JS snippet
  container.querySelector<HTMLTextAreaElement>('#fb-json-paste')?.addEventListener('input', (e) => {
    const raw = (e.target as HTMLTextAreaElement).value.trim();
    if (!raw) return;
    try {
      const braceStart = raw.indexOf('{');
      const braceEnd = raw.lastIndexOf('}');
      const slice = braceStart !== -1 && braceEnd > braceStart ? raw.slice(braceStart, braceEnd + 1) : raw;
      const jsonNormalized = slice
        .replace(/\/\/[^\n]*/g, '')
        .replace(/'([^']*)'/g, '"$1"')
        .replace(/,\s*}/g, '}')
        .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":');
      const parsed = JSON.parse(jsonNormalized) as Partial<FirebaseConfig>;
      const fields: (keyof FirebaseConfig)[] = [
        'apiKey',
        'authDomain',
        'projectId',
        'storageBucket',
        'messagingSenderId',
        'appId',
      ];
      for (const f of fields) {
        const input = container.querySelector<HTMLInputElement>(`#fb-${f}`);
        if (input && typeof parsed[f] === 'string') {
          input.value = parsed[f]!;
        }
      }
    } catch {
      // Wait until paste is complete
    }
  });

  container
    .querySelector<HTMLFormElement>('#firebase-config-form')
    ?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const cfg: FirebaseConfig = {
        apiKey: String(fd.get('apiKey') ?? '').trim(),
        authDomain: String(fd.get('authDomain') ?? '').trim(),
        projectId: String(fd.get('projectId') ?? '').trim(),
        storageBucket: String(fd.get('storageBucket') ?? '').trim(),
        messagingSenderId: String(fd.get('messagingSenderId') ?? '').trim(),
        appId: String(fd.get('appId') ?? '').trim(),
      };
      if (!isValidFirebaseConfig(cfg)) {
        showToast('Please provide at least apiKey, authDomain, projectId, and appId.', 'warning');
        return;
      }
      saveRuntimeFirebaseConfig(cfg);
      await firebaseEngine.initialize();
      showToast('Firebase configuration saved. Click "Sign in with Google" to connect!', 'success');
    });

  container.querySelector('#btn-fb-clear-cfg')?.addEventListener('click', async () => {
    await firebaseEngine.signOutUser();
    clearRuntimeFirebaseConfig();
    await firebaseEngine.initialize();
    showToast('Disconnected local Firebase config.', 'info');
  });

  // ---- Wire Stage 1 Sync Code ----
  const syncOutput = container.querySelector<HTMLTextAreaElement>('#sync-code-output');
  const syncInput = container.querySelector<HTMLTextAreaElement>('#sync-code-input');
  const previewSlot = container.querySelector<HTMLElement>('#sync-code-preview-slot');

  const renderDecodedPreview = (): void => {
    if (!previewSlot) return;
    if (!decodedPreview) {
      previewSlot.innerHTML = '';
      return;
    }
    const inc = decodedPreview;
    previewSlot.innerHTML = `
      <div class="csv-preview-box">
        <div>
          <strong>Valid AGB2 Sync Token Ready</strong>
          <p class="card-subtitle">
            ${inc.transactions.length} transactions • ${inc.netWorthAccounts.length} accounts •
            ${Object.keys(inc.budgets).length} budgets • ${Object.keys(inc.keywordRules).length} rules
          </p>
        </div>
        <div class="csv-actions-row" style="margin-top:0;">
          <button type="button" class="btn btn--pine btn--sm" id="btn-apply-sync-merge">Merge (Deduplicated)</button>
          <button type="button" class="btn btn--vermilion btn--sm" id="btn-apply-sync-replace">Replace Device State</button>
        </div>
      </div>
    `;

    previewSlot.querySelector('#btn-apply-sync-merge')?.addEventListener('click', () => {
      if (!decodedPreview) return;
      const res = store.applySyncState(decodedPreview, 'merge');
      decodedPreview = null;
      showToast(
        `Merged +${res.addedTransactions} tx (${res.skippedDuplicates} duplicates skipped) (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`,
        'success'
      );
    });

    previewSlot.querySelector('#btn-apply-sync-replace')?.addEventListener('click', () => {
      if (!decodedPreview) return;
      const incoming = decodedPreview;
      openConfirmModal({
        title: 'Replace Local State With Sync Code',
        message: `Replace all local data with ${incoming.transactions.length} transactions and ${incoming.netWorthAccounts.length} Net Worth accounts from this sync token?`,
        confirmLabel: 'Replace All',
        danger: true,
        onConfirm: () => {
          store.applySyncState(incoming, 'replace');
          decodedPreview = null;
          showToast('Device synchronized via AGB2 token (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
        },
      });
    });
  };

  renderDecodedPreview();

  container.querySelector('#btn-generate-sync-code')?.addEventListener('click', async () => {
    const token = encodeSyncCode(store.getState());
    if (syncOutput) syncOutput.value = token;
    try {
      await navigator.clipboard.writeText(token);
      showToast('AGB2 Sync Code generated & copied to clipboard (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
    } catch {
      showToast('AGB2 Sync Code generated — copy it from the box above.', 'info');
    }
  });

  container.querySelector('#btn-preview-sync-code')?.addEventListener('click', () => {
    const raw = syncInput?.value ?? '';
    try {
      decodedPreview = decodeSyncCode(raw);
      renderDecodedPreview();
      showToast('Sync Code decoded — choose Merge or Replace below.', 'info');
    } catch (err) {
      decodedPreview = null;
      renderDecodedPreview();
      showToast(err instanceof Error ? err.message : 'Invalid sync code.', 'danger');
    }
  });

  // ---- Wire JSON Snapshot & Data Tools ----
  container.querySelector('#btn-export-json')?.addEventListener('click', () => {
    const json = exportJsonSnapshot(store.getState());
    downloadTextFile(`antigravity-budget-${getTodayIso()}.json`, json, 'application/json');
    showToast('Downloaded .json sync snapshot (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
  });

  let pendingJsonMode: 'merge' | 'replace' = 'merge';
  const jsonInput = container.querySelector<HTMLInputElement>('#json-file-input');

  container.querySelector('#btn-import-json-merge')?.addEventListener('click', () => {
    pendingJsonMode = 'merge';
    jsonInput?.click();
  });

  container.querySelector('#btn-import-json-replace')?.addEventListener('click', () => {
    pendingJsonMode = 'replace';
    jsonInput?.click();
  });

  jsonInput?.addEventListener('change', () => {
    const file = jsonInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const incoming = parseJsonSnapshot(String(reader.result ?? ''));
        if (pendingJsonMode === 'replace') {
          openConfirmModal({
            title: 'Replace Data With JSON Snapshot',
            message: `Replace all current data with "${file.name}" (${incoming.transactions.length} transactions, ${incoming.netWorthAccounts.length} accounts)?`,
            confirmLabel: 'Replace Data',
            danger: true,
            onConfirm: () => {
              store.applySyncState(incoming, 'replace');
              showToast('Snapshot restored cleanly (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
            },
          });
        } else {
          const res = store.applySyncState(incoming, 'merge');
          showToast(
            `Snapshot merged (+${res.addedTransactions} tx, ${res.skippedDuplicates} duplicates skipped) (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧`,
            'success'
          );
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to parse JSON snapshot.', 'danger');
      }
    };
    reader.readAsText(file);
    jsonInput.value = '';
  });

  container.querySelector('#btn-sync-load-sample')?.addEventListener('click', () => {
    const hasData =
      store.getState().transactions.length > 0 || store.getState().netWorthAccounts.length > 0;
    if (!hasData) {
      store.loadSampleData();
      showToast('Sample dataset loaded (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
      return;
    }
    openConfirmModal({
      title: 'Load Sample Data',
      message: 'This will replace your current ledger, budgets, and accounts with the realistic Sumi-e sample dataset. Continue?',
      confirmLabel: 'Load Sample Data',
      onConfirm: () => {
        store.loadSampleData();
        showToast('Sample dataset loaded (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'success');
      },
    });
  });

  container.querySelector<HTMLButtonElement>('#btn-sync-export-excel')?.addEventListener(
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

  container.querySelector('#btn-sync-clear-all')?.addEventListener('click', () => {
    openResetDataModal(store);
  });

  container.querySelector('#btn-force-pwa-refresh')?.addEventListener('click', async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      window.location.reload();
    } catch {
      window.location.reload();
    }
  });
}
