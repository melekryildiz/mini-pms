# ADR-0004 — Tekrar teslim edilen aşım olaylarını ayıklamak

**Durum** — Kabul edildi

## Bağlam

Alarm Service, `mpms.limit.exceeded` olayını PostgreSQL'e işledikten sonra
Kafka offset'ini kaydetmeden durabilir. Aynı olay tekrar teslim edildiğinde
sayaç artmamalıdır. Öte yandan aynı trafoda yeni bir endüktif aşım oluşursa
bu aşımın da sayılması gerekir.

## Karar

İki ayrı soruyu iki ayrı anahtarla yanıtlıyoruz.

1. **Bu olay daha önce işlendi mi?** Alarm Service, `eventId` değerini
   `alarm_processed_event` tablosuna `ON CONFLICT (event_id) DO NOTHING`
   ile ekler. Satır eklenmediyse alarmı değiştirmeden işlemi bitirir.
2. **Bu aşım hangi alarma ait?** Yeni bir olay için `unitId` ve `limitType`
   alanlarıyla aktif alarm aranır. PostgreSQL tek bir UPSERT ile
   `OPEN` veya `ACKNOWLEDGED` kaydının sayacını bir artırır ve durumunu korur.
   Aktif kayıt yoksa sayacı 1 olan yeni bir `OPEN` alarm oluşturur.

Olay kimliği, alarm değişikliği ve yalnızca yeni alarm açılırken oluşturulan
outbox kaydı aynı PostgreSQL işlemi içindedir. Bir yazma başarısız olursa
olay kimliği de geri alınır. Böylece tekrar teslimde yarım kalan olay atlanmaz.

## Alternatifler

- **Bellekte işlenmiş kimlikleri tutmak** — Servis yeniden başladığında
  kayıtlar kaybolur. Farklı replikalar aynı belleği paylaşmaz.
- **Yalnızca birim ve türle tekrar kontrolü yapmak** — Aynı birimdeki
  birbirinden farklı aşımları da yanlışlıkla eler.
- **Önce SELECT, sonra INSERT yapmak** — Benzersizlik kısıtı olmadan
  iki tüketici aynı anda olayın henüz işlenmediğini görebilir.

## Sonuçlar

Aşağıdaki olaylar aynı birim ve alarm türü için sırayla gelir.

| Girdi | Sonuç | Açılış olayı |
| --- | --- | --- |
| İlk olay A | Alarm 1 açılır, sayaç 1 | Üretilir |
| A tekrar gelir | Alarm 1 sayacı 1 kalır | Üretilmez |
| Alarm 1 onaylandıktan sonra yeni olay B | Alarm 1 onaylı kalır, sayaç 2 olur | Üretilmez |
| Alarm 1 kapandıktan sonra B tekrar gelir | Alarm 1 kapalı kalır | Üretilmez |
| Yeni olay C | Alarm 2 açılır, sayaç 1 | Üretilir |

Bu güvence, üreticinin aynı olay için aynı kimliği korumasına ve işlenmiş
kimliğin saklanmasına bağlıdır. Olay sayısıyla birlikte tablo büyür.
Kimlikleri silmek eski olayların tekrar sayılmasına yol açabilir.

## Kod bağlantıları

- [Olay kaydı, alarm UPSERT ve outbox](../../apps/alarm-service/src/app/alarms/alarms.service.ts)
- [Tekrar teslim ve hata testleri](../../apps/alarm-service/src/app/alarms/alarms.service.spec.ts)
- [Kafka üzerinden tekrar teslim senaryosu](../../tools/e2e/alarm.mjs)
