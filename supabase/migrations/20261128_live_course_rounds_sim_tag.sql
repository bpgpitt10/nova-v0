-- Which sim a round was played on (28 Nov 2026, Muni Golf experiment). Additive: every existing
-- and future GSPro round reads 'gspro' by default; nothing GSPro writes changes. Applied 28 Nov.
alter table public.live_course_rounds add column if not exists sim text not null default 'gspro';
-- The sim's own round id when it isn't a number (Muni uses UUIDs; gspro_round_id holds a derived number).
alter table public.live_course_rounds add column if not exists source_round_id text;
comment on column public.live_course_rounds.sim is 'gspro | muni | other: the sim the round was played on.';
comment on column public.live_course_rounds.source_round_id is 'The sim''s own round id when not numeric (Muni round UUID).';
