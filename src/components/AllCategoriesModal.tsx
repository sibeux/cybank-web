"use client";

import React, { useEffect } from "react";
import { X, Calendar, Layers } from "lucide-react";
import { useScrollLock } from "@/lib/useScrollLock";
import type { AnalyticsCategoryItem } from "@/components/CashflowCharts";

interface AllCategoriesModalProps {
  isOpen: boolean;
  onClose: () => void;
  categories: AnalyticsCategoryItem[];
  startRank?: number;
  title?: string;
  totalLabel?: string;
  totalAmount: number;
  totalPercentage?: number;
  startDate: string;
  endDate: string;
  hideAmount: boolean;
  formatRupiah: (val: number) => string;
  onSelectCategory: (category: AnalyticsCategoryItem) => void;
}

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

export default function AllCategoriesModal({
  isOpen,
  onClose,
  categories,
  startRank = 1,
  title = "Other Expense Categories",
  totalLabel = "Others Total",
  totalAmount,
  totalPercentage,
  startDate,
  endDate,
  hideAmount,
  formatRupiah,
  onSelectCategory,
}: AllCategoriesModalProps) {
  useScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="w-full max-w-xl max-h-[85vh] flex flex-col rounded-3xl bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-800 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="p-1.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
                <Layers className="w-4 h-4" />
              </span>
              <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                {title}
              </h3>
              <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 shrink-0">
                {categories.length}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                {formatDateRangeLabel(startDate, endDate)}
              </span>
              <span>
                {totalLabel}:{" "}
                <strong className="text-rose-600 dark:text-rose-400">
                  {hideAmount ? "Rp •••••" : formatRupiah(totalAmount)}
                </strong>
                {typeof totalPercentage === "number" && (
                  <span className="ml-1 font-mono text-[11px]">({totalPercentage}%)</span>
                )}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-white dark:hover:bg-slate-800 transition cursor-pointer shrink-0"
            aria-label="Close categories modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Ranked Categories List */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-2.5">
          {categories.map((c, i) => (
            <button
              key={c.id ?? `uncat-${i}`}
              type="button"
              onClick={() => onSelectCategory(c)}
              className="w-full text-left p-3 rounded-2xl bg-slate-50/70 border border-slate-200/60 dark:bg-slate-950/60 dark:border-slate-800/60 space-y-1.5 transition hover:bg-slate-100 hover:border-slate-300 dark:hover:bg-slate-800/80 dark:hover:border-slate-700 cursor-pointer"
              title={`View ${c.name} transactions`}
            >
              <div className="flex items-center justify-between text-xs gap-2">
                <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200 min-w-0">
                  <span className="text-[11px] font-mono text-slate-400 w-5 shrink-0">
                    {startRank + i}.
                  </span>
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: c.color }}
                  />
                  <span className="truncate">{c.name}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-bold text-slate-900 dark:text-white">
                    {hideAmount ? "Rp •••••" : formatRupiah(c.total)}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 w-12 text-right font-semibold">
                    {c.percentage}%
                  </span>
                </div>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-200/60 dark:bg-slate-800 overflow-hidden">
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
        </div>
      </div>
    </div>
  );
}
