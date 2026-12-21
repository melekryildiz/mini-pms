'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { LiveStatus } from '@/components/live/realtime';
import { Badge, Pager } from '@/components/live/operations';
import type { PaginatedResult, Unit } from '@/types/resources';

type Row = {
  reportRequestId: string;
  unitId: string;
  reportType: string;
  status: string;
  errorMessage: string | null;
  requestedAt: string;
  metadata: { period?: string; startDate?: string; endDate?: string };
};
const post = (body: object) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
export default function ReportsPage() {
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [monthly, setMonthly] = useState(true);
  const [unitId, setUnitId] = useState('');
  const [start, setStart] = useState('');
  const units = useQuery({
    queryKey: ['report-units'],
    queryFn: async () => {
      const all: Unit[] = [];
      for (let p = 1; ; p++) {
        const result = await apiClient<PaginatedResult<Unit>>(
          '/units?is_active=true&sortBy=id&sortOrder=ASC&limit=100&page=' + p,
        );
        all.push(...result.data);
        if (!result.data.length || all.length >= result.total) return all;
      }
    },
  });
  const list = useQuery({
    queryKey: ['reports', page],
    queryFn: () =>
      apiClient<{ items: Row[] }>(
        '/report-requests/list',
        post({ page, pageSize: 20 }),
      ),
  });
  const create = useMutation({
    mutationFn: (body: object) =>
      apiClient<{ reportRequestId: string }>('/report-requests', post(body)),
    onSuccess: () => {
      setPage(1);
      void client.invalidateQueries({ queryKey: ['reports'] });
    },
  });
  return (
    <section className="resource-page">
      <header className="resource-page-header">
        <div>
          <p className="eyebrow">İzleme</p>
          <h1 className="page-title">Raporlar</h1>
        </div>
        <LiveStatus />
      </header>
      <div className="op-panel">
        <h2>Rapor oluştur</h2>
        <form
          className="op-form"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            create.mutate(
              monthly
                ? {
                    unitId,
                    reportType: 'MONTHLY_REACTIVE',
                    period: form.get('period'),
                  }
                : {
                    unitId,
                    reportType: 'LIMIT_EXCEEDANCE',
                    startDate: start,
                    endDate: form.get('endDate'),
                  },
            );
          }}
        >
          <label>
            Rapor türü
            <select
              value={monthly ? 'pdf' : 'excel'}
              onChange={(e) => setMonthly(e.target.value === 'pdf')}
            >
              <option value="pdf">Aylık reaktif · PDF</option>
              <option value="excel">Limit aşımları · Excel</option>
            </select>
          </label>
          <label>
            Birim
            <select
              required
              value={unitId}
              onChange={(e) => setUnitId(e.target.value)}
            >
              <option value="">Birim seç</option>
              {units.data?.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.code} · {u.name}
                </option>
              ))}
            </select>
          </label>
          {monthly ? (
            <label>
              Dönem
              <input required type="month" name="period" />
            </label>
          ) : (
            <>
              <label>
                Başlangıç
                <input
                  type="date"
                  required
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
              </label>
              <label>
                Bitiş (hariç)
                <input
                  required
                  type="date"
                  name="endDate"
                  min={
                    start
                      ? new Date(Date.parse(start + 'T00:00:00Z') + 86400000)
                          .toISOString()
                          .slice(0, 10)
                      : undefined
                  }
                />
              </label>
            </>
          )}
          <button
            className="primary-button"
            disabled={create.isPending || !unitId}
          >
            {create.isPending ? 'Gönderiliyor…' : 'Talep oluştur'}
          </button>
        </form>
        {units.isError && <p role="alert">Birimler yüklenemedi.</p>}
        {create.isError && <p role="alert">{create.error.message}</p>}
        {create.isSuccess && (
          <p role="status">
            #{create.data.reportRequestId} numaralı talep kaydedildi.
          </p>
        )}
      </div>
      <div className="op-panel">
        <div className="op-record">
          <h2>Rapor talepleri</h2>
          <button className="table-button" onClick={() => list.refetch()}>
            Yenile
          </button>
        </div>
        {list.isPending ? (
          <p>Raporlar yükleniyor…</p>
        ) : list.isError ? (
          <p role="alert">{list.error.message}</p>
        ) : !list.data.items.length ? (
          <p>Bu sayfada talep yok.</p>
        ) : (
          <div className="op-scroll">
            <table>
              <thead>
                <tr>
                  <th>Talep</th>
                  <th>Birim</th>
                  <th>Rapor</th>
                  <th>Dönem</th>
                  <th>Durum</th>
                  <th>Dosya</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((row) => (
                  <tr key={row.reportRequestId}>
                    <td>
                      #{row.reportRequestId}
                      <small>
                        {new Date(row.requestedAt).toLocaleString('tr-TR', {
                          timeZone: 'Europe/Istanbul',
                        })}
                      </small>
                    </td>
                    <td>
                      {units.data?.find((u) => u.id === row.unitId)?.name ??
                        '#' + row.unitId}
                    </td>
                    <td>
                      {row.reportType === 'MONTHLY_REACTIVE'
                        ? 'Aylık reaktif · PDF'
                        : 'Aşımlar · Excel'}
                    </td>
                    <td>
                      {row.metadata.period ??
                        [row.metadata.startDate, row.metadata.endDate].join(
                          ' – ',
                        )}
                    </td>
                    <td>
                      <Badge value={row.status} />
                      {row.errorMessage && <small>{row.errorMessage}</small>}
                    </td>
                    <td>
                      {row.status === 'COMPLETED' ? (
                        <a
                          className="table-button"
                          href={
                            '/api/gateway/report-requests/' +
                            row.reportRequestId +
                            '/file'
                          }
                          download
                        >
                          İndir
                        </a>
                      ) : (
                        <button className="table-button" disabled>
                          İndir
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager
          page={page}
          change={setPage}
          next={list.data?.items.length === 20}
        />
      </div>
    </section>
  );
}
