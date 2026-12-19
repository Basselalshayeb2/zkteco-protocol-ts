import { decodeDeviceTime, DEVICE_TIME_BYTES, type DeviceTime } from '../protocol/device-time.js';
import { Attempt, type Result } from './attempt.js';

const GET_TIME = 201;
export type TimeReadResult = Result<{ time: DeviceTime }>;

export class TimeReadAttempt extends Attempt<{ time: DeviceTime }> {
  constructor(sessionId: number, replyId: number, deadlineMs: number) {
    super(GET_TIME, sessionId, replyId, deadlineMs, packet =>
      packet.data.byteLength === DEVICE_TIME_BYTES
        ? { status: 'complete', time: decodeDeviceTime(packet.data) }
        : { status: 'failed', reason: 'bad-time-length' });
  }
}
