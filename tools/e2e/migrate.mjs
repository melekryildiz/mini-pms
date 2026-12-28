import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { tsImport } from 'tsx/esm/api';
import { DataSource } from 'typeorm';

export async function migrateTestDatabase(password, verifyRepeat = false) {
  assert.ok(password, 'E2E PostgreSQL parolası eksik');

  // Dosyaları çalışma dizininden bağımsız bul. TypeScript tiplerini tsx kaldırır.
  const directory = new URL('../../migrations/', import.meta.url);
  const files = (await readdir(directory))
    .filter((name) => /^\d+-.+\.ts$/.test(name))
    .sort();
  assert.ok(files.length, 'Migration dosyası bulunamadı');
  const migrations = [];
  for (const file of files) {
    const exports = await tsImport(
      new URL(file, directory).href,
      import.meta.url,
    );
    const classes = Object.values(exports).filter(
      (item) => typeof item?.prototype?.up === 'function',
    );
    assert.equal(classes.length, 1, file);
    migrations.push(classes[0]);
  }

  const db = testDatabase(password, migrations);
  await db.initialize();
  try {
    const applied = await db.runMigrations();
    console.log('Uygulanan migration sayısı', applied.length);
    assert.equal(await db.showMigrations(), false, 'Bekleyen migration var');
    if (verifyRepeat) {
      // Bu doğrulama yalnızca sıfırdan oluşturulmuş test ortamında çalışır.
      assert.equal(applied.length, files.length);
      const repeated = await db.runMigrations();
      assert.equal(repeated.length, 0);
      console.log(
        'İkinci çalıştırmada uygulanan migration sayısı',
        repeated.length,
      );
      const [result] = await db.query(`
        SELECT to_regclass('mini_pms.uq_system_report_period') IS NOT NULL AS indexed,
          count(*)::int AS jobs FROM mini_pms.cron_job_definition
          WHERE job_name = 'generateMonthlyReactiveReports'
      `);
      assert.deepEqual(result, { indexed: true, jobs: 1 });
      console.log('Aylık rapor indeksi ve tekil cron kaydı doğrulandı.');
    }
  } finally {
    await db.destroy();
  }
}

export function testDatabase(password, migrations = []) {
  // Geliştirme .env dosyasına veya varsayılan 5432 portuna geri dönme.
  return new DataSource({
    type: 'postgres',
    host: '127.0.0.1',
    port: 15432,
    username: 'mpms_e2e',
    database: 'mpms_e2e',
    password,
    schema: 'public',
    migrationsTableName: 'migrations',
    migrations,
    synchronize: false,
    connectTimeoutMS: 5000,
  });
}
