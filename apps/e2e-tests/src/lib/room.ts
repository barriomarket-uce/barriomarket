// Room for one more pod in the nodes, as the scheduler counts it: requests against allocatable.

interface Resources {
  cpu?: string;
  memory?: string;
}
interface Container {
  resources?: { requests?: Resources };
  restartPolicy?: string;
}
export interface PodSpec {
  spec: { nodeName?: string; containers: Container[]; initContainers?: Container[] };
  status?: { phase?: string };
}
export interface NodeItem {
  metadata: { name: string; labels?: Record<string, string> };
  spec: { unschedulable?: boolean; taints?: { effect: string }[] };
  status: { allocatable: Required<Resources> };
}

export interface NodeRoom {
  node: string;
  zone: string;
  cpuMillis: number;
  memoryMiB: number;
}

const UNITS: Record<string, number> = { '': 1, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, k: 1000, M: 1000 ** 2, G: 1000 ** 3 };

export function cpuMillis(quantity = '0'): number {
  return quantity.endsWith('m') ? Number(quantity.slice(0, -1)) : Number(quantity) * 1000;
}

export function memoryMiB(quantity = '0'): number {
  const [, value, unit = ''] = /^([\d.]+)([A-Za-z]*)$/.exec(quantity) ?? [];
  const factor = UNITS[unit];
  if (value === undefined || factor === undefined) throw new Error(`Unknown quantity: ${quantity}`);
  return (Number(value) * factor) / 1024 ** 2;
}

/** The containers together, with the sidecars, or the largest init container. */
export function requestOf({ spec }: PodSpec): { cpu: number; memory: number } {
  const request = ({ resources }: Container) => ({ cpu: cpuMillis(resources?.requests?.cpu), memory: memoryMiB(resources?.requests?.memory) });
  const init = spec.initContainers ?? [];
  const isSidecar = ({ restartPolicy }: Container) => restartPolicy === 'Always';
  const running = [...spec.containers, ...init.filter(isSidecar)].map(request);
  const sum = running.reduce((total, { cpu, memory }) => ({ cpu: total.cpu + cpu, memory: total.memory + memory }), { cpu: 0, memory: 0 });
  return init
    .filter((container) => !isSidecar(container))
    .map(request)
    .reduce((total, { cpu, memory }) => ({ cpu: Math.max(total.cpu, cpu), memory: Math.max(total.memory, memory) }), sum);
}

/** Free room of the nodes that take pods, the emptiest first. */
export function freeRoom(nodes: NodeItem[], pods: PodSpec[]): NodeRoom[] {
  return nodes
    .filter(({ spec }) => !spec.unschedulable && !(spec.taints ?? []).some(({ effect }) => effect === 'NoSchedule' || effect === 'NoExecute'))
    .map(({ metadata, status }) => {
      const used = pods
        .filter(({ spec, status: state }) => spec.nodeName === metadata.name && state?.phase !== 'Succeeded' && state?.phase !== 'Failed')
        .map(requestOf);
      return {
        node: metadata.name,
        zone: metadata.labels?.['topology.kubernetes.io/zone'] ?? '',
        cpuMillis: Math.floor(cpuMillis(status.allocatable.cpu) - used.reduce((sum, { cpu }) => sum + cpu, 0)),
        memoryMiB: Math.floor(memoryMiB(status.allocatable.memory) - used.reduce((sum, { memory }) => sum + memory, 0)),
      };
    })
    .sort((a, b) => b.memoryMiB - a.memoryMiB);
}

export function fits(rooms: NodeRoom[], { cpu, memory }: { cpu: number; memory: number }): boolean {
  return rooms.some((room) => room.cpuMillis >= cpu && room.memoryMiB >= memory);
}

/** Zones of the nodes where the pod does not fit. With one replica per zone, each of them needs room for one more. */
export function zonesWithoutRoom(rooms: NodeRoom[], request: { cpu: number; memory: number }): string[] {
  const zones = [...new Set(rooms.map(({ zone }) => zone))].sort();
  return zones.filter((zone) => !fits(rooms.filter((room) => room.zone === zone), request));
}
