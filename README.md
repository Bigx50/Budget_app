# Anti-Gravity Budget (墨絵 Budget & Sync)

A personal financial budgeting, retirement, and net-worth PWA designed to keep your **computer and cell phone in unison**, styled in a tranquil **Japanese Sumi-e (墨絵)** aesthetic with kawaii kaomoji status accents.

## Features

- **Strict 2-Decimal Monetary Precision (`$0.00`)**: Integer-cent math eliminates floating-point drift across KPIs, ledgers, inputs, CSV exports, and Chart.js axes/tooltips.
- **Customizable Overview Dashboard**: Pinned KPIs (`Net Cash Flow`, `Total Income`, `Total Expenses`, `Savings Rate`) plus 4 reorderable sections (**Net Worth & Retirement Snapshot**, **Smart Insights**, **Cash Flow & Categories**, **Spending Patterns & Recent Activity**) with click-and-drag section swapping, visibility toggles, and mobile reorder controls.
- **Transactions Ledger**: Real-time search, Type/Category filters, sorting, filtered totals, responsive desktop table & mobile cards, and in-page CRUD modals.
- **Monthly Category Budgets**: Editable monthly caps (`$0.00`), live progress bars, On Track (`<80%`), Near Limit (`80%–100%`), and Over Budget (`>100%`) indicators.
- **Net Worth, Debt & Retirement Tracker**: Tracks `401(k)`, `Roth IRA`, `Retirement Fund`, `Traditional IRA`, Brokerage, HYSA, Checking, Credit Cards (with automatic **Credit Utilization %** bar), and Loans with Assets vs. Liabilities and Asset Allocation visualizations.
- **Smart CSV Engine & Adaptive Keyword Learning**: RFC-4180 parser with auto column detection, longest-keyword-first auto-categorization, adaptive rule learning on transaction edits, deterministic duplicate-safe Merge mode, and CSV export/template download.
- **Computer ↔ Phone Sync (Stage 1 + Stage 2)**:
  - **Stage 1 (Zero-Backend)**: Automatic `localStorage` + IndexedDB persistence, UTF-8 safe `AGB2:<base64>` Instant Sync Code, and `.json` Snapshot import/export.
  - **Stage 2 (Firebase Real-Time + PWA)**: Installable offline PWA (`manifest.json` + Service Worker), Google Sign-In, and Cloud Firestore real-time subcollection sync protected by per-user [`firestore.rules`](./firestore.rules).

## Quick Start

```bash
npm install
npm run dev
```

### Verification & Testing

```bash
npm run typecheck
npm test
npm run build
```

## Automated GitHub Pages Deployment

Every push to `main` runs [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml), which executes `npm run typecheck`, `npm test`, and `npm run build`, and deploys the installable PWA to **GitHub Pages** (`https://bigx50.github.io/Budget_app/`).

- **Install on Phone**: Open the GitHub Pages URL in Safari (iOS → Share → **Add to Home Screen**) or Chrome (Android → **Install App**).
- **Optional Baked-In Firebase Config**: Add `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, and `VITE_FIREBASE_APP_ID` under **Settings → Secrets and variables → Actions** so Firebase is pre-configured on every deploy (or paste your Firebase config once inside the app's **Sync & Vault** tab).

## Enabling Stage 2 Real-Time Firebase Sync

The app works immediately in **Stage 1 Local-First Mode** with zero configuration. To enable live computer ↔ phone sync via Firebase:

1. Create a free Firebase project at [console.firebase.google.com](https://console.firebase.google.com).
2. Enable **Authentication → Sign-in method → Google** and add `bigx50.github.io` under **Authentication → Settings → Authorized domains**.
3. Create a **Cloud Firestore** database.
4. **Auto-deploy `firestore.rules`** via [`.github/workflows/deploy-firestore-rules.yml`](./.github/workflows/deploy-firestore-rules.yml):
   - In Firebase Console → **Project Settings → Service accounts**, generate a private key JSON.
   - Add two repository secrets in GitHub (**Settings → Secrets and variables → Actions**):
     - `FIREBASE_PROJECT_ID` (your Firebase project ID)
     - `FIREBASE_SERVICE_ACCOUNT` (the full JSON key contents)
   - Trigger the **Deploy Firestore Security Rules** workflow manually once (or push an update to `firestore.rules`).
   - *(Or deploy directly from your terminal with `npx firebase-tools deploy --only firestore:rules`.)*
5. Paste your Firebase Web App config in the app's **Sync & Vault** tab (or save `VITE_FIREBASE_*` in GitHub Secrets / `.env.local`) and click **Sign in with Google** on both computer and cell phone.
