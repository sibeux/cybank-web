"use client";

import React, { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { CategoryIcon } from "@/components/CategoryIcon";
import { useScrollLock } from "@/lib/useScrollLock";
import {
  X,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowRightLeft,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Calendar,
  Wallet,
  CreditCard,
  Tag,
  User,
  FileText,
  Receipt,
  ChevronDown,
  ChevronUp,
  AlertCircle,
} from "lucide-react";

export type ChartTxFilterType = "ALL" | "INCOME" | "EXPENSE";

export interface ChartTransactionSelection {
  kind: "category" | "trend";
  title: string;
  color?: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  type: ChartTxFilterType;
  categoryId?: number | null;
  periodLabel?: string;
}

interface ApiTransaction {
  id: number;
  amount: number;
  type: "EXPENSE" | "INCOME" | "TRANSFER";
  paymentType?: string | null;
  note?: string | null;
  payee?: string | null;
  labels?: string | null;
  transactionDate: string;
  accountName: string;
  transferToAccountName?: string | null;
  category?: {
    id: number;
    name: string;
    icon?: string | null;
    color?: string | null;
  } | null;
}

interface ChartTransactionsModalProps {
  selection: ChartTransactionSelection | null;
  onClose: () => void;
  hideAmount: boolean;
  formatRupiah: (val: number) => string;
  refreshKey?: number;
}

const PAGE_LIMIT = 20;

const formatTxDateTime = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatDateRangeLabel = (start: string, end: string) => {
  const fmt = (iso: string) => {
    const d = new Date(`${iso}T00:00:00`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };
  return start === end ? fmt(start) : `${fmt(start)} – ${fmt(end)}`;
};

export default function ChartTransactionsModal({
  selection,
  onClose,
  hideAmount,
  formatRupiah,
  refreshKey = 0,
}: ChartTransactionsModalProps) {
  const isOpen = Boolean(selection);
  useScrollLock(isOpen);

  const [typeFilter, setTypeFilter] = useState<ChartTxFilterType>(selection?.type ?? "ALL");
  const [page, setPage] = useState(1);
  const [transactions, setTransactions] = useState<ApiTransaction[]>([]);
  const [summary, setSummary] = useState({ totalIncome: 0, totalExpense: 0, totalTransfer: 0, net: 0 });
  const [pagination, setPagination] = useState({ page: 1, limit: PAGE_LIMIT, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedTxId, setExpandedTxId] = useState<number | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const loadedQueryRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selection) return;
    let isCancelled = false;
    const queryKey = JSON.stringify([selection, page, typeFilter]);
    // Silent revalidation when only refreshKey changed (background sync).
    const isBackgroundRefresh = loadedQueryRef.current === queryKey;

    const loadTransactions = async () => {
      if (!isBackgroundRefresh) setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: String(PAGE_LIMIT),
          startDate: selection.startDate,
          endDate: selection.endDate,
          sortBy: "date",
          sortOrder: "desc",
        });

        if (typeFilter !== "ALL") {
          params.set("type", typeFilter);
        }

        if (selection.kind === "category") {
          if (selection.categoryId === null || selection.categoryId === undefined) {
            params.set("uncategorized", "1");
          } else {
            params.set("categoryId", String(selection.categoryId));
          }
        }

        const res = await apiFetch(`/api/v1/transactions?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || json.message || "Failed to load transactions");
        }

        if (isCancelled) return;
        loadedQueryRef.current = queryKey;
        setTransactions(Array.isArray(json.data) ? json.data : []);
        setSummary(
          json.summary || { totalIncome: 0, totalExpense: 0, totalTransfer: 0, net: 0 }
        );
        setPagination(
          json.pagination || { page: 1, limit: PAGE_LIMIT, total: 0, totalPages: 1 }
        );
      } catch (err) {
        console.error("Failed to fetch chart transactions:", err);
        if (!isCancelled) {
          setError(err instanceof Error ? err.message : "Failed to load transactions");
        }
      } finally {
        if (!isCancelled) setLoading(false);
      }
    };

    loadTransactions();
    return () => {
      isCancelled = true;
    };
  }, [selection, page, typeFilter, refreshKey, retryTick]);

  if (!selection) return null;

  const maskedAmount = "Rp ••••••";
  const accentColor =
    selection.color ||
    (typeFilter === "INCOME"
      ? "#10b981"
      : typeFilter === "EXPENSE"
      ? "#f43f5e"
      : "#6366f1");

  const activeTotal =
    typeFilter === "INCOME"
      ? summary.totalIncome
      : typeFilter === "EXPENSE"
      ? summary.totalExpense
      : summary.totalIncome - summary.totalExpense;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Transaction details for ${selection.title}`}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-3xl bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-800 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span
                className="w-3 h-3 rounded-full shrink-0"
                style={{ backgroundColor: accentColor }}
              />
              <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                {selection.title}
              </h3>
              <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 shrink-0">
                {selection.kind === "category" ? "Category" : "Period"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                {selection.periodLabel || formatDateRangeLabel(selection.startDate, selection.endDate)}
              </span>
              <span className="inline-flex items-center gap-1">
                <Receipt className="w-3.5 h-3.5" />
                {pagination.total} transaction{pagination.total === 1 ? "" : "s"}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-white dark:hover:bg-slate-800 transition cursor-pointer shrink-0"
            aria-label="Close transaction details"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filter & Summary Bar */}
        <div className="px-5 py-3 bg-slate-50/80 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          {selection.kind === "trend" ? (
            <div className="flex items-center rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 p-0.5 text-xs font-semibold">
              {(["ALL", "INCOME", "EXPENSE"] as ChartTxFilterType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setTypeFilter(t);
                    setPage(1);
                    setExpandedTxId(null);
                  }}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    typeFilter === t
                      ? t === "INCOME"
                        ? "bg-emerald-500 text-white shadow-sm"
                        : t === "EXPENSE"
                        ? "bg-rose-500 text-white shadow-sm"
                        : "bg-slate-900 text-white dark:bg-slate-700 shadow-sm"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                  }`}
                >
                  {t === "ALL" ? "All" : t === "INCOME" ? "Income" : "Expense"}
                </button>
              ))}
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
              <ArrowDownLeft className="w-3.5 h-3.5" />
              Expense Transactions
            </span>
          )}

          <div className="text-right">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
              {typeFilter === "ALL" ? "Net Total" : typeFilter === "INCOME" ? "Total Income" : "Total Expense"}
            </span>
            <span
              className={`text-sm font-extrabold ${
                typeFilter === "INCOME"
                  ? "text-emerald-600 dark:text-emerald-400"
                  : typeFilter === "EXPENSE"
                  ? "text-rose-600 dark:text-rose-400"
                  : activeTotal >= 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-rose-600 dark:text-rose-400"
              }`}
            >
              {hideAmount ? maskedAmount : formatRupiah(activeTotal)}
            </span>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400 text-sm">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-500" />
              <span>Loading transactions...</span>
            </div>
          ) : error ? (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
              <div className="p-3 rounded-2xl bg-rose-500/10 text-rose-500">
                <AlertCircle className="w-6 h-6" />
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300">{error}</p>
              <button
                type="button"
                onClick={() => setRetryTick((t) => t + 1)}
                className="px-4 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold transition cursor-pointer"
              >
                Try Again
              </button>
            </div>
          ) : transactions.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-sm">
              No transactions found for this selection.
            </div>
          ) : (
            transactions.map((tx) => {
              const isExpanded = expandedTxId === tx.id;
              const isIncome = tx.type === "INCOME";
              const isTransfer = tx.type === "TRANSFER";
              const badgeColor =
                tx.category?.color ||
                (isIncome ? "#10b981" : isTransfer ? "#3b82f6" : "#f43f5e");
              const title =
                tx.note?.trim() ||
                tx.payee?.trim() ||
                tx.category?.name ||
                (isTransfer ? "Transfer" : isIncome ? "Income" : "Expense");

              return (
                <div
                  key={tx.id}
                  className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 overflow-hidden transition hover:border-slate-300 dark:hover:border-slate-700"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedTxId(isExpanded ? null : tx.id)}
                    className="w-full px-3.5 py-3 flex items-center gap-3 text-left cursor-pointer"
                  >
                    {/* Icon */}
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: `${badgeColor}1a`,
                        color: badgeColor,
                      }}
                    >
                      {tx.category?.icon ? (
                        <CategoryIcon name={tx.category.icon} className="w-5 h-5" />
                      ) : isIncome ? (
                        <ArrowUpRight className="w-5 h-5" />
                      ) : isTransfer ? (
                        <ArrowRightLeft className="w-5 h-5" />
                      ) : (
                        <ArrowDownLeft className="w-5 h-5" />
                      )}
                    </div>

                    {/* Title & Meta */}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {title}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        <span className="truncate max-w-[140px]">
                          {tx.category?.name || "Uncategorized"}
                        </span>
                        <span>•</span>
                        <span className="truncate max-w-[140px]">
                          {isTransfer && tx.transferToAccountName
                            ? `${tx.accountName} → ${tx.transferToAccountName}`
                            : tx.accountName}
                        </span>
                        <span className="hidden sm:inline">•</span>
                        <span className="hidden sm:inline">
                          {formatTxDateTime(tx.transactionDate)}
                        </span>
                      </div>
                    </div>

                    {/* Amount & Chevron */}
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-right">
                        <span
                          className={`text-sm font-bold block ${
                            isIncome
                              ? "text-emerald-600 dark:text-emerald-400"
                              : isTransfer
                              ? "text-blue-600 dark:text-blue-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {hideAmount
                            ? maskedAmount
                            : `${isIncome ? "+" : isTransfer ? "" : "-"}${formatRupiah(tx.amount)}`}
                        </span>
                        <span className="text-[10px] text-slate-400 sm:hidden">
                          {formatTxDateTime(tx.transactionDate)}
                        </span>
                      </div>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      )}
                    </div>
                  </button>

                  {/* Expandable Detail */}
                  {isExpanded && (
                    <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/50 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div className="flex items-start gap-2">
                        <Wallet className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                        <div>
                          <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                            Account
                          </span>
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {isTransfer && tx.transferToAccountName
                              ? `${tx.accountName} → ${tx.transferToAccountName}`
                              : tx.accountName}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-start gap-2">
                        <Calendar className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                        <div>
                          <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                            Date & Time
                          </span>
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {formatTxDateTime(tx.transactionDate)}
                          </span>
                        </div>
                      </div>

                      {tx.paymentType && (
                        <div className="flex items-start gap-2">
                          <CreditCard className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                              Payment Type
                            </span>
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {tx.paymentType}
                            </span>
                          </div>
                        </div>
                      )}

                      {tx.payee && (
                        <div className="flex items-start gap-2">
                          <User className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                              Payee
                            </span>
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {tx.payee}
                            </span>
                          </div>
                        </div>
                      )}

                      {tx.labels && (
                        <div className="flex items-start gap-2 sm:col-span-2">
                          <Tag className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                              Labels
                            </span>
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {tx.labels}
                            </span>
                          </div>
                        </div>
                      )}

                      {tx.note && (
                        <div className="flex items-start gap-2 sm:col-span-2">
                          <FileText className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                              Note
                            </span>
                            <span className="font-medium text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                              {tx.note}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Pagination Footer */}
        {pagination.totalPages > 1 && (
          <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs shrink-0 bg-slate-50/50 dark:bg-slate-950/40">
            <span className="text-slate-500 dark:text-slate-400">
              Page <strong className="text-slate-800 dark:text-slate-200">{pagination.page}</strong> of{" "}
              <strong className="text-slate-800 dark:text-slate-200">{pagination.totalPages}</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => {
                  setPage((p) => Math.max(1, p - 1));
                  setExpandedTxId(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                disabled={page >= pagination.totalPages || loading}
                onClick={() => {
                  setPage((p) => Math.min(pagination.totalPages, p + 1));
                  setExpandedTxId(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer disabled:cursor-not-allowed"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
