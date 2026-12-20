// Repent Enterprise — sync device authentication (hub side).
// Branch laptops authenticate to the cloud with a device id + key pair issued
// by an administrator (Administration → Offline & Sync → Devices). Only the
// SHA-256 hash of the key is stored; comparison is constant-time.
// Developed and Powered by KINGSTECH PLC.
import crypto from 'crypto';
import { db } from '@/lib/db';

export type AuthedDevice = {
  id: string;
  orgId: string;
  branchId: string | null;
  codeTag: string;
  name: string;
};

export async function authSyncDevice(req: Request): Promise<AuthedDevice | null> {
  const deviceId = req.headers.get('x-device-id') || '';
  const deviceKey = req.headers.get('x-device-key') || '';
  if (!deviceId || !deviceKey || deviceId.length > 64 || deviceKey.length > 128) return null;

  const device = await db.syncDevice.findUnique({ where: { id: deviceId } });
  if (!device || !device.isActive) return null;

  const hash = crypto.createHash('sha256').update(deviceKey).digest('hex');
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(device.keyHash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  return {
    id: device.id,
    orgId: device.orgId,
    branchId: device.branchId,
    codeTag: device.codeTag,
    name: device.name,
  };
}

/** Throttled presence update (max once per minute per device). */
export async function touchSyncDevice(deviceId: string, ip?: string | null): Promise<void> {
  try {
    const d = await db.syncDevice.findUnique({ where: { id: deviceId }, select: { lastSeenAt: true } });
    if (!d) return;
    if (d.lastSeenAt && Date.now() - d.lastSeenAt.getTime() < 60_000) return;
    await db.syncDevice.update({ where: { id: deviceId }, data: { lastSeenAt: new Date(), lastSeenIp: ip ?? null } });
  } catch {
    /* presence is best-effort */
  }
}
