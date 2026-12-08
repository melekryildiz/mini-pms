import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCalculationJobPeriod1795503600000
  implements MigrationInterface
{
  name = 'AddCalculationJobPeriod1795503600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Eski işlerde hesap dönemi tutulmuyordu.
    // Mevcut kayıt varsa created_at'ten tahmin ederek doldurmuyoruz.
    // Önce bu kayıtların dönemleri ayrıca belirlenmeli.
    const existingJobs: Array<{ id: string }> =
      await queryRunner.query(`
        SELECT id
        FROM mini_pms.calculation_job
        LIMIT 1
      `);

    if (existingJobs.length > 0) {
      throw new Error(
        'calculation_job tablosunda mevcut işler var. ' +
        'period_start değerleri belirlenmeden migration uygulanamaz.',
      );
    }

    await queryRunner.query(`
      ALTER TABLE mini_pms.calculation_job
      ADD COLUMN period_start TIMESTAMPTZ NOT NULL
    `);

    // Aynı birim + iş türü + dönem yalnızca bir kez kaydedilebilir.
    // Redis kilidi sona erse bile bu kural veritabanında korunur.
    await queryRunner.query(`
      ALTER TABLE mini_pms.calculation_job
      ADD CONSTRAINT uq_calculation_job_unit_type_period
      UNIQUE (
        organization_unit_id,
        job_type,
        period_start
      )
    `);

    // Epoch, tarihin saniye karşılığıdır.
    // 900 saniye = 15 dakika.
    // Kalan sıfırsa tarih tam bir 15 dakika sınırındadır.
    await queryRunner.query(`
      ALTER TABLE mini_pms.calculation_job
      ADD CONSTRAINT chk_calculation_job_period
      CHECK (
        isfinite(period_start)
        AND mod(extract(epoch FROM period_start), 900) = 0
      )
    `);

    // Örneğin PENDING işleri dönem sırasıyla aramayı destekler.
    await queryRunner.query(`
      CREATE INDEX idx_calculation_job_status_period
      ON mini_pms.calculation_job (status, period_start)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Geri alma sırasında önce bağlı index ve kuralları kaldır.
    await queryRunner.query(`
      DROP INDEX mini_pms.idx_calculation_job_status_period
    `);

    await queryRunner.query(`
      ALTER TABLE mini_pms.calculation_job
      DROP CONSTRAINT chk_calculation_job_period,
      DROP CONSTRAINT uq_calculation_job_unit_type_period,
      DROP COLUMN period_start
    `);
  }
}