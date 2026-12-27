import { useState, useEffect, useMemo, useCallback } from 'react'
import { listRecambios, ESTADO_COLOR, labelEstado } from '../utils/recambios'
import {
  listDevoluciones,
  getDevolucion,
  crearDevolucion,
  deleteDevolucion,
  addBulto,
  removeBulto,
  sacarPiezaDelBulto,
  moveItemToBulto,
  hacerBultoPropio,
  efectuarDevolucion,
  setItemPagado,
  marcarTodosPagados,
  labelBulto,
  totalBultos,
  statsDevolucion,
  listadoPendientePago,
  DEV_ESTADO_LABEL,
  idsRecambiosEnDevolucionesActivas,
  applyRemoteDevoluciones,
  sincronizarEstadoConBultos,
} from '../utils/devoluciones'
import {
  isSupabaseConfigured,
  cloudUpsertDevolucionesBatch,
  cloudListDevoluciones,
  cloudDeleteDevolucion,
} from '../utils/devolucionesCloud'
import { cloudListAbonos, cloudDeleteAbono } from '../utils/abonosCloud'
import VerificarAbonoPdf from './VerificarAbonoPdf'

function money(n) {
  if (n == null || Number.isNaN(Number(n))) return '—'
  return Number(n).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })
}

function fmtDate(s) {
  if (!s) return '—'
  try {
    return new Date(s).toLocaleString('es-ES')
  } catch {
    return String(s)
  }
}

