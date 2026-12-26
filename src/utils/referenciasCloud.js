import { supabase } from '../lib/supabase'
import { guardarLista, idsVistos, listReferencias, marcarVistas } from './referencias'

function rowToItem(row) {
  if (!row?.local_id) return null
  return {
    id: row.local_id,
    nombre: row.nombre || '',
    referencia: row.referencia || '',
    actualizado: row.updated_at || row.created_at || null,
  }
}

export function mensajeNubeReferencias(error) {
  const m = error?.message || String(error || '')
  if (/PGRST205|schema cache/.test(m)) {
    return 'Falta crear la tabla en Supabase. Ejecuta el SQL de referencias y vuelve a abrir esta sección.'
  }
  return m || 'No se ha podido guardar en la base de datos.'
}

export async function cloudListReferencias() {
  if (!supabase) return []
  const { data, error } = await supabase.from('referencias').select('*').order('nombre')
  if (error) throw error
  return (data || []).map(rowToItem).filter(Boolean)
}

export async function cloudUpsertReferencia(item) {
  if (!supabase) return
  const { error } = await supabase.from('referencias').upsert(
    {
      local_id: item.id,
      nombre: item.nombre,
      referencia: item.referencia,
      updated_at: item.actualizado || new Date().toISOString(),
    },
    { onConflict: 'local_id' },
  )
  if (error) throw error
}

export async function cloudDeleteReferencia(id) {
  if (!supabase) return
  const { error } = await supabase.from('referencias').delete().eq('local_id', id)
  if (error) throw error
}

export async function sincronizarReferencias() {
  const remote = await cloudListReferencias()
  const remoteIds = new Set(remote.map((r) => r.id))
  const seen = new Set(idsVistos())
  const byId = new Map(remote.map((r) => [r.id, r]))
  const subir = []

  for (const item of listReferencias()) {
    if (remoteIds.has(item.id)) {
      const prev = byId.get(item.id)
      if ((Date.parse(item.actualizado) || 0) > (Date.parse(prev?.actualizado) || 0)) {
        byId.set(item.id, item)
        subir.push(item)
      }
    } else if (!seen.has(item.id)) {
      byId.set(item.id, item)
      subir.push(item)
    }
  }

  for (const item of subir) await cloudUpsertReferencia(item)

  const list = guardarLista([...byId.values()])
  marcarVistas(list.map((x) => x.id))
  return list
}