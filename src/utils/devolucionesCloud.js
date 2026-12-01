import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { statsDevolucion } from './devoluciones'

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
    updated_at: d.actualizado || new Date().toISOString(),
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
  if (!supabase) throw new Error('Supabase no configurado')
  const row = devolucionToRow(item)
  if (!row) throw new Error('Devolución sin id')
  const { data, error } = await supabase
    .from('devoluciones')
    .upsert(row, { onConflict: 'local_id' })
    .select()
    .single()
  if (error) throw error
  return rowToDevolucion(data)
}

export async function cloudUpsertDevolucionesBatch(items = []) {
  if (!supabase) throw new Error('Supabase no configurado')
  const rows = (items || []).map(devolucionToRow).filter(Boolean)
  if (!rows.length) return { upserted: 0 }
  const CHUNK = 40
  let upserted = 0
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK)
    const { error } = await supabase.from('devoluciones').upsert(chunk, { onConflict: 'local_id' })
    if (error) throw error
    upserted += chunk.length
  }
  return { upserted }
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