function mesClave(fecha) {
  if (!fecha) return ''
  const s = String(fecha).trim()
  const dot = s.match(/^(\d{2})\.(\d{2})\.(\d{4})/)
  if (dot) return `${dot[3]}-${dot[2]}`
  const iso = s.match(/^(\d{4})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}`
  const d = new Date(s)
  if (!Number.isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  }
  return ''
}

function labelMes(ym) {
  if (!ym) return 'Sin fecha'
  const [y, m] = ym.split('-')
  const nombres = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
  const i = Number(m) - 1
  return `${nombres[i] || m} ${y}`
}

function abonosUnicos(rows) {
  const map = new Map()
  for (const a of rows || []) {
    const key = String(a.numero || '').trim()
    if (!key) continue
    const prev = map.get(key)
    const ta = Date.parse(a.actualizado || '') || 0
    const tb = prev ? (Date.parse(prev.actualizado || '') || 0) : -1
    if (!prev || ta >= tb) map.set(key, a)
  }
  return [...map.values()].sort((a, b) => String(b.numero).localeCompare(String(a.numero)))
}

export default function DevolucionesView({ onChange }) {
  const [tick, setTick] = useState(0)
  const [selectedId, setSelectedId] = useState(null)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')
  const [tab, setTab] = useState('lista')
  const [abonos, setAbonos] = useState(null)
  const [filtroMesAbono, setFiltroMesAbono] = useState('')
  const [abonoAbierto, setAbonoAbierto] = useState(null)

  const onQuitarAbono = async (a) => {
    const numero = a?.numero
    if (!numero) return
    const otros = abonosLista.filter((x) => x.numero !== numero)
    const sigue = new Set()
    for (const o of otros) {
      for (const p of o.piezas || []) {
        if (p.coincidio && p.recambio_id) sigue.add(String(p.recambio_id))
      }
    }
    const revertir = (a.piezas || [])
      .filter((p) => p.coincidio && p.recambio_id && !sigue.has(String(p.recambio_id)))
      .map((p) => String(p.recambio_id))
    const aviso = revertir.length
      ? `¿Quitar la factura ${numero}? Se borra del registro y ${revertir.length} pieza(s) que solo ella había cobrado vuelven a pendiente de pago.`
      : `¿Quitar la factura ${numero} del registro?`
    if (!window.confirm(aviso)) return
    setError('')
    try {
      if (isSupabaseConfigured) await cloudDeleteAbono(numero)
      for (const d of listDevoluciones()) {
        for (const b of d.bultos || []) {
          for (const it of b.items || []) {
            if (!it.pagado || !revertir.includes(String(it.recambio_id))) continue
            setItemPagado(d.id, it.recambio_id, false)
          }
        }
      }
      if (isSupabaseConfigured && revertir.length) await pushCloud()
      if (abonoAbierto === numero) setAbonoAbierto(null)
      setAbonos((rows) => (rows || []).filter((x) => x.numero !== numero))
      setMsg(`Factura ${numero} eliminada.`)
      refresh()
    } catch (e) {
      setError(e.message || String(e))
    }
  }

  const refresh = useCallback(() => {
    setTick((t) => t + 1)
    onChange?.()
  }, [onChange])

  const pushCloud = useCallback(async () => {
    if (!isSupabaseConfigured) return
    try {
      const res = await cloudUpsertDevolucionesBatch(listDevoluciones())
      setMsg((m) => m || `Nube: ${res.upserted} devolución(es) sincronizadas.`)
    } catch (e) {
      console.warn('[devoluciones push]', e)
      setError(`Error nube: ${e.message || e}`)
    }
  }, [])

  const pullCloud = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setMsg('Supabase no configurado.')
      return
    }
    try {
      const remote = await cloudListDevoluciones()
      const res = applyRemoteDevoluciones(remote)
      sincronizarEstadoConBultos()
      setMsg(`Nube: ${res.remote} remotas · total local ${res.total}.`)
      refresh()
    } catch (e) {
      setError(`Error nube: ${e.message || e}`)
    }
  }, [refresh])

  useEffect(() => {
    if (tab !== 'abonos' || !isSupabaseConfigured) return
    let cancelled = false
    cloudListAbonos()
      .then((rows) => { if (!cancelled) setAbonos(rows) })
      .catch((e) => { if (!cancelled) setError(e.message || String(e)) })
    return () => { cancelled = true }
  }, [tab, tick])

  useEffect(() => {
    const onEv = () => setTick((t) => t + 1)
    window.addEventListener('boletines-devoluciones-changed', onEv)
    window.addEventListener('boletines-recambios-changed', onEv)
    return () => {
      window.removeEventListener('boletines-devoluciones-changed', onEv)
      window.removeEventListener('boletines-recambios-changed', onEv)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (!isSupabaseConfigured) return
      try {
        const remote = await cloudListDevoluciones()
        if (cancelled) return
        if (remote.length) applyRemoteDevoluciones(remote)
        sincronizarEstadoConBultos()
        if (!cancelled) {
          setTick((t) => t + 1)
          if (remote.length) setMsg(`Sincronizado desde nube: ${remote.length} devolución(es).`)
        }
      } catch (e) {
        if (!cancelled) console.warn('[devoluciones pull]', e)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const devoluciones = useMemo(() => listDevoluciones(), [tick])
  const selected = useMemo(
    () => (selectedId ? getDevolucion(selectedId) : null),
    [selectedId, tick]
  )
  const pendientesPago = useMemo(() => listadoPendientePago(), [tick])
  const abonosLista = useMemo(() => abonosUnicos(abonos), [abonos])
  const mesesAbono = useMemo(() => {
    const set = new Set(abonosLista.map((a) => mesClave(a.fecha)).filter(Boolean))
    return [...set].sort().reverse()
  }, [abonosLista])
  const abonosMes = useMemo(() => {
    if (!filtroMesAbono) return abonosLista
    return abonosLista.filter((a) => mesClave(a.fecha) === filtroMesAbono)
  }, [abonosLista, filtroMesAbono])
  const resumenAbonos = useMemo(() => {
    const piezasVistas = new Map()
    let importe = 0
    let sinCruce = 0
    for (const a of abonosLista) {
      importe += Math.abs(Number(a.importe) || 0)
      for (const p of a.piezas || []) {
        if (!p.coincidio) {
          sinCruce += 1
          continue
        }
        const id = p.recambio_id ? String(p.recambio_id) : ''
        if (!id) continue
        const prev = piezasVistas.get(id)
        if (prev) prev.facturas.add(a.numero)
        else piezasVistas.set(id, { material: p.material, facturas: new Set([a.numero]), valor: Math.abs(Number(p.valor_neto) || 0) })
      }
    }
    const repetidas = [...piezasVistas.values()].filter((p) => p.facturas.size > 1)
    const pendienteImporte = pendientesPago.reduce((n, it) => n + Math.abs(Number(it.valor_neto) || 0), 0)
    return {
      importe,
      cobradas: piezasVistas.size,
      sinCruce,
      repetidas,
      pendienteImporte,
    }
  }, [abonosLista, pendientesPago])

  const onCrear = () => {
    setError('')
    setMsg('')
    try {
      const d = crearDevolucion({ vacia: true })
      setSelectedId(d.id)
      setMsg('Devolución creada, sin bultos. Elige + Bulto y escanea las piezas una a una.')
      refresh()
      pushCloud()
    } catch (e) {
      setError(e.message || String(e))
    }
  }

  const onEfectuar = () => {
    if (!selected) return
    const st = statsDevolucion(selected)
    if (
      !window.confirm(
        `¿Enviar los bultos?\n${st.bultos} bulto(s), ${st.piezas} pieza(s), ${money(st.valor)}.\nHasta ahora están en «En bulto». Al enviarlas pasarán a «Devuelto».`
      )
    ) {
      return
    }
    setError('')
    try {
      efectuarDevolucion(selected.id)
      setMsg('Bultos enviados. Las piezas en «En bulto» han pasado a «Devuelto». Cuando llegue el ingreso, márcalas como pagadas.')
      refresh()
      pushCloud()
    } catch (e) {
      setError(e.message || String(e))
    }
  }

  const onDelete = () => {
    if (!selected) return
    if (!window.confirm('¿Eliminar esta devolución en borrador?')) return
    try {
      const id = selected.id
      deleteDevolucion(id)
      setSelectedId(null)
      refresh()
      if (isSupabaseConfigured) {
        cloudDeleteDevolucion(id).catch((e) => console.warn('[dev cloud del]', e))
      }
    } catch (e) {
      setError(e.message || String(e))
    }
  }

  return (
    <div className="dev-wrap">
      <div className="dev-toolbar">
        <div>
          <h3 className="dev-title">Devoluciones a BSH</h3>
          <p className="dev-sub">
            Agrupa piezas “A devolver” en bultos (1/N). Al guardarlas pasan a «En bulto».
            Cuando envías los bultos pasan a «Devuelto».
          </p>
        </div>
        <div className="dev-toolbar-actions">
          <button
            type="button"
            className={`btn-sm${tab === 'lista' ? ' primary' : ''}`}
            onClick={() => setTab('lista')}
          >
            Devoluciones
          </button>
          <button
            type="button"
            className={`btn-sm${tab === 'pagos' ? ' primary' : ''}`}
            onClick={() => setTab('pagos')}
          >
            Pendiente de pago ({pendientesPago.length})
          </button>
          <button
            type="button"
            className={`btn-sm${tab === 'verificar' ? ' primary' : ''}`}
            onClick={() => setTab('verificar')}
          >
            Verificar abono PDF
          </button>
          <button
            type="button"
            className={`btn-sm${tab === 'abonos' ? ' primary' : ''}`}
            onClick={() => setTab('abonos')}
          >
            Abonos{abonos ? ` (${abonosLista.length})` : ''}
          </button>
          <button
            type="button"
            className="btn-sm"
            disabled={!isSupabaseConfigured}
            onClick={pullCloud}
            title="Cargar devoluciones desde Supabase"
          >
            Cargar de nube
          </button>
          <button
            type="button"
            className="btn-sm primary"
            disabled={!isSupabaseConfigured}
            onClick={() => {
              pushCloud().then(() => setMsg('Devoluciones guardadas en la nube.'))
            }}
            title="Guardar devoluciones en Supabase"
          >
            Guardar en nube
          </button>
          <button
            type="button"
            className="btn-sm primary"
            onClick={onCrear}
            title="Crea la devolución vacía. Las piezas no entran en un bulto hasta que las escanees."
          >
            Nueva devolución
          </button>
        </div>
      </div>

      {error && <div className="rec-error">{error}</div>}
      {msg && <div className="rec-import-msg">{msg}</div>}

      {tab === 'abonos' ? (
        <div className="dev-bultos">
          <p className="dev-sub">
            Cada factura de abono sale una sola vez. El importe no se suma dos veces si el mismo
            número llega otra vez, y una pieza que esté en dos facturas se cuenta solo una.
          </p>
          {!isSupabaseConfigured && <div className="rec-empty">Supabase no configurado.</div>}
          {isSupabaseConfigured && abonos && abonosLista.length === 0 && (
            <div className="rec-empty">Todavía no hay ningún abono registrado.</div>
          )}
          {abonosLista.length > 0 && (
            <>
              <div className="dev-abono-resumen">
                <span><em>Facturas</em><strong>{abonosLista.length}</strong></span>
                <span><em>Abonado</em><strong>{money(resumenAbonos.importe)}</strong></span>
                <span><em>Cobradas</em><strong>{resumenAbonos.cobradas}</strong></span>
                <span><em>Sin cobrar</em><strong>{pendientesPago.length}</strong><small>{money(resumenAbonos.pendienteImporte)}</small></span>
              </div>
              {resumenAbonos.repetidas.length > 0 && (
                <div className="rec-error">
                  Estas piezas están en más de una factura y no se han sumado dos veces:{' '}
                  {resumenAbonos.repetidas.map((p) => `${p.material} (${[...p.facturas].join(', ')})`).join(' · ')}
                </div>
              )}
              <div className="rec-facturas dev-abono-lista">
                <div className="rec-facturas-head" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <h4 style={{ margin: 0 }}>Facturas de abono</h4>
                  <select
                    className="filter-select"
                    value={filtroMesAbono}
                    onChange={(e) => setFiltroMesAbono(e.target.value)}
                    title="Filtrar abonos por mes"
                  >
                    <option value="">Todos los meses ({abonosLista.length})</option>
                    {mesesAbono.map((m) => (
                      <option key={m} value={m}>
                        {labelMes(m)} ({abonosLista.filter((a) => mesClave(a.fecha) === m).length})
                      </option>
                    ))}
                  </select>
                </div>
                <ul>
                  {abonosMes.map((a) => {
                    const cob = (a.piezas || []).filter((p) => p.coincidio).length
                    const sin = (a.piezas || []).filter((p) => !p.coincidio).length
                    const abierto = abonoAbierto === a.numero
                    return (
                      <li key={a.numero} className="dev-abono-fila">
                        <button
                          type="button"
                          className={`dev-abono-factura${abierto ? ' abierto' : ''}`}
                          onClick={() => setAbonoAbierto(abierto ? null : a.numero)}
                        >
                          <span className="dev-abono-num">{a.numero}</span>
                          <span className="dev-abono-meta">{a.fecha || 'sin fecha'}</span>
                          <span className="dev-abono-imp">{money(a.importe)}</span>
                          <span className="dev-abono-meta">{a.num_piezas || (a.piezas || []).length} pza</span>
                          <span className={`dev-abono-tag${cob > 0 ? ' ok' : ''}`}>{cob} cobradas</span>
                          {sin > 0 && <span className="dev-abono-tag warn">{sin} sin cruce</span>}
                        </button>
                        <button
                          type="button"
                          className="btn-sm btn-danger"
                          onClick={() => onQuitarAbono(a)}
                        >
                          Quitar
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {abonosMes.length === 0 && <p className="rec-sub">No hay abonos en ese mes.</p>}
              </div>
              {abonoAbierto && abonosMes.some((a) => a.numero === abonoAbierto) && (
                <div className="dev-bulto">
                  <div className="dev-bulto-head">
                    <strong>Abono {abonoAbierto}</strong>
                  </div>
                  <ul className="dev-bulto-items">
                    {(abonosMes.find((a) => a.numero === abonoAbierto)?.piezas || []).map((p, i) => (
                      <li key={`${abonoAbierto}-${p.recambio_id || i}`}>
                        <div className="dev-item-main">
                          <span className="dev-mat">
                            {p.material || '—'}
                            {Number(p.cantidad) > 1 ? ` · ×${p.cantidad}` : ''}
                          </span>
                          <span>{money(p.valor_neto)}</span>
                          <span className="dev-badge-pago" style={{ background: p.coincidio ? '#14b8a6' : '#f59e0b' }}>
                            {p.coincidio ? 'Cobrada' : 'Sin cruce'}
                          </span>
                        </div>
                        <div className="dev-item-meta">
                          {p.descripcion || ''}
                          {p.aviso ? ` · Boletín ${p.aviso}` : ''}
                          {p.factura_compra ? ` · Fact. compra ${p.factura_compra}` : ''}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
          <div className="dev-pagos" style={{ marginTop: '1rem' }}>
            <h4 style={{ margin: '0 0 0.35rem' }}>Aún sin cobrar</h4>
            <p className="dev-sub">
              Piezas de bultos ya enviados que todavía no aparecen en ninguna factura de abono.
            </p>
            {pendientesPago.length === 0 ? (
              <div className="rec-empty">No queda ninguna pieza de un bulto enviado sin cobrar.</div>
            ) : (
              <ul className="dev-pago-list">
                {pendientesPago.map((it) => (
                  <li key={`${it.devolucion_id}-${it.recambio_id}`}>
                    <div className="dev-pago-main">
                      <strong>{it.material || '—'}</strong>
                      <span className="dev-badge-bulto">{it.bulto_label}</span>
                      <span>{money(it.valor_neto)}</span>
                    </div>
                    <div className="dev-pago-meta">
                      {it.descripcion || ''}
                      {it.factura ? ` · Fact. ${it.factura}` : ''}
                      {it.aviso ? ` · Aviso ${it.aviso}` : ''}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : tab === 'verificar' ? (
        <VerificarAbonoPdf
          onApplied={(n) => {
            setMsg(`${n} pieza(s) marcadas como pagadas a partir de la factura rectificativa.`)
            refresh()
            pushCloud()
          }}
        />
      ) : tab === 'pagos' ? (
        <div className="dev-pagos">
          <p className="dev-sub">
            Lista de piezas ya devueltas pendientes de que BSH abone el importe. Márcalas cuando
            cuadres el ingreso.
          </p>
          {pendientesPago.length === 0 ? (
            <div className="rec-empty">No hay piezas pendientes de pago.</div>
          ) : (
            <ul className="dev-pago-list">
              {pendientesPago.map((it) => (
                <li key={`${it.devolucion_id}-${it.recambio_id}`}>
                  <div className="dev-pago-main">
                    <strong>{it.material || '—'}</strong>
                    <span className="dev-badge-bulto">{it.bulto_label}</span>
                    <span>{money(it.valor_neto)}</span>
                  </div>
                  <div className="dev-pago-meta">
                    {it.descripcion || ''}
                    {it.factura ? ` · Fact. ${it.factura}` : ''}
                    {it.aviso ? ` · Aviso ${it.aviso}` : ''}
                    {it.fecha_efectuada ? ` · Devuelto ${fmtDate(it.fecha_efectuada)}` : ''}
                  </div>
                  <button
                    type="button"
                    className="btn-sm primary"
                    onClick={() => {
                      try {
                        setItemPagado(it.devolucion_id, it.recambio_id, true)
                        refresh()
                        pushCloud()
                      } catch (e) {
                        setError(e.message || String(e))
                      }
                    }}
                  >
                    Marcar pagado
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className={selected ? 'dev-layout has-selection' : 'dev-layout'}>
          <div className="dev-list-panel">
            {devoluciones.length === 0 ? (
              <div className="rec-empty">
                Aún no hay devoluciones. Marca piezas como “A devolver” y pulsa Nueva devolución.
              </div>
            ) : (
              <ul className="dev-list">
                {devoluciones.map((d) => {
                  const st = statsDevolucion(d)
                  return (
                    <li key={d.id}>
                      <button
                        type="button"
                        className={`dev-list-item${selectedId === d.id ? ' active' : ''}`}
                        onClick={() => setSelectedId(d.id)}
                      >
                        <div className="dev-list-top">
                          <span className={`dev-estado dev-estado-${d.estado}`}>
                            {DEV_ESTADO_LABEL[d.estado] || d.estado}
                          </span>
                          <span>
                            {st.bultos} bulto(s) · {st.piezas} pza · {money(st.valor)}
                          </span>
                        </div>
                        <div className="dev-list-meta">{fmtDate(d.creado)}</div>
                        {d.estado !== 'borrador' && st.pendientesPago > 0 && (
                          <div className="dev-list-meta">
                            Pendiente pago: {st.pendientesPago} · Pagadas: {st.pagadas}
                          </div>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <div className="dev-detail">
            <button type="button" className="btn-sm dev-back" onClick={() => setSelectedId(null)}>
              ← Lista
            </button>
            {!selected ? (
              <div className="rec-empty">Selecciona una devolución o crea una nueva.</div>
            ) : (
              <DevolucionDetail
                key={selected.id + '-' + tick}
                dev={selected}
                onRefresh={() => {
                  refresh()
                  pushCloud()
                }}
                onError={setError}
                onMsg={setMsg}
                onEfectuar={onEfectuar}
                onDelete={onDelete}
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function DevolucionDetail({ dev, onRefresh, onError, onMsg, onEfectuar, onDelete }) {
  const st = statsDevolucion(dev)
  const total = totalBultos(dev)
  const editable = dev.estado === 'borrador'
  const enBultos = new Set()
  for (const b of dev.bultos || []) {
    for (const it of b.items || []) enBultos.add(String(it.recambio_id))
  }
  const sinBulto = editable
    ? listRecambios().filter((r) => r.estado === 'a_devolver' && !enBultos.has(String(r.id)) && !idsRecambiosEnDevolucionesActivas().includes(r.id))
    : []

  return (
    <>
      <div className="dev-detail-header">
        <div>
          <h4>
            Devolución{' '}
            <span className={`dev-estado dev-estado-${dev.estado}`}>
              {DEV_ESTADO_LABEL[dev.estado]}
            </span>
          </h4>
          <p className="dev-sub">
            {st.bultos} bulto(s) · {st.piezas} pieza(s) · {money(st.valor)}
            {dev.fecha_efectuada ? ` · Efectuada ${fmtDate(dev.fecha_efectuada)}` : ''}
          </p>
        </div>
        <div className="dev-detail-actions">
          {editable && (
            <>
              <button
                type="button"
                className="btn-sm"
                onClick={() => {
                  try {
                    addBulto(dev.id)
                    onRefresh()
                  } catch (e) {
                    onError(e.message || String(e))
                  }
                }}
              >
                + Bulto
              </button>
              <button type="button" className="btn-sm primary" onClick={onEfectuar}>
                Enviar bultos
              </button>
              <button type="button" className="btn-sm btn-danger" onClick={onDelete}>
                Eliminar
              </button>
            </>
          )}
          {dev.estado === 'efectuada' && st.pendientesPago > 0 && (
            <button
              type="button"
              className="btn-sm primary"
              onClick={() => {
                if (!window.confirm('¿Marcar TODAS las piezas de esta devolución como pagadas?')) return
                try {
                  marcarTodosPagados(dev.id)
                  onMsg('Todas las piezas marcadas como pagadas.')
                  onRefresh()
                } catch (e) {
                  onError(e.message || String(e))
                }
              }}
            >
              Marcar todas pagadas
            </button>
          )}
        </div>
      </div>

      <div className="dev-bultos">
        {editable && !(dev.bultos || []).length && (
          <p className="dev-sub">Ningún bulto. Pulsa + Bulto, o en Escanear elige + Bulto y pasa las piezas. No hay ninguno creado de antemano.</p>
        )}
        {editable && sinBulto.length > 0 && (
          <div className="dev-bulto">
            <div className="dev-bulto-head">
              <strong>Sin bulto · {sinBulto.length}</strong>
            </div>
            <ul className="dev-bulto-items">
              {sinBulto.map((r) => (
                <li key={r.id}>
                  <div className="dev-item-main">
                    <span className="dev-mat">
                      {r.material || '—'}
                      {r.unidades_grupo > 1 ? ` · ${r.unidad}/${r.unidades_grupo}` : ''}
                    </span>
                  </div>
                  <div className="dev-item-meta">{r.descripcion || ''}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {(dev.bultos || []).map((b) => (
          <div key={b.id} className="dev-bulto">
            <div className="dev-bulto-head">
              <strong>
                Bulto {labelBulto(b, total)}
                {b.es_pieza_unica ? ' · pieza grande' : ''}
              </strong>
              <span>
                {(b.items || []).length} pza ·{' '}
                {money((b.items || []).reduce((s, it) => s + (Number(it.valor_neto) || 0), 0))}
              </span>
              {editable && (
                <button
                  type="button"
                  className="btn-sm btn-danger"
                  onClick={() => {
                    const n = (b.items || []).length
                    const aviso = n
                      ? `¿Quitar el bulto ${labelBulto(b, total)}?\n${n} pieza(s) volverán a «A devolver». No se quedan en otro bulto.`
                      : `¿Quitar el bulto ${labelBulto(b, total)}?`
                    if (!window.confirm(aviso)) return
                    try {
                      removeBulto(dev.id, b.id)
                      onRefresh()
                    } catch (e) {
                      onError(e.message || String(e))
                    }
                  }}
                >
                  Quitar bulto
                </button>
              )}
            </div>
            <ul className="dev-bulto-items">
              {(b.items || []).map((it) => (
                <li key={it.recambio_id}>
                  <div className="dev-item-main">
                    <span className="dev-mat">
                      {it.material || '—'}
                      {it.unidades_grupo > 1 ? ` · ${it.unidad}/${it.unidades_grupo}` : ''}
                    </span>
                    <span>{money(it.valor_neto)}</span>
                    {!editable && (
                      <span
                        className="dev-badge-pago"
                        style={{ background: it.pagado ? '#14b8a6' : '#f59e0b' }}
                      >
                        {it.pagado ? 'Pagado' : 'Pendiente pago'}
                      </span>
                    )}
                  </div>
                  <div className="dev-item-meta">
                    {it.descripcion || ''}
                    {it.aviso ? ` · Aviso ${it.aviso}` : ''}
                    {it.factura ? ` · Fact. ${it.factura}` : ''}
                  </div>
                  {editable && (
                    <div className="dev-item-actions">
                      <label>
                        Mover a{' '}
                        <select
                          value={b.id}
                          onChange={(e) => {
                            try {
                              moveItemToBulto(dev.id, it.recambio_id, e.target.value)
                              onRefresh()
                            } catch (err) {
                              onError(err.message || String(err))
                            }
                          }}
                        >
                          {(dev.bultos || []).map((bb) => (
                            <option key={bb.id} value={bb.id}>
                              Bulto {labelBulto(bb, total)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        className="btn-sm"
                        onClick={() => {
                          try {
                            hacerBultoPropio(dev.id, it.recambio_id)
                            onRefresh()
                          } catch (err) {
                            onError(err.message || String(err))
                          }
                        }}
                      >
                        Bulto propio
                      </button>
                      <button
                        type="button"
                        className="btn-sm"
                        onClick={() => {
                          try {
                            sacarPiezaDelBulto(dev.id, it.recambio_id)
                            onRefresh()
                          } catch (err) {
                            onError(err.message || String(err))
                          }
                        }}
                      >
                        Sacar
                      </button>
                    </div>
                  )}
                  {!editable && !it.pagado && (
                    <button
                      type="button"
                      className="btn-sm primary"
                      onClick={() => {
                        try {
                          setItemPagado(dev.id, it.recambio_id, true)
                          onRefresh()
                        } catch (err) {
                          onError(err.message || String(err))
                        }
                      }}
                    >
                      Marcar pagado
                    </button>
                  )}
                  {!editable && it.pagado && (
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => {
                        try {
                          setItemPagado(dev.id, it.recambio_id, false)
                          onRefresh()
                        } catch (err) {
                          onError(err.message || String(err))
                        }
                      }}
                    >
                      Desmarcar pago
                    </button>
                  )}
                </li>
              ))}
              {!(b.items || []).length && (
                <li className="dev-item-empty">Bulto vacío — mueve piezas aquí o elimínalo</li>
              )}
            </ul>
          </div>
        ))}
      </div>
    </>
  )
}
