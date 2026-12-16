import { Injectable } from '@nestjs/common';

import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

@Injectable()
export class JwtTokenService {
  // Token'ı üreten Keycloak realm adresi.
  private readonly issuer: string;

  // Token'ın hangi API için üretildiğini belirtir.
  private readonly audience = 'mini-pms-api';

  // JWT imzasını doğrulamak için kullanılacak
  // public key'leri yöneten fonksiyon.
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;

  constructor() {
    // Keycloak issuer bilgisini ortam değişkeninden al.
    const issuer = process.env.KEYCLOAK_ISSUER;

    // Zorunlu yapılandırma eksikse uygulamayı başlatma.
    if (!issuer) {
      throw new Error('KEYCLOAK_ISSUER environment variable is required');
    }

    // Doğrulanmış issuer değerini sınıfta sakla.
    this.issuer = issuer;

    // Keycloak'un public key yayınladığı adresi oluştur.
    const jwksUri = new URL(`${this.issuer}/protocol/openid-connect/certs`);

    // Public key'leri gerektiğinde getirir ve cache'ler.
    // Her token doğrulamasında yeniden oluşturmayız.
    this.jwks = createRemoteJWKSet(jwksUri);
  }

  // HTTP ve WebSocket tarafından ortak kullanılacak metot.
  async verifyToken(token: string): Promise<JWTPayload> {
    // Token'ın imzasını ve claim'lerini doğrula.
    const { payload } = await jwtVerify(token, this.jwks, {
      // Token beklediğimiz Keycloak realm'inden gelmeli.
      issuer: this.issuer,

      // Token bizim API'miz için üretilmiş olmalı.
      audience: this.audience,

      // Yalnızca izin verdiğimiz algoritmayı kabul et.
      algorithms: ['RS256'],
    });

    // Doğrulanmış kullanıcı bilgilerini döndür.
    return payload;
  }
}
