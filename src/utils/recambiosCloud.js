import { supabase, isSupabaseConfigured } from '../lib/supabase'

export { isSupabaseConfigured }

const ESTADOS_OK = new Set([
  'pedido',
  'recibido',
  'en_furgoneta',
  'utilizado',
  'a_devolver',
  'en_bulto',
  'devuelto',
  'pagado',
  'consulta',
])

function estadoDeFila(row, payload) {
  if (ESTADOS_OK.has(row?.estado)) return row.estado
  if (ESTADOS_OK.has(payload?.estado)) return payload.estado
  return 'pedido'
}

function historialConColumna(payload, estado, en) {
  const historial = Array.isArray(payload?.historial_estados) ? [...payload.historial_estados] : []
  const ultimo = historial[historial.length - 1]
  if (estado && (!ultimo || ultimo.estado !== estado)) {
    historial.push({ estado, en: en || null, origen: 'nube' })
  }
  return historial
}

function marcaTiempo(r) {
  const t = Date.parse(r?.actualizado || r?.creado || '')
  return Number.isFinite(t) ? new Date(t).toISOString() : '1970-01-01T00:00:00.000Z'
}

/** true si esta copia es posterior a la de la nube, o si allí aún no existe. */
export function debeSubir(localIso, remoteIso) {
  if (remoteIso == null) return true
  const local = Date.parse(localIso || '') || 0
  const remote = Date.parse(remoteIso || '') || 0
  return local > remote
}

async function marcasEnNube(ids) {
  const map = new Map()
  const CHUNK = 80
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK)
    const { data, error } = await supabase
      .from('recambios')
      .select('local_id, updated_at')
      .in('local_id', slice)
    if (error) throw error
    for (const row of data || []) map.set(row.local_id, row.updated_at || '')
  }
  return map
}

function recambioToRow(r) {
  if (!r) return null
  const localId = String(r.id || '')
  if (!localId) return null
  return {
    local_id: localId,
    item_key: r.key || null,
    factura: r.factura || null,
    fecha_factura: r.fecha_factura || null,
    albaran: r.albaran || null,
    pos: r.pos != null ? Number(r.pos) : null,
    cantidad: r.cantidad != null ? Number(r.cantidad) : 1,
    material: r.material || null,
    descripcion: r.descripcion || null,
    peso_kg: r.peso_kg != null ? Number(r.peso_kg) : null,
    precio_unidad: r.precio_unidad != null ? Number(r.precio_unidad) : null,
    valor_bruto: r.valor_bruto != null ? Number(r.valor_bruto) : null,
    descuento_pct: r.descuento_pct != null ? Number(r.descuento_pct) : null,
    descuento_importe: r.descuento_importe != null ? Number(r.descuento_importe) : null,
    valor_neto: r.valor_neto != null ? Number(r.valor_neto) : null,
    pedido_bsh: r.pedido_bsh || null,
    fecha_pedido: r.fecha_pedido || null,
    pedido_cliente: r.pedido_cliente || null,
    servicio: r.servicio || null,
    aviso: r.aviso || null,
    pedido_sufijo: r.pedido_sufijo || null,
    estado: r.estado || 'pedido',
    utilizado_en_aviso: r.utilizado_en_aviso || null,
    notas: r.notas || '',
    historial_estados: Array.isArray(r.historial_estados) ? r.historial_estados : [],
    payload: r,
    updated_at: marcaTiempo(r),
  }
}

function rowToRecambio(row) {
  if (!row) return null
  if (row.payload && typeof row.payload === 'object') {
    const estado = estadoDeFila(row, row.payload)
    return {
      ...row.payload,
      id: row.local_id || row.payload.id,
      cloudId: row.id,
      estado,
      historial_estados: historialConColumna(row.payload, estado, row.updated_at || row.payload.actualizado),
      actualizado: row.updated_at || row.payload.actualizado,
      creado: row.created_at || row.payload.creado,
    }
  }
  const estado = estadoDeFila(row, null)
  return {
    id: row.local_id,
    cloudId: row.id,
    key: row.item_key || null,
    factura: row.factura || null,
    fecha_factura: row.fecha_factura || null,
    albaran: row.albaran || null,
    pos: row.pos,
    cantidad: row.cantidad != null ? Number(row.cantidad) : 1,
    material: row.material || '',
    descripcion: row.descripcion || '',
    peso_kg: row.peso_kg,
    precio_unidad: row.precio_unidad,
    valor_bruto: row.valor_bruto,
    descuento_pct: row.descuento_pct,
    descuento_importe: row.descuento_importe,
    valor_neto: row.valor_neto,
    pedido_bsh: row.pedido_bsh || null,
    fecha_pedido: row.fecha_pedido || null,
    pedido_cliente: row.pedido_cliente || null,
    servicio: row.servicio || null,
    aviso: row.aviso || null,
    pedido_sufijo: row.pedido_sufijo || null,
    estado,
    utilizado_en_aviso: row.utilizado_en_aviso || null,
    notas: row.notas || '',
    historial_estados: historialConColumna(
      { historial_estados: row.historial_estados },
      estado,
      row.updated_at,
    ),
    creado: row.created_at,
    actualizado: row.updated_at,
  }
}

export async function cloudUpsertRecambio(item) {
  const res = await cloudUpsertRecambiosBatch(item ? [item] : [])
  if (!res.upserted) return null
  return item
}

export async function cloudUpsertRecambiosBatch(items = []) {
  if (!supabase) throw new Error('Supabase no configurado')
  const rows = (items || []).map(recambioToRow).filter(Boolean)
  if (!rows.length) return { upserted: 0, omitidas: 0 }
  const marcas = await marcasEnNube(rows.map((r) => r.local_id))
  const nuevas = rows.filter((r) => debeSubir(r.updated_at, marcas.has(r.local_id) ? marcas.get(r.local_id) : null))
  const CHUNK = 80
  let upserted = 0
  for (let i = 0; i < nuevas.length; i += CHUNK) {
    const chunk = nuevas.slice(i, i + CHUNK)
    const { error } = await supabase.from('recambios').upsert(chunk, { onConflict: 'local_id' })
    if (error) throw error
    upserted += chunk.length
  }
  return { upserted, omitidas: rows.length - nuevas.length }
}

export async function cloudListRecambios(limit = 2000) {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('recambios')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return (data || []).map(rowToRecambio).filter(Boolean)
}

export async function cloudDeleteRecambio(localId) {
  if (!supabase || !localId) return
  const { error } = await supabase.from('recambios').delete().eq('local_id', localId)
  if (error) throw error
}

export async function cloudDeleteRecambiosByFactura(factura) {
  if (!supabase || !factura) return
  const { error } = await supabase.from('recambios').delete().eq('factura', String(factura))
  if (error) throw error
}

export async function cloudCountRecambios() {
  if (!supabase) return 0
  const { count, error } = await supabase
    .from('recambios')
    .select('*', { count: 'exact', head: true })
  if (error) throw error
  return count || 0
}
