import { Chart, registerables, type ChartConfiguration, type ChartType } from 'chart.js';
import { formatCategoryWithEmoticon, SUMIE_CHART_COLORS } from '../constants';
import type { CategoryDefinition } from '../types';
import type {
  CategoryBreakdownItem,
  DailyPatternPoint,
  MonthlyCashFlowPoint,
  NetWorthSummary,
  WeekdayPatternPoint,
} from '../utils/calculations';
import { formatCurrency } from '../utils/currency';
import { formatMonthLabel, formatShortDate } from '../utils/date';

Chart.register(...registerables);

const chartRegistry = new Map<string, Chart>();

const FONT_FAMILY = "'Inter', -apple-system, BlinkMacSystemFont, sans-serif";
const GRID_COLOR = 'rgba(28, 27, 24, 0.08)';
const TICK_COLOR = '#4A463F';
const TOOLTIP_BG = '#1C1B18';
const TOOLTIP_TEXT = '#FBF9F3';

export function destroyChart(key: string): void {
  const existing = chartRegistry.get(key);
  if (existing) {
    existing.destroy();
    chartRegistry.delete(key);
  }
}

export function destroyAllCharts(): void {
  for (const chart of chartRegistry.values()) {
    chart.destroy();
  }
  chartRegistry.clear();
}

function mountChart<T extends ChartType>(
  key: string,
  canvas: HTMLCanvasElement,
  config: ChartConfiguration<T>
): Chart {
  destroyChart(key);
  const instance = new Chart(canvas, config as ChartConfiguration);
  chartRegistry.set(key, instance);
  return instance;
}

/**
 * All-time monthly combo chart: Income bars (Pine Wash), Expense bars (Hanko Vermilion),
 * and Net Savings line (Indigo Ink) with strict $0.00 Y-axis & tooltip formatting.
 */
export function renderCashFlowChart(
  canvas: HTMLCanvasElement,
  series: readonly MonthlyCashFlowPoint[]
): Chart {
  const labels = series.map((p) => formatMonthLabel(p.monthKey, true));

  return mountChart('cashflow', canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          type: 'bar',
          label: 'Income',
          data: series.map((p) => p.income),
          backgroundColor: 'rgba(47, 93, 80, 0.84)',
          borderColor: '#2F5D50',
          borderWidth: 1,
          borderRadius: 4,
          maxBarThickness: 28,
          order: 2,
        },
        {
          type: 'bar',
          label: 'Expenses',
          data: series.map((p) => p.expenses),
          backgroundColor: 'rgba(184, 59, 42, 0.82)',
          borderColor: '#B83B2A',
          borderWidth: 1,
          borderRadius: 4,
          maxBarThickness: 28,
          order: 2,
        },
        {
          type: 'line',
          label: 'Net Savings',
          data: series.map((p) => p.net),
          borderColor: '#3B556E',
          backgroundColor: '#3B556E',
          borderWidth: 2.5,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: '#FBF9F3',
          pointBorderColor: '#3B556E',
          pointBorderWidth: 2,
          tension: 0.25,
          fill: false,
          order: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          align: 'end',
          labels: {
            color: TICK_COLOR,
            font: { family: FONT_FAMILY, size: 11, weight: 500 },
            usePointStyle: true,
            boxWidth: 8,
            padding: 14,
          },
        },
        tooltip: {
          backgroundColor: TOOLTIP_BG,
          titleColor: TOOLTIP_TEXT,
          bodyColor: TOOLTIP_TEXT,
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            label: (ctx) => {
              const val = Number(ctx.parsed.y ?? 0);
              return ` ${ctx.dataset.label}: ${formatCurrency(val)}`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: TICK_COLOR,
            font: { family: FONT_FAMILY, size: 11 },
          },
        },
        y: {
          grid: { color: GRID_COLOR },
          border: { display: false },
          ticks: {
            color: TICK_COLOR,
            font: { family: FONT_FAMILY, size: 11 },
            callback: (val) => formatCurrency(Number(val)),
          },
        },
      },
    },
  });
}

