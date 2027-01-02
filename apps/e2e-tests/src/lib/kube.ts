// kubectl for the scripts that change a cluster. Every call names the context (KUBE_CONTEXT, checked by
// scripts/academy/lib/target.sh), so a change of the current one during the run does not matter.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { required } from './gateway-session.js';

const run = promisify(execFile);

export async function kubectl(...args: string[]): Promise<string> {
  const { stdout } = await run('kubectl', ['--context', required('KUBE_CONTEXT'), ...args], { maxBuffer: 512 * 1024 * 1024 });
  return stdout;
}

/** kubectl get, as JSON. */
export async function getJson<T>(...args: string[]): Promise<T> {
  return JSON.parse(await kubectl('get', ...args, '-o', 'json')) as T;
}

export interface Pod {
  name: string;
  ready: boolean;
  terminating: boolean;
}

export interface PodList {
  items: { metadata: { name: string; deletionTimestamp?: string }; status: { conditions?: { type: string; status: string }[] } }[];
}

export function podsOf({ items }: PodList): Pod[] {
  return items.map(({ metadata, status }) => ({
    name: metadata.name,
    ready: (status.conditions ?? []).some(({ type, status: value }) => type === 'Ready' && value === 'True'),
    terminating: metadata.deletionTimestamp !== undefined,
  }));
}

export async function listPods(namespace: string, selector: string): Promise<Pod[]> {
  return podsOf(await getJson<PodList>('-n', namespace, 'pods', '-l', selector));
}

/** Every replica is ready, and none of the pods of before is left, not even closing. */
export function isReplaced(pods: Pod[], old: readonly string[], replicas: number): boolean {
  return pods.length === replicas && pods.every(({ name, ready, terminating }) => ready && !terminating && !old.includes(name));
}
