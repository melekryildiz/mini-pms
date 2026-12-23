import { Inject, Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import type { ReportRequestInput } from './dto/create-report-request.dto';

// Ayın ilk gününü takvim üzerinde ilerlet. UTC dönüşümünü Calculation Service yapar.
function nextMonth(firstDay: string): string {
  const next = new Date(firstDay + 'T00:00:00Z');
  next.setUTCMonth(next.getUTCMonth() + 1);
  return next.toISOString().slice(0, 10);
}

@Injectable()
export class ReportRenderer {
  constructor(
    @Inject('UNIT') private readonly units: ClientProxy,
    @Inject('CALC') private readonly calc: ClientProxy,
  ) {}
  async render(report: ReportRequestInput) {
    const { unitId } = report;
    const monthly = report.reportType === 'MONTHLY_REACTIVE';
    const from = monthly ? report.period + '-01' : report.startDate;
    const to = monthly ? nextMonth(from) : report.endDate;
    // İki bağımsız RPC çağrısını paralel yürüt.
    const [unit, rows] = await Promise.all([
      firstValueFrom(
        this.units
          .send<{ name: string }>('unit.findOne', { id: unitId })
          .pipe(timeout(4000)),
      ),
      firstValueFrom(
        this.calc
          .send<
            Record<string, unknown>[]
          >(monthly ? 'get-reactive-results' : 'get-limit-exceedances', { unitId, from, to })
          .pipe(timeout(4000)),
      ),
    ]).catch(() => {
      throw new Error('Rapor verileri alınamadı');
    });
    if (!unit?.name || !Array.isArray(rows))
      throw new Error('Geçersiz rapor verisi');
    const data = monthly
      ? {
          unitId,
          unitName: unit.name,
          reportMonth: new Date(from).toLocaleDateString('tr-TR', {
            month: 'long',
            year: 'numeric',
            timeZone: 'Europe/Istanbul',
          }),
          points: rows,
        }
      : { exceedances: rows.map((row) => ({ ...row, unitName: unit.name })) };
    return this.save(
      monthly ? 'monthly-reactive' : 'limit-exceedance-list',
      data,
    );
  }
  private async save(name: string, data: unknown) {
    const {
      JSREPORT_ADMIN,
      JSREPORT_PASSWORD,
      JSREPORT_URL = 'http://localhost:5488',
    } = process.env;
    if (!JSREPORT_ADMIN || !JSREPORT_PASSWORD)
      throw new Error('jsreport yapılandırması eksik');
    const signal = AbortSignal.timeout(9500);
    try {
      const response = await fetch(JSREPORT_URL + '/api/report', {
        method: 'POST',
        signal,
        redirect: 'error',
        headers: {
          Authorization:
            'Basic ' +
            Buffer.from(JSREPORT_ADMIN + ':' + JSREPORT_PASSWORD).toString(
              'base64',
            ),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          template: { name },
          data,
          options: { reports: { save: true }, timeout: 9000 },
        }),
      });
      // Dosya jsreport'ta saklanır. Worker belleğinde kopya tutma.
      await response.body?.pipeTo(new WritableStream());
      const id = response.headers.get('report-id');
      if (!response.ok || !id || !/^[\w-]+$/.test(id))
        throw new Error('render');
      return id;
    } catch {
      throw new Error(
        signal.aborted
          ? 'jsreport zaman aşımı'
          : 'jsreport bağlantısı veya render işlemi başarısız',
      );
    }
  }
}
