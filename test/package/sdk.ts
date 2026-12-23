import {
  AttendanceStream, TcpDevice, InvalidDeviceTimeError, SessionError,
  type AttendanceEvent, type DeviceTime, type DeviceUser, type AttendanceRecord, type DeviceCapacity,
} from 'zkteco-protocol-ts';

// Compile only. Exercise the consumer-facing types independently of internal imports.
async function consume(port: number, signal: AbortSignal, commKey: number) {
  const host = '127.0.0.1';
  const client = new TcpDevice({ host, port, commKey });
  try {
    const time: DeviceTime = await client.getTime({ signal });
    const firmware: string = await client.getFirmwareVersion({ signal });
    const name: string = await client.getDeviceName({ signal });
    const platform: string = await client.getPlatform({ signal });
    const serial: string = await client.getSerialNumber({ signal });
    const capacity: DeviceCapacity = await client.getDeviceCapacity({ signal });
    const users: DeviceUser[] = await client.getUsers({ layout: 'user72', signal });
    const entries: AttendanceRecord[] = await client.getAttendance({ layout: 'attendance40', signal });
    return { time, firmware, name, platform, serial, capacity, users, entries };
  } catch (error) {
    if (error instanceof InvalidDeviceTimeError) return error.fields;
    if (error instanceof SessionError) return error.code;
    throw error;
  } finally {
    await client.close();
  }
}

async function listen(port: number, signal: AbortSignal, commKey: number, eventAck: 'send' | 'omit' = 'send') {
  const stream = await AttendanceStream.open({ host: '127.0.0.1', port, signal, layout: 'event32', eventAck, commKey });
  try {
    for await (const event of stream) {
      const item: AttendanceEvent = event;
      return item.userId;
    }
  } finally {
    await stream.close();
  }
}
