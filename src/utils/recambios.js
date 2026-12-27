/**
 * Gestión de recambios BSH — estados y almacén
 *
 * Estados:
 *   pedido        → facturado / pedido, aún no recibido físicamente
 *   recibido      → material recibido
 *   en_furgoneta  → stock propio (lo guardas)
 *   utilizado     → montado en un aviso / reparación
 *   a_devolver    → sobra, devolver a BSH, todavía sin meter en un bulto
 *   en_bulto      → ya guardada en un bulto, la devolución aún no se ha enviado
 *   devuelto      → ya enviado en una devolución, pendiente de cobro
 *   pagado        → BSH ha abonado el importe
 *   consulta      → incidencia (no llegó, error, reclamación a BSH) — color rojizo
 */

const KEY = 'boletines-recambios-v1'
const MAX_ENTRIES = 2000

export const ESTADOS_RECAMBIO = [
  'pedido',
  'recibido',
  'en_furgoneta',
  'utilizado',
  'a_devolver',
  'en_bulto',
  'devuelto',
  'pagado',
  'consulta',
]

export const ESTADO_LABEL = {
  pedido: 'Pedido',
  recibido: 'Recibido',
  en_furgoneta: 'En furgoneta',
  utilizado: 'Utilizado',
  a_devolver: 'A devolver',
  en_bulto: 'En bulto',
  devuelto: 'Devuelto',
  pagado: 'Pagado',
  consulta: 'Consulta',
}

export const ESTADO_COLOR = {
  pedido: '#0ea5e9',
  recibido: '#3b82f6',
  en_furgoneta: '#8b5cf6',
  utilizado: '#22c55e',
  a_devolver: '#f59e0b',
  en_bulto: '#ea580c',
  devuelto: '#64748b',
  pagado: '#14b8a6',
  consulta: '#ef4444',
}

export const TRANSICIONES = {
  pedido: ['recibido', 'consulta', 'en_furgoneta', 'a_devolver'],
  recibido: ['en_furgoneta', 'utilizado', 'a_devolver', 'en_bulto', 'consulta', 'pedido'],
  en_furgoneta: ['utilizado', 'a_devolver', 'en_bulto', 'recibido', 'consulta'],
  utilizado: ['en_furgoneta', 'a_devolver', 'en_bulto', 'recibido'],
  a_devolver: ['en_bulto', 'en_furgoneta', 'utilizado', 'recibido', 'consulta', 'devuelto'],
  en_bulto: ['devuelto', 'a_devolver'],
  devuelto: ['pagado', 'a_devolver', 'en_bulto'],
  pagado: ['devuelto'],
  consulta: ['pedido', 'recibido', 'en_furgoneta', 'utilizado', 'a_devolver', 'en_bulto'],
}

export function puedeCambiarEstado(desde, hacia) {
  if (!desde || desde === hacia) return true
  if (!ESTADOS_RECAMBIO.includes(hacia)) return false
  const destinos = TRANSICIONES[desde]
  if (!destinos) return false
  return destinos.includes(hacia)
}

export function labelEstado(estado) {
  return ESTADO_LABEL[estado] || estado || '—'
}

function uid() {
  return `rec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`
}

