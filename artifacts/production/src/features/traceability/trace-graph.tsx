import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPE, type ReactNode } from 'react';
import { Link } from 'wouter';
import { AlertTriangle, RotateCcw, Target, ZoomIn, ZoomOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getGetProductionBatchQueryKey, useGetProductionBatch, type RawMaterialUsage } from '@workspace/api-client-react';
import type { TraceSearch, TraceWarning } from '@/lib/api';
import { ErrorPanel, Missing, Quantity, Recorded, Value, focusRing, lineLabel, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';
import { Instant, RegistrationBadge } from '@/features/batches/registration';
import { errorStatus, retryPolicy } from '@/app/session';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Skeleton } from '@/components/ui/skeleton';
import { AUX_LABEL, STAGE_LABEL, buildAuxiliary, buildTraceGraph, orphanWarnings, type AuxEdge, type AuxNode, type AuxStage, type GraphNode, type Stage } from './graph-model';
import { RecallReportAction } from './recall-report';
import { SafetyBadge, safetyCardTint } from './safety-ui';

const ACCENT: Record<Stage, string> = { raw: 'border-t-chart-2', batch: 'border-t-primary', fin: 'border-t-chart-3' };
const EMPTY: Record<Stage | AuxStage, string> = {
  supplier: 'No supplier recorded on these raw lots.',
  raw: 'No raw material lots recorded for these results.',
  line: 'No production line recorded on these batches.',
  batch: 'No production batches recorded on lines you can access.',
  fin: 'No finished goods lots recorded.',
  customer: 'No customer recorded on these finished lots.',
};
type Col = Stage | AuxStage;
const COLS: Col[] = ['supplier', 'raw', 'line', 'batch', 'fin', 'customer'];
const COL_LABEL: Record<Col, string> = { ...STAGE_LABEL, ...AUX_LABEL };
const ZOOM_MIN = 0.4, ZOOM_MAX = 1.6, ZOOM_STEP = 0.2;

type Path = { key: string; d: string; aux: boolean };

