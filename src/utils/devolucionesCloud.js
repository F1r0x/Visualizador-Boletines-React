import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { statsDevolucion } from './devoluciones'
import { debeSubir } from './recambiosCloud'

export { isSupabaseConfigured }

function devolucionToRow(d) {
  if (!d || !d.id) return null
  const st = statsDevolucion(d)
  return {
    local_id: String(d.id),
    estado: d.estado || 'borrador',
    fecha_efectuada: d.fecha_efectuada || null,
    notas: d.notas || '',
    num_bultos: st.bultos || 0,
    num_piezas: st.piezas || 0,
    valor_total: st.valor || 0,
    payload: d,
    updated_at: (() => {
      const t = Date.parse(d.actualizado || d.creado || '')
      return Number.isFinite(t) ? new Date(t).toISOString() : '1970-01-01T00:00:00.000Z'
    })(),
  }
}

function rowToDevolucion(row) {
  if (!row) return null
  if (row.payload && typeof row.payload === 'object') {
    return {
      ...row.payload,
      id: row.local_id || row.payload.id,
      cloudId: row.id,
      actualizado: row.updated_at || row.payload.actualizado,
      creado: row.created_at || row.payload.creado,
      estado: row.estado || row.payload.estado,
    }
  }
  return {
    id: row.local_id,
    cloudId: row.id,
    estado: row.estado || 'borrador',
    fecha_efectuada: row.fecha_efectuada || null,
    notas: row.notas || '',
    bultos: [],
    creado: row.created_at,
    actualizado: row.updated_at,
  }
}

export async function cloudUpsertDevolucion(item) {
  const res = await cloudUpsertDevolucionesBatch(item ? [item] : [])
  if (!res.upserted) return null
  return item
}

export async function cloudUpsertDevolucionesBatch(items = []) {
  if (!supabase) throw new Error('Supabase no configurado')
  const rows = (items || []).map(devolucionToRow).filter(Boolean)
  if (!rows.length) return { upserted: 0, omitidas: 0 }
  const marcas = new Map()
  const CHUNK = 40
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK).map((r) => r.local_id)
    const { data, error } = await supabase
      .from('devoluciones')
      .select('local_id, updated_at')
      .in('local_id', slice)
    if (error) throw error
    for (const row of data || []) marcas.set(row.local_id, row.updated_at || '')
  }
  const nuevas = rows.filter((r) => debeSubir(r.updated_at, marcas.has(r.local_id) ? marcas.get(r.local_id) : null))
  let upserted = 0
  for (let i = 0; i < nuevas.length; i += CHUNK) {
    const chunk = nuevas.slice(i, i + CHUNK)
    const { error } = await supabase.from('devoluciones').upsert(chunk, { onConflict: 'local_id' })
    if (error) throw error
    upserted += chunk.length
  }
  return { upserted, omitidas: rows.length - nuevas.length }
}

export async function cloudListDevoluciones(limit = 500) {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('devoluciones')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return (data || []).map(rowToDevolucion).filter(Boolean)
}

export async function cloudDeleteDevolucion(localId) {
  if (!supabase || !localId) return
  const { error } = await supabase.from('devoluciones').delete().eq('local_id', localId)
  if (error) throw error
}