/**
 * Interactive Category Spending Doughnut Chart paired with custom HTML legend.
 */
export function renderCategoryDoughnut(
  canvas: HTMLCanvasElement,
  items: readonly CategoryBreakdownItem[],
  categories?: readonly CategoryDefinition[]
): Chart {
  return mountChart('categories', canvas, {
    type: 'doughnut',
    data: {
      labels: items.map((i) => formatCategoryWithEmoticon(i.category, categories)),
      datasets: [
        {
          data: items.map((i) => i.amount),
          backgroundColor: items.map(
            (_, idx) => SUMIE_CHART_COLORS[idx % SUMIE_CHART_COLORS.length]!
          ),
          borderColor: '#FBF9F3',
          borderWidth: 2,
          hoverOffset: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '64%',
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: TOOLTIP_BG,
          titleColor: TOOLTIP_TEXT,
          bodyColor: TOOLTIP_TEXT,
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            label: (ctx) => {
              const item = items[ctx.dataIndex];
              const pct = item ? ` (${item.sharePct.toFixed(1)}%)` : '';
              return ` ${ctx.label}: ${formatCurrency(Number(ctx.parsed))}${pct}`;
            },
          },
        },
      },
    },
  });
}

/**
 * Spending Patterns — By Weekday bar chart distinguishing Weekday (Indigo) vs. Weekend (Vermilion).
 */
export function renderWeekdayPatternChart(
  canvas: HTMLCanvasElement,
  points: readonly WeekdayPatternPoint[]
): Chart {
  return mountChart('patterns', canvas, {
    type: 'bar',
    data: {
      labels: points.map((p) => p.label),
      datasets: [
        {
          label: 'Total Spent',
          data: points.map((p) => p.amount),
          backgroundColor: points.map((p) =>
            p.isWeekend ? 'rgba(184, 59, 42, 0.82)' : 'rgba(59, 85, 110, 0.8)'
          ),
          borderColor: points.map((p) => (p.isWeekend ? '#B83B2A' : '#3B556E')),
          borderWidth: 1,
          borderRadius: 5,
          maxBarThickness: 36,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: TOOLTIP_BG,
          titleColor: TOOLTIP_TEXT,
          bodyColor: TOOLTIP_TEXT,
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            title: (items) => {
              const idx = items[0]?.dataIndex ?? 0;
              const pt = points[idx];
              return pt ? `${pt.fullName} (${pt.isWeekend ? 'Weekend' : 'Weekday'})` : '';
            },
            label: (ctx) => {
              const pt = points[ctx.dataIndex];
              const countStr = pt ? ` • ${pt.count} ${pt.count === 1 ? 'entry' : 'entries'}` : '';
              return ` Spent: ${formatCurrency(Number(ctx.parsed.y ?? 0))}${countStr}`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: TICK_COLOR, font: { family: FONT_FAMILY, size: 11 } },
        },
        y: {
          beginAtZero: true,
          grid: { color: GRID_COLOR },
          border: { display: false },
          ticks: {
            color: TICK_COLOR,
            font: { family: FONT_FAMILY, size: 11 },
            callback: (val) => formatCurrency(Number(val)),
          },
        },
      },
    },
  });
}

/**
 * Spending Patterns — Daily Expense Trend line/area chart.
 */
