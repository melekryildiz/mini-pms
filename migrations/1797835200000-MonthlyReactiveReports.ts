import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MonthlyReactiveReports1797835200000 implements MigrationInterface {
  async up(db: QueryRunner): Promise<void> {
    await db.query(`
      -- Kullanıcı aynı ay için yeniden rapor isteyebilir. Sadece sistem işini tekilleştir.
      CREATE UNIQUE INDEX uq_system_report_period
        ON mini_pms.report_request (request_type_id, organization_unit_id, (metadata->>'period'))
        WHERE requested_by = 'system';

      INSERT INTO mini_pms.cron_job_definition (job_name, schedule, metadata, description)
      VALUES ('generateMonthlyReactiveReports', '0 6 1 * *',
              '{"timezone":"Europe/Istanbul"}', 'Önceki ayın TM reaktif raporları');
    `);
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query(`
      DELETE FROM mini_pms.cron_job_definition WHERE job_name = 'generateMonthlyReactiveReports';
      DROP INDEX mini_pms.uq_system_report_period;
    `);
  }
}
