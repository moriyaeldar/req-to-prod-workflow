/**
 * A tiny in-process stand-in for @temporalio/workflow, used only by src/workflow-sim.ts to exercise the
 * workflow's logic without a Temporal server. Not used by the worker.
 */
type Fn = (...a: any[]) => any;
const handlers = new Map<string, Fn>();
const waiters: { fn: () => boolean; res: () => void }[] = [];
export const acts: Record<string, Fn> = {};
export const proxyActivities = (_o: unknown) => new Proxy({}, { get: (_t, k: string) => (...a: unknown[]) => acts[k](...a) }) as any;
export const defineSignal = (n: string) => ({ name: n });
export const defineQuery = (n: string) => ({ name: n });
export const setHandler = (d: { name: string }, f: Fn) => handlers.set(d.name, f);
export const workflowInfo = () => ({ workflowId: "wf-sim" });
export const condition = (fn: () => boolean) => new Promise<void>((res) => (fn() ? res() : waiters.push({ fn, res })));
export function signal(n: string, a: unknown) {
  handlers.get(n)!(a);
  for (const w of [...waiters]) if (w.fn()) { waiters.splice(waiters.indexOf(w), 1); w.res(); }
}
export const isCancellation = (_e: unknown) => false;
export const query = (n: string) => JSON.parse(JSON.stringify(handlers.get(n)!()));
