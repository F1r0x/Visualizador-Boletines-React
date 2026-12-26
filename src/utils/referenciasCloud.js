import { supabase } from '../lib/supabase'

function rowToItem(row) {
  if (!row?.local_id) return null
  return {
    id: row.local_id,
    nombre: row.nombre || '',
    referencia: row.referencia || '',
    actualizado: row.updated_at || row.created_at || null,
  }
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
