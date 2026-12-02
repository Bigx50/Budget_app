import { Chart, registerables, type ChartConfiguration } from 'chart.js';
import type ExcelJS from 'exceljs';
import { SUMIE_CHART_COLORS } from '../constants';
import type { AppState, Transaction } from '../types';
import {
  computeBudgetStats,
  computeCategoryBreakdown,
  computeCreditUtilization,
  computeMonthlyCashFlowSeries,
  computeNetWorthSummary,
  computePeriodSummary,
  filterTransactionsByPeriod,
} from './calculations';
import { formatCurrency, roundMoney } from './currency';
import { formatMonthLabel, getMonthKey, getTodayIso } from './date';
import { downloadBlobFile } from './dom';

Chart.register(...registerables);

// Sumi-e Excel color palette (ARGB without '#')
const ARGB = {
  sumiDark: 'FF1C1B18',
  sumiMid: 'FF4A463F',
  washiBg: 'FFF4F0E6',
  washiCard: 'FFFBF9F3',
  washiHover: 'FFEFEAE0',
  border: 'FFD6CFC0',
  pine: 'FF2F5D50',
  pineSoft: 'FFE8F1EE',
  vermilion: 'FFB83B2A',
  vermilionSoft: 'FFFAECE9',
  indigo: 'FF3B556E',
  indigoSoft: 'FFEBF0F5',
  ochre: 'FFB07A32',
  ochreSoft: 'FFFAF3E4',
  white: 'FFFFFFFF',
};

const CURRENCY_FMT = '$#,##0.00;-$#,##0.00;"$0.00"';
const PERCENT_FMT = '0.0%';

/**
 * Neutralizes spreadsheet formula injection on untrusted bank CSV text fields.
 */
function safeExcelText(value: string): string {
  const s = String(value ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/**
 * Renders a Chart.js configuration on an offscreen canvas and returns a base64 PNG string
 * (without the data URI prefix) suitable for ExcelJS workbook.addImage().
 * Returns null safely in non-canvas environments (e.g., jsdom unit tests).
 */
function renderChartToBase64Png(
  width: number,
  height: number,
  config: ChartConfiguration
): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Paint clean warm Washi card background behind transparent Chart.js canvas
    const bgPlugin = {
      id: 'excelWashiBg',
      beforeDraw: (chart: Chart) => {
        const c = chart.ctx;
        c.save();
        c.fillStyle = '#FBF9F3';
        c.fillRect(0, 0, chart.width, chart.height);
        c.strokeStyle = '#D6CFC0';
        c.lineWidth = 2;
        c.strokeRect(1, 1, chart.width - 2, chart.height - 2);
        c.restore();
      },
    };

    const instance = new Chart(ctx, {
      ...config,
      options: {
        ...config.options,
        responsive: false,
        animation: false,
        devicePixelRatio: 1,
      },
      plugins: [bgPlugin, ...(config.plugins ?? [])],
    });

    instance.draw();
    const dataUrl = canvas.toDataURL('image/png');
    instance.destroy();

    if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,')) return null;
    return dataUrl.replace(/^data:image\/png;base64,/, '');
  } catch {
    return null;
  }
}

