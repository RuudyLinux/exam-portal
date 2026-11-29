import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { CONTROL } from './Field';
import { Skeleton } from './Display';
import { EmptyState } from './EmptyState';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  sortable?: boolean;
  className?: string;
}

export interface SortState {
  key: string;
  dir: 'asc' | 'desc';
}

export interface PaginationState {
  page: number;
  limit: number;
  total: number;
  onPageChange: (page: number) => void;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  empty?: { title: string; hint?: string; icon?: ReactNode; action?: ReactNode };
  search?: { value: string; onChange: (value: string) => void; placeholder?: string };
  toolbar?: ReactNode;
  sort?: SortState;
  onSortChange?: (sort: SortState) => void;
  pagination?: PaginationState;
  onRowClick?: (row: T) => void;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  error,
  empty,
  search,
  toolbar,
  sort,
  onSortChange,
  pagination,
  onRowClick,
}: DataTableProps<T>) {
  const hasToolbar = Boolean(search || toolbar);

  return (
    <div className="bg-surface border-border rounded-card shadow-card overflow-hidden border">
      {hasToolbar ? (
        <div className="border-border flex flex-wrap items-center gap-3 border-b px-4 py-3">
          {search ? (
            <label className="relative min-w-48 flex-1 sm:max-w-xs">
              <span className="sr-only">{search.placeholder ?? 'Search'}</span>
              <Search className="text-ink-subtle pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
              <input
                type="search"
                value={search.value}
                placeholder={search.placeholder ?? 'Search…'}
                onChange={(e) => search.onChange(e.target.value)}
                className={cn(CONTROL, 'border-border h-9 pl-9')}
              />
            </label>
          ) : null}
          {toolbar ? <div className="flex flex-wrap items-center gap-2">{toolbar}</div> : null}
        </div>
      ) : null}

      <div data-table-scroll className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-surface-muted text-ink-muted text-left text-xs font-semibold tracking-wide uppercase">
            <tr>
              {columns.map((col) => {
                const active = sort?.key === col.key;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={
                      active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined
                    }
                    className={cn('px-4 py-2.5 font-semibold whitespace-nowrap', col.className)}
                  >
                    {col.sortable && onSortChange ? (
                      <button
                        type="button"
                        className="hover:text-ink inline-flex items-center gap-1 uppercase"
                        onClick={() =>
                          onSortChange({
                            key: col.key,
                            dir: active && sort.dir === 'asc' ? 'desc' : 'asc',
                          })
                        }
                      >
                        {col.header}
                        {active ? (
                          sort.dir === 'asc' ? (
                            <ArrowUp className="h-3 w-3" />
                          ) : (
                            <ArrowDown className="h-3 w-3" />
                          )
                        ) : null}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {rows && rows.length > 0
              ? rows.map((row) => (
                  <tr
                    key={rowKey(row)}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={cn(
                      'transition-colors duration-150',
                      onRowClick
                        ? 'hover:bg-surface-muted cursor-pointer'
                        : 'hover:bg-surface-muted/60',
                    )}
                  >
                    {columns.map((col) => (
                      <td key={col.key} className={cn('text-ink px-4 py-3', col.className)}>
                        {col.cell(row)}
                      </td>
                    ))}
                  </tr>
                ))
              : null}
          </tbody>
        </table>

        {loading && !rows ? (
          <div data-testid="table-skeleton" className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-5 w-full" />
            ))}
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="text-danger px-4 py-8 text-center text-sm">
            {error}
          </p>
        ) : null}

        {!loading && !error && rows && rows.length === 0 ? (
          <EmptyState
            title={empty?.title ?? 'Nothing here yet'}
            hint={empty?.hint}
            icon={empty?.icon}
            action={empty?.action}
          />
        ) : null}
      </div>

      {pagination ? <Pagination {...pagination} /> : null}
    </div>
  );
}

export function Pagination({ page, limit, total, onPageChange }: PaginationState) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return (
    <div className="border-border text-ink-muted flex items-center justify-between gap-3 border-t px-4 py-2.5 text-sm">
      <span className="tabular-nums">
        {total} {total === 1 ? 'record' : 'records'}
      </span>
      <div className="flex items-center gap-2">
        <span className="tabular-nums">
          Page {page} of {pages}
        </span>
        <button
          type="button"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="border-border hover:bg-surface-sunken rounded-control border p-1.5 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Next page"
          disabled={page >= pages}
          onClick={() => onPageChange(page + 1)}
          className="border-border hover:bg-surface-sunken rounded-control border p-1.5 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
