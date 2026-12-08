import 'reflect-metadata';

// Proje kökünden çalıştır:
// TSX_TSCONFIG_PATH=apps/calculation-service/tsconfig.app.json node --env-file=.env --import tsx apps/calculation-service/src/seed-cron.ts

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';

import { CronJobDefinitionEntity } from './app/jobs/entities/cron-job-definition.entity.js';

// Seed ayrı bir komuttur; HTTP sunucusu açmaz.
// Yalnızca çalışacağı süre boyunca DB bağlantısı kullanır.
const dataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  database: process.env.POSTGRES_DB,

  entities: [CronJobDefinitionEntity],

  // Seed tablo oluşturmaz veya şema değiştirmez.
  synchronize: false,
  migrationsRun: false,
});

async function seedCron(): Promise<void> {
  try {
    // Komutu proje kökünden çalıştıracağız.
    const filePath = resolve(
      process.cwd(),
      'apps/calculation-service/seeds/energy-calculation.json',
    );

    // Bu dosya projede tuttuğumuz başlangıç verisidir.
    const definition = JSON.parse(
      await readFile(filePath, 'utf8'),
    ) as Pick<
      CronJobDefinitionEntity,
      'job_name' | 'schedule' | 'description' | 'metadata' | 'is_active'
    >;

    await dataSource.initialize();

    const repository =
      dataSource.getRepository(CronJobDefinitionEntity);

    const result = await repository
      .createQueryBuilder()
      .insert()
      .into(CronJobDefinitionEntity)
      .values({
        job_name: definition.job_name,
        schedule: definition.schedule,
        description: definition.description,
        // JSON nesnesini parametre olarak gönder; PostgreSQL jsonb'ye çevirsin.
        // İçeriği SQL metnine eklemiyoruz.
        metadata: () => 'CAST(:cronMetadata AS jsonb)',
        is_active: definition.is_active,
      })
      .setParameter('cronMetadata', JSON.stringify(definition.metadata))

      // job_name zaten varsa ikinci kayıt oluşturma.
      // Mevcut zamanlama veya aktiflik ayarını da değiştirme.
      .orIgnore()
      .returning('id')
      .execute();

    console.log(
      result.raw.length > 0
        ? 'Hesaplama zamanlaması eklendi.'
        : 'Hesaplama zamanlaması zaten var; değiştirilmedi.',
    );
  } finally {
    // İşlem başarısız olsa da açık bağlantıyı kapat.
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  }
}

void seedCron().catch((error: unknown) => {
  console.error(
    error instanceof Error
      ? error.message
      : 'Zamanlama kaydı eklenemedi.',
  );

  process.exitCode = 1;
});
