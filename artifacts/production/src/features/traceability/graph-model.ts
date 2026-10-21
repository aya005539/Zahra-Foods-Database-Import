import type { TraceBatch, TraceFinishedLot, TraceRawLot, TraceSafety, TraceSearch, TraceWarning } from '@/lib/api';
import { mergeSafety, safetyOf } from './safety-model';

export type Stage = 'raw' | 'batch' | 'fin';
export const STAGES: Stage[] = ['raw', 'batch', 'fin'];
export const STAGE_LABEL: Record<Stage, string> = {
  raw: 'Raw material lots',
  batch: 'Production batches',
  fin: 'Finished goods lots',
};

export type GraphNode =
  | { key: string; stage: 'raw'; id: string; data: TraceRawLot; warnings: TraceWarning[]; matched: boolean; safety: TraceSafety }
  | { key: string; stage: 'batch'; id: string; data: TraceBatch; warnings: TraceWarning[]; matched: boolean; safety: TraceSafety }
  | { key: string; stage: 'fin'; id: string; data: TraceFinishedLot; warnings: TraceWarning[]; matched: boolean; safety: TraceSafety };

export type GraphEdge = { key: string; from: string; to: string };

export type TraceGraph = {
  nodes: Record<Stage, GraphNode[]>;
  edges: GraphEdge[];
  byKey: Map<string, GraphNode>;
  /** Batches with no recorded finished lots. */
  missingDownstream: Set<string>;
};

export const nodeKey = (stage: Stage, id: string) => `${stage}:${id}`;

function mergeWarnings(into: TraceWarning[], add: TraceWarning[]) {
  for (const w of add) if (!into.some((x) => x.code === w.code && x.message === w.message)) into.push(w);
}

/** Builds a deduplicated graph using only relationships recorded in batches. */
export function buildTraceGraph(data: TraceSearch): TraceGraph {
  const byKey = new Map<string, GraphNode>();
  const edgeMap = new Map<string, GraphEdge>();

  const upsert = (stage: Stage, id: string, d: TraceRawLot | TraceBatch | TraceFinishedLot, matched: boolean): GraphNode => {
    const key = nodeKey(stage, id);
    let n = byKey.get(key);
    if (!n) {
      n = { key, stage, id, data: d, warnings: [], matched, safety: safetyOf(d) } as GraphNode;
      byKey.set(key, n);
    } else {
      if (matched) n.matched = true;
      n.safety = mergeSafety(n.safety, safetyOf(d));
    }
    mergeWarnings(n.warnings, d.warnings);
    return n;
  };
  const link = (from: string, to: string) => {
    const k = `${from}->${to}`;
    if (!edgeMap.has(k)) edgeMap.set(k, { key: k, from, to });
  };

  for (const m of data.matches) {
    if (m.rawLot) upsert('raw', m.rawLot.id, m.rawLot, true);
    if (m.finishedLot) upsert('fin', m.finishedLot.id, m.finishedLot, true);
    for (const b of m.batches) {
      const bn = upsert('batch', b.id, b, m.type === 'batch' && m.id === b.id);
      for (const l of b.ingredients) link(upsert('raw', l.id, l, false).key, bn.key);
      for (const l of b.finishedLots) link(bn.key, upsert('fin', l.id, l, false).key);
    }
    const stage: Stage = m.type === 'raw_lot' ? 'raw' : m.type === 'batch' ? 'batch' : 'fin';
    const target = byKey.get(nodeKey(stage, m.id));
    if (target) mergeWarnings(target.warnings, m.warnings);
  }

  const nodes: Record<Stage, GraphNode[]> = { raw: [], batch: [], fin: [] };
  for (const n of byKey.values()) nodes[n.stage].push(n);
  const edges = [...edgeMap.values()];
  const missingDownstream = new Set<string>();
  for (const b of nodes.batch) if (!edges.some((e) => e.from === b.key)) missingDownstream.add(b.key);
  return { nodes, edges, byKey, missingDownstream };
}

/** Warnings from the match that could not be attached to any node (e.g. matched record not in scope). */
export function orphanWarnings(data: TraceSearch, g: TraceGraph): { id: string; warnings: TraceWarning[] }[] {
  const out: { id: string; warnings: TraceWarning[] }[] = [];
  for (const m of data.matches) {
    const stage: Stage = m.type === 'raw_lot' ? 'raw' : m.type === 'batch' ? 'batch' : 'fin';
    if (m.warnings.length && !g.byKey.has(nodeKey(stage, m.id))) out.push({ id: m.id, warnings: m.warnings });
  }
  return out;
}

/** Auxiliary stages derived from fields recorded on real nodes. No entity or link is invented. */
export type AuxStage = 'supplier' | 'line' | 'customer';
/** Customer nodes are one per finished lot (never merged by name), carrying that lot's safety. Suppliers and lines have no safety. */
export type AuxNode = { key: string; stage: AuxStage; label: string; sources: string[]; safety?: TraceSafety; via?: string };
export type AuxEdge = { key: string; from: string; to: string };
export const AUX_LABEL: Record<AuxStage, string> = { supplier: 'Suppliers', line: 'Production lines', customer: 'Customers' };

export function buildAuxiliary(g: TraceGraph) {
  const nodes = new Map<string, AuxNode>();
  const edges = new Map<string, AuxEdge>();
  const add = (stage: AuxStage, ident: string, label: string, source: string) => {
    const key = `${stage}:${ident}`;
    const n = nodes.get(key) ?? { key, stage, label, sources: [] };
    if (!n.sources.includes(source)) n.sources.push(source);
    nodes.set(key, n);
    return key;
  };
  const link = (from: string, to: string) => { const k = `${from}->${to}`; if (!edges.has(k)) edges.set(k, { key: k, from, to }); };
  for (const n of g.nodes.raw) {
    if (n.stage !== 'raw') continue;
    const s = n.data.supplier?.trim();
    if (s) link(add('supplier', s.toLowerCase(), s, n.key), n.key);
  }
  for (const n of g.nodes.batch) {
    if (n.stage !== 'batch') continue;
    const name = n.data.lineName?.trim();
    const ident = n.data.lineId != null ? `id-${n.data.lineId}` : name ? `name-${name.toLowerCase()}` : null;
    if (!ident) continue;
    const label = name ? (n.data.lineId != null ? `${name} (ID ${n.data.lineId})` : name) : `Line ID ${n.data.lineId}`;
    link(add('line', ident, label, n.key), n.key);
  }
  for (const n of g.nodes.fin) {
    if (n.stage !== 'fin') continue;
    const c = n.data.customer?.trim();
    if (!c) continue;
    const ck = add('customer', `lot-${n.id}`, c, n.key);
    const cn = nodes.get(ck)!;
    cn.via = n.id;
    cn.safety = n.safety;
    link(n.key, ck);
  }
  const by: Record<AuxStage, AuxNode[]> = { supplier: [], line: [], customer: [] };
  for (const n of nodes.values()) by[n.stage].push(n);
  return { nodes: by, byKey: nodes, edges: [...edges.values()] };
}
export type Auxiliary = ReturnType<typeof buildAuxiliary>;
