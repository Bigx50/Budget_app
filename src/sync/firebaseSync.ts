import { deleteApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  initializeFirestore,
  onSnapshot,
  persistentLocalCache,
  persistentMultipleTabManager,
  setDoc,
  writeBatch,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  normalizeCategories,
  normalizeDashboardLayout,
  sanitizeAppState,
} from '../state/storage';
import type {
  AppState,
  FirebaseConfig,
  NetWorthAccount,
  SyncStatusInfo,
  Transaction,
} from '../types';
import { roundMoney } from '../utils/currency';
import { mergeAppStates } from './localSync';

const FIREBASE_CONFIG_STORAGE_KEY = 'antigravity_firebase_config';

export interface FirebaseSyncCallbacks {
  getLocalState: () => AppState;
  applyRemoteState: (next: AppState) => void;
  onStatusChange: (status: SyncStatusInfo) => void;
}

export function isValidFirebaseConfig(cfg: Partial<FirebaseConfig> | null): cfg is FirebaseConfig {
  if (!cfg) return false;
  return Boolean(
    cfg.apiKey?.trim() &&
      cfg.authDomain?.trim() &&
      cfg.projectId?.trim() &&
      cfg.appId?.trim()
  );
}

/**
 * Resolves Firebase configuration from Vite build-time env vars or runtime localStorage config.
 */
export function resolveFirebaseConfig(): {
  config: FirebaseConfig | null;
  source: 'env' | 'local' | 'none';
} {
  const envCfg: Partial<FirebaseConfig> = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY ?? '',
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? '',
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? '',
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ?? '',
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
    appId: import.meta.env.VITE_FIREBASE_APP_ID ?? '',
  };

  if (isValidFirebaseConfig(envCfg)) {
    return {
      config: {
        apiKey: envCfg.apiKey.trim(),
        authDomain: envCfg.authDomain.trim(),
        projectId: envCfg.projectId.trim(),
        storageBucket: (envCfg.storageBucket ?? '').trim(),
        messagingSenderId: (envCfg.messagingSenderId ?? '').trim(),
        appId: envCfg.appId.trim(),
      },
      source: 'env',
    };
  }

  try {
    const raw = window.localStorage.getItem(FIREBASE_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FirebaseConfig>;
      if (isValidFirebaseConfig(parsed)) {
        return {
          config: {
            apiKey: parsed.apiKey.trim(),
            authDomain: parsed.authDomain.trim(),
            projectId: parsed.projectId.trim(),
            storageBucket: (parsed.storageBucket ?? '').trim(),
            messagingSenderId: (parsed.messagingSenderId ?? '').trim(),
            appId: parsed.appId.trim(),
          },
          source: 'local',
        };
      }
    }
  } catch {
    // Ignore malformed stored config
  }

  return { config: null, source: 'none' };
}

export function saveRuntimeFirebaseConfig(config: FirebaseConfig): void {
  window.localStorage.setItem(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(config));
}

export function clearRuntimeFirebaseConfig(): void {
  window.localStorage.removeItem(FIREBASE_CONFIG_STORAGE_KEY);
}

/**
 * Stage 2 Cloud Sync Engine powered by Firebase Auth (Google) + Cloud Firestore Realtime Subcollections
 * with offline IndexedDB persistence, safe snapshot hydration barriers, and tombstone deletions.
 */
export class FirebaseSyncEngine {
  private app: FirebaseApp | null = null;
  private auth: Auth | null = null;
  private db: Firestore | null = null;
  private currentUser: User | null = null;
  private unsubscribers: Unsubscribe[] = [];
  private authUnsub: Unsubscribe | null = null;
  private callbacks: FirebaseSyncCallbacks;
  private statusInfo: SyncStatusInfo = {
    status: 'unconfigured',
    userEmail: null,
    userDisplayName: null,
    userPhotoUrl: null,
    lastSyncedAt: null,
    message: 'Local-first mode active. Connect Firebase anytime for real-time phone sync.',
    configSource: 'none',
  };

  private remoteTransactions = new Map<string, Transaction>();
  private remoteAccounts = new Map<string, NetWorthAccount>();
  private remoteMeta: {
    budgets: Record<string, number>;
    keywordRules: Record<string, string>;
    dashboardLayout: AppState['dashboardLayout'];
    categories: AppState['categories'];
    deletedIds: Record<string, string>;
    lastUpdated: string;
  } | null = null;
  private txReady = false;
  private accReady = false;
  private metaReady = false;
  private isApplyingRemote = false;
  private isPushingFullState = false;

