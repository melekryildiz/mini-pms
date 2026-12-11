'use client';

import { type CSSProperties, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Pagination } from '@/components/resources/pagination';
import { InstantUnitSelector } from '@/components/monitoring/instant-unit-selector';
import { apiClient } from '@/lib/api-client';
import { hasAnyRole } from '@/lib/permissions';
import type { AppRole } from '@/types/auth';
import styles from './reactive-analysis.module.css';

const TABLE_PAGE_SIZE = 15;

type PeriodType = 'INTERVAL' | 'DAY' | 'MONTH';

type ReportPoint = {
  periodStart: string;
  inductiveRatio: string | null;
  capacitiveRatio: string | null;
  inductiveLimit: string | null;
  capacitiveLimit: string | null;
};

type ReactiveReport = {
  unitId: string;
  periodType: PeriodType;
  points: ReportPoint[];
};

type RecalculationSummary = {
  month: string;
  requestedPeriods: number;
  queuedPeriods: number;
  alreadyPendingOrRunning: number;
};

const series = [
  {
    key: 'inductiveRatio',
    label: 'Endüktif oran',
    color: 'var(--chart-inductive)',
    limit: false,
  },
  {
    key: 'capacitiveRatio',
    label: 'Kapasitif oran',
    color: 'var(--chart-capacitive)',
    limit: false,
  },
  {
    key: 'inductiveLimit',
    label: 'Endüktif limit',
    color: 'var(--chart-inductive-limit)',
    limit: true,
  },
  {
    key: 'capacitiveLimit',
    label: 'Kapasitif limit',
    color: 'var(--chart-capacitive-limit)',
    limit: true,
  },
] as const;

const periodFormatters: Record<PeriodType, Intl.DateTimeFormat> = {
  MONTH: new Intl.DateTimeFormat('tr-TR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }),
  DAY: new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }),
  INTERVAL: new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }),
};

function formatPeriod(periodStart: string, periodType: PeriodType) {
  return periodFormatters[periodType].format(new Date(periodStart));
}

const DAY_MS = 24 * 60 * 60 * 1000;

function dailyChartPoints(points: ReportPoint[], from: string, to: string) {
  const reported = new Map(points.map((point) => [point.periodStart, point]));
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Array.from({ length: (end - start) / DAY_MS }, (_, index) => {
    const periodStart = new Date(start + index * DAY_MS).toISOString();
    return (
      reported.get(periodStart) ?? {
        periodStart,
        inductiveRatio: null,
        capacitiveRatio: null,
        inductiveLimit: null,
        capacitiveLimit: null,
      }
    );
  });
}

function previousMonthRange() {
  // Backend tamamlanmış UTC ayları yeniden hesaplayabiliyor.
  // İlk görünüm için son tamamlanmış ayın başlangıcını ve bitişini seç.
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();

  return {
    from: new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
  };
}

