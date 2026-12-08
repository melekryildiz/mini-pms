import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDemandPeakPeriodUniqueness1796018400000
  implements MigrationInterface
{
  name = 'AddDemandPeakPeriodUniqueness1796018400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Aynı gün veya ayı farklı 15 dakikalık işler güncelleyebilir.
    // Birim ve dönem başına tek tepe talebi satırı tut.
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_demand_result_unit_peak_period
        ON mini_pms.demand_result (
          organization_unit_id,
          period_start,
          period_type
        )
        WHERE period_type IN ('DAY', 'MONTH')
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX mini_pms.uq_demand_result_unit_peak_period
    `);
  }
}
