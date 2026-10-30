import React, { useState, useEffect } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const PAGE_SIZES = [10, 15, 25, 50, 100];

// Client-side pagination over an already-filtered list.
// Goes back to page 1 whenever `resetKey` changes (e.g. filters/tab).
export function usePagination(items, initialSize = 15, resetKey = '') {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialSize);

  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);

  useEffect(() => { setPage(1); }, [resetKey, pageSize]);

  const start = (currentPage - 1) * pageSize;
  return {
    pageItems: items.slice(start, start + pageSize),
    page: currentPage,
    setPage,
    pageSize,
    setPageSize,
    total,
    totalPages,
    from: total === 0 ? 0 : start + 1,
    to: Math.min(start + pageSize, total)
  };
}

export default function Pagination({ pager }) {
  const { page, setPage, pageSize, setPageSize, total, totalPages, from, to } = pager;

  return (
    <div className="bg-slate-50 px-4 py-3 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-500 gap-3">
      <span>
        Showing <span className="font-semibold text-slate-900">{from}-{to}</span> of{' '}
        <span className="font-semibold text-slate-900">{total}</span> entries
      </span>

      <div className="flex items-center space-x-3">
        <select
          value={pageSize}
          onChange={(e) => setPageSize(Number(e.target.value))}
          className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs shadow-sm"
        >
          {PAGE_SIZES.map(n => (
            <option key={n} value={n}>{n} / page</option>
          ))}
        </select>
        <button
          onClick={() => setPage(Math.max(1, page - 1))}
          disabled={page <= 1}
          className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40 hover:bg-slate-100 shadow-sm"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="px-1">
          Page <span className="font-semibold text-slate-900">{page}</span> of {totalPages}
        </span>
        <button
          onClick={() => setPage(Math.min(totalPages, page + 1))}
          disabled={page >= totalPages}
          className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40 hover:bg-slate-100 shadow-sm"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