  constructor(callbacks: FirebaseSyncCallbacks) {
    this.callbacks = callbacks;
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.refreshConnectivityStatus());
      window.addEventListener('offline', () => this.refreshConnectivityStatus());
    }
  }

  public getStatus(): SyncStatusInfo {
    return { ...this.statusInfo };
  }

  public getActiveConfig(): { config: FirebaseConfig | null; source: 'env' | 'local' | 'none' } {
    return resolveFirebaseConfig();
  }

  private emitStatus(patch: Partial<SyncStatusInfo>): void {
    this.statusInfo = { ...this.statusInfo, ...patch };
    this.callbacks.onStatusChange(this.getStatus());
  }

  private resetRemoteCache(): void {
    this.remoteTransactions.clear();
    this.remoteAccounts.clear();
    this.remoteMeta = null;
    this.txReady = false;
    this.accReady = false;
    this.metaReady = false;
  }

  private refreshConnectivityStatus(): void {
    if (!this.currentUser) return;
    if (!navigator.onLine) {
      this.emitStatus({
        status: 'offline_queued',
        message: 'Offline — edits saved locally and queued for Firestore sync.',
      });
    } else if (this.statusInfo.status === 'offline_queued') {
      this.emitStatus({
        status: 'synced',
        lastSyncedAt: new Date().toISOString(),
        message: 'Back online & synced (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧',
      });
    }
  }

  public async initialize(): Promise<void> {
    this.teardownListeners();
    this.resetRemoteCache();
    if (this.authUnsub) {
      this.authUnsub();
      this.authUnsub = null;
    }

    const { config, source } = resolveFirebaseConfig();
    if (!config) {
      this.emitStatus({
        status: 'unconfigured',
        userEmail: null,
        userDisplayName: null,
        userPhotoUrl: null,
        configSource: 'none',
        message: 'Local-first mode active. Add your Firebase config to enable cloud sync.',
      });
      return;
    }

    try {
      const existing = getApps().find((a) => a.name === 'antigravity-budget');
      if (existing) {
        await deleteApp(existing);
      }

      this.app = initializeApp(config, 'antigravity-budget');
      this.auth = getAuth(this.app);

      try {
        this.db = initializeFirestore(this.app, {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        });
      } catch {
        this.db = initializeFirestore(this.app, {});
      }

      this.emitStatus({
        status: 'signed_out',
        configSource: source,
        message: 'Firebase ready — sign in with Google to link desktop & phone.',
      });

      getRedirectResult(this.auth).catch(() => {
        // Handled cleanly via onAuthStateChanged
      });

      this.authUnsub = onAuthStateChanged(this.auth, (user) => {
        this.handleAuthState(user).catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : 'Cloud sync error';
          this.emitStatus({ status: 'error', message: msg });
        });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize Firebase';
      this.emitStatus({
        status: 'error',
        configSource: source,
        message: msg,
      });
    }
  }

  public async signInWithGoogle(): Promise<void> {
    if (!this.auth) {
      throw new Error('Firebase is not configured yet.');
    }
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    this.emitStatus({
      status: 'connecting',
      message: 'Connecting Google account...',
    });

    try {
      await signInWithPopup(this.auth, provider);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        await signInWithRedirect(this.auth, provider);
        return;
      }
      this.emitStatus({
        status: 'signed_out',
        message: err instanceof Error ? err.message : 'Sign-in cancelled.',
      });
      throw err;
    }
  }

  public async signOutUser(): Promise<void> {
    this.teardownListeners();
    this.resetRemoteCache();
    if (this.auth) {
      await signOut(this.auth);
    }
    this.currentUser = null;
    this.emitStatus({
      status: 'signed_out',
      userEmail: null,
      userDisplayName: null,
      userPhotoUrl: null,
      message: 'Signed out. Your local data remains safely stored on this device.',
    });
  }

  private teardownListeners(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
  }

  private async handleAuthState(user: User | null): Promise<void> {
    this.teardownListeners();
    this.resetRemoteCache();
    this.currentUser = user;

    if (!user || !this.db) {
      this.emitStatus({
        status: 'signed_out',
        userEmail: null,
        userDisplayName: null,
        userPhotoUrl: null,
        message: 'Firebase ready — sign in with Google to sync computer & cell phone.',
      });
      return;
    }

    this.emitStatus({
      status: 'connecting',
      userEmail: user.email,
      userDisplayName: user.displayName,
      userPhotoUrl: user.photoURL,
      message: 'Reconciling local and cloud ledgers...',
    });

    await this.reconcileWithCloud();
    this.startRealtimeListeners(user.uid);
  }

  /**
   * Non-destructively pulls Firestore state, merges with the freshest local state honoring
   * deletedIds tombstones, applies locally, and pushes the reconciled delta back to Firestore.
   */
  public async reconcileWithCloud(): Promise<void> {
    if (!this.db || !this.currentUser) return;
    const uid = this.currentUser.uid;

    const [txSnap, accSnap, metaSnap] = await Promise.all([
      getDocs(collection(this.db, 'users', uid, 'transactions')),
      getDocs(collection(this.db, 'users', uid, 'netWorthAccounts')),
      getDoc(doc(this.db, 'users', uid, 'meta', 'config')),
    ]);

    // Read local state AFTER awaiting cloud reads so concurrent local edits aren't overwritten
    const localState = this.callbacks.getLocalState();

    const cloudTransactions: Transaction[] = txSnap.docs.map((d) => ({
      ...(d.data() as Transaction),
      id: d.id,
    }));
    const cloudAccounts: NetWorthAccount[] = accSnap.docs.map((d) => ({
      ...(d.data() as NetWorthAccount),
      id: d.id,
    }));
    const cloudMeta = metaSnap.exists()
      ? (metaSnap.data() as Record<string, unknown>)
      : null;

    const hasCloudData =
      cloudTransactions.length > 0 || cloudAccounts.length > 0 || cloudMeta !== null;

    if (!hasCloudData) {
      await this.pushFullState(localState);
      return;
    }

    const cloudState = sanitizeAppState({
      version: 2,
      lastUpdated:
        typeof cloudMeta?.lastUpdated === 'string'
          ? cloudMeta.lastUpdated
          : new Date(0).toISOString(),
      transactions: cloudTransactions,
      netWorthAccounts: cloudAccounts,
      budgets: cloudMeta?.budgets ?? {},
      keywordRules: cloudMeta?.keywordRules ?? localState.keywordRules,
      dashboardLayout: cloudMeta?.dashboardLayout ?? localState.dashboardLayout,
      categories: cloudMeta?.categories ?? localState.categories,
      deletedIds: cloudMeta?.deletedIds ?? {},
    });

    const { merged, addedTransactions, updatedTransactions, mergedAccounts, mergedRules } =
      mergeAppStates(localState, cloudState);

    this.isApplyingRemote = true;
    try {
      this.callbacks.applyRemoteState(merged);
    } finally {
      this.isApplyingRemote = false;
    }

    // Only write back to Firestore if local had new/updated/deleted entries missing from cloud
    const cloudTxIds = new Set(cloudState.transactions.map((t) => t.id));
    const cloudAccIds = new Set(cloudState.netWorthAccounts.map((a) => a.id));
    const localHasDelta =
      merged.transactions.length !== cloudState.transactions.length ||
      merged.netWorthAccounts.length !== cloudState.netWorthAccounts.length ||
      merged.transactions.some((t) => !cloudTxIds.has(t.id)) ||
      merged.netWorthAccounts.some((a) => !cloudAccIds.has(a.id)) ||
      addedTransactions > 0 ||
      updatedTransactions > 0 ||
      mergedAccounts > 0 ||
      mergedRules > 0 ||
      JSON.stringify(merged.budgets) !== JSON.stringify(cloudState.budgets) ||
      JSON.stringify(merged.dashboardLayout) !== JSON.stringify(cloudState.dashboardLayout) ||
      JSON.stringify(merged.categories) !== JSON.stringify(cloudState.categories) ||
      JSON.stringify(merged.deletedIds ?? {}) !== JSON.stringify(cloudState.deletedIds ?? {});

    if (localHasDelta) {
      await this.pushFullState(merged);
    } else {
      this.touchSyncTimestamp();
    }
  }

  private startRealtimeListeners(uid: string): void {
    if (!this.db) return;
    this.resetRemoteCache();

    const emitAssembled = (): void => {
      // Barrier: never overwrite local ledger before all 3 initial collection snapshots have delivered
      // or while a multi-batch local write/reset is committing to Firestore
      if (!this.txReady || !this.accReady || !this.metaReady || this.isPushingFullState) return;

      const fallback = this.callbacks.getLocalState();
      const meta = this.remoteMeta ?? {
        budgets: fallback.budgets,
        keywordRules: fallback.keywordRules,
        dashboardLayout: fallback.dashboardLayout,
        categories: fallback.categories,
        deletedIds: fallback.deletedIds ?? {},
        lastUpdated: fallback.lastUpdated,
      };

      const assembled = sanitizeAppState({
        version: 2,
        lastUpdated: meta.lastUpdated,
        transactions: Array.from(this.remoteTransactions.values()),
        netWorthAccounts: Array.from(this.remoteAccounts.values()),
        budgets: meta.budgets,
        keywordRules: meta.keywordRules,
        dashboardLayout: meta.dashboardLayout,
        categories: meta.categories,
        deletedIds: meta.deletedIds,
      });

      this.isApplyingRemote = true;
      try {
        this.callbacks.applyRemoteState(assembled);
      } finally {
        this.isApplyingRemote = false;
      }

      this.emitStatus({
        status: navigator.onLine ? 'synced' : 'offline_queued',
        lastSyncedAt: new Date().toISOString(),
        message: navigator.onLine
          ? 'Real-time cloud sync active (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧'
          : 'Offline — changes queued locally.',
      });
    };

    const unsubTx = onSnapshot(
      collection(this.db, 'users', uid, 'transactions'),
      (snap) => {
        this.remoteTransactions.clear();
        snap.forEach((docSnap) => {
          const data = docSnap.data() as Transaction;
          this.remoteTransactions.set(docSnap.id, {
            ...data,
            id: docSnap.id,
            amount: roundMoney(Math.abs(Number(data.amount ?? 0))),
          });
        });
        this.txReady = true;
        if (!snap.metadata.hasPendingWrites) {
          emitAssembled();
        }
      },
      (err) => this.emitStatus({ status: 'error', message: err.message })
    );

    const unsubAcc = onSnapshot(
      collection(this.db, 'users', uid, 'netWorthAccounts'),
      (snap) => {
        this.remoteAccounts.clear();
        snap.forEach((docSnap) => {
          const data = docSnap.data() as NetWorthAccount;
          this.remoteAccounts.set(docSnap.id, {
            ...data,
            id: docSnap.id,
            balance: roundMoney(Math.max(0, Number(data.balance ?? 0))),
            limit: roundMoney(Math.max(0, Number(data.limit ?? 0))),
          });
        });
        this.accReady = true;
        if (!snap.metadata.hasPendingWrites) {
          emitAssembled();
        }
      },
      (err) => this.emitStatus({ status: 'error', message: err.message })
    );

    const unsubMeta = onSnapshot(
      doc(this.db, 'users', uid, 'meta', 'config'),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data() as Record<string, unknown>;
          this.remoteMeta = {
            budgets: (data.budgets as Record<string, number>) ?? {},
            keywordRules: (data.keywordRules as Record<string, string>) ?? {},
            dashboardLayout: normalizeDashboardLayout(data.dashboardLayout),
            categories: normalizeCategories(data.categories),
            deletedIds: (data.deletedIds as Record<string, string>) ?? {},
            lastUpdated:
              typeof data.lastUpdated === 'string'
                ? data.lastUpdated
                : new Date().toISOString(),
          };
        } else {
          this.remoteMeta = null;
        }
        this.metaReady = true;
        if (!docSnap.metadata.hasPendingWrites) {
          emitAssembled();
        }
      },
      (err) => this.emitStatus({ status: 'error', message: err.message })
    );

    this.unsubscribers.push(unsubTx, unsubAcc, unsubMeta);
  }

  public isSignedIn(): boolean {
    return Boolean(this.currentUser && this.db);
  }

  public async upsertTransaction(tx: Transaction): Promise<void> {
    if (this.isApplyingRemote || !this.currentUser || !this.db) return;
    await setDoc(doc(this.db, 'users', this.currentUser.uid, 'transactions', tx.id), tx, {
      merge: true,
    });
    this.touchSyncTimestamp();
  }

  /**
   * Efficiently upserts only modified transactions in chunked 400-doc Firestore batches
   * (used by Apply Adaptive Keyword Rules and Bulk Deposit Reclassification).
   */
  public async upsertTransactionsBatch(txs: readonly Transaction[]): Promise<void> {
    if (this.isApplyingRemote || !this.currentUser || !this.db || txs.length === 0) return;
    const uid = this.currentUser.uid;
    this.isPushingFullState = true;
    try {
      let batch = writeBatch(this.db);
      let opCount = 0;

      const flushIfNeeded = async (force = false): Promise<void> => {
        if ((opCount >= 400 || force) && opCount > 0 && this.db) {
          await batch.commit();
          batch = writeBatch(this.db);
          opCount = 0;
        }
      };

      for (const tx of txs) {
        batch.set(doc(this.db, 'users', uid, 'transactions', tx.id), tx, { merge: true });
        opCount += 1;
        await flushIfNeeded();
      }

      await flushIfNeeded(true);
      this.touchSyncTimestamp();
    } finally {
      this.isPushingFullState = false;
    }
  }

  public async deleteTransaction(id: string): Promise<void> {
    if (this.isApplyingRemote || !this.currentUser || !this.db) return;
    await deleteDoc(doc(this.db, 'users', this.currentUser.uid, 'transactions', id));
    await this.pushConfig(this.callbacks.getLocalState());
    this.touchSyncTimestamp();
  }

  public async upsertAccount(account: NetWorthAccount): Promise<void> {
    if (this.isApplyingRemote || !this.currentUser || !this.db) return;
    await setDoc(
      doc(this.db, 'users', this.currentUser.uid, 'netWorthAccounts', account.id),
      account,
      { merge: true }
    );
    this.touchSyncTimestamp();
  }

  public async deleteAccount(id: string): Promise<void> {
    if (this.isApplyingRemote || !this.currentUser || !this.db) return;
    await deleteDoc(doc(this.db, 'users', this.currentUser.uid, 'netWorthAccounts', id));
    await this.pushConfig(this.callbacks.getLocalState());
    this.touchSyncTimestamp();
  }

  public async pushConfig(state: AppState): Promise<void> {
    if (this.isApplyingRemote || !this.currentUser || !this.db) return;
    await setDoc(
      doc(this.db, 'users', this.currentUser.uid, 'meta', 'config'),
      {
        version: 2,
        budgets: state.budgets,
        keywordRules: state.keywordRules,
        dashboardLayout: state.dashboardLayout,
        categories: state.categories,
        deletedIds: state.deletedIds ?? {},
        lastUpdated: state.lastUpdated,
      },
      { merge: true }
    );
    this.touchSyncTimestamp();
  }

  /**
   * Synchronizes a complete AppState snapshot (used on CSV Replace, Sample Load, Reset, or Reconcile).
   */
  public async pushFullState(state: AppState): Promise<void> {
    if (this.isApplyingRemote || !this.currentUser || !this.db) return;
    const uid = this.currentUser.uid;
    this.isPushingFullState = true;
    try {
      const [existingTx, existingAcc] = await Promise.all([
        getDocs(collection(this.db, 'users', uid, 'transactions')),
        getDocs(collection(this.db, 'users', uid, 'netWorthAccounts')),
      ]);

      const keepTxIds = new Set(state.transactions.map((t) => t.id));
      const keepAccIds = new Set(state.netWorthAccounts.map((a) => a.id));

      let batch = writeBatch(this.db);
      let opCount = 0;

      const flushIfNeeded = async (force = false): Promise<void> => {
        if ((opCount >= 400 || force) && opCount > 0 && this.db) {
          await batch.commit();
          batch = writeBatch(this.db);
          opCount = 0;
        }
      };

      for (const d of existingTx.docs) {
        if (!keepTxIds.has(d.id)) {
          batch.delete(d.ref);
          opCount += 1;
          await flushIfNeeded();
        }
      }
      for (const d of existingAcc.docs) {
        if (!keepAccIds.has(d.id)) {
          batch.delete(d.ref);
          opCount += 1;
          await flushIfNeeded();
        }
      }

      for (const tx of state.transactions) {
        batch.set(doc(this.db, 'users', uid, 'transactions', tx.id), tx);
        opCount += 1;
        await flushIfNeeded();
      }

      for (const acc of state.netWorthAccounts) {
        batch.set(doc(this.db, 'users', uid, 'netWorthAccounts', acc.id), acc);
        opCount += 1;
        await flushIfNeeded();
      }

      batch.set(doc(this.db, 'users', uid, 'meta', 'config'), {
        version: 2,
        budgets: state.budgets,
        keywordRules: state.keywordRules,
        dashboardLayout: state.dashboardLayout,
        categories: state.categories,
        deletedIds: state.deletedIds ?? {},
        lastUpdated: state.lastUpdated,
      });
      opCount += 1;

      await flushIfNeeded(true);
      this.touchSyncTimestamp();
    } finally {
      this.isPushingFullState = false;
    }
  }

  private touchSyncTimestamp(): void {
    this.emitStatus({
      status: navigator.onLine ? 'synced' : 'offline_queued',
      lastSyncedAt: new Date().toISOString(),
      message: navigator.onLine
        ? 'Real-time cloud sync active (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧'
        : 'Offline — edits queued locally.',
    });
  }
}
