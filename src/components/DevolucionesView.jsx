import { useState, useEffect, useMemo, useCallback } from 'react'
import { listRecambios, ESTADO_COLOR, labelEstado } from '../utils/recambios'
import {
  listDevoluciones,
  getDevolucion,
  crearDevolucion,
  deleteDevolucion,
  addBulto,
  removeBulto,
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
import { cloudListAbonos } from '../utils/abonosCloud'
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

export default function DevolucionesView({ onChange }) {
  const [tick, setTick] = useState(0)
  const [selectedId, setSelectedId] = useState(null)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')
  const [tab, setTab] = useState('lista')
  const [abonos, setAbonos] = useState(null)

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
        `¿Enviar los bultos?\n${st.bultos} bulto(s), ${st.piezas} pieza(s), ${money(st.valor)}.\nHasta ahora siguen en «A devolver». Al enviarlas pasarán a «Devuelto».`
      )
    ) {
      return
    }
    setError('')
    try {
      efectuarDevolucion(selected.id)
      setMsg('Bultos enviados. Las piezas en «A devolver» han pasado a «Devuelto». Cuando llegue el ingreso, márcalas como pagadas.')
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
            Agrupa piezas “A devolver” en bultos (1/N). Siguen en «A devolver» hasta que envías
            los bultos; entonces pasan a «Devuelto».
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
            Abonos{abonos ? ` (${abonos.length})` : ''}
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
            Facturas de abono ya procesadas. Cada una guarda el número, las cantidades y las piezas.
          </p>
          {!isSupabaseConfigured && <div className="rec-empty">Supabase no configurado.</div>}
          {isSupabaseConfigured && abonos && abonos.length === 0 && (
            <div className="rec-empty">Todavía no hay ningún abono registrado.</div>
          )}
          {(abonos || []).map((a) => (
            <div key={a.numero} className="dev-bulto">
              <div className="dev-bulto-head">
                <strong>Abono {a.numero}</strong>
                <span>
                  {a.fecha || 'sin fecha'} · {a.num_piezas} pza · {money(a.importe)} · {a.pagadas} pagadas
                </span>
              </div>
              <ul className="dev-bulto-items">
                {(a.piezas || []).map((p, i) => (
                  <li key={`${a.numero}-${p.recambio_id || i}`}>
                    <div className="dev-item-main">
                      <span className="dev-mat">
                        {p.material || '—'}
                        {Number(p.cantidad) > 1 ? ` · ×${p.cantidad}` : ''}
                      </span>
                      <span>{money(p.valor_neto)}</span>
                      <span className="dev-badge-pago" style={{ background: p.coincidio ? '#14b8a6' : '#f59e0b' }}>
                        {p.coincidio ? 'Pagada' : 'Sin cruce'}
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
          ))}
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
              {editable && (dev.bultos || []).length > 1 && (
                <button
                  type="button"
                  className="btn-sm btn-danger"
                  onClick={() => {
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
