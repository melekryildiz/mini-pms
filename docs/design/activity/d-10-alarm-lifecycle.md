# D-10 — Alarm yaşam döngüsü

## Durum ve geçişler

```mermaid
stateDiagram-v2
    [*] --> OPEN: İlk aşım olayı
    OPEN --> OPEN: Yeni aşım, sayaç artar
    OPEN --> ACKNOWLEDGED: Operatör ACK verir
    ACKNOWLEDGED --> ACKNOWLEDGED: Yeni aşım, sayaç artar
    ACKNOWLEDGED --> CLOSED: Operatör kapatır
```

| Mevcut durum | Girdi | Sonuç |
| --- | --- | --- |
| Kapatılmamış alarm yok | Yeni aşım | `OPEN` ve sayaç `1`. |
| `OPEN` veya `ACKNOWLEDGED` | Farklı `eventId` ile yeni aşım | Durum ve ilk aşım korunur. Sayaç ve son görülme zamanı güncellenir. |
| Herhangi bir durum | Aynı `eventId` yeniden teslim edilir | Sayaç, durum ve outbox değişmez. |
| `OPEN` | ACK | `ACKNOWLEDGED`. `acknowledged_at` ve `acknowledged_by` yazılır. |
| `ACKNOWLEDGED` | Kapat | `CLOSED`. `closed_at` ve `closed_by` yazılır. |
| `CLOSED` | ACK | HTTP `422`. |
| `ACKNOWLEDGED` | Tekrar ACK | İlk ACK zamanı ve kullanıcısı korunur. Mevcut kayıt `200` ile dönülür. |
| `CLOSED` | Tekrar kapat | İlk kapatma zamanı ve kullanıcısı korunur. Mevcut kayıt `200` ile dönülür. |
| `OPEN` | Kapat | İlk tasarım kararı olarak HTTP `422`. Kapatmadan önce ACK gerekir. |

Ölçümün normale dönmesi aşımın `resolved_at` alanını etkileyebilir. Alarmın
kapatılması operatör işlemidir. Kapatılmış kayıttan sonra farklı bir aşım olayı
gelirse, aynı birim ve tip için yeni bir `OPEN` alarm açılabilir.

## HTTP, yetki ve eşzamanlılık

- Gateway uçları `POST /api/alarms/:id/ack` ve `POST /api/alarms/:id/close`.
  Gateway token'ı ve rolü doğrular, Alarm Service'e RabbitMQ RPC gönderir.
- FR-11 operatöre ACK ve kapatma yetkisi verir. Viewer bu işlemleri yapamaz.
  Gateway iki işlem için de `operator` rolünü arar. Tek başına `admin` rolü yetki vermez.
  Ek yetkiler ve olası birim kapsamı için 8.6 rol matrisi teyit edilmelidir.
- Denetim alanlarına doğrulanmış token'daki kullanıcı adı yazılır. Kullanıcı adı
  istek gövdesinden alınmaz.
- Gateway, geçerli token yoksa `401`, rol yetersizse `403`, alarm bulunamazsa `404`,
  geçiş kurala aykırıysa `422` döner. Başarılı işlem güncel alarmı `200` ile döner.
- Durum değişikliği, beklenen mevcut durumu veritabanı güncellemesinin koşulunda
  kontrol eder. Eşzamanlı istekte güncellenen satır yoksa geçerli durum tekrar okunur
  ve tekrar işlem ile geçersiz geçiş birbirinden ayrılır.
- Gerçek durum değişikliği ile `mpms.alarm.event` outbox satırı birlikte yazılır.
  Aynı durumdaki tekrar istek yeni alarm olayı üretmez.

## Kabul senaryoları

| Senaryo | Beklenen sonuç |
| --- | --- |
| `E1` iki kez teslim edilir. | Bir alarm, sayaç `1`, bir alarm açılış olayı. |
| `E1` ve `E2` aynı birim ve tipte eşzamanlı gelir. | Bir kapatılmamış alarm, sayaç `2`. |
| Alarm ACK edilir, yeni aşım gelir, sonra kapatılır. | ACK sonrası yeni olay `ACKNOWLEDGED` durumunu korur. Kapatma `CLOSED` yapar. |
| Kapalı alarma ACK gönderilir. | HTTP `422`. Sayaç, denetim alanları ve outbox değişmez. |
| Viewer ACK veya kapatma çağrısı yapar. | HTTP `403`. |

İlişkili tasarımlar [D-02 veri modeli](../erd/d-02-entity-relationship-diagram.md) ve
[D-09 olay akışı](../sequence/d-09-calculation-limit-alarm.md).
