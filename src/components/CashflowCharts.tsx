"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { apiFetch } from "@/lib/api";
import type { EChartsOption } from "echarts";
import EChart, { type EChartClickParams } from "@/components/EChart";
import ChartTransactionsModal, {
  type ChartTransactionSelection,
} from "@/components/ChartTransactionsModal";
import AllCategoriesModal from "@/components/AllCategoriesModal";
import {
  BarChart3,
  TrendingUp,
  PieChart as PieIcon,
  ArrowUpRight,
  ArrowDownLeft,
  Sparkles,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

const TOP_CATEGORY_LIMIT = 7;

export interface AnalyticsTrendItem {
  period: string;
  label: string;
  income: number;
  expense: number;
  net: number;
}

export interface AnalyticsCategoryItem {
  id: number | null;
  name: string;
  color: string;
  total: number;
  percentage: number;
}

export interface AnalyticsData {
  timeframe: string;
  range: {
    startDate: string;
    endDate: string;
  };
  summary: {
    totalIncome: number;
    totalExpense: number;
    net: number;
    savingsRate: number;
  };
  trend: AnalyticsTrendItem[];
  categories: AnalyticsCategoryItem[];
  incomeCategories?: AnalyticsCategoryItem[];
}

const EMPTY_TREND: AnalyticsTrendItem[] = [];
const EMPTY_CATEGORIES: AnalyticsCategoryItem[] = [];

export type ChartDateMode = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY" | "RANGE";

const MONTH_NAMES = [
  { value: "01", label: "January" },
  { value: "02", label: "February" },
  { value: "03", label: "March" },
  { value: "04", label: "April" },
  { value: "05", label: "May" },
  { value: "06", label: "June" },
  { value: "07", label: "July" },
  { value: "08", label: "August" },
  { value: "09", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
];

// Local-date helpers (never UTC) so the periode filters never shift by a day
const toISODate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const daysInMonthOf = (month: string) => {
  const [year, mon] = month.split("-").map(Number);
  return new Date(year, mon, 0).getDate();
};

const weekOfMonth = (isoDay: string) => `W${Math.min(Math.ceil(Number(isoDay.slice(8, 10)) / 7), 5)}`;

// A month with fewer weeks (e.g. February) must not keep a stale W5 selection
const clampWeekToMonth = (week: string, month: string) => {
  if (week === "LAST_7_DAYS") return week;
  const maxWeeks = Math.ceil(daysInMonthOf(month) / 7);
  return `W${Math.min(Number(week.replace("W", "")) || 1, maxWeeks)}`;
};

// Week ranges follow the same definition as the transaction history filter:
// W1 = 1-7, W2 = 8-14, W3 = 15-21, W4 = 22-28, W5 = 29-end of month.
const getWeekRange = (week: string, month: string) => {
  if (week === "LAST_7_DAYS") {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 6);
    return { start: toISODate(start), end: toISODate(end) };
  }
  const total = daysInMonthOf(month);
  const index = Math.min(Number(week.replace("W", "")) || 1, Math.ceil(total / 7));
  const startDay = (index - 1) * 7 + 1;
  const endDay = Math.min(index * 7, total);
  return {
    start: `${month}-${String(startDay).padStart(2, "0")}`,
    end: `${month}-${String(endDay).padStart(2, "0")}`,
  };
};

interface CashflowChartsProps {
  initialAnalytics?: AnalyticsData | null;
  hideAmount: boolean;
  formatRupiah: (val: number) => string;
  defaultDateMode?: ChartDateMode;
  defaultTab?: "cashflow" | "category";
  // Bumped by the parent after every transaction mutation so the charts re-fetch
  refreshKey?: number;
}

export default function CashflowCharts({
  initialAnalytics,
  hideAmount,
  formatRupiah,
  defaultDateMode = "DAILY",
  defaultTab = "category",
  refreshKey = 0,
}: CashflowChartsProps) {
  const [dateMode, setDateMode] = useState<ChartDateMode>(defaultDateMode);
  const [chartType, setChartType] = useState<"bar" | "area">("bar");
  const [activeTab, setActiveTab] = useState<"cashflow" | "category">(defaultTab);
  const [categoryType, setCategoryType] = useState<"EXPENSE" | "INCOME">("EXPENSE");
  const [data, setData] = useState<AnalyticsData | null>(initialAnalytics || null);
  const [loading, setLoading] = useState(false);
  const [isDark, setIsDark] = useState(true);
  const [isHoveringDoughnut, setIsHoveringDoughnut] = useState(false);
  const [isAllCategoriesOpen, setIsAllCategoriesOpen] = useState(false);
  const [chartSelection, setChartSelection] = useState<ChartTransactionSelection | null>(null);

  // Periode selection state (mirrors the transaction history date filter)
  const todayStr = useMemo(() => toISODate(new Date()), []);
  const [selectedDay, setSelectedDay] = useState(todayStr);
  const [selectedMonth, setSelectedMonth] = useState(todayStr.slice(0, 7));
  const [selectedWeek, setSelectedWeek] = useState(() => weekOfMonth(todayStr));
  const [selectedYear, setSelectedYear] = useState(todayStr.slice(0, 4));
  const [customStartDate, setCustomStartDate] = useState(`${todayStr.slice(0, 7)}-01`);
  const [customEndDate, setCustomEndDate] = useState(todayStr);

  const doughnutHoverRef = useRef(false);

  // Local tick bumped when the tab becomes visible again. Transactions may be
  // created elsewhere (mobile app, another tab), so the chart re-syncs on focus.
  const [syncTick, setSyncTick] = useState(0);
  const lastSyncRef = useRef(0);

  // Only touch React state when the hover flag actually flips (mousemove fires constantly).
  // Drives the center summary fade so the built-in tooltip stays readable.
  const setDoughnutHover = useCallback((next: boolean) => {
    if (doughnutHoverRef.current === next) return;
    doughnutHoverRef.current = next;
    setIsHoveringDoughnut(next);
  }, []);

  // Month & year dropdown values shared by the weekly/monthly filters
  const [curYearVal, curMonthVal] = useMemo(() => {
    const parts = (selectedMonth || todayStr.slice(0, 7)).split("-");
    return [parts[0] || todayStr.slice(0, 4), parts[1] || todayStr.slice(5, 7)];
  }, [selectedMonth, todayStr]);

  const availableYears = useMemo(() => {
    const currentYear = Number(todayStr.slice(0, 4));
    const years = Array.from({ length: 6 }, (_, i) => currentYear - i);
    if (!years.includes(Number(selectedYear))) years.push(Number(selectedYear));
    return years;
  }, [todayStr, selectedYear]);

  const weeksInSelectedMonth = useMemo(
    () => Math.ceil(daysInMonthOf(selectedMonth) / 7),
    [selectedMonth]
  );
  const weekOptions = useMemo(
    () => Array.from({ length: weeksInSelectedMonth }, (_, i) => `W${i + 1}`),
    [weeksInSelectedMonth]
  );

  const selectedMonthShortLabel = useMemo(() => {
    const found = MONTH_NAMES.find((m) => m.value === curMonthVal);
    return found ? found.label.slice(0, 3) : "Mo";
  }, [curMonthVal]);

  // Resolved range fed to the analytics endpoint
  const { start: startDate, end: endDate } = useMemo(() => {
    switch (dateMode) {
      case "WEEKLY":
        return getWeekRange(selectedWeek, selectedMonth);
      case "MONTHLY": {
        const lastDay = daysInMonthOf(selectedMonth);
        return {
          start: `${selectedMonth}-01`,
          end: `${selectedMonth}-${String(lastDay).padStart(2, "0")}`,
        };
      }
      case "YEARLY":
        return { start: `${selectedYear}-01-01`, end: `${selectedYear}-12-31` };
      case "RANGE": {
        const from = customStartDate || todayStr;
        const to = customEndDate || todayStr;
        return from <= to ? { start: from, end: to } : { start: to, end: from };
      }
      case "DAILY":
      default:
        return { start: selectedDay || todayStr, end: selectedDay || todayStr };
    }
  }, [dateMode, selectedDay, selectedWeek, selectedMonth, selectedYear, customStartDate, customEndDate, todayStr]);

  const handlePrevDay = () => {
    const d = new Date(`${selectedDay || todayStr}T00:00:00`);
    d.setDate(d.getDate() - 1);
    setSelectedDay(toISODate(d));
  };

  const handleNextDay = () => {
    const d = new Date(`${selectedDay || todayStr}T00:00:00`);
    d.setDate(d.getDate() + 1);
    setSelectedDay(toISODate(d));
  };

  const handlePrevMonth = () => {
    const [y, m] = (selectedMonth || todayStr.slice(0, 7)).split("-").map(Number);
    const prev = new Date(y, m - 2, 1);
    setSelectedMonth(`${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`);
  };

  const handleNextMonth = () => {
    const [y, m] = (selectedMonth || todayStr.slice(0, 7)).split("-").map(Number);
    const next = new Date(y, m, 1);
    setSelectedMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`);
  };

  const handleMonthChange = (month: string) => {
    setSelectedMonth(month);
    setSelectedWeek((prev) => clampWeekToMonth(prev, month));
  };

  const handleYearChange = (year: string) => handleMonthChange(`${year}-${curMonthVal}`);

  const handlePrevWeek = () => {
    if (selectedWeek === "LAST_7_DAYS") {
      setSelectedWeek(`W${weeksInSelectedMonth}`);
      return;
    }
    const index = weekOptions.indexOf(selectedWeek);
    if (index > 0) {
      setSelectedWeek(weekOptions[index - 1]);
      return;
    }
    // Step back into the previous month, landing on its last week
    const [y, m] = (selectedMonth || todayStr.slice(0, 7)).split("-").map(Number);
    const prev = new Date(y, m - 2, 1);
    const prevMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
    setSelectedMonth(prevMonth);
    setSelectedWeek(`W${Math.ceil(daysInMonthOf(prevMonth) / 7)}`);
  };

  const handleNextWeek = () => {
    if (selectedWeek === "LAST_7_DAYS") return;
    const index = weekOptions.indexOf(selectedWeek);
    if (index >= 0 && index < weekOptions.length - 1) {
      setSelectedWeek(weekOptions[index + 1]);
      return;
    }
    // Step forward into the next month, starting at its first week
    const [y, m] = (selectedMonth || todayStr.slice(0, 7)).split("-").map(Number);
    const next = new Date(y, m, 1);
    setSelectedMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`);
    setSelectedWeek("W1");
  };

  const handleThisWeek = () => {
    setSelectedMonth(todayStr.slice(0, 7));
    setSelectedWeek(weekOfMonth(todayStr));
  };

  // Detect current theme mode from document
  useEffect(() => {
    const updateTheme = () => {
      setIsDark(document.documentElement.classList.contains("dark"));
    };
    updateTheme();

    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const syncIfVisible = () => {
      if (document.visibilityState !== "visible") return;
      // focus and visibilitychange both fire when switching back to the tab,
      // so collapse them into a single re-fetch
      const now = Date.now();
      if (now - lastSyncRef.current < 500) return;
      lastSyncRef.current = now;
      setSyncTick((tick) => tick + 1);
    };
    window.addEventListener("focus", syncIfVisible);
    document.addEventListener("visibilitychange", syncIfVisible);
    return () => {
      window.removeEventListener("focus", syncIfVisible);
      document.removeEventListener("visibilitychange", syncIfVisible);
    };
  }, []);

  // Fetch analytics data whenever the resolved periode range changes, the parent
  // reports a mutation, or the tab regains visibility
  const loadedRangeRef = useRef<string | null>(null);
  useEffect(() => {
    let isCancelled = false;
    const rangeKey = `${startDate}|${endDate}`;
    // Shimmer only on first load or when the period changes; mutation refreshes
    // (refreshKey) and focus syncs revalidate silently in the background.
    const isBackgroundRefresh = loadedRangeRef.current === rangeKey;
    const fetchAnalytics = async () => {
      if (!isBackgroundRefresh) setLoading(true);
      try {
        const params = new URLSearchParams({ startDate, endDate });
        // no-store: the analytics numbers must never be served from the HTTP cache
        const res = await apiFetch(`/api/v1/analytics?${params.toString()}`, { cache: "no-store" });
        const json = await res.json();
        if (json.success && !isCancelled) {
          setData(json.data);
          loadedRangeRef.current = rangeKey;
        }
      } catch (err) {
        console.error("Failed to fetch analytics:", err);
      } finally {
        if (!isCancelled) setLoading(false);
      }
    };

    fetchAnalytics();
    return () => {
      isCancelled = true;
    };
  }, [startDate, endDate, refreshKey, syncTick]);

  const trend = data?.trend || EMPTY_TREND;
  const summary = data?.summary || { totalIncome: 0, totalExpense: 0, net: 0, savingsRate: 0 };
  const isIncomeView = categoryType === "INCOME";
  const categories = isIncomeView
    ? data?.incomeCategories || EMPTY_CATEGORIES
    : data?.categories || EMPTY_CATEGORIES;
  const activeTotal = isIncomeView ? summary.totalIncome : summary.totalExpense;

  // Group categories beyond TOP_CATEGORY_LIMIT into a single "Others" bucket
  // only when there are 2+ remaining categories (no point wrapping a single item).
  const { topCategories, otherCategories, otherTotal, otherPercentage, hasOtherBucket } = useMemo(() => {
    const hasOthers = categories.length > TOP_CATEGORY_LIMIT + 1;
    if (!hasOthers) {
      return {
        topCategories: categories,
        otherCategories: EMPTY_CATEGORIES,
        otherTotal: 0,
        otherPercentage: 0,
        hasOtherBucket: false,
      };
    }
    const top = categories.slice(0, TOP_CATEGORY_LIMIT);
    const rest = categories.slice(TOP_CATEGORY_LIMIT);
    const total = rest.reduce((sum, item) => sum + item.total, 0);
    const pct = activeTotal > 0 ? Math.round((total / activeTotal) * 1000) / 10 : 0;
    return {
      topCategories: top,
      otherCategories: rest,
      otherTotal: total,
      otherPercentage: pct,
      hasOtherBucket: true,
    };
  }, [categories, activeTotal]);

  const othersColor = isDark ? "#475569" : "#94a3b8";

  const doughnutSlices = useMemo(() => {
    const base = (hasOtherBucket ? topCategories : categories).map((category) => ({
      ...category,
      isOthers: false,
    }));
    if (hasOtherBucket) {
      base.push({
        id: null,
        name: `Others (${otherCategories.length})`,
        color: othersColor,
        total: otherTotal,
        percentage: otherPercentage,
        isOthers: true,
      });
    }
    return base;
  }, [hasOtherBucket, topCategories, categories, otherCategories.length, othersColor, otherTotal, otherPercentage]);

  const visibleCategories = hasOtherBucket ? topCategories : categories;

  const openCategoryDetail = useCallback(
    (category: AnalyticsCategoryItem) => {
      setChartSelection({
        kind: "category",
        title: category.name,
        color: category.color,
        startDate,
        endDate,
        type: categoryType,
        categoryId: category.id,
      });
    },
    [startDate, endDate, categoryType]
  );

  const handleTrendChartClick = useCallback(
    (params: EChartClickParams) => {
      if (typeof params.dataIndex !== "number") return;
      const item = trend[params.dataIndex];
      if (!item) return;

      let periodStart = item.period;
      let periodEnd = item.period;
      if (item.period.length === 7) {
        const lastDay = daysInMonthOf(item.period);
        periodStart = `${item.period}-01`;
        periodEnd = `${item.period}-${String(lastDay).padStart(2, "0")}`;
      }

      const type =
        params.seriesName === "Income"
          ? "INCOME"
          : params.seriesName === "Expense"
          ? "EXPENSE"
          : "ALL";

      setChartSelection({
        kind: "trend",
        title: item.label,
        color: type === "INCOME" ? "#10b981" : type === "EXPENSE" ? "#f43f5e" : "#6366f1",
        startDate: periodStart,
        endDate: periodEnd,
        type,
      });
    },
    [trend]
  );

  const handleDoughnutClick = useCallback(
    (params: EChartClickParams) => {
      if (typeof params.dataIndex !== "number") return;
      const slice = doughnutSlices[params.dataIndex];
      if (!slice) return;
      if (slice.isOthers) {
        setIsAllCategoriesOpen(true);
        return;
      }
      openCategoryDetail(slice);
    },
    [doughnutSlices, openCategoryDetail]
  );

  // Theme-aware colors
  const textColor = isDark ? "#94a3b8" : "#64748b";
  const gridColor = isDark ? "rgba(51, 65, 85, 0.45)" : "rgba(226, 232, 240, 0.8)";
  const tooltipBg = isDark ? "rgba(15, 23, 42, 0.95)" : "rgba(255, 255, 255, 0.95)";
  const tooltipBodyColor = isDark ? "#cbd5e1" : "#334155";
  const tooltipBorder = isDark ? "rgba(51, 65, 85, 0.8)" : "rgba(226, 232, 240, 0.8)";

  // Format compact for Y axis
  const formatCompact = useCallback((val: number) => {
    if (hideAmount) return "•••";
    if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(1)}B`;
    if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (val >= 1_000) return `${Math.round(val / 1_000)}K`;
    return `${val}`;
  }, [hideAmount]);

  const trendChartOptions = useMemo<EChartsOption>(() => {
    const labels = trend.map((item) => item.label);
    const tooltipAmount = (value: number) =>
      hideAmount ? "Rp \u2022\u2022\u2022\u2022\u2022\u2022" : formatRupiah(value);

    return {
      animationDuration: 400,
      grid: { left: 8, right: 12, top: 18, bottom: 50, containLabel: true },
      legend: {
        bottom: 0,
        icon: "circle",
        itemWidth: 9,
        itemHeight: 9,
        itemGap: 18,
        textStyle: { color: textColor, fontSize: 11, fontWeight: 600 },
      },
      tooltip: {
        trigger: "axis",
        renderMode: "richText",
        axisPointer: { type: chartType === "bar" ? "shadow" : "line" },
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipBodyColor, fontSize: 11 },
        formatter: (params: unknown) => {
          const points = (Array.isArray(params) ? params : [params]) as {
            axisValueLabel?: string;
            seriesName?: string;
            value?: number;
          }[];
          const income = Number(points.find((point) => point.seriesName === "Income")?.value || 0);
          const expense = Number(points.find((point) => point.seriesName === "Expense")?.value || 0);
          return [
            points[0]?.axisValueLabel || "",
            ...points.map((point) => `${point.seriesName}: ${tooltipAmount(Number(point.value || 0))}`),
            `Net: ${tooltipAmount(income - expense)}`,
          ].join("\n");
        },
      },
      xAxis: {
        type: "category",
        data: labels,
        boundaryGap: chartType === "bar",
        axisLine: { lineStyle: { color: gridColor } },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 10, interval: "auto", hideOverlap: true },
      },
      yAxis: {
        type: "value",
        axisLine: { show: false },
        axisLabel: { color: textColor, fontSize: 10, formatter: (value: number) => formatCompact(value) },
        splitLine: { lineStyle: { color: gridColor } },
      },
      series: [
        chartType === "bar"
          ? {
              name: "Income",
              type: "bar",
              data: trend.map((item) => item.income),
              barMaxWidth: 38,
              itemStyle: { color: "#10b981", borderRadius: [6, 6, 0, 0] },
              emphasis: { itemStyle: { color: "#34d399" } },
            }
          : {
              name: "Income",
              type: "line",
              data: trend.map((item) => item.income),
              smooth: 0.35,
              symbolSize: 8,
              lineStyle: { color: "#10b981", width: 4 },
              itemStyle: { color: "#10b981" },
              areaStyle: { color: "rgba(16, 185, 129, 0.18)" },
            },
        chartType === "bar"
          ? {
              name: "Expense",
              type: "bar",
              data: trend.map((item) => item.expense),
              barMaxWidth: 38,
              itemStyle: { color: "#f43f5e", borderRadius: [6, 6, 0, 0] },
              emphasis: { itemStyle: { color: "#fb7185" } },
            }
          : {
              name: "Expense",
              type: "line",
              data: trend.map((item) => item.expense),
              smooth: 0.35,
              symbolSize: 8,
              lineStyle: { color: "#f43f5e", width: 4 },
              itemStyle: { color: "#f43f5e" },
              areaStyle: { color: "rgba(244, 63, 94, 0.18)" },
            },
      ],
    };
  }, [trend, chartType, textColor, gridColor, tooltipBg, tooltipBodyColor, tooltipBorder, hideAmount, formatRupiah, formatCompact]);

  const doughnutOptions = useMemo<EChartsOption>(() => ({
    animationDuration: 450,
    tooltip: {
      trigger: "item",
      renderMode: "richText",
      backgroundColor: tooltipBg,
      borderColor: tooltipBorder,
      borderWidth: 1,
      textStyle: { color: tooltipBodyColor, fontSize: 11 },
      formatter: (param: unknown) => {
        const point = param as { name?: string; value?: number; dataIndex?: number };
        const value = Number(point.value || 0);
        const percentage = activeTotal > 0
          ? ((value / activeTotal) * 100).toFixed(1)
          : "0";
        const amountText = hideAmount ? "Rp \u2022\u2022\u2022\u2022\u2022\u2022" : formatRupiah(value);
        const slice = typeof point.dataIndex === "number" ? doughnutSlices[point.dataIndex] : undefined;
        const flowLabel = isIncomeView ? "inflow" : "outflow";
        const hint = slice?.isOthers ? "\nClick to view other categories" : "";
        return `${point.name || ""}: ${amountText} \u00b7 ${percentage}% of total ${flowLabel}${hint}`;
      },
    },
    series: [{
      type: "pie",
      radius: ["65%", "90%"],
      center: ["50%", "50%"],
      avoidLabelOverlap: false,
      label: { show: false },
      labelLine: { show: false },
      itemStyle: { borderColor: isDark ? "#0f172a" : "#ffffff", borderWidth: 2 },
      emphasis: { scale: true, scaleSize: 12 },
      data: doughnutSlices.map((slice) => ({
        name: slice.name,
        value: slice.total,
        itemStyle: { color: slice.color },
      })),
    }],
  }), [doughnutSlices, isDark, tooltipBg, tooltipBodyColor, tooltipBorder, hideAmount, formatRupiah, activeTotal, isIncomeView]);

  return (
    <div className="rounded-3xl bg-white border border-slate-200 dark:bg-slate-900/80 dark:border-slate-800 shadow-sm p-4 sm:p-5 space-y-4 transition">
      {/* Top Controls Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <BarChart3 className="w-4 h-4" />
            </span>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tracking-tight">
              Cashflow Charts & Analytics
            </h2>
            {loading && (
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
            )}
          </div>
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Visualization of income, expense, and savings trends (Click chart to view transactions)
          </p>
        </div>

        {/* View tabs & chart type switcher */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Active Tab: Cashflow vs Categories */}
          <div className="flex w-full sm:w-auto rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-950 p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveTab("cashflow")}
              className={`flex flex-1 sm:flex-none items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg transition cursor-pointer ${
                activeTab === "cashflow"
                  ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white"
                  : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Cashflow Trend</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("category")}
              className={`flex flex-1 sm:flex-none items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg transition cursor-pointer ${
                activeTab === "category"
                  ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white"
                  : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              }`}
            >
              <PieIcon className="w-3.5 h-3.5" />
              <span>Category</span>
            </button>
          </div>

          {/* Chart Type (Bar / Area) for cashflow, In / Out switch for category */}
          {activeTab === "cashflow" ? (
            <div className="flex w-full sm:w-auto rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-950 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setChartType("bar")}
                className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  chartType === "bar"
                    ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white"
                    : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                }`}
                title="Bar Chart View"
              >
                Bar
              </button>
              <button
                type="button"
                onClick={() => setChartType("area")}
                className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  chartType === "area"
                    ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white"
                    : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                }`}
                title="Smooth Area Trend View"
              >
                Area
              </button>
            </div>
          ) : (
            <div
              role="group"
              aria-label="Category flow type"
              className="relative flex w-full sm:w-auto items-center p-0.5 rounded-xl bg-slate-100 border border-slate-200 dark:bg-slate-950 dark:border-slate-800 select-none"
            >
              <span
                aria-hidden="true"
                className={`absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-lg shadow-sm transition-all duration-300 ease-out ${
                  isIncomeView
                    ? "translate-x-full bg-emerald-500"
                    : "translate-x-0 bg-rose-500"
                }`}
              />
              <button
                type="button"
                aria-pressed={!isIncomeView}
                onClick={() => {
                  setCategoryType("EXPENSE");
                  setDoughnutHover(false);
                }}
                className={`relative z-10 flex flex-1 sm:flex-none items-center justify-center gap-1 sm:w-16 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors duration-300 cursor-pointer ${
                  !isIncomeView
                    ? "text-white"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                <ArrowDownLeft className="w-3.5 h-3.5" />
                <span>Out</span>
              </button>
              <button
                type="button"
                aria-pressed={isIncomeView}
                onClick={() => {
                  setCategoryType("INCOME");
                  setDoughnutHover(false);
                }}
                className={`relative z-10 flex flex-1 sm:flex-none items-center justify-center gap-1 sm:w-16 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors duration-300 cursor-pointer ${
                  isIncomeView
                    ? "text-white"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span>In</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Periode Filter: Daily / Weekly / Monthly / Yearly / Range */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2.5">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 mr-1">
          <Calendar className="w-3.5 h-3.5 text-emerald-500" />
          Periode:
        </span>

        <div className="flex items-center overflow-x-auto scrollbar-none max-w-full rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-950 p-0.5 text-xs font-semibold">
          {([
            { id: "DAILY", label: "Daily" },
            { id: "WEEKLY", label: "Weekly" },
            { id: "MONTHLY", label: "Monthly" },
            { id: "YEARLY", label: "Yearly" },
            { id: "RANGE", label: "Range" },
          ] as { id: ChartDateMode; label: string }[]).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setDateMode(item.id)}
              className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer shrink-0 ${
                dateMode === item.id
                  ? "bg-emerald-500 text-white shadow-sm font-bold"
                  : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {dateMode === "DAILY" && (
          <div className="flex items-center gap-1.5 animate-in fade-in duration-200">
            <button
              type="button"
              onClick={handlePrevDay}
              className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              title="Previous Day"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <input
              type="date"
              value={selectedDay}
              onChange={(e) => setSelectedDay(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-xl bg-slate-100 border border-slate-200 dark:bg-slate-950 dark:border-slate-800 dark:text-white focus:outline-none focus:border-emerald-500 font-semibold cursor-pointer"
            />
            <button
              type="button"
              onClick={handleNextDay}
              className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              title="Next Day"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDay(todayStr)}
              className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
            >
              Today
            </button>
          </div>
        )}

        {dateMode === "WEEKLY" && (
          <div className="flex flex-wrap items-center gap-1.5 animate-in fade-in duration-200">
            <button
              type="button"
              onClick={handlePrevWeek}
              className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              title="Previous Week"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="relative">
              <select
                value={selectedWeek}
                onChange={(e) => setSelectedWeek(e.target.value)}
                className="px-3 py-1.5 pr-7 text-xs rounded-xl bg-slate-100 border border-slate-200 dark:bg-slate-950 dark:border-slate-800 dark:text-white focus:outline-none focus:border-emerald-500 font-semibold cursor-pointer appearance-none"
              >
                <option value="LAST_7_DAYS">Last 7 Days (Rolling)</option>
                {weekOptions.map((week) => {
                  const index = Number(week.replace("W", ""));
                  const startDay = (index - 1) * 7 + 1;
                  const endDay = Math.min(index * 7, daysInMonthOf(selectedMonth));
                  return (
                    <option key={week} value={week}>
                      {`Week ${index} (${startDay} - ${endDay} ${selectedMonthShortLabel})`}
                    </option>
                  );
                })}
              </select>
              <ChevronDown className="w-3.5 h-3.5 absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            </div>

            <div className="relative">
              <select
                value={curMonthVal}
                onChange={(e) => handleMonthChange(`${curYearVal}-${e.target.value}`)}
                className="px-3 py-1.5 pr-7 text-xs rounded-xl bg-slate-100 border border-slate-200 dark:bg-slate-950 dark:border-slate-800 dark:text-white focus:outline-none focus:border-emerald-500 font-semibold cursor-pointer appearance-none"
              >
                {MONTH_NAMES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            </div>

            <div className="relative">
              <select
                value={curYearVal}
                onChange={(e) => handleYearChange(e.target.value)}
                className="px-3 py-1.5 pr-7 text-xs rounded-xl bg-slate-100 border border-slate-200 dark:bg-slate-950 dark:border-slate-800 dark:text-white focus:outline-none focus:border-emerald-500 font-semibold cursor-pointer appearance-none"
              >
                {availableYears.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            </div>

            <button
              type="button"
              onClick={handleNextWeek}
              className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              title="Next Week"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleThisWeek}
              className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
            >
              This Week
            </button>
          </div>
        )}

        {dateMode === "MONTHLY" && (
          <div className="flex flex-wrap items-center gap-1.5 animate-in fade-in duration-200">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              title="Previous Month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="relative">
              <select
                value={curMonthVal}
                onChange={(e) => handleMonthChange(`${curYearVal}-${e.target.value}`)}
                className="px-3 py-1.5 pr-7 text-xs rounded-xl bg-slate-100 border border-slate-200 dark:bg-slate-950 dark:border-slate-800 dark:text-white focus:outline-none focus:border-emerald-500 font-semibold cursor-pointer appearance-none"
              >
                {MONTH_NAMES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            </div>

            <div className="relative">
              <select
                value={curYearVal}
                onChange={(e) => handleYearChange(e.target.value)}
                className="px-3 py-1.5 pr-7 text-xs rounded-xl bg-slate-100 border border-slate-200 dark:bg-slate-950 dark:border-slate-800 dark:text-white focus:outline-none focus:border-emerald-500 font-semibold cursor-pointer appearance-none"
              >
                {availableYears.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            </div>

            <button
              type="button"
              onClick={handleNextMonth}
              className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              title="Next Month"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setSelectedMonth(todayStr.slice(0, 7))}
              className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
            >
              Current Month
            </button>
          </div>
        )}

        {dateMode === "YEARLY" && (
          <div className="flex items-center gap-2 animate-in fade-in duration-200">
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-xl bg-slate-100 border border-slate-200 dark:bg-slate-950 dark:border-slate-800 dark:text-white focus:outline-none focus:border-emerald-500 font-semibold cursor-pointer"
            >
              {availableYears.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        )}

        {dateMode === "RANGE" && (
          <div className="flex flex-wrap items-center gap-2 animate-in fade-in duration-200">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span>From:</span>
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-xl bg-slate-100 border border-slate-200 dark:bg-slate-950 dark:border-slate-800 dark:text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span>To:</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-xl bg-slate-100 border border-slate-200 dark:bg-slate-950 dark:border-slate-800 dark:text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        )}
      </div>

      {/* Summary KPI Badges for Current Period */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="px-3 py-2.5 rounded-2xl bg-emerald-500/5 border border-emerald-500/15 dark:bg-emerald-500/10 dark:border-emerald-500/20">
          <div className="flex items-center justify-between text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
            <span>Income</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </div>
          <div className="text-sm sm:text-base font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
            {hideAmount ? "Rp ••••••" : formatRupiah(summary.totalIncome)}
          </div>
        </div>

        <div className="px-3 py-2.5 rounded-2xl bg-rose-500/5 border border-rose-500/15 dark:bg-rose-500/10 dark:border-rose-500/20">
          <div className="flex items-center justify-between text-[11px] font-medium text-rose-700 dark:text-rose-400">
            <span>Expense</span>
            <ArrowDownLeft className="w-3.5 h-3.5" />
          </div>
          <div className="text-sm sm:text-base font-bold text-rose-600 dark:text-rose-400 mt-0.5">
            {hideAmount ? "Rp ••••••" : formatRupiah(summary.totalExpense)}
          </div>
        </div>

        <div className="px-3 py-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 dark:bg-slate-950/70 dark:border-slate-800/80">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Net Cashflow
          </div>
          <div
            className={`text-sm sm:text-base font-bold mt-0.5 ${
              summary.net >= 0
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-rose-600 dark:text-rose-400"
            }`}
          >
            {hideAmount ? "Rp ••••••" : formatRupiah(summary.net)}
          </div>
        </div>

        <div className="px-3 py-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 dark:bg-slate-950/70 dark:border-slate-800/80">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span>Savings Rate</span>
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
          </div>
          <div className="text-sm sm:text-base font-bold text-slate-900 dark:text-white mt-0.5">
            {summary.savingsRate}%
          </div>
        </div>
      </div>

      {/* Main Chart Area */}
      {activeTab === "cashflow" ? (
        <div className="w-full h-64 md:h-[23rem] relative select-none">
          {trend.length === 0 ? (
            <div className="h-full flex items-center justify-center text-slate-400 text-sm">
              No transaction data for this time range.
            </div>
          ) : (
            <EChart option={trendChartOptions} onChartClick={handleTrendChartClick} />
          )}
        </div>
      ) : (
        /* CATEGORY BREAKDOWN TAB (ECHARTS DOUGHNUT + RANKED LIST) */
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-5 items-center">
            {/* Doughnut Chart with Center Summary */}
            <div
              className="md:col-span-5 flex items-center justify-center relative select-none"
              onMouseLeave={() => setDoughnutHover(false)}
            >
              <div className="relative aspect-square w-60 max-w-full sm:w-72 md:w-80 lg:w-[21.5rem] flex items-center justify-center">
                {categories.length === 0 ? (
                  <div className="text-slate-400 text-sm">
                    {isIncomeView ? "No income yet" : "No expenses yet"}
                  </div>
                ) : (
                  <>
                    <EChart
                      option={doughnutOptions}
                      onSliceHover={setDoughnutHover}
                      onChartClick={handleDoughnutClick}
                    />

                    {/* Center Info Overlay - fades out on hover so the built-in tooltip stays readable */}
                    <div
                      className={`absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none p-4 transition-opacity duration-200 ${
                        isHoveringDoughnut ? "opacity-0" : "opacity-100"
                      }`}
                    >
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {isIncomeView ? "Total Inflow" : "Total Outflow"}
                      </span>
                      <span className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white mt-0.5">
                        {hideAmount ? "Rp ••••••" : formatRupiah(activeTotal)}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {categories.length} Categories
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Category Ranked Progress List */}
            <div className="md:col-span-7 md:h-[23rem] overflow-y-auto flex flex-col justify-center space-y-1.5">
            {categories.length === 0 ? (
              <div className="py-8 text-center text-slate-400 text-sm">
                {isIncomeView
                  ? "No category income data yet."
                  : "No category expense data yet."}
              </div>
            ) : (
              <>
                {visibleCategories.map((c, i) => (
                  <button
                    key={c.id ?? `uncat-${i}`}
                    type="button"
                    onClick={() => openCategoryDetail(c)}
                    className="w-full text-left px-2.5 py-1.5 rounded-xl bg-slate-50/70 border border-slate-200/60 dark:bg-slate-950/60 dark:border-slate-800/60 space-y-1 transition hover:bg-slate-100 hover:border-slate-300 dark:hover:bg-slate-800/80 dark:hover:border-slate-700 cursor-pointer"
                    title={`View ${c.name} transactions`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: c.color }}
                        />
                        <span className="truncate max-w-[180px]">{c.name}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {hideAmount ? "Rp •••••" : formatRupiah(c.total)}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 w-12 text-right font-semibold">
                          {c.percentage}%
                        </span>
                      </div>
                    </div>
                    {/* Progress bar */}
                    <div className="w-full h-1.5 rounded-full bg-slate-200/60 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.min(c.percentage, 100)}%`,
                          backgroundColor: c.color,
                        }}
                      />
                    </div>
                  </button>
                ))}

                {hasOtherBucket && (
                  <button
                    type="button"
                    onClick={() => setIsAllCategoriesOpen(true)}
                    className="w-full text-left px-2.5 py-1.5 rounded-xl bg-slate-50/40 border border-dashed border-slate-300 dark:bg-slate-950/40 dark:border-slate-700 space-y-1 transition hover:bg-slate-100 hover:border-slate-400 dark:hover:bg-slate-800/60 dark:hover:border-slate-600 cursor-pointer"
                    title="View other categories"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 font-semibold text-slate-600 dark:text-slate-300">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: othersColor }}
                        />
                        <span>Others ({otherCategories.length} categories)</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-700 dark:text-slate-200">
                          {hideAmount ? "Rp •••••" : formatRupiah(otherTotal)}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 w-12 text-right font-semibold">
                          {otherPercentage}%
                        </span>
                      </div>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-200/60 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.min(otherPercentage, 100)}%`,
                          backgroundColor: othersColor,
                        }}
                      />
                    </div>
                  </button>
                )}
              </>
            )}
            </div>
          </div>
      )}

      <AllCategoriesModal
        isOpen={isAllCategoriesOpen}
        onClose={() => setIsAllCategoriesOpen(false)}
        categories={otherCategories}
        startRank={TOP_CATEGORY_LIMIT + 1}
        title={isIncomeView ? "Other Income Categories" : "Other Expense Categories"}
        totalLabel="Others Total"
        totalAmount={otherTotal}
        totalPercentage={otherPercentage}
        startDate={startDate}
        endDate={endDate}
        hideAmount={hideAmount}
        formatRupiah={formatRupiah}
        onSelectCategory={(category) => {
          setIsAllCategoriesOpen(false);
          openCategoryDetail(category);
        }}
      />

      <ChartTransactionsModal
        key={
          chartSelection
            ? `${chartSelection.kind}-${chartSelection.categoryId ?? "none"}-${chartSelection.startDate}-${chartSelection.endDate}-${chartSelection.type}`
            : "closed"
        }
        selection={chartSelection}
        onClose={() => setChartSelection(null)}
        hideAmount={hideAmount}
        formatRupiah={formatRupiah}
        refreshKey={refreshKey}
      />
    </div>
  );
}
