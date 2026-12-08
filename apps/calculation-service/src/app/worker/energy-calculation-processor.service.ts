import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { CalculationIntervalReader } from './calculation-interval-reader.service.js';
import { CalculationMeterClient } from './calculation-meter-client.service.js';
import type { CalculationProcessor } from './calculation-worker.controller.js';
import type {
  CalculationOutcome,
  ClaimedCalculationJob,
} from './calculation-worker-store.service.js';

@Injectable()
export class EnergyCalculationProcessor implements CalculationProcessor {
  constructor(
    private readonly meterClient: CalculationMeterClient,
    private readonly intervalReader: CalculationIntervalReader,
  ) {}

  async calculate(job: ClaimedCalculationJob): Promise<CalculationOutcome> {
    // 1. Sayaç seçimi Unit Service'e ait: fider kendi FEEDER sayacını,
    // trafo kendi MAIN sayacını, TM ise alt trafoların MAIN sayaçlarını kullanır.
    // Trafo MAIN ölçümü alt fiderleri kapsar. Fiderleri tekrar eklemek çift sayım olur.
    // Ağ ve ölçüm okumaları sonuç yazma transaction'ından önce yapılır.
    const meterIds = await this.meterClient.findMeterIds(
      job.organization_unit_id,
    );
    // 2. Seçilen her sayaçtan işin 15 dakikalık dönemine ait ölçümü oku.
    // Reader, gerekli ölçümlerden biri bile eksikse kısmi listeyi kabul etmez.
    const intervals = await this.intervalReader.read(
      meterIds,
      job.period_start,
    );

    if (!intervals?.length) {
      // NO_DATA: bu dönem için yeni bir enerji katkısı yazılmaz.
      // Boş callback ile finish() yalnızca job durumunu kaydeder.
      // RPC veya DB hatası ise buraya ulaşmadan retry akışına gider.
      return { status: 'NO_DATA', persist: async () => undefined };
    }

    // 3. Dört enerji alanını da doğrula. Negatif değerleri toplamak,
    // başka bir sayacın doğru ölçümünü azaltarak toplamı bozabilir.
    for (const interval of intervals) {
      const values = [
        interval.active_import_kwh,
        interval.active_export_kwh,
        interval.inductive_kvarh,
        interval.capacitive_kvarh,
      ];

      // Negatif ve sonlu olmayan değerler hesap hatası olarak retry'a gider.
      if (values.some((value) => !/^\d+(?:\.\d+)?$/.test(value))) {
        throw new Error(
          `Sayaç ${interval.device_id} için geçersiz enerji ölçümü.`,
        );
      }
    }

    // Ondalık ölçümleri tek parametreyle SQL'e taşı. PostgreSQL NUMERIC
    // ile toplar, arada JavaScript Number dönüşümü yapılmaz.
    const measurements = JSON.stringify(intervals);

    return {
      status: 'COMPLETED',
      // 4. finish() job satırını kilitleyip lease ve token'ı doğrular.
      // Bu callback'e sonuç yazımında kullanacağımız transaction manager'ını verir.
      persist: async (manager) => {
        // Aynı birimin farklı 15 dk job'ları aynı DAY ve MONTH satırlarına dokunur.
        // Birim bazlı kilit, 09.00 ve 09.15 gibi iki job'ın aynı günlük veya
        // aylık sonucu birbirinin katkısını görmeden güncellemesini önler.
        // Kilit transaction bitince bırakılır. Sonraki SQL ifadesi yeni katkıyı görür.
        await manager.query(
          `
            SELECT pg_advisory_xact_lock(
              hashtextextended('reactive-result:' || $1::text, 0)
            )
          `,
          [job.organization_unit_id],
        );
        // 5. Seçilen sayaçların toplamını tek INTERVAL satırına kaydet.
        // Parametreler: $1 job, $2 birim, $3 dönem başlangıcı, $4 ölçüm JSON'u.
        await manager.query(
          `
            WITH totals AS (
              SELECT sum(active_import_kwh) AS import_kwh,
                     sum(active_export_kwh) AS export_kwh,
                     sum(inductive_kvarh) AS inductive_kvarh,
                     sum(capacitive_kvarh) AS capacitive_kvarh
              FROM jsonb_to_recordset($4::jsonb) AS measurement(
                active_import_kwh NUMERIC, active_export_kwh NUMERIC,
                inductive_kvarh NUMERIC, capacitive_kvarh NUMERIC
              )
            ),
            -- Pay ve paydayı da sakla. Gün ve ay, yüzdeleri ortalamak yerine
            -- bu enerji değerlerini toplayarak kendi oranını hesaplar.
            reactive AS (
              INSERT INTO mini_pms.reactive_result (
                calculation_job_id,
                organization_unit_id,
                period_start,
                period_type,
                active_import_kwh,
                inductive_kvarh,
                capacitive_kvarh,
                inductive_ratio,
                capacitive_ratio
              )
              SELECT
                $1::bigint,
                $2::bigint,
                $3::timestamptz,
                'INTERVAL',
                import_kwh,
                inductive_kvarh,
                capacitive_kvarh,

                -- Aktif çekiş 0 ise payda NULL olur ve oran NULL kaydedilir.
                inductive_kvarh * 100 / NULLIF(import_kwh, 0),
                capacitive_kvarh * 100 / NULLIF(import_kwh, 0)
              FROM totals
              -- Aynı aralık tekrar işlenirse eski katkının üzerine yaz.
              -- Örneğin 100 kWh düzeltilip 110 kWh olursa katkı 110 kWh kalır.
              ON CONFLICT ON CONSTRAINT uq_reactive_result_unit_period
              DO UPDATE SET
                calculation_job_id = EXCLUDED.calculation_job_id,
                active_import_kwh = EXCLUDED.active_import_kwh,
                inductive_kvarh = EXCLUDED.inductive_kvarh,
                capacitive_kvarh = EXCLUDED.capacitive_kvarh,
                inductive_ratio = EXCLUDED.inductive_ratio,
                capacitive_ratio = EXCLUDED.capacitive_ratio
            )
            -- 15 dakika 0,25 saat eder. Talep kWh / 0,25 = kWh × 4.
            -- Çekiş ve veriş kendi kolonlarına yazılır.
            INSERT INTO mini_pms.demand_result (
              calculation_job_id, organization_unit_id, period_start,
              period_type, demand_kw, export_demand_kw
            )
            SELECT $1::bigint, $2::bigint, $3::timestamptz, 'INTERVAL',
                   import_kwh * 4, export_kwh * 4
            FROM totals
            ON CONFLICT ON CONSTRAINT uq_demand_result_job_period
            DO UPDATE SET demand_kw = EXCLUDED.demand_kw,
                          export_demand_kw = EXCLUDED.export_demand_kw
          `,
          [
            job.id,
            job.organization_unit_id,
            job.period_start.toISOString(),
            measurements,
          ],
        );

        // Az önce yazdığımız 15 dakikalık talep satırı bu transaction'da okunabilir.
        // Aşım ve ilk aşımın outbox kaydı da aynı manager ile yazılır.
        // Sonraki bir yazım hata verirse talep, aşım ve olay birlikte geri alınır.
        await this.recordDemandExceedances(manager, job);

        // 6. DAY veya MONTH yazımı hata verirse INTERVAL da geri alınır.
        // Job ancak bütün sonuçlar yazıldıktan sonra aynı transaction'da COMPLETED olur.
        const aggregatedReactiveRows = await manager.query<Array<{ id: string }>>(
          `
            WITH calendar AS (
              -- Oturumun saat diliminden bağımsız UTC takvim sınırlarını bul.
              SELECT
                date_trunc('day', $3::timestamptz AT TIME ZONE 'UTC') AS day_start,
                date_trunc('month', $3::timestamptz AT TIME ZONE 'UTC') AS month_start
            ),
            periods AS (
              -- Her job, içinde bulunduğu gün ve ay için birer satır günceller.
              SELECT
                'DAY' AS period_type,
                day_start AT TIME ZONE 'UTC' AS start_at,
                (day_start + INTERVAL '1 day') AT TIME ZONE 'UTC' AS end_at
              FROM calendar

              UNION ALL

              SELECT
                'MONTH',
                month_start AT TIME ZONE 'UTC',
                (month_start + INTERVAL '1 month') AT TIME ZONE 'UTC'
              FROM calendar
            ),
                        demand_peaks AS (
              -- Sadece bu birimin 15 dakikalık sonuçlarından tepeyi hesapla.
              -- Çekiş ve veriş farklı aralıklarda tepe yapabilir.
              SELECT
                p.period_type,
                p.start_at,
                MAX(d.demand_kw) AS import_peak_kw,
                MAX(d.export_demand_kw) AS export_peak_kw
              FROM periods AS p
              JOIN mini_pms.demand_result AS d
                ON d.organization_unit_id = $2::bigint
               AND d.period_type = 'INTERVAL'
               -- Başlangıç dahil, bitiş hariç.
               -- Gece yarısındaki ölçüm yeni güne, ayın ilk ölçümü yeni aya girer.
               AND d.period_start >= p.start_at
               AND d.period_start < p.end_at
              GROUP BY p.period_type, p.start_at
            ),
            upsert_demand_peaks AS (
              INSERT INTO mini_pms.demand_result (
                calculation_job_id,
                organization_unit_id,
                period_start,
                period_type,
                demand_kw,
                export_demand_kw
              )
              SELECT
                $1::bigint,
                $2::bigint,
                start_at,
                period_type,
                import_peak_kw,
                export_peak_kw
              FROM demand_peaks
              -- Koşul migration'daki kısmi indeksle eşleşir.
              -- Farklı job'lar aynı birim ve dönem için aynı satırı günceller.
              ON CONFLICT (organization_unit_id, period_start, period_type)
                WHERE period_type IN ('DAY', 'MONTH')
              DO UPDATE SET
                calculation_job_id = EXCLUDED.calculation_job_id,
                -- Güncel aralıkların MAX değerini doğrudan yaz.
                -- Eski tepeyi üreten ölçüm düzeltilirse tepe de düşebilmeli.
                demand_kw = EXCLUDED.demand_kw,
                export_demand_kw = EXCLUDED.export_demand_kw
              RETURNING id
            ),
            totals AS (
              -- Önce enerjileri topla.
              SELECT p.period_type, p.start_at,
                     SUM(r.active_import_kwh) AS import_kwh,
                     SUM(r.inductive_kvarh) AS inductive_kvarh,
                     SUM(r.capacitive_kvarh) AS capacitive_kvarh
              FROM periods AS p
              JOIN mini_pms.reactive_result AS r
                -- Çift sayımı önle: yalnızca bu birimin INTERVAL satırları.
                -- Alt birimler ve önceki DAY/MONTH toplamları tekrar toplanmaz.
                ON r.organization_unit_id = $2::bigint
               AND r.period_type = 'INTERVAL'
                -- Başlangıç dahil, bitiş hariç. Tam gece yarısı yeni güne girer.
               AND r.period_start >= p.start_at
               AND r.period_start < p.end_at
              GROUP BY p.period_type, p.start_at
              -- SUM, NULL girdileri atlar. COUNT farkı, enerjisi henüz
              -- doldurulmamış eski bir aralıktan kısmi toplam çıkmasını önler.
              HAVING COUNT(*) = COUNT(r.active_import_kwh)
            )
            INSERT INTO mini_pms.reactive_result (
              calculation_job_id, organization_unit_id, period_start,
              period_type, active_import_kwh, inductive_kvarh, capacitive_kvarh,
              inductive_ratio, capacitive_ratio
            )
            SELECT $1::bigint, $2::bigint, start_at, period_type,
                   import_kwh, inductive_kvarh, capacitive_kvarh,
                   -- Tek aralık sıfır çekişle de reaktif katkı verebilir.
                   -- Günün veya ayın toplam çekişi sıfırsa oran NULL kalır.
                   inductive_kvarh * 100 / NULLIF(import_kwh, 0),
                   capacitive_kvarh * 100 / NULLIF(import_kwh, 0)
            FROM totals
            -- Birim, dönem başlangıcı ve dönem türü birlikte satırı belirler.
            -- Yeni toplam eski toplamın üzerine eklenmez, onun yerini alır.
            ON CONFLICT ON CONSTRAINT uq_reactive_result_unit_period
            DO UPDATE SET calculation_job_id = EXCLUDED.calculation_job_id,
                          active_import_kwh = EXCLUDED.active_import_kwh,
                          inductive_kvarh = EXCLUDED.inductive_kvarh,
                          capacitive_kvarh = EXCLUDED.capacitive_kvarh,
                          inductive_ratio = EXCLUDED.inductive_ratio,
                          capacitive_ratio = EXCLUDED.capacitive_ratio
            RETURNING id::text AS id
          `,
          [job.id, job.organization_unit_id, job.period_start.toISOString()],
        );

        // Aşım ve outbox yazımını sonuçlarla aynı transaction'da yap.
        await this.recordReactiveExceedances(
          manager,
          job,
          aggregatedReactiveRows.map(({ id }) => id),
        );
      },
    };
  }