export function ReactiveAnalysis({ roles }: { roles: AppRole[] }) {
  const [unitId, setUnitId] = useState<string | null>(null);
  const [range, setRange] = useState(previousMonthRange);
  const [periodType, setPeriodType] = useState<PeriodType>('MONTH');
  const validRange = Boolean(range.from && range.to && range.from < range.to);
  const canRecalculate = hasAnyRole(roles, ['admin', 'operator']);
  const reportScope = JSON.stringify([
    unitId,
    range.from,
    range.to,
    periodType,
  ]);

  const report = useQuery({
    // Her birim ve filtre kombinasyonu ayrı bir rapor sonucudur.
    queryKey: ['reactive-report', unitId, range.from, range.to, periodType],
    enabled: unitId !== null && validRange,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ ...range, periodType });

      // apiClient /api/gateway ön ekini koyar. Proxy token'ı sunucuda ekler.
      return apiClient<ReactiveReport>(
        `/calculations/units/${unitId}/reactive-report?${params}`,
        { signal },
      );
    },
  });

  return (
    <div className={styles.page}>
      <h1 className="page-title">Reaktif Analiz</h1>

      <InstantUnitSelector
        selectedUnitId={unitId}
        onSelect={(unit) => setUnitId(unit?.id ?? null)}
      />

      <section className={styles.card}>
        <div className={styles.heading}>
          <h2>Reaktif rapor</h2>
          {unitId && canRecalculate && (
            <RecalculateMonth key={unitId} unitId={unitId} />
          )}
        </div>

        <div className="toolbar">
          <label>
            Başlangıç günü
            <input
              type="date"
              value={range.from}
              onChange={(event) =>
                setRange({ ...range, from: event.target.value })
              }
            />
          </label>

          <label>
            Bitiş günü (hariç)
            <input
              type="date"
              value={range.to}
              onChange={(event) =>
                setRange({ ...range, to: event.target.value })
              }
            />
          </label>

          <label>
            Periyot
            <select
              value={periodType}
              onChange={(event) =>
                setPeriodType(event.target.value as PeriodType)
              }
            >
              <option value="INTERVAL">15 dakika</option>
              <option value="DAY">Günlük</option>
              <option value="MONTH">Aylık</option>
            </select>
          </label>

          <button
            type="button"
            className="table-button"
            disabled={!unitId || !validRange || report.isFetching}
            onClick={() => void report.refetch()}
          >
            Raporu yenile
          </button>
        </div>

        {!validRange && (
          <p role="alert">Bitiş günü başlangıçtan sonra olmalı.</p>
        )}
        {!unitId && <p>Raporu görmek için bir birim seç.</p>}
        {unitId && validRange && report.isPending && <p>Rapor yükleniyor…</p>}
        {report.isError && <p role="alert">{report.error.message}</p>}
        {report.data?.points.length === 0 && (
          <p>Seçilen aralıkta hesaplanmış sonuç yok.</p>
        )}

        {report.data && report.data.points.length > 0 && (
          <ReactiveReportTable
            key={reportScope}
            points={report.data.points}
            periodType={report.data.periodType}
          />
        )}
      </section>

      {report.data &&
        (report.data.points.length > 0 || report.data.periodType === 'DAY') && (
          <section className={styles.card}>
            <h2>Reaktif oran grafiği</h2>
            <ReactiveChart
              key={reportScope}
              points={report.data.points}
              periodType={report.data.periodType}
              from={range.from}
              to={range.to}
            />
          </section>
        )}
    </div>
  );
}

