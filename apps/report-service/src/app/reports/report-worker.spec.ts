import type { DataSource } from 'typeorm';
import type { ClientProxy } from '@nestjs/microservices';
import { ReportWorker } from './report-worker';
import type { ReportRenderer } from './report-renderer';
describe('Rapor worker', () => {
  const query = jest.fn(),
    render = jest.fn();
  const worker = new ReportWorker(
    { query } as unknown as DataSource,
    {} as ClientProxy,
    { render } as unknown as ReportRenderer,
  );
  const job = {
    reportType: 'MONTHLY_REACTIVE',
    unitId: '14',
    metadata: { period: '2026-11' },
  };
  beforeEach(() => {
    jest.resetAllMocks();
  });
  it('sahiplenilemeyen işi ikinci kez üretmez', async () => {
    query.mockResolvedValueOnce([[], 0]);
    await worker.process('42');
    expect(render).not.toHaveBeenCalled();
  });
  it('jsreport hatasını aynı sahiplik kimliğiyle kaydeder', async () => {
    query.mockResolvedValueOnce([[job], 1]);
    render.mockRejectedValueOnce(new Error('jsreport zaman aşımı'));
    await worker.process('42');
    expect(query.mock.calls[1][1]).toEqual([
      '42',
      query.mock.calls[0][1][1],
      'FAILED',
      null,
      'jsreport zaman aşımı',
    ]);
  });
  it('başarıda kalıcı dosya kimliğini ve bildirim işaretini kaydeder', async () => {
    query.mockResolvedValueOnce([[job], 1]);
    render.mockResolvedValueOnce('file42');
    await worker.process('42');
    expect(query.mock.calls[1][0]).toContain('event_pending=true');
    expect(query.mock.calls[1][1]).toEqual([
      '42',
      query.mock.calls[0][1][1],
      'COMPLETED',
      'file42',
      null,
    ]);
  });
});

// Bu birim testinde gerçek bağlantı yerine yukarıdaki sorgu taklidini kullan.
jest.mock('@nestjs/typeorm', () => ({
  InjectDataSource: () => () => undefined,
}));
