import {
  decodeAttendance, decodeAttendanceEvent, decodeDeviceTime, decodePacket, encodeUser72, replaceUserName72,
  inspectRecordLayout, type RecordLayoutInspection, decodeUsers, readTcpFrame, decodeDeviceCapacity, type DeviceCapacity, type DeviceTime,
} from 'zkteco-protocol-ts/core';

const clock: DeviceTime = decodeDeviceTime(new Uint8Array(4));
const row = encodeUser72({ uid: 42, userId: '000007', nameBytes: Uint8Array.of(65) });
if (row.length !== 72 || row[0] !== 42 || row[48] !== 48) throw new Error('Invalid user record');
const renamed = replaceUserName72(row, Uint8Array.of(66));
if (row[11] !== 65 || renamed[11] !== 66 || renamed[48] !== 48) throw new Error('Invalid rename');
const counts: DeviceCapacity = decodeDeviceCapacity(new Uint8Array(80));
if (counts.faces !== undefined || counts.users.count !== 0) throw new Error('Invalid capacity');
const shape: RecordLayoutInspection = inspectRecordLayout(new Uint8Array(4), 'users', 0);
if (shape.status !== 'inconclusive' || shape.reason !== 'empty') throw new Error('Empty layout');
const users = decodeUsers(new Uint8Array(4), 'user72');
const history = decodeAttendance(new Uint8Array(4), 'attendance40');
const event = decodeAttendanceEvent(new Uint8Array(32), 'event32');
const frame = readTcpFrame(new Uint8Array(0));
if (frame.status === 'complete') decodePacket(frame.packet);
if (clock.year !== 2000 || users.length || history.length || event.userId !== '') {
  throw new Error('Unexpected core result');
}
