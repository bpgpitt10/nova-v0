-- Club rack camera: what the shot said about a call (25 Dec 2026).
-- After a swing, Looper compares the ball's speed, launch and spin with the club the camera called.
-- "agrees" labels the call as right with nobody tapping; "differs" flags it. Kept with the call so
-- sent sessions come with their own answers.
--   { "verdict": "agrees" | "differs", "club": "7i", "likely": "7i", "chance": 0.82 }
alter table public.club_rack_events add column if not exists shot jsonb;
