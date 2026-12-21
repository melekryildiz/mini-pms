import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ExtendReportRequest1797598482000 implements MigrationInterface {
  name = 'ExtendReportRequest1797598482000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE mini_pms.report_request
        ADD COLUMN event_pending BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN dispatch_after TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        ADD COLUMN started_at TIMESTAMPTZ,
        ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0,
        -- Her denemede yeni UUID kullanılır. Eski worker bu kimlikle elenir.
        ADD COLUMN claimed_by UUID,
        ADD COLUMN lease_until TIMESTAMPTZ,
        ADD COLUMN error_message TEXT,
        ADD COLUMN jsreport_report_id VARCHAR,
        ADD CONSTRAINT chk_report_request_attempt_count
          CHECK (attempt_count >= 0);

      INSERT INTO mini_pms.request_type(name, description)
      VALUES ('MONTHLY_REACTIVE', 'Aylık reaktif enerji PDF raporu'),
             ('LIMIT_EXCEEDANCE', 'Limit aşım listesi Excel raporu')
      ON CONFLICT (name) DO NOTHING;

      -- Teslim edilmemiş Kafka olaylarını tüm geçmişi taramadan bul.
      CREATE INDEX idx_report_event_pending ON mini_pms.report_request(id) WHERE event_pending;

      -- Önceden işleme alınmış kayıtlar kurtarma sorgusunda görünsün.
      UPDATE mini_pms.report_request
      SET lease_until = CURRENT_TIMESTAMP
      WHERE status = 'PROCESSING';

      -- Aynı anda gelen talepleri id ile sıralayarak sırayı belirgin tut.
      CREATE INDEX idx_report_request_pending
        ON mini_pms.report_request (requested_at, id)
        WHERE status = 'PENDING';

      CREATE INDEX idx_report_request_expired_lease
        ON mini_pms.report_request (lease_until, id)
        WHERE status = 'PROCESSING';
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX mini_pms.idx_report_event_pending;
      DROP INDEX mini_pms.idx_report_request_expired_lease;
      DROP INDEX mini_pms.idx_report_request_pending;

      ALTER TABLE mini_pms.report_request
        DROP CONSTRAINT chk_report_request_attempt_count,
        DROP COLUMN event_pending, DROP COLUMN dispatch_after,
        DROP COLUMN jsreport_report_id,
        DROP COLUMN error_message,
        DROP COLUMN lease_until,
        DROP COLUMN claimed_by,
        DROP COLUMN attempt_count,
        DROP COLUMN started_at;
    `);
  }
}
