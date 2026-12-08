import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReactiveEnergyTotals1795845600000
  implements MigrationInterface
{
  name = 'AddReactiveEnergyTotals1795845600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE mini_pms.reactive_result
        -- Oranı yeniden hesaplamak için gereken payda ve iki pay.
        ADD COLUMN active_import_kwh NUMERIC,
        ADD COLUMN inductive_kvarh NUMERIC,
        ADD COLUMN capacitive_kvarh NUMERIC,

        -- Eski kayıtların üç alanı da boş kalabilir.
        -- Yeni kayıtlarda üç alanın da dolu ve negatif olmaması gerekir.
        ADD CONSTRAINT chk_reactive_result_energy_totals CHECK (
          (
            active_import_kwh IS NULL
            AND inductive_kvarh IS NULL
            AND capacitive_kvarh IS NULL
          )
          OR (
            active_import_kwh IS NOT NULL
            AND inductive_kvarh IS NOT NULL
            AND capacitive_kvarh IS NOT NULL
            AND active_import_kwh >= 0
            AND inductive_kvarh >= 0
            AND capacitive_kvarh >= 0
          )
        ),

        -- Aynı birim, dönem başlangıcı ve dönem türü için tek sonuç.
        -- Gün içinde birçok job aynı DAY ve MONTH satırını günceller.
        ADD CONSTRAINT uq_reactive_result_unit_period
          UNIQUE (organization_unit_id, period_start, period_type);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE mini_pms.reactive_result
        DROP CONSTRAINT uq_reactive_result_unit_period,
        DROP CONSTRAINT chk_reactive_result_energy_totals,
        DROP COLUMN capacitive_kvarh,
        DROP COLUMN inductive_kvarh,
        DROP COLUMN active_import_kwh;
    `);
  }
}