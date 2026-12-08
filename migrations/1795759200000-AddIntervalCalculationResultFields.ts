import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddIntervalCalculationResultFields1795759200000
  implements MigrationInterface
{
  name = 'AddIntervalCalculationResultFields1795759200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE mini_pms.reactive_result
        ALTER COLUMN inductive_ratio DROP NOT NULL,
        ALTER COLUMN capacitive_ratio DROP NOT NULL;

      -- Eski dönemler için veriş talebi bilinmiyor.
      ALTER TABLE mini_pms.demand_result
        ADD COLUMN export_demand_kw NUMERIC(12, 4),
        ADD CONSTRAINT chk_demand_result_export CHECK (export_demand_kw >= 0);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      -- Tanımsız oranlar varsa PostgreSQL bu geri dönüşü durdurur.
      ALTER TABLE mini_pms.reactive_result
        ALTER COLUMN inductive_ratio SET NOT NULL,
        ALTER COLUMN capacitive_ratio SET NOT NULL;

      ALTER TABLE mini_pms.demand_result
        DROP CONSTRAINT chk_demand_result_export,
        DROP COLUMN export_demand_kw;
    `);
  }
}
