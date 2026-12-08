-- Module 6b: the next planned visit for the portal's proof-of-service list.
--
-- The portal login may read only COMPLETED visits (the visits policy of 20261205120000_jobs), and that stays:
-- opening the policy would also open the work lists of planned visits through the child-table policies.
-- This function gives the portal, for the properties it asks about, the earliest planned or started visit
-- date within 28 days of from_date, and nothing else: no visit id, team, time, work or status.
-- The caller narrows property_ids to the signed-in person's scope first. At most 500 ids of a one-dimensional array are looked at; any other array gives no rows.
CREATE FUNCTION "portal_next_visits"("property_ids" uuid[], "from_date" date)
RETURNS TABLE ("property_id" uuid, "next_date" date)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT v."propertyId", min(v."date")
    FROM public."visits" v
   WHERE v."propertyId" = ANY ("property_ids"[1:500])
     AND array_ndims("property_ids") = 1
     AND v."status" IN ('PLANNED', 'IN_PROGRESS')
     AND v."date" >= "from_date"
     AND v."date" < "from_date" + 28
   GROUP BY v."propertyId"
$$;

-- New functions are executable by PUBLIC by default, and Supabase also grants them to its API roles.
REVOKE ALL ON FUNCTION "portal_next_visits"(uuid[], date) FROM PUBLIC;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION "portal_next_visits"(uuid[], date) FROM %I', r);
    END IF;
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION "portal_next_visits"(uuid[], date) TO "ace_portal";
