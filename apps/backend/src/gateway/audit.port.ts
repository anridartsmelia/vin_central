/**
 * The seam to the audit writer (ops.audit_log). The gateway knows WHICH reads must be audited (route-policy.json: `audit: vin`
 * with `audit_param`, `dealer`, `admin_write`) and WHAT happened (who, which route, which VIN, the status, where the answer came
 * from); the writer belongs to another package. the module provides this token (any provider, global or exported to GatewayModule):
 *
 *     { provide: GATEWAY_AUDIT_SINK, useExisting: AuditService }      // AuditService implements GatewayAuditSink
 *
 * With no provider the gateway logs the event at debug level and carries on: a missing writer must never turn a price lookup into an
 * error. The sink is called AFTER the answer has been sent, must not throw (the gateway catches anyway), and must not block.
 * The VIN is passed here and only here: it is never written to the gateway's own request log.
 */
export const GATEWAY_AUDIT_SINK = 'GATEWAY_AUDIT_SINK';

export interface GatewayAuditEvent {
  /** The request id (equals X-Request-Id and the assertion's rid). */
  rid: string;
  userId: number;
  email: string;
  role: string;
  /** route-policy.json id, for example "lab.vinprice". */
  routeId: string;
  kind: 'vin' | 'dealer' | 'admin_write';
  /** The audited VIN (upper case), when the route has one. */
  vin?: string;
  method: string;
  /** The status the browser received. */
  status: number;
  /** computed | cache | precomputed | legacy_upstream | stale | none */
  servedFrom: string;
  ms: number;
}

export interface GatewayAuditSink {
  record(event: GatewayAuditEvent): void | Promise<void>;
}
