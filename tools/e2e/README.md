# F6-T2 uçtan uca testi

Docker Compose v2 ve Node.js 24 ile proje kökünde çalıştırın. İlk kurulumda
`pnpm install --frozen-lockfile` ve `pnpm exec playwright install chromium` gerekir.
Aynı çalışma dizininde açık Next.js geliştirme sunucusunu önce durdurun.

```sh
pnpm e2e
```

Komut uygulamaları derler, ayrı bir Compose projesi açar, migration'ları uygular
ve Kafka konularını oluşturur. Yerel test portları 15432, 15488, 15673, 16379,
17687, 18080, 18300–18307 ve 19092 boş olmalıdır. Aynı anda tek koşu başlatın.

1. API testi geçici Keycloak istemcisi `mpms-e2e` ile token alır. TM, trafo,
   sayaç ve limit oluşturur. Simülatörün endüktif ölçümünü hesap, aşım, alarm ve
   aylık PDF boyunca takip eder. Aynı olay tekrar gönderildiğinde alarm sayacını kontrol eder.
2. Playwright ayrı bir operatörle Keycloak üzerinden giriş yapar ve alarmı onaylar.
   Servis hesabının dosyasına erişimin reddedildiğini kontrol eder. Operatörün
   kendi raporunu oluşturup indirir ve PDF içeriğini ölçümle karşılaştırır.

Başarıda ve yakalanan hatalarda geçici servisler durdurulur ve test projesinin
volume'ları silinir. Süreç zorla kapatılırsa kaynaklar kalabilir.
Servis logları için `E2E_DEBUG=1 pnpm e2e` kullanın.
Bekleme mantığını ayrıca `node --test tools/e2e/wait-for.test.mjs` ile sınayabilirsiniz.

## F6-T3 erişilebilirlik ölçümü

Aynı kurulumla proje kökünde `pnpm audit:a11y` çalıştırın. Bu komut yukarıdaki
senaryoyu tamamladıktan sonra geçici bir Chromium profilinde önce giriş ekranını,
ardından operatör oturumuyla dokuz korumalı ekranı ölçer. Normal `pnpm e2e`
koşusunda Lighthouse çalışmaz.

Her ekranın HTML raporu ve toplu `summary.json` dosyası `coverage/lighthouse/`
altına yazılır. Herhangi bir ekranın puanı 90'ın altında kalırsa komut hata verir.
Ölçüm Next.js geliştirme sunucusundaki örnek verilerle yapılır. Klavye kullanımı,
yükleniyor, boş ve hata durumları ile sunucu taraflı sayfalama ayrıca kontrol edilmelidir.
