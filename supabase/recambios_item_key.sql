-- Una sola fila por factura + posición + material.
-- Sin esto, el correo no puede insertar "solo si no existe".
-- Si el create unique index falla, hay duplicados: no borres nada y avisa.

create unique index if not exists recambios_item_key_unique
  on public.recambios (item_key);
