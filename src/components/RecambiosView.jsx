import { useState, useEffect, useMemo, useCallback } from 'react'
import {
  listRecambios,
  importFromFacturaPayload,
  setEstadoRecambio,
  updateRecambio,
  deleteRecambio,
  deleteByFactura,
  listadoADevolver,
  listadoConsulta,
  accionesDisponibles,
  ESTADOS_RECAMBIO,
  ESTADO_LABEL,
  ESTADO_COLOR,
  labelEstado,
  createRecambioManual,
} from '../utils/recambios'
import { listDevoluciones, sincronizarEstadoConBultos, buscarEnBultos } from '../utils/devoluciones'
import RecambiosPdfImport from './RecambiosPdfImport'

function formatMoney(n) {
  if (n == null || Number.isNaN(Number(n))) return '—'
  return Number(n).toLocaleString('es-ES', {
    style: 'currency',
    currency: 'EUR',
  })
}

function formatFecha(s) {
  if (!s) return ''
  if (/^\d{2}\.\d{2}\.\d{4}/.test(s)) return s
  try {
    return new Date(s).toLocaleString('es-ES')
  } catch {
    return String(s)
  }
}

function idsEnDevolucionEfectuada() {
  const ids = new Set()
  for (const d of listDevoluciones()) {
    if (d.estado !== 'efectuada' && d.estado !== 'cerrada') continue
    for (const b of d.bultos || []) {
      for (const it of b.items || []) {
        if (it.recambio_id) ids.add(String(it.recambio_id))
      }
    }
  }
  return ids
}

function estadoEfectivoDe(r, idsEnviados) {
  if (!r) return ''
  if (r.estado === 'pagado') return 'pagado'
  if (r.estado === 'devuelto' || (idsEnviados && idsEnviados.has(String(r.id)))) return 'devuelto'
  return r.estado || ''
}

function labelEfectivo(r, idsEnviados) {
  const est = estadoEfectivoDe(r, idsEnviados)
  return est ? labelEstado(est) : '—'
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
  const nombres = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre']
  const i = Number(m) - 1
  return `${nombres[i] || m} ${y}`
}

function colorEfectivo(r, idsEnviados) {
  if (!r) return '#666'
  const est = estadoEfectivoDe(r, idsEnviados)
  return ESTADO_COLOR[est] || '#666'
}

