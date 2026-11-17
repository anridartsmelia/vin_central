-- public/0002_lot_time_functions.sql (P1.2)
-- The lot tables keep the auction date as the TEXT the auction house printed. Typed columns (sale_at and friends) wait for P6.1
-- (plan section 5); until then the views read the text through these two pure functions. They never raise: text they do not
-- understand gives NULL, which the views report as "auction time unknown", never as "open".
--
--   public.copart_sale_at(text)                  '07/21/2026 06:00 pm GMT+4'  (MM/DD/YYYY, 12 hour clock, GMT offset in hours)
--   public.iaai_auction_at(text, timestamp)      'Tue Jul 21, 10:30am CDT'    (no year: it is the year in which the printed weekday is
--                                                 right AND the date lies between 45 days before and 200 days after the reference
--                                                 timestamp (the lot's imported_at). A date repeats at most once in that window, so
--                                                 the answer is unique; a wrong weekday or an implausible date gives NULL, never a guess)
-- IAAI zones understood: EST EDT CST CDT MST MDT PST PDT. Any other abbreviation gives NULL.
-- Both are IMMUTABLE, pin their search_path, and are executable by vin_core, vin_models and vin_batch, not by PUBLIC. A view reads its
-- TABLES with the privileges of the view owner, but runs the FUNCTIONS in it with the privileges of the caller, so the roles that read
-- public.v_lots need EXECUTE (found by the P1.2 acceptance test: without it vin_models got 42501 on the view).
CREATE OR REPLACE FUNCTION public.copart_sale_at(txt text) RETURNS timestamptz
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  m   text[];
  h12 integer;
  h   integer;
  off integer;
BEGIN
  IF txt IS NULL THEN RETURN NULL; END IF;
  m := regexp_match(btrim(txt), '^(\d{1,2})/(\d{1,2})/(\d{4}) (\d{1,2}):(\d{2}) ?([ap]m) GMT([+-])(\d{1,2})(?::?(\d{2}))?$', 'i');
  IF m IS NULL THEN RETURN NULL; END IF;
  h12 := m[4]::integer;
  IF h12 < 1 OR h12 > 12 THEN RETURN NULL; END IF;
  h := (h12 % 12) + CASE WHEN lower(m[6]) = 'pm' THEN 12 ELSE 0 END;
  off := (CASE WHEN m[7] = '-' THEN -1 ELSE 1 END) * (m[8]::integer * 60 + COALESCE(m[9]::integer, 0));
  RETURN (make_timestamp(m[3]::integer, m[1]::integer, m[2]::integer, h, m[5]::integer, 0) AT TIME ZONE 'UTC') - make_interval(mins => off);
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION public.iaai_auction_at(txt text, ref timestamp) RETURNS timestamptz
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  m    text[];
  mon  integer;
  dow  integer;
  h12  integer;
  h    integer;
  off  integer;
  y0   integer;
  y    integer;
  d    date;
BEGIN
  IF txt IS NULL OR ref IS NULL THEN RETURN NULL; END IF;
  m := regexp_match(btrim(txt), '^([A-Za-z]{3}) ([A-Za-z]{3}) (\d{1,2}), (\d{1,2}):(\d{2}) ?([ap]m) ([A-Za-z]{2,4})$', 'i');
  IF m IS NULL THEN RETURN NULL; END IF;
  dow := array_position(ARRAY['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], lower(m[1])) - 1;
  mon := array_position(ARRAY['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], lower(m[2]));
  off := CASE upper(m[7])
           WHEN 'EST' THEN -5 WHEN 'EDT' THEN -4 WHEN 'CST' THEN -6 WHEN 'CDT' THEN -5
           WHEN 'MST' THEN -7 WHEN 'MDT' THEN -6 WHEN 'PST' THEN -8 WHEN 'PDT' THEN -7
         END;
  IF dow IS NULL OR mon IS NULL OR off IS NULL THEN RETURN NULL; END IF;
  h12 := m[4]::integer;
  IF h12 < 1 OR h12 > 12 THEN RETURN NULL; END IF;
  h := (h12 % 12) + CASE WHEN lower(m[6]) = 'pm' THEN 12 ELSE 0 END;
  y0 := extract(year FROM ref)::integer;
  FOR y IN y0 - 1 .. y0 + 1 LOOP
    BEGIN
      d := make_date(y, mon, m[3]::integer);
    EXCEPTION WHEN OTHERS THEN
      CONTINUE;  -- 29 February in a year that has none
    END;
    IF extract(dow FROM d)::integer = dow AND d BETWEEN ref::date - 45 AND ref::date + 200 THEN
      RETURN (make_timestamp(y, mon, m[3]::integer, h, m[5]::integer, 0) AT TIME ZONE 'UTC') - make_interval(hours => off);
    END IF;
  END LOOP;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public.copart_sale_at(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.iaai_auction_at(text, timestamp) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.copart_sale_at(text) TO vin_models, vin_batch;
GRANT EXECUTE ON FUNCTION public.iaai_auction_at(text, timestamp) TO vin_models, vin_batch;
COMMENT ON FUNCTION public.copart_sale_at(text) IS 'Copart sale_date text (MM/DD/YYYY hh:mm am/pm GMT+n) to timestamptz; NULL when not understood. Pure. P1.2.';
COMMENT ON FUNCTION public.iaai_auction_at(text, timestamp) IS 'IAAI auction_date text (Ddd Mon D, h:mmam ZZZ, no year) to timestamptz; the year is the one whose weekday matches and whose date lies from 45 days before to 200 days after ref (imported_at); NULL when not understood. Pure. P1.2.';