  private async recordReactiveExceedances(
    manager: EntityManager,
    job: ClaimedCalculationJob,
    aggregatedResultIds: string[],
  ): Promise<void> {
    await manager.query(
      `
        WITH evaluated AS (
          SELECT r.id AS reactive_result_id, r.organization_unit_id,
                 r.period_start, r.period_type, ratio.limit_type,
                 ratio.actual_value, cfg.id AS reactive_limit_config_id,
                 cfg.limit_value
          FROM mini_pms.reactive_result AS r
          -- Endüktif ve kapasitif oranları kendi limitleriyle karşılaştır.
          CROSS JOIN LATERAL ( --LATERAL sayesinde her satıra özel olarak alt sorgu içerisinde daha karmaşık işlemler yapabiliriz
            VALUES ('INDUCTIVE', r.inductive_ratio),
                   ('CAPACITIVE', r.capacitive_ratio)
          ) AS ratio(limit_type, actual_value)
          JOIN mini_pms.reactive_limit_config AS cfg
            ON cfg.organization_unit_id = r.organization_unit_id
           AND cfg.limit_type = ratio.limit_type
           AND cfg.valid_from <= r.period_start
           AND (cfg.valid_to IS NULL OR r.period_start < cfg.valid_to)
          WHERE r.organization_unit_id = $3::bigint
            AND (
              (r.calculation_job_id = $1::bigint AND r.period_type = 'INTERVAL')
              OR r.id = ANY($2::bigint[])
            )
            -- Tanımsız oran mevcut aşımı açmaz veya kapatmaz.
            AND ratio.actual_value IS NOT NULL
        ),
        updated AS (
          UPDATE mini_pms.limit_exceedance AS e
          SET reactive_result_id = CASE WHEN c.actual_value > c.limit_value
                THEN c.reactive_result_id ELSE e.reactive_result_id END,
              reactive_limit_config_id = CASE WHEN c.actual_value > c.limit_value
                THEN c.reactive_limit_config_id ELSE e.reactive_limit_config_id END,
              -- Aşım kapanırken son aşım değerlerini tarihçe için koru.
              actual_value = CASE WHEN c.actual_value > c.limit_value
                THEN c.actual_value ELSE e.actual_value END,
              limit_value = CASE WHEN c.actual_value > c.limit_value
                THEN c.limit_value ELSE e.limit_value END,
              resolved_at = CASE WHEN c.actual_value > c.limit_value
                THEN NULL ELSE COALESCE(e.resolved_at, statement_timestamp()) END
          FROM evaluated AS c
          WHERE e.organization_unit_id = c.organization_unit_id
            AND e.period_start = c.period_start
            AND e.period_type = c.period_type
            AND e.limit_type = c.limit_type
            AND e.reactive_result_id IS NOT NULL
          RETURNING e.organization_unit_id, e.period_start,
                    e.period_type, e.limit_type
        ),
        inserted AS (
          INSERT INTO mini_pms.limit_exceedance (
            organization_unit_id, reactive_result_id, reactive_limit_config_id,
            period_start, period_type, limit_type, actual_value, limit_value
          )
          SELECT c.organization_unit_id, c.reactive_result_id,
                 c.reactive_limit_config_id, c.period_start, c.period_type,
                 c.limit_type, c.actual_value, c.limit_value
          FROM evaluated AS c
          WHERE c.actual_value > c.limit_value
            AND NOT EXISTS (
              SELECT 1 FROM updated AS u
              WHERE u.organization_unit_id = c.organization_unit_id
                AND u.period_start = c.period_start
                AND u.period_type = c.period_type
                AND u.limit_type = c.limit_type
            )
          ON CONFLICT ON CONSTRAINT uq_limit_exceedance_unit_period_type
          DO NOTHING
          RETURNING id, organization_unit_id, period_start,
                    period_type, limit_type, actual_value, limit_value
        )
        -- Aynı aşım tekrar hesaplanırsa yeni Kafka olayı oluşturma.
        INSERT INTO mini_pms.event_outbox (
          event_id, destination, message_key, payload
        )
        SELECT gen_random_uuid(), 'mpms.limit.exceeded', organization_unit_id::text,
               jsonb_build_object(
                 'exceedanceId', id::text,
                 'unitId', organization_unit_id::text,
                 'periodStart', period_start,
                 'periodType', period_type,
                 'limitType', limit_type,
                 'actualValue', actual_value::text,
                 'limitValue', limit_value::text
               )
        FROM inserted
      `,
      [job.id, aggregatedResultIds, job.organization_unit_id],
    );
  }

// private: Bu metot yalnızca tanımlandığı class içerisinden çağrılabilir.
// async: Asenkron veritabanı işlemi yapacağımızı belirtir.
//
// EntityManager: TypeORM'un hazır class'ıdır.
// Veritabanında SELECT, INSERT, UPDATE, DELETE gibi işlemler yapar.
// Dışarıdan manager almamız, işlemin mevcut transaction içerisinde
// çalıştırılabilmesini sağlar.
//
// ClaimedCalculationJob: Projemizde tanımlanan job tipidir.
// Hesaplama için alınmış olan işin bilgilerini taşır.
//
// Promise<void>: Fonksiyon asenkron çalışır fakat değer döndürmez.
private async recordDemandExceedances(
  manager: EntityManager,
  job: ClaimedCalculationJob,
): Promise<void> {

  // manager.query() TypeORM'un hazır metodudur.
  // Raw SQL sorgusunu PostgreSQL'e gönderir.
  // await ile sorgunun tamamlanmasını bekleriz.
  await manager.query(
    `


      -- Burada toplam 5 CTE var:
      --
      -- 1. demand      -> Hesaplanan demand sonucunu getir.
      -- 2. comparisons -> Limitleri karşılaştır, aşımları bul.
      -- 3. updated     -> Mevcut aşımları güncelle.
      -- 4. resolved    -> Artık gerçekleşmeyen aşımları kapat.
      -- 5. inserted    -> Yeni aşımları kaydet.
      --
      -- Son olarak yeni aşımları event_outbox'a yazacağız.


      WITH demand AS (

        SELECT

          -- Demand sonucunun kendi ID'si.
          id,

          -- Hesaplamanın hangi birime ait olduğu.
          organization_unit_id,

          -- Hesaplamanın ait olduğu dönemin başlangıcı.
          period_start,

          -- Hesaplama döneminin türü.
          period_type,

          -- Şebekeden çekilen güç (IMPORT).
          demand_kw,

          -- Şebekeye verilen güç (EXPORT).
          export_demand_kw

        FROM mini_pms.demand_result

        -- Sadece şu anda çalıştırdığımız job'ın
        -- oluşturduğu hesaplama sonucunu getir.

        WHERE calculation_job_id = $1::bigint


          AND period_start = $2::timestamptz


          AND period_type = 'INTERVAL'

      ),


      comparisons AS (


        -- demand CTE'sinde tek satır içerisinde
        -- hem IMPORT hem EXPORT değerleri bulunuyor.
        --
        -- Fakat IMPORT ve EXPORT limitleri birbirinden farklı.
        --
        -- Bu nedenle tek satırı iki ayrı satıra dönüştüreceğiz.

        SELECT

          -- Demand sonucunun ID'sini al.

          d.id AS demand_result_id,

          d.organization_unit_id,
          d.period_start,
          d.period_type,


          direction.limit_type,

          -- Hesaplanan gerçek güç değeri.
          direction.actual_value,

          -- Karşılaştırılan güç limitinin ID'si.
          config.id AS power_limit_config_id,

          -- Tanımlanan güç limiti.
          config.limit_kw AS limit_value

        FROM demand AS d


        -- CROSS JOIN: Satırların kombinasyonunu oluşturur.
        --
        -- LATERAL: Sağ taraftaki sorgunun sol taraftaki
        -- satırın kolonlarına erişebilmesini sağlar.

        -- VALUES: Elle satır oluşturmamızı sağlayan SQL yapısı.
        CROSS JOIN LATERAL (
          VALUES

            ('IMPORT', d.demand_kw),

            ('EXPORT', d.export_demand_kw)

        -- Oluşturduğumuz sanal tablonun adı direction.
        --
        -- Birinci kolonun adı: limit_type
        -- İkinci kolonun adı: actual_value
        ) AS direction(limit_type, actual_value)



        -- demand CTE'sinden gelen satır:
        --
        -- unit_id | demand_kw | export_demand_kw
        --    15   |    120    |       30
        --
        -- CROSS JOIN LATERAL sonrasında:
        --
        -- unit_id | limit_type | actual_value
        --    15   | IMPORT     | 120
        --    15   | EXPORT     | 30
        --

        -- Şimdi her satırı kendisine ait güç limitiyle
        -- eşleştireceğiz.
        JOIN mini_pms.power_limit_config AS config


          ON config.organization_unit_id = d.organization_unit_id
         AND config.limit_type = direction.limit_type
         AND config.valid_from <= d.period_start
         AND (
           config.valid_to IS NULL
           OR d.period_start < config.valid_to
         )



        -- Şimdi yalnızca limiti aşan satırları alıyoruz.
        WHERE direction.actual_value > config.limit_kw


        -- Eğer bir yön için tanımlanmış geçerli limit
        -- yoksa INNER JOIN nedeniyle o yön sonuçta bulunmaz.
      ),


      updated AS (


        -- Aynı hesaplama dönemi yeniden hesaplanmış olabilir.


        UPDATE mini_pms.limit_exceedance AS e

        -- e: limit_exceedance tablosunun alias'ı.
        -- c: comparisons CTE'sinin alias'ı.

        SET

            -- Aşımı en güncel demand sonucuna bağla.
            demand_result_id = c.demand_result_id,

            -- Hesaplamada kullanılan limitin ID'sini güncelle.
            power_limit_config_id = c.power_limit_config_id,

            -- Yeni hesaplanan gerçek değeri kaydet.
            actual_value = c.actual_value,

            -- Yeni karşılaştırılan limit değerini kaydet.
            limit_value = c.limit_value,

            -- Aşım şu anda tekrar gerçekleştiği için
            -- çözülmüş/kapanmış durumda olmamalı.
            --
            -- Daha önce kapanmış bir aşım varsa
            -- tekrar aktif hale getiriyoruz.
            resolved_at = NULL

        -- Güncellenecek değerleri comparisons'tan al.
        FROM comparisons AS c


        WHERE e.organization_unit_id = c.organization_unit_id

          -- Aynı hesaplama dönemi.
          AND e.period_start = c.period_start

          -- Aynı dönem türü.
          AND e.period_type = c.period_type

          -- Aynı limit yönü.
          AND e.limit_type = c.limit_type

          -- Sadece demand aşım kayıtlarını güncelle.
          -- Reaktif aşımlara dokunma.
          AND e.demand_result_id IS NOT NULL



      ),


      resolved AS (

        -- Eski aşım kaydını DELETE ile silmiyoruz.
        -- Tarihçeyi korumak için resolved_at dolduruyoruz.

        UPDATE mini_pms.limit_exceedance AS e

        SET resolved_at = statement_timestamp()


        FROM demand AS d

        -- Yeniden hesaplanan birimin kayıtlarına bak.
        WHERE e.organization_unit_id = d.organization_unit_id

          -- Sadece yeniden hesaplanan döneme bak.
          AND e.period_start = d.period_start


          AND e.period_type = d.period_type

          AND e.demand_result_id IS NOT NULL

          -- Sadece henüz kapatılmamış aşımları kapat.

          AND e.resolved_at IS NULL



          -- Mevcut aşımın yönü comparisons içerisinde
          -- hâlâ bulunuyor mu diye kontrol ediyoruz.
          AND NOT EXISTS (

            SELECT 1

            FROM comparisons AS c
            WHERE c.limit_type = e.limit_type
          )

      ),


      inserted AS (

        -- ilk kez gerçekleşen aşımlar henüz
        -- limit_exceedance tablosunda bulunmuyor.

        INSERT INTO mini_pms.limit_exceedance (

          -- Aşım hangi organizasyon birimine ait?
          organization_unit_id,

          -- Hangi demand hesaplamasında gerçekleşti?
          demand_result_id,

          -- Hangi güç limiti aşıldı?
          power_limit_config_id,

          -- Hangi hesaplama döneminde gerçekleşti?
          period_start,

          -- Dönem türü ne?
          period_type,

          -- IMPORT mu EXPORT mu?
          limit_type,

          -- Hesaplanan gerçek değer ne?
          actual_value,

          -- Aşılan limit değeri ne?
          limit_value
        )


        SELECT
          organization_unit_id,
          demand_result_id,
          power_limit_config_id,
          period_start,
          period_type,
          limit_type,
          actual_value,
          limit_value

        FROM comparisons


        ON CONFLICT ON CONSTRAINT
          uq_limit_exceedance_unit_period_type

        -- Aynı kayıt zaten varsa hiçbir şey yapma.
        -- Hata fırlatma, ikinci bir kayıt oluşturma.
        DO NOTHING



        RETURNING

          -- Yeni oluşturulan aşımın otomatik üretilen ID'si.
          id,

          organization_unit_id,
          period_start,
          period_type,
          limit_type,
          actual_value,
          limit_value




      )

      -- Burada doğrudan Kafka'ya mesaj göndermiyoruz.
      --
      -- Önce event_outbox tablosuna event kaydediyoruz.

      -- Aşım kaydı başarılı olurken event'in kaybolmasını
      -- veya aşım kaydı başarısızken event gönderilmesini
      -- engellemek.
      --
      -- Aşım ve outbox kaydı aynı SQL statement'ında
      -- oluşturulur. Transaction kullanılıyorsa birlikte
      -- commit veya rollback edilir.
      --
      -- Outbox publisher daha sonra bu event'i okuyup
      -- Kafka'ya gönderecek.

      INSERT INTO mini_pms.event_outbox (

        -- Event'in benzersiz kimliği.
        event_id,

        -- Event'in gönderileceği hedef/topic.
        destination,

        -- Kafka mesajının key değeri.
        message_key,

        -- Event'in taşıdığı veri.
        payload
      )

      SELECT


        gen_random_uuid(),



        'mpms.limit.exceeded',


        -- Kafka message key olarak birim ID'sini kullanıyoruz.

        organization_unit_id::text,

        jsonb_build_object(

          -- Aşımın ID'si.
          'exceedanceId', id::text,

          -- Organizasyon biriminin ID'si.
          'unitId', organization_unit_id::text,

          -- Aşımın gerçekleştiği hesaplama dönemi.
          'periodStart', period_start,

          -- Dönem türü.
          'periodType', period_type,

          -- IMPORT veya EXPORT.
          'limitType', limit_type,

          -- Hesaplanan gerçek değer.
          'actualValue', actual_value::text,

          -- Tanımlanan limit.
          'limitValue', limit_value::text


        )

      FROM inserted
 -- demand      -> Hesaplanan güç değerleri.
-- comparisons -> Limiti aşan güç değerleri.
-- updated     -> Mevcut aşımları güncelle.
-- resolved    -> Artık geçerli olmayan aşımları kapat.
-- inserted    -> Yeni aşımları kaydet ve döndür.
-- event_outbox -> Yeni aşımlar için Kafka event'i oluştur.



    `,

    // SQL sorgusuna gönderdiğimiz parametreler.
    //
    // $1 = job.id
    // $2 = job.period_start.toISOString()
    //
    // toISOString() JavaScript Date class'ının hazır metodudur.
    // Tarihi UTC tabanlı ISO 8601 string'ine dönüştürür.
    //
    // Örnek:
    // 2026-12-04T10:00:00.000Z
    //
    // Parametreleri SQL string'inin içine doğrudan
    // birleştirmek yerine ayrı gönderiyoruz.
    //
    // Bu yöntem SQL injection saldırılarına karşı
    // korunmamıza yardımcı olur.
    [job.id, job.period_start.toISOString()],
  );
}

}
