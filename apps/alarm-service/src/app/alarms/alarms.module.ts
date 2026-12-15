import { Module } from '@nestjs/common';
import { AlarmsService } from './alarms.service';
import { AlarmRpcController } from './alarm-rpc.controller';

@Module({
  controllers: [AlarmRpcController],

  providers: [AlarmsService],

  exports: [AlarmsService],
})
export class AlarmsModule {}
