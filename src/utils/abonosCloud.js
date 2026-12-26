import { supabase, isSupabaseConfigured } from '../lib/supabase'

export { isSupabaseConfigured }

function rowToAbono(row) {
  if (!row) return null
  return {
    numero: row.numero,
    fecha: row.fecha || '',
    importe: row.importe != null ? Number(row.importe) : 0,
    num_piezas: row.num_piezas || 0,
    pagadas: row.pagadas || 0,
    piezas: Array.isArray(row.piezas) ? row.piezas : [],
    origen: row.origen || '',
    actualizado: row.updated_at || row.created_at || null,
  }
}

export async function cloudListAbonos(limit = 200) {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('abonos')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return (data || []).map(rowToAbono).filter(Boolean)
}

export async function cloudUpsertAbono(abono) {
  if (!supabase) throw new Error('Supabase no configurado')
  const numero = String(abono?.numero || '').trim()
  if (!numero) throw new Error('El abono no tiene número de factura')
  const row = {
    numero,
    fecha: abono.fecha || null,
    importe: Number(abono.importe) || 0,
    num_piezas: Number(abono.num_piezas) || 0,
    pagadas: Number(abono.pagadas) || 0,
    piezas: Array.isArray(abono.piezas) ? abono.piezas : [],
    origen: abono.origen || 'manual',
    updated_at: new Date().toISOString(),
  }
  const { error } = await supabase.from('abonos').upsert(row, { onConflict: 'numero' })
  if (error) throw error
  return row
}

export async function cloudDeleteAbono(numero) {
  if (!supabase) throw new Error('Supabase no configurado')
  const n = String(numero || '').trim()
  if (!n) throw new Error('Falta el número de factura')
  const { error } = await supabase.from('abonos').delete().eq('numero', n)
  if (error) throw error
}
