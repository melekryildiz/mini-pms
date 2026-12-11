'use client';

import { useId, useState } from 'react';
import type { OverviewHistory } from '@mini-pms/contracts';
import styles from './overview.module.css';

const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('tr-TR', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});

export function OverviewChart({
  points,
}: {
  points: OverviewHistory['points'];
}) {
  const [active, setActive] = useState<number | null>(null);
  const [series, setSeries] = useState<'powerKw' | 'energyKwh'>('powerKw');
  const heading = useId();
  const hasValues = points.some((point) => point[series] !== null);
  const label = series === 'powerKw' ? 'Aktif güç' : 'Enerji tüketimi';
  const max = points.reduce(
    (highest, point) => Math.max(highest, point[series] ?? 0),
    1,
  );
  const scale = max >= 1000 ? 1000 : 1;
  const unit =
    series === 'powerKw'
      ? scale === 1
        ? 'kW'
        : 'MW'
      : scale === 1
        ? 'kWh'
        : 'MWh';
  const formatValue = (value: number) => number.format(value / scale);
  const left = 61;
  const right = 680;
  const top = 16;
  const bottom = 183;
  const plotWidth = right - left;
  const x = (index: number) =>
    left + ((index + 0.5) * plotWidth) / points.length;
  const y = (value: number) =>
    bottom - (Math.max(0, value) / max) * (bottom - top);
  let hasPrevious = false;
  const line = points
    .map((point, index) => {
      const value = point.powerKw;
      if (value === null || point.coveragePercent !== 100) {
        hasPrevious = false;
        return '';
      }
      const command = hasPrevious ? 'L' : 'M';
      hasPrevious = true;
      return `${command}${x(index)} ${y(value)}`;
    })
    .join(' ');
  const selected = active === null ? null : points[active];

  return (
    <section className={styles.card} aria-labelledby={heading}>
      <div className={styles.cardHeader}>
        <h2 id={heading}>Aktif güç ve tüketim</h2>
        <div className={styles.segment} aria-label="Grafik türü">
          <button
            type="button"
            aria-pressed={series === 'powerKw'}
            onClick={() => setSeries('powerKw')}
          >
            Aktif güç
          </button>
          <button
            type="button"
            aria-pressed={series === 'energyKwh'}
            onClick={() => setSeries('energyKwh')}
          >
            Tüketim
          </button>
        </div>
      </div>
      {points.length === 0 ? (
        <p className={styles.empty}>
          Seçili aralıkta tamamlanmış ölçüm dönemi yok.
        </p>
      ) : !hasValues ? (
        <p className={styles.emptyChart}>
          Bu aralıkta grafik için yeterli veri yok.
        </p>
      ) : (
        <>
          <svg
            className={styles.chart}
            viewBox="0 0 700 214"
            role="group"
            aria-label={`${label}, ${unit}, UTC`}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
              <g key={tick}>
                <line
                  x1={left}
                  x2={right}
                  y1={y(max * tick)}
                  y2={y(max * tick)}
                  className={styles.gridLine}
                />
                <text
                  x={left - 8}
                  y={y(max * tick) + 4}
                  textAnchor="end"
                  className={styles.axis}
                >
                  {formatValue(max * tick)}
                </text>
              </g>
            ))}
            {series === 'powerKw' && (
              <path
                d={line}
                fill="none"
                className={styles.powerLine}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {points.map((point, index) => {
              const value = point[series];
              const bar = Math.min(22, (plotWidth / points.length) * 0.75);
              return (
                <g key={point.start}>
                  {series === 'energyKwh' && value !== null && (
                    <rect
                      x={x(index) - bar / 2}
                      y={y(value)}
                      width={bar}
                      height={Math.max(1.5, bottom - y(value))}
                      className={
                        point.coveragePercent === 100
                          ? styles.bar
                          : styles.partialBar
                      }
                    />
                  )}
                  {series === 'powerKw' &&
                    value !== null &&
                    (point.coveragePercent !== 100 ||
                      points.length < 35 ||
                      active === index ||
                      (points[index - 1]?.powerKw == null &&
                        points[index + 1]?.powerKw == null)) && (
                      <circle
                        cx={x(index)}
                        cy={y(value)}
                        r={active === index ? 4 : 2.5}
                        className={
                          point.coveragePercent === 100
                            ? styles.bar
                            : styles.partialBar
                        }
                      />
                    )}
                  {active === index && (
                    <line
                      x1={x(index)}
                      x2={x(index)}
                      y1={top}
                      y2={bottom}
                      className={styles.guide}
                    />
                  )}
                  <rect
                    x={left + (index * plotWidth) / points.length}
                    y={top}
                    width={plotWidth / points.length}
                    height={bottom - top + 9}
                    fill="transparent"
                    role="button"
                    tabIndex={
                      active === index || (active === null && index === 0)
                        ? 0
                        : -1
                    }
                    data-point-index={index}
                    aria-label={`${date.format(new Date(point.start))}: ${value === null ? 'veri yok veya yetersiz' : formatValue(value) + ' ' + unit}`}
                    onFocus={() => setActive(index)}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => setActive(index)}
                    onKeyDown={(event) => {
                      if (
                        event.key !== 'ArrowLeft' &&
                        event.key !== 'ArrowRight'
                      )
                        return;
                      event.preventDefault();
                      const next = Math.max(
                        0,
                        Math.min(
                          points.length - 1,
                          index + (event.key === 'ArrowRight' ? 1 : -1),
                        ),
                      );
                      event.currentTarget.ownerSVGElement
                        ?.querySelector<SVGRectElement>(
                          `[data-point-index="${next}"]`,
                        )
                        ?.focus();
                    }}
                  />
                </g>
              );
            })}
            <text x={left} y={208} className={styles.axis}>
              {date.format(new Date(points[0].start))}
            </text>
            <text x={right} y={208} textAnchor="end" className={styles.axis}>
              {date.format(new Date(points[points.length - 1].start))} UTC
            </text>
          </svg>
          <p className={styles.chartReadout} role="status">
            {selected
              ? `${date.format(new Date(selected.start))} UTC · ${selected[series] === null ? 'Veri yok veya yetersiz' : formatValue(selected[series]) + ' ' + unit}${selected.coveragePercent === null ? '' : ' · Kapsama %' + number.format(selected.coveragePercent)}`
              : hasValues
                ? `${label} (${unit}) · Boşluklar ölçümün olmadığı, soluk işaretler kapsamanın eksik olduğu dönemleri gösterir.`
                : 'Bu aralıkta grafik için yeterli veri yok.'}
          </p>
        </>
      )}
    </section>
  );
}
