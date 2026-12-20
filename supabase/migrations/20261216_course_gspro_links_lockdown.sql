-- A link from a GSPro course to a loaded course (Load page, "Already loaded under another
-- name?") applies to every player, so one player must not be able to repoint or remove a link
-- another player made. Until now any allowed player could. Reading and adding are unchanged.
-- Changing or removing: the player who made the link, or an admin. The nightly matching
-- (tools/course_model/crosswalk_from_libraries.py) writes with the service key and is not
-- affected. From #298 (closed 15 Dec), redone on today's code.

drop policy if exists "looper users change gspro links" on public.course_gspro_links;
drop policy if exists "looper users remove gspro links" on public.course_gspro_links;

create policy "linker or admin changes gspro links"
  on public.course_gspro_links for update to authenticated
  using (private.is_allowed_user() and (linked_by = auth.uid() or private.is_admin_user()))
  with check (private.is_allowed_user() and (linked_by = auth.uid() or private.is_admin_user()));

create policy "linker or admin removes gspro links"
  on public.course_gspro_links for delete to authenticated
  using (private.is_allowed_user() and (linked_by = auth.uid() or private.is_admin_user()));
