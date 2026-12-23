'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { apiClient } from '@/lib/api-client';
import { alarmLabels, LiveStatus } from './realtime';
const date = new Intl.DateTimeFormat('tr-TR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Europe/Istanbul',
});
type Alarm = {
  id: string;
  unitName: string;
  alarmType: string;
  lastSeenAt: string;
  status: string;
  occurrenceCount: number;
  total: number;
};
const labels: Record<string, string> = {
  OPEN: 'Açık',
  ACKNOWLEDGED: 'Onaylandı',
  CLOSED: 'Kapalı',
  PENDING: 'Sırada',
  PROCESSING: 'Hazırlanıyor',
  COMPLETED: 'Hazır',
  FAILED: 'Başarısız',
};
export function Badge({ value }: { value: string }) {
  return <span className={'op-badge ' + value}>{labels[value] ?? value}</span>;
}
export function Pager({
  page,
  change,
  next,
}: {
  page: number;
  change: (n: number) => void;
  next: boolean;
}) {
  return (
    <div className="op-pager">
      <button
        className="table-button"
        disabled={page === 1}
        onClick={() => change(page - 1)}
      >
        Önceki
      </button>
      {page}. sayfa
      <button
        className="table-button"
        disabled={!next}
        onClick={() => change(page + 1)}
      >
        Sonraki
      </button>
    </div>
  );
}
export function Alarms({ operator }: { operator: boolean }) {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const client = useQueryClient();
  const list = useQuery({
    queryKey: ['alarms', status, page],
    queryFn: () =>
      apiClient<Alarm[]>(
        '/alarms?page=' + page + (status ? '&status=' + status : ''),
      ),
  });
  const action = useMutation({
    mutationFn: (path: string) => apiClient(path, { method: 'POST' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['alarms'] });
      void client.invalidateQueries({ queryKey: ['overview'] });
    },
  });
  return (
    <section className="resource-page">
      <header className="resource-page-header">
        <div>
          <p className="eyebrow">İzleme</p>
          <h1 className="page-title">Alarmlar</h1>
        </div>
        <LiveStatus />
      </header>
      <div className="op-panel">
        <div className="op-filters">
          {['', 'OPEN', 'ACKNOWLEDGED', 'CLOSED'].map((s) => (
            <button
              key={s}
              aria-pressed={s === status}
              onClick={() => {
                setStatus(s);
                setPage(1);
              }}
            >
              {labels[s] ?? 'Tümü'}
            </button>
          ))}
          <button onClick={() => list.refetch()}>Yenile</button>
        </div>
        {action.isError && <p role="alert">{action.error.message}</p>}
        {list.isPending ? (
          <p>Alarmlar yükleniyor…</p>
        ) : list.isError ? (
          <p role="alert">{list.error.message}</p>
        ) : !list.data.length ? (
          <p>Bu görünümde alarm yok.</p>
        ) : (
          <div className="op-scroll">
            <table>
              <thead>
                <tr>
                  <th>Birim</th>
                  <th>Tür</th>
                  <th>Son aşım</th>
                  <th>Tekrar</th>
                  <th>Durum</th>
                  {operator && <th>İşlem</th>}
                </tr>
              </thead>
              <tbody>
                {list.data.map((a) => (
                  <tr key={a.id}>
                    <td>{a.unitName}</td>
                    <td>{alarmLabels[a.alarmType] ?? a.alarmType}</td>
                    <td>{date.format(new Date(a.lastSeenAt))}</td>
                    <td>{a.occurrenceCount}</td>
                    <td>
                      <Badge value={a.status} />
                    </td>
                    {operator && (
                      <td>
                        {a.status !== 'CLOSED' && (
                          <button
                            className="table-button"
                            disabled={action.isPending}
                            onClick={() =>
                              action.mutate(
                                '/alarms/' +
                                  a.id +
                                  (a.status === 'OPEN' ? '/ack' : '/close'),
                              )
                            }
                          >
                            {a.status === 'OPEN' ? 'Onayla' : 'Kapat'}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager
          page={page}
          change={setPage}
          next={page * 20 < (list.data?.[0]?.total ?? 0)}
        />
      </div>
    </section>
  );
}
type Summary = {
  critical: number;
  warning: number;
  offline: number;
  latest: (Alarm & { actual: string; threshold: string })[];
};
export function Overview() {
  const { data, isError, refetch } = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiClient<Summary>('/alarms/overview'),
  });
  if (isError)
    return (
      <button className="table-button" onClick={() => refetch()}>
        Özet alınamadı · Yeniden dene
      </button>
    );
  return (
    <section aria-label="Operasyon özeti">
      <div className="op-metrics">
        <Link href="/alarms">
          <span>Kritik alarm</span>
          <b>{data?.critical ?? '—'}</b>
          <small>Tekrarlayan açık alarmlar</small>
        </Link>
        <Link href="/alarms">
          <span>Uyarı</span>
          <b>{data?.warning ?? '—'}</b>
          <small>Tek oluşumlu açık alarmlar</small>
        </Link>
        <Link href="/instant-values">
          <span>Haberleşmeyen sayaç</span>
          <b>{data?.offline ?? '—'}</b>
          <small>Son 30 dakikada veri yok</small>
        </Link>
      </div>
      <div className="op-panel">
        <h2>Son aşımlar</h2>
        {!data
          ? 'Özet yükleniyor…'
          : !data.latest.length
            ? 'Henüz aşım yok.'
            : data.latest.map((a) => (
                <div className="op-record" key={a.id}>
                  <strong>{a.unitName}</strong>
                  <span>{alarmLabels[a.alarmType] ?? a.alarmType}</span>
                  <span>
                    {Number(a.actual).toLocaleString('tr-TR')} /{' '}
                    {Number(a.threshold).toLocaleString('tr-TR')}{' '}
                    {['IMPORT', 'EXPORT'].includes(a.alarmType) ? 'kW' : '%'}
                  </span>
                  <time>{date.format(new Date(a.lastSeenAt))}</time>
                </div>
              ))}
      </div>
    </section>
  );
}
