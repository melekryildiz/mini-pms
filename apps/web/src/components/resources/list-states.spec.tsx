import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api-client';
import { UnitsManager } from './units-manager';
import { DevicesManager } from './devices-manager';
import { ReactiveLimitsManager } from './reactive-limits-manager';

vi.mock('@/lib/api-client', () => ({ apiClient: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe.each([
  [UnitsManager, 'Birimler yükleniyor…', 'Birim bulunamadı.'],
  [DevicesManager, 'Cihazlar yükleniyor…', 'Cihaz bulunamadı.'],
  [
    ReactiveLimitsManager,
    'Limitler yükleniyor…',
    'Seçilebilecek aktif birim yok.',
  ],
] as const)('%s liste durumları', (Manager, loading, empty) => {
  it('hata anında boş liste göstermiyor ve yeniden denemeden sonra boş sonucu gösteriyor', async () => {
    const api = vi.mocked(apiClient);
    api.mockRejectedValue(new Error('Bağlantı kesildi'));
    render(<Manager roles={['operator']} />);
    expect(screen.getByText(loading)).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Bağlantı kesildi',
    );
    expect(screen.queryByText(empty)).toBeNull();
    expect(screen.queryByText(/0 kayıt/)).toBeNull();
    api.mockResolvedValue({ data: [], total: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
    expect(await screen.findByText(empty)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

it('birim mevcutsa boş limit listesini ayrı gösterir', async () => {
  vi.mocked(apiClient).mockImplementation(async (path) =>
    path.startsWith('/units?')
      ? { data: [{ id: '2', code: 'TR', name: 'Trafo' }], total: 1 }
      : { data: [], total: 0 },
  );
  render(<ReactiveLimitsManager roles={['operator']} />);
  expect(
    await screen.findByText('Bu birim için limit bulunamadı.'),
  ).toBeTruthy();
});