export function TraceGraphView({ data, testPrefix }: { data: TraceSearch; testPrefix: string }) {
  const g = useMemo(() => buildTraceGraph(data), [data]);
  const aux = useMemo(() => buildAuxiliary(g), [g]);
  const allEdges = useMemo(() => [...g.edges.map(e => ({ ...e, aux: false })), ...aux.edges.map(e => ({ ...e, aux: true }))], [g, aux]);
  const orphans = useMemo(() => orphanWarnings(data, g), [data, g]);
  const [sel, setSel] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const panelId = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const nodeEls = useRef(new Map<string, HTMLElement>());
  const returnFocus = useRef<HTMLElement | null>(null);
  const [paths, setPaths] = useState<Path[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });

  const measure = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const cr = c.getBoundingClientRect();
    const k = cr.width / (c.offsetWidth || 1) || 1; // current rendered scale
    setSize({ w: c.offsetWidth, h: c.offsetHeight });
    const next: Path[] = [];
    for (const e of allEdges) {
      const a = nodeEls.current.get(e.from)?.getBoundingClientRect();
      const b = nodeEls.current.get(e.to)?.getBoundingClientRect();
      if (!a || !b) continue;
      const x1 = (a.right - cr.left) / k, y1 = (a.top + a.height / 2 - cr.top) / k;
      const x2 = (b.left - cr.left) / k - 2, y2 = (b.top + b.height / 2 - cr.top) / k;
      const mx = (x1 + x2) / 2;
      next.push({ key: e.key, aux: e.aux, d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}` });
    }
    setPaths(next);
  }, [allEdges]);

  useLayoutEffect(() => {
    measure();
    const c = canvas.current;
    if (!c || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(c);
    return () => ro.disconnect();
  }, [measure, zoom]);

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
  const setZ = (z: number) => setZoom(Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 10) / 10);
  const resetView = () => { setZoom(1); scroller.current?.scrollTo({ left: 0, top: 0 }); };

  const selected = sel ? g.byKey.get(sel) ?? null : null;
  const selectedAux = sel ? aux.byKey.get(sel) ?? null : null;
  const related = useMemo(() => {
    if (!sel) return null;
    const s = new Set<string>([sel]);
    for (const e of allEdges) if (e.from === sel || e.to === sel) { s.add(e.from); s.add(e.to); }
    return s;
  }, [sel, allEdges]);

  const counts = `${aux.nodes.supplier.length} suppliers, ${g.nodes.raw.length} raw, ${aux.nodes.line.length} lines, ${g.nodes.batch.length} batches, ${g.nodes.fin.length} finished, ${aux.nodes.customer.length} customers, ${allEdges.length} recorded links`;
  const openNode = (key: string) => {
    returnFocus.current = nodeEls.current.get(key)?.querySelector('button') ?? null;
    setSel(key);
    setOpen(true);
  };
  const colNodes = (c: Col) => (c === 'supplier' || c === 'line' || c === 'customer' ? aux.nodes[c] : g.nodes[c]);

  return (
    <div className="min-w-0 space-y-4" data-testid={`${testPrefix}-graph`}>
      <RecallReportAction data={data} />
      {orphans.map((o) => (
        <WarningList key={o.id} items={o.warnings} scope={`match ${o.id}`} />
      ))}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <StatusLegend />
        <div role="group" aria-label="Zoom" className="flex items-center gap-1 rounded-md border border-card-border bg-card p-1" data-testid={`${testPrefix}-zoom-controls`}>
          <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => setZ(zoom - ZOOM_STEP)} disabled={zoom <= ZOOM_MIN} aria-label="Zoom out" data-testid={`${testPrefix}-zoom-out`}><ZoomOut className="h-4 w-4" aria-hidden="true" /></Button>
          <span className="w-12 text-center font-mono text-xs tabular-nums" aria-live="polite" data-testid={`${testPrefix}-zoom-level`}>{Math.round(zoom * 100)}%</span>
          <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => setZ(zoom + ZOOM_STEP)} disabled={zoom >= ZOOM_MAX} aria-label="Zoom in" data-testid={`${testPrefix}-zoom-in`}><ZoomIn className="h-4 w-4" aria-hidden="true" /></Button>
          <Button size="icon" variant="ghost" className="h-9 w-9" onClick={resetView} aria-label="Reset view" data-testid={`${testPrefix}-zoom-reset`}><RotateCcw className="h-4 w-4" aria-hidden="true" /></Button>
        </div>
      </div>
      <p className="sr-only">{counts}. Select a node to open its full record.</p>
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
        <div style={{ width: size.w * zoom || undefined, height: size.h * zoom || undefined }}>
        <div ref={canvas} className="relative grid w-max grid-cols-[repeat(6,13rem)] gap-x-14 p-5" style={{ transform: `scale(${zoom})`, transformOrigin: '0 0' }}>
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
                  strokeDasharray={p.aux ? '5 4' : undefined}
                  markerEnd={`url(#${panelId}-arrow${on ? '-on' : ''})`}
                  data-testid={`${testPrefix}-edge`}
                />
              );
            })}
          </svg>
          {COLS.map((col) => {
            const list = colNodes(col);
            return (
              <section key={col} aria-label={COL_LABEL[col]} className="relative space-y-3" data-testid={`${testPrefix}-col-${col}`}>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{COL_LABEL[col]} ({list.length})</h3>
                {list.length === 0 ? (
                  <p className="rounded-md border-2 border-dashed border-border bg-card/60 px-3 py-4 text-sm italic text-muted-foreground" data-testid={`${testPrefix}-empty-${col}`}>{EMPTY[col]}</p>
                ) : (
                  <ul className="space-y-3">
                    {list.map((n) => (
                      <li key={n.key} ref={(el) => { if (el) nodeEls.current.set(n.key, el); else nodeEls.current.delete(n.key); }}>
                        {'label' in n ? (
                          <AuxCard n={n} active={sel === n.key} dim={!!related && !related.has(n.key)} testPrefix={testPrefix} onOpen={() => openNode(n.key)} />
                        ) : (
                          <NodeCard
                            n={n}
                            active={sel === n.key}
                            dim={!!related && !related.has(n.key)}
                            missing={g.missingDownstream.has(n.key)}
                            testPrefix={testPrefix}
                            onOpen={() => openNode(n.key)}
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Solid arrows: recorded batch inputs and outputs. Dashed arrows: supplier, line and customer fields recorded on the connected record. Drag to pan.</p>
      <Sheet open={open && !!(selected || selectedAux)} onOpenChange={(o) => { setOpen(o); if (!o) setSel(null); }}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl" onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus.current?.focus(); }} data-testid={`${testPrefix}-details-sheet`}>
          {selected ? (
            <Details n={selected} missing={g.missingDownstream.has(selected.key)} g={g} testPrefix={testPrefix} />
          ) : selectedAux ? (
            <AuxDetails n={selectedAux} edges={aux.edges} testPrefix={testPrefix} />
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

const LEGEND = [
  { cls: 'bg-destructive', label: 'Compromised (red source)' },
  { cls: 'bg-amber-400', label: 'Impacted / Suspicious (yellow)' },
  { cls: 'border border-muted-foreground bg-muted', label: 'Unknown' },
];

function StatusLegend() {
  return (
    <div className="min-w-0 max-w-xl space-y-1" data-testid="legend-safety-status">
      <ul aria-label="Safety status legend" className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold">
        {LEGEND.map(l => <li key={l.label} className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${l.cls}`} />{l.label}</li>)}
      </ul>
      <p className="text-xs text-muted-foreground">Status comes from logged quality incidents and recorded batch links only. Unknown is not certified safe. Impacted does not confirm a recall decision or market withdrawal. Suppliers and lines are never classified.</p>
    </div>
  );
}

function AuxCard({ n, active, dim, testPrefix, onOpen }: { n: AuxNode; active: boolean; dim: boolean; testPrefix: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`${COL_LABEL[n.stage]}: ${n.label}${n.via ? ` via lot ${n.via}` : ''}${n.safety ? `, ${n.safety.status}` : ''}, recorded on ${n.sources.length} ${n.sources.length === 1 ? 'record' : 'records'}. Open details`}
      onClick={onOpen}
      data-testid={`${testPrefix}-node-${n.stage}-${n.key.split(':').slice(1).join(':')}`}
      className={`block w-full rounded-md border border-dashed border-card-border bg-card/80 ${safetyCardTint(n.safety)} px-3 py-2 text-left transition-colors hover:bg-muted/60 ${active ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : ''} ${focusRing}`}
    >
      <span className={`block text-sm font-semibold transition-opacity ${dim ? 'opacity-45' : ''}`}>{n.label}</span>
      <span className={`mt-0.5 block text-xs text-muted-foreground transition-opacity ${dim ? 'opacity-45' : ''}`}>{n.via ? <>Via lot <span className="font-mono">{n.via}</span></> : <>{n.sources.length} linked {n.sources.length === 1 ? 'record' : 'records'}</>}</span>
      {n.stage === 'customer' ? <span className={`mt-1.5 block transition-opacity ${dim ? 'opacity-45' : ''}`}><SafetyBadge safety={n.safety} /></span> : null}
    </button>
  );
}

function AuxDetails({ n, edges, testPrefix }: { n: AuxNode; edges: AuxEdge[]; testPrefix: string }) {
  const linked = edges.filter(e => e.from === n.key || e.to === n.key).map(e => (e.from === n.key ? e.to : e.from).split(':').slice(1).join(':'));
  return (
    <div className="space-y-5 [overflow-wrap:anywhere]" data-testid={`${testPrefix}-aux-details`}>
      <SheetHeader className="space-y-2 pr-8 text-left">
        <span className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">{COL_LABEL[n.stage]}</span>
        <SheetTitle className="text-xl">{n.label}</SheetTitle>
        <SheetDescription className="whitespace-normal">{n.via ? `Customer recorded on finished lot ${n.via}. ` : ''}Derived from the field recorded on the linked records below. Not a separate master record.</SheetDescription>
      </SheetHeader>
      <dl className="grid gap-3">
        <F label="Recorded on"><span className="font-mono">{linked.join(', ')}</span></F>
        <F label="Safety status">{n.stage === 'customer'
          ? <><SafetyBadge safety={n.safety} detail testId={`${testPrefix}-aux-safety`} /><span className="mt-1 block text-xs text-muted-foreground">Status of finished lot {n.via} recorded for this customer. Not a shipment or delivery confirmation.</span></>
          : <><SafetyBadge /><span className="mt-1 block text-xs text-muted-foreground">Suppliers and lines are not propagation links and stay Unknown.</span></>}</F>
      </dl>
    </div>
  );
}

function useTruncated<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [t, setT] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setT(el.scrollWidth > el.clientWidth + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  });
  return [ref, t] as const;
}

function NodeCard({ n, active, dim, missing, testPrefix, onOpen }: {
  n: GraphNode; active: boolean; dim: boolean; missing: boolean; testPrefix: string; onOpen: () => void;
}) {
  const name = n.stage === 'raw' ? n.data.ingredient : n.data.product;
  const meta =
    n.stage === 'raw' ? n.data.receivedDate && `Received ${n.data.receivedDate}`
    : n.stage === 'batch' ? [n.data.lineName || n.data.lineId != null ? lineLabel(n.data.lineName, n.data.lineId) : null, n.data.producedAt].filter(Boolean).join(' / ')
    : [n.data.customer, n.data.shipDate && `Recorded ship date ${n.data.shipDate}`].filter(Boolean).join(' / ');
  const unavailable = n.stage !== 'batch' && !n.data.available;
  const [nameRef, nameCut] = useTruncated<HTMLSpanElement>();
  const [metaRef, metaCut] = useTruncated<HTMLSpanElement>();
  const cut = nameCut || metaCut;
  const fade = dim ? 'opacity-45' : '';
  const button = (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`${n.matched ? 'Match. ' : ''}${STAGE_LABEL[n.stage]}: ${n.id}, safety ${n.safety.status}${name ? `, ${name}` : ''}${meta ? `, ${meta}` : ''}${n.warnings.length ? `, ${n.warnings.length} warnings` : ''}${missing ? ', no finished goods recorded' : ''}. Open full record`}
      onClick={onOpen}
      data-testid={`${testPrefix}-node-${n.stage}-${n.id}`}
      className={`relative block w-full rounded-md border border-t-4 ${ACCENT[n.stage]} bg-card ${safetyCardTint(n.safety)} px-3 py-2.5 text-left shadow-sm transition-colors hover:bg-muted/60 ${n.matched ? 'border-primary border-x-2 border-b-2' : 'border-card-border'} ${active ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : ''} ${focusRing}`}
    >
      {n.matched ? (
        <span className="absolute -top-3 right-2 inline-flex items-center gap-1 rounded-sm bg-primary px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-primary-foreground shadow" data-testid={`${testPrefix}-match-${n.stage}-${n.id}`}>
          <Target aria-hidden="true" className="h-3 w-3" />Match
        </span>
      ) : null}
      <span className={`block break-all font-mono text-sm font-semibold transition-opacity ${fade}`}>{n.id}</span>
      {name ? <span ref={nameRef} className={`mt-0.5 block truncate text-sm transition-opacity ${fade}`}>{name}</span> : null}
      {meta ? <span ref={metaRef} className={`mt-0.5 block truncate text-xs text-muted-foreground transition-opacity ${fade}`}>{meta}</span> : null}
      {(
        <span className={`mt-2 flex flex-wrap gap-1 transition-opacity ${fade}`}>
          <SafetyBadge safety={n.safety} testId={`${testPrefix}-safety-${n.stage}-${n.id}`} />
          {unavailable ? <Badge>Unavailable</Badge> : null}
          {n.warnings.length ? (
            <Badge tone="warn"><AlertTriangle aria-hidden="true" className="h-3 w-3" />{n.warnings.length} {n.warnings.length === 1 ? 'warning' : 'warnings'}</Badge>
          ) : null}
          {missing ? <Badge tone="warn">No finished goods</Badge> : null}
        </span>
      )}
    </button>
  );
  if (!cut) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs whitespace-normal [overflow-wrap:anywhere]" data-testid={`${testPrefix}-tooltip-${n.stage}-${n.id}`}>
        {name ? <p className="font-semibold">{name}</p> : null}
        {meta ? <p className="text-xs opacity-90">{meta}</p> : null}
      </TooltipContent>
    </Tooltip>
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

const NR = <span className="italic text-muted-foreground">Not recorded</span>;

function Details({ n, missing, g, testPrefix }: {
  n: GraphNode; missing: boolean; g: ReturnType<typeof buildTraceGraph>; testPrefix: string;
}) {
  const ins = g.edges.filter((e) => e.to === n.key).map((e) => e.from.split(':').slice(1).join(':'));
  const outs = g.edges.filter((e) => e.from === n.key).map((e) => e.to.split(':').slice(1).join(':'));
  const name = n.stage === 'raw' ? n.data.ingredient : n.data.product;
  return (
    <div className="space-y-5 [overflow-wrap:anywhere]" data-testid={`${testPrefix}-details-${n.id}`}>
      <SheetHeader className="space-y-2 pr-8 text-left">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">{{ raw: 'Raw Material', batch: 'Production Batch', fin: 'Finished Good' }[n.stage]}</span>
          {n.matched ? (
            <span className="inline-flex items-center gap-1 rounded-sm bg-primary px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-primary-foreground" data-testid={`${testPrefix}-details-match`}>
              <Target aria-hidden="true" className="h-3.5 w-3.5" />Match
            </span>
          ) : null}
        </div>
        <SheetTitle className="break-all font-mono text-xl">{n.id}</SheetTitle>
        <SheetDescription className="whitespace-normal text-base text-foreground">{name ?? 'Name not recorded'}</SheetDescription>
      </SheetHeader>
      {n.stage === 'raw' ? (
        <dl className="grid gap-3 sm:grid-cols-2">
          <F label="Ingredient"><Value v={n.data.ingredient} /></F>
          <F label="Supplier"><Value v={n.data.supplier} /></F>
          <F label="Received"><Recorded v={n.data.receivedDate} /></F>
          <F label="Expiry"><Recorded v={n.data.expiryDate} /></F>
          <F label="Stock quantity">{NR}</F>
          <F label="Record availability">{n.data.available ? NR : <Badge>Unavailable</Badge>}</F>
        </dl>
      ) : n.stage === 'batch' ? (
        <BatchRecord n={n} testPrefix={testPrefix} />
      ) : (
        <dl className="grid gap-3 sm:grid-cols-2">
          <F label="Product"><Value v={n.data.product} /></F>
          <F label="Recorded customer"><Value v={n.data.customer} /></F>
          <F label="Recorded ship date"><Recorded v={n.data.shipDate} /></F>
          <F label="Recorded quantity"><Value v={n.data.quantity} /></F>
          <F label="Record availability">{n.data.available ? NR : <Badge>Unavailable</Badge>}</F>
        </dl>
      )}
      <dl className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
        <F label="Safety status"><SafetyBadge safety={n.safety} detail testId={`${testPrefix}-details-safety`} /></F>
        {n.stage !== 'raw' ? <F label="Recorded inputs">{ins.length ? <span className="font-mono">{ins.join(', ')}</span> : <span className="italic text-muted-foreground">No recorded links</span>}</F> : null}
        {n.stage !== 'fin' ? <F label="Recorded outputs">{outs.length ? <span className="font-mono">{outs.join(', ')}</span> : <span className="italic text-muted-foreground">No recorded links</span>}</F> : null}
      </dl>
      {missing ? <WarningList items={[{ code: 'no_finished_goods', message: 'No finished goods lots recorded for this batch.' }]} scope={`downstream of ${n.id}`} /> : null}
      <WarningList items={n.warnings} scope={n.id} />
    </div>
  );
}

function BatchRecord({ n, testPrefix }: { n: Extract<GraphNode, { stage: 'batch' }>; testPrefix: string }) {
  const encoded = encodeURIComponent(n.id);
  const q = useGetProductionBatch(encoded, {
    query: { queryKey: getGetProductionBatchQueryKey(encoded), retry: retryPolicy, staleTime: 0 },
  });
  const denied = useRefreshAccessOnDenied(q.error, q.isError);
  const b = q.data;
  const link = (
    <Link href={`/production/batches/${encoded}`} className={`inline-block rounded-sm text-sm font-semibold text-primary underline underline-offset-4 ${focusRing}`} data-testid={`link-graph-batch-${n.id}`}>
      Open batch page
    </Link>
  );
  const traceFields = (
    <dl className="grid gap-3 sm:grid-cols-2">
      <F label="Product"><Value v={n.data.product} /></F>
      <F label="Line"><Value v={lineLabel(n.data.lineName, n.data.lineId)} /></F>
      <F label="Produced"><Recorded v={n.data.producedAt} /></F>
    </dl>
  );
  if (q.isError) {
    return (
      <div className="space-y-3">
        {traceFields}
        {errorStatus(q.error) === 404 ? (
          <p className="text-sm text-muted-foreground" data-testid={`${testPrefix}-batch-missing`}>Full batch record not available to you.</p>
        ) : (
          <ErrorPanel testId={`${testPrefix}-batch-error`} title={denied ? 'Access refused' : 'Could not load batch record'} err={denied ? undefined : q.error} onRetry={denied ? undefined : () => void q.refetch()}>
            <p>Trace fields are shown above.</p>
          </ErrorPanel>
        )}
        {link}
      </div>
    );
  }
  if (!b) {
    return (
      <div aria-busy="true" className="space-y-2" data-testid={`${testPrefix}-batch-loading`}>
        <p className="sr-only" role="status">Loading batch record</p>
        {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}
      </div>
    );
  }
  const legacy = b.registrationState === 'legacy_unknown';
  return (
    <div className="space-y-4" data-testid={`${testPrefix}-batch-record`}>
      <dl className="grid gap-3 sm:grid-cols-2">
        <F label="Registration state"><RegistrationBadge state={b.registrationState} /></F>
        <F label="Product"><Value v={b.product} /></F>
        <F label="Production line">{lineLabel(b.lineName, b.lineId) ?? <Missing />}{b.lineId !== null && b.lineName ? <span className="ml-1 font-mono text-xs text-muted-foreground">(line {b.lineId})</span> : null}</F>
        <F label="Shift"><Value v={b.shift} /></F>
        <F label="Quantity"><Quantity v={b.quantityKg} /></F>
        <F label="Expiry date"><Recorded v={b.expiryDate} /></F>
        <F label="Produced at">{legacy ? <Recorded v={b.producedAt} /> : <Instant iso={b.producedInstant} tz={b.timezone} />}</F>
        <F label="Entered at">{legacy ? <Recorded v={b.enteredAt} /> : <Instant iso={b.enteredInstant} tz={b.timezone} />}</F>
        {b.missingFields.length ? <F label="Missing fields">{b.missingFields.join(', ')}</F> : null}
      </dl>
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ingredient consumption</p>
        <Usage usage={b.rawMaterialUsage} />
      </div>
      {b.notes && b.notes.trim() ? <F label="Notes"><p className="whitespace-pre-wrap">{b.notes}</p></F> : null}
      {link}
    </div>
  );
}

function Usage({ usage }: { usage?: RawMaterialUsage[] }) {
  const seen = new Set<string>();
  const rows = (usage ?? []).filter((u) => (seen.has(u.lotId) ? false : (seen.add(u.lotId), true)));
  if (!rows.length) return <p className="text-sm">{NR}</p>;
  return (
    <table className="mt-1 w-full text-sm">
      <thead>
        <tr className="border-b border-border text-left text-muted-foreground">
          <th scope="col" className="py-1.5 pr-3 font-semibold">Lot</th>
          <th scope="col" className="py-1.5 pr-3 font-semibold">Ingredient</th>
          <th scope="col" className="py-1.5 text-right font-semibold">Consumed</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {rows.map((u) => (
          <tr key={u.lotId}>
            <td className="break-all py-1.5 pr-3 font-mono font-semibold">{u.lotId}</td>
            <td className="py-1.5 pr-3">{u.ingredientName ?? <Missing />}</td>
            <td className="py-1.5 text-right font-mono tabular-nums">{u.consumedKg ? `${u.consumedKg} kg` : NR}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
