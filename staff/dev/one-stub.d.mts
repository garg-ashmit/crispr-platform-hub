import type { IncomingMessage, ServerResponse } from 'node:http';
export function oneStub(): Record<string, any> & {
  calls: { method: string; path: string; query: string; body?: any; key?: string; sub?: string }[];
  spoil?: ((method: string, path: string) => { status: number; body: unknown; headers?: Record<string, string> } | 'hang' | 'cut' | undefined) | undefined;
  handle(req: IncomingMessage, res: ServerResponse, who: (token: string) => { sub: string; name?: string; roles: string[]; acr?: string } | undefined): Promise<boolean>;
};
