-- Tabla devoluciones (bultos / retorno a BSH)
-- Ejecutar en Supabase → SQL Editor

create table if not exists public.devoluciones (
  id uuid primary key default gen_random_uuid(),
  local_id text not null unique,
  estado text not null default 'borrador',
  fecha_efectuada timestamptz,
  notas text default '',
  num_bultos integer default 0,
  num_piezas integer default 0,
  valor_total numeric default 0,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists devoluciones_estado_idx on public.devoluciones (estado);
create index if not exists devoluciones_updated_idx on public.devoluciones (updated_at desc);

alter table public.devoluciones enable row level security;

drop policy if exists "devoluciones_all" on public.devoluciones;
create policy "devoluciones_all" on public.devoluciones
  for all
  using (true)
  with check (true);
