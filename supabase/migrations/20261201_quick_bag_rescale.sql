-- The player's answer to "adjust the rest of your starting bag to your range numbers?"
-- ({ choice: 'adjust' | 'leave', clubs: [...], at }). Null: not asked yet.
alter table public.quick_bags add column if not exists bag_rescale jsonb;
