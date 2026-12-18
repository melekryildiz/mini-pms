import type {
  AlarmAction,
  AlarmStatus,
  AlarmTransitionResult,
} from './alarm.types';

// Alarmın mevcut durumuna ve operatörün yapmak
// istediği işleme göre geçiş kararı verir.
//
// currentStatus -> Alarmın mevcut durumu.
//
// action -> Operatörün yapmak istediği işlem.
//
// AlarmTransitionResult -> Fonksiyonun döndüreceği karar.

export function resolveAlarmTransition(
  currentStatus: AlarmStatus,
  action: AlarmAction,
): AlarmTransitionResult {
  if (action === 'ACK') {
    if (currentStatus === 'OPEN') {
      return {
        kind: 'CHANGE',
        nextStatus: 'ACKNOWLEDGED',
      };
    }

    if (currentStatus === 'ACKNOWLEDGED') {
      return {
        kind: 'NO_CHANGE',
      };
    }

    return {
      kind: 'INVALID',
    };
  }

  if (action === 'CLOSE') {
    if (currentStatus === 'ACKNOWLEDGED') {
      return {
        kind: 'CHANGE',
        nextStatus: 'CLOSED',
      };
    }
    if (currentStatus === 'CLOSED') {
      return {
        kind: 'NO_CHANGE',
      };
    }

    return {
      kind: 'INVALID',
    };
  }

  return {
    kind: 'INVALID',
  };
}
