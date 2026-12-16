import { Injectable } from '@nestjs/common';

import type { Socket } from 'socket.io';

import type { RealtimeUser } from './realtime-auth.service';

import { REALTIME_ROOMS } from './realtime.constants';

@Injectable()
export class RealtimeRoomService {
  // Kullanıcıyı kendi kişisel odasına ekler.
  async joinUserRoom(client: Socket, user: RealtimeUser): Promise<void> {
    // Doğrulanmış JWT içerisindeki kullanıcı ID'si.
    const room = REALTIME_ROOMS.user(user.userId);

    // Socket bağlantısını kullanıcı odasına ekle.
    await client.join(room);
  }

  // Kullanıcıyı yalnızca sunucunun yetkili olduğunu
  // doğruladığı birimlerin odalarına ekler.
  async joinUnitRooms(
    client: Socket,
    authorizedUnitIds: readonly string[],
  ): Promise<void> {
    // Tekrarlanan birim ID'lerini kaldır.
    const uniqueUnitIds = new Set(authorizedUnitIds);

    // Her birim ID'sinden oda adı üret.
    const rooms = Array.from(uniqueUnitIds, (unitId) =>
      REALTIME_ROOMS.unit(unitId),
    );

    // Kullanıcının yetkili olduğu birim yoksa
    // herhangi bir birim odasına katılma.
    if (rooms.length === 0) {
      return;
    }

    // Yetkili olunan bütün odalara katıl.
    await client.join(rooms);
  }
}
