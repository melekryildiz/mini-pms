import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { CronJob } from 'cron';
import { DataSource } from 'typeorm';

const jobName = 'generateMonthlyReactiveReports';
type Definition = { schedule: string; timezone: string };

// Önce yerel takvim ayını bul. Ocak ayının öncesi geçen yılın aralığıdır.
export function previousMonth(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
}

@Injectable()
export class MonthlyReportsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonthlyReportsService.name);
  private job?: CronJob;
  private refreshTimer?: NodeJS.Timeout;
  private stopped = false;
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async onModuleInit() {
    await this.refresh();
  }
  onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.refreshTimer);
    void this.job?.stop();
  }

  // Tanım pasifleştirilirse veya saat değişirse servisi yeniden başlatmak gerekmez.
  private signature = '';
  private async refresh() {
    try {
      const [def]: Definition[] = await this.db.query(
        `SELECT schedule, metadata->>'timezone' AS timezone
         FROM mini_pms.cron_job_definition WHERE job_name=$1 AND is_active`,
        [jobName],
      );
      if (this.stopped) return;
      const key = def ? JSON.stringify(def) : '';
      if (key === this.signature) return;
      void this.job?.stop();
      this.signature = '';
      if (!def) return;
      if (!def.timezone) throw new Error('Saat dilimi eksik');
      this.job = CronJob.from({
        cronTime: def.schedule,
        timeZone: def.timezone,
        onTick: async () => {
          try {
            await this.generateMonthlyReactiveReports(
              previousMonth(new Date(), def.timezone),
            );
          } catch (error) {
            this.logger.error('Aylık talepler oluşturulamadı', error);
          }
        },
        start: true,
      });
      this.signature = key;
    } catch (error) {
      this.logger.error('Aylık cron tanımı yüklenemedi', error);
    } finally {
      if (!this.stopped)
        this.refreshTimer = setTimeout(() => void this.refresh(), 60000);
    }
  }

  async generateMonthlyReactiveReports(period: string) {
    // Tek SQL ifadesiyle yeni talepleri mevcut F5-T4 iş akışına bırak.
    const rows: { id: string }[] = await this.db.query(
      `
      INSERT INTO mini_pms.report_request (request_type_id,organization_unit_id,requested_by,metadata)
      SELECT (SELECT id FROM mini_pms.request_type WHERE name='MONTHLY_REACTIVE'),
             u.id,'system',jsonb_build_object('period',$1::text)
      FROM mini_pms.organization_unit u
      JOIN mini_pms.organization_unit_type t ON t.id=u.organization_unit_type_id
      WHERE t.type='SUBSTATION' AND u.is_active AND NOT u.is_deleted
      ORDER BY u.id
      ON CONFLICT (request_type_id,organization_unit_id,(metadata->>'period'))
        WHERE requested_by='system' DO NOTHING
      RETURNING id`,
      [period],
    );
    this.logger.log(`${period} için ${rows.length} yeni otomatik rapor talebi`);
    return rows.length;
  }
}
