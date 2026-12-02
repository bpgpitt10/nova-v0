-- A link from a GSPro course to a loaded course applies to every player, so one
-- player must not be able to repoint or remove a link another player made
-- (2 Dec 2026: links are now also made automatically when GSPro's course file
-- fits the map, and by the "Is this FarmLinks?" question in Live Caddie).
-- Reading and adding are unchanged. Changing or removing: the player who made
-- the link, or an admin.

drop policy if exists "looper users change gspro links" on public.course_gspro_links;
drop policy if exists "looper users remove gspro links" on public.course_gspro_links;

create policy "linker or admin changes gspro links"
  on public.course_gspro_links for update to authenticated
  using (private.is_allowed_user() and (linked_by = auth.uid() or private.is_admin_user()))
  with check (private.is_allowed_user() and (linked_by = auth.uid() or private.is_admin_user()));

create policy "linker or admin removes gspro links"
  on public.course_gspro_links for delete to authenticated
  using (private.is_allowed_user() and (linked_by = auth.uid() or private.is_admin_user()));