function loadAll() {
  try {
    const raw = localStorage.getItem(KEY)
    const arr = raw ? JSON.parse(raw) : []
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function saveAll(list) {
  const arr = Array.isArray(list) ? list.slice(0, MAX_ENTRIES) : []
  const next = JSON.stringify(arr)
  let prev = null
  try { prev = localStorage.getItem(KEY) } catch { /* ignore */ }
  if (prev === next) return arr
  localStorage.setItem(KEY, next)
  try {
    window.dispatchEvent(new CustomEvent('boletines-recambios-changed'))
  } catch {
    /* ignore */
  }
  return arr
}

export function etiquetaUnidad(r) {
  const n = Math.round(Number(r?.unidades_grupo) || 0)
  const u = Math.round(Number(r?.unidad) || 0)
  if (n > 1 && u > 0) return `${u}/${n}`
  return ''
}

function partirImporte(valor, n) {
  if (valor == null || valor === '' || !Number.isFinite(Number(valor))) return Array(n).fill(null)
  const cents = Math.round(Number(valor) * 100)
  const base = Math.trunc(cents / n)
  let rest = cents - base * n
  return Array.from({ length: n }, () => {
    const extra = rest > 0 ? 1 : 0
    rest -= extra
    return (base + extra) / 100
  })
}

function partirRecambio(item) {
  const n = Math.round(Number(item?.cantidad) || 1)
  if (n <= 1) return [item]
  const baseKey = String(item.key || item.id).replace(/\|u\d+$/, '')
  const neto = partirImporte(item.valor_neto, n)
  const bruto = partirImporte(item.valor_bruto, n)
  const dto = partirImporte(item.descuento_importe, n)
  const pesoTotal = Number(item.peso_kg)
  return Array.from({ length: n }, (_, i) => {
    const u = i + 1
    return {
      ...item,
      id: u === 1 ? item.id : `${item.id}-u${u}`,
      key: `${baseKey}|u${u}`,
      cantidad: 1,
      unidad: u,
      unidades_grupo: n,
      grupo: baseKey,
      valor_neto: neto[i],
      valor_bruto: bruto[i],
      descuento_importe: dto[i],
      peso_kg: Number.isFinite(pesoTotal) ? Math.round((pesoTotal / n) * 1000) / 1000 : item.peso_kg,
    }
  })
}

function repartirBultosPartidos(reemplazos) {
  if (!reemplazos.length) return
  const KEY_DEV = 'boletines-devoluciones-v1'
  let list = []
  try {
    list = JSON.parse(localStorage.getItem(KEY_DEV) || '[]')
  } catch {
    list = []
  }
  if (!Array.isArray(list) || !list.length) return
  const porId = new Map(reemplazos.map((r) => [String(r.desde), r.partes]))
  let changed = false
  const next = list.map((d) => {
    let toca = false
    const bultos = (d.bultos || []).map((b) => {
      const items = []
      for (const it of b.items || []) {
        const partes = porId.get(String(it.recambio_id))
        if (!partes) {
          items.push(it)
          continue
        }
        toca = true
        const ya = new Set(items.map((x) => String(x.recambio_id)))
        for (const p of partes) {
          if (ya.has(String(p.id))) continue
          items.push({
            ...it,
            recambio_id: p.id,
            cantidad: 1,
            valor_neto: p.valor_neto,
            unidad: p.unidad,
            unidades_grupo: p.unidades_grupo,
          })
          ya.add(String(p.id))
        }
      }
      return toca ? { ...b, items } : b
    })
    if (!toca) return d
    changed = true
    return { ...d, bultos }
  })
  if (!changed) return
  localStorage.setItem(KEY_DEV, JSON.stringify(next))
  try {
    window.dispatchEvent(new CustomEvent('boletines-devoluciones-changed'))
  } catch {
    /* ignore */
  }
}

let expandiendo = false

/** Una línea con cantidad 5 pasa a ser 5 piezas de cantidad 1. */
export function expandirUnidadesGuardadas() {
  if (expandiendo) return { partidos: 0 }
  const list = loadAll()
  if (!list.some((r) => Math.round(Number(r.cantidad) || 1) > 1)) return { partidos: 0 }
  expandiendo = true
  try {
    const byId = new Map()
    const reemplazos = []
    for (const item of list) {
      const n = Math.round(Number(item.cantidad) || 1)
      if (n <= 1) {
        if (!byId.has(item.id)) byId.set(item.id, item)
        continue
      }
      const partes = partirRecambio(item)
      reemplazos.push({ desde: item.id, partes })
      for (const p of partes) byId.set(p.id, p)
    }
    saveAll([...byId.values()])
    repartirBultosPartidos(reemplazos)
    return { partidos: reemplazos.length }
  } finally {
    expandiendo = false
  }
}

export function listRecambios() {
  expandirUnidadesGuardadas()
  return loadAll()
}

export function getRecambio(id) {
  return loadAll().find((r) => r.id === id) || null
}

export function lineaKey(lin, facturaNum) {
  const fac = facturaNum || lin?.factura || ''
  const pos = lin?.pos != null ? String(lin.pos) : ''
  const mat = lin?.material || ''
  return `${fac}|${pos}|${mat}`
}

function normalizeAviso(v) {
  if (v == null || v === '') return null
  return String(v).trim()
}

export function importFromFacturaPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Payload de factura inválido')
  }
  const factura = payload.factura || {}
  const facturaNum = factura.numero || factura.num || null
  const fechaFactura = factura.fecha || null
  const albaran = factura.albaran || null
  let lineas = Array.isArray(payload.lineas) ? payload.lineas : []
  if (!lineas.length && Array.isArray(payload.pedidos)) {
    for (const p of payload.pedidos) {
      if (Array.isArray(p.lineas)) lineas = lineas.concat(p.lineas)
    }
  }
  const existing = loadAll()
  const byKey = new Map(existing.map((r) => [r.key, r]))
  let added = 0
  let skipped = 0
  const now = new Date().toISOString()
  for (const lin of lineas) {
    const key = lineaKey(lin, facturaNum)
    const ya = byKey.has(key) || [...byKey.keys()].some((k) => k.startsWith(`${key}|u`))
    if (ya) {
      skipped += 1
      continue
    }
    const estado = ESTADOS_RECAMBIO.includes(lin.estado) ? lin.estado : 'pedido'
    const item = {
      id: uid(),
      key,
      origen: 'factura',
      factura: facturaNum,
      fecha_factura: fechaFactura,
      albaran,
      pos: lin.pos ?? null,
      cantidad: lin.cantidad ?? 1,
      material: lin.material || null,
      descripcion: lin.descripcion || null,
      peso_kg: lin.peso_kg ?? null,
      precio_unidad: lin.precio_unidad ?? null,
      valor_bruto: lin.valor_bruto ?? null,
      descuento_pct: lin.descuento_pct ?? null,
      descuento_importe: lin.descuento_importe ?? null,
      valor_neto: lin.valor_neto ?? null,
      pedido_bsh: lin.pedido_bsh || null,
      fecha_pedido: lin.fecha_pedido || null,
      pedido_cliente: lin.pedido_cliente || null,
      servicio: lin.servicio || null,
      aviso: normalizeAviso(lin.aviso),
      pedido_sufijo: lin.pedido_sufijo || null,
      estado,
      utilizado_en_aviso: normalizeAviso(lin.utilizado_en_aviso || lin.aviso),
      notas: lin.notas || '',
      historial_estados: [{ estado, en: now, origen: 'import' }],
      creado: now,
      actualizado: now,
    }
    for (const parte of partirRecambio(item)) {
      existing.unshift(parte)
      byKey.set(parte.key, parte)
      added += 1
    }
  }
  saveAll(existing)
  return { added, skipped, total: existing.length, factura: facturaNum }
}

