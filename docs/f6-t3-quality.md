# F6-T3 kalite raporu

Ölçüm tarihi 28 Aralık 2026. Node.js 24 ve pnpm 12.14.0 kullanıldı.
Kurulum için proje kökünde `pnpm install --frozen-lockfile` çalıştırın.

## NFR-06 — Satır kapsamı

`pnpm test:coverage` her proje için ayrı bir Jest süreci çalıştırır. Her satırdaki
dosya grubunun toplam satır kapsamı en az %80 olmalıdır. Bir projenin yüksek
puanı başka bir projenin düşük puanını telafi edemez. Testlerden içe aktarılmayan
dosyalar da `collectCoverageFrom` ile ölçüme girer.

| Proje | src/app altındaki dosyalar | Kapsanan satır | Kapsam | Geçen test | Atlanan |
| --- | --- | ---: | ---: | ---: | ---: |
| Unit Service | `**/*.orchestrator.ts` | 119 / 136 | %87,50 | 89 | 0 |
| Ingestion Service | `**/*.orchestrator.ts` | 61 / 62 | %98,38 | 131 | 1 |
| Calculation Service | `**/*.service.ts` | 391 / 468 | %83,54 | 143 | 1 |

Redis ve RabbitMQ gerektiren iki isteğe bağlı entegrasyon testi atlandı.
Dosya başına eşik uygulanmıyor. Calculation Service içinde
`cron-job-definition.service.ts`, `calculation-kafka-outbox.service.ts` ve
`energy-calculation-processor.service.ts` bu Jest koşusunda %0 satır kapsamına
sahip. Uçtan uca testlerin çalıştırdığı kod Jest yüzdelerine dahil edilmedi.

HTML, LCOV ve JSON özeti her projenin `test-output/jest/coverage/` dizinindedir.
Eşiğin olumsuz senaryosunu denemek için aşağıdaki komut yalnızca sayfalama
testlerini çalıştırır. Dört test geçer, orchestrator kapsamı %0 olur ve Jest 1 döndürür.

```sh
pnpm exec jest --config apps/unit-service/jest.config.cts --coverage --runInBand --coverageDirectory=coverage/negative-control pagination.spec.ts
```

GitHub Actions içindeki Quality iş akışı push ve pull request olaylarında
kapsam komutunu çalıştırır, Jest raporlarını `jest-coverage` adıyla arşivler
ve web testlerini çalıştırır. Birleştirmeyi engellemek için depo kurallarında
bu kontrolün zorunlu tutulması gerekir.

## NFR-11 — Web

`pnpm exec vitest run --config apps/web/vitest.config.mts` ile 54 test geçti.
Birimler, cihazlar ve reaktif limitler listelerinde başarısız isteğin boş sonuç
olarak gösterilmemesi ve tekrar deneme davranışı test edildi. Sayfalama
testleri sorguya gönderilen sıra, filtre ve atlanacak kayıt sayısını kontrol eder.
Birimler, cihazlar, limitler ve birim geçmişinde eşit sıralama değerlerini
benzersiz kimlik ayırır. Alarm ve rapor sorguları zaten bu sırayı kullanıyordu.
OFFSET ile ayrı istekler arasında eklenen veya silinen kayıtlar sayfaları kaydırabilir.

### Lighthouse erişilebilirlik raporu

[Kurulum ve çalıştırma](../tools/e2e/README.md) adımlarından sonra
`pnpm audit:a11y` çalıştırın. Bu ayrı komut Docker ve Chromium gerektirir.
Giriş ekranı oturumsuz, diğer ekranlar geçici operatör oturumuyla Next.js
geliştirme sunucusunda ölçülür. Eşik her ekran için 90 puandır.
HTML raporları ile `summary.json` dosyası `coverage/lighthouse/` altındadır.

| Ekran | İlk ölçüm | Son ölçüm |
| --- | ---: | ---: |
| Giriş | 100 | 100 |
| Ana sayfa | 100 | 100 |
| Alarmlar | 100 | 100 |
| Raporlar | 100 | 100 |
| Anlık izleme | 96 | 100 |
| Birimler | 96 | 100 |
| Birim detayı | 96 | 100 |
| Cihazlar | 96 | 100 |
| Reaktif limitler | 96 | 100 |
| Topoloji | 96 | 100 |

Ortak metin rengi koyulaştırıldı. İki arka plandaki kontrast 4,39 ve 4,37
değerlerinden 5,17 ve 5,15 değerlerine yükseldi. Lighthouse puanları yalnızca
ölçülen sayfa durumlarındaki otomatik denetimleri kapsar. Tüm roller, klavye
kullanımı ve ekran okuyucu deneyimi bu ölçümle doğrulanamaz.
