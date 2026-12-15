# D-02 — Veri modeli

İlk çizim temel şemayı, F4 çizimi ise hesaplama tablolarının ilgili migration’lar sonrasındaki halini gösterir.

## F4 öncesi temel şema

```mermaid
erDiagram
    organization_unit_type {
        bigint id PK
        varchar type UK
    }
    organization_unit {
        bigint id PK
        bigint parent_id FK
        bigint organization_unit_type_id FK
        varchar code UK
        varchar name
        boolean is_active
        boolean is_deleted
        timestamptz created_at
        varchar created_by
        timestamptz updated_at
        varchar updated_by
        timestamptz deleted_at
        varchar deleted_by
    }
    organization_unit_log {
        bigint id PK
        bigint organization_unit_id FK
        varchar action
        jsonb changes
        timestamptz created_at
        varchar created_by
    }
    device {
        bigint id PK
        bigint organization_unit_id FK
        varchar serial_no
        varchar role
        numeric multiplier
        jsonb metadata
        boolean is_active
        boolean is_deleted
        timestamptz created_at
        varchar created_by
        timestamptz updated_at
        varchar updated_by
        timestamptz deleted_at
        varchar deleted_by
    }
    device_log {
        bigint id PK
        bigint device_id FK
        varchar action
        jsonb changes
        timestamptz created_at
        varchar created_by
    }
    reactive_limit_config {
        bigint id PK
        bigint organization_unit_id FK
        varchar limit_type
        numeric limit_value
        timestamptz valid_from
        timestamptz valid_to
    }
    interval {
        bigint id PK
        bigint device_id FK
        timestamptz period_start
        numeric multiplier_applied
        numeric active_import_kwh
        numeric active_export_kwh
        numeric inductive_kvarh
        numeric capacitive_kvarh
    }
    cron_job_definition {
        bigint id PK
        varchar job_name UK
        varchar schedule
        varchar description
        jsonb metadata
        boolean is_active
    }
    calculation_job {
        bigint id PK
        bigint cron_job_definition_id FK
        bigint organization_unit_id FK
        varchar job_type
        varchar status
        timestamptz started_at
        timestamptz completed_at
        timestamptz created_at
    }
    reactive_result {
        bigint id PK
        bigint calculation_job_id FK
        bigint organization_unit_id FK
        timestamptz period_start
        varchar period_type
        numeric inductive_ratio
        numeric capacitive_ratio
        timestamptz created_at
    }
    demand_result {
        bigint id PK
        bigint calculation_job_id FK
        bigint organization_unit_id FK
        timestamptz period_start
        varchar period_type
        numeric demand_kw
        timestamptz created_at
    }
    limit_exceedance {
        bigint id PK
        bigint organization_unit_id FK
        bigint reactive_result_id FK
        bigint reactive_limit_config_id FK
        varchar limit_type
        numeric actual_value
        numeric limit_value
        timestamptz created_at
    }
    alarm {
        bigint id PK
        bigint limit_exceedance_id FK
        bigint organization_unit_id FK
        varchar status
        text message
        timestamptz first_seen_at
        timestamptz last_seen_at
        timestamptz acknowledged_at
        varchar acknowledged_by
        timestamptz closed_at
        varchar closed_by
    }
    request_type {
        bigint id PK
        varchar name UK
        text description
        boolean is_active
    }
    report_request {
        bigint id PK
        bigint request_type_id FK
        bigint organization_unit_id FK
        varchar status
        timestamptz period_start
        timestamptz period_end
        jsonb metadata
        timestamptz requested_at
        varchar requested_by
        timestamptz completed_at
        text file_path
    }

    organization_unit_type ||--o{ organization_unit : classifies
    organization_unit o|--o{ organization_unit : parent
    organization_unit ||--o{ organization_unit_log : logs
    organization_unit ||--o{ device : has
    device ||--o{ device_log : logs
    organization_unit ||--o{ reactive_limit_config : limits
    device ||--o{ interval : measures
    cron_job_definition o|--o{ calculation_job : schedules
    organization_unit ||--o{ calculation_job : runs
    calculation_job ||--o{ reactive_result : produces
    calculation_job ||--o{ demand_result : produces
    organization_unit ||--o{ reactive_result : owns
    organization_unit ||--o{ demand_result : owns
    organization_unit ||--o{ limit_exceedance : has
    reactive_result ||--o{ limit_exceedance : triggers
    reactive_limit_config ||--o{ limit_exceedance : defines
    limit_exceedance ||--o{ alarm : triggers
    organization_unit ||--o{ alarm : has
    request_type ||--o{ report_request : categorizes
    organization_unit ||--o{ report_request : requests
```

## Mevcut kurallar

- Tablolar `mini_pms` şemasında. Kimlikler `BIGINT`; TypeScript tarafında string kullanılır.
- `organization_unit.parent_id` boş olabilir; kök birimin üst birimi yoktur.
- Birim ve cihazlar soft-delete kullanır. Aktif ve silinmemiş kayıtlar işleme alınır.
- Sayaç rolü yalnız `MAIN` veya `FEEDER`; `multiplier` pozitif NUMERIC(18,6), varsayılan 1.
- `device.serial_no` silinmiş kayıtlar dahil unique. Aynı birimde aktif ve silinmemiş
  MAIN sayaç için partial unique index var; ikinci aktif MAIN oluşturulamaz.
- Ingestion dört ham enerjiyi SQL NUMERIC ile çarpar. `interval.multiplier_applied`
  ilk kayıt çarpanını saklar; tekrar gelen ölçüm bu çarpanla karşılaştırılır.
  Redis'e de çarpılmış DB değerleri gider. Eski ölçümler çarpan 1 ile korunur.
- `interval` için `(device_id, period_start)` unique. Enerjiler negatif olamaz.
- `cron_job_definition.job_name` unique. `schedule` zamanlamayı tutar; metadata JSON nesnesidir.
- `calculation_job.cron_job_definition_id` boş olabilir; elle başlatılan iş cron'a bağlı olmayabilir.
- İşte `started_at` ve `completed_at` başlangıçta boştur.
- Temel şemadaki sonuç unique anahtarı `(calculation_job_id, period_start, period_type)`.
  Farklı job ID ile yeniden hesaplamada bu anahtar tek başına yeterli değildir.
- Reaktif limitlerin bitiş tarihi boş olabilir. Aynı birim ve limit türünde tarih aralıkları çakışamaz.
- Temel şemada `limit_exceedance` reaktif sonuca ve reaktif limite bağlıdır. F4 şeması güç talebi aşımlarını da kapsar.

## F4 hesaplama şeması

Bu çizim F4 migration’larıyla oluşan hesaplama, limit ve outbox tablolarını gösterir.
`calculation_job` tek birim ve tek 15 dakikalık dönem için reaktif + talep hesabını temsil eder.
Günlük/aylık kümülatif sonuçlar da aynı çalıştırmada güncellenir.

```mermaid
erDiagram
    cron_job_definition {
        bigint id PK
        varchar job_name UK
        varchar schedule
        varchar description "null olabilir"
        jsonb metadata "timezone ve catchUpPeriods"
        boolean is_active
    }
    calculation_job {
        bigint id PK
        bigint cron_job_definition_id FK "elle is icin null"
        bigint organization_unit_id FK
        varchar job_type "ENERGY_CALCULATION"
        timestamptz period_start "UTC ve 15 dakika siniri"
        varchar status
        integer attempt_count "baslangicta 0"
        uuid claimed_by "calistirma sahipligi; null olabilir"
        timestamptz lease_until "sahiplik sonu; null olabilir"
        timestamptz next_attempt_at "tekrar deneme zamani"
        text last_error "null olabilir"
        timestamptz started_at "null olabilir"
        timestamptz completed_at "null olabilir"
        timestamptz created_at
    }
    reactive_result {
        bigint id PK
        bigint calculation_job_id FK
        bigint organization_unit_id FK
        timestamptz period_start
        varchar period_type "INTERVAL DAY MONTH"
        numeric active_import_kwh "eski kayitlarda null olabilir"
        numeric inductive_kvarh
        numeric capacitive_kvarh
        numeric inductive_ratio "aktif sifirsa null"
        numeric capacitive_ratio "aktif sifirsa null"
        timestamptz created_at
    }
    demand_result {
        bigint id PK
        bigint calculation_job_id FK
        bigint organization_unit_id FK
        timestamptz period_start
        varchar period_type "INTERVAL DAY MONTH"
        numeric demand_kw "cekis talebi kW"
        numeric export_demand_kw "veris talebi kW; null olabilir"
        timestamptz created_at
    }
    reactive_limit_config {
        bigint id PK
        bigint organization_unit_id FK
        varchar limit_type "INDUCTIVE CAPACITIVE"
        numeric limit_value "yuzde"
        timestamptz valid_from
        timestamptz valid_to "null olabilir"
    }
    power_limit_config {
        bigint id PK
        bigint organization_unit_id FK
        varchar limit_type "IMPORT EXPORT"
        numeric limit_kw
        timestamptz valid_from
        timestamptz valid_to "null olabilir"
    }
    limit_exceedance {
        bigint id PK
        bigint organization_unit_id FK
        bigint reactive_result_id FK "reaktif asimda dolu"
        bigint demand_result_id FK "talep asiminda dolu"
        bigint reactive_limit_config_id FK "reaktif asimda dolu"
        bigint power_limit_config_id FK "talep asiminda dolu"
        timestamptz period_start
        varchar period_type
        varchar limit_type "INDUCTIVE CAPACITIVE IMPORT EXPORT"
        numeric actual_value
        numeric limit_value
        timestamptz resolved_at "acik asimda null"
        timestamptz created_at
    }
    event_outbox {
        bigint id PK
        uuid event_id UK
        varchar destination
        varchar message_key
        jsonb payload
        timestamptz created_at
        timestamptz available_at "gonderime uygunluk zamani"
        timestamptz published_at "gonderilmediyse null"
    }
    organization_unit ||--o{ calculation_job : hesaplanir
    cron_job_definition o|--o{ calculation_job : baslatir
    organization_unit ||--o{ reactive_limit_config : reaktif_limit
    organization_unit ||--o{ reactive_result : reaktif_sonuc
    organization_unit ||--o{ demand_result : talep_sonucu
    organization_unit ||--o{ limit_exceedance : asim
    organization_unit ||--o{ power_limit_config : guc_limiti
    calculation_job ||--o{ reactive_result : reaktif
    calculation_job ||--o{ demand_result : talep
    reactive_result o|--o{ limit_exceedance : reaktif_asim
    demand_result o|--o{ limit_exceedance : talep_asimi
    reactive_limit_config o|--o{ limit_exceedance : reaktif_limit
    power_limit_config o|--o{ limit_exceedance : guc_limiti
```

`event_outbox` mesajı kalıcı saklar. Job/sonuç ile aynı PostgreSQL transaction'ında yazılır.
Ayrı bir gönderici bekleyen mesajları RabbitMQ veya Kafka'ya iletir. Broker onayı alınca
`published_at` doldurulur. Onaydan sonra uygulama kapanırsa tekrar gönderilebilir;
tüketici job ID veya event ID ile tekrarları ayırır. Bu, mesajın yalnız bir kez teslim edildiği anlamına gelmez.

## F4 unique ve index kuralları

| Yer | Kural | Neden? |
|---|---|---|
| `calculation_job` | UNIQUE `(organization_unit_id, job_type, period_start)` | Üç replika aynı birim/dönem için tek iş oluşturur. |
| `calculation_job` | INDEX `(status, period_start)` | Bekleyen işleri bulmak. |
| `calculation_job` | Kısmi INDEX `(lease_until, id)` WHERE `status = 'IN_PROGRESS'` | Süresi dolmuş işleri kurtarmak. |
| `reactive_result` | UNIQUE `(organization_unit_id, period_start, period_type)` | Birim başına tek `INTERVAL`, `DAY` veya `MONTH` sonucu. |
| `demand_result` | UNIQUE `(calculation_job_id, period_start, period_type)` | Worker bu anahtarla 15 dakikalık talebi günceller. |
| `demand_result` | Kısmi UNIQUE `(organization_unit_id, period_start, period_type)` WHERE `period_type IN ('DAY', 'MONTH')` | Farklı 15 dakikalık işler aynı günlük veya aylık tepeyi günceller. |
| `limit_exceedance` | UNIQUE `(organization_unit_id, period_start, period_type, limit_type)` | Aynı dönem yeniden hesaplanınca ikinci aşım oluşmaz. |
| `reactive_limit_config`, `power_limit_config` | Aynı birim ve limit türü için geçerlilik aralıkları çakışmaz. | Dönem başlangıcı için tek limit seçilir. |
| `event_outbox` | UNIQUE `event_id`. Gönderilmemiş satırlar için kısmi `(created_at, id)` ve `(destination, available_at, id)` indeksleri. | Kalıcı olay kimliği ve zamanlanmış gönderim taraması. |

- Job unique anahtarına nullable cron ID koymuyoruz; elle başlatılan hesap da aynı dönemi temsil eder.
- Yeniden hesaplama yeni duplicate job eklemek yerine mevcut işi güvenli biçimde tekrar sıraya alır.
  `PENDING` ve `IN_PROGRESS` işler korunur.
- Reaktif sonuçta enerji payları ve payda saklanır. Günlük ve aylık oranlar UTC dönemindeki
  `INTERVAL` enerji toplamlarından hesaplanır.
- `demand_kw` çekişi, `export_demand_kw` verişi gösterir. Günlük ve aylık sonuçlar,
  UTC dönemindeki 15 dakikalık çekiş ve veriş taleplerinin ayrı maksimumlarıdır.
- Aşım kapandığında `resolved_at` doldurulur ve son aşım değerleri saklanır. Aynı dönemde
  oran veya talep yeniden limiti aşarsa mevcut satır tekrar açılır. İlk ekleme Kafka olayı üretir.
- Aşımda tam bir sonuç/limit çifti dolu olmalı: reaktif+reaktif limit veya talep+güç limiti.
  CHECK constraint ile iki çiftin aynı anda dolması veya ikisinin de boş olması engellenir.
- `period_start` dönem başlangıcıdır; `created_at` kaydın yazılma zamanıdır.
- `attempt_count` 0–3 arasında olur. Sahiplik token'ı eski worker'ın sonuç yazmasını engeller.
- Aktif enerji sıfırsa reaktif oran tanımsızdır; sıfıra bölünmez, oran alanları null tutulur.
  Ölçüm yoksa ise iş `NO_DATA` olur. Negatif enerjiler hesaplamaya alınmaz.

## Durumlar ve sonraki faz

| Alan | Değerler |
|---|---|
| `calculation_job.status` | `PENDING`, `IN_PROGRESS`, `COMPLETED`, `FAILED`, `NO_DATA` |
| `alarm.status` | `OPEN`, `ACKNOWLEDGED`, `CLOSED` |
| `report_request.status` | `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED` |

`IN_PROGRESS`, bir worker tarafından sahiplenilmiş işin durumudur.
İkinci bir durum adı eklemiyoruz.

## F5-T1 hedef alarm modeli

Bu bölüm mevcut alarm şemasına eklenecek alanları gösterir. Üstteki genel ERD,
F5-T1 öncesi görünümü korur.

```mermaid
erDiagram
    alarm {
        bigint id PK
        bigint organization_unit_id FK
        bigint limit_exceedance_id FK
        varchar alarm_type
        integer occurrence_count
        varchar status
        timestamptz first_seen_at
        timestamptz last_seen_at
        timestamptz acknowledged_at
        varchar acknowledged_by
        timestamptz closed_at
        varchar closed_by
    }
    alarm_processed_event {
        uuid event_id PK
        timestamptz processed_at
    }
    organization_unit ||--o{ alarm : has
    limit_exceedance ||--o{ alarm : opens
```

| Kural | Veritabanı karşılığı |
| --- | --- |
| İlk kabul edilen aşım alarmı açar ve sayaç `1` olur. | `limit_exceedance_id` ilk aşımı gösterir. `occurrence_count` pozitif, zorunlu tamsayıdır. |
| Aynı birim ve tip için bir kapatılmamış alarm olabilir. | `(organization_unit_id, alarm_type)` üzerinde yalnızca `OPEN` ve `ACKNOWLEDGED` satırlarını kapsayan kısmi benzersiz indeks. |
| Dönem türü alarm grubunu değiştirmez. | `alarm_type`, olayın `limitType` değerinden gelir. F4 `INDUCTIVE`, `CAPACITIVE`, `IMPORT` ve `EXPORT` üretir. `periodType` aşımda kalır. |
| Aynı Kafka olayı yalnızca bir kez sayılır. | `alarm_processed_event.event_id` birincil anahtardır. Olay kaydı, alarm değişikliği ve yeni alarm outbox satırı aynı transaction'da yazılır. |
| Gecikmeli işlem son görülme zamanını geriye çekmez. | Görülme zamanları servis tarafından işlenme zamanıdır. Güncellemede `last_seen_at` mevcut değer ile işlem zamanının büyük olanını alır. Olayın `periodStart` değeri ölçüm döneminde kalır. |

Bu migration boş bir `alarm` tablosu varsayar. Mevcut satırlar varsa önce
`alarm_type` alanını ilişkili `limit_exceedance.limit_type` değerinden dolduracak
bir geçiş planlayın. Aynı birim ve türde birden fazla aktif alarm varsa indeks
oluşturulmadan önce kayıtları inceleyin. Migration kayıtları birleştirmez.

Rapor şeması bu F5-T1 revizyonunun dışında kalır.