/**
 * Alta manual de un recambio (sin factura / sin boletín).
 * Obligatorios: material (código) y descripcion (nombre).
 * Resto opcional. Entra en el mismo flujo de estados y devoluciones.
 */
export function createRecambioManual(datos = {}) {
  const material = String(datos.material || '').trim()
  const descripcion = String(datos.descripcion || '').trim()
  if (!material) throw new Error('El código de pieza (material) es obligatorio.')
  if (!descripcion) throw new Error('El nombre / descripción de la pieza es obligatorio.')

  const estado = ESTADOS_RECAMBIO.includes(datos.estado) ? datos.estado : 'recibido'
  const now = new Date().toISOString()
  const id = uid()
  const key = `manual|${material}|${id}`

  const qty = datos.cantidad != null ? Number(datos.cantidad) || 1 : 1
  let valorNeto = null
  if (datos.valor_neto != null && datos.valor_neto !== '') {
    valorNeto = Number(datos.valor_neto)
  } else if (datos.precio_unidad != null && datos.precio_unidad !== '') {
    valorNeto = Number(datos.precio_unidad) * qty
  }

  const item = {
    id,
    key,
    origen: 'manual',
    factura: datos.factura ? String(datos.factura).trim() : null,
    fecha_factura: datos.fecha_factura || null,
    albaran: datos.albaran || null,
    pos: datos.pos != null ? Number(datos.pos) : null,
    cantidad: qty,
    material,
    descripcion,
    peso_kg:
      datos.peso_kg != null && datos.peso_kg !== '' ? Number(datos.peso_kg) : null,
    precio_unidad:
      datos.precio_unidad != null && datos.precio_unidad !== ''
        ? Number(datos.precio_unidad)
        : null,
    valor_bruto:
      datos.valor_bruto != null && datos.valor_bruto !== ''
        ? Number(datos.valor_bruto)
        : null,
    descuento_pct: null,
    descuento_importe: null,
    valor_neto: valorNeto,
    pedido_bsh: datos.pedido_bsh ? String(datos.pedido_bsh).trim() : null,
    fecha_pedido: datos.fecha_pedido || null,
    pedido_cliente: datos.pedido_cliente || null,
    servicio: datos.servicio || null,
    aviso: datos.aviso ? String(datos.aviso).trim() : null,
    pedido_sufijo: null,
    estado,
    utilizado_en_aviso: datos.aviso ? String(datos.aviso).trim() : null,
    notas: datos.notas || '',
    historial_estados: [{ estado, en: now, origen: 'manual' }],
    creado: now,
    actualizado: now,
  }

  const list = loadAll()
  for (const parte of partirRecambio(item)) {
    list.unshift(parte)
  }
  saveAll(list)
  return qty > 1 ? list.find((r) => r.id === id) || item : item
}

