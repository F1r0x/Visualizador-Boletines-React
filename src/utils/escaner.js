/**
 * El código de barras de BSH suele ser la referencia (material), no un
 * número distinto por bolsa. Se cuenta contra factura + posición + material.
 */

export function normalizarCodigo(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
}

export function unidades(recambio) {
  const n = Number(recambio?.cantidad)
  return Number.isFinite(n) && n > 0 ? n : 1
}

export function coincideMaterial(codigo, material) {
  const c = normalizarCodigo(codigo)
  const m = normalizarCodigo(material)
  if (!c || !m || c.length < 5 || m.length < 5) return false
  if (c === m) return true
  const cs = c.replace(/^0+/, '')
  const ms = m.replace(/^0+/, '')
  if (cs && cs === ms) return true
  if (c.length > m.length && (c.endsWith(m) || (ms && c.endsWith(ms)))) return true
  if (m.length > c.length && (m.endsWith(c) || (cs && m.endsWith(cs)))) return true
  return false
}

export function piezasDelCodigo(codigo, lista) {
  return (lista || []).filter((r) => coincideMaterial(codigo, r.material))
}
