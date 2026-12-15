import { resolveAlarmTransition } from './alarm-state-machine';

describe('D-10 operatör geçişleri', () => {
  it.each([
    ['OPEN', 'ACK', { kind: 'CHANGE', nextStatus: 'ACKNOWLEDGED' }],
    ['OPEN', 'CLOSE', { kind: 'INVALID' }],
    ['ACKNOWLEDGED', 'ACK', { kind: 'NO_CHANGE' }],
    ['ACKNOWLEDGED', 'CLOSE', { kind: 'CHANGE', nextStatus: 'CLOSED' }],
    ['CLOSED', 'ACK', { kind: 'INVALID' }],
    ['CLOSED', 'CLOSE', { kind: 'NO_CHANGE' }],
  ] as const)('%s + %s', (status, action, result) => {
    expect(resolveAlarmTransition(status, action)).toEqual(result);
  });
});
