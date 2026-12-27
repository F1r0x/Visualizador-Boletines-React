-- Una escritura más vieja no puede devolver atrás una pieza ni una devolución.
-- Si updated_at nuevo no es posterior al que ya hay, se ignora esa fila.
-- Pegar en el SQL editor de Supabase. Se puede volver a ejecutar.

create or replace function public.rechazar_escritura_vieja()
returns trigger
language plpgsql
as $$
begin
  if new.updated_at is null or new.updated_at <= old.updated_at then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists recambios_no_pisar_viejo on public.recambios;
create trigger recambios_no_pisar_viejo
  before update on public.recambios
  for each row
  execute procedure public.rechazar_escritura_vieja();

drop trigger if exists devoluciones_no_pisar_viejo on public.devoluciones;
create trigger devoluciones_no_pisar_viejo
  before update on public.devoluciones
  for each row
  execute procedure public.rechazar_escritura_vieja();
