create table public.municipalities (
  id integer primary key,
  name text not null,
  state text not null,
  center_lat double precision,
  center_lng double precision
);
alter table public.municipalities enable row level security;
create policy read_municipalities on public.municipalities for select to anon, authenticated using (true);
grant select on public.municipalities to anon, authenticated;
