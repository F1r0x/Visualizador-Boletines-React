/**
 * Cruza una factura rectificativa (abono BSH) con piezas pendientes de pago.
 * Matching principal por código de material.
 */
import { listadoPendientePago } from './devoluciones'

function normMat(m) {
  return String(m || '').replace(/\s+/g, '').toUpperCase()
}

export function verificarAbonoConPendientes(lineas = []) {
  const pendientes = listadoPendientePago()
  const byMat = new Map()
  for (const p of pendientes) {
    const k = normMat(p.material)
    if (!k) continue
    if (!byMat.has(k)) byMat.set(k, [])
    byMat.get(k).push(p)
  }

  const matched = []
  const unmatchedInPdf = []
  const usedIds = new Set()

  for (const lin of lineas) {
    const mat = normMat(lin.material)
    if (!mat) continue
    const candidates = byMat.get(mat) || []
    const valorPdf = Math.abs(Number(lin.valor_neto) || 0)
    let best = null
    let bestDiff = Infinity
    for (const c of candidates) {
      if (usedIds.has(c.recambio_id)) continue
      const valorPend = Math.abs(Number(c.valor_neto) || 0)
      const diff = Math.abs(valorPdf - valorPend)
      if (diff < bestDiff) {
        best = c
        bestDiff = diff
      }
    }
    if (best && bestDiff < 0.5) {
      matched.push({
        linea: lin,
        pendiente: best,
        valorPdf,
        valorPendiente: Math.abs(Number(best.valor_neto) || 0),
      })
      usedIds.add(best.recambio_id)
    } else {
      unmatchedInPdf.push(lin)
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
