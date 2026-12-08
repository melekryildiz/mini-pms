import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCalculationWorkerState1795672800000
  implements MigrationInterface
{
  name = 'AddCalculationWorkerState1795672800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE mini_pms.calculation_job
        DROP CONSTRAINT chk_calculation_job_status,
        ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN claimed_by UUID,
        ADD COLUMN lease_until TIMESTAMPTZ,
        ADD COLUMN next_attempt_at TIMESTAMPTZ,
        ADD COLUMN last_error TEXT,
        ADD CONSTRAINT chk_calculation_job_attempt_count
          CHECK (attempt_count BETWEEN 0 AND 3);

      -- Eski RUNNING işleri recovery tarafından yeniden sıraya alınabilir.
      UPDATE mini_pms.calculation_job
      SET status = 'IN_PROGRESS', lease_until = clock_timestamp()
      WHERE status = 'RUNNING';

      ALTER TABLE mini_pms.calculation_job
        ADD CONSTRAINT chk_calculation_job_status CHECK (
          status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'NO_DATA')
        );

      CREATE INDEX idx_calculation_job_expired_lease
        ON mini_pms.calculation_job (lease_until, id)
        WHERE status = 'IN_PROGRESS';

      -- Mevcut outbox kayıtları ve scheduler gönderileri hemen uygun olur.
      ALTER TABLE mini_pms.event_outbox
        ADD COLUMN available_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

      CREATE INDEX idx_event_outbox_ready
        ON mini_pms.event_outbox (destination, available_at, id)
        WHERE published_at IS NULL;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX mini_pms.idx_event_outbox_ready;

      ALTER TABLE mini_pms.event_outbox DROP COLUMN available_at;

      DROP INDEX mini_pms.idx_calculation_job_expired_lease;

      ALTER TABLE mini_pms.calculation_job
        DROP CONSTRAINT chk_calculation_job_status,
        DROP CONSTRAINT chk_calculation_job_attempt_count;

      UPDATE mini_pms.calculation_job
      SET status = 'RUNNING'
      WHERE status = 'IN_PROGRESS';

      ALTER TABLE mini_pms.calculation_job
        ADD CONSTRAINT chk_calculation_job_status CHECK (
          status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'NO_DATA')
        ),
        DROP COLUMN last_error,
        DROP COLUMN next_attempt_at,
        DROP COLUMN lease_until,
        DROP COLUMN claimed_by,
        DROP COLUMN attempt_count;
    `);
  }
}
