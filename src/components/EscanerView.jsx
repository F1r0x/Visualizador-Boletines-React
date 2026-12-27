import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listRecambios, aplicarCambiosEstado, setEstadoRecambio, labelEstado, etiquetaUnidad } from '../utils/recambios'
import { idsRecambiosEnDevolucionesActivas, buscarEnBultos, meterPiezaEnBulto, listDevoluciones, labelBulto } from '../utils/devoluciones'
import { unidades, validarCodigo } from '../utils/escaner'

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

function mismoAviso(a, b) {
  const x = String(a || '').trim()
  const y = String(b || '').trim()
  if (!x || !y) return false
  if (x === y) return true
  if (/^\d+$/.test(x) && /^\d+$/.test(y)) return String(Number(x)) === String(Number(y))
  return false
}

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

  const numerosAviso = useMemo(() => {
    const set = new Set()
    for (const a of avisos || []) {
      const n = String(a.aviso ?? '').trim()
      if (n) set.add(n)
    }
    for (const r of todas) {
      const n = String(r.aviso || '').trim()
      if (n) set.add(n)
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))
  }, [avisos, todas])

  const elegirAviso = (pieza) => {
    if (avisoRef.current) return avisoRef.current
    if (pieza?.aviso) return String(pieza.aviso)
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
      const sel = String(avisoRef.current || '').trim()
      const marcables = new Set(['en_furgoneta', 'recibido', 'pedido', 'a_devolver'])
      const opciones = matches
        .map((r) => {
          const ubi = buscarEnBultos(r.id)
          const aviso = r.aviso || r.utilizado_en_aviso || ''
          const delSel = !sel || mismoAviso(aviso, sel)
          return {
            id: r.id,
            material: r.material,
            aviso,
            estado: r.estado,
            factura: r.factura || '',
            descripcion: r.descripcion || '',
            unidad: etiquetaUnidad(r),
            bulto: ubi ? `bulto ${ubi.label}${ubi.estado !== 'borrador' ? ' (enviado)' : ''}` : '',
            marcable: delSel && !ubi && marcables.has(r.estado),
          }
        })
        .sort((a, b) => {
          const peso = (op) => (op.estado === 'a_devolver' && !op.bulto ? 0 : op.bulto || op.estado === 'en_bulto' ? 1 : 2)
          if (peso(a) !== peso(b)) return peso(a) - peso(b)
          const av = String(a.aviso).localeCompare(String(b.aviso), 'es', { numeric: true })
          if (av) return av
          return String(a.unidad).localeCompare(String(b.unidad), 'es', { numeric: true })
        })

      if (!opciones.length) {
        setUltimo({
          ok: false,
          code,
          titulo: code,
          detalle: 'Este código no coincide con ninguna referencia de las facturas.',
        })
        return
      }

      const sueltas = opciones.filter((op) => op.estado === 'a_devolver' && !op.bulto).length
      const enBulto = opciones.filter((op) => op.bulto).length
      const ajenas = sel ? opciones.filter((op) => !mismoAviso(op.aviso, sel)).length : 0
      const resumen = [
        `${opciones.length} pieza${opciones.length === 1 ? '' : 's'}`,
        `${sueltas} a devolver sin bulto`,
        `${enBulto} ya en un bulto`,
        ajenas && ajenas === opciones.length ? `ninguna es del boletín ${sel}` : '',
      ].filter(Boolean).join(' · ')
      const unica = opciones.length === 1 ? opciones[0] : null
      const texto = (op) => [
        `Boletín ${op.aviso || 'sin número'}`,
        op.unidad ? `pieza ${op.unidad}` : '',
        labelEstado(op.estado),
        op.bulto || (op.estado === 'a_devolver' ? 'sin bulto' : ''),
      ].filter(Boolean).join(' · ')
      const todasAjenas = Boolean(sel && ajenas === opciones.length)
      setUltimo({
        ok: !todasAjenas,
        info: Boolean(todasAjenas || (unica && unica.bulto)),
        code,
        titulo: opciones[0].material || code,
        detalle: unica
          ? (unica.bulto
            ? `Boletín ${unica.aviso || 'sin número'}. Ya está en el ${unica.bulto}.`
            : (unica.descripcion || 'Sin descripción'))
          : resumen,
        extra: unica ? texto(unica) : 'Elige la unidad. Las que ya están en un bulto lo indican.',
        piezaId: unica?.marcable ? unica.id : null,
        marcable: Boolean(unica?.marcable),
        estado: unica?.estado,
        avisoPieza: unica?.aviso || '',
        opciones: opciones.length > 1 ? opciones : null,
      })
      return
    }

    const libres = matches
      .filter((r) => !buscarEnBultos(r.id) && ['a_devolver', 'recibido', 'en_furgoneta'].includes(r.estado))
      .sort((a, b) => (Number(a.unidad) || 1) - (Number(b.unidad) || 1) || ordenPieza(a.estado) - ordenPieza(b.estado))
    const hit = libres[0]
    if (!hit) {
      const otra = matches[0]
      const ubi = otra ? buscarEnBultos(otra.id) : null
      let detalle = 'Este código no coincide con ninguna referencia de las facturas.'
      if (ubi) {
        const enviada = ubi.estado !== 'borrador' ? ' Esa devolución ya se envió.' : ''
        detalle = `Ya está guardada en el bulto ${ubi.label}.${enviada}`
      } else if (otra?.estado === 'en_bulto') detalle = 'Figura como En bulto, pero no está en ninguno ahora mismo.'
      else if (otra?.estado === 'utilizado') detalle = 'Esa pieza está montada. No entra en la devolución.'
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
      extra: `${etiquetaUnidad(hit) ? `Pieza ${etiquetaUnidad(hit)}. ` : ''}${libres.length} pendiente${libres.length === 1 ? '' : 's'} de esta referencia. No pasa a Devuelto. Elige el bulto y métela.`,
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
      setMsg(estado === 'utilizado' ? `Montada en el boletín ${aviso || '—'}.` : 'Marcada como a devolver.')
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
          ? `Ya estaba en el ${donde}. Sigue en En bulto hasta que envíes la devolución.`
          : res.movido
            ? `Movida al ${donde}. Sigue en En bulto hasta que envíes la devolución.`
            : `Metida en el ${donde}. Pasa a En bulto hasta que envíes la devolución.`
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
            {ultimo.opciones?.length > 1 && (
              <div className="escaner-opciones">
                {ultimo.opciones.map((op) => (
                  <button
                    key={op.id}
                    type="button"
                    className={`btn-sm${op.bulto ? ' embalada' : ''}${op.estado === 'a_devolver' && !op.bulto ? ' suelta' : ''}${ultimo.piezaId === op.id ? ' active' : ''}`}
                    onClick={() => setUltimo((u) => ({
                      ...u,
                      piezaId: op.marcable ? op.id : null,
                      marcable: op.marcable,
                      avisoPieza: op.aviso,
                      estado: op.estado,
                      detalle: op.bulto
                        ? `Boletín ${op.aviso || 'sin número'}. Ya está en el ${op.bulto}.`
                        : (op.descripcion || u.detalle),
                      extra: [`Boletín ${op.aviso || 'sin número'}`, op.unidad ? `pieza ${op.unidad}` : '', labelEstado(op.estado), op.bulto || (op.estado === 'a_devolver' ? 'sin bulto' : '')].filter(Boolean).join(' · '),
                    }))}
                  >
                    Boletín {op.aviso || 'sin número'}{op.unidad ? ` · ${op.unidad}` : ''} · {labelEstado(op.estado)}{op.bulto ? ` · ${op.bulto}` : op.estado === 'a_devolver' ? ' · sin bulto' : ''}
                  </button>
                ))}
              </div>
            )}
            {ultimo.code && <code>{ultimo.code}</code>}
            {modo === 'aviso' && ultimo.marcable && ultimo.piezaId && (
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
        {modo === 'aviso' && 'Escribe el boletín si ya sabes en cuál estás. Si no, al escanear verás el número y, si hay varias piezas iguales, eliges cuál.'}
        {modo === 'devolver' && 'Elige el bulto y escanea. Si la pieza ya está en uno, te dice cuál. No pasa a Devuelto hasta que envíes los bultos.'}
      </p>

      {modo === 'aviso' && (
        <label className="escaner-aviso">
          Boletín en el que estás
          <input
            list="escaner-boletines"
            value={avisoSel}
            onChange={(e) => setAvisoSel(e.target.value.trim())}
            placeholder="Número, o déjalo vacío"
            inputMode="numeric"
            autoComplete="off"
          />
          <datalist id="escaner-boletines">
            {numerosAviso.map((n) => <option key={n} value={n} />)}
          </datalist>
          <span>{avisoSel ? `Solo marca piezas del boletín ${avisoSel}.` : 'Sin boletín fijo. Si hay varias, eliges cuál.'}</span>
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
                    <strong>{r.material}{etiquetaUnidad(r) ? ` · ${etiquetaUnidad(r)}` : ''}</strong>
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
                  <strong>{r.material}{etiquetaUnidad(r) ? ` · ${etiquetaUnidad(r)}` : ''}</strong>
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
