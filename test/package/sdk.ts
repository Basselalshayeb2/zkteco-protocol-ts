import {
  AttendanceStream, AttendanceWatch, TcpDevice, InvalidDeviceTimeError, SessionError,
  type VoiceOptions, type VoiceResult, type LayoutReport, type AttendanceUpdate, type WatchAttendanceOptions,
  type CreateUserOptions, type CreateUserPreview, type CreateUserResult,
  type RenameUserOptions, type RenameUserPreview, type RenameUserResult,
  type AttendanceEvent, type DeviceTime, type DeviceUser, type AttendanceRecord, type DeviceCapacity,
} from 'zkteco-protocol-ts';

// Compile only. Exercise the consumer-facing types independently of internal imports.
async function create(port: number, input: CreateUserOptions) {
  const client = new TcpDevice({ host: '127.0.0.1', port, allowUserCreation: true });
  try {
    const report: LayoutReport = await client.inspectRecordLayout({ dataset: 'users' });
    if (report.status === 'candidate' && report.layout === 'user28') return;
    const preview: CreateUserPreview = await client.previewUserCreation(input);
    if (preview.status === 'not-started') return preview.reason;
    if (preview.hasNonzeroUserFlags) return;
    const result: CreateUserResult = await client.createUser(input);
    if (result.status === 'created') return result.user.userId;
    if (result.status === 'unknown') return result.stage;
    if (result.status === 'not-started') return result.reason;
    return result.status;
  } finally {
    await client.close();
  }
}

async function rename(port: number, input: RenameUserOptions) {
  const client = new TcpDevice({ host: '127.0.0.1', port, allowUserRename: true });
  try {
    const preview: RenameUserPreview = await client.previewUserRename(input);
    if (preview.status === 'not-started') return preview.reason;
    if (preview.hasNonzeroUserFlags) return;
    const result: RenameUserResult = await client.renameUser(input);
    if (result.status === 'renamed') return result.user.name;
    if (result.status === 'unknown') return result.stage;
    if (result.status === 'not-started') return result.reason;
    return result.status;
  } finally {
    await client.close();
  }
}

async function watch(options: WatchAttendanceOptions) {
  const updates = new AttendanceWatch({ ...options, maxRetries: 2 });
  try {
    for await (const item of updates) {
      const update: AttendanceUpdate = item;
      if (update.type === 'attendance') return update.event.userId;
      if (update.type === 'gap') return update.retryInMs;
      return update.attempt;
    }
  } finally {
    await updates.close();
  }
}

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

async function prompt(port: number, options: VoiceOptions) {
  const client = new TcpDevice({ host: '127.0.0.1', port, allowVoicePlayback: true });
  const result: VoiceResult = await client.playVoice(options);
  return result.status === 'not-started' ? result.reason : result.audible;
}
void prompt;
