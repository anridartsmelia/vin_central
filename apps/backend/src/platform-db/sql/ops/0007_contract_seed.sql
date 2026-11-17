-- ops/0007_contract_seed.sql (P1.1)
-- Contract 'ops' version 1 = the ledger, ops.contract, the job queue and its functions, the audit log, service clients,
-- v_jobs and the legacy grants all exist. Written LAST in the ops domain; never lowered.
INSERT INTO ops.contract (name, version, description)
VALUES ('ops', 1, 'job queue (job, job_event, worker_heartbeat, queue_grant, enqueue/claim/heartbeat/complete/fail/cancel/job_status), audit_log, service_client, v_jobs')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;
