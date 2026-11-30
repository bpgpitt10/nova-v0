-- Which GSPro version a range shot was hit on (GSPro's physics change between versions).
-- Round shots carry it in live_course_shots.raw_metrics.gsproVersion. Null: not known.
alter table public.shots add column if not exists gspro_version text;