export function aplicarCambiosEstado(cambios) {
  const list = listRecambios().map((r) => ({ ...r }))
  const byId = new Map(list.map((r, i) => [String(r.id), i]))
  const now = new Date().toISOString()
  const planned = []

  for (const c of cambios || []) {
    if (!c?.id || !c.estado) continue
    if (!ESTADOS_RECAMBIO.includes(c.estado)) {
      throw new Error(`Estado no válido: ${c.estado}`)
    }
    const i = byId.get(String(c.id))
    if (i == null) throw new Error('Pieza no encontrada en el almacén')
    const actual = list[i]
    if (actual.estado === c.estado) continue
    if (!c.forzar && !puedeCambiarEstado(actual.estado, c.estado)) {
      throw new Error(
        `No se puede pasar «${actual.material || actual.id}» de «${labelEstado(actual.estado)}» a «${labelEstado(c.estado)}»`
      )
    }
    planned.push({ i, estado: c.estado, origen: c.origen || 'manual' })
  }

  if (!planned.length) return []

  for (const p of planned) {
    const actual = list[p.i]
    const hist = Array.isArray(actual.historial_estados) ? [...actual.historial_estados] : []
    hist.push({ estado: p.estado, en: now, origen: p.origen })
    list[p.i] = {
      ...actual,
      estado: p.estado,
      historial_estados: hist,
      actualizado: now,
    }
  }
  saveAll(list)
  return planned.map((p) => list[p.i])
}

export function setEstadoRecambio(id, nuevoEstado, opts = {}) {
  if (!ESTADOS_RECAMBIO.includes(nuevoEstado)) {
    throw new Error(`Estado no válido: ${nuevoEstado}`)
  }

  const list = listRecambios()
  const i = list.findIndex((r) => r.id === id)
  if (i < 0) return null

  const actual = list[i]
  if (!puedeCambiarEstado(actual.estado, nuevoEstado)) {
    throw new Error(
      `No se puede pasar de «${labelEstado(actual.estado)}» a «${labelEstado(nuevoEstado)}»`
    )
  }

  const now = new Date().toISOString()
  const hist = Array.isArray(actual.historial_estados) ? [...actual.historial_estados] : []
  hist.push({ estado: nuevoEstado, en: now, origen: opts.origen || 'manual' })
  list[i] = {
    ...actual,
    estado: nuevoEstado,
    historial_estados: hist,
    actualizado: now,
    ...(opts.patch || {}),
  }
  saveAll(list)
  return list[i]
}

export function marcarEnFurgoneta(id, opts) {
  return setEstadoRecambio(id, 'en_furgoneta', opts)
}
export function marcarUtilizado(id, opts) {
  return setEstadoRecambio(id, 'utilizado', opts)
}
export function marcarADevolver(id, opts) {
  return setEstadoRecambio(id, 'a_devolver', opts)
}
export function marcarRecibido(id, opts) {
  return setEstadoRecambio(id, 'recibido', opts)
}
export function marcarPedido(id, opts) {
  return setEstadoRecambio(id, 'pedido', opts)
}
export function marcarConsulta(id, opts) {
  return setEstadoRecambio(id, 'consulta', opts)
}

export function updateRecambio(id, patch = {}) {
  const list = listRecambios()
  const i = list.findIndex((r) => r.id === id)
  if (i < 0) return null
  const now = new Date().toISOString()
  list[i] = { ...list[i], ...patch, id: list[i].id, actualizado: now }
  saveAll(list)
  return list[i]
}

export function deleteRecambio(id) {
  saveAll(listRecambios().filter((r) => r.id !== id))
  import('./recambiosCloud')
    .then(({ isSupabaseConfigured, cloudDeleteRecambio }) => {
      if (!isSupabaseConfigured || !id) return
      return cloudDeleteRecambio(id)
    })
    .catch((e) => console.warn('[cloud delete recambio]', e))
}

export function deleteByFactura(facturaNum) {
  const fac = String(facturaNum || '')
  saveAll(listRecambios().filter((r) => String(r.factura || '') !== fac))
  import('./recambiosCloud')
    .then(({ isSupabaseConfigured, cloudDeleteRecambiosByFactura }) => {
      if (!isSupabaseConfigured || !fac) return
      return cloudDeleteRecambiosByFactura(fac)
    })
    .catch((e) => console.warn('[cloud delete factura]', e))
}

export function recambiosPorEstado(estado) {
  return listRecambios().filter((r) => r.estado === estado)
}

export function recambiosPorAviso(avisoOrNum) {
  const a = String(avisoOrNum || '')
  return listRecambios().filter(
    (r) => String(r.aviso || '') === a || String(r.utilizado_en_aviso || '') === a
  )
}