function buildCashFlowChartPng(
  series: ReturnType<typeof computeMonthlyCashFlowSeries>
): string | null {
  if (series.length === 0) return null;
  const labels = series.map((m) => formatMonthLabel(m.monthKey, true));

  return renderChartToBase64Png(960, 440, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          type: 'bar',
          label: 'Deposits / Income',
          data: series.map((m) => m.income),
          backgroundColor: 'rgba(47, 93, 80, 0.85)',
          borderColor: '#2F5D50',
          borderWidth: 1,
          borderRadius: 4,
          order: 2,
        },
        {
          type: 'bar',
          label: 'Expenses / Outflows',
          data: series.map((m) => m.expenses),
          backgroundColor: 'rgba(184, 59, 42, 0.84)',
          borderColor: '#B83B2A',
          borderWidth: 1,
          borderRadius: 4,
          order: 2,
        },
        {
          type: 'line',
          label: 'Net Cash Flow',
          data: series.map((m) => m.net),
          borderColor: '#3B556E',
          backgroundColor: '#3B556E',
          borderWidth: 3,
          pointRadius: 4,
          tension: 0.25,
          fill: false,
          order: 1,
        },
      ],
    },
    options: {
      layout: { padding: { top: 20, right: 24, bottom: 16, left: 16 } },
      plugins: {
        title: {
          display: true,
          text: 'Monthly Cash Flow Trend (Deposits vs. Expenses & Net)',
          color: '#1C1B18',
          font: { size: 18, weight: 'bold', family: 'sans-serif' },
          padding: { bottom: 14 },
        },
        legend: {
          position: 'top',
          labels: { color: '#1C1B18', font: { size: 13, family: 'sans-serif' }, boxWidth: 14 },
        },
      },
      scales: {
        x: {
          ticks: { color: '#4A463F', font: { size: 12 } },
          grid: { display: false },
        },
        y: {
          ticks: {
            color: '#4A463F',
            font: { size: 12 },
            callback: (v) => formatCurrency(Number(v)),
          },
          grid: { color: 'rgba(28, 27, 24, 0.1)' },
        },
      },
    },
  });
}

