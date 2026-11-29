import { useState, useRef } from 'react'
import {
  listRecambios,
  importFromFacturaPayload,
} from '../utils/recambios'
import {
  isSupabaseConfigured,
  cloudUpsertRecambiosBatch,
} from '../utils/recambiosCloud'

/** Webhook producción n8n — facturas / recambios BSH */
export const WEBHOOK_RECAMBIOS =
  'https://n8n.automatizatutrabajo.com/webhook/6855a6cb-dc6f-46df-8168-aedd117a1ab0'

/**
 * Extrae el payload { factura, lineas, ... } de la respuesta del webhook n8n.
 */
export function normalizarRespuestaFactura(data) {
  let payload = data
  if (Array.isArray(data)) {
    payload =
      data.find((x) => x && (x.lineas || x.factura)) ||
      data[0]?.json ||
      data[0] ||
      null
  } else if (data?.json && (data.json.lineas || data.json.factura)) {
    payload = data.json
  }
  if (!payload) return null
  if (!Array.isArray(payload.lineas)) payload.lineas = []
  return payload
}

export default function RecambiosPdfImport({ onImported, onError, onStatus }) {
  const [pdfFile, setPdfFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef(null)

  const setPdfSafe = (f) => {
    onError?.('')
    onStatus?.('')
    if (!f) {
      setPdfFile(null)
      return
    }
    if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
      onError?.('Solo se admiten archivos PDF de factura.')
      setPdfFile(null)
      return
    }
    setPdfFile(f)
    onStatus?.(`PDF listo: ${f.name} (${(f.size / 1024).toFixed(1)} KB)`)
  }

  const procesar = async () => {
    onError?.('')
    if (!pdfFile) {
      onError?.('Selecciona un PDF de factura primero.')
      return
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      onError?.('Sin conexión: no se puede enviar el PDF a n8n.')
      return
    }
    setBusy(true)
    onStatus?.('Subiendo PDF a n8n y extrayendo recambios…')
    try {
      const formData = new FormData()
      formData.append('data', pdfFile, pdfFile.name)
      const res = await fetch(WEBHOOK_RECAMBIOS, { method: 'POST', body: formData })
      if (!res.ok) {
        const txt = await res.text().catch(() => '')
        throw new Error(`Webhook HTTP ${res.status}${txt ? `: ${txt.slice(0, 180)}` : ''}`)
      }
      const data = await res.json()
      const payload = normalizarRespuestaFactura(data)
      if (!payload || (!payload.lineas && !payload.factura)) {
        throw new Error(
          'La respuesta de n8n no trae lineas/factura. Revisa el nodo Code y Respond to Webhook.'
        )
      }
      const result = importFromFacturaPayload(payload)
      if (isSupabaseConfigured() && result.added > 0) {
        try {
          const r = await cloudUpsertRecambiosBatch(listRecambios())
          onStatus?.(
            `PDF: ${result.added} nuevas, ${result.skipped} duplicadas · nube ${r.upserted}`
          )
        } catch (e) {
          onStatus?.(
            `PDF: ${result.added} nuevas, ${result.skipped} duplicadas · error nube: ${e.message || e}`
          )
        }
      } else if (result.added === 0 && result.skipped > 0) {
        onStatus?.(`Todas las líneas de ${pdfFile.name} ya estaban importadas (${result.skipped}).`)
      } else {
        onStatus?.(
          `PDF procesado: ${result.added} líneas nuevas` +
            (result.skipped ? `, ${result.skipped} duplicadas` : '') +
            (result.factura ? ` · factura ${result.factura}` : '')
        )
      }
      onImported?.(result)
      setPdfFile(null)
      if (inputRef.current) inputRef.current.value = ''
    } catch (e) {
      onError?.(`Error PDF/n8n: ${e.message || e}`)
      onStatus?.('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rec-import">
      <p className="rec-import-hint">
        Sube el <strong>PDF de la factura BSH</strong>. Se envía al webhook de n8n, se extraen
        las líneas y se importan al almacén (y a la nube si está configurada).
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
          {busy ? 'Procesando PDF…' : 'Procesar PDF con n8n'}
        </button>
        {pdfFile && !busy && (
          <span className="rec-import-msg">
            {pdfFile.name} ({(pdfFile.size / 1024).toFixed(1)} KB)
          </span>
        )}
      </div>
    </div>
  )
}
