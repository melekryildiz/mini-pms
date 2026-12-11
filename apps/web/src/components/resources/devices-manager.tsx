'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { can } from '@/lib/permissions';
import type { AppRole } from '@/types/auth';
import type { Device, PaginatedResult, Unit } from '@/types/resources';
import { Pagination } from './pagination';
import { DeleteConfirmation, SuccessNotice } from './resource-feedback';

const PAGE_SIZE = 10;
export function DevicesManager({
  roles,
  successMessage,
}: {
  roles: AppRole[];
  successMessage?: string;
}) {
  const [result, setResult] = useState<PaginatedResult<Device>>({
    data: [],
    total: 0,
  });
  const [units, setUnits] = useState<Unit[]>([]);
  const [page, setPage] = useState(1);
  const [unitFilter, setUnitFilter] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [pendingDelete, setPendingDelete] = useState<Device | null>(null);
  // Cihaz listesi ile seçim kutusunda kullanılan birimleri paralel istiyoruz.
  // Cihaz filtreleri API'ye gider; frontend yalnızca dönen sayfayı gösterir.
  const load = useCallback(async () => {
    setLoading(true);
    setMessage('');
    const query = new URLSearchParams({
      page: String(page),
      limit: String(PAGE_SIZE),
    });
    if (unitFilter) query.set('organization_unit_id', unitFilter);
    if (activeFilter) query.set('is_active', activeFilter);
    try {
      const [devices, unitResult] = await Promise.all([
        apiClient<PaginatedResult<Device>>(`/devices?${query}`),
        apiClient<PaginatedResult<Unit>>(
          '/units?page=1&limit=100&is_active=true',
        ),
      ]);
      setResult(devices);
      setUnits(unitResult.data);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'Cihazlar yüklenemedi.',
      );
    } finally {
      setLoading(false);
    }
  }, [activeFilter, page, unitFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function remove(device: Device) {
    await apiClient(`/devices/${device.id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <section className="resource-page">
      <div className="resource-page-header">
        <div>
          <p className="eyebrow">
            {can(roles, 'resource:create') ? 'Yönetim' : 'İzleme'}
          </p>
          <h1 className="page-title">Cihazlar</h1>
          <p className="muted">
            Sayaçları sunucu tarafında filtreleyin ve yönetin.
          </p>
        </div>
        {/* UI kontrolü yanlışlıkla işlem denemesini önler; backend yine rolü doğrular. */}
        {can(roles, 'resource:create') && (
          <Link className="primary-action" href="/devices/new">
            <span aria-hidden="true">+</span> Yeni cihaz
          </Link>
        )}
      </div>
      {successMessage && (
        <SuccessNotice key={successMessage} message={successMessage} />
      )}
      <div className="toolbar">
        <label>
          Birim
          <select
            value={unitFilter}
            onChange={(event) => {
              setPage(1);
              setUnitFilter(event.target.value);
            }}
          >
            <option value="">Tümü</option>
            {units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.code} — {unit.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Durum
          <select
            value={activeFilter}
            onChange={(event) => {
              setPage(1);
              setActiveFilter(event.target.value);
            }}
          >
            <option value="">Tümü</option>
            <option value="true">Aktif</option>
            <option value="false">Pasif</option>
          </select>
        </label>
      </div>
      {message && <p className="form-alert">{message}</p>}
      <div className="table-card">
        {loading ? (
          <p className="empty-state">Cihazlar yükleniyor…</p>
        ) : result.data.length === 0 ? (
          <p className="empty-state">Cihaz bulunamadı.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Seri no</th>
                  <th>Birim kodu</th>
                  <th>Rol</th>
                  <th>Çarpan</th>
                  <th>Durum</th>
                  <th>İşlemler</th>
                </tr>
              </thead>
              <tbody>
                {result.data.map((device) => (
                  <tr key={device.id}>
                    <td>{device.serial_no}</td>
                    <td>{device.organization_unit_code ?? '—'}</td>
                    <td>{device.role}</td>
                    <td>{device.multiplier}</td>
                    <td>
                      <span
                        className={
                          device.is_active ? 'status active' : 'status'
                        }
                      >
                        {device.is_active ? 'Aktif' : 'Pasif'}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        {can(roles, 'resource:update') && (
                          <Link
                            className="table-button"
                            href={`/devices/${encodeURIComponent(device.id)}/edit`}
                          >
                            Düzenle
                          </Link>
                        )}
                        {can(roles, 'resource:delete') && (
                          <button
                            className="table-button danger"
                            onClick={() => setPendingDelete(device)}
                            type="button"
                          >
                            <span className="delete-icon" aria-hidden="true" />{' '}
                            Sil
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={result.total}
          onPageChange={setPage}
        />
      </div>
      {pendingDelete && (
        <DeleteConfirmation
          description={`${pendingDelete.serial_no} seri numaralı cihaz silinecek.`}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => remove(pendingDelete)}
        />
      )}
    </section>
  );
}