export function recambiosPorFactura(facturaNum) {
  const f = String(facturaNum || '')
  return listRecambios().filter((r) => String(r.factura || '') === f)
}

export function recambiosPorMaterial(ref) {
  const m = String(ref || '')
  return listRecambios().filter((r) => String(r.material || '') === m)
}

export function listadoADevolver() {
  return recambiosPorEstado('a_devolver')
}

export function listadoConsulta() {
  return recambiosPorEstado('consulta')
}

export function listadoPedidosPendientes() {
  return recambiosPorEstado('pedido')
}

export function listadoStock({ incluirRecibidos = true } = {}) {
  return listRecambios().filter((r) => {
    if (r.estado === 'en_furgoneta') return true
    if (incluirRecibidos && r.estado === 'recibido') return true
    return false
  })
}

export function stockPorMaterial(filtroEstado = null) {
  const list = filtroEstado ? recambiosPorEstado(filtroEstado) : listRecambios()
  const map = new Map()
  for (const r of list) {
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
    g.estados[r.estado] = (g.estados[r.estado] || 0) + (r.cantidad || 1)
  }
  return [...map.values()]
}

export function statsRecambios() {
  const list = listRecambios()
  const by = {
    pedido: 0,
    recibido: 0,
    en_furgoneta: 0,
    utilizado: 0,
    a_devolver: 0,
    en_bulto: 0,
    devuelto: 0,
    pagado: 0,
    consulta: 0,
  }
  let valorStock = 0
  let valorDevolver = 0
  let valorConsulta = 0
  for (const r of list) {
    if (by[r.estado] != null) by[r.estado] += r.cantidad || 1
    if (r.estado === 'en_furgoneta' || r.estado === 'recibido') {
      valorStock += r.valor_neto || 0
    }
    if (r.estado === 'a_devolver') valorDevolver += r.valor_neto || 0
    if (r.estado === 'consulta') valorConsulta += r.valor_neto || 0
  }
  return {
    total: list.length,
    ...by,
    valor_stock: Math.round(valorStock * 100) / 100,
    valor_a_devolver: Math.round(valorDevolver * 100) / 100,
    valor_consulta: Math.round(valorConsulta * 100) / 100,
  }
}

export function accionesDisponibles(recambio) {
  const estado = recambio?.estado || 'pedido'
  const destinos = TRANSICIONES[estado] || []
  return destinos.map((e) => ({
    estado: e,
    label: labelEstado(e),
    color: ESTADO_COLOR[e],
  }))
}

function tsOf(r) {
  const t = Date.parse(r?.actualizado || r?.creado || '')
  return Number.isFinite(t) ? t : 0
}

export function replaceAllRecambios(list) {
  const arr = Array.isArray(list) ? list : []
  saveAll(arr)
  return listRecambios()
}

export function mergeRecambiosLists(localList, remoteList) {
  const local = Array.isArray(localList) ? localList : []
  const remote = Array.isArray(remoteList) ? remoteList : []
  const byKey = new Map()
  const winners = new Map()

  for (const item of [...local, ...remote]) {
    if (!item || !item.id) continue
    if (item.key) {
      const prev = byKey.get(item.key)
      if (!prev || tsOf(item) >= tsOf(prev)) byKey.set(item.key, item)
    }
  }
  for (const item of [...local, ...remote]) {
    if (!item || !item.id) continue
    if (item.key && byKey.has(item.key)) {
      const kWin = byKey.get(item.key)
      if (kWin.id !== item.id) {
        if (tsOf(kWin) >= tsOf(item)) continue
      }
    }
    const prev = winners.get(item.id)
    if (!prev || tsOf(item) > tsOf(prev)) winners.set(item.id, item)
  }
  for (const item of byKey.values()) {
    if (!winners.has(item.id)) {
      const clash = [...winners.values()].find((w) => w.key && w.key === item.key)
      if (clash) {
        if (tsOf(item) > tsOf(clash)) {
          winners.delete(clash.id)
          winners.set(item.id, item)
        }
      } else {
        winners.set(item.id, item)
      }
    }
  }

  return [...winners.values()].sort((a, b) => tsOf(b) - tsOf(a))
}

export function applyRemoteRecambios(remoteList) {
  const merged = mergeRecambiosLists(listRecambios(), remoteList)
  saveAll(merged)
  expandirUnidadesGuardadas()
  return {
    total: merged.length,
    remote: Array.isArray(remoteList) ? remoteList.length : 0,
    local: listRecambios().length,
  }
}
