import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';

export const random = (bytes = 32): string => randomBytes(bytes).toString('base64url');
export const hash = (v: string): string => createHash('sha256').update(v).digest('hex');

/** AES-256-GCM. `bound` ties the text to its row: copied into another row it cannot be opened. */
export function sealer(secret: string) {
  const key = Buffer.from(hkdfSync('sha256', secret, '', 'staff-hub sessions v1', 32));
  return {
    seal(value: unknown, bound: string): Buffer {
      const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
      c.setAAD(Buffer.from(bound));
      const text = Buffer.concat([c.update(JSON.stringify(value)), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), text]);
    },
    /** undefined when it was changed, belongs to another row, or SESSION_SECRET is a new one */
    open<T>(sealed: Buffer, bound: string): T | undefined {
      try {
        const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12), { authTagLength: 16 });
        d.setAAD(Buffer.from(bound)); d.setAuthTag(sealed.subarray(12, 28));
        return JSON.parse(Buffer.concat([d.update(sealed.subarray(28)), d.final()]).toString()) as T;
      } catch { return undefined; }
    },
  };
}
