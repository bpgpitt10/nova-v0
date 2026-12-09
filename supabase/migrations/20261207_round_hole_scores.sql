-- Scores GSPro itself gave holes, by hole number. Today only conceded holes: GSPro writes the score it
-- awards (the player's concede setting) to its log, and Live Caddie saves it here so the round can count
-- as a full one. Applied to production 7 Dec 2026.
alter table public.live_course_rounds add column if not exists hole_scores jsonb;
comment on column public.live_course_rounds.hole_scores is 'Scores GSPro itself gave holes, by hole number: today only conceded holes, read from GSPro''s log by Live Caddie. {"3": {"score": 7, "conceded": true, "source": "gspro-log", "seenAt": "..."}}';
