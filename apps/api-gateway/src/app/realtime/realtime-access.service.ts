import { Injectable } from '@nestjs/common';

import type { RealtimeUser } from './realtime-auth.service';

@Injectable()
export class RealtimeAccessService {
  // Projenin mevcut Keycloak rol isimleri.
  // Bu roller anlık ölçüm ve alarm görüntüleyebilir.
  private readonly allowedRoles = new Set(['admin', 'operator', 'viewer']);

  // Kullanıcının canlı verileri görüntüleme
  // yetkisine sahip olup olmadığını kontrol eder.
  canViewRealtime(user: RealtimeUser): boolean {
    // Kullanıcının rollerinden en az biri
    // izin verilen roller arasında mı?
    return user.roles.some((role) => this.allowedRoles.has(role));
  }

  // Kullanıcının erişebileceği birimleri döndürür.
  getAuthorizedUnitIds(user: RealtimeUser): readonly string[] {
    // Görüntüleme rolü bulunmuyorsa
    // hiçbir birim odasına erişim verme.
    if (!this.canViewRealtime(user)) {
      return [];
    }

    // Birim yetkisi tanımlanmamışsa erişim verme.
    if (user.unitIds.length === 0) {
      return [];
    }

    // Sadece doğrulanmış JWT içerisindeki
    // birim kimliklerini döndür.
    return user.unitIds;
  }
}
