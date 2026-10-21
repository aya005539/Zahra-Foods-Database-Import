/**
 * Read-only evidence graph. Quantities are PostgreSQL numerics until the final
 * projection. No status filter is applied to sums: ALL allocations count.
 * Evidence objects intentionally exclude mutable display IDs and execution state.
 */
export const allocationGraph = `
WITH RECURSIVE batch_aliases AS (
 SELECT g.request_key,g.batch_id,g.approved_instant FROM batch_registrations g
 UNION
 SELECT aliases.request_key,a.before_values->>'batchId',aliases.approved_instant
 FROM batch_aliases aliases JOIN audit_logs a
   ON a.entity_type='batch' AND a.action='correct' AND a.after_values->>'batchId'=aliases.batch_id
   AND a.after_values->>'approvedInstant'=to_char(aliases.approved_instant AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
   AND a.before_values->>'approvedInstant'=a.after_values->>'approvedInstant'
 WHERE a.before_values->>'batchId' IS NOT NULL
), batches AS (
 SELECT b.batch_id AS id, g.request_key::text AS batch_key, b.product_name AS product,
   b.line_id, to_char(g.produced_instant AT TIME ZONE 'Asia/Gaza','YYYY-MM-DD') AS date,
   b.produced_qty_kg AS limit_qty,
   (SELECT COALESCE(sum(x.allocated_qty_kg),0) FROM reservation_batches x WHERE x.batch_id=b.batch_id) AS allocated,
   jsonb_build_object('batchKey',g.request_key,'product',b.product_name,'lineId',b.line_id,
     'date',to_char(g.produced_instant AT TIME ZONE 'Asia/Gaza','YYYY-MM-DD'),
     'approvedBy',g.approved_by,'approvedAt',to_char(g.approved_instant AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
     'approvalMethod',g.approval_method) AS evidence,
   CASE
    WHEN g.batch_id IS NULL THEN 'Historical batch: application registration and approval are not verified.'
    WHEN g.state <> 'approved' OR cardinality(g.missing_fields)<>0 OR g.approved_by IS NULL
      OR g.approved_instant IS NULL OR g.approval_method IS NULL OR g.approval_method NOT IN ('manual','automatic')
      OR NOT EXISTS(SELECT 1 FROM app_users u WHERE u.user_id=g.approved_by)
      OR (g.approval_method='automatic' AND (g.approved_by<>g.created_by OR g.submitted_instant IS NULL OR g.approved_instant<>g.submitted_instant))
      THEN 'Batch requires recorded application approval.'
    WHEN (SELECT count(*) FROM audit_logs a
      WHERE a.entity_type='batch' AND a.actor_kind='user' AND a.actor_id=g.approved_by
        AND (
          (g.approval_method='automatic' AND a.action='auto_approve'
            AND a.after_values->>'request_key'=g.request_key::text
            AND a.after_values->>'approved_by'=g.approved_by::text
            AND a.after_values->>'approved_instant'=to_char(g.approved_instant AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
          OR (g.approval_method='manual' AND a.action='approve'
            AND a.after_values->>'approvedInstant'=to_char(g.approved_instant AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
            AND a.after_values->>'approvalMethod'='manual'
            AND EXISTS(SELECT 1 FROM batch_aliases aliases WHERE aliases.request_key=g.request_key
              AND aliases.batch_id=a.after_values->>'batchId'))
        ))<>1 THEN 'Batch approval audit evidence is missing or ambiguous.'
    WHEN g.timezone IS DISTINCT FROM 'Asia/Gaza' OR g.produced_instant IS NULL OR NOT isfinite(g.produced_instant)
      OR b.produced_at IS DISTINCT FROM (g.produced_instant AT TIME ZONE 'Asia/Gaza')
      THEN 'Production time evidence is missing or inconsistent; entry time and shift boundaries cannot substitute.'
    WHEN b.product_name IS NULL OR btrim(b.product_name)='' OR b.line_id IS NULL
      OR NOT EXISTS(SELECT 1 FROM production_lines l WHERE l.line_id=b.line_id)
      THEN 'Product or production line is not recorded.'
    WHEN b.produced_qty_kg IS NULL OR b.produced_qty_kg::text IN ('NaN','Infinity','-Infinity') OR b.produced_qty_kg<=0
      THEN 'Batch output is unknown or invalid.'
    ELSE NULL END AS reason
 FROM batch_records b LEFT JOIN batch_registrations g ON g.batch_id=b.batch_id
), reservations AS (
 SELECT r.reservation_id::text AS id, NULL::text AS batch_key, o.requested_product AS product,
   s.line_id,to_char(s.schedule_date,'YYYY-MM-DD') AS date,r.reserved_qty_kg AS limit_qty,
   (SELECT COALESCE(sum(x.allocated_qty_kg),0) FROM reservation_batches x WHERE x.reservation_id=r.reservation_id) AS allocated,
   jsonb_build_object('reservationId',r.reservation_id,'orderId',r.order_id,'scheduleId',r.schedule_id,
     'product',o.requested_product,'lineId',s.line_id,'date',to_char(s.schedule_date,'YYYY-MM-DD'),
     'reservedQtyKg',r.reserved_qty_kg::text,'createdBy',r.created_by,'approvalAuditId',approval.audit_id) AS evidence,
   CASE
    WHEN o.origin IS DISTINCT FROM 'application' OR o.legacy_order_id IS NOT NULL
      OR r.request_hash !~ '^approved-plan:v1:[0-9a-f]{64}$' OR approval.n<>1
      THEN 'Reservation approval provenance is missing, ambiguous or unsupported.'
    WHEN s.schedule_id IS NULL OR s.schedule_date IS NULL OR NOT isfinite(s.schedule_date)
      OR s.line_id IS NULL OR NOT EXISTS(SELECT 1 FROM production_lines l WHERE l.line_id=s.line_id)
      OR o.requested_product IS NULL OR btrim(o.requested_product)=''
      THEN 'Reservation product, line or date evidence is incomplete.'
    WHEN r.reserved_qty_kg::text IN ('NaN','Infinity','-Infinity') OR r.reserved_qty_kg<=0
      THEN 'Reserved quantity is invalid.'
    WHEN r.status NOT IN ('reserved','in_progress') THEN 'Only reserved or in-progress reservations accept new links.'
    WHEN o.workflow_status NOT IN ('new','reserved','in_production') THEN 'The order is not open for production.'
    ELSE NULL END AS reason
 FROM production_reservations r
 LEFT JOIN orders o ON o.order_id=r.order_id
 LEFT JOIN production_schedule s ON s.schedule_id=r.schedule_id
 LEFT JOIN LATERAL (
   SELECT count(*)::int AS n,min(a.audit_id::text) AS audit_id FROM audit_logs a
   WHERE a.entity_type='reservation' AND a.action='create' AND a.actor_kind='user'
     AND a.entity_key->>'reservationId'=r.reservation_id::text AND a.actor_id=r.created_by
     AND a.after_values->>'orderId'=r.order_id::text
     AND a.after_values->>'scheduleId'=r.schedule_id::text
     AND a.after_values->>'lineId'=s.line_id::text
     AND a.after_values->>'date'=to_char(s.schedule_date,'YYYY-MM-DD')
     AND a.after_values->>'quantityKg'=r.reserved_qty_kg::text
     AND a.after_values->>'status'='reserved'
 ) approval ON true
), links AS (
 SELECT x.*,b.batch_key,b.line_id AS batch_line,r.line_id AS reservation_line,
   (SELECT count(*)=1 FROM audit_logs a
     WHERE a.entity_type='reservation_batch' AND a.action='create' AND a.actor_kind='user'
       AND a.entity_key->>'reservationId'=x.reservation_id::text
       AND a.entity_key->>'batchKey'=b.batch_key AND a.actor_id=x.created_by
       AND a.after_values->>'quantityKg'=x.allocated_qty_kg::text
       AND a.after_values->>'createdAt'=to_char(x.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
       AND a.after_values->'batchEvidence'=b.evidence
       AND a.after_values->'reservationEvidence'=r.evidence
   ) AS verified
 FROM reservation_batches x
 LEFT JOIN batches b ON b.id=x.batch_id
 LEFT JOIN reservations r ON r.id=x.reservation_id::text
), records AS (
 SELECT 'batch'::text AS kind,b.*,
   COALESCE(b.reason,CASE WHEN b.allocated::text IN ('NaN','Infinity','-Infinity') OR b.allocated<0 OR b.allocated>b.limit_qty
       THEN 'Existing allocations exceed or invalidate the recorded output.'
     WHEN EXISTS(SELECT 1 FROM links l WHERE l.batch_id=b.id AND NOT l.verified)
       THEN 'Existing links have unverified or inconsistent evidence; no new allocation is safe.'
     WHEN b.allocated=b.limit_qty THEN 'No unallocated batch output remains.' END) AS blocked
 FROM batches b
 UNION ALL
 SELECT 'reservation'::text AS kind,r.*,
   COALESCE(r.reason,CASE WHEN r.allocated::text IN ('NaN','Infinity','-Infinity') OR r.allocated<0 OR r.allocated>r.limit_qty
       THEN 'Existing allocations exceed or invalidate the reservation limit.'
     WHEN EXISTS(SELECT 1 FROM links l WHERE l.reservation_id::text=r.id AND NOT l.verified)
       THEN 'Existing links have unverified or inconsistent evidence; no new allocation is safe.'
     WHEN r.allocated=r.limit_qty THEN 'No unallocated reservation quantity remains.' END) AS blocked
 FROM reservations r
)`;

export const recordProjection = `id,batch_key AS "batchKey",product,line_id AS "lineId",date,
 limit_qty::text AS "limitKg",allocated::text AS "allocatedKg",
 (limit_qty-allocated)::text AS "remainingKg",blocked AS reason,
 md5(evidence::text || COALESCE(limit_qty::text,'null') || allocated::text || COALESCE(blocked,'')) AS version`;
export const linkProjection = `reservation_id::text AS "reservationId",batch_id AS "batchId",
 allocated_qty_kg::text AS "quantityKg",created_by::text AS "createdBy",
 to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",verified`;
