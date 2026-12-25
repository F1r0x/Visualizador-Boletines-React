// Nodo Code "Filas Supabase", justo después del parser de BSH-Email.
// No actualiza piezas ya guardadas: el HTTP de después usa ignore-duplicates.

const src = $json
const factura = src.factura || {}
const lineas = Array.isArray(src.lineas) ? src.lineas : []
const now = new Date().toISOString()

if (src.error) throw new Error(src.error)
if (!factura.numero) throw new Error('Factura sin número, no se guarda')

const rows = lineas.filter((lin) => lin && lin.material).map((lin) => {
  const pos = lin.pos != null ? String(lin.pos) : ''
  const material = String(lin.material)
  const item_key = `${factura.numero}|${pos}|${material}`
  const local_id = `mail-${factura.numero}-${pos}-${material}`
  const recambio = {
    id: local_id,
    key: item_key,
    origen: 'email',
    factura: factura.numero,
    fecha_factura: factura.fecha || null,
    albaran: factura.albaran || null,
    pos: lin.pos ?? null,
    cantidad: lin.cantidad ?? 1,
    material,
    descripcion: lin.descripcion || null,
    peso_kg: lin.peso_kg ?? null,
    precio_unidad: lin.precio_unidad ?? null,
    valor_bruto: lin.valor_bruto ?? null,
    descuento_pct: lin.descuento_pct ?? null,
    descuento_importe: lin.descuento_importe ?? null,
    valor_neto: lin.valor_neto ?? null,
    pedido_bsh: lin.pedido_bsh || null,
    fecha_pedido: lin.fecha_pedido || null,
    pedido_cliente: lin.pedido_cliente || null,
    servicio: lin.servicio || null,
    aviso: lin.aviso || null,
    pedido_sufijo: lin.pedido_sufijo || null,
    estado: 'pedido',
    utilizado_en_aviso: lin.aviso || null,
    notas: '',
    historial_estados: [{ estado: 'pedido', en: now, origen: 'email' }],
    creado: now,
    actualizado: now,
  }
  return {
    local_id,
    item_key,
    factura: recambio.factura,
    fecha_factura: recambio.fecha_factura,
    albaran: recambio.albaran,
    pos: recambio.pos != null ? Number(recambio.pos) : null,
    cantidad: Number(recambio.cantidad) > 0 ? Number(recambio.cantidad) : 1,
    material,
    descripcion: recambio.descripcion,
    peso_kg: recambio.peso_kg,
    precio_unidad: recambio.precio_unidad,
    valor_bruto: recambio.valor_bruto,
    descuento_pct: recambio.descuento_pct,
    descuento_importe: recambio.descuento_importe,
    valor_neto: recambio.valor_neto,
    pedido_bsh: recambio.pedido_bsh,
    fecha_pedido: recambio.fecha_pedido,
    pedido_cliente: recambio.pedido_cliente,
    servicio: recambio.servicio,
    aviso: recambio.aviso,
    pedido_sufijo: recambio.pedido_sufijo,
    estado: 'pedido',
    utilizado_en_aviso: recambio.utilizado_en_aviso,
    notas: '',
    historial_estados: recambio.historial_estados,
    payload: recambio,
    updated_at: now,
  }
})

if (!rows.length) return []
return [{ json: { factura: factura.numero, total: rows.length, rows } }]
