// Global directed evidence, independent of the visible graph/search/line scope.
// Only classifications escape this calculation, never restricted source identities.
export const safetyCtes = `
, raw_safety AS (
 SELECT raw_lot_id AS id,
 CASE WHEN bool_or(status='compromised') THEN 'compromised' ELSE 'impacted' END AS status
 FROM quality_incidents WHERE target_type='raw_lot' GROUP BY raw_lot_id
), batch_safety AS (
 SELECT b.batch_id AS id,
 CASE WHEN EXISTS(SELECT 1 FROM quality_incidents q WHERE q.batch_id=b.batch_id AND q.status='compromised')
 THEN 'compromised' WHEN EXISTS(SELECT 1 FROM quality_incidents q WHERE q.batch_id=b.batch_id)
 OR EXISTS(SELECT 1 FROM ingredient_links i JOIN raw_safety r ON r.id=i.ingredient_lot_id WHERE i.batch_id=b.batch_id)
 THEN 'impacted' ELSE 'unknown' END AS status,
 EXISTS(SELECT 1 FROM quality_incidents q WHERE q.batch_id=b.batch_id) AS direct,
 EXISTS(SELECT 1 FROM ingredient_links i JOIN raw_safety r ON r.id=i.ingredient_lot_id WHERE i.batch_id=b.batch_id) AS downstream
 FROM batch_records b
), finished_safety AS (
 SELECT DISTINCT l.finished_lot_id AS id FROM finished_lot_batches l
 JOIN batch_safety b ON b.id=l.batch_id WHERE b.status<>'unknown'
)`;

export function rawSafetySql(id: string) {
  return `jsonb_build_object('status',COALESCE((SELECT status FROM raw_safety WHERE id=${id}),'unknown'),
    'direct',EXISTS(SELECT 1 FROM raw_safety WHERE id=${id}),'downstream',false)`;
}
export function batchSafetySql(id: string) {
  return `(SELECT jsonb_build_object('status',status,'direct',direct,'downstream',downstream) FROM batch_safety WHERE id=${id})`;
}
export function finishedSafetySql(id: string) {
  return `jsonb_build_object('status',CASE WHEN EXISTS(SELECT 1 FROM finished_safety WHERE id=${id}) THEN 'impacted' ELSE 'unknown' END,
    'direct',false,'downstream',EXISTS(SELECT 1 FROM finished_safety WHERE id=${id}))`;
}
