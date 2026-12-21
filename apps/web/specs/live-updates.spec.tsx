import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, act, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RealtimeProvider } from '@/components/live/realtime';
import ReportsPage from '@/app/(protected)/reports/page';

const handlers = vi.hoisted(() => new Map<string, (event: unknown) => void>());
vi.mock('socket.io-client', () => ({
  io: () => ({
    on: (name: string, listener: (event: unknown) => void) =>
      handlers.set(name, listener),
    connect: vi.fn(),
    removeAllListeners: () => handlers.clear(),
    disconnect: vi.fn(),
  }),
}));
let status = 'PENDING';
vi.mock('@/lib/api-client', () => ({
  apiClient: async (path: string) =>
    path.startsWith('/units')
      ? { data: [], total: 0 }
      : {
          items: [
            { reportRequestId: '42', status, metadata: { period: '2026-11' } },
          ],
        },
}));

it('refreshes download access on completion and displays an alarm across pages', async () => {
  vi.stubGlobal('fetch', async () => ({
    ok: true,
    json: async () => ({ token: 'test' }),
  }));
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <RealtimeProvider>
        <ReportsPage />
      </RealtimeProvider>
    </QueryClientProvider>,
  );
  try {
    expect(
      (
        (await screen.findByRole('button', {
          name: 'İndir',
        })) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    status = 'COMPLETED';
    act(() =>
      handlers.get('report.status')?.({ reportRequestId: '42', status }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('link', { name: 'İndir' }).getAttribute('href'),
      ).toBe('/api/gateway/report-requests/42/file'),
    );
    act(() =>
      handlers.get('alarm')?.({
        status: 'OPEN',
        unitId: '6',
        alarmType: 'INDUCTIVE',
      }),
    );
    expect(screen.getByText(/Endüktif limit aşımı/)).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
    vi.unstubAllGlobals();
  }
});
