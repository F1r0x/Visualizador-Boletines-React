import { useState, useRef } from 'react'
import { WEBHOOK_RECAMBIOS, normalizarRespuestaFactura } from './RecambiosPdfImport'
import { verificarAbonoConPendientes } from '../utils/verificarAbono'
import { setItemPagado, listDevoluciones } from '../utils/devoluciones'
import { isSupabaseConfigured, cloudUpsertDevolucionesBatch } from '../utils/devolucionesCloud'
import { cloudUpsertAbono } from '../utils/abonosCloud'

function money(n) {
  if (n == null || Number.isNaN(Number(n))) return '—'
  return Number(n).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })
}

export default function VerificarAbonoPdf({ onApplied }) {
  const [pdfFile, setPdfFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const inputRef = useRef(null)

  const setPdfSafe = (f) => {
    setError('')
    setResult(null)
    if (!f) {
      setPdfFile(null)
      return
    }
    if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
      setError('Solo se admiten archivos PDF.')
      setPdfFile(null)
      return
    }
    setPdfFile(f)
  }

  const procesar = async () => {
    setError('')
    setResult(null)
    if (!pdfFile) {
      setError('Selecciona el PDF de la factura rectificativa.')
      return
    }
    setBusy(true)
    try {
      const formData = new FormData()
      formData.append('data', pdfFile, pdfFile.name)
      const res = await fetch(WEBHOOK_RECAMBIOS, { method: 'POST', body: formData })
      const rawText = await res.text()
      if (!res.ok) throw new Error(`Webhook HTTP ${res.status}`)
      if (!rawText.trim()) throw new Error('n8n respondió vacío')
      const data = JSON.parse(rawText)
      const payload = normalizarRespuestaFactura(data)
      if (!payload || !payload.lineas?.length) {
        throw new Error('No se extrajeron líneas del PDF. ¿Es una factura rectificativa BSH?')
      }
      const verif = verificarAbonoConPendientes(payload.lineas)
      setResult({
        ...verif,
        factura: payload.factura?.numero || null,
        fecha: payload.factura?.fecha || null,
        importe: payload.factura?.total_neto ?? null,
        lineas: payload.lineas,
      })
    } catch (e) {
      setError(e.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  const aplicar = async () => {
    if (!result?.matched.length) return
    setBusy(true)
    try {
      for (const m of result.matched) {
        setItemPagado(m.pendiente.devolucion_id, m.pendiente.recambio_id, true)
      }
      if (isSupabaseConfigured) {
        await cloudUpsertDevolucionesBatch(listDevoluciones())
        const piezas = [
          ...result.matched.map((m) => ({
            material: m.pendiente.material || m.linea?.material || null,
            descripcion: m.pendiente.descripcion || m.linea?.descripcion || '',
            cantidad: Number(m.linea?.cantidad) || Number(m.pendiente.cantidad) || 1,
            valor_neto: m.valorPdf,
            aviso: m.pendiente.aviso || m.linea?.aviso || null,
            factura_compra: m.pendiente.factura || null,
            recambio_id: m.pendiente.recambio_id || null,
            coincidio: true,
          })),
          ...result.unmatchedInPdf.map((lin) => ({
            material: lin.material || null,
            descripcion: lin.descripcion || '',
            cantidad: Number(lin.cantidad) || 1,
            valor_neto: Math.abs(Number(lin.valor_neto) || 0),
            aviso: lin.aviso || null,
            factura_compra: null,
            recambio_id: null,
            coincidio: false,
          })),
        ]
        const numPiezas = piezas.reduce((n, p) => n + (Number(p.cantidad) || 1), 0)
        const importe = result.importe != null
          ? Math.abs(Number(result.importe) || 0)
          : piezas.reduce((n, p) => n + (Number(p.valor_neto) || 0), 0)
        await cloudUpsertAbono({
          numero: result.factura || `manual-${Date.now()}`,
          fecha: result.fecha || null,
          importe,
          num_piezas: numPiezas,
          pagadas: result.matched.length,
          piezas,
          origen: 'manual',
        })
      }
      setResult(null)
      setPdfFile(null)
      if (inputRef.current) inputRef.current.value = ''
      onApplied?.(result.matched.length)
    } catch (e) {
      setError(e.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rec-import" style={{ marginTop: '0.5rem' }}>
      <p className="rec-import-hint">
        Sube la <strong>Factura Rectificativa</strong> (abono) que te envía BSH. Se cruza
        automáticamente con las piezas en estado Devuelto pendientes de pago.
      </p>
      <div className="rec-import-actions" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          onChange={(e) => setPdfSafe(e.target.files?.[0] || null)}
        />
        <button
          type="button"
          className="btn-sm primary"
          disabled={busy || !pdfFile}
          onClick={procesar}
        >
          {busy ? 'Analizando…' : 'Verificar abono'}
        </button>
      </div>
      {error && <div className="rec-error" style={{ marginTop: '0.5rem' }}>{error}</div>}

      {result && (
        <div style={{ marginTop: '0.75rem' }}>
          <div className="dev-sub">
            Factura {result.factura || '—'} · {result.lineas.length} líneas
          </div>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', margin: '0.5rem 0' }}>
            <span style={{ color: '#14b8a6' }}>✓ Coinciden: {result.totalMatched}</span>
            <span style={{ color: '#f59e0b' }}>PDF sin match: {result.totalUnmatchedPdf}</span>
            <span style={{ color: '#ef4444' }}>Pendientes sin abonar: {result.totalUnmatchedPending}</span>
          </div>

          {result.matched.length > 0 && (
            <>
              <h4 style={{ margin: '0.5rem 0 0.25rem', fontSize: '0.9rem' }}>Coincidencias (se marcarán como pagadas)</h4>
              <ul className="dev-pago-list">
                {result.matched.map((m, i) => (
                  <li key={i}>
                    <div className="dev-pago-main">
                      <strong>{m.pendiente.material}</strong>
                      <span>{money(m.valorPendiente)}</span>
                      <span className="dev-badge-pago" style={{ background: '#14b8a6' }}>OK</span>
                    </div>
                    <div className="dev-pago-meta">
                      {m.pendiente.descripcion} · Bulto {m.pendiente.bulto_label}
                    </div>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn-sm primary" onClick={aplicar} disabled={busy}>
                Aplicar y marcar como pagadas ({result.matched.length})
              </button>
            </>
          )}

          {result.unmatchedInPdf.length > 0 && (
            <>
              <h4 style={{ margin: '0.75rem 0 0.25rem', fontSize: '0.9rem', color: '#f59e0b' }}>
                En el PDF pero no en pendientes
              </h4>
              <ul className="dev-pago-list">
                {result.unmatchedInPdf.map((lin, i) => (
                  <li key={i}>
                    <div className="dev-pago-main">
                      <strong>{lin.material || '—'}</strong>
                      <span>{money(Math.abs(Number(lin.valor_neto) || 0))}</span>
                    </div>
                    <div className="dev-pago-meta">{lin.descripcion}</div>
                  </li>
                ))}
              </ul>
            </>
          )}

          {result.unmatchedPending.length > 0 && (
            <>
              <h4 style={{ margin: '0.75rem 0 0.25rem', fontSize: '0.9rem', color: '#ef4444' }}>
                Pendientes de pago que no aparecen en esta factura
              </h4>
              <ul className="dev-pago-list">
                {result.unmatchedPending.slice(0, 10).map((p) => (
                  <li key={p.recambio_id}>
                    <div className="dev-pago-main">
                      <strong>{p.material}</strong>
                      <span>{money(p.valor_neto)}</span>
                    </div>
                    <div className="dev-pago-meta">{p.descripcion} · {p.bulto_label}</div>
                  </li>
                ))}
                {result.unmatchedPending.length > 10 && (
                  <li className="dev-item-empty">… y {result.unmatchedPending.length - 10} más</li>
                )}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  )
}
