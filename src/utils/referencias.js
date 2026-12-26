const KEY = 'boletines-referencias-v1'

function load() {
  try {
    const raw = localStorage.getItem(KEY)
    const arr = raw ? JSON.parse(raw) : []
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function save(list) {
  const arr = Array.isArray(list) ? list : []
  localStorage.setItem(KEY, JSON.stringify(arr))
  try {
    window.dispatchEvent(new CustomEvent('boletines-referencias-changed'))
  } catch {
    /* ignore */
  }
  return arr
}

const SEEN = 'boletines-referencias-vistas'

export function idsVistos() {
  try {
    const arr = JSON.parse(localStorage.getItem(SEEN) || '[]')
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

export function marcarVistas(ids) {
  localStorage.setItem(SEEN, JSON.stringify(ids))
}

export function guardarLista(list) {
  return ordenar(save(list))
}

function ordenar(list) {
  return list.slice().sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'))
}

export function listReferencias() {
  return ordenar(load())
}

export function addReferencia({ nombre, referencia }) {
  const n = String(nombre || '').trim()
  const r = String(referencia || '').trim()
  if (!n || !r) throw new Error('Escribe el nombre y la referencia.')
  const list = load()
  const ya = list.some(
    (x) =>
      String(x.nombre).trim().toLowerCase() === n.toLowerCase() &&
      String(x.referencia).replace(/\s/g, '').toUpperCase() === r.replace(/\s/g, '').toUpperCase(),
  )
  if (ya) throw new Error('Esa pieza ya está guardada.')
  const item = {
    id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `ref-${Date.now()}`,
    nombre: n,
    referencia: r,
    actualizado: new Date().toISOString(),
  }
  save([item, ...list])
  return item
}

export function deleteReferencia(id) {
  save(load().filter((x) => x.id !== id))
}

export function applyRemoteReferencias(rows) {
  const map = new Map(load().map((x) => [x.id, x]))
  for (const row of rows || []) {
    if (!row?.id) continue
    const prev = map.get(row.id)
    const ta = Date.parse(row.actualizado || '') || 0
    const tb = prev ? Date.parse(prev.actualizado || '') || 0 : -1
    if (!prev || ta >= tb) map.set(row.id, row)
  }
  return ordenar(save([...map.values()]))
}