export function renderDailyTrendChart(
  canvas: HTMLCanvasElement,
  points: readonly DailyPatternPoint[]
): Chart {
  return mountChart('patterns', canvas, {
    type: 'line',
    data: {
      labels: points.map((p) => formatShortDate(p.date).replace(/,\s*\d{4}$/, '')),
      datasets: [
        {
          label: 'Daily Spending',
          data: points.map((p) => p.amount),
          borderColor: '#B83B2A',
          backgroundColor: 'rgba(184, 59, 42, 0.13)',
          borderWidth: 2.2,
          pointRadius: 3.5,
          pointHoverRadius: 6,
          pointBackgroundColor: '#FBF9F3',
          pointBorderColor: '#B83B2A',
          pointBorderWidth: 2,
          fill: true,
          tension: 0.22,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: TOOLTIP_BG,
          titleColor: TOOLTIP_TEXT,
          bodyColor: TOOLTIP_TEXT,
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            title: (items) => {
              const idx = items[0]?.dataIndex ?? 0;
              const pt = points[idx];
              return pt ? formatShortDate(pt.date) : '';
            },
            label: (ctx) => ` Spent: ${formatCurrency(Number(ctx.parsed.y ?? 0))}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: TICK_COLOR,
            font: { family: FONT_FAMILY, size: 11 },
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 8,
          },
        },
        y: {
          beginAtZero: true,
          grid: { color: GRID_COLOR },
          border: { display: false },
          ticks: {
            color: TICK_COLOR,
            font: { family: FONT_FAMILY, size: 11 },
            callback: (val) => formatCurrency(Number(val)),
          },
        },
      },
    },
  });
}

/**
 * Net Worth — Assets vs. Liabilities vs. Net Worth bar comparison.
 */
export function renderAssetsVsLiabilitiesChart(
  canvas: HTMLCanvasElement,
  summary: NetWorthSummary
): Chart {
  return mountChart('nw_bar', canvas, {
    type: 'bar',
    data: {
      labels: ['Total Assets', 'Total Liabilities', 'Net Worth'],
      datasets: [
        {
          label: 'Balance',
          data: [summary.totalAssets, summary.totalLiabilities, summary.netWorth],
          backgroundColor: [
            'rgba(47, 93, 80, 0.86)',
            'rgba(184, 59, 42, 0.84)',
            summary.netWorth >= 0 ? 'rgba(59, 85, 110, 0.86)' : 'rgba(184, 59, 42, 0.65)',
          ],
          borderColor: ['#2F5D50', '#B83B2A', summary.netWorth >= 0 ? '#3B556E' : '#B83B2A'],
          borderWidth: 1,
          borderRadius: 6,
          maxBarThickness: 56,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: TOOLTIP_BG,
          titleColor: TOOLTIP_TEXT,
          bodyColor: TOOLTIP_TEXT,
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            label: (ctx) => ` ${ctx.label}: ${formatCurrency(Number(ctx.parsed.y ?? 0))}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: TICK_COLOR, font: { family: FONT_FAMILY, size: 12, weight: 500 } },
        },
        y: {
          grid: { color: GRID_COLOR },
          border: { display: false },
          ticks: {
            color: TICK_COLOR,
            font: { family: FONT_FAMILY, size: 11 },
            callback: (val) => formatCurrency(Number(val)),
          },
        },
      },
    },
  });
}

/**
 * Net Worth — Investment & Asset Allocation Doughnut Chart.
 */
export function renderAssetAllocationDoughnut(
  canvas: HTMLCanvasElement,
  allocation: NetWorthSummary['assetAllocation']
): Chart {
  return mountChart('nw_alloc', canvas, {
    type: 'doughnut',
    data: {
      labels: allocation.map((a) => a.subtype),
      datasets: [
        {
          data: allocation.map((a) => a.amount),
          backgroundColor: allocation.map(
            (_, idx) => SUMIE_CHART_COLORS[idx % SUMIE_CHART_COLORS.length]!
          ),
          borderColor: '#FBF9F3',
          borderWidth: 2,
          hoverOffset: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '64%',
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: TOOLTIP_BG,
          titleColor: TOOLTIP_TEXT,
          bodyColor: TOOLTIP_TEXT,
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            label: (ctx) => {
              const item = allocation[ctx.dataIndex];
              const pct = item ? ` (${item.sharePct.toFixed(1)}%)` : '';
              return ` ${ctx.label}: ${formatCurrency(Number(ctx.parsed))}${pct}`;
            },
          },
        },
      },
    },
  });
}
