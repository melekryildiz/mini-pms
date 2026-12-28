# ADR-0002 — Neo4j topolojisini PostgreSQL kayıtlarından üretmek

**Durum** — Kabul edildi

## Bağlam

Bir trafo başka bir merkeze bağlandığında hem birim kaydı hem de topoloji
ağacındaki ilişkiler değişir. Birimlerin, cihazların ve değişiklik geçmişinin
asıl kaynağını belirlemek, iki veritabanı farklı sonuç verdiğinde hangi veriyi
koruyacağımızı bilmemizi sağlar.

## Karar

PostgreSQL birim ve cihaz kayıtlarının ana kaynağıdır. Neo4j, üst birim
yolları ve alt ağaçtaki sayaçlar gibi ilişki sorguları için bu kayıtlardan
üretilen bir graf projeksiyonudur.

Unit Service önce PostgreSQL işlemini tamamlar. Ardından `@Transactional`
dekoratörü `afterCommit` metodunu çağırır ve tamamlanmasını bekler. Oluşturma
ve güncellemede ilgili düğüm ve ilişkiler güncellenir, mantıksal silmede
düğüm graftan kaldırılır. PostgreSQL işlemi geri alınırsa bu adım çalışmaz.

## Alternatifler

- **Yalnızca PostgreSQL** — Özyinelemeli CTE ile ağaç ve yol sorguları
  yapılabilir. Senkronizasyon ihtiyacı ortadan kalkar. Graf sorgularını
  Cypher ile ifade etme ve iki yaklaşımı karşılaştırma olanağı kaybolur.
- **İki bağımsız ana kaynak** — Her iki depoda ayrı ayrı düzenlemeye izin
  vermek, çelişen üst birim ilişkileri için ek uzlaştırma kuralları gerektirir.
- **Kalıcı olay kuyruğuyla güncelleme** — Bir outbox kaydı ve tüketici,
  başarısız graf yazımlarını otomatik yeniden deneyebilir. Bu yaklaşım ek
  işleme, izleme ve tekrar kontrolü gerektirir. Mevcut akış bunu kullanmıyor.

## Sonuçlar

- PostgreSQL commit edildikten sonra Neo4j yazımı başarısız olursa istemci
  hata alabilir. Kalıcı kayıt korunur. Oluşturma isteğini yinelemeden önce
  kaydın oluşup oluşmadığı kontrol edilmelidir.
- `getUnitTree` iki kaynağı paralel sorgular. Sonuç kümeleri uyuşmazsa
  eksik ağacı döndürmek yerine HTTP 503 karşılığı bir hata üretir.
- Neo4j'nin yeniden erişilebilir olması kaçırılan yazımı kendiliğinden
  tekrarlamaz. Gerektiğinde proje kökünden `pnpm nx run unit-service:sync-topology`
  çalıştırılır. Bu bakım komutu silinmemiş birimleri ve cihazları PostgreSQL'den
  okuyarak grafı tek Neo4j işlemi içinde yeniden kurar. Sonrasında etkilenen
  birimin ağaç sorgusuyla sonuçların eşleştiği kontrol edilir.

## Kod bağlantıları

- [Transaction ve afterCommit sırası](../../libs/common/src/decorators/transactional.decorator.ts)
- [Birim yazımları](../../apps/unit-service/src/app/units/unit.orchestrator.ts)
- [Cihaz yazımları](../../apps/unit-service/src/app/devices/device.orchestrator.ts)
- [Topoloji karşılaştırması](../../apps/unit-service/src/app/topology/unit-topology.service.ts)
- [Grafın yeniden kurulması](../../apps/unit-service/src/app/topology/topology-sync.service.ts)
