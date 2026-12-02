export type TransactionType = 'expense' | 'income';

export type AccountGroup = 'asset' | 'liability';

export type AssetSubtype =
  | 'Checking'
  | 'Savings'
  | 'High-Yield Savings'
  | 'Checking / Cash'
  | '401(k)'
  | 'Roth IRA'
  | 'Retirement Fund'
  | 'Traditional IRA'
  | 'Brokerage'
  | 'Other Asset';

export type LiabilitySubtype =
  | 'Credit Card'
  | 'Auto Loan'
  | 'Student Loan'
  | 'Mortgage'
  | 'Personal Loan'
  | 'Other Loan';

export type AccountSubtype = AssetSubtype | LiabilitySubtype;

export interface Transaction {
  id: string;
  date: string; // Canonical YYYY-MM-DD
  type: TransactionType;
  category: string;
  description: string;
  amount: number; // Positive monetary value rounded strictly to 2 decimals
  account: string;
  notes: string;
  updatedAt?: string;
}

export interface NetWorthAccount {
  id: string;
  group: AccountGroup;
  subtype: AccountSubtype;
  name: string;
  balance: number; // Strictly 2 decimals
  apr: number; // Optional APR / Est. Annual Return %
  limit: number; // Optional credit limit ($0.00)
  notes: string;
  updatedAt?: string;
}

export type DashboardSectionId = 'networth_snapshot' | 'insights' | 'charts' | 'patterns';

export interface DashboardSectionConfig {
  id: DashboardSectionId;
  label: string;
  visible: boolean;
}

export interface CategoryDefinition {
  name: string;
  type: TransactionType;
  emoticon: string;
}

export interface AppState {
  version: 2;
  lastUpdated: string;
  transactions: Transaction[];
  budgets: Record<string, number>;
  netWorthAccounts: NetWorthAccount[];
  keywordRules: Record<string, string>;
  dashboardLayout: DashboardSectionConfig[];
  categories: CategoryDefinition[];
  deletedIds?: Record<string, string>;
}

export type AppTab = 'overview' | 'transactions' | 'budgets' | 'networth' | 'csv' | 'sync';

export type PatternMode = 'weekday' | 'daily';

export type SyncConnectionStatus =
  | 'unconfigured'
  | 'signed_out'
  | 'connecting'
  | 'synced'
  | 'offline_queued'
  | 'error';

export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export interface SyncStatusInfo {
  status: SyncConnectionStatus;
  userEmail: string | null;
  userDisplayName: string | null;
  userPhotoUrl: string | null;
  lastSyncedAt: string | null;
  message: string;
  configSource: 'env' | 'local' | 'none';
}
