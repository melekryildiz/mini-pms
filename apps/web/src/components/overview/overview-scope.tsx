'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Network, Search, X } from 'lucide-react';
import { Pagination } from '@/components/resources/pagination';
import { apiClient } from '@/lib/api-client';
import type {
  GetUnitChildrenResponse,
  GetUnitPathResponse,
  GetUnitRootsResponse,
  SearchUnitsByCodeResponse,
} from '@/types/resources';
import styles from './overview.module.css';

const PAGE_SIZE = 10;

export function OverviewScope({
  unitId,
  onSelect,
}: {
  unitId: string | null;
  onSelect: (unitId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [parent, setParent] = useState<string | null>(null);
  const [term, setTerm] = useState('');
  const [field, setField] = useState<'code' | 'name'>('code');
  const [search, setSearch] = useState<{
    field: 'code' | 'name';
    term: string;
  } | null>(null);
  const [page, setPage] = useState(1);

  const path = useQuery({
    queryKey: ['overview-unit-path', unitId],
    enabled: unitId !== null,
    queryFn: ({ signal }) =>
      apiClient<GetUnitPathResponse>(`/units/${unitId}/path`, { signal }),
  });
  const picker = useQuery({
    queryKey: ['overview-scope-picker', parent, search, search ? 1 : page],
    enabled: open,
    queryFn: async ({ signal }) => {
      if (search) {
        const query = new URLSearchParams({
          [search.field]: search.term,
          limit: '30',
        });
        return await apiClient<SearchUnitsByCodeResponse>(
          `/units/navigation/search?${query}`,
          { signal },
        );
      }
      if (parent) {
        return await apiClient<GetUnitChildrenResponse>(
          `/units/${parent}/navigation-children?page=${page}`,
          { signal },
        );
      }
      return await apiClient<GetUnitRootsResponse>(
        `/units/navigation/roots?page=${page}`,
        {
          signal,
        },
      );
    },
  });
  const pathItems = path.data?.data ?? [];
  const items = picker.data?.data ?? [];
  const hasNext =
    picker.data && 'hasNext' in picker.data && picker.data.hasNext;
  const visiblePage = Math.min(
    page,
    Math.max(1, Math.ceil(items.length / PAGE_SIZE)),
  );
  const selectedName =
    unitId === null
      ? 'Tüm organizasyon'
      : (pathItems.at(-1)?.name ?? 'Seçili birim');

  function select(id: string | null) {
    onSelect(id);
    setOpen(false);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    const normalized = term.trim();
    setSearch(normalized ? { field, term: normalized } : null);
  }

  function browse(id: string | null) {
    setParent(id);
    setSearch(null);
    setTerm('');
    setPage(1);
  }

  return (
    <div className={styles.scope}>
      <button
        type="button"
        className={styles.control}
        aria-expanded={open}
        aria-controls="overview-scope-picker"
        onClick={() => {
          if (!open) browse(unitId);
          setOpen(!open);
        }}
      >
        <Network size={16} aria-hidden="true" />
        <span>{selectedName}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <section
          id="overview-scope-picker"
          className={styles.picker}
          aria-label="Organizasyon birimi seç"
        >
          <button
            className="table-button"
            type="button"
            onClick={() => select(null)}
          >
            Tüm organizasyon
          </button>
          {(parent !== null || search !== null || term !== '') && (
            <button
              className={`table-button ${styles.clearScopeFilter}`}
              type="button"
              onClick={() => browse(null)}
            >
              <X size={14} aria-hidden="true" />
              Filtreyi temizle
            </button>
          )}
          <form onSubmit={submit} className={styles.searchForm}>
            <input
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              aria-label="Birim ara"
              placeholder="Birim ara"
              maxLength={field === 'code' ? 64 : 120}
            />
            <select
              aria-label="Birim arama alanı"
              value={field}
              onChange={(event) =>
                setField(event.target.value === 'name' ? 'name' : 'code')
              }
            >
              <option value="code">Kod</option>
              <option value="name">Ad</option>
            </select>
            <button className="table-button" type="submit" aria-label="Ara">
              <Search size={16} aria-hidden="true" />
            </button>
          </form>
          {picker.isPending && <p>Yükleniyor…</p>}
          {picker.isError && <p role="alert">{picker.error.message}</p>}
          {picker.isSuccess && items.length === 0 && <p>Birim bulunamadı.</p>}
          <ul className={styles.pickerList}>
            {(search
              ? items.slice(
                  (visiblePage - 1) * PAGE_SIZE,
                  visiblePage * PAGE_SIZE,
                )
              : items
            ).map((unit) => (
              <li key={unit.id}>
                <button type="button" onClick={() => select(unit.id)}>
                  <strong>{unit.name}</strong>
                  <small>{unit.code}</small>
                </button>
                {unit.hasChildren && (
                  <button
                    type="button"
                    onClick={() => browse(unit.id)}
                    aria-label={`${unit.name} alt birimleri`}
                  >
                    <ChevronRight size={17} aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {!search && (page > 1 || hasNext) && (
            <div className={styles.pickerPages}>
              <button
                className="table-button"
                type="button"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                Önceki
              </button>
              <span>Sayfa {page}</span>
              <button
                className="table-button"
                type="button"
                disabled={!hasNext}
                onClick={() => setPage(page + 1)}
              >
                Sonraki
              </button>
            </div>
          )}
          {search && items.length > PAGE_SIZE && (
            <Pagination
              page={visiblePage}
              pageSize={PAGE_SIZE}
              total={items.length}
              onPageChange={setPage}
            />
          )}
        </section>
      )}
      {pathItems.length > 0 && (
        <nav aria-label="Seçili birimin yolu" className={styles.breadcrumb}>
          <button type="button" onClick={() => select(null)}>
            Tüm organizasyon
          </button>
          {pathItems.map((unit, index) => (
            <span key={unit.id}>
              <ChevronRight size={12} aria-hidden="true" />
              {index === pathItems.length - 1 ? (
                <Link aria-current="page" href={`/units/${unit.id}`}>
                  {unit.code}
                </Link>
              ) : (
                <button type="button" onClick={() => select(unit.id)}>
                  {unit.code}
                </button>
              )}
            </span>
          ))}
        </nav>
      )}
    </div>
  );
}
