// The model of capacity.mjs: pods, nodes and connections, without files or commands.
// The scheduler is an approximation: it takes the emptiest node that has room and keeps the zone rule, in an order that
// changes with each layout. The layouts come from a fixed seed, so the same files always give the same result.
// Memory is in MiB and CPU in millicores.

/** Mulberry32: numbers from 0 to 1 that only depend on the seed. */
export function random(seed) {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, next) {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

const MEMORY = { Ki: 1 / 1024, Mi: 1, Gi: 1024 };
export function mib(value = 0) {
  const [, amount, unit] = /^([\d.]+)(Ki|Mi|Gi)?$/.exec(String(value)) ?? [];
  if (amount === undefined) throw new Error(`Unknown amount of memory: ${value}`);
  return Number(amount) * (unit ? MEMORY[unit] : 1 / 1048576);
}
export function millicores(value = 0) {
  const [, amount, unit] = /^([\d.]+)(m)?$/.exec(String(value)) ?? [];
  if (amount === undefined) throw new Error(`Unknown amount of CPU: ${value}`);
  return Number(amount) * (unit ? 1 : 1000);
}

/** What Kubernetes reserves for a pod: its containers together, or its largest init container. */
export function podRequests({ containers = [], initContainers = [] }) {
  const of = (container, key, parse) => parse(container.resources?.requests?.[key]);
  const total = (key, parse) => Math.max(
    containers.reduce((sum, container) => sum + of(container, key, parse), 0),
    ...initContainers.map((container) => of(container, key, parse)),
  );
  return { memory: total('memory', mib), cpu: total('cpu', millicores) };
}

function zoneRule({ topologySpreadConstraints = [] }) {
  const zone = topologySpreadConstraints.find(({ topologyKey }) => topologyKey === 'topology.kubernetes.io/zone');
  if (!zone) return 'none';
  return zone.whenUnsatisfiable === 'DoNotSchedule' ? 'required' : 'preferred';
}

/** The workloads of some manifests. replicas and max are equal without an HPA. perNode: one in each node. */
export function workloads(documents) {
  const autoscalers = new Map(documents.filter(({ kind }) => kind === 'HorizontalPodAutoscaler')
    .map(({ spec }) => [spec.scaleTargetRef.name, spec]));
  const pool = documents.find(({ kind }) => kind === 'KafkaNodePool');
  const own = (name, resources, extra) => ({
    name, ...podRequests({ containers: [{ resources }] }), replicas: 1, max: 1, zone: 'none', volume: false, rolls: false, perNode: false, ...extra,
  });
  return documents.flatMap(({ kind, metadata, spec }) => {
    if (kind === 'KafkaNodePool') return own('kafka', spec.resources, { replicas: spec.replicas, max: spec.replicas, volume: true });
    if (kind === 'Kafka') {
      if (!pool) throw new Error('Kafka without its KafkaNodePool');
      const { topicOperator, userOperator } = spec.entityOperator;
      return own('entity-operator', topicOperator.resources, userOperator ? { unknown: 'userOperator' } : {});
    }
    if (kind === 'RabbitmqCluster') return own('rabbitmq', spec.resources, { replicas: spec.replicas, max: spec.replicas, volume: true });
    if (kind === 'Prometheus') return own('prometheus', spec.resources, { volume: Boolean(spec.storage) });
    if (!['Deployment', 'StatefulSet', 'DaemonSet'].includes(kind)) return [];
    const pod = spec.template.spec;
    const hpa = autoscalers.get(metadata.name);
    const replicas = hpa?.minReplicas ?? spec.replicas ?? 1;
    return {
      name: metadata.name,
      ...podRequests(pod),
      replicas,
      max: hpa?.maxReplicas ?? replicas,
      zone: zoneRule(pod),
      volume: Boolean(spec.volumeClaimTemplates?.length || pod.volumes?.some((volume) => volume.persistentVolumeClaim)),
      // maxSurge is 25 %: one more pod for up to four replicas
      rolls: kind === 'Deployment' && spec.strategy?.type !== 'Recreate',
      perNode: kind === 'DaemonSet',
    };
  });
}

/** Nodes in two zones, as EKS spreads them. */
class Cluster {
  constructor({ nodes, allocatable, daemons }, next) {
    this.next = next;
    this.size = allocatable;
    this.nodes = Array.from({ length: nodes }, (_, i) => ({
      zone: 'ab'[i % 2],
      memory: allocatable.memory - daemons.memory,
      cpu: allocatable.cpu - daemons.cpu,
      free: allocatable.pods - daemons.pods,
      open: true,
      pods: [],
    }));
  }

  inZone(group, zone) {
    return this.nodes.filter((node) => node.zone === zone).reduce((n, node) => n + node.pods.filter((pod) => pod.group === group).length, 0);
  }

  /** false: the pod stays Pending. */
  place(pod) {
    const others = { a: this.inZone(pod.group, 'a'), b: this.inZone(pod.group, 'b') };
    const fewest = Math.min(others.a, others.b);
    const candidates = this.nodes.filter((node) => node.open && node.memory >= pod.memory && node.cpu >= pod.cpu && node.free > 0
      // A volume stays in the zone where it was created
      && (!pod.boundTo || node.zone === pod.boundTo)
      && (pod.zone !== 'required' || others[node.zone] === fewest));
    if (candidates.length === 0) return false;
    const score = (node) => (node.memory / this.size.memory + node.cpu / this.size.cpu) / 2
      + (pod.zone !== 'none' && others[node.zone] === fewest ? 2 : 0) + this.next() * 0.2;
    const [[, best]] = candidates.map((node) => [score(node), node]).sort(([a], [b]) => b - a);
    best.memory -= pod.memory;
    best.cpu -= pod.cpu;
    best.free -= 1;
    best.pods.push(pod);
    if (pod.volume) pod.boundTo = best.zone;
    return true;
  }

  remove(pod) {
    const node = this.nodes.find(({ pods }) => pods.includes(pod));
    node.pods.splice(node.pods.indexOf(pod), 1);
    node.memory += pod.memory;
    node.cpu += pod.cpu;
    node.free += 1;
  }

  /** The names of the pods that find no other node. */
  drain(index) {
    const node = this.nodes[index];
    node.open = false;
    const evicted = [...node.pods];
    evicted.forEach((pod) => this.remove(pod));
    return shuffle(evicted, this.next).filter((pod) => !this.place(pod)).map(({ name }) => name);
  }
}

/** One Pod per replica. hpa: the names of the workloads at their maximum, or "all". */
const podsOf = (load, hpa) => load.flatMap((workload) => {
  const count = hpa === 'all' || hpa.includes(workload.name) ? workload.max : workload.replicas;
  return Array.from({ length: count }, () => ({ ...workload, group: workload.name }));
});

function roll(cluster, workload, pods) {
  for (const old of pods.filter(({ name }) => name === workload.name)) {
    // The rule counts only the pods of the same version (matchLabelKeys)
    if (!cluster.place({ ...workload, group: `${workload.name}, new version` })) return false;
    cluster.remove(old);
  }
  return true;
}

/**
 * Tries the same case in many layouts. Gives how many of them leave a pod without a node, and which ones.
 *   step  none, rollout (of every workload, one after the other, with extra running) or drain (of every node, one at a
 *         time, each from the same layout)
 */
export function simulate({ cluster, platform, services, hpa = [], step = 'none', extra = [], layouts = 300, seed = 64 }) {
  const load = [...platform, ...services];
  const result = { tries: 0, pending: 0, names: {} };
  const add = (names) => {
    result.tries += 1;
    if (names.length > 0) result.pending += 1;
    for (const name of new Set(names)) result.names[name] = (result.names[name] ?? 0) + 1;
  };
  for (let layout = 0; layout < layouts; layout += 1) {
    const build = () => {
      const next = random(seed * 1_000_003 + layout);
      const current = new Cluster(cluster, next);
      const pods = [...podsOf(platform, hpa), ...shuffle(podsOf(services, hpa), next)];
      return { current, pods, missing: pods.filter((pod) => !current.place(pod)).map(({ name }) => name) };
    };
    const first = build();
    if (first.missing.length > 0 || step === 'none') {
      add(first.missing);
    } else if (step === 'rollout') {
      const missing = extra.filter((pod) => !first.current.place({ ...pod, group: pod.name })).map(({ name }) => name);
      for (const workload of load.filter(({ rolls }) => rolls)) {
        if (!roll(first.current, workload, first.pods)) {
          missing.push(workload.name);
          break;
        }
      }
      add(missing);
    } else {
      for (let node = 0; node < cluster.nodes; node += 1) add(build().current.drain(node));
    }
  }
  return result;
}

/** What the pods of a case reserve, with the ones of every node, and its part of the whole cluster. */
export function reserved({ cluster, platform, services, hpa = [] }) {
  const pods = podsOf([...platform, ...services], hpa);
  const sum = (key) => pods.reduce((total, pod) => total + pod[key], 0) + cluster.daemons[key] * cluster.nodes;
  const memory = sum('memory');
  const cpu = sum('cpu');
  return {
    memory, cpu, pods: pods.length + cluster.daemons.pods * cluster.nodes,
    memoryPart: memory / (cluster.allocatable.memory * cluster.nodes), cpuPart: cpu / (cluster.allocatable.cpu * cluster.nodes),
  };
}

/**
 * Connections of the services to PostgreSQL. rollout: one service at a time has one more replica, and the largest pool
 * counts. others: the backup, the SQL of up.sh and a migration.
 */
export function connections(services, hpa = [], others = 3) {
  const count = ({ name, replicas, max }) => (hpa === 'all' || hpa.includes(name) ? max : replicas);
  const steady = services.reduce((sum, service) => sum + count(service) * service.pool, 0);
  const rollout = Math.max(0, ...services.filter(({ rolls }) => rolls).map(({ pool }) => pool));
  return { steady, rollout, others, total: steady + rollout + others };
}

/**
 * EC2 instances at the worst moment: the maximum of the group and what EKS adds to replace nodes. With the default
 * strategy an update adds up to two per zone; with MINIMAL it takes a node out first. A node that fails is replaced by
 * another one, and for a while there are two.
 */
export const worstInstances = (maxNodes, strategy, zones = 2) => maxNodes + (strategy === 'MINIMAL' ? 1 : 2 * zones);