export default function RecambiosView({ onChange }) {
  const [tick, setTick] = useState(0)
  const [importText, setImportText] = useState('')
  const [showImport, setShowImport] = useState(false)
  const [showPdf, setShowPdf] = useState(false)
  const [showManual, setShowManual] = useState(false)
  const [importMsg, setImportMsg] = useState('')
  const [error, setError] = useState('')
  const [filtroEstado, setFiltroEstado] = useState('')
  const [filtroAviso, setFiltroAviso] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [vistaStock, setVistaStock] = useState(false)
  const [notasDraft, setNotasDraft] = useState('')
  const [manualForm, setManualForm] = useState({ material: '', descripcion: '', cantidad: 1, valor_neto: '', estado: 'recibido' })
  const [filtroMes, setFiltroMes] = useState('')

  const refresh = useCallback(() => {
    setTick((t) => t + 1)
    onChange?.()
  }, [onChange])

  useEffect(() => {
    sincronizarEstadoConBultos()
  }, [])

  useEffect(() => {
    const onEv = () => setTick((t) => t + 1)
    window.addEventListener('boletines-recambios-changed', onEv)
    window.addEventListener('boletines-devoluciones-changed', onEv)
    return () => {
      window.removeEventListener('boletines-recambios-changed', onEv)
      window.removeEventListener('boletines-devoluciones-changed', onEv)
    }
  }, [])

  const all = useMemo(() => listRecambios(), [tick])
  const idsEnviados = useMemo(() => idsEnDevolucionEfectuada(), [tick])

  // Solo cuentan como Devuelto las piezas cuyo bulto ya se envió
  // (devolución efectuada o cerrada), no las que siguen en borrador.
  const stats = useMemo(() => {
    const s = {
      total: all.length,
      pedido: 0,
      recibido: 0,
      en_furgoneta: 0,
      utilizado: 0,
      a_devolver: 0,
      en_bulto: 0,
      devuelto: 0,
      pagado: 0,
      consulta: 0,
      valor_stock: 0,
      valor_a_devolver: 0,
      valor_consulta: 0,
    }
    for (const r of all) {
      const qty = Number(r.cantidad) > 0 ? Number(r.cantidad) : 1
      const estado = estadoEfectivoDe(r, idsEnviados)
      if (Object.prototype.hasOwnProperty.call(s, estado)) s[estado] += qty
      const valor = Number(r.valor_neto) || 0
      if (estado === 'en_furgoneta' || estado === 'recibido') s.valor_stock += valor
      if (estado === 'a_devolver') s.valor_a_devolver += valor
      if (estado === 'consulta') s.valor_consulta += valor
    }
    s.valor_stock = Math.round(s.valor_stock * 100) / 100
    s.valor_a_devolver = Math.round(s.valor_a_devolver * 100) / 100
    s.valor_consulta = Math.round(s.valor_consulta * 100) / 100
    return s
  }, [all, idsEnviados])

  const aDevolver = useMemo(() => listadoADevolver().filter((r) => !idsEnviados.has(String(r.id))), [tick, idsEnviados])
  const enConsulta = useMemo(() => listadoConsulta(), [tick])

  const avisosDisponibles = useMemo(() => {
    const set = new Set()
    all.forEach((r) => {
      if (r.aviso) set.add(r.aviso)
      if (r.utilizado_en_aviso) set.add(r.utilizado_en_aviso)
    })
    return [...set].sort()
  }, [all])

  const facturasMeta = useMemo(() => {
    const map = new Map()
    for (const r of all) {
      if (!r.factura) continue
      if (!map.has(r.factura)) {
        map.set(r.factura, {
          factura: r.factura,
          fecha: r.fecha_factura || '',
          mes: mesClave(r.fecha_factura),
          n: 0,
        })
      }
      const g = map.get(r.factura)
      g.n += 1
      if (!g.fecha && r.fecha_factura) {
        g.fecha = r.fecha_factura
        g.mes = mesClave(r.fecha_factura)
      }
    }
    return [...map.values()].sort((a, b) => {
      const ma = a.mes || '0000-00'
      const mb = b.mes || '0000-00'
      if (ma !== mb) return mb.localeCompare(ma)
      return String(b.factura).localeCompare(String(a.factura))
    })
  }, [all])

  const mesesDisponibles = useMemo(() => {
    const set = new Set(facturasMeta.map((f) => f.mes).filter(Boolean))
    return [...set].sort().reverse()
  }, [facturasMeta])

  const facturasFiltradas = useMemo(() => {
    if (!filtroMes) return facturasMeta
    return facturasMeta.filter((f) => f.mes === filtroMes)
  }, [facturasMeta, filtroMes])

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return all.filter((r) => {
      const estadoEfectivo = estadoEfectivoDe(r, idsEnviados)
      if (filtroEstado && estadoEfectivo !== filtroEstado) return false
      if (filtroAviso) {
        const a = filtroAviso
        if (r.aviso !== a && r.utilizado_en_aviso !== a) return false
      }
      if (q) {
        const blob = [
          r.material,
          r.descripcion,
          r.aviso,
          r.utilizado_en_aviso,
          r.factura,
          r.pedido_bsh,
          r.notas,
          labelEfectivo(r, idsEnviados),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!blob.includes(q)) return false
      }
      return true
    })
  }, [all, filtroEstado, filtroAviso, busqueda, idsEnviados])

  const selected = useMemo(
    () => all.find((r) => r.id === selectedId) || null,
    [all, selectedId]
  )

  useEffect(() => {
    setNotasDraft(selected?.notas || '')
  }, [selected?.id, selected?.notas])

  const onImport = () => {
    setError('')
    setImportMsg('')
    try {
      const data = JSON.parse(importText)
      const payload = Array.isArray(data) ? data[0] : data
      const res = importFromFacturaPayload(payload)
      setImportMsg(
        `Importados ${res.added} · omitidos ${res.skipped} (duplicados) · total ${res.total}` +
          (res.factura ? ` · factura ${res.factura}` : '')
      )
      setImportText('')
      setShowImport(false)
      refresh()
    } catch (e) {
      setError(e.message || String(e))
    }
  }

  const cambiarEstado = (id, estado) => {
    setError('')
    try {
      setEstadoRecambio(id, estado)
      refresh()
    } catch (e) {
      setError(e.message || String(e))
    }
  }

  const guardarNotas = () => {
    if (!selected) return
    updateRecambio(selected.id, { notas: notasDraft })
    refresh()
  }

  const onDelete = (id) => {
    if (!window.confirm('¿Eliminar este recambio del listado local?')) return
    deleteRecambio(id)
    if (selectedId === id) setSelectedId(null)
    refresh()
  }

  const onDeleteFactura = (fac) => {
    if (!window.confirm(`¿Eliminar todos los recambios de la factura ${fac}?`)) return
    deleteByFactura(fac)
    setSelectedId(null)
    refresh()
  }

  const onManualSubmit = (e) => {
    e.preventDefault()
    setError('')
    try {
      createRecambioManual(manualForm)
      setManualForm({ material: '', descripcion: '', cantidad: 1, valor_neto: '', estado: 'recibido' })
      setShowManual(false)
      setImportMsg('Recambio añadido manualmente.')
      refresh()
    } catch (err) {
      setError(err.message || String(err))
    }
  }

  return (
    <div className="rec-wrap">
      <div className="rec-toolbar">
        <div>
          <h2 className="rec-title">Recambios / almacén</h2>
          <p className="rec-sub">
            Facturas BSH · estados: Pedido → Recibido → Furgoneta / Utilizado / Devolver · Consulta
            (incidencia). «A devolver» pasa a «Devuelto» solo cuando se envían los bultos.
          </p>
        </div>
        <div className="rec-toolbar-actions">
          <button type="button" className="btn-sm" onClick={() => setShowPdf((v) => !v)}>
            {showPdf ? 'Cerrar PDF' : 'Subir PDF factura'}
          </button>
          <button type="button" className="btn-sm" onClick={() => setShowImport((v) => !v)}>
            {showImport ? 'Cerrar JSON' : 'Importar JSON'}
          </button>
          <button type="button" className="btn-sm" onClick={() => setShowManual((v) => !v)}>
            {showManual ? 'Cerrar manual' : 'Añadir manual'}
          </button>
          <button
            type="button"
            className={`btn-sm${vistaStock ? ' primary' : ''}`}
            onClick={() => setVistaStock((v) => !v)}
          >
            {vistaStock ? 'Ver listado' : 'Vista stock'}
          </button>
        </div>
      </div>

      <div className="rec-stats">
        <button
          type="button"
          className={`rec-stat${filtroEstado === '' ? ' active' : ''}`}
          onClick={() => setFiltroEstado('')}
        >
          <span className="num">{stats.total}</span>
          <span className="label">Total</span>
        </button>
        {ESTADOS_RECAMBIO.map((e) => (
          <button
            key={e}
            type="button"
            className={`rec-stat${filtroEstado === e ? ' active' : ''}`}
            style={{ borderColor: ESTADO_COLOR[e] }}
            onClick={() => setFiltroEstado(filtroEstado === e ? '' : e)}
          >
            <span className="num" style={{ color: ESTADO_COLOR[e] }}>
              {stats[e] || 0}
            </span>
            <span className="label">{ESTADO_LABEL[e]}</span>
          </button>
        ))}
        <div className="rec-stat rec-stat-money">
          <span className="num" style={{ color: ESTADO_COLOR.a_devolver }}>
            {formatMoney(stats.valor_a_devolver)}
          </span>
          <span className="label">A devolver €</span>
        </div>
      </div>

      {error && <div className="rec-error">{error}</div>}
      {importMsg && <div className="rec-import-msg">{importMsg}</div>}

      {showPdf && (
        <RecambiosPdfImport
          onImported={(res) => {
            setImportMsg(`PDF: ${res.added} nuevas, ${res.skipped} duplicadas`)
            setShowPdf(false)
            refresh()
          }}
          onError={setError}
          onStatus={setImportMsg}
        />
      )}

      {showImport && (
        <div className="rec-import">
          <p className="rec-import-hint">
            Pega el JSON de respuesta del webhook de facturas (objeto con factura +
            lineas).
          </p>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={8}
            placeholder='{ "factura": {...}, "lineas": [...] }'
          />
          <div className="rec-import-actions">
            <button type="button" className="btn-sm primary" onClick={onImport}>
              Importar
            </button>
          </div>
        </div>
      )}

      {showManual && (
        <form className="rec-import" onSubmit={onManualSubmit}>
          <p className="rec-import-hint">Alta manual de un recambio (código y descripción obligatorios).</p>
          <div className="rec-manual-grid">
            <input
              placeholder="Código material *"
              value={manualForm.material}
              onChange={(e) => setManualForm({ ...manualForm, material: e.target.value })}
              required
            />
            <input
              placeholder="Descripción *"
              value={manualForm.descripcion}
              onChange={(e) => setManualForm({ ...manualForm, descripcion: e.target.value })}
              required
            />
            <input
              type="number"
              min="1"
              placeholder="Cantidad"
              value={manualForm.cantidad}
              onChange={(e) => setManualForm({ ...manualForm, cantidad: e.target.value })}
            />
            <input
              type="number"
              step="0.01"
              placeholder="Valor neto"
              value={manualForm.valor_neto}
              onChange={(e) => setManualForm({ ...manualForm, valor_neto: e.target.value })}
            />
            <select
              value={manualForm.estado}
              onChange={(e) => setManualForm({ ...manualForm, estado: e.target.value })}
            >
              {ESTADOS_RECAMBIO.map((e) => (
                <option key={e} value={e}>{ESTADO_LABEL[e]}</option>
              ))}
            </select>
          </div>
          <div className="rec-import-actions">
            <button type="submit" className="btn-sm primary">Guardar recambio</button>
          </div>
        </form>
      )}

      <div className="rec-filters">
        <input
          type="search"
          className="search-input"
          placeholder="Buscar material, aviso, factura…"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
        />
        <select
          className="filter-select"
          value={filtroEstado}
          onChange={(e) => setFiltroEstado(e.target.value)}
        >
          <option value="">Todos los estados</option>
          {ESTADOS_RECAMBIO.map((e) => (
            <option key={e} value={e}>
              {ESTADO_LABEL[e]}
            </option>
          ))}
        </select>
        <select
          className="filter-select"
          value={filtroAviso}
          onChange={(e) => setFiltroAviso(e.target.value)}
        >
          <option value="">Todos los avisos</option>
          {avisosDisponibles.map((a) => (
            <option key={a} value={a}>
              Aviso {a}
            </option>
          ))}
        </select>
        {(filtroEstado || filtroAviso || busqueda) && (
          <button
            type="button"
            className="btn-sm"
            onClick={() => {
              setFiltroEstado('')
              setFiltroAviso('')
              setBusqueda('')
            }}
          >
            Limpiar
          </button>
        )}
      </div>

      {aDevolver.length > 0 && filtroEstado !== 'a_devolver' && (
        <div className="rec-banner-devolver">
          <strong>{aDevolver.length}</strong> pieza(s) marcadas para devolver a
          BSH · {formatMoney(stats.valor_a_devolver)}
          <button
            type="button"
            className="btn-sm"
            onClick={() => {
              setFiltroEstado('a_devolver')
              setVistaStock(false)
            }}
          >
            Ver listado
          </button>
        </div>
      )}

      {enConsulta.length > 0 && filtroEstado !== 'consulta' && (
        <div className="rec-banner-consulta">
          <strong>{enConsulta.length}</strong> pieza(s) en consulta / incidencia
          · {formatMoney(stats.valor_consulta || 0)}
          <button
            type="button"
            className="btn-sm"
            onClick={() => {
              setFiltroEstado('consulta')
              setVistaStock(false)
            }}
          >
            Ver incidencias
          </button>
        </div>
      )}

      {vistaStock ? (
        <div className="rec-stock">
          <p className="rec-sub">Agrupado por referencia de material</p>
          {filtrados.length === 0 ? (
            <div className="rec-empty">No hay piezas con los filtros actuales.</div>
          ) : (
            <ul className="rec-stock-list">
              {(() => {
                const map = new Map()
                for (const r of filtrados) {
                  const k = r.material || 'sin_ref'
                  if (!map.has(k)) {
                    map.set(k, {
                      material: r.material,
                      descripcion: r.descripcion,
                      cantidad: 0,
                      valor: 0,
                      estados: {},
                    })
                  }
                  const g = map.get(k)
                  g.cantidad += r.cantidad || 1
                  g.valor += r.valor_neto || 0
                  const est = estadoEfectivoDe(r, idsEnviados)
                  g.estados[est] = (g.estados[est] || 0) + (r.cantidad || 1)
                }
                return [...map.values()].map((g) => (
                  <li key={g.material}>
                    <div className="rec-stock-main">
                      <strong>{g.material}</strong>
                      <span className="rec-qty">×{g.cantidad}</span>
                    </div>
                    <div className="rec-stock-meta">
                      {g.descripcion} · {formatMoney(g.valor)}
                      <br />
                      {Object.entries(g.estados)
                        .map(([e, c]) => `${labelEstado(e)}: ${c}`)
                        .join(' · ')}
                    </div>
                  </li>
                ))
              })()}
            </ul>
          )}
        </div>
      ) : (
        <div className={selected ? 'rec-layout has-selection' : 'rec-layout'}>
          <div className="rec-list-panel">
            {filtrados.length === 0 ? (
              <div className="rec-empty">
                {all.length === 0
                  ? 'Aún no hay recambios. Importa el JSON o el PDF de una factura BSH.'
                  : 'Ningún recambio coincide con los filtros.'}
              </div>
            ) : (
              <ul className="rec-list">
                {filtrados.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      className={`rec-list-item${selectedId === r.id ? ' active' : ''}`}
                      onClick={() => setSelectedId(r.id)}
                    >
                      <div className="rec-list-top">
                        <span
                          className="rec-badge"
                          style={{ background: colorEfectivo(r, idsEnviados) }}
                        >
                          {labelEfectivo(r, idsEnviados)}
                        </span>
                        <span className="rec-mat">{r.material || '—'}</span>
                        {r.aviso && (
                          <span className="rec-aviso">Aviso {r.aviso}</span>
                        )}
                      </div>
                      <p className="rec-desc">{r.descripcion || 'Sin descripción'}</p>
                      <p className="rec-list-meta">
                        {formatMoney(r.valor_neto)} · Fact. {r.factura || '—'}
                        {r.unidades_grupo > 1 ? ` · pieza ${r.unidad}/${r.unidades_grupo}` : ''}
                        {r.pedido_bsh ? ` · Ped. ${r.pedido_bsh}` : ''}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rec-detail">
            <button type="button" className="btn-sm rec-back" onClick={() => setSelectedId(null)}>
              ← Lista
            </button>
            {!selected ? (
              <div className="rec-empty">Selecciona una pieza para ver el detalle y cambiar el estado.</div>
            ) : (
              <>
                <div className="rec-detail-header">
                  <div>
                    <h3 className="rec-detail-title">
                      {selected.material}{' '}
                      <span
                        className="rec-badge"
                        style={{ background: colorEfectivo(selected, idsEnviados) }}
                      >
                        {labelEfectivo(selected, idsEnviados)}
                      </span>
                    </h3>
                    <p className="rec-desc">{selected.descripcion}</p>
                  </div>
                  <button
                    type="button"
                    className="btn-sm btn-danger"
                    onClick={() => onDelete(selected.id)}
                  >
                    Eliminar
                  </button>
                </div>

                <dl className="rec-dl">
                  <dt>Cantidad</dt>
                  <dd>{selected.unidades_grupo > 1 ? `${selected.unidad} de ${selected.unidades_grupo}` : selected.cantidad}</dd>
                  <dt>Valor neto</dt>
                  <dd>{formatMoney(selected.valor_neto)}</dd>
                  <dt>Factura</dt>
                  <dd>{selected.factura || '—'}</dd>
                  <dt>Pedido BSH</dt>
                  <dd>{selected.pedido_bsh || '—'}</dd>
                  <dt>Aviso</dt>
                  <dd>{selected.aviso || selected.utilizado_en_aviso || '—'}</dd>
                  <dt>Fecha factura</dt>
                  <dd>{selected.fecha_factura || '—'}</dd>
                  <dt>Estado real</dt>
                  <dd>{labelEstado(selected.estado)}</dd>
                  {(() => {
                    const ubi = buscarEnBultos(selected.id)
                    if (!ubi) return null
                    const envio = ubi.estado === 'borrador'
                      ? 'Sin enviar'
                      : ubi.estado === 'cerrada'
                        ? 'Cerrada'
                        : 'Enviada'
                    return (
                      <>
                        <dt>Bulto</dt>
                        <dd>Bulto {ubi.label}</dd>
                        <dt>Devolución</dt>
                        <dd>{envio}. Ya está guardada en ese bulto.</dd>
                      </>
                    )
                  })()}
                </dl>

                <div className="rec-actions">
                  <div className="rec-actions-label">Cambiar estado</div>
                  <div className="rec-actions-btns">
                    {accionesDisponibles(selected)
                      .filter((a) => a.estado !== 'en_bulto')
                      .map((a) => (
                      <button
                        key={a.estado}
                        type="button"
                        className="btn-sm"
                        style={{
                          borderColor: a.color,
                          color: a.color,
                        }}
                        onClick={() => cambiarEstado(selected.id, a.estado)}
                      >
                        {a.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rec-field">
                  <label htmlFor="rec-notas">Notas</label>
                  <textarea
                    id="rec-notas"
                    value={notasDraft}
                    onChange={(e) => setNotasDraft(e.target.value)}
                    onBlur={guardarNotas}
                    placeholder="Incidencia, seguimiento con BSH, ubicación…"
                  />
                </div>

                {Array.isArray(selected.historial_estados) &&
                  selected.historial_estados.length > 0 && (
                    <div className="rec-hist">
                      <h4>Historial de estados</h4>
                      <ul>
                        {[...selected.historial_estados].reverse().map((h, i) => (
                          <li key={i}>
                            <span
                              className="rec-badge"
                              style={{ background: ESTADO_COLOR[h.estado] || '#666' }}
                            >
                              {labelEstado(h.estado)}
                            </span>
                            <span className="rec-hist-date">{formatFecha(h.en)}</span>
                            {h.origen && (
                              <span className="rec-hist-origen">{h.origen}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
              </>
            )}
          </div>
        </div>
      )}

      {facturasMeta.length > 0 && (
        <div className="rec-facturas">
          <div className="rec-facturas-head" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <h4 style={{ margin: 0 }}>Facturas importadas</h4>
            <select
              className="filter-select"
              value={filtroMes}
              onChange={(e) => setFiltroMes(e.target.value)}
              title="Filtrar facturas por mes"
            >
              <option value="">Todos los meses ({facturasMeta.length})</option>
              {mesesDisponibles.map((m) => (
                <option key={m} value={m}>
                  {labelMes(m)} ({facturasMeta.filter((f) => f.mes === m).length})
                </option>
              ))}
            </select>
          </div>
          <ul>
            {facturasFiltradas.map((f) => (
              <li key={f.factura}>
                <span>
                  {f.factura}
                  {' · '}
                  {f.fecha || 'sin fecha'}
                  {' · '}
                  {f.n} línea(s)
                </span>
                <button
                  type="button"
                  className="btn-sm btn-danger"
                  onClick={() => onDeleteFactura(f.factura)}
                >
                  Quitar
                </button>
              </li>
            ))}
          </ul>
          {facturasFiltradas.length === 0 && (
            <p className="rec-sub">No hay facturas en ese mes.</p>
          )}
        </div>
      )}
    </div>
  )
}
