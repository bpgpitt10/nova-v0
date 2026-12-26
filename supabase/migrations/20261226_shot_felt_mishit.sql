-- The player's own "that was a mishit" on a Practice Range shot (button, or "Looper, mishit"). Beside felt_perfect.
-- Adds two empty columns; no row changes. The table's own row rules (each player's own shots) cover them.
alter table public.shots
  add column if not exists felt_mishit boolean,
  add column if not exists felt_mishit_tagged_at timestamptz;
