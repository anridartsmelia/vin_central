-- P0.1 table manifest: one line per user table, tab separated:
--   schema.table <TAB> exact row count <TAB> md5 of every row's text (ordered) <TAB> md5 of the id column (or -)
-- Used by pg-backup.sh (inside the exported snapshot, so it matches the dump exactly) and by restore-test.sh (restored
-- cluster and live). Read-only. The caller sets tuples-only, unaligned output, tab separator and the session settings
-- (TimeZone UTC, DateStyle ISO) so row text is identical on both sides. No value is printed, only counts and hashes.
SELECT n.nspname || '.' || c.relname AS tbl,
       (xpath('/row/n/text()', query_to_xml(
          format('SELECT count(*) AS n FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text AS n,
       (xpath('/row/h/text()', query_to_xml(
          format('SELECT coalesce(md5(string_agg(t::text, E''\n'' ORDER BY t::text)), ''-'') AS h FROM %I.%I t',
                 n.nspname, c.relname), false, true, '')))[1]::text AS rowhash,
       CASE WHEN EXISTS (SELECT 1 FROM pg_attribute a
                          WHERE a.attrelid = c.oid AND a.attname = 'id' AND NOT a.attisdropped AND a.attnum > 0)
            THEN (xpath('/row/h/text()', query_to_xml(
                   format('SELECT coalesce(md5(string_agg(id::text, '','' ORDER BY id::text)), ''-'') AS h FROM %I.%I',
                          n.nspname, c.relname), false, true, '')))[1]::text
            ELSE '-' END AS idhash
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE c.relkind IN ('r', 'p')
   AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
 ORDER BY 1;
