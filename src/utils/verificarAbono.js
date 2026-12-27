/**
 * Cruza una factura rectificativa (abono BSH) con piezas pendientes de pago.
 * El código manda: 00032738 y 32738 son la misma referencia.
 * Si el PDF trae el importe a 0, no se descarta: se cruza por el código.
 */
import { listadoPendientePago } from './devoluciones'

function claveMaterial(m) {
  const s = String(m || '').replace(/[\s-]/g, '').toUpperCase()
  if (!s) return ''
  return s.replace(/^0+/, '') || s
}

function valorDe(n) {
  const v = Math.abs(Number(n) || 0)
  return Number.isFinite(v) ? v : 0
}

function elegir(libres, valorPdf, cantidad) {
  if (!libres.length) return []
  const n = Math.min(libres.length, Math.max(1, Math.round(Number(cantidad) || 1)))
  if (!(valorPdf > 0)) return libres.slice(0, n)
  const cercanos = libres
    .map((c) => ({ c, diff: Math.abs(valorPdf - valorDe(c.valor_neto)) }))
    .filter((x) => x.diff < 0.5)
    .sort((a, b) => a.diff - b.diff)
  return cercanos.slice(0, n).map((x) => x.c)
}

export function verificarAbonoConPendientes(lineas = [], pendientesArg) {
  const pendientes = Array.isArray(pendientesArg) ? pendientesArg : listadoPendientePago()
  const byMat = new Map()
  for (const p of pendientes) {
    const k = claveMaterial(p.material)
    if (!k) continue
    if (!byMat.has(k)) byMat.set(k, [])
    byMat.get(k).push(p)
  }

  const matched = []
  const unmatchedInPdf = []
  const usedIds = new Set()

  for (const lin of lineas) {
    const mat = claveMaterial(lin.material)
    if (!mat) continue
    const libres = (byMat.get(mat) || []).filter((c) => !usedIds.has(c.recambio_id))
    const elegidas = elegir(libres, valorDe(lin.valor_neto), lin.cantidad)
    if (!elegidas.length) {
      unmatchedInPdf.push(lin)
      continue
    }
    for (const best of elegidas) {
      matched.push({
        linea: lin,
        pendiente: best,
        valorPdf: valorDe(lin.valor_neto),
        valorPendiente: valorDe(best.valor_neto),
      })
      usedIds.add(best.recambio_id)
    }
  }

  const unmatchedPending = pendientes.filter((p) => !usedIds.has(p.recambio_id))

  return {
    matched,
    unmatchedInPdf,
    unmatchedPending,
    totalMatched: matched.length,
    totalUnmatchedPdf: unmatchedInPdf.length,
    totalUnmatchedPending: unmatchedPending.length,
  }
}
