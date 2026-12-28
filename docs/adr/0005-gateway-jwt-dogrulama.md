# ADR-0005 — Erişim token'ını Gateway'de yerel doğrulamak

**Durum** — Kabul edildi

## Bağlam

Korumalı HTTP istekleri ve WebSocket bağlantıları aynı Keycloak realm'inden
gelen erişim token'larını kullanır. Her doğrulamada Keycloak'a ayrı bir istek
göndermek ağ gecikmesini ve kimlik servisinin yükünü artırır. İki giriş
noktasında da aynı imza, yayıncı ve hedef API kontrollerini uygulamak gerekir.

## Karar

Gateway içindeki `JwtTokenService`, `jose` kütüphanesinin `createRemoteJWKSet`
fonksiyonuyla Keycloak'ın açık anahtar kümesini (JWKS) gerektiğinde alır.
Adres, yapılandırmadaki `KEYCLOAK_ISSUER` değerinden türetilir. Servis aynı
anahtar kümesi nesnesini sonraki doğrulamalarda yeniden kullanır.

`jwtVerify` imzayı doğrular, yalnızca `RS256` kabul eder ve yayıncının
(`iss`) yapılandırılmış realm ile eşleşmesini, hedefler (`aud`) arasında
`mini-pms-api` bulunmasını bekler. Süre sonu (`exp`) varsa kontrol edilir.
HTTP tarafındaki ortak doğrulayıcı bu alanın varlığını ayrıca zorunlu kılmaz.
WebSocket katmanı sonlu, sayısal ve gelecekte bir `exp` değeri ister.

## Alternatifler

- **Her istekte token introspection** — Keycloak'a token'ın hâlâ etkin olup
  olmadığı sorulabilir. İptal bilgisinin güncelliği açısından avantajlıdır.
  Her doğrulama için ek ağ çağrısı ve çalışan bir kimlik servisi gerekir.
- **Her mikroserviste ayrı doğrulama** — Servisler doğrudan dış istek
  kabul ettiğinde yararlı olabilir. Mevcut giriş akışında anahtar önbelleği
  ve doğrulama ayarlarının her serviste yönetilmesini gerektirir.

## Sonuçlar

- Önbellekteki anahtar kümesi güncelse ve doğru anahtarı içeriyorsa,
  Gateway mevcut geçerli token'ı Keycloak'a ulaşmadan doğrulayabilir.
  İmza doğrulama işlemi her istekte yine yapılır.
- Yeni bir Gateway replikası, önbellek süresinin dolması veya yeni bir
  imzalama anahtarı, Keycloak'a erişim gerektirebilir. Anahtar alınamazsa
  doğrulama başarısız olur. Giriş ve token yenileme de Keycloak'a bağlıdır.
- Yerel doğrulama oturum iptalini veya rol değişikliğini anında öğrenmez.
  Eski yetkiler token süresi dolana kadar geçerli görünebilir. Rol ve birim
  yetkileri ilgili uçlarda ayrıca kontrol edilir.

## Kod bağlantıları

- [Ortak JWT doğrulayıcı](../../apps/api-gateway/src/auth/jwt-token.service.ts)
- [HTTP doğrulama katmanı](../../apps/api-gateway/src/auth/jwt-auth.guard.ts)
- [WebSocket kimlik doğrulaması](../../apps/api-gateway/src/app/realtime/realtime-auth.service.ts)
- [Web oturumu ve token yenileme](../../apps/web/src/auth.ts)
