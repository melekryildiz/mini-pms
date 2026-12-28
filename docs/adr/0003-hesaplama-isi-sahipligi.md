# ADR-0003 — Hesaplama işini koşullu güncelleme ile sahiplenmek

**Durum** — Kabul edildi

## Bağlam

RabbitMQ aynı hesaplama işine ait mesajı tekrar teslim edebilir. İki worker
aynı iş için ayrı ayrı sorgu yaptığında ikisi de `PENDING` görebilir. Ardından
yalnızca iş kimliğine göre güncelleme yaparlarsa ikinci worker ilk worker'ın
sahipliğini ezebilir. Ayrıca işi alan worker hesaplama sırasında durabilir.

## Karar

Sahiplik kararını PostgreSQL verir. `claim` tek bir `UPDATE ... RETURNING`
ifadesinde iş kimliğini, türünü, `PENDING` durumunu, deneme sınırını ve yeni
deneme zamanını kontrol eder. Koşullar sağlanırsa durum `IN_PROGRESS` olur,
deneme sayısı artar ve bu denemeye özel UUID `claimed_by` alanına yazılır.

Aynı satırı güncellemek isteyen ikinci worker, ilk işlem tamamlanana kadar
bekleyebilir. PostgreSQL'in varsayılan READ COMMITTED düzeyinde ilk işlem
başarıyla tamamlanırsa ikinci güncelleme koşulu güncel satırda tekrar
değerlendirilir. Durum artık `PENDING` olmadığı için ikinci worker'a satır
dönmez. Yalnızca satır alan worker hesaplamaya başlar.

Sahiplik süresi 120 saniyedir. Worker hesaplama sürerken 30 saniyede bir
süreyi yenilemeyi dener. Sonuç kaydından önce işlem içinde satır kilitlenir,
durum, UUID ve süre doğrulanır. Kayıt sırasında süre dolarsa işlem geri alınır.

## Alternatifler

- **Kilitsiz okuma ve koşulsuz yazma** — Okuma sırasında durum kontrol
  edilse bile iki işlem arasındaki boşlukta sahiplik değişebilir.
- **Aynı işlemde SELECT FOR UPDATE ve UPDATE** — Kilidi aldıktan sonra
  uygunluğu kontrol etmek de güvenlidir. Kimliği bilinen tek işi sahiplenmek
  için koşullu güncelleme daha az sorgu gerektirir.
- **Hesaplama boyunca satırı kilitlemek** — Uzun süren hesaplarda bağlantıyı
  ve kilidi açık tutar. Süreli sahiplik, hesaplama sırasında veritabanı
  işlemini açık tutma ihtiyacını kaldırır.

## Sonuçlar

- Sahiplenilemeyen iş mevcutsa worker hesaplama yapmadan mesajı ACK ile
  onaylar. İş yoksa mesajı tekrar kuyruğa koymadan reddeder. Veritabanı
  hatasında ise yeniden teslim ister.
- Kurtarma servisi süresi dolan işleri `FOR UPDATE SKIP LOCKED` ile tarar.
  Başarısız ilk iki denemeden sonra sırasıyla 10 ve 20 saniye beklenir.
  Üçüncü başarısız denemede durum `FAILED` olur.
- Süresi dolan worker çalışmaya devam edebilir. Aynı hesaplama tekrar
  yapılabilir, ancak eski UUID ile yeni sahibin sonucu ezilemez.

## Kod bağlantıları

- [Sahiplenme, süre yenileme ve sonuç kaydı](../../apps/calculation-service/src/app/worker/calculation-worker-store.service.ts)
- [Mesaj onayı ve hesaplama](../../apps/calculation-service/src/app/worker/calculation-worker.controller.ts)
- [Süresi dolan işlerin kurtarılması](../../apps/calculation-service/src/app/worker/calculation-recovery.service.ts)
