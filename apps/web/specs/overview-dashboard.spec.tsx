import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ apiClient: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiClient: mocks.apiClient }));

import { OverviewDashboard } from '../src/components/overview/overview-dashboard';

const unit = {
  id: '42',
  code: 'TM-42',
  name: 'Merkez Trafo',
  organizationUnitTypeId: '1',
  parentId: null,
  hasChildren: true,
  isActive: true,
  state: 'warning',
  type: 'SUBSTATION',
  transformers: 3,
  openAlarms: 0,
  unresolvedExceedances: 1,
  expectedMeters: 4,
  freshMeters: 3,
  powerKw: 42,
  powerAt: '2026-11-07T09:00:00Z',
};

function renderDashboard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <OverviewDashboard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.apiClient.mockImplementation(async (path: string) => {
    const url = new URL(path, 'http://localhost');
    const section = url.searchParams.get('section');
    if (section === 'live')
      return {
        generatedAt: '2026-11-07T10:00:00Z',
        powerKw: 42,
        powerAt: unit.powerAt,
        powerCovered: 3,
        powerExpected: 4,
        expectedMeters: 4,
        freshMeters: 3,
        staleMeters: 1,
        missingMeters: 0,
        risks: { total: 1, measurement: 1, unknown: 0 },
        reactive: {
          at: unit.powerAt,
          total: 1,
          normal: 0,
          exceeded: 1,
          unknown: 0,
          unconfigured: 0,
          inductive: 1,
          capacitive: 0,
        },
        inventory: [
          {
            type: 'SUBSTATION',
            total: 1,
            normal: 0,
            warning: 1,
            critical: 0,
            unknown: 0,
          },
        ],
        matrix: { data: [unit], total: 1 },
        attention: [unit],
        stations: [],
        affectedMeters: [],
      };
    if (section === 'history')
      return {
        energyKwh: 450,
        previousEnergyKwh: null,
        changePercent: null,
        coveragePercent: 75,
        inductiveRatio: 20,
        capacitiveRatio: 4,
        resolution: 'DAY',
        points: [
          {
            start: '2026-11-07T00:00:00Z',
            powerKw: null,
            energyKwh: null,
            coveragePercent: 0,
          },
        ],
        risk: { inductive: 1, capacitive: 0, import: 0, export: 0 },
        top: [],
      };
    if (url.pathname === '/units/navigation/roots') return { data: [unit] };
    if (url.pathname === '/units/navigation/search')
      return { data: [unit], query: url.searchParams.get('name') };
    if (url.pathname === '/units/42/path') return { data: [unit] };
    if (url.pathname === '/units/42/navigation-children')
      return { data: [], parentId: '42' };
    throw new Error(`Unexpected request: ${path}`);
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Genel Bakış', () => {
  it('tarihsel filtreyi değiştirirken güncel KPI sorgusuna tarih eklemez', async () => {
    renderDashboard();
    expect(await screen.findByText('450 kWh')).toBeTruthy();
    expect(
      await screen.findByText('42 kW', { selector: 'strong' }),
    ).toBeTruthy();
    expect(
      mocks.apiClient.mock.calls.some(([path]) =>
        path.includes('/navigation/roots'),
      ),
    ).toBe(false);

    fireEvent.change(screen.getByLabelText('Tarih aralığı'), {
      target: { value: '30d' },
    });
    await waitFor(() =>
      expect(
        mocks.apiClient.mock.calls.filter(([path]) =>
          path.includes('section=history'),
        ),
      ).toHaveLength(2),
    );
    const liveCalls = mocks.apiClient.mock.calls.filter(([path]) =>
      path.includes('section=live'),
    );
    expect(liveCalls).toHaveLength(1);
    expect(liveCalls[0][0]).not.toContain('from=');
    expect(
      await screen.findByText('Bu aralıkta grafik için yeterli veri yok.'),
    ).toBeTruthy();
  });

  it('kapsam seçiciyi açınca kökleri getirir ve adla bulunan birime geçer', async () => {
    renderDashboard();
    fireEvent.click(screen.getByRole('button', { name: 'Tüm organizasyon' }));
    expect(
      await screen.findByRole('button', { name: 'Merkez Trafo alt birimleri' }),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Birim arama alanı'), {
      target: { value: 'name' },
    });
    fireEvent.change(screen.getByLabelText('Birim ara'), {
      target: { value: 'Merkez' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ara', exact: true }));
    await waitFor(() =>
      expect(mocks.apiClient).toHaveBeenCalledWith(
        '/units/navigation/search?name=Merkez&limit=30',
        expect.anything(),
      ),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: /^Merkez Trafo\s*TM-42$/ }),
    );
    expect(
      await screen.findByRole('navigation', { name: 'Seçili birimin yolu' }),
    ).toBeTruthy();
    await waitFor(() =>
      expect(
        mocks.apiClient.mock.calls.some(
          ([path]) =>
            path.includes('unitId=42') && path.includes('section=history'),
        ),
      ).toBe(true),
    );
  });
  it('durum hücresinden sunucu tarafındaki tür ve durum filtrelerini uygular', async () => {
    renderDashboard();
    fireEvent.click(
      await screen.findByRole('link', { name: 'Trafo merkezi, Uyarı: 1' }),
    );
    await waitFor(() =>
      expect(
        mocks.apiClient.mock.calls.some(([path]) => {
          const params = new URL(path, 'http://localhost').searchParams;
          return (
            params.get('type') === 'SUBSTATION' &&
            params.get('state') === 'warning'
          );
        }),
      ).toBe(true),
    );
  });
});
