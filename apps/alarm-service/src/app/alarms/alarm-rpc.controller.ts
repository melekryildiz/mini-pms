import { Controller } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { AlarmsService } from './alarms.service';
import type { AlarmCommand, AlarmCommandResult } from './alarm.types';

// Bu controller API Gateway tarafından RabbitMQ
// üzerinden gönderilen komutları karşılar.

@Controller()
export class AlarmRpcController {
  constructor(private readonly alarmsService: AlarmsService) {}

  // RabbitMQ üzerinden alarm.ack isimli bir
  // RPC mesajı geldiğinde bu metot çalışır.

  @MessagePattern('alarm.ack')
  async acknowledge(
    // Gateway tarafından gönderilen mesajın
    // veri bölümünü alıyoruz.
    @Payload() payload: AlarmCommand,
  ): Promise<AlarmCommandResult> {
    this.validateCommand(payload);

    // ACK işleminin bütün iş kurallarını
    // AlarmsService'e bırakıyoruz.
    //
    // İşlem tamamlandığında dönen sonuç,
    // NestJS tarafından RabbitMQ üzerinden
    // isteği gönderen Gateway'e iletilir.

    return this.alarmsService.acknowledge(payload.id, payload.username);
  }

  @MessagePattern('alarm.close')
  async close(@Payload() payload: AlarmCommand): Promise<AlarmCommandResult> {
    this.validateCommand(payload);

    return this.alarmsService.close(payload.id, payload.username);
  }

  private validateCommand(payload: AlarmCommand): void {
    // Mesaj bulunmuyorsa veya alarm kimliği
    // geçerli bir pozitif tamsayı değilse
    // RPC hatası oluşturuyoruz.

    if (
      !payload ||
      typeof payload.id !== 'string' ||
      !/^[1-9]\d{0,18}$/.test(payload.id) ||
      BigInt(payload.id) > 9223372036854775807n
    ) {
      throw new RpcException({
        statusCode: 400,
        message: 'Invalid alarm ID',
      });
    }

    // Kullanıcı adı string olmalıdır.

    if (
      typeof payload.username !== 'string' ||
      payload.username.trim().length === 0
    ) {
      throw new RpcException({
        statusCode: 400,
        message: 'Invalid username',
      });
    }
  }

  @MessagePattern('alarm.list')
  list(
    @Payload()
    input: {
      unitIds: string[] | null;
      status: string | null;
      page: number;
    },
  ) {
    return this.alarmsService.list(input.unitIds, input.status, input.page);
  }

  @MessagePattern('alarm.overview')
  overview(@Payload() input: { unitIds: string[] | null }) {
    return this.alarmsService.overview(input.unitIds);
  }
}
