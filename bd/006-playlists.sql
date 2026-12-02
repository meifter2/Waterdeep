-- DFY · 006: playlists.
-- 1) Nueva categoría «playlist» (octava): se amplía la lista de categorías permitidas en tarjetas y carpetas de Main.
--    Solo se AMPLÍA la regla (lo que ya era válido lo sigue siendo); no se toca ninguna fila.
-- 2) Preferencias de reproducción de cada playlist (cómo empezar, cómo continuar, repetir), una fila por pista.
--    Pensado para Spotify primero y, más adelante, para listas de YouTube o propias.
--
-- SEGURA E IDEMPOTENTE: se puede ejecutar varias veces. No borra ni modifica tarjetas, pistas, sonidos, sesiones,
-- carpetas ni sus relaciones. Requiere 002 (y es independiente de 004/005, aunque amplía la regla de 005 si existe).
-- Uso: Supabase › SQL Editor › New query › pegar todo › Run.

begin;

-- ───────────── 1) Categoría «playlist» ─────────────
-- Se sustituye la regla de categorías por otra que incluye «playlist». Se buscan por definición (no por nombre) las
-- reglas actuales sobre la columna `tipo`, para que funcione sea cual sea el nombre que les dio Postgres.
do $$
declare
  r record;
  lista constant text := '(''opening'', ''ending'', ''personaje'', ''lugar'', ''momento'', ''ambiente'', ''efecto'', ''playlist'')';
begin
  for r in
    select c.conrelid::regclass as tabla, c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname in ('elementos', 'carpetas')
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ~ '\mtipo\M'
      and pg_get_constraintdef(c.oid) ~ 'opening'
      and pg_get_constraintdef(c.oid) !~ 'playlist'
  loop
    execute format('alter table %s drop constraint %I', r.tabla, r.conname);
  end loop;
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.elementos'::regclass and conname = 'elementos_tipo_check'
  ) then
    execute 'alter table public.elementos add constraint elementos_tipo_check check (tipo in ' || lista || ')';
  end if;
  if to_regclass('public.carpetas') is not null and not exists (
    select 1 from pg_constraint where conrelid = 'public.carpetas'::regclass and conname = 'carpetas_tipo_check'
  ) then
    execute 'alter table public.carpetas add constraint carpetas_tipo_check check (tipo in ' || lista || ')';
  end if;
end;
$$;

-- ───────────── 2) Preferencias de cada playlist ─────────────
-- Para enlazar con la pista y su dueño a la vez (misma garantía que el resto de relaciones), las pistas necesitan una
-- clave única (id, user_id). `id` ya es única, así que esta clave no puede fallar ni cambia nada de lo guardado.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.pistas'::regclass and conname = 'pistas_id_user_id_key'
  ) then
    alter table public.pistas add constraint pistas_id_user_id_key unique (id, user_id);
  end if;
end;
$$;

create table if not exists public.opciones_playlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  pista_id uuid not null,
  -- Cómo empezar: primera canción, una concreta (por enlace de canción o por posición) o una al azar.
  inicio text not null default 'primera' check (inicio in ('primera', 'concreta', 'aleatoria')),
  inicio_uri text check (inicio_uri is null or inicio_uri ~ '^spotify:(track|episode):[A-Za-z0-9]{22}$'),
  inicio_posicion integer check (inicio_posicion is null or inicio_posicion between 0 and 9999),
  inicio_nombre text not null default '' check (char_length(inicio_nombre) <= 200),
  -- Cómo continuar: en el orden de la lista o con aleatorio (shuffle).
  continuar text not null default 'secuencial' check (continuar in ('secuencial', 'aleatorio')),
  -- Repetir TODA la lista al terminar (no una canción).
  repetir boolean not null default true,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now(),
  unique (pista_id),
  check (inicio <> 'concreta' or inicio_uri is not null or inicio_posicion is not null),
  foreign key (pista_id, user_id) references public.pistas (id, user_id) on delete cascade
);
create index if not exists opciones_playlist_pista_idx on public.opciones_playlist (pista_id, user_id);
create index if not exists opciones_playlist_user_id_idx on public.opciones_playlist (user_id);

alter table public.opciones_playlist enable row level security;
revoke all on public.opciones_playlist from anon;
grant select, insert, update, delete on public.opciones_playlist to authenticated;

drop policy if exists "opciones_playlist: ver las mías" on public.opciones_playlist;
create policy "opciones_playlist: ver las mías" on public.opciones_playlist for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "opciones_playlist: crear las mías" on public.opciones_playlist;
create policy "opciones_playlist: crear las mías" on public.opciones_playlist for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "opciones_playlist: editar las mías" on public.opciones_playlist;
create policy "opciones_playlist: editar las mías" on public.opciones_playlist for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "opciones_playlist: borrar las mías" on public.opciones_playlist;
create policy "opciones_playlist: borrar las mías" on public.opciones_playlist for delete to authenticated
  using ((select auth.uid()) = user_id);

drop trigger if exists opciones_playlist_actualizado on public.opciones_playlist;
create trigger opciones_playlist_actualizado before update on public.opciones_playlist
  for each row execute function private.tocar_actualizado();

commit;
