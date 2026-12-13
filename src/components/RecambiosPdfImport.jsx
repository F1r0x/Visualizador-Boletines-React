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
 * Acepta varias formas: array, {json:...}, lineas directas, o anidadas en pedidos/por_aviso.
 */
export function normalizarRespuestaFactura(data) {
  if (data == null) return null
  let payload = data

  if (Array.isArray(data)) {
    payload =
      data.find((x) => x && (Array.isArray(x.lineas) || x.factura || Array.isArray(x.pedidos))) ||
      data.find((x) => x && x.json && (x.json.lineas || x.json.factura || Array.isArray(x.json.pedidos)))?.json ||
      data[0]?.json ||
      data[0] ||
      null
  } else if (data.json && (data.json.lineas || data.json.factura || Array.isArray(data.json.pedidos))) {
    payload = data.json
  }

  if (!payload || typeof payload !== 'object') return null

  // Si no hay lineas, intentar construirlas desde pedidos o por_aviso
  if (!Array.isArray(payload.lineas) || payload.lineas.length === 0) {
    const lineas = []

    if (Array.isArray(payload.pedidos)) {
      for (const p of payload.pedidos) {
        if (Array.isArray(p.lineas)) lineas.push(...p.lineas)
      }
    }

    if (lineas.length === 0 && Array.isArray(payload.por_aviso)) {
      for (const a of payload.por_aviso) {
        if (Array.isArray(a.materiales)) {
          for (const m of a.materiales) {
            lineas.push({
              ...m,
              aviso: a.aviso,
              servicio: a.servicio,
              pedido_bsh: m.pedido_bsh || null,
            })
          }
        }
      }
    }

    payload = { ...payload, lineas }
  }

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
      const rawText = await res.text()

      if (!res.ok) {
        throw new Error(
          `Webhook HTTP ${res.status}: ${(rawText || res.statusText || '').slice(0, 240)}`
        )
      }

      if (!rawText || !rawText.trim()) {
        throw new Error(
          'n8n respondió vacío (200 sin cuerpo). Revisa el nodo "Extraer Data": ' +
            'Input Binary Field debe ser "data0". Activa el workflow y mira el historial de ejecución.'
        )
      }

      let data
      try {
        data = JSON.parse(rawText)
      } catch {
        throw new Error(
          'La respuesta no es JSON válido: ' + rawText.slice(0, 180)
        )
      }

      const payload = normalizarRespuestaFactura(data)
      if (!payload) {
        throw new Error(
          'JSON recibido pero sin factura/lineas. Revisa el nodo Code. Inicio respuesta: ' +
            rawText.slice(0, 160)
        )
      }

      if (!payload.lineas || !payload.lineas.length) {
        throw new Error(
          'n8n no extrajo ninguna línea de material. ¿Es un PDF de factura BSH? ' +
            'Revisa la ejecución del nodo Code en n8n.'
        )
      }

      const result = importFromFacturaPayload(payload)
      if (isSupabaseConfigured && result.added > 0) {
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
        onStatus?.(
          `Todas las líneas de ${pdfFile.name} ya estaban importadas (${result.skipped}).`
        )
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
