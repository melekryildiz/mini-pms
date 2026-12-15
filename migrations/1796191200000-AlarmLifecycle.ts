// TypeORM'un migration oluşturmak için sunduğu
// interface ve sorgu çalıştırma aracını içeri aktarıyoruz.

import { MigrationInterface, QueryRunner } from 'typeorm';

// Migration sınıfımızı oluşturuyoruz.
//
// Sınıf adının sonundaki timestamp değeri,
// migration dosyasındaki timestamp ile aynı olmalıdır.

export class AlarmLifecycle1796191200000 implements MigrationInterface {
  // TypeORM migration'ı bu isimle tanıyabilir.
  name = 'AlarmLifecycle1796191200000';

  // =====================================================
  // UP
  // =====================================================
  //
  // Migration çalıştırıldığında uygulanacak
  // veritabanı değişikliklerini burada tanımlıyoruz.

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Alarmın hangi limit türünden kaynaklandığını
    // saklamak için yeni bir kolon oluşturuyoruz.

    await queryRunner.query(`
      ALTER TABLE mini_pms.alarm
      ADD COLUMN alarm_type VARCHAR
    `);

    // Bir alarmın kaç farklı limit aşımı nedeniyle
    // oluştuğunu saklayacağız.

    await queryRunner.query(`
      ALTER TABLE mini_pms.alarm
      ADD COLUMN occurrence_count INTEGER
      NOT NULL DEFAULT 1
    `);

    // sayacın 0 veya negatif değer
    // almasını engelliyoruz.

    await queryRunner.query(`
      ALTER TABLE mini_pms.alarm
      ADD CONSTRAINT chk_alarm_occurrence_count
      CHECK (occurrence_count > 0)
    `);

    // Bir alarmın türü mutlaka bilinmelidir.

    await queryRunner.query(`
      ALTER TABLE mini_pms.alarm
      ALTER COLUMN alarm_type SET NOT NULL
    `);

    // Aynı organizasyon birimi ve alarm türü için
    // yalnızca bir aktif alarm bulunmasını sağlıyoruz.

    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_alarm_active_unit_type

      ON mini_pms.alarm (
        organization_unit_id,
        alarm_type
      )

      WHERE status IN (
        'OPEN',
        'ACKNOWLEDGED'
      )
    `);

    // Kafka tarafından teslim edilen ve başarıyla
    // işlenen olayların kimliklerini burada saklayacağız.
    // DEFAULT NOW() sayesinde kayıt eklenirken
    // zaman otomatik olarak atanır.

    await queryRunner.query(`
      CREATE TABLE mini_pms.alarm_processed_event (

        event_id UUID PRIMARY KEY,

        processed_at TIMESTAMPTZ
          NOT NULL DEFAULT NOW()

      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE mini_pms.alarm_processed_event
    `);

    await queryRunner.query(`
      DROP INDEX mini_pms.uq_alarm_active_unit_type
    `);

    await queryRunner.query(`
      ALTER TABLE mini_pms.alarm
      DROP CONSTRAINT chk_alarm_occurrence_count
    `);

    await queryRunner.query(`
      ALTER TABLE mini_pms.alarm
      DROP COLUMN occurrence_count
    `);

    await queryRunner.query(`
      ALTER TABLE mini_pms.alarm
      DROP COLUMN alarm_type
    `);
  }
}
