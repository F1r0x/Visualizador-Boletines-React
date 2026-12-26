-- Piezas habituales (nombre + referencia para copiar)
-- Ejecutar en Supabase → SQL Editor

create table if not exists public.referencias (
  id uuid primary key default gen_random_uuid(),
  local_id text not null unique,
  nombre text not null,
  referencia text not null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists referencias_nombre_idx on public.referencias (nombre);

alter table public.referencias enable row level security;

drop policy if exists "referencias_all" on public.referencias;
create policy "referencias_all" on public.referencias
  for all
  using (true)
  with check (true);
