import type { IncomingMessage, ServerResponse } from 'node:http';
/* eslint-disable @typescript-eslint/no-explicit-any */
export function appsStub(): { spoil: ((method: string, path: string) => { status: number; body: unknown } | undefined) | undefined; freshNeeded: boolean; calls: { app: string; method: string; path: string; query: string; body: any; sub: string }[]; handler(id: string, read: (token: string) => any): (req: IncomingMessage, res: ServerResponse) => Promise<void>; [k: string]: any };
