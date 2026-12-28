# ADR-0001 — Ham ölçümlerin Kafka üzerinden taşınması

**Durum** — Kabul edildi

## Bağlam

Simülatör birden fazla sayaçtan ölçüm üretir. PostgreSQL'e yazma veya Redis'teki
son değeri güncelleme geçici olarak yavaşladığında simülatörün her ölçüm için
bu işlemlerin tamamlanmasını beklemesi veri üretim hızını tüketiciye bağlar.
Aynı sayacın ölçümlerini sırayla işlemek ve kesintiden sonra kaldığımız yerden
devam etmek istiyoruz.

## Karar

Simülatör KafkaJS ile ölçümleri `mpms.measurement.raw` konusuna yayımlar.
Mesaj anahtarı `deviceId` değeridir. Bölüm sayısı ve anahtar eşleme yöntemi
sabitken aynı sayacın mesajları aynı bölüme gider. Kafka o bölümdeki kayıt
sırasını korur. Bu sıra ölçümlerin zaman damgasına göre sıralandığını garanti etmez.

Üretici `acks: -1` ile eşzamanlı replikaların onayını bekler. Bu onay
Ingestion Service'in PostgreSQL'e yazmayı bitirdiği anlamına gelmez.

Ingestion Service varsayılan olarak `mpms-ingestion` tüketici grubunda çalışır.
Otomatik offset kaydı kapalıdır. Tüketici, işlediği parçanın gerekli veritabanı,
Redis ve hatalı mesaj kuyruğu (DLQ) adımları tamamlanınca son offset'in bir
fazlasını kaydeder. Geçici hata durumunda aynı parçayı tekrar dener.

## Alternatifler

- **Senkron HTTP** — İstek sonucunu doğrudan almak kolaydır. Kesinti sırasında
  bekleyen ölçümleri saklama ve yeniden gönderme sorumluluğu üreticiye geçer.
- **RabbitMQ klasik kuyruğu** — Projede mevcut altyapı ve mesaj onayları
  kullanılabilir. Onaylanıp kuyruktan kaldırılmış ölçümleri yeniden okumak
  için ayrı bir arşiv veya farklı bir kuyruk türü gerekir.

## Sonuçlar

- Kafka erişilebilirken tüketici geçici olarak dursa da üretim sürebilir.
  Kesinti süresi saklama süresini aşarsa okunmamış kayıtlar silinebilir.
- Veritabanı kaydından sonra, offset kaydından önce süreç kapanırsa aynı ölçüm
  yeniden gelebilir. Bu yüzden orchestrator tekrar gelen kayıtla çelişkili
  kaydı ayırır. Tüketim en az bir kez teslim varsayımıyla tasarlanmıştır.
- Tüketici gecikmesi ve disk kullanımı izlenmelidir. Yerel tek broker ortamında
  tüm replikalardan onay istemek broker arızasına karşı yedeklilik sağlamaz.

## Kod bağlantıları

- [Ölçüm üreticisi](../../apps/simulator/src/app/measurement-producer.service.ts)
- [Tüketici ve offset yönetimi](../../apps/ingestion-service/src/app/measurements/measurement-consumer.service.ts)
- [Tekrar ve çakışma kontrolü](../../apps/ingestion-service/src/app/measurements/measurement.orchestrator.ts)
