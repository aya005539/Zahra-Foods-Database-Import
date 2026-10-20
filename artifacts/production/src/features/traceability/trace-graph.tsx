import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPE, type ReactNode } from 'react';
import { Link } from 'wouter';
import { AlertTriangle, X } from 'lucide-react';
import type { TraceSearch, TraceWarning } from '@/lib/api';
import { Recorded, Value, focusRing, lineLabel } from '@/features/batches/batch-shared';
import { STAGES, STAGE_LABEL, buildTraceGraph, orphanWarnings, type GraphNode, type Stage } from './graph-model';

const ACCENT: Record<Stage, string> = { raw: 'border-t-chart-2', batch: 'border-t-primary', fin: 'border-t-chart-3' };
const EMPTY: Record<Stage, string> = {
  raw: 'No raw material lots recorded for these results.',
  batch: 'No production batches recorded on lines you can access.',
  fin: 'No finished goods lots recorded.',
};

type Path = { key: string; d: string };

export function TraceGraphView({ data, testPrefix }: { data: TraceSearch; testPrefix: string }) {
  const g = useMemo(() => buildTraceGraph(data), [data]);
  const orphans = useMemo(() => orphanWarnings(data, g), [data, g]);
  const [sel, setSel] = useState<string | null>(null);
  const panelId = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const nodeEls = useRef(new Map<string, HTMLElement>());
  const [paths, setPaths] = useState<Path[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });

  const measure = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const cr = c.getBoundingClientRect();
    setSize({ w: c.scrollWidth, h: c.scrollHeight });
    const next: Path[] = [];
    for (const e of g.edges) {
      const a = nodeEls.current.get(e.from)?.getBoundingClientRect();
      const b = nodeEls.current.get(e.to)?.getBoundingClientRect();
      if (!a || !b) continue;
      const x1 = a.right - cr.left, y1 = a.top + a.height / 2 - cr.top;
      const x2 = b.left - cr.left - 2, y2 = b.top + b.height / 2 - cr.top;
      const mx = (x1 + x2) / 2;
      next.push({ key: e.key, d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}` });
    }
    setPaths(next);
  }, [g]);

  useLayoutEffect(() => {
    measure();
    const c = canvas.current;
    if (!c || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(c);
    return () => ro.disconnect();
  }, [measure]);

  // Drag-to-pan on background (mouse/pen only; touch uses native scroll).
  const drag = useRef<{ x: number; y: number; sl: number; st: number } | null>(null);
  const onDown = (e: RPE<HTMLDivElement>) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button,a')) return;
    const s = scroller.current!;
    drag.current = { x: e.clientX, y: e.clientY, sl: s.scrollLeft, st: s.scrollTop };
    s.setPointerCapture(e.pointerId);
  };
  const onMove = (e: RPE<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const s = scroller.current!;
    s.scrollLeft = d.sl - (e.clientX - d.x);
    s.scrollTop = d.st - (e.clientY - d.y);
  };
  const onUp = () => { drag.current = null; };

  const selected = sel ? g.byKey.get(sel) ?? null : null;
  const related = useMemo(() => {
    if (!sel) return null;
    const s = new Set<string>([sel]);
    for (const e of g.edges) if (e.from === sel || e.to === sel) { s.add(e.from); s.add(e.to); }
    return s;
  }, [sel, g]);

  const counts = `${g.nodes.raw.length} raw, ${g.nodes.batch.length} batches, ${g.nodes.fin.length} finished, ${g.edges.length} recorded links`;

  return (
    <div className="min-w-0 space-y-4" data-testid={`${testPrefix}-graph`}>
      {orphans.map((o) => (
        <WarningList key={o.id} items={o.warnings} scope={`match ${o.id}`} />
      ))}
      <p className="sr-only">{counts}. Select a node to view its details.</p>
      <div
        ref={scroller}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        className="relative max-h-[70vh] w-full max-w-full cursor-grab overflow-auto overscroll-contain rounded-md border border-card-border bg-muted/30 active:cursor-grabbing"
        style={{ touchAction: 'pan-x pan-y' }}
        data-testid={`${testPrefix}-graph-viewport`}
      >
        <div ref={canvas} className="relative grid w-max grid-cols-[15rem_15rem_15rem] gap-x-20 p-5">
          <svg aria-hidden="true" className="pointer-events-none absolute left-0 top-0" width={size.w} height={size.h}>
            <defs>
              <marker id={`${panelId}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill="hsl(var(--muted-foreground))" />
              </marker>
              <marker id={`${panelId}-arrow-on`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill="hsl(var(--primary))" />
              </marker>
            </defs>
            {paths.map((p) => {
              const [from, to] = p.key.split('->');
              const on = !!sel && (from === sel || to === sel);
              return (
                <path
                  key={p.key}
                  d={p.d}
                  fill="none"
                  stroke={on ? 'hsl(var(--primary))' : 'hsl(var(--muted-foreground))'}
                  strokeOpacity={sel && !on ? 0.25 : 0.8}
                  strokeWidth={on ? 2.5 : 1.5}
                  markerEnd={`url(#${panelId}-arrow${on ? '-on' : ''})`}
                  data-testid={`${testPrefix}-edge`}
                />
              );
            })}
          </svg>
          {STAGES.map((stage) => (
            <section key={stage} aria-label={STAGE_LABEL[stage]} className="relative space-y-3" data-testid={`${testPrefix}-col-${stage}`}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {STAGE_LABEL[stage]} ({g.nodes[stage].length})
              </h3>
              {g.nodes[stage].length === 0 ? (
                <p className="rounded-md border-2 border-dashed border-border bg-card/60 px-3 py-4 text-sm italic text-muted-foreground" data-testid={`${testPrefix}-empty-${stage}`}>
                  {EMPTY[stage]}
                </p>
              ) : (
                <ul className="space-y-3">
                  {g.nodes[stage].map((n) => (
                    <li key={n.key} ref={(el) => { if (el) nodeEls.current.set(n.key, el); else nodeEls.current.delete(n.key); }}>
                      <NodeCard
                        n={n}
                        open={sel === n.key}
                        dim={!!related && !related.has(n.key)}
                        missing={g.missingDownstream.has(n.key)}
                        panelId={panelId}
                        testPrefix={testPrefix}
                        onToggle={() => setSel((s) => (s === n.key ? null : n.key))}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      </div>
      <div id={panelId} aria-live="polite">
        {selected ? (
          <Details
            n={selected}
            missing={g.missingDownstream.has(selected.key)}
            g={g}
            testPrefix={testPrefix}
            onClose={() => setSel(null)}
          />
        ) : null}
      </div>
    </div>
  );
}

function NodeCard({ n, open, dim, missing, panelId, testPrefix, onToggle }: {
  n: GraphNode; open: boolean; dim: boolean; missing: boolean; panelId: string; testPrefix: string; onToggle: () => void;
}) {
  const name = n.stage === 'raw' ? n.data.ingredient : n.data.product;
  const meta =
    n.stage === 'raw' ? n.data.receivedDate && `Rcvd ${n.data.receivedDate}`
    : n.stage === 'batch' ? [n.data.lineName || n.data.lineId != null ? lineLabel(n.data.lineName, n.data.lineId) : null, n.data.producedAt].filter(Boolean).join(' / ')
    : [n.data.customer, n.data.shipDate && `Shipped ${n.data.shipDate}`].filter(Boolean).join(' / ');
  const unavailable = n.stage !== 'batch' && !n.data.available;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={panelId}
      aria-label={`${STAGE_LABEL[n.stage]}: ${n.id}${name ? `, ${name}` : ''}${n.warnings.length ? `, ${n.warnings.length} warnings` : ''}${missing ? ', no finished goods recorded' : ''}. ${open ? 'Hide' : 'Show'} details`}
      onClick={onToggle}
      data-testid={`${testPrefix}-node-${n.stage}-${n.id}`}
      className={`block w-full rounded-md border border-card-border border-t-4 ${ACCENT[n.stage]} bg-card px-3 py-2.5 text-left shadow-sm transition-opacity hover:bg-muted/60 ${open ? 'ring-2 ring-primary' : ''} ${dim ? 'opacity-45' : ''} ${focusRing}`}
    >
      <span className="block break-all font-mono text-sm font-semibold">{n.id}</span>
      {name ? <span className="mt-0.5 block truncate text-sm">{name}</span> : null}
      {meta ? <span className="mt-0.5 block truncate text-xs text-muted-foreground">{meta}</span> : null}
      {n.matched || n.warnings.length || missing || unavailable ? (
        <span className="mt-2 flex flex-wrap gap-1">
          {n.matched ? <Badge tone="type">Match</Badge> : null}
          {unavailable ? <Badge>Unavailable</Badge> : null}
          {n.warnings.length ? (
            <Badge tone="warn"><AlertTriangle aria-hidden="true" className="h-3 w-3" />{n.warnings.length} {n.warnings.length === 1 ? 'warning' : 'warnings'}</Badge>
          ) : null}
          {missing ? <Badge tone="warn">No finished goods</Badge> : null}
        </span>
      ) : null}
    </button>
  );
}

function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' | 'type' }) {
  const cls = tone === 'warn' ? 'border-destructive/40 bg-destructive/10 text-destructive' : tone === 'type' ? 'border-primary/30 bg-primary/10 text-primary' : 'border-border bg-muted text-muted-foreground';
  return <span className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${cls}`}>{children}</span>;
}

function F({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export function WarningList({ items, scope }: { items: TraceWarning[]; scope: string }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label={`Warnings for ${scope}`} className="space-y-1.5" data-testid="list-trace-warnings">
      {items.map((w, i) => (
        <li key={`${w.code}-${i}`} className="flex gap-2 rounded-md border-l-4 border-l-destructive bg-destructive/5 px-3 py-2 text-sm">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <span><span className="font-semibold">Warning:</span> {w.message} <span className="font-mono text-xs text-muted-foreground">({w.code})</span></span>
        </li>
      ))}
    </ul>
  );
}

function Details({ n, missing, g, testPrefix, onClose }: {
  n: GraphNode; missing: boolean; g: ReturnType<typeof buildTraceGraph>; testPrefix: string; onClose: () => void;
}) {
  const ins = g.edges.filter((e) => e.to === n.key).map((e) => e.from.split(':').slice(1).join(':'));
  const outs = g.edges.filter((e) => e.from === n.key).map((e) => e.to.split(':').slice(1).join(':'));
  return (
    <section aria-label={`Details for ${n.id}`} className="space-y-3 rounded-md border border-card-border border-l-4 border-l-primary bg-card p-4 sm:p-5" data-testid={`${testPrefix}-details-${n.id}`}>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">{STAGE_LABEL[n.stage].replace(/s$/, '')}</p>
          <h3 className="break-all font-mono text-lg font-semibold">{n.id}</h3>
        </div>
        <button type="button" onClick={onClose} aria-label="Close details" className={`rounded-sm p-1 text-muted-foreground hover:bg-muted ${focusRing}`} data-testid={`${testPrefix}-details-close`}>
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </header>
      {n.stage === 'raw' ? (
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <F label="Ingredient"><Value v={n.data.ingredient} /></F>
          <F label="Supplier"><Value v={n.data.supplier} /></F>
          <F label="Received"><Recorded v={n.data.receivedDate} /></F>
          <F label="Expiry"><Recorded v={n.data.expiryDate} /></F>
        </dl>
      ) : n.stage === 'batch' ? (
        <>
          <dl className="grid gap-2 sm:grid-cols-3">
            <F label="Product"><Value v={n.data.product} /></F>
            <F label="Line"><Value v={lineLabel(n.data.lineName, n.data.lineId)} /></F>
            <F label="Produced"><Recorded v={n.data.producedAt} /></F>
          </dl>
          <Link href={`/production/batches/${encodeURIComponent(n.id)}`} className={`inline-block rounded-sm text-sm font-semibold text-primary underline underline-offset-4 ${focusRing}`} data-testid={`link-graph-batch-${n.id}`}>
            Open batch {n.id}
          </Link>
        </>
      ) : (
        <dl className="grid gap-2 sm:grid-cols-3">
          <F label="Product"><Value v={n.data.product} /></F>
          <F label="Recorded customer"><Value v={n.data.customer} /></F>
          <F label="Recorded ship date"><Recorded v={n.data.shipDate} /></F>
        </dl>
      )}
      <dl className="grid gap-2 sm:grid-cols-2">
        {n.stage !== 'raw' ? <F label="Recorded inputs">{ins.length ? <span className="font-mono">{ins.join(', ')}</span> : <span className="italic text-muted-foreground">No recorded links</span>}</F> : null}
        {n.stage !== 'fin' ? <F label="Recorded outputs">{outs.length ? <span className="font-mono">{outs.join(', ')}</span> : <span className="italic text-muted-foreground">No recorded links</span>}</F> : null}
      </dl>
      {missing ? <WarningList items={[{ code: 'no_finished_goods', message: 'No finished goods lots recorded for this batch.' }]} scope={`downstream of ${n.id}`} /> : null}
      <WarningList items={n.warnings} scope={n.id} />
    </section>
  );
}
