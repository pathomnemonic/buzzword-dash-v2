-- ================================================================
-- Ranked weekly trophy leaderboard: net trophies earned this week.
-- Derives from ranked_matches and ranked_reports settled in the given ISO week.
-- Safe to run again.
--
-- Run AFTER database/schema.sql (it uses ranked_matches, ranked_reports, player_trophies, player_profiles).
-- ================================================================

-- Net trophies earned by each player in a given ISO week, from settled matches.
-- p_week: an ISO week string like '2026-W51'. p_limit: max rows (capped at 100).
CREATE OR REPLACE FUNCTION ranked_weekly_top(p_week text DEFAULT NULL, p_limit integer DEFAULT 50)
RETURNS TABLE (user_id uuid, player_name text, trophies integer, net_trophies bigint, wins bigint, losses bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  week_start timestamptz;
  week_end timestamptz;
  week_key text := coalesce(p_week, to_char(now(), 'IYYY-"W"IW'));
  year_part integer;
  week_part integer;
BEGIN
  -- Parse the ISO week key into a date range
  year_part := substring(week_key from 1 for 4)::integer;
  week_part := substring(week_key from 7)::integer;
  week_start := make_date(year_part, 1, 4)
    - ((extract(isodow FROM make_date(year_part, 1, 4))::integer - 1) || ' days')::interval
    + ((week_part - 1) * 7 || ' days')::interval;
  week_end := week_start + interval '7 days';

  RETURN QUERY
  WITH settled AS (
    SELECT
      m.host_id, m.guest_id,
      coalesce(m.host_delta, 0) AS host_delta,
      coalesce(m.guest_delta, 0) AS guest_delta,
      m.winner_id
    FROM ranked_matches m
    WHERE m.settled
      AND m.created_at >= week_start
      AND m.created_at < week_end
  ),
  per_player AS (
    SELECT host_id AS uid, host_delta AS delta,
      CASE WHEN winner_id = host_id THEN 1 ELSE 0 END AS w,
      CASE WHEN winner_id IS NOT NULL AND winner_id <> host_id THEN 1 ELSE 0 END AS l
    FROM settled
    UNION ALL
    SELECT guest_id AS uid, guest_delta AS delta,
      CASE WHEN winner_id = guest_id THEN 1 ELSE 0 END AS w,
      CASE WHEN winner_id IS NOT NULL AND winner_id <> guest_id THEN 1 ELSE 0 END AS l
    FROM settled
  ),
  agg AS (
    SELECT uid, sum(delta) AS net, sum(w) AS wins, sum(l) AS losses
    FROM per_player
    GROUP BY uid
  )
  SELECT a.uid, coalesce(p.player_name, 'Anonymous'), coalesce(t.trophies, 0), a.net, a.wins, a.losses
  FROM agg a
  LEFT JOIN player_profiles p ON p.user_id = a.uid AND coalesce(p.visible, true)
  LEFT JOIN player_trophies t ON t.user_id = a.uid
  WHERE coalesce(p.visible, true)
  ORDER BY a.net DESC, a.wins DESC
  LIMIT least(greatest(p_limit, 1), 100);
END;
$$;

REVOKE ALL ON FUNCTION ranked_weekly_top(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ranked_weekly_top(text, integer) TO authenticated;
