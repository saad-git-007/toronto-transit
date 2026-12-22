// The copy on Cloudflare Pages. It has no passcode, so it also has no database: favourites stay on each device.
import worker, { type Env } from '../../worker/index.ts';

export const onRequest = (c: { request: Request; env: Env; waitUntil?: (p: Promise<unknown>) => void }) => worker.fetch(c.request, { ...c.env, OPEN: true }, { waitUntil: (p) => c.waitUntil?.(p) });
