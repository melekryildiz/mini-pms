import { Injectable } from '@nestjs/common';

import type { Socket } from 'socket.io';

import { JwtTokenService } from '../../auth/jwt-token.service';

export interface RealtimeUser {
  // Keycloak kullanıcısının benzersiz kimliği.
  userId: string;

  // Token geçerlilik bitiş zamanı.
  expiresAt: number;

  // Kullanıcının Keycloak rolleri.
  roles: readonly string[];

  // Doğrulanmış token içerisindeki birim yetkileri.
  unitIds: readonly string[];
}

@Injectable()
export class RealtimeAuthService {
  constructor(private readonly jwtTokenService: JwtTokenService) {}

  // WebSocket bağlantısının kimliğini doğrular.
  async authenticate(socket: Socket): Promise<RealtimeUser> {
    // 1. Handshake sırasında gönderilen token'ı al.
    // İstemciden gelen veriye doğrudan güvenmiyoruz.
    const token: unknown = socket.handshake.auth?.token;

    // 2. Token string olmalı ve boş olmamalı.
    if (typeof token !== 'string' || !token.trim()) {
      throw new Error('Access token is required');
    }

    // 3. JWT imzasını, issuer, audience ve
    // geçerlilik süresini ortak servisle doğrula.
    const payload = await this.jwtTokenService.verifyToken(token.trim());

    // 4. Kullanıcı kimliği mevcut mu?

    if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
      throw new Error('Invalid token subject');
    }

    // 5. Token'ın geçerlilik bitiş zamanı bulunmalı.
    // Bu bilgi bağlantıyı zamanında kapatmak için gerekli.
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
      throw new Error('Invalid token expiration');
    }

    // 6. JWT saniye, JavaScript milisaniye kullanır.
    const expiresAt = payload.exp * 1000;

    // Doğrulama sırasında süresi dolmuşsa reddet.
    if (expiresAt <= Date.now()) {
      throw new Error('Access token expired');
    }

    // HTTP RolesGuard ile aynı Keycloak alanını kullan.
    const realm = payload.realm_access;
    const roles =
      realm &&
      typeof realm === 'object' &&
      'roles' in realm &&
      Array.isArray(realm.roles)
        ? realm.roles.filter((role): role is string => typeof role === 'string')
        : [];

    // Eksik veya bozuk birim listesi hiçbir birime erişim sağlamaz.
    const ids = payload.unit_ids;
    const unitIds =
      Array.isArray(ids) &&
      ids.every(
        (id): id is string => typeof id === 'string' && /^[1-9]\d*$/.test(id),
      )
        ? ids
        : [];

    return { userId: payload.sub, expiresAt, roles, unitIds };
  }
}
