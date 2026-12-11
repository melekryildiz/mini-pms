'use client';

import Link from 'next/link';
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useState,
} from 'react';

import { apiClient } from '@/lib/api-client';

import type {
  GetUnitRootsResponse,
  SearchUnitsByCodeResponse,
  UnitNavigationNode,
} from '@/types/resources';

import { TopologyTreeNode } from './topology-tree-node';

/**
 * Topoloji ekranının ana bileşeni.
 */
export function TopologyBrowser({
  listActions,
  listLabel,
  renderActions,
}: {
  listActions?: ReactNode;
  listLabel?: string;
  renderActions?: (unit: UnitNavigationNode) => ReactNode;
}) {
  const [roots, setRoots] = useState<UnitNavigationNode[]>([]);

  const [loadingRoots, setLoadingRoots] = useState(true);

  const [rootError, setRootError] = useState('');

  const [searchTerm, setSearchTerm] = useState('');
  const [searchField, setSearchField] = useState<'code' | 'name'>('code');

  const [searchResults, setSearchResults] = useState<
    UnitNavigationNode[] | null
  >(null);

  const [searching, setSearching] = useState(false);

  const [searchError, setSearchError] = useState('');

  /**
   * Yalnız root seviyesini yükler.
   */
  const loadRoots = useCallback(async () => {
    setLoadingRoots(true);
    setRootError('');

    try {
      const response = await apiClient<GetUnitRootsResponse>(
        '/units/navigation/roots',
      );

      setRoots(response.data);
    } catch (requestError) {
      setRootError(
        requestError instanceof Error
          ? requestError.message
          : 'Topoloji kök birimleri yüklenemedi.',
      );
    } finally {
      setLoadingRoots(false);
    }
  }, []);

  /**
   * Component tarayıcıya ilk kez yerleştiğinde yalnız root isteği yapılır.
   */
  useEffect(() => {
    void loadRoots();
  }, [loadRoots]);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const normalizedTerm = searchTerm.trim();

    /**
     * Boş aramayı backend'e göndermiyoruz.
     *
     * DTO backend sınırında yine validation yapacak; bu kontrol yalnızca
     * kullanıcıya daha hızlı geri bildirim sağlar.
     */
    if (!normalizedTerm) {
      setSearchError('Aramak için bir kod veya ad girin.');
      setSearchResults(null);
      return;
    }

    setSearching(true);
    setSearchError('');

    try {
      const query = new URLSearchParams({
        [searchField]: normalizedTerm,
        limit: '20',
      });

      const response = await apiClient<SearchUnitsByCodeResponse>(
        `/units/navigation/search?${query.toString()}`,
      );

      setSearchResults(response.data);
    } catch (requestError) {
      setSearchResults(null);
      setSearchError(
        requestError instanceof Error
          ? requestError.message
          : 'Birim araması yapılamadı.',
      );
    } finally {
      setSearching(false);
    }
  }

  function clearSearch() {
    setSearchTerm('');
    setSearchResults(null);
    setSearchError('');
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <section aria-label="Birim arama" className="topology-search-card">
        <div>
          <h2>Birim ara</h2>
        </div>

        <form
          className="topology-search-form"
          onSubmit={(event) => void search(event)}
        >
          <label htmlFor="unit-search">
            {searchField === 'code' ? 'Birim kodu' : 'Birim adı'}
          </label>

          <div className="topology-search-controls">
            <input
              autoComplete="off"
              id="unit-search"
              maxLength={searchField === 'code' ? 64 : 120}
              disabled={searching}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder={
                searchField === 'code'
                  ? 'Örn. TR-TEST'
                  : 'Örn. Test Transformatörü'
              }
              type="search"
              value={searchTerm}
            />

            <select
              aria-label="Arama alanı"
              disabled={searching}
              value={searchField}
              onChange={(event) => {
                setSearchField(event.target.value === 'name' ? 'name' : 'code');
                clearSearch();
              }}
            >
              <option value="code">Kod</option>
              <option value="name">Ad</option>
            </select>

            <button
              className="primary-action"
              disabled={searching}
              type="submit"
            >
              {searching ? 'Aranıyor…' : 'Ara'}
            </button>
          </div>
        </form>

        {searchError && (
          <p className="form-alert" role="alert">
            {searchError}
          </p>
        )}

        {searchResults !== null && (
          <div className="topology-search-results">
            <div className="section-heading">
              <h3>Arama sonuçları</h3>

              <button
                className="table-button"
                onClick={clearSearch}
                disabled={searching}
                type="button"
              >
                Temizle
              </button>
            </div>

            {searchResults.length === 0 ? (
              <p className="empty-state">Aramayla eşleşen birim bulunamadı.</p>
            ) : (
              <ul>
                {searchResults.map((unit) => (
                  <li key={unit.id}>
                    <Link
                      className="topology-search-result"
                      href={`/units/${unit.id}`}
                    >
                      <span>
                        <strong>{unit.code}</strong>
                        <small>{unit.name}</small>
                      </span>

                      <span aria-hidden="true">→</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <div className="topology-tree-card">
        <div className="section-heading">
          <div>
            {listLabel && <p className="eyebrow">{listLabel}</p>}
            <h1>Birim listesi</h1>
          </div>

          <div className="row-actions">
            <button
              className="table-button"
              disabled={loadingRoots}
              onClick={() => void loadRoots()}
              type="button"
            >
              Yenile
            </button>
            {listActions}
          </div>
        </div>

        {rootError ? (
          <div>
            <p className="form-alert" role="alert">
              {rootError}
            </p>

            <button
              className="table-button"
              onClick={() => void loadRoots()}
              type="button"
            >
              Tekrar dene
            </button>
          </div>
        ) : loadingRoots ? (
          <p className="empty-state">Kök birimler yükleniyor…</p>
        ) : roots.length === 0 ? (
          <p className="empty-state">Kök birim bulunamadı.</p>
        ) : (
          <div style={{ paddingInline: 'var(--topology-list-inset, 22px)' }}>
            <div className="topology-tree-header">ID</div>
            <ul
              aria-label="Birim topoloji ağacı"
              className="topology-tree"
              role="tree"
              style={{ margin: 0, padding: '0 0 10px' }}
            >
              {roots.map((root) => (
                <TopologyTreeNode
                  key={root.id}
                  node={root}
                  renderActions={renderActions}
                />
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