function ReactiveReportTable({
  points,
  periodType,
}: {
  points: ReportPoint[];
  periodType: PeriodType;
}) {
  const [page, setPage] = useState(1);
  const visiblePage = Math.min(
    page,
    Math.ceil(points.length / TABLE_PAGE_SIZE),
  );
  const start = (visiblePage - 1) * TABLE_PAGE_SIZE;
  const visiblePoints = points.slice(start, start + TABLE_PAGE_SIZE);

  return (
    <>
      <div className={styles.tableScroll}>
        <table>
          <caption>Reaktif rapor değerleri</caption>
          <thead>
            <tr>
              <th scope="col">
                Dönem{periodType === 'INTERVAL' ? ' (UTC)' : ''}
              </th>
              {series.map(({ key, label }) => (
                <th scope="col" key={key}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visiblePoints.map((point) => (
              <tr key={point.periodStart}>
                <th scope="row">
                  <time dateTime={point.periodStart}>
                    {formatPeriod(point.periodStart, periodType)}
                  </time>
                </th>
                {series.map(({ key }) => (
                  <td key={key}>
                    {point[key] === null ? '—' : `${point[key]}%`}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {points.length > TABLE_PAGE_SIZE && (
        <Pagination
          page={visiblePage}
          pageSize={TABLE_PAGE_SIZE}
          total={points.length}
          onPageChange={setPage}
        />
      )}
    </>
  );
}

function RecalculateMonth({ unitId }: { unitId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [lastCompletedMonth] = useState(() =>
    previousMonthRange().from.slice(0, 7),
  );
  const [month, setMonth] = useState(lastCompletedMonth);

  const recalculate = useMutation({
    mutationFn: (requestedMonth: string) =>
      apiClient<RecalculationSummary>(
        `/calculations/units/${unitId}/recalculate-unit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ month: requestedMonth }),
        },
      ),
    // 202 sonrasında pencereyi kapat. Kuyruk bilgisi rapor kartında görünür.
    onSuccess: () => dialog.current?.close(),
  });

  return (
    <div className={styles.recalculate}>
      <button
        type="button"
        className="primary-action"
        onClick={() => dialog.current?.showModal()}
        disabled={recalculate.isPending}
      >
        Yeniden hesapla
      </button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby="recalculate-heading"
      >
        <h2 id="recalculate-heading">Yeniden hesapla</h2>
        <form
          className="toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            if (
              month &&
              month <= lastCompletedMonth &&
              !recalculate.isPending
            ) {
              recalculate.mutate(month);
            }
          }}
        >
          <label>
            Tamamlanmış ay
            <input
              type="month"
              value={month}
              max={lastCompletedMonth}
              onChange={(event) => setMonth(event.target.value)}
              required
            />
          </label>
          <div className={styles.dialogActions}>
            <button
              type="button"
              className="secondary-button"
              onClick={() => dialog.current?.close()}
            >
              Kapat
            </button>
            <button
              type="submit"
              className="primary-action"
              disabled={
                !month || month > lastCompletedMonth || recalculate.isPending
              }
            >
              {recalculate.isPending
                ? 'Kuyruğa alınıyor…'
                : 'Hesaplamayı başlat'}
            </button>
          </div>
        </form>
        {recalculate.isError && <p role="alert">{recalculate.error.message}</p>}
      </dialog>
      {recalculate.data && (
        // HTTP 202, kuyruk kabulüdür. Worker tamamlayınca rapor yenilenebilir.
        <p role="status" className={styles.status}>
          <span className="status processing">İstek kabul edildi</span>{' '}
          {formatPeriod(`${recalculate.data.month}-01T00:00:00Z`, 'MONTH')} için{' '}
          {recalculate.data.queuedPeriods} dönem kuyruğa alındı.{' '}
          {recalculate.data.alreadyPendingOrRunning} dönem zaten bekliyordu veya
          çalışıyordu. Hesaplar tamamlandıkça güncel değerleri görmek için
          raporu yenile.
        </p>
      )}
    </div>
  );
}

function ReactiveChart({
  points: reportedPoints,
  periodType,
  from,
  to,
}: {
  points: ReportPoint[];
  periodType: PeriodType;
  from: string;
  to: string;
}) {
  const [hoveredPeriod, setHoveredPeriod] = useState<string | null>(null);
  const [selectedPeriod, setSelectedPeriod] = useState<string | null>(null);
  const daily = periodType === 'DAY';
  const points = daily
    ? dailyChartPoints(reportedPoints, from, to)
    : reportedPoints;
  const available = new Set(reportedPoints.map((point) => point.periodStart));
  const activePeriod = hoveredPeriod ?? selectedPeriod;
  const details =
    activePeriod && points.find((point) => point.periodStart === activePeriod);
  const left = 56;
  const targetSpacing = periodType === 'INTERVAL' ? 12 : 20;
  const width = Math.max(780, points.length * targetSpacing + 96);
  const right = width - 40;
  const top = 24;
  const bottom = 350;

  // API noktaları dönem başlangıcına göre sıralı döner.
  const firstTime = Date.parse(points[0].periodStart);
  const lastTime = Date.parse(points[points.length - 1].periodStart);

  // Y ekseni dört serinin de en yüksek değerini gösterebilmeli.
  let maxValue = 1;
  for (const point of points) {
    for (const { key } of series) {
      const value = point[key];
      if (value !== null) maxValue = Math.max(maxValue, Number(value));
    }
  }
  const yMax = Math.ceil(maxValue / 5) * 5;

  const x = (periodStart: string) =>
    lastTime === firstTime
      ? (left + right) / 2
      : left +
        ((Date.parse(periodStart) - firstTime) / (lastTime - firstTime)) *
          (right - left);

  const y = (value: number) => bottom - (value / yMax) * (bottom - top);

  return (
    <figure className={styles.figure}>
      <div className={styles.chartScroll}>
        <div
          className={styles.chartBody}
          style={{ minWidth: daily || width > 780 ? width : undefined }}
        >
          <svg
            viewBox={`0 0 ${width} 388`}
            width="100%"
            role="group"
            aria-label="UTC dönemlerine göre endüktif ve kapasitif oran ve limit grafiği"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
              const value = yMax * fraction;
              return (
                <g key={fraction}>
                  <line
                    x1={left}
                    x2={right}
                    y1={y(value)}
                    y2={y(value)}
                    stroke="currentColor"
                    opacity="0.2"
                  />
                  <text
                    x={left - 8}
                    y={y(value) + 4}
                    textAnchor="end"
                    className={styles.axisLabel}
                  >
                    {value.toLocaleString('tr-TR')}%
                  </text>
                </g>
              );
            })}

            {series.map(({ key, color, limit, label }) => {
              let previous: { x: number; y: number } | null = null;
              const segments: string[] = [];

              for (const point of points) {
                const raw = point[key];
                if (raw === null) {
                  // Null bilinmeyen değerdir. Sıfıra çevirme ve boşluğu çizgiyle kapatma.
                  previous = null;
                  continue;
                }

                const next = { x: x(point.periodStart), y: y(Number(raw)) };
                if (previous === null) {
                  // Tek aylık sonuçta da geçerli limit yatay çizgi olarak görünür.
                  segments.push(
                    limit && points.length === 1
                      ? `M ${left} ${next.y} H ${right}`
                      : `M ${next.x} ${next.y}`,
                  );
                } else if (limit) {
                  // Limit yeni noktada değişiyorsa basamakla göster.
                  segments.push(`H ${next.x} V ${next.y}`);
                } else {
                  segments.push(`L ${next.x} ${next.y}`);
                }
                previous = next;
              }

              return (
                <g key={key}>
                  <path
                    d={segments.join(' ')}
                    fill="none"
                    stroke={color}
                    strokeWidth="2"
                    strokeDasharray={limit ? '6 4' : undefined}
                  />
                  {points.map((point, index) => {
                    const raw = point[key];
                    if (raw === null) return null;

                    // Tek aylık nokta ve null değerler arasındaki tekil noktalar
                    // çizgi oluşmasa da görünmeli.
                    const isolated =
                      points[index - 1]?.[key] == null &&
                      points[index + 1]?.[key] == null;
                    if (!daily && points.length > 60 && !isolated) return null;

                    return (
                      <circle
                        key={point.periodStart}
                        cx={x(point.periodStart)}
                        cy={y(Number(raw))}
                        r="3"
                        fill={color}
                      >
                        <title>{`${formatPeriod(point.periodStart, periodType)} · ${label}: ${raw}%`}</title>
                      </circle>
                    );
                  })}
                </g>
              );
            })}

            {firstTime !== lastTime && (
              <text x={left} y={bottom + 21} className={styles.axisLabel}>
                {formatPeriod(points[0].periodStart, periodType)}
              </text>
            )}
            <text
              x={right}
              y={bottom + 21}
              textAnchor="end"
              className={styles.periodLabel}
            >
              {formatPeriod(points[points.length - 1].periodStart, periodType)}
            </text>

            {points.map(({ periodStart }, index) => {
              const center = x(periodStart);
              const start =
                index === 0
                  ? left
                  : (x(points[index - 1].periodStart) + center) / 2;
              const end =
                index === points.length - 1
                  ? right
                  : (center + x(points[index + 1].periodStart)) / 2;
              const missing = !available.has(periodStart);
              const selected = activePeriod === periodStart;
              const select = () =>
                setSelectedPeriod((period) =>
                  period === periodStart ? null : periodStart,
                );

              return (
                <g key={periodStart}>
                  {missing && (
                    // Eksik gün, yüzde ekseninin altında işaretlenir.
                    <circle
                      cx={center}
                      cy={bottom + 8}
                      r={2.5}
                      className={styles.missingDay}
                    />
                  )}
                  {selected && (
                    <line
                      x1={center}
                      x2={center}
                      y1={top}
                      y2={bottom}
                      className={styles.periodGuide}
                      vectorEffect="non-scaling-stroke"
                      aria-hidden="true"
                    />
                  )}
                  <rect
                    x={start}
                    y={top}
                    width={end - start}
                    height={bottom - top + 13}
                    className={styles.periodTarget}
                    role="button"
                    tabIndex={0}
                    aria-label={`${formatPeriod(periodStart, periodType)}${missing ? ', hesaplanmış sonuç yok' : ', değerleri göster'}`}
                    aria-pressed={selectedPeriod === periodStart}
                    onMouseEnter={() => setHoveredPeriod(periodStart)}
                    onMouseLeave={() => setHoveredPeriod(null)}
                    onFocus={() => setHoveredPeriod(periodStart)}
                    onBlur={() => setHoveredPeriod(null)}
                    onClick={select}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        select();
                      }
                    }}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      <div className={styles.periodDetails} role="status">
        {details ? (
          <>
            <strong className={styles.periodDate}>
              {formatPeriod(details.periodStart, periodType)}
            </strong>
            {available.has(details.periodStart) ? (
              <dl className={styles.metrics}>
                {series.map(({ key, label, color }) => (
                  <div
                    key={key}
                    className={styles.metric}
                    style={{ '--metric-color': color } as CSSProperties}
                  >
                    <dt>{label}</dt>
                    <dd>{details[key] === null ? '—' : `${details[key]}%`}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p>Bu dönem için hesaplanmış sonuç yok.</p>
            )}
          </>
        ) : (
          <p>Değerleri görmek için bir noktanın üzerine gel veya dokun.</p>
        )}
      </div>

      <ul className={styles.legend}>
        {series.map(({ key, label, color, limit }) => (
          <li key={key}>
            <span style={{ color }} aria-hidden="true">
              {limit ? '┄' : '━'}
            </span>{' '}
            {label}
          </li>
        ))}
      </ul>
    </figure>
  );
}
