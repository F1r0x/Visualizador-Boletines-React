-- Registro de facturas de abono (devolución) ya procesadas.
-- Ejecutar en Supabase → SQL Editor.

create table if not exists public.abonos (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  fecha text,
  importe numeric default 0,
  num_piezas integer default 0,
  pagadas integer default 0,
  piezas jsonb not null default '[]'::jsonb,
  origen text default 'email',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists abonos_updated_idx on public.abonos (updated_at desc);

alter table public.abonos enable row level security;

drop policy if exists "abonos_all" on public.abonos;
create policy "abonos_all" on public.abonos
  for all
  using (true)
  with check (true);
