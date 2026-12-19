import {
  decodeAttendance, decodeAttendanceEvent, decodeDeviceTime, decodePacket,
  decodeUsers, readTcpFrame, type DeviceTime,
} from 'zkteco-protocol-ts/core';

const clock: DeviceTime = decodeDeviceTime(new Uint8Array(4));
const users = decodeUsers(new Uint8Array(4), 'user72');
const history = decodeAttendance(new Uint8Array(4), 'attendance40');
const event = decodeAttendanceEvent(new Uint8Array(32), 'event32');
const frame = readTcpFrame(new Uint8Array(0));
if (frame.status === 'complete') decodePacket(frame.packet);
if (clock.year !== 2000 || users.length || history.length || event.userId !== '') {
  throw new Error('Unexpected core result');
}
