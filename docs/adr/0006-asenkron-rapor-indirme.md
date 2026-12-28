# ADR-0006 — Raporları arka planda üretmek ve Gateway üzerinden indirmek

**Durum** — Kabul edildi

## Bağlam

Aylık reaktif PDF ve aşım listesi Excel dosyası için birim bilgileri ve
hesap sonuçları farklı servislerden gelir. Veri toplama ve dosya üretimi
sürerken HTTP bağlantısı kopabilir. Kullanıcı daha sonra aynı talebin
durumuna bakabilmeli ve yalnızca erişim yetkisi olan dosyaları indirebilmelidir.

## Karar

1. Gateway, talep edilen birim için yetkiyi kontrol eder. Report Service
   PostgreSQL'de bir `report_request` kaydı oluşturur. HTTP yanıtı
   `202 Accepted` ve talep kimliğini içerir. Bu aşamada dosya hazır olmayabilir.
2. Dağıtıcı uygun taleplerin kimliklerini RabbitMQ üzerinden `render-report`
   mesajıyla gönderir. Worker koşullu güncellemeyle işi 45 saniyeliğine
   sahiplenir ve durumu `PROCESSING` yapar.
3. Worker birim bilgisini ve rapor satırlarını paralel RPC çağrılarıyla alır.
   Her çağrının süresi 4 saniyeyle sınırlıdır. jsreport için üretim sınırı
   9 saniye, HTTP çağrısı sınırı 9,5 saniyedir. Dosyayı jsreport saklar.
   PostgreSQL'deki talebe başarılı üretimde `jsreport_report_id` yazılır.
4. Worker `COMPLETED` veya `FAILED` durumuyla birlikte `event_pending`
   işaretini kaydeder. Yayıncı sonucu Kafka'daki `mpms.report.completed`
   konusuna gönderir. Gateway, Redis ve WebSocket üzerinden kullanıcıya
   durumu iletir. Arayüz indirmeyi yalnızca başarılı sonuçta açar.
5. `GET /api/report-requests/:id/file` çağrısında Gateway kullanıcının talep
   sahibi veya yönetici olduğunu doğrular. Hazır olmayan rapor için 409 döner.
   Gateway dosyayı sunucu kimlik bilgileriyle jsreport'tan alır, içerik türünü
   kontrol eder ve akış halinde iletir. Tarayıcıya jsreport parolası veya
   doğrudan dosya adresi verilmez.

## Alternatifler

- **Senkron üretim** — Tek HTTP çağrısı yeterlidir. Uzun işlemlerde bağlantı
  zaman aşımına uğrayabilir. Kullanıcı üretimin sonucunu bilmeden aynı talebi
  tekrar gönderebilir.
- **MinIO ve süreli imzalı URL** — Yetki kontrolünden sonra tarayıcı dosyayı
  nesne deposundan doğrudan alabilir. Gateway'in aktarım yükü azalır. Ek bir
  depolama servisi, dosya yaşam döngüsü ve bağlantı süresi yönetimi gerekir.

## Sonuçlar

- Tarayıcı kapansa da talep işlenebilir. Canlı bildirimi kaçıran kullanıcı
  liste veya detay üzerinden kayıtlı durumu tekrar okuyabilir.
- 45 saniye sahiplik süresidir. Raporun tamamlanma süresi için garanti vermez.
  Worker durursa süresi dolan iş deneme sınırı içinde yeniden alınabilir.
  Yakalanan üretim hatası ise talebi doğrudan `FAILED` durumuna geçirir.
- İndirme sırasında yetki tekrar kontrol edilir. Dosya trafiği Gateway'den
  geçer ve indirme jsreport'taki dosyanın erişilebilir kalmasına bağlıdır.

## Kod bağlantıları

- [Talep, sahiplik kontrolü ve indirme](../../apps/api-gateway/src/app/reports/report-requests.controller.ts)
- [İş dağıtımı, sahiplenme ve durum yayını](../../apps/report-service/src/app/reports/report-worker.ts)
- [Veri toplama ve jsreport çağrısı](../../apps/report-service/src/app/reports/report-renderer.ts)
- [Operatörle indirme ve yetki testi](../../tools/e2e/browser.mjs)
