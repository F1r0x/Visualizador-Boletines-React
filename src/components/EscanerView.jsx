import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listRecambios, aplicarCambiosEstado, setEstadoRecambio, labelEstado } from '../utils/recambios'
import { idsRecambiosEnDevolucionesActivas, buscarEnBultos, meterPiezaEnBulto, listDevoluciones, labelBulto } from '../utils/devoluciones'
import { unidades, validarCodigo } from '../utils/escaner'
import { getMeta } from '../utils/localMeta'
import { toYMD } from '../utils/calendario'

const MODOS = [
  { id: 'recibir', label: 'Recibir' },
  { id: 'aviso', label: 'En el aviso' },
  { id: 'devolver', label: 'Devolver' },
]

const FORMATOS = [
  'QR_CODE',
  'CODE_128',
  'CODE_39',
  'EAN_13',
  'EAN_8',
  'UPC_A',
  'UPC_E',
  'ITF',
  'CODABAR',
]

function ordenPieza(estado) {
  if (estado === 'en_furgoneta') return 0
  if (estado === 'recibido') return 1
  if (estado === 'pedido') return 2
  if (estado === 'a_devolver') return 3
  return 9
}

export default function EscanerView({ avisos = [], onChange, onIrDevoluciones }) {
  const [modo, setModo] = useState('recibir')
  const [factura, setFactura] = useState('')
  const [camaraOn, setCamaraOn] = useState(false)
  const [camError, setCamError] = useState('')
  const [manual, setManual] = useState('')
  const [conteo, setConteo] = useState({})
  const [bultoSel, setBultoSel] = useState('')
  const [ultimo, setUltimo] = useState(null)
  const [avisoSel, setAvisoSel] = useState('')
  const [tick, setTick] = useState(0)
  const [msg, setMsg] = useState('')
  const scannerRef = useRef(null)
  const lockRef = useRef({ code: '', until: 0 })
  const modoRef = useRef(modo)
  const facturaRef = useRef(factura)
  const conteoRef = useRef(conteo)
  const bultoRef = useRef(bultoSel)
  const avisoRef = useRef(avisoSel)
  modoRef.current = modo
  facturaRef.current = factura
  conteoRef.current = conteo
  bultoRef.current = bultoSel
  avisoRef.current = avisoSel

  const recargar = useCallback(() => {
    setTick((t) => t + 1)
    onChange?.()
  }, [onChange])

  useEffect(() => {
    const fn = () => setTick((t) => t + 1)
    window.addEventListener('boletines-recambios-changed', fn)
    window.addEventListener('boletines-devoluciones-changed', fn)
    return () => {
      window.removeEventListener('boletines-recambios-changed', fn)
      window.removeEventListener('boletines-devoluciones-changed', fn)
    }
  }, [])

  const pararCamara = useCallback(async () => {
    const inst = scannerRef.current
    scannerRef.current = null
    setCamaraOn(false)
    if (!inst) return
    try {
      if (inst.isScanning) await inst.stop()
    } catch {
      /* ya parada */
    }
    try {
      inst.clear()
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => () => {
    const inst = scannerRef.current
    scannerRef.current = null
    if (!inst) return
    inst.stop().catch(() => {}).finally(() => {
      try { inst.clear() } catch { /* ignore */ }
    })
  }, [])

  const todas = useMemo(() => {
    void tick
    return listRecambios()
  }, [tick])

  const ocupados = useMemo(() => {
    void tick
    return new Set(idsRecambiosEnDevolucionesActivas().map(String))
  }, [tick])

  const borrador = useMemo(() => {
    void tick
    return listDevoluciones().find((d) => d.estado === 'borrador') || null
  }, [tick])

  const sinEmbalar = useMemo(() => {
    return todas.filter((r) => r.estado === 'a_devolver' && !ocupados.has(String(r.id)))
  }, [todas, ocupados])

  useEffect(() => {
    const ids = (borrador?.bultos || []).map((b) => b.id)
    if (!ids.length) {
      if (bultoSel && bultoSel !== 'nuevo') setBultoSel('nuevo')
      return
    }
    if (!bultoSel || (bultoSel !== 'nuevo' && !ids.includes(bultoSel))) setBultoSel(ids[ids.length - 1])
  }, [borrador, bultoSel])

  const facturasPedido = useMemo(() => {
    const set = new Set()
    for (const r of todas) {
      if (r.estado === 'pedido' && r.factura) set.add(String(r.factura))
    }
    return [...set]
  }, [todas])

  const lineasPedido = useMemo(() => {
    return todas
      .filter((r) => r.estado === 'pedido')
      .filter((r) => !factura || String(r.factura || '') === String(factura))
      .slice()
      .sort((a, b) => String(a.pos ?? '').localeCompare(String(b.pos ?? ''), 'es', { numeric: true }))
  }, [todas, factura])

  const avisosHoy = useMemo(() => {
    const hoy = toYMD(new Date())
    return (avisos || []).filter((a) => (getMeta(a).citaFecha || '') === hoy)
  }, [avisos])

  useEffect(() => {
    if (avisoSel) return
    if (avisosHoy.length === 1) setAvisoSel(String(avisosHoy[0].aviso ?? avisosHoy[0].orden ?? ''))
  }, [avisosHoy, avisoSel])

  const elegirAviso = (pieza) => {
    if (avisoRef.current) return avisoRef.current
    if (pieza?.aviso) return String(pieza.aviso)
    if (avisosHoy.length === 1) return String(avisosHoy[0].aviso ?? avisosHoy[0].orden ?? '')
    return ''
  }

  const procesar = useCallback((raw) => {
    const code = String(raw || '').trim()
    if (!code) return
    const now = Date.now()
    if (lockRef.current.code === code && now < lockRef.current.until) return
    lockRef.current = { code, until: now + 1800 }
    try { navigator.vibrate?.(40) } catch { /* ignore */ }

    const lista = listRecambios()
    const validacion = validarCodigo(code, lista)
    if (!validacion.aceptado) {
      setUltimo({
        ok: false,
        code: validacion.codigo || code,
        titulo: 'Código rechazado',
        detalle: validacion.motivo,
      })
      return
    }
    const matches = validacion.piezas
    const modoActual = modoRef.current
    setMsg('')

    if (modoActual === 'recibir') {
      const fac = facturaRef.current
      const pendientes = lista
        .filter((r) => r.estado === 'pedido')
        .filter((r) => !fac || String(r.factura || '') === String(fac))
      const hit = pendientes.find((r) => {
        if (!matches.some((m) => m.id === r.id)) return false
        return (conteoRef.current[r.id] || 0) < unidades(r)
      })
      if (!hit) {
        const conocida = matches[0]
        setUltimo({
          ok: false,
          code,
          titulo: conocida ? conocida.material : code,
          detalle: conocida
            ? `No queda ninguna unidad en Pedido. Ahora está en «${labelEstado(conocida.estado)}».`
            : 'Este código no coincide con ninguna referencia de las facturas.',
        })
        return
      }
      const n = (conteoRef.current[hit.id] || 0) + 1
      const next = { ...conteoRef.current, [hit.id]: n }
      conteoRef.current = next
      setConteo(next)
      setUltimo({
        ok: true,
        code,
        titulo: hit.material,
        detalle: hit.descripcion || 'Sin descripción',
        extra: `${n} de ${unidades(hit)} · factura ${hit.factura || '—'}`,
        piezaId: hit.id,
      })
      return
    }

    if (modoActual === 'aviso') {
      const hit = matches
        .filter((r) => r.estado === 'en_furgoneta' || r.estado === 'recibido' || r.estado === 'pedido')
        .sort((a, b) => ordenPieza(a.estado) - ordenPieza(b.estado))[0]
      if (!hit) {
        setUltimo({
          ok: false,
          code,
          titulo: matches[0]?.material || code,
          detalle: matches[0]
            ? `No se puede usar desde «${labelEstado(matches[0].estado)}».`
            : 'Este código no coincide con ninguna referencia de las facturas.',
        })
        return
      }
      setUltimo({
        ok: true,
        code,
        titulo: hit.material,
        detalle: hit.descripcion || 'Sin descripción',
        extra: `${labelEstado(hit.estado)} · factura ${hit.factura || '—'}`,
        piezaId: hit.id,
        estado: hit.estado,
        avisoPieza: hit.aviso || hit.utilizado_en_aviso || '',
      })
      return
    }

    const libres = matches
      .filter((r) => !buscarEnBultos(r.id) && ['a_devolver', 'recibido', 'en_furgoneta'].includes(r.estado))
      .sort((a, b) => ordenPieza(a.estado) - ordenPieza(b.estado))
    const hit = libres[0]
    if (!hit) {
      const otra = matches[0]
      const ubi = otra ? buscarEnBultos(otra.id) : null
      let detalle = 'Este código no coincide con ninguna referencia de las facturas.'
      if (ubi) {
        const enviada = ubi.estado !== 'borrador' ? ' Esa devolución ya se envió.' : ''
        detalle = `Ya está en el bulto ${ubi.label}.${enviada}`
      } else if (otra?.estado === 'utilizado') detalle = 'Esa pieza está montada. No entra en la devolución.'
      else if (otra?.estado === 'pedido') detalle = 'Aún figura como Pedido. Recíbela antes de devolverla.'
      else if (otra?.estado === 'devuelto' || otra?.estado === 'pagado') detalle = 'Esa pieza ya está devuelta.'
      setUltimo({
        ok: false,
        info: Boolean(ubi),
        code,
        titulo: otra?.material || code,
        detalle,
        piezaId: otra?.id,
        ubicacion: ubi,
      })
      return
    }
    setUltimo({
      ok: true,
      code,
      titulo: hit.material,
      detalle: hit.descripcion || 'Sin descripción',
      extra: 'No pasa a Devuelto. Elige el bulto y métela.',
      piezaId: hit.id,
      estado: hit.estado,
    })
  }, [])

  const arrancarCamara = async () => {
    setCamError('')
    setMsg('')
    if (scannerRef.current) return
    try {
      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode')
      const formats = FORMATOS.map((name) => Html5QrcodeSupportedFormats[name]).filter((n) => n != null)
      const inst = new Html5Qrcode('escaner-camara', { verbose: false, formatsToSupport: formats })
      scannerRef.current = inst
      await inst.start(
        { facingMode: 'environment' },
        { fps: 8, qrbox: { width: 260, height: 130 } },
        (text) => procesar(text),
        () => {},
      )
      setCamaraOn(true)
    } catch (e) {
      scannerRef.current = null
      setCamaraOn(false)
      setCamError(e?.message || 'No se ha podido abrir la cámara. Puedes escribir el código.')
    }
  }

  const cerrarRecepcion = () => {
    const cambios = lineasPedido
      .filter((r) => (conteo[r.id] || 0) >= unidades(r))
      .map((r) => ({ id: r.id, estado: 'recibido', origen: 'escaner' }))
    if (!cambios.length) {
      setMsg('Todavía no hay ninguna línea completa. Sigue escaneando o cierra cuando cuadre.')
      return
    }
    try {
      aplicarCambiosEstado(cambios)
      const hechos = new Set(cambios.map((c) => c.id))
      setConteo((prev) => {
        const next = { ...prev }
        for (const id of hechos) delete next[id]
        conteoRef.current = next
        return next
      })
      setMsg(`${cambios.length} línea${cambios.length === 1 ? '' : 's'} pasada${cambios.length === 1 ? '' : 's'} a Recibido. Lo que falte sigue en Pedido.`)
      setUltimo(null)
      recargar()
    } catch (e) {
      setMsg(e.message || 'No se ha podido cerrar la recepción.')
    }
  }

  const decidirAviso = (estado) => {
    if (!ultimo?.piezaId) return
    const pieza = listRecambios().find((r) => r.id === ultimo.piezaId)
    if (!pieza) return
    const aviso = elegirAviso(pieza)
    try {
      if (estado === 'utilizado' && pieza.estado === 'pedido') {
        aplicarCambiosEstado([{ id: pieza.id, estado: 'recibido', origen: 'escaner' }])
      }
      setEstadoRecambio(pieza.id, estado, {
        origen: 'escaner',
        patch: estado === 'utilizado' && aviso ? { utilizado_en_aviso: aviso } : {},
      })
      setUltimo(null)
      setMsg(estado === 'utilizado' ? 'Marcada como montada.' : 'Marcada como a devolver.')
      recargar()
    } catch (e) {
      setMsg(e.message || 'No se ha podido cambiar el estado.')
    }
  }

  const meterEnBulto = (piezaId) => {
    const id = piezaId || ultimo?.piezaId
    if (!id) return
    const sel = bultoRef.current
    const existe = (borrador?.bultos || []).some((b) => b.id === sel)
    try {
      const res = meterPiezaEnBulto(id, existe ? { bultoId: sel } : { nuevo: true })
      if (res.ubicacion?.bultoId) setBultoSel(res.ubicacion.bultoId)
      const donde = res.ubicacion ? `bulto ${res.ubicacion.label}` : 'el bulto'
      setUltimo(null)
      setMsg(
        res.yaEstaba
          ? `Ya estaba en el ${donde}. Sigue en A devolver hasta que envíes los bultos.`
          : res.movido
            ? `Movida al ${donde}. Sigue en A devolver hasta que envíes los bultos.`
            : `Metida en el ${donde}. Sigue en A devolver hasta que envíes los bultos.`
      )
      recargar()
    } catch (e) {
      setMsg(e.message || 'No se ha podido meter en el bulto.')
    }
  }

  const completas = lineasPedido.filter((r) => (conteo[r.id] || 0) >= unidades(r)).length
  const contadas = lineasPedido.reduce((n, r) => n + Math.min(conteo[r.id] || 0, unidades(r)), 0)
  const esperadas = lineasPedido.reduce((n, r) => n + unidades(r), 0)

  return (
    <div className={camaraOn ? 'escaner escaner-vivo' : 'escaner'}>
      <div className="escaner-modos">
        {MODOS.map((m) => (
          <button
            key={m.id}
            type="button"
            className={modo === m.id ? 'btn-sm active' : 'btn-sm'}
            onClick={() => { setModo(m.id); setUltimo(null); setMsg('') }}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="escaner-captura">
        <div className="escaner-stage">
          <div id="escaner-camara" />
          {!camaraOn && (
            <button type="button" className="btn escaner-abrir" onClick={arrancarCamara}>
              Abrir cámara
            </button>
          )}
          {camaraOn && (
            <button type="button" className="btn-sm escaner-cerrar-cam" onClick={pararCamara}>
              Cerrar cámara
            </button>
          )}
        </div>
        {camError && <p className="escaner-error">{camError}</p>}

        <form
          className="escaner-manual"
          onSubmit={(e) => {
            e.preventDefault()
            procesar(manual)
            setManual('')
          }}
        >
          <input
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder="O escribe la referencia"
            autoCapitalize="characters"
            autoCorrect="off"
            enterKeyHint="done"
          />
          <button type="submit" className="btn-sm">Buscar</button>
        </form>

        {ultimo && (
          <div className={ultimo.info ? 'escaner-ultimo info' : ultimo.ok ? 'escaner-ultimo ok' : 'escaner-ultimo mal'}>
            <strong>{ultimo.titulo}</strong>
            <span>{ultimo.detalle}</span>
            {ultimo.extra && <em>{ultimo.extra}</em>}
            {ultimo.code && <code>{ultimo.code}</code>}
            {modo === 'aviso' && ultimo.ok && ultimo.piezaId && (
              <div className="escaner-acciones">
                <button type="button" className="btn" onClick={() => decidirAviso('utilizado')}>La he montado</button>
                <button type="button" className="btn" onClick={() => decidirAviso('a_devolver')}>No la he usado</button>
              </div>
            )}
            {modo === 'devolver' && ultimo.ok && ultimo.piezaId && (
              <div className="escaner-acciones">
                <button type="button" className="btn" onClick={() => meterEnBulto(ultimo.piezaId)}>
                  {bultoSel === 'nuevo' || !(borrador?.bultos || []).some((b) => b.id === bultoSel) ? 'Meter en un bulto nuevo' : `Meter en el bulto ${labelBulto((borrador?.bultos || []).find((b) => b.id === bultoSel), (borrador?.bultos || []).length)}`}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setUltimo(null)}>No devolver</button>
              </div>
            )}
            {modo === 'devolver' && ultimo.info && ultimo.ubicacion?.estado === 'borrador' && ultimo.ubicacion.bultoId !== bultoSel && bultoSel && bultoSel !== 'nuevo' && (
              <div className="escaner-acciones">
                <button type="button" className="btn" onClick={() => meterEnBulto(ultimo.piezaId)}>
                  Mover al bulto {labelBulto((borrador?.bultos || []).find((b) => b.id === bultoSel), (borrador?.bultos || []).length)}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="escaner-trabajo">
      <p className="escaner-ayuda">
        {modo === 'recibir' && 'Cada pitido tiene que ser la referencia entera. Una lectura a medias no cuenta. Al cerrar, solo las líneas completas pasan a Recibido.'}
        {modo === 'aviso' && 'Escanea la pieza y di si la has montado o si sobra. No cambia de estado hasta que pulses un botón.'}
        {modo === 'devolver' && 'Elige el bulto y escanea. Si la pieza ya está en uno, te dice cuál. No pasa a Devuelto hasta que envíes los bultos.'}
      </p>

      {modo === 'aviso' && (
        <label className="escaner-aviso">
          Aviso de hoy
          <select value={avisoSel} onChange={(e) => setAvisoSel(e.target.value)}>
            <option value="">El de la factura</option>
            {avisosHoy.map((a) => {
              const id = String(a.aviso ?? a.orden ?? '')
              return <option key={id} value={id}>{id}{a.cliente?.nombre ? ` · ${a.cliente.nombre}` : ''}</option>
            })}
          </select>
        </label>
      )}

      {modo === 'recibir' && (
        <>
          <label className="escaner-aviso">
            Factura
            <select value={factura} onChange={(e) => setFactura(e.target.value)}>
              <option value="">Todo lo que está en Pedido</option>
              {facturasPedido.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
          <div className="escaner-resumen">
            <span>{contadas} de {esperadas} unidades</span>
            <span>{completas} línea{completas === 1 ? '' : 's'} completa{completas === 1 ? '' : 's'}</span>
          </div>
          <ul className="escaner-lista">
            {lineasPedido.length === 0 && <li className="vacio">No hay piezas en Pedido.</li>}
            {lineasPedido.map((r) => {
              const n = conteo[r.id] || 0
              const q = unidades(r)
              const lista = n >= q
              return (
                <li key={r.id} className={lista ? 'lista' : ''}>
                  <div>
                    <strong>{r.material}</strong>
                    <span>{r.descripcion || 'Sin descripción'}</span>
                  </div>
                  <em>{Math.min(n, q)}/{q}</em>
                </li>
              )
            })}
          </ul>
          <button type="button" className="btn escaner-principal" onClick={cerrarRecepcion} disabled={!completas}>
            Cerrar recepción
          </button>
        </>
      )}

      {modo === 'devolver' && (
        <>
          <div className="escaner-bultos">
            {(borrador?.bultos || []).map((b) => (
              <button
                key={b.id}
                type="button"
                className={bultoSel === b.id ? 'btn-sm active' : 'btn-sm'}
                onClick={() => setBultoSel(b.id)}
              >
                Bulto {labelBulto(b, borrador.bultos.length)} · {(b.items || []).length}
              </button>
            ))}
            <button
              type="button"
              className={bultoSel === 'nuevo' || !(borrador?.bultos || []).length ? 'btn-sm active' : 'btn-sm'}
              onClick={() => setBultoSel('nuevo')}
            >
              + Bulto
            </button>
          </div>
          <div className="escaner-resumen">
            <span>{sinEmbalar.length} sin bulto</span>
            <span>{(borrador?.bultos || []).reduce((n, b) => n + (b.items || []).length, 0)} ya embaladas</span>
          </div>
          <ul className="escaner-lista">
            {sinEmbalar.length === 0 && <li className="vacio">No queda ninguna pieza en A devolver fuera de un bulto.</li>}
            {sinEmbalar.map((r) => (
              <li key={r.id}>
                <div>
                  <strong>{r.material}</strong>
                  <span>{r.descripcion || 'Sin bulto'}</span>
                </div>
                <em>sin bulto</em>
              </li>
            ))}
          </ul>
          <button type="button" className="btn-sm" onClick={onIrDevoluciones}>Ver bultos en Devoluciones</button>
        </>
      )}

      {msg && <p className="escaner-msg">{msg}</p>}
      {msg.includes('envíes los bultos') && (
        <button type="button" className="btn-sm" onClick={onIrDevoluciones}>Ir a devoluciones</button>
      )}
      </div>
    </div>
  )
}
