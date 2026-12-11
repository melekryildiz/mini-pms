'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowUpRight,
  CalendarDays,
  Gauge,
  Search,
  TriangleAlert,
  Zap,
} from 'lucide-react';
import type {
  OverviewHistory,
  OverviewLive,
  OverviewState,
  OverviewUnit,
  OverviewUnitType,
} from '@mini-pms/contracts';
import { Pagination } from '@/components/resources/pagination';
import { apiClient } from '@/lib/api-client';
import { OverviewChart } from './overview-chart';
import { OverviewScope } from './overview-scope';
import styles from './overview.module.css';

const presets = [
  ['today', 'Bugün'],
  ['24h', 'Son 24 saat'],
  ['7d', 'Son 7 gün'],
  ['30d', 'Son 30 gün'],
  ['month', 'Bu ay'],
  ['custom', 'Özel tarih aralığı'],
] as const;
type Preset = (typeof presets)[number][0];
const labels: Record<OverviewState, string> = {
  critical: 'Kritik',
  warning: 'Uyarı',
  normal: 'Normal',
  unknown: 'Bilinmiyor',
};
const DAY_MS = 86_400_000;
const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('tr-TR', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

function valueWithUnit(value: number | null, unit: 'kW' | 'kWh') {
  if (value === null) return '—';
  return value >= 1000
    ? `${number.format(value / 1000)} ${unit === 'kW' ? 'MW' : 'MWh'}`
    : `${number.format(value)} ${unit}`;
}

function range(preset: Preset, from: string, to: string) {
  const now = new Date();
  if (preset === 'custom') {
    return {
      from: new Date(`${from}T00:00:00Z`).toISOString(),
      to: new Date(Date.parse(`${to}T00:00:00Z`) + DAY_MS).toISOString(),
    };
  }
  const since =
    preset === 'today'
      ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
      : preset === 'month'
        ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
        : now.getTime() -
          DAY_MS * ({ '24h': 1, '7d': 7, '30d': 30 } as const)[preset];
  return { from: new Date(since).toISOString(), to: now.toISOString() };
}

const unitTypes: Record<OverviewUnitType, string> = {
  SUBSTATION: 'Trafo merkezi',
  TRANSFORMER: 'Trafo',
  FEEDER: 'Fider',
};
const matrixStates = ['normal', 'warning', 'critical', 'unknown'] as const;
const reactiveStates = {
  normal: 'Normal',
  exceeded: 'Limit aşımı',
  unknown: 'Veri yetersiz',
  unconfigured: 'Limit tanımlanmamış',
} as const;

function StateBadge({ state }: { state: OverviewState }) {
  return (
    <span className={styles.badge} data-state={state}>
      {labels[state]}
    </span>
  );
}

function Kpi({
  icon,
  title,
  value,
  detail,
  href,
}: {
  icon: ReactNode;
  title: string;
  value: string;
  detail: string;
  href: string;
}) {
  return (
    <Link className={styles.kpi} href={href}>
      <div className={styles.kpiHeading}>
        <span>{icon}</span>
        <ArrowUpRight size={15} aria-hidden="true" />
      </div>
      <h2>{title}</h2>
      <strong>{value}</strong>
      <p>{detail}</p>
    </Link>
  );
}

export function OverviewDashboard() {
  const [unitId, setUnitId] = useState<string | null>(null);
  const [preset, setPreset] = useState<Preset>('7d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [state, setState] = useState<OverviewState | ''>('');
  const [type, setType] = useState<OverviewUnitType | ''>('');
  const [page, setPage] = useState(1);
  const customValid = Boolean(
    from &&
      to &&
      from <= to &&
      Date.parse(to) - Date.parse(from) < 366 * DAY_MS,
  );
  const scope: Record<string, string> = unitId ? { unitId } : {};
  const instantPath = unitId
    ? `/instant-values?unitId=${unitId}`
    : '/instant-values';

  const live = useQuery({
    queryKey: ['overview-live', unitId, search, state, type, page],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        ...scope,
        section: 'live',
        search,
        state,
        type,
        page: String(page),
      });
      return apiClient<OverviewLive>(`/calculations/overview?${params}`, {
        signal,
      });
    },
    refetchInterval: 30_000,
  });

  const history = useQuery({
    queryKey: ['overview-history', unitId, preset, from, to],
    enabled: preset !== 'custom' || customValid,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        ...scope,
        ...range(preset, from, to),
        section: 'history',
      });
      return apiClient<OverviewHistory>(`/calculations/overview?${params}`, {
        signal,
      });
    },
    refetchInterval: preset === 'custom' ? false : 120_000,
  });

  const hasMatrixFilter = Boolean(type || state || search);
  const current = live.data;
  const historical = history.data;
  const meterCoverage = current?.expectedMeters
    ? `%${number.format((current.freshMeters / current.expectedMeters) * 100)}`
    : '—';
  const powerTime = current?.powerAt
    ? date.format(new Date(current.powerAt))
    : null;
  const isPowerStale =
    current?.powerAt &&
    Date.parse(current.generatedAt) - Date.parse(current.powerAt) >=
      30 * 60_000;

  function selectScope(id: string | null) {
    setPage(1);
    setType('');
    setState('');
    setSearchInput('');
    setSearch('');
    setUnitId(id);
  }

  return (
    <div className={styles.dashboard}>
      <header className={styles.header}>
        <h1>Genel Bakış</h1>
        {current && (
          <span className={styles.updated}>
            Son yenileme {date.format(new Date(current.generatedAt))}
          </span>
        )}
      </header>

      <div className={styles.filters}>
        <OverviewScope unitId={unitId} onSelect={selectScope} />
        <div className={styles.dateFilters}>
          <label className={styles.control}>
            <CalendarDays size={16} aria-hidden="true" />
            <select
              aria-label="Tarih aralığı"
              value={preset}
              onChange={(event) => setPreset(event.target.value as Preset)}
            >
              {presets.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {preset === 'custom' && (
            <div className={styles.customRange}>
              <label>
                Başlangıç
                <input
                  type="date"
                  value={from}
                  max={to || undefined}
                  onChange={(event) => setFrom(event.target.value)}
                />
              </label>
              <label>
                Bitiş
                <input
                  type="date"
                  value={to}
                  min={from || undefined}
                  onChange={(event) => setTo(event.target.value)}
                />
              </label>
            </div>
          )}
        </div>
      </div>
      {preset === 'custom' && !customValid && (
        <p role="status">En fazla 366 günlük bir UTC tarih aralığı seçin.</p>
      )}
      {live.isError && (
        <p className="form-alert" role="alert">
          Güncel özet alınamadı: {live.error.message}
        </p>
      )}
      {history.isError && (
        <p className="form-alert" role="alert">
          Tarihsel özet alınamadı: {history.error.message}
        </p>
      )}

      <div className={styles.kpis}>
        <Kpi
          title="Toplam aktif güç"
          icon={<Zap size={18} />}
          value={valueWithUnit(current?.powerKw ?? null, 'kW')}
          detail={
            powerTime && current
              ? `Son 15 dk ortalaması · ${powerTime} · ${current.powerCovered}/${current.powerExpected} sınır sayacı${isPowerStale ? ' · Gecikmiş' : current.powerCovered < current.powerExpected ? ' · Eksik kapsama' : ''}`
              : 'Güncel ölçüm bulunmuyor'
          }
          href={instantPath}
        />
        <Kpi
          title="Enerji tüketimi"
          icon={<Gauge size={18} />}
          value={valueWithUnit(historical?.energyKwh ?? null, 'kWh')}
          detail={
            historical?.changePercent != null
              ? `Önceki eşdeğer döneme göre ${historical.changePercent > 0 ? '+' : ''}%${number.format(historical.changePercent)}`
              : historical?.coveragePercent != null
                ? `Seçili dönem · Kapsama %${number.format(historical.coveragePercent)}`
                : 'Seçili tarih aralığı'
          }
          href="#power-trend"
        />
        <Kpi
          title="Ölçüm verisi kapsaması"
          icon={<Activity size={18} />}
          value={meterCoverage}
          detail={
            current
              ? `${current.freshMeters}/${current.expectedMeters} güncel · ${current.missingMeters + current.staleMeters} eksik veya gecikmiş`
              : 'Son ölçüm güncelliği'
          }
          href="#measurement-health"
        />
        <Kpi
          title="Dikkat gerektiren birimler"
          icon={<TriangleAlert size={18} />}
          value={current ? number.format(current.risks.total) : '—'}
          detail={
            current
              ? `${number.format(current.reactive.exceeded)} reaktif aşım · ${number.format(current.risks.measurement)} ölçüm sorunu · ${number.format(current.risks.unknown)} bilinmiyor`
              : 'Güncel operasyon durumu'
          }
          href="#priority-actions"
        />
      </div>

      <section className={styles.card} aria-labelledby="overview-inventory">
        <h2 id="overview-inventory">Organizasyon envanteri</h2>
        <dl className={styles.inventory}>
          {Object.entries(unitTypes).map(([kind, label]) => (
            <div key={kind}>
              <dt>{label}</dt>
              <dd>
                {current
                  ? number.format(
                      current.inventory.find((row) => row.type === kind)
                        ?.total ?? 0,
                    )
                  : '—'}
              </dd>
            </div>
          ))}
          <div>
            <dt>Aktif sayaç</dt>
            <dd>{current ? number.format(current.expectedMeters) : '—'}</dd>
          </div>
        </dl>
      </section>

      <div className={styles.analysisGrid}>
        <div id="power-trend">
          {historical ? (
            <OverviewChart points={historical.points} />
          ) : (
            <section className={styles.card}>
              <h2>Aktif güç trendi</h2>
              <p className={styles.empty}>
                {history.isFetching ? 'Yükleniyor…' : 'Grafik verisi yok.'}
              </p>
            </section>
          )}
        </div>
        <section className={styles.card}>
          <h2>Reaktif enerji durum dağılımı</h2>
          {current && (
            <>
              <p className={styles.muted}>
                {date.format(new Date(current.reactive.at))} · 15 dakikalık
                dönem · {number.format(current.reactive.total)} birim
              </p>
              <ul className={styles.distribution}>
                {(
                  Object.keys(reactiveStates) as Array<
                    keyof typeof reactiveStates
                  >
                ).map((key) => (
                  <li key={key} data-category={key}>
                    <span>{reactiveStates[key]}</span>
                    <strong>{number.format(current.reactive[key])}</strong>
                    <progress
                      max={Math.max(1, current.reactive.total)}
                      value={current.reactive[key]}
                      aria-label={reactiveStates[key]}
                    />
                  </li>
                ))}
                <li>
                  <span>Limite yakın</span>
                  <small>Eşik tanımlanmamış</small>
                </li>
              </ul>
              <p className={styles.muted}>
                Endüktif aşım {number.format(current.reactive.inductive)} ·
                Kapasitif aşım {number.format(current.reactive.capacitive)}
              </p>
            </>
          )}
        </section>
      </div>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2>Birim türüne göre durum</h2>
          <span>Güncel</span>
        </div>
        <div className={styles.tableScroll}>
          <table className={styles.statusTable}>
            <thead>
              <tr>
                <th scope="col">Birim türü</th>
                <th scope="col">Toplam</th>
                {matrixStates.map((key) => (
                  <th key={key} scope="col">
                    {labels[key]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(Object.keys(unitTypes) as OverviewUnitType[]).map((kind) => {
                const row = current?.inventory.find(
                  (item) => item.type === kind,
                );
                return (
                  <tr key={kind}>
                    <th scope="row">{unitTypes[kind]}</th>
                    <td>{current ? number.format(row?.total ?? 0) : '—'}</td>
                    {matrixStates.map((key) => (
                      <td key={key}>
                        <a
                          href="#overview-unit-results"
                          className={styles.badge}
                          data-state={key}
                          aria-label={`${unitTypes[kind]}, ${labels[key]}: ${current ? (row?.[key] ?? 0) : 'yükleniyor'}`}
                          onClick={() => {
                            setType(kind);
                            setState(key);
                            setSearch('');
                            setSearchInput('');
                            setPage(1);
                          }}
                        >
                          {current ? number.format(row?.[key] ?? 0) : '—'}
                        </a>
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div
          id="overview-unit-results"
          className={styles.unitResults}
          tabIndex={-1}
        >
          <h3>Birim sonuçları</h3>
          <form
            className={styles.searchForm}
            onSubmit={(event) => {
              event.preventDefault();
              setPage(1);
              setSearch(searchInput.trim());
            }}
          >
            <input
              aria-label="Matriste ad veya kod ara"
              placeholder="Ad veya kod ara"
              value={searchInput}
              maxLength={120}
              onChange={(event) => {
                setSearchInput(event.target.value);
                if (!event.target.value) {
                  setSearch('');
                  setPage(1);
                }
              }}
            />
            <select
              aria-label="Birim türü filtresi"
              value={type}
              onChange={(event) => {
                setType(event.target.value as OverviewUnitType | '');
                setPage(1);
              }}
            >
              <option value="">Tüm türler</option>
              {Object.entries(unitTypes).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </select>
            <select
              aria-label="Durum filtresi"
              value={state}
              onChange={(event) => {
                setState(event.target.value as OverviewState | '');
                setPage(1);
              }}
            >
              <option value="">Tüm durumlar</option>
              {matrixStates.map((key) => (
                <option key={key} value={key}>
                  {labels[key]}
                </option>
              ))}
            </select>
            <button
              className="table-button"
              type="submit"
              aria-label="Matriste ara"
            >
              <Search size={16} aria-hidden="true" />
            </button>
          </form>
          {!hasMatrixFilter ? (
            <p className={styles.empty}>
              Birimleri görmek için bir durum seçin veya ad ya da kodla arayın.
            </p>
          ) : current?.matrix.data.length ? (
            <UnitList units={current.matrix.data} onSelect={selectScope} />
          ) : (
            <p className={styles.empty}>
              {live.isFetching ? 'Yükleniyor…' : 'Eşleşen birim bulunamadı.'}
            </p>
          )}
          {hasMatrixFilter &&
            current &&
            (current.matrix.total > 12 || page > 1) && (
              <Pagination
                page={page}
                pageSize={12}
                total={current.matrix.total}
                onPageChange={setPage}
              />
            )}
        </div>
      </section>

      <div className={styles.gridPair}>
        <section className={styles.card}>
          <h2>Dikkat gerektiren trafo merkezleri</h2>
          {current?.stations.length ? (
            <ul className={styles.eventList}>
              {current.stations.map((station) => (
                <li key={station.id}>
                  <button
                    type="button"
                    className={styles.unitLink}
                    onClick={() => selectScope(station.id)}
                  >
                    {station.name}
                    <small>{station.code}</small>
                  </button>
                  <span className={styles.muted}>
                    {station.critical} kritik · {station.warning} uyarı ·{' '}
                    {station.unknown} bilinmiyor
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>
              Bu kapsamda sorunlu alt birimi bulunan trafo merkezi yok.
            </p>
          )}
        </section>
        <section id="measurement-health" className={styles.card}>
          <h2>Ölçüm verisi sağlığı</h2>
          {current && (
            <dl className={styles.health}>
              <div>
                <dt>Gecikmiş sayaç</dt>
                <dd>{number.format(current.staleMeters)}</dd>
              </div>
              <div>
                <dt>Ölçümü olmayan sayaç</dt>
                <dd>{number.format(current.missingMeters)}</dd>
              </div>
            </dl>
          )}
          <p className={styles.muted}>
            Son ölçüm dönemi 30 dakika veya daha eski olan sayaçlar gecikmiş
            sayılır.
          </p>
          {current?.affectedMeters.length ? (
            <ul className={styles.eventList} aria-label="Öncelikli sayaçlar">
              {current.affectedMeters.map((meter) => (
                <li key={meter.id}>
                  <Link href={`/instant-values?unitId=${meter.unitId}`}>
                    {meter.serial}
                    <small>{meter.name}</small>
                  </Link>
                  <span className={styles.muted}>
                    {meter.at ? date.format(new Date(meter.at)) : 'Ölçüm yok'}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <Link className={styles.detailLink} href={instantPath}>
            Anlık izlemeyi aç <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        </section>
      </div>

      <section id="priority-actions" className={styles.card}>
        <div className={styles.cardHeader}>
          <h2>Öncelikli müdahale listesi</h2>
          <TriangleAlert size={18} aria-hidden="true" />
        </div>
        {current?.attention.length ? (
          <UnitList units={current.attention} />
        ) : (
          <p className={styles.empty}>
            {live.isFetching ? 'Yükleniyor…' : 'Görüntülenecek birim yok.'}
          </p>
        )}
      </section>
    </div>
  );
}

function UnitList({
  units,
  onSelect,
}: {
  units: OverviewUnit[];
  onSelect?: (id: string) => void;
}) {
  return (
    <ul className={styles.eventList}>
      {units.map((unit) => {
        const issues = [
          unit.inductive && 'Endüktif aşım',
          unit.capacitive && 'Kapasitif aşım',
          unit.openAlarms > 0 && `${unit.openAlarms} açık alarm`,
          unit.measurementIssue &&
            `${unit.expectedMeters - unit.freshMeters} güncel olmayan sayaç`,
          unit.expectedMeters === 0 && 'Aktif sayaç yok',
          (!unit.calculated || unit.reactiveState === 'unknown') &&
            'Reaktif veri yetersiz',
        ].filter(Boolean);
        return (
          <li key={unit.id}>
            <Link href={`/units/${unit.id}`}>
              {unit.name}
              <small>
                {unit.code} · {unitTypes[unit.type]}
                {issues.length ? ` · ${issues.join(' · ')}` : ''}
              </small>
            </Link>
            <StateBadge state={unit.state} />
            {onSelect && (
              <button
                className="table-button"
                type="button"
                onClick={() => onSelect(unit.id)}
              >
                Kapsama al
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
