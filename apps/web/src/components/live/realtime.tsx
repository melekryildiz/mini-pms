'use client';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import Link from 'next/link';
import type {
  GetUnitInstantValuesResponse,
  MeasurementEvent,
} from '@mini-pms/contracts';

const Connection = createContext(false);
export function LiveStatus() {
  const connected = useContext(Connection);
  return (
    <span className={'live-status ' + (connected ? 'connected' : '')}>
      {connected ? 'Canlı bağlantı açık' : 'Yeniden bağlanıyor'}
    </span>
  );
}
type Notice = { text: string; href: string };
export const alarmLabels: Record<string, string> = {
  INDUCTIVE: 'Endüktif',
  CAPACITIVE: 'Kapasitif',
  IMPORT: 'Çekiş',
  EXPORT: 'Veriş',
};

// Sayaç bir alt birimde de bulunabilir. Geç gelen eski ölçümü ekrana yazma.
export function updateMeter(
  data: GetUnitInstantValuesResponse | undefined,
  event: MeasurementEvent,
) {
  if (!data) return data;
  const start = Date.parse(event.periodStart);
  if (!Number.isFinite(start) || event.intervalMinutes !== 15) return data;
  const index = data.meters.findIndex(
    (m) =>
      m.deviceId === event.deviceId &&
      m.organizationUnitId === event.organizationUnitId,
  );
  if (index < 0) return data;
  const meter = data.meters[index];
  if (meter.measurement && Date.parse(meter.measurement.periodStart) >= start)
    return data;
  const meters = data.meters.slice();
  meters[index] = {
    ...meter,
    measurement: {
      ...event,
      periodEnd: new Date(start + event.intervalMinutes * 60000).toISOString(),
    },
  };
  return { ...data, meters };
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [connected, setConnected] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let hide: ReturnType<typeof setTimeout> | undefined;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;
    const abort = new AbortController();
    const base =
      process.env.NEXT_PUBLIC_GATEWAY_WS_URL ||
      window.location.protocol + '//' + window.location.hostname + ':3001';
    const socket = io(base + '/realtime', {
      autoConnect: false,
      reconnection: false,
      transports: ['websocket'],
    });
    function invalidate(key: string) {
      void client.invalidateQueries({ queryKey: [key] });
    }
    function toast(text: string, href: string) {
      clearTimeout(hide);
      setNotice({ text, href });
      hide = setTimeout(() => setNotice(null), 6500);
    }
    function reconnect() {
      if (stopped || retry) return;
      setConnected(false);
      retry = setTimeout(() => {
        retry = undefined;
        void connect();
      }, delay);
      delay = Math.min(delay * 2, 15000);
    }
    async function connect() {
      try {
        const response = await fetch('/api/realtime-token', {
          method: 'POST',
          headers: { 'x-mpms-realtime': '1' },
          cache: 'no-store',
          signal: abort.signal,
        });
        if (!response.ok) throw new Error();
        const { token } = await response.json();
        if (stopped) return;
        socket.auth = { token };
        socket.connect();
      } catch {
        reconnect();
      }
    }
    socket.on('connect', () => {
      socket.auth = {};
      delay = 1000;
      setConnected(true);
      // Kopma sırasında kaçan olayları bir kez HTTP ile tamamla.
      for (const key of [
        'alarms',
        'reports',
        'overview',
        'unit-instant-values',
      ])
        invalidate(key);
    });
    socket.on('disconnect', reconnect);
    socket.on('connect_error', reconnect);
    socket.on('instant', (event: MeasurementEvent) => {
      client.setQueriesData<GetUnitInstantValuesResponse>(
        { queryKey: ['unit-instant-values'] },
        (old) => updateMeter(old, event),
      );
      if (!refresh)
        refresh = setTimeout(() => {
          refresh = undefined;
          invalidate('overview');
        }, 1000);
    });
    socket.on('alarm', (event) => {
      invalidate('alarms');
      invalidate('overview');
      if (event.status === 'OPEN')
        toast(
          (alarmLabels[event.alarmType] ?? event.alarmType) +
            ' limit aşımı · Birim ' +
            event.unitId,
          '/alarms',
        );
    });
    socket.on('report.status', (event) => {
      invalidate('reports');
      toast(
        'Rapor #' +
          event.reportRequestId +
          (event.status === 'COMPLETED' ? ' hazır' : ' üretilemedi'),
        '/reports',
      );
    });
    void connect();
    return () => {
      stopped = true;
      abort.abort();
      clearTimeout(retry);
      clearTimeout(hide);
      clearTimeout(refresh);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [client]);
  return (
    <Connection.Provider value={connected}>
      {children}
      {notice && (
        <aside role="status" className="live-toast">
          <Link onClick={() => setNotice(null)} href={notice.href}>
            {notice.text} →
          </Link>
          <button aria-label="Bildirimi kapat" onClick={() => setNotice(null)}>
            ×
          </button>
        </aside>
      )}
    </Connection.Provider>
  );
}