function buildCategoryChartPng(
  breakdown: ReturnType<typeof computeCategoryBreakdown>,
  periodLabel: string
): string | null {
  if (breakdown.length === 0) return null;
  const top = breakdown.slice(0, 10);

  return renderChartToBase64Png(960, 440, {
    type: 'bar',
    data: {
      labels: top.map((c) => `${c.category} (${c.sharePct.toFixed(1)}%)`),
      datasets: [
        {
          label: 'Spent (USD)',
          data: top.map((c) => c.amount),
          backgroundColor: top.map((_, i) => SUMIE_CHART_COLORS[i % SUMIE_CHART_COLORS.length]!),
          borderRadius: 5,
          barThickness: 24,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      layout: { padding: { top: 20, right: 32, bottom: 16, left: 16 } },
      plugins: {
        title: {
          display: true,
          text: `Top Expense Categories — ${periodLabel}`,
          color: '#1C1B18',
          font: { size: 18, weight: 'bold', family: 'sans-serif' },
          padding: { bottom: 14 },
        },
        legend: { display: false },
      },
      scales: {
        x: {
          ticks: {
            color: '#4A463F',
            font: { size: 12 },
            callback: (v) => formatCurrency(Number(v)),
          },
          grid: { color: 'rgba(28, 27, 24, 0.1)' },
        },
        y: {
          ticks: { color: '#1C1B18', font: { size: 13, weight: 'bold' } },
          grid: { display: false },
        },
      },
    },
  });
}

function buildNetWorthChartPng(
  nw: ReturnType<typeof computeNetWorthSummary>
): string | null {
  if (nw.totalAssets <= 0 && nw.totalLiabilities <= 0) return null;

  return renderChartToBase64Png(960, 380, {
    type: 'bar',
    data: {
      labels: ['Total Assets', 'Retirement Accounts', 'Total Liabilities', 'Net Worth'],
      datasets: [
        {
          label: 'USD Balance',
          data: [nw.totalAssets, nw.retirementTotal, nw.totalLiabilities, nw.netWorth],
          backgroundColor: [
            'rgba(47, 93, 80, 0.88)',
            'rgba(59, 85, 110, 0.86)',
            'rgba(184, 59, 42, 0.84)',
            nw.netWorth >= 0 ? 'rgba(176, 122, 50, 0.88)' : 'rgba(184, 59, 42, 0.92)',
          ],
          borderRadius: 6,
          maxBarThickness: 72,
        },
      ],
    },
    options: {
      layout: { padding: { top: 20, right: 24, bottom: 16, left: 16 } },
      plugins: {
        title: {
          display: true,
          text: 'Net Worth, Retirement & Debt Snapshot',
          color: '#1C1B18',
          font: { size: 18, weight: 'bold', family: 'sans-serif' },
          padding: { bottom: 14 },
        },
        legend: { display: false },
      },
      scales: {
        x: {
          ticks: { color: '#1C1B18', font: { size: 13, weight: 'bold' } },
          grid: { display: false },
        },
        y: {
          ticks: {
            color: '#4A463F',
            font: { size: 12 },
            callback: (v) => formatCurrency(Number(v)),
          },
          grid: { color: 'rgba(28, 27, 24, 0.1)' },
        },
      },
    },
  });
}

function styleHeaderRow(row: ExcelJS.Row, colCount: number): void {
  row.height = 24;
  for (let c = 1; c <= colCount; c += 1) {
    const cell = row.getCell(c);
    cell.font = { bold: true, color: { argb: ARGB.washiCard }, size: 10, name: 'Calibri' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.sumiDark } };
    cell.alignment = { vertical: 'middle', horizontal: c === 1 ? 'left' : 'right' };
    cell.border = {
      bottom: { style: 'thin', color: { argb: ARGB.border } },
    };
  }
}

function applyThinGridBorders(cell: ExcelJS.Cell): void {
  cell.border = {
    top: { style: 'thin', color: { argb: ARGB.border } },
    bottom: { style: 'thin', color: { argb: ARGB.border } },
    left: { style: 'thin', color: { argb: ARGB.border } },
    right: { style: 'thin', color: { argb: ARGB.border } },
  };
}

/**
 * Builds a multi-sheet Sumi-e formatted Excel (.xlsx) financial report containing datasets,
 * live Excel formulas, and embedded high-DPI Chart.js visuals.
 */
export async function buildFinancialExcelBuffer(
  state: AppState,
  selectedPeriod: string
): Promise<ArrayBuffer> {
  const mod = await import('exceljs');
  const ExcelLib =
    (mod as unknown as { default?: typeof import('exceljs') }).default ?? mod;
  const workbook = new ExcelLib.Workbook();

  workbook.creator = 'Anti-Gravity Budget (墨絵 Budget & Sync)';
  workbook.created = new Date();
  workbook.modified = new Date();

  const periodTx = filterTransactionsByPeriod(state.transactions, selectedPeriod);
  const allSummary = computePeriodSummary(state.transactions);
  const periodSummary = computePeriodSummary(periodTx);
  const monthlySeries = computeMonthlyCashFlowSeries(state.transactions);
  const expenseBreakdown = computeCategoryBreakdown(periodTx);
  const nwSummary = computeNetWorthSummary(state.netWorthAccounts);

  const periodLabel =
    selectedPeriod === 'all' ? 'All Months' : formatMonthLabel(selectedPeriod);
  const generatedIso = getTodayIso();

  // Compute income breakdown by category for active period
  const incomeMap = new Map<string, { total: number; count: number }>();
  for (const tx of periodTx) {
    if (tx.type !== 'income') continue;
    const prev = incomeMap.get(tx.category) ?? { total: 0, count: 0 };
    prev.total = roundMoney(prev.total + Math.abs(tx.amount));
    prev.count += 1;
    incomeMap.set(tx.category, prev);
  }
  const incomeBreakdown = Array.from(incomeMap.entries())
    .map(([category, v]) => ({
      category,
      amount: v.total,
      count: v.count,
      percentage: periodSummary.totalIncome > 0 ? (v.total / periodSummary.totalIncome) * 100 : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  // =========================================================================
  // SHEET 1: Executive Summary (+ Embedded Visuals)
  // =========================================================================
  const wsSummary = workbook.addWorksheet('Executive Summary', {
    views: [{ showGridLines: true }],
  });
  wsSummary.columns = [
    { width: 28 },
    { width: 20 },
    { width: 24 },
    { width: 4 },
    { width: 28 },
    { width: 20 },
    { width: 24 },
  ];

  // Brand title banner
  wsSummary.mergeCells('A1:G1');
  const titleCell = wsSummary.getCell('A1');
  titleCell.value = 'Anti-Gravity Budget (墨絵) — Financial Summary Report';
  titleCell.font = { bold: true, size: 16, color: { argb: ARGB.washiCard }, name: 'Calibri' };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.sumiDark } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  wsSummary.getRow(1).height = 34;

  wsSummary.mergeCells('A2:G2');
  const subCell = wsSummary.getCell('A2');
  subCell.value = `Active Scope: ${periodLabel}  •  Generated: ${generatedIso}  •  Total Ledger Entries: ${state.transactions.length}  •  Active Keyword Rules: ${Object.keys(state.keywordRules).length}`;
  subCell.font = { italic: true, size: 10, color: { argb: ARGB.sumiMid }, name: 'Calibri' };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.washiBg } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  wsSummary.getRow(2).height = 22;

  // Section Headers (Row 4)
  wsSummary.mergeCells('A4:C4');
  wsSummary.getCell('A4').value = `Cash Flow Snapshot (${periodLabel})`;
  wsSummary.getCell('A4').font = { bold: true, size: 11, color: { argb: ARGB.washiCard } };
  wsSummary.getCell('A4').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.pine } };
  wsSummary.getCell('A4').alignment = { vertical: 'middle', indent: 1 };

  wsSummary.mergeCells('E4:G4');
  wsSummary.getCell('E4').value = 'Net Worth, Debt & All-Time Snapshot';
  wsSummary.getCell('E4').font = { bold: true, size: 11, color: { argb: ARGB.washiCard } };
  wsSummary.getCell('E4').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.indigo } };
  wsSummary.getCell('E4').alignment = { vertical: 'middle', indent: 1 };
  wsSummary.getRow(4).height = 24;

  const cashFlowKpis: [string, number, string, string, string][] = [
    [
      'Total Income (Deposits)',
      periodSummary.totalIncome,
      CURRENCY_FMT,
      `${periodSummary.incomeCount} deposits`,
      ARGB.pine,
    ],
    [
      'Total Expenses (Outflows)',
      periodSummary.totalExpenses,
      CURRENCY_FMT,
      `${periodSummary.expenseCount} outflows`,
      ARGB.vermilion,
    ],
    [
      'Net Cash Flow',
      periodSummary.netCashFlow,
      CURRENCY_FMT,
      periodSummary.netCashFlow >= 0 ? 'Positive Surplus' : 'Net Deficit',
      periodSummary.netCashFlow >= 0 ? ARGB.pine : ARGB.vermilion,
    ],
    [
      'Savings Rate',
      periodSummary.totalIncome > 0 ? periodSummary.savingsRatePct / 100 : 0,
      PERCENT_FMT,
      periodSummary.totalIncome > 0 ? 'Net / Total Income' : 'No deposits in period',
      periodSummary.netCashFlow >= 0 ? ARGB.indigo : ARGB.vermilion,
    ],
    [
      'All-Time Total Income',
      allSummary.totalIncome,
      CURRENCY_FMT,
      `${allSummary.incomeCount} total deposits`,
      ARGB.pine,
    ],
    [
      'All-Time Total Expenses',
      allSummary.totalExpenses,
      CURRENCY_FMT,
      `${allSummary.expenseCount} total outflows`,
      ARGB.vermilion,
    ],
  ];

  const nwKpis: [string, number, string, string, string][] = [
    [
      'Net Worth',
      nwSummary.netWorth,
      CURRENCY_FMT,
      'Total Assets − Liabilities',
      nwSummary.netWorth >= 0 ? ARGB.pine : ARGB.vermilion,
    ],
    [
      'Total Assets',
      nwSummary.totalAssets,
      CURRENCY_FMT,
      `${nwSummary.assetCount} accts • Cash: ${formatCurrency(nwSummary.cashTotal)}`,
      ARGB.pine,
    ],
    [
      'Retirement Total',
      nwSummary.retirementTotal,
      CURRENCY_FMT,
      '401(k) + Roth + Trad IRA + Fund',
      ARGB.indigo,
    ],
    [
      'Total Liabilities',
      nwSummary.totalLiabilities,
      CURRENCY_FMT,
      `${nwSummary.liabilityCount} liability accounts`,
      ARGB.vermilion,
    ],
    [
      'Debt-to-Asset Ratio',
      nwSummary.debtToAssetRatioPct !== null ? nwSummary.debtToAssetRatioPct / 100 : 0,
      PERCENT_FMT,
      nwSummary.debtToAssetRatioPct !== null ? 'Liabilities / Assets' : 'N/A (No assets logged)',
      ARGB.sumiDark,
    ],
    [
      'All-Time Net Cash Flow',
      allSummary.netCashFlow,
      CURRENCY_FMT,
      `${monthlySeries.length} active months`,
      allSummary.netCashFlow >= 0 ? ARGB.pine : ARGB.vermilion,
    ],
  ];

  for (let i = 0; i < cashFlowKpis.length; i += 1) {
    const r = 5 + i;
    const row = wsSummary.getRow(r);
    row.height = 22;
    const bg = i % 2 === 0 ? ARGB.washiCard : ARGB.washiBg;

    const [lLabel, lVal, lFmt, lNote, lColor] = cashFlowKpis[i]!;
    row.getCell(1).value = lLabel;
    row.getCell(1).font = { bold: true, size: 10, color: { argb: ARGB.sumiDark } };
    row.getCell(2).value = lVal;
    row.getCell(2).numFmt = lFmt;
    row.getCell(2).font = { bold: true, size: 11, color: { argb: lColor } };
    row.getCell(2).alignment = { horizontal: 'right', vertical: 'middle' };
    row.getCell(3).value = lNote;
    row.getCell(3).font = { size: 9, color: { argb: ARGB.sumiMid } };

    const [rLabel, rVal, rFmt, rNote, rColor] = nwKpis[i]!;
    row.getCell(5).value = rLabel;
    row.getCell(5).font = { bold: true, size: 10, color: { argb: ARGB.sumiDark } };
    row.getCell(6).value = rVal;
    row.getCell(6).numFmt = rFmt;
    row.getCell(6).font = { bold: true, size: 11, color: { argb: rColor } };
    row.getCell(6).alignment = { horizontal: 'right', vertical: 'middle' };
    row.getCell(7).value = rNote;
    row.getCell(7).font = { size: 9, color: { argb: ARGB.sumiMid } };

    for (const colIdx of [1, 2, 3, 5, 6, 7]) {
      const c = row.getCell(colIdx);
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      applyThinGridBorders(c);
    }
  }

  // Embed Chart.js High-DPI Visuals into Executive Summary!
  let nextVisualRow = 12;
  const cashFlowPng = buildCashFlowChartPng(monthlySeries);
  const categoryPng = buildCategoryChartPng(expenseBreakdown, periodLabel);
  const netWorthPng = buildNetWorthChartPng(nwSummary);

  if (cashFlowPng || categoryPng || netWorthPng) {
    wsSummary.mergeCells(`A${nextVisualRow}:G${nextVisualRow}`);
    const visHead = wsSummary.getCell(`A${nextVisualRow}`);
    visHead.value = 'Visual Analytics & Charts';
    visHead.font = { bold: true, size: 11, color: { argb: ARGB.washiCard } };
    visHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.sumiDark } };
    visHead.alignment = { vertical: 'middle', indent: 1 };
    wsSummary.getRow(nextVisualRow).height = 24;
    nextVisualRow += 1;
  }

  if (cashFlowPng) {
    const imgId = workbook.addImage({ base64: cashFlowPng, extension: 'png' });
    wsSummary.addImage(imgId, {
      tl: { col: 0, row: nextVisualRow },
      ext: { width: 760, height: 348 },
    });
    nextVisualRow += 19;
  }

  if (categoryPng) {
    const imgId = workbook.addImage({ base64: categoryPng, extension: 'png' });
    wsSummary.addImage(imgId, {
      tl: { col: 0, row: nextVisualRow },
      ext: { width: 760, height: 348 },
    });
    nextVisualRow += 19;
  }

  if (netWorthPng) {
    const imgId = workbook.addImage({ base64: netWorthPng, extension: 'png' });
    wsSummary.addImage(imgId, {
      tl: { col: 0, row: nextVisualRow },
      ext: { width: 760, height: 300 },
    });
  }

  // =========================================================================
  // SHEET 2: Monthly Summary (All-Time Dataset + Live Excel Formulas)
  // =========================================================================
  const wsMonthly = workbook.addWorksheet('Monthly Summary', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  wsMonthly.columns = [
    { header: 'Month', key: 'month', width: 18 },
    { header: 'Deposits (#)', key: 'inCount', width: 14 },
    { header: 'Outflows (#)', key: 'outCount', width: 14 },
    { header: 'Total Income', key: 'income', width: 18 },
    { header: 'Total Expenses', key: 'expenses', width: 18 },
    { header: 'Net Cash Flow', key: 'net', width: 18 },
    { header: 'Savings Rate', key: 'savingsRate', width: 16 },
  ];
  styleHeaderRow(wsMonthly.getRow(1), 7);

  monthlySeries.forEach((m, idx) => {
    const rowNum = idx + 2;
    const row = wsMonthly.addRow({
      month: formatMonthLabel(m.monthKey),
      inCount: m.incomeCount,
      outCount: m.expenseCount,
      income: m.income,
      expenses: m.expenses,
      net: { formula: `D${rowNum}-E${rowNum}`, result: m.net },
      savingsRate: {
        formula: `IF(D${rowNum}>0,F${rowNum}/D${rowNum},0)`,
        result: m.income > 0 ? m.net / m.income : 0,
      },
    });
    row.getCell(4).numFmt = CURRENCY_FMT;
    row.getCell(4).font = { color: { argb: ARGB.pine } };
    row.getCell(5).numFmt = CURRENCY_FMT;
    row.getCell(5).font = { color: { argb: ARGB.vermilion } };
    row.getCell(6).numFmt = CURRENCY_FMT;
    row.getCell(6).font = { bold: true, color: { argb: m.net >= 0 ? ARGB.pine : ARGB.vermilion } };
    row.getCell(7).numFmt = PERCENT_FMT;
    for (let c = 1; c <= 7; c += 1) {
      if (idx % 2 === 1) {
        row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.washiCard } };
      }
      applyThinGridBorders(row.getCell(c));
    }
  });

  if (monthlySeries.length > 0) {
    const lastDataRow = monthlySeries.length + 1;
    const totalRowNum = lastDataRow + 1;
    const totalRow = wsMonthly.addRow({
      month: 'ALL-TIME TOTAL',
      inCount: { formula: `SUM(B2:B${lastDataRow})`, result: allSummary.incomeCount },
      outCount: { formula: `SUM(C2:C${lastDataRow})`, result: allSummary.expenseCount },
      income: { formula: `SUM(D2:D${lastDataRow})`, result: allSummary.totalIncome },
      expenses: { formula: `SUM(E2:E${lastDataRow})`, result: allSummary.totalExpenses },
      net: { formula: `D${totalRowNum}-E${totalRowNum}`, result: allSummary.netCashFlow },
      savingsRate: {
        formula: `IF(D${totalRowNum}>0,F${totalRowNum}/D${totalRowNum},0)`,
        result: allSummary.totalIncome > 0 ? allSummary.netCashFlow / allSummary.totalIncome : 0,
      },
    });
    totalRow.height = 24;
    totalRow.getCell(4).numFmt = CURRENCY_FMT;
    totalRow.getCell(5).numFmt = CURRENCY_FMT;
    totalRow.getCell(6).numFmt = CURRENCY_FMT;
    totalRow.getCell(7).numFmt = PERCENT_FMT;
    for (let c = 1; c <= 7; c += 1) {
      totalRow.getCell(c).font = { bold: true, color: { argb: ARGB.sumiDark } };
      totalRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.washiHover } };
      applyThinGridBorders(totalRow.getCell(c));
    }
  }

  // =========================================================================
  // SHEET 3: Category Breakdown & Budget Comparison
  // =========================================================================
  const wsCats = workbook.addWorksheet('Category Breakdown', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  wsCats.columns = [
    { header: 'Type', key: 'type', width: 12 },
    { header: 'Category', key: 'category', width: 24 },
    { header: 'Transactions', key: 'count', width: 14 },
    { header: 'Total Amount', key: 'amount', width: 18 },
    { header: 'Share %', key: 'share', width: 12 },
    { header: 'Monthly Cap', key: 'cap', width: 16 },
    { header: 'Variance / Status', key: 'status', width: 20 },
  ];
  styleHeaderRow(wsCats.getRow(1), 7);

  const budgetStats = computeBudgetStats(
    periodTx,
    state.budgets,
    state.categories.filter((c) => c.type === 'expense').map((c) => c.name)
  );
  const budgetByCat = new Map(budgetStats.rows.map((r) => [r.category.toLowerCase(), r]));

  expenseBreakdown.forEach((item, idx) => {
    const bRow = budgetByCat.get(item.category.toLowerCase());
    const cap = bRow?.limit ?? 0;
    const statusLabel =
      cap <= 0
        ? 'No Cap'
        : bRow?.status === 'over_budget'
          ? 'Over Budget'
          : bRow?.status === 'near_limit'
            ? 'Near Limit'
            : 'On Track';
    const row = wsCats.addRow({
      type: 'Expense',
      category: safeExcelText(item.category),
      count: item.count,
      amount: item.amount,
      share: item.sharePct / 100,
      cap: cap > 0 ? cap : null,
      status: statusLabel,
    });
    row.getCell(4).numFmt = CURRENCY_FMT;
    row.getCell(4).font = { color: { argb: ARGB.vermilion } };
    row.getCell(5).numFmt = PERCENT_FMT;
    if (cap > 0) row.getCell(6).numFmt = CURRENCY_FMT;
    for (let c = 1; c <= 7; c += 1) {
      if (idx % 2 === 1) {
        row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.washiCard } };
      }
      applyThinGridBorders(row.getCell(c));
    }
  });

  incomeBreakdown.forEach((item) => {
    const row = wsCats.addRow({
      type: 'Income',
      category: safeExcelText(item.category),
      count: item.count,
      amount: item.amount,
      share: item.percentage / 100,
      cap: null,
      status: 'Deposit / Inflow',
    });
    row.getCell(4).numFmt = CURRENCY_FMT;
    row.getCell(4).font = { color: { argb: ARGB.pine } };
    row.getCell(5).numFmt = PERCENT_FMT;
    for (let c = 1; c <= 7; c += 1) {
      row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.pineSoft } };
      applyThinGridBorders(row.getCell(c));
    }
  });

  // =========================================================================
  // SHEET 4: Net Worth & Debt
  // =========================================================================
  const wsNw = workbook.addWorksheet('Net Worth & Debt', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  wsNw.columns = [
    { header: 'Group', key: 'group', width: 14 },
    { header: 'Subtype', key: 'subtype', width: 22 },
    { header: 'Account Name', key: 'name', width: 28 },
    { header: 'Balance', key: 'balance', width: 18 },
    { header: 'APR / Return %', key: 'apr', width: 16 },
    { header: 'Credit Limit', key: 'limit', width: 16 },
    { header: 'Utilization %', key: 'util', width: 14 },
    { header: 'Notes', key: 'notes', width: 26 },
  ];
  styleHeaderRow(wsNw.getRow(1), 8);

  const sortedAccounts = [
    ...state.netWorthAccounts.filter((a) => a.group === 'asset').sort((a, b) => b.balance - a.balance),
    ...state.netWorthAccounts
      .filter((a) => a.group === 'liability')
      .sort((a, b) => b.balance - a.balance),
  ];
  sortedAccounts.forEach((acc, idx) => {
    const util = computeCreditUtilization(acc);
    const row = wsNw.addRow({
      group: acc.group === 'asset' ? 'Asset' : 'Liability',
      subtype: safeExcelText(acc.subtype),
      name: safeExcelText(acc.name),
      balance: acc.balance,
      apr: acc.apr > 0 ? acc.apr / 100 : null,
      limit: acc.limit > 0 ? acc.limit : null,
      util: util !== null ? util / 100 : null,
      notes: safeExcelText(acc.notes),
    });
    row.getCell(4).numFmt = CURRENCY_FMT;
    row.getCell(4).font = {
      bold: true,
      color: { argb: acc.group === 'asset' ? ARGB.pine : ARGB.vermilion },
    };
    if (acc.apr > 0) row.getCell(5).numFmt = PERCENT_FMT;
    if (acc.limit > 0) row.getCell(6).numFmt = CURRENCY_FMT;
    if (util !== null) row.getCell(7).numFmt = PERCENT_FMT;
    for (let c = 1; c <= 8; c += 1) {
      if (idx % 2 === 1) {
        row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.washiCard } };
      }
      applyThinGridBorders(row.getCell(c));
    }
  });

  if (sortedAccounts.length > 0) {
    const totalRow = wsNw.addRow({
      group: 'SUMMARY',
      subtype: `Retirement: ${formatCurrency(nwSummary.retirementTotal)}`,
      name: 'NET WORTH (Assets − Liabilities)',
      balance: nwSummary.netWorth,
      apr: null,
      limit: null,
      util: nwSummary.debtToAssetRatioPct !== null ? nwSummary.debtToAssetRatioPct / 100 : null,
      notes: `Assets ${formatCurrency(nwSummary.totalAssets)} | Debt ${formatCurrency(nwSummary.totalLiabilities)}`,
    });
    totalRow.height = 24;
    totalRow.getCell(4).numFmt = CURRENCY_FMT;
    if (nwSummary.debtToAssetRatioPct !== null) totalRow.getCell(7).numFmt = PERCENT_FMT;
    for (let c = 1; c <= 8; c += 1) {
      totalRow.getCell(c).font = { bold: true, color: { argb: ARGB.sumiDark } };
      totalRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.washiHover } };
      applyThinGridBorders(totalRow.getCell(c));
    }
  }

  // =========================================================================
  // SHEET 5: Transactions (Complete Ledger Dataset with AutoFilter)
  // =========================================================================
  const wsTx = workbook.addWorksheet('Transactions', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  wsTx.columns = [
    { header: 'Date', key: 'date', width: 14 },
    { header: 'Month', key: 'month', width: 12 },
    { header: 'Type', key: 'type', width: 12 },
    { header: 'Category', key: 'category', width: 20 },
    { header: 'Description', key: 'description', width: 38 },
    { header: 'Amount', key: 'amount', width: 16 },
    { header: 'Signed Cash Flow', key: 'signed', width: 18 },
    { header: 'Account', key: 'account', width: 18 },
    { header: 'Notes', key: 'notes', width: 26 },
  ];
  styleHeaderRow(wsTx.getRow(1), 9);

  const sortedTx: Transaction[] = [...state.transactions].sort((a, b) =>
    b.date.localeCompare(a.date)
  );
  sortedTx.forEach((tx, idx) => {
    const absAmt = roundMoney(Math.abs(tx.amount));
    const signedAmt = tx.type === 'income' ? absAmt : -absAmt;
    const row = wsTx.addRow({
      date: tx.date,
      month: getMonthKey(tx.date),
      type: tx.type === 'income' ? 'Income' : 'Expense',
      category: safeExcelText(tx.category),
      description: safeExcelText(tx.description),
      amount: absAmt,
      signed: signedAmt,
      account: safeExcelText(tx.account),
      notes: safeExcelText(tx.notes),
    });
    row.getCell(6).numFmt = CURRENCY_FMT;
    row.getCell(7).numFmt = CURRENCY_FMT;
    row.getCell(7).font = {
      color: { argb: tx.type === 'income' ? ARGB.pine : ARGB.vermilion },
    };
    if (idx % 2 === 1) {
      for (let c = 1; c <= 9; c += 1) {
        row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ARGB.washiCard } };
      }
    }
  });

  if (sortedTx.length > 0) {
    wsTx.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: sortedTx.length + 1, column: 9 },
    };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return buffer as ArrayBuffer;
}

/**
 * Generates and downloads the full Excel Financial Summary Report (.xlsx).
 */
export async function exportFinancialExcelReport(
  state: AppState,
  selectedPeriod: string
): Promise<string> {
  const buffer = await buildFinancialExcelBuffer(state, selectedPeriod);
  const suffix = selectedPeriod === 'all' ? 'all-months' : selectedPeriod;
  const filename = `antigravity-budget-report-${suffix}-${getTodayIso()}.xlsx`;
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  downloadBlobFile(filename, blob);
  return filename;
}
