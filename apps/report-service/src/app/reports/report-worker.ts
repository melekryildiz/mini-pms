import {
  Controller,
  Inject,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  ClientProxy,
  Ctx,
  EventPattern,
  Payload,
  RmqContext,
} from '@nestjs/microservices';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { Kafka } from 'kafkajs';
import { lastValueFrom, timeout } from 'rxjs';
import { ReportRenderer } from './report-renderer';
import {
  isValidId,
  isValidReportRequest,
} from './validators/report-request.validator';

@Controller()
export class ReportWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportWorker.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private readonly producer = new Kafka({
    clientId: 'report-service',
    brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092').split(','),
    retry: { retries: 2 },
  }).producer();
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject('REPORT_JOBS') private readonly jobs: ClientProxy,
    private readonly renderer: ReportRenderer,
  ) {}
  onModuleInit() {
    void this.dispatch();
    void this.notify();
  }
  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.producer.disconnect();
  }

  // Veritabanı aynı zamanda kalıcı gönderim kaydıdır. Broker kesintisinde
  // kaybolan işler ve süresi dolmuş sahiplikler yeniden teslim edilir.
  private async dispatch() {
    try {
      const ids: { id: string }[] = await this.db.transaction(
        async (manager) => {
          await manager.query(`UPDATE mini_pms.report_request SET status='FAILED',error_message='Worker deneme sınırı aşıldı',
 event_pending=true,claimed_by=NULL,lease_until=NULL WHERE status='PROCESSING' AND lease_until<=now() AND attempt_count>=3`);
          const [claimed] = await manager.query(`WITH ready AS (
 SELECT id FROM mini_pms.report_request WHERE dispatch_after<=now()
 AND (status='PENDING' OR (status='PROCESSING' AND lease_until<=now()))
 ORDER BY requested_at,id LIMIT 10 FOR UPDATE SKIP LOCKED)
 UPDATE mini_pms.report_request r SET dispatch_after=now()+interval '30 seconds'
 FROM ready WHERE ready.id=r.id RETURNING r.id`);
          return claimed;
        },
      );
      await Promise.all(
        ids.map(({ id }) =>
          lastValueFrom(
            this.jobs
              .emit('render-report', { reportRequestId: id })
              .pipe(timeout(3000)),
          ),
        ),
      );
    } catch {
      this.logger.error('Rapor kuyruğuna gönderim başarısız');
    } finally {
      if (!this.stopped)
        this.timer = setTimeout(() => void this.dispatch(), 500);
    }
  }

  @EventPattern('render-report')
  async handle(
    @Payload() job: { reportRequestId: string },
    @Ctx() ctx: RmqContext,
  ) {
    const channel = ctx.getChannelRef();
    try {
      if (isValidId(job?.reportRequestId))
        await this.process(job.reportRequestId);
    } catch {
      this.logger.error(
        'Rapor kaydı güncellenemedi, kuyruk taraması yeniden deneyecek',
      );
    } finally {
      channel.ack(ctx.getMessage());
    }
  }
  async process(id: string) {
    const token = randomUUID();
    // Tek atomik UPDATE mükerrer teslimatın ikinci render başlatmasını engeller.
    const [rows] = await this.db.query(
      `UPDATE mini_pms.report_request r SET status='PROCESSING',
 claimed_by=$2,lease_until=now()+interval '45 seconds',started_at=now(),attempt_count=attempt_count+1
 FROM mini_pms.request_type t WHERE r.id=$1 AND t.id=r.request_type_id AND attempt_count<3
 AND (status='PENDING' OR (status='PROCESSING' AND lease_until<=now()))
 RETURNING r.organization_unit_id AS "unitId",t.name AS "reportType",r.metadata`,
      [id, token],
    );
    const row = rows[0];
    if (!row) return;
    let fileId: string | null = null,
      error: string | null = null;
    try {
      const report = {
        ...row.metadata,
        unitId: row.unitId,
        reportType: row.reportType,
      };
      if (!isValidReportRequest(report))
        throw new Error('Geçersiz rapor parametreleri');
      fileId = await this.renderer.render(report);
    } catch (e) {
      error =
        e instanceof Error ? e.message.slice(0, 240) : 'Rapor üretilemedi';
    }
    // Eski worker yeni sahibin sonucunu ezemez. Bildirim işareti aynı yazmada saklanır.
    await this.db.query(
      `UPDATE mini_pms.report_request SET status=$3,completed_at=now(),jsreport_report_id=$4,
 error_message=$5,claimed_by=NULL,lease_until=NULL,event_pending=true WHERE id=$1 AND claimed_by=$2 AND status='PROCESSING'`,
      [id, token, fileId ? 'COMPLETED' : 'FAILED', fileId, error],
    );
  }

  // Kafka kapalıyken sonucu değiştirme. Gönderim onaylanana kadar tekrar dene.
  private connected = false;
  private async notify() {
    try {
      const events = await this.db.query(
        `SELECT 1 FROM mini_pms.report_request WHERE event_pending LIMIT 1`,
      );
      if (events.length) {
        if (!this.connected) {
          await this.producer.connect();
          this.connected = true;
        }
        await this.db.transaction(async (manager) => {
          const pending = await manager.query(
            `SELECT id AS "reportRequestId",requested_by AS "userId",status FROM mini_pms.report_request WHERE event_pending ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED`,
          );
          if (!pending.length) return;
          await this.producer.send({
            topic: 'mpms.report.completed',
            messages: pending.map((event: { reportRequestId: string }) => ({
              key: event.reportRequestId,
              value: JSON.stringify(event),
            })),
          });
          await manager.query(
            'UPDATE mini_pms.report_request SET event_pending=false WHERE id=ANY($1::bigint[])',
            [
              pending.map(
                (e: { reportRequestId: string }) => e.reportRequestId,
              ),
            ],
          );
        });
      }
    } catch {
      this.connected = false;
      this.logger.error('Rapor bildirimi bekliyor');
    } finally {
      if (!this.stopped)
        setTimeout(() => {
          if (!this.stopped) void this.notify();
        }, 1000).unref();
    }
  }
}
