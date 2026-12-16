import { Logger } from '@nestjs/common';
import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import {
  RealtimeAuthService,
  type RealtimeUser,
} from './realtime-auth.service';

import { RealtimeAccessService } from './realtime-access.service';
import { RealtimeRoomService } from './realtime-room.service';

// Node.js tek zamanlayıcıda en fazla bu kadar milisaniye bekleyebilir.
const MAX_DELAY_MS = 2_147_483_647;

@WebSocketGateway({
  namespace: '/realtime',
  transports: ['websocket'],
})
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly realtimeAuthService: RealtimeAuthService,
    private readonly access: RealtimeAccessService,
    private readonly rooms: RealtimeRoomService,
  ) {}

  @WebSocketServer()
  server!: Namespace;

  afterInit(server: Namespace): void {
    // Kimlik doğrulanmadan bağlantının kabul edilmesine izin verme.
    server.use((socket, next) => {
      void this.realtimeAuthService.authenticate(socket).then(
        (user) => {
          socket.data.user = user;
          next();
        },
        () => next(new Error('Unauthorized')),
      );
    });
    this.logger.log('Realtime Gateway initialized');
  }

  async handleConnection(client: Socket): Promise<void> {
    const user: RealtimeUser | undefined = client.data.user;
    if (
      !user ||
      !Number.isFinite(user.expiresAt) ||
      user.expiresAt <= Date.now()
    ) {
      client.disconnect(true);
      return;
    }

    this.scheduleTokenExpiration(client, user);
    try {
      // Oda üyeliklerini yalnızca doğrulanmış kullanıcı bilgilerinden üret.
      await this.rooms.joinUserRoom(client, user);
      if (!client.connected) return;

      const unitIds = this.access.getAuthorizedUnitIds(user);
      await this.rooms.joinUnitRooms(client, unitIds);
      if (client.connected) this.logger.log(`Client connected: ${client.id}`);
    } catch {
      // Kısmen tamamlanmış oda üyelikleriyle bağlantıyı açık bırakma.
      this.logger.error(`Room initialization failed: ${client.id}`);
      client.disconnect(true);
    }
  }

  private scheduleTokenExpiration(client: Socket, user: RealtimeUser): void {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const checkExpiration = (): void => {
      if (!client.connected) return;

      // Her kontrolde mutlak bitiş zamanından kalan süreyi yeniden hesapla.
      const remaining = user.expiresAt - Date.now();
      if (remaining <= 0) {
        client.disconnect(true);
        return;
      }

      timer = setTimeout(checkExpiration, Math.min(remaining, MAX_DELAY_MS));
    };

    // Kullanıcı erken ayrılırsa zamanlayıcı socket'i bellekte tutmasın.
    client.once('disconnect', () => {
      if (timer !== undefined) clearTimeout(timer);
    });
    checkExpiration();
  }

  handleDisconnect(client: Socket): void {
    this.logger.log(`Client disconnected: ${client.id}`);
  }
}
