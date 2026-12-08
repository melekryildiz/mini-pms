import {
  Check,
  Column,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

// Mevcut PostgreSQL tablosunun yerini belirtiyoruz.
// Bu sınıf, migration'daki tabloyu uygulama tarafında temsil eder.
@Entity({
  schema: 'mini_pms',
  name: 'cron_job_definition',
})

// Aynı isimde iki zamanlama tanımı olamaz.
// Constraint adı mevcut migration ile aynı.
@Unique('uq_cron_job_definition_job_name', ['job_name'])

// Metadata bir JSON nesnesi olmalı.
// Örneğin {} veya {"timezone": "UTC"} kabul edilir.
@Check(
  'chk_cron_metadata_object',
  `jsonb_typeof("metadata") = 'object'`,
)
export class CronJobDefinitionEntity {
  // Kimliği PostgreSQL üretir.
  // BIGINT değerini JavaScript sayı sınırına takılmamak için
  // uygulamada string olarak taşıyoruz.
  @PrimaryGeneratedColumn('identity', {
    type: 'bigint',
    generatedIdentity: 'BY DEFAULT',
  })
  id!: string;

  // Scheduler'ın tanıyacağı iş adı.
  // Örnek: ENERGY_CALCULATION.
  @Column({ type: 'varchar' })
  job_name!: string;

  // İşin ne zaman başlatılacağını belirleyen cron ifadesi.
  // Değer veritabanından okunacak; burada cron varsayılanı yok.
  @Column({ type: 'varchar' })
  schedule!: string;

  // İnsanların okuyacağı açıklama; zorunlu değil.
  @Column({
    type: 'varchar',
    nullable: true,
  })
  description!: string | null;

  // Zaman dilimi gibi ek ayarlar burada tutulabilir.
  // unknown kullanıyoruz: içindeki alanları kullanmadan önce
  // doğrulamamız gerekecek.
  @Column({
    type: 'jsonb',
    default: () => "'{}'::jsonb",
  })
  metadata!: Record<string, unknown>;

  // false olan tanım yeni iş üretimini başlatmaz.
  @Column({
    type: 'boolean',
    default: true,
  })
  is_active!: boolean;
}