# D-09 — Hesap, limit aşımı ve alarm

Hesaplama ve Kafka yayın akışı F4 uygulamasını gösterir. Alarm ve WebSocket adımları F5 tasarımıdır.

```mermaid
sequenceDiagram
    participant S as Scheduler
    participant R as Redis
    participant U as Unit Service
    participant DB as PostgreSQL
    participant O as Outbox gondericisi
    participant Q as RabbitMQ
    participant W as Calculation worker
    participant K as Kafka
    participant A as Alarm Service - F5
    participant G as Gateway - F5
    actor B as Web - F5

    S->>DB: Aktif cron tanimlarini oku
    Note over S: Acilista ve cron tetiginde tamamlanmis telafi penceresini tara
    S->>R: SET lock:scheduler:jobName:periodStart owner PX 60000 NX
    alt Kilit alinamadi veya Redis hatasi
        S->>S: Bu denemede is uretme; donem penceredeyse sonraki tetikte tekrar dene
    else Kilit alindi
        S->>U: RPC ile aktif ve silinmemis birimleri iste
        U-->>S: Birim listesi
        S->>R: Lua ile sahipligi dogrula ve sureyi yenile
        S->>DB: Transaction: her birim/donem icin tek job ve outbox yaz
        DB-->>S: Commit; unique anahtar duplicate isi engeller
        S->>R: Lua: sahiplik degeri ayniysa kilidi sil
        O->>DB: Bekleyen kuyruk mesajlarini oku
        O->>Q: mpms.calculation.jobs - jobId
        Q-->>O: Publisher confirm
        O->>DB: Mesaji gonderildi olarak isaretle
    end

    Q->>W: Isi teslim et; henuz ACK yok
    W->>DB: Atomik claim: PENDING ise IN_PROGRESS; token, lease ve deneme sayisi
    alt Is bitmis veya baska worker sahip
        DB-->>W: Claim basarisiz
        W->>Q: Mevcut isi ACK et
    else Is sahiplenildi
        W->>U: Birimi temsil eden hesap sayaclarini iste
        U->>DB: Birim turune gore MAIN veya FEEDER sayaclarini sec
        DB-->>U: Sayac listesi
        U-->>W: Sayac kimlikleri
        Note over W,DB: Hesap hazirliginda lease her 30 saniyede yenilenir
        W->>DB: interval olcumlerini oku
        alt Gerekli olcumler eksik
            W->>DB: Transaction: sahiplik kontrolu, NO_DATA ve sonuc outbox
        else Olcumler mevcut
            W->>DB: Transaction: sahipligi dogrula ve birim kilidini al
            W->>DB: INTERVAL talebi ve gecerli guc limitlerini degerlendir
            W->>DB: DAY ve MONTH tepe talebi ile reaktif oranlari yaz
            W->>DB: INTERVAL DAY MONTH reaktif limitlerini degerlendir
            W->>DB: Yeni asim icin outbox yaz, sona eren asimi kapat
            W->>DB: COMPLETED ve hesap sonucu outbox; commit
        end
        W->>Q: Kalici sonuc kaydindan sonra ACK
    end

    loop Bekleyen sonuc ve asim olaylari
        O->>DB: Gonderilmemis olaylari oku
        O->>K: mpms.calculation.result - key unitId
        opt Yeni limit asimi olayi var
            O->>K: mpms.limit.exceeded - key unitId
        end
        K-->>O: Broker onayi
        O->>DB: Gonderildi olarak isaretle
    end

    Note over A,B: Asagisi F5 kapsamidir
    K->>A: mpms.limit.exceeded
    A->>A: Mesaj semasini ve eventId degerini dogrula
    A->>DB: Transaction: eventId kaydini benzersiz PK ile eklemeyi dene
    alt Ayni olay tekrar geldi
        DB-->>A: Kayit zaten var; transaction tamamlanir, alarm degismez
    else Yeni olay
        A->>DB: Atomik upsert: birim ve tip kapsaminda alarm ac veya sayaci artir
        opt Yeni alarm acildi
            A->>DB: mpms.alarm.event outbox satiri yaz
        end
        DB-->>A: Islenen event ID, alarm ve outbox birlikte commit
    end
    A->>K: Kalici islemden sonra consumer offset commit
    O->>K: Alarm outbox: mpms.alarm.event - key unitId
    K->>G: Alarm olayini tuket
    G->>R: ws:alarm pub/sub ile gateway replikalarina dagit
    R-->>G: Birime yetkili baglantilar icin olay
    G-->>B: Yetkili birim odasina WebSocket bildirimi
```

## Alarm tüketimi ve hata senaryoları

- `eventId` tekrar teslimi tanımlar. `(unitId, limitType)` farklı olayların hangi alarmda toplanacağını tanımlar. Kafka anahtarı `unitId` olarak kalır.
- Yeni olay ilk alarmı `OPEN` olarak açar. Mevcut `OPEN` veya `ACKNOWLEDGED` alarmda atomik upsert sayacı artırır ve durumu korur. Upsert, D-02'deki kısmi benzersiz indeksi hedefler.
- PostgreSQL commit başarısızsa Kafka offset'i ilerletilmez. Commit tamamlanıp offset ilerlemeden consumer kapanırsa olay yeniden teslim edilebilir. Kalıcı `eventId` çakışması sayaç ve outbox değişikliğini engeller.
- Geçersiz mesajlar alarm transaction'ına girmez. Uygulama geçersiz mesajı `mpms.limit.exceeded.dlq` konusuna kalıcı olarak yönlendirdikten sonra kaynak offset'i ilerletir. Bu yayın başarısızsa kaynak mesaj yeniden denenebilir.
- Alarm outbox yayıncısı `mpms.alarm.event` hedefini işler. Kafka broker onayından sonra satırı yayımlandı olarak işaretler. Kafka yayını tekrar ederse alarm olayı aynı outbox `eventId` değerini taşır.
- ACK ve kapatma Kafka girişinden ayrı bir HTTP → Gateway → RabbitMQ RPC akışıdır. Alarm Service, durum değişikliğini ve ilgili outbox olayını aynı transaction'da yazar. Geçişler ve hata eşlemesi D-10'da tanımlanır.

## Hesap kuralları

- İşin dönemi `[period_start, period_start + 15 dakika)` aralığıdır. Henüz bitmemiş dönem hesaplanmaz.
- Fider kendi aktif `FEEDER` sayacını, trafo kendi aktif `MAIN` sayacını kullanır.
  Trafo merkezi aktif alt trafolarının `MAIN` sayaçlarını toplar. Unit Service seçim
  için PostgreSQL birim ve cihaz kayıtlarını kullanır.
- Endüktif ve kapasitif oranlar, ilgili reaktif enerji toplamının aktif çekişe
  bölünüp 100 ile çarpılmasıyla hesaplanır. Günlük ve aylık oranlar enerji toplamlarından
  üretilir. Aktif çekiş sıfırsa oran `null` olur.
- 15 dakikalık çekiş ve veriş talepleri, ilgili aktif enerjinin kWh cinsinden
  değerinin 4 ile çarpılmasıyla bulunur. Günlük ve aylık tepeler, aynı UTC dönemdeki
  interval taleplerinin yön bazında ayrı maksimumlarıdır.
- Güç limitleri `INTERVAL` talebiyle karşılaştırılır. Endüktif ve kapasitif limitler
  `INTERVAL`, `DAY` ve `MONTH` reaktif sonuçlarına uygulanır. Limit seçimi,
  her sonucun dönem başlangıcına göre ve başlangıç dahil, bitiş hariç yapılır.
- İlk aşım `limit_exceedance` ve `mpms.limit.exceeded` outbox kaydı oluşturur.
  Yeniden hesaplamada mevcut aşım güncellenir. Geçerli reaktif limitle ölçülebilen
  oran eşik değerine düşerse veya altına inerse `resolved_at` doldurulur.
  Oran tanımsızsa veya geçerli reaktif limit yoksa mevcut kayıt korunur.
  Aynı satırın tekrar açılması ikinci bir ilk aşım olayı üretmez.
- Eksik ölçüm `NO_DATA` sonucuna, negatif enerji işleme hatasına gider.
- `COMPLETED`, `NO_DATA` ve `FAILED` için `mpms.calculation.result` olayı job
  durumuyla aynı transaction içinde yazılır. Ara retry, sonuç olayı üretmez.

## Gateway uçları

- `POST /api/calculations/units/:unitId/recalculate-unit`, `admin` veya `operator`
  isteğiyle tamamlanmış bir UTC ayını planlar ve `202` yanıtı döner. Mevcut
  `PENDING` ve `IN_PROGRESS` işler korunur. Planlanan işler aynı outbox hattına girer.
- `GET /api/calculations/units/:unitId/reactive-report`, `viewer` dahil okuma
  rollerine kayıtlı oranları ve dönem başlangıcında geçerli limitleri döndürür.
  `from` dahil, `to` hariçtir. `periodType` değeri `INTERVAL`, `DAY` veya `MONTH` olabilir.

## Hata olursa

- Scheduler transaction’ı başarısızsa geri alınır. Dönem telafi penceresinde kaldığı sürece sonraki tetikte tekrar denenir.
- Commit başarılı, RabbitMQ kapalıysa job kaybolmaz; outbox gönderimi bekler.
- Worker geçici hata alırsa rollback yapar; en fazla 3 deneme için kalıcı retry planlanır.
  Son denemede `FAILED` durumu, sonuç olayı ve dead-letter gönderimi kalıcı olarak yazılır. Ayrıntılı dallar D-08'de.
- Worker kapanırsa lease süresi dolan `IN_PROGRESS` işler geri alınır. Eski worker token'ı ile
  sonuç yazılamaz. Broker yeniden teslimi tek başına sahiplenme izni değildir.
- Sonuç commit edilip ACK kaybolursa aynı job tekrar gelir; terminal durum kontrolü tekrar hesabı engeller.
- Kafka onayından sonra outbox işaretlemesi başarısız olursa aynı event ID tekrar gönderilir.
  Alarm tüketicisinin event ID kontrolü bu yüzden gerekir; yalnızca açık alarm kontrolü yeterli değildir.

Tablo alanları ve benzersizlik kuralları [D-02 veri modelinde](../erd/d-02-entity-relationship-diagram.md) yer alır.
