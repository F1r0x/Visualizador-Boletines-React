/**
 * Devoluciones mensuales de recambios a BSH
 *
 * Flujo:
 *  1. Piezas en estado `a_devolver`
 *  2. Crear devolución y repartir en bultos (1/N, 2/N…)
 *  3. Enviar los bultos (devolución efectuada) → solo entonces las piezas
 *     en `a_devolver` pasan a `devuelto`
 *  4. Cuando llega el ingreso, marcar cada línea como pagada → `pagado`
 */

import {
  listRecambios,
  getRecambio,
  setEstadoRecambio,
  puedeCambiarEstado,
  aplicarCambiosEstado,
  labelEstado,
} from './recambios'

const KEY = 'boletines-devoluciones-v1'
const MAX = 200

function uid(prefix = 'dev') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function now() {
  return new Date().toISOString()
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
  const arr = Array.isArray(list) ? list.slice(0, MAX) : []
  const next = JSON.stringify(arr)
  let prev = null
  try { prev = localStorage.getItem(KEY) } catch { /* ignore */ }
  if (prev === next) return arr
  localStorage.setItem(KEY, next)
  try {
    window.dispatchEvent(new CustomEvent('boletines-devoluciones-changed'))
  } catch {
    /* ignore */
  }
  return arr
}

export const DEV_ESTADOS = ['borrador', 'efectuada', 'cerrada']

export const DEV_ESTADO_LABEL = {
  borrador: 'Borrador',
  efectuada: 'Efectuada',
  cerrada: 'Cerrada (pagada)',
}

export function listDevoluciones() {
  return loadAll().sort((a, b) => String(b.creado || '').localeCompare(String(a.creado || '')))
}

export function getDevolucion(id) {
  return loadAll().find((d) => d.id === id) || null
}

function snapshotItem(recambio) {
  return {
    recambio_id: recambio.id,
    material: recambio.material || null,
    descripcion: recambio.descripcion || null,
    cantidad: 1,
    unidad: recambio.unidad || null,
    unidades_grupo: recambio.unidades_grupo || null,
    valor_neto: recambio.valor_neto ?? null,
    factura: recambio.factura || null,
    aviso: recambio.aviso || recambio.utilizado_en_aviso || null,
    pedido_bsh: recambio.pedido_bsh || null,
    pagado: false,
    fecha_pago: null,
  }
}

export function idsRecambiosEnDevolucionesActivas() {
  const ids = new Set()
  for (const d of loadAll()) {
    if (d.estado === 'cerrada') continue
    for (const b of d.bultos || []) {
      for (const it of b.items || []) {
        if (it.recambio_id) ids.add(it.recambio_id)
      }
    }
  }
  return [...ids]
}

/** Dónde está una pieza dentro de una devolución que aún no está cerrada. */
export function buscarEnBultos(recambioId) {
  const id = String(recambioId || '')
  if (!id) return null
  for (const d of loadAll()) {
    if (d.estado === 'cerrada') continue
    const total = (d.bultos || []).length
    for (const b of d.bultos || []) {
      if ((b.items || []).some((it) => String(it.recambio_id) === id)) {
        return {
          devolucionId: d.id,
          estado: d.estado,
          bultoId: b.id,
          numero: b.numero || 1,
          total,
          label: labelBulto(b, total),
        }
      }
    }
  }
  return null
}

function pasarAEnBulto(recambioId) {
  let rec = getRecambio(recambioId)
  if (!rec || rec.estado === 'en_bulto' || rec.estado === 'devuelto' || rec.estado === 'pagado') return
  if (rec.estado !== 'a_devolver' && puedeCambiarEstado(rec.estado, 'a_devolver')) {
    setEstadoRecambio(rec.id, 'a_devolver', { origen: 'en-bulto' })
    rec = getRecambio(recambioId)
  }
  if (rec && rec.estado !== 'en_bulto' && puedeCambiarEstado(rec.estado, 'en_bulto')) {
    setEstadoRecambio(rec.id, 'en_bulto', { origen: 'en-bulto' })
  }
}

/** Mete la pieza en un bulto del borrador. No pasa a Devuelto. */
export function meterPiezaEnBulto(recambioId, opts = {}) {
  const rec = getRecambio(recambioId)
  if (!rec) throw new Error('Pieza no encontrada')
  if (rec.estado === 'utilizado') throw new Error('Esa pieza está montada. No entra en la devolución.')
  if (rec.estado === 'pedido') throw new Error('Aún figura como Pedido. Recíbela antes de devolverla.')
  if (rec.estado === 'devuelto' || rec.estado === 'pagado') {
    throw new Error('Esa pieza ya está devuelta.')
  }
  const previa = buscarEnBultos(rec.id)
  if (previa && previa.estado !== 'borrador') {
    throw new Error(`Ya está en el bulto ${previa.label} y esa devolución ya se envió.`)
  }
  if (rec.estado !== 'a_devolver' && rec.estado !== 'en_bulto') {
    setEstadoRecambio(rec.id, 'a_devolver', { origen: 'escaner' })
  }

  let dev = loadAll().find((d) => d.estado === 'borrador')
  if (!dev) {
    dev = crearDevolucion({ recambioIds: [rec.id], notas: 'Creada al escanear' })
    pasarAEnBulto(rec.id)
    return { dev, ubicacion: buscarEnBultos(rec.id), creado: true }
  }

  if (opts.nuevo) dev = addBulto(dev.id)
  const actual = getDevolucion(dev.id)
  const bultos = actual?.bultos || []
  let destId = opts.nuevo ? bultos[bultos.length - 1]?.id : opts.bultoId
  if (!destId || !bultos.some((b) => b.id === destId)) destId = bultos[0]?.id
  if (!destId) {
    dev = addBulto(dev.id)
    destId = getDevolucion(dev.id).bultos.slice(-1)[0].id
  }

  const ya = buscarEnBultos(rec.id)
  if (ya?.bultoId === destId) {
    pasarAEnBulto(rec.id)
    return { dev: getDevolucion(dev.id), ubicacion: ya, yaEstaba: true }
  }
  if (ya?.devolucionId === dev.id) {
    dev = moveItemToBulto(dev.id, rec.id, destId)
    pasarAEnBulto(rec.id)
    return { dev, ubicacion: buscarEnBultos(rec.id), movido: true }
  }

  const fresco = getRecambio(rec.id)
  const next = (getDevolucion(dev.id).bultos || []).map((b) => {
    if (b.id !== destId) return b
    return { ...b, items: [...(b.items || []), snapshotItem(fresco)] }
  })
  dev = updateDevolucion(dev.id, { bultos: next })
  pasarAEnBulto(rec.id)
  return { dev, ubicacion: buscarEnBultos(rec.id) }
}

export function crearDevolucion(opts = {}) {
  const vacia = opts.vacia === true || !opts.recambioIds?.length
  let items = []
  if (!vacia) {
    const all = listRecambios()
    const ocupados = new Set(idsRecambiosEnDevolucionesActivas())
    const set = new Set(opts.recambioIds)
    items = all
      .filter((r) => r.estado === 'a_devolver' && !ocupados.has(r.id) && set.has(r.id))
      .map(snapshotItem)
    if (!items.length) {
      throw new Error('No hay piezas en “A devolver” disponibles para una nueva devolución.')
    }
  }

  const dev = {
    id: uid('dev'),
    creado: now(),
    actualizado: now(),
    estado: 'borrador',
    fecha_efectuada: null,
    notas: opts.notas || '',
    bultos: vacia
      ? []
      : [
          {
            id: uid('bulto'),
            numero: 1,
            es_pieza_unica: false,
            notas: '',
            items,
          },
        ],
  }
  const list = loadAll()
  list.unshift(dev)
  saveAll(list)
  for (const it of items) pasarAEnBulto(it.recambio_id)
  return dev
}

/** Mete piezas ya en «a devolver» en el borrador abierto, o crea uno. */
export function añadirPiezasABorrador(recambioIds) {
  const wanted = [...new Set((recambioIds || []).map((id) => String(id)))]
  const ocupados = new Set(idsRecambiosEnDevolucionesActivas().map(String))
  const recs = wanted
    .filter((id) => !ocupados.has(id))
    .map((id) => getRecambio(id))
    .filter((r) => r && r.estado === 'a_devolver')
  if (!recs.length) {
    throw new Error('No hay piezas libres en «A devolver» para meter en el bulto.')
  }
  const borrador = loadAll().find((d) => d.estado === 'borrador')
  if (!borrador) {
    return crearDevolucion({ recambioIds: recs.map((r) => r.id), notas: 'Creada al escanear' })
  }
  const bultos = (borrador.bultos || []).map((b) => ({ ...b, items: [...(b.items || [])] }))
  if (!bultos.length) {
    bultos.push({
      id: uid('bulto'),
      numero: 1,
      es_pieza_unica: false,
      notas: '',
      items: [],
    })
  }
  const ya = new Set()
  for (const b of bultos) {
    for (const it of b.items || []) ya.add(String(it.recambio_id))
  }
  let added = 0
  for (const r of recs) {
    if (ya.has(String(r.id))) continue
    bultos[0].items.push(snapshotItem(r))
    ya.add(String(r.id))
    added += 1
  }
  if (!added) throw new Error('Esas piezas ya están en el bulto.')
  const saved = updateDevolucion(borrador.id, { bultos })
  for (const r of recs) pasarAEnBulto(r.id)
  return saved
}

export function updateDevolucion(id, patch) {
  const list = loadAll()
  const i = list.findIndex((d) => d.id === id)
  if (i < 0) throw new Error('Devolución no encontrada')
  list[i] = {
    ...list[i],
    ...patch,
    id: list[i].id,
    actualizado: now(),
  }
  if (Array.isArray(list[i].bultos)) {
    list[i].bultos = list[i].bultos.map((b, idx) => ({
      ...b,
      numero: idx + 1,
    }))
  }
  saveAll(list)
  return list[i]
}

export function deleteDevolucion(id) {
  const d = getDevolucion(id)
  if (!d) return
  if (d.estado !== 'borrador') {
    throw new Error('Solo se pueden eliminar devoluciones en borrador.')
  }
  saveAll(loadAll().filter((x) => x.id !== id))
  import('./devolucionesCloud')
    .then(({ isSupabaseConfigured, cloudDeleteDevolucion }) => {
      if (!isSupabaseConfigured || !id) return
      return cloudDeleteDevolucion(id)
    })
    .catch((e) => console.warn('[cloud delete devolucion]', e))
}

export function labelBulto(bulto, totalBultosCount) {
  const n = bulto?.numero || 1
  const t = totalBultosCount || 1
  return `${n}/${t}`
}

export function totalBultos(dev) {
  return (dev?.bultos || []).length
}

export function statsDevolucion(dev) {
  let piezas = 0
  let valor = 0
  let pagadas = 0
  let pendientesPago = 0
  for (const b of dev?.bultos || []) {
    for (const it of b.items || []) {
      piezas += it.cantidad || 1
      valor += Number(it.valor_neto) || 0
      if (it.pagado) pagadas += 1
      else pendientesPago += 1
    }
  }
  return {
    bultos: totalBultos(dev),
    piezas,
    valor: Math.round(valor * 100) / 100,
    pagadas,
    pendientesPago,
  }
}

export function addBulto(devId, opts = {}) {
  const d = getDevolucion(devId)
  if (!d) throw new Error('Devolución no encontrada')
  if (d.estado !== 'borrador') throw new Error('Solo se editan bultos en borrador')
  const bultos = [...(d.bultos || [])]
  bultos.push({
    id: uid('bulto'),
    numero: bultos.length + 1,
    es_pieza_unica: Boolean(opts.es_pieza_unica),
    notas: opts.notas || '',
    items: [],
  })
  return updateDevolucion(devId, { bultos })
}

export function removeBulto(devId, bultoId) {
  const d = getDevolucion(devId)
  if (!d) throw new Error('Devolución no encontrada')
  if (d.estado !== 'borrador') throw new Error('Solo se editan bultos en borrador')
  const removed = (d.bultos || []).find((b) => b.id === bultoId)
  if (!removed) throw new Error('Bulto no encontrado')
  const bultos = (d.bultos || []).filter((b) => b.id !== bultoId)
  const saved = updateDevolucion(devId, { bultos })
  soltarPiezas(removed.items || [])
  return saved
}

/** Quita una pieza del borrador. Vuelve a «A devolver» porque ya no está en ningún bulto. */
export function sacarPiezaDelBulto(devId, recambioId) {
  const d = getDevolucion(devId)
  if (!d) throw new Error('Devolución no encontrada')
  if (d.estado !== 'borrador') throw new Error('Solo se editan bultos en borrador')
  const id = String(recambioId || '')
  let found = null
  const bultos = (d.bultos || []).map((b) => {
    const items = []
    for (const it of b.items || []) {
      if (String(it.recambio_id) === id) found = it
      else items.push(it)
    }
    return { ...b, items }
  })
  if (!found) throw new Error('Pieza no encontrada en esta devolución')
  const saved = updateDevolucion(devId, { bultos })
  soltarPiezas([found])
  return saved
}

function soltarPiezas(items) {
  for (const it of items || []) {
    const r = getRecambio(it.recambio_id)
    if (!r || buscarEnBultos(r.id)) continue
    if (r.estado === 'en_bulto' && puedeCambiarEstado(r.estado, 'a_devolver')) {
      setEstadoRecambio(r.id, 'a_devolver', { origen: 'fuera-de-bulto' })
    }
  }
}

export function moveItemToBulto(devId, recambioId, bultoIdDestino) {
  const d = getDevolucion(devId)
  if (!d) throw new Error('Devolución no encontrada')
  if (d.estado !== 'borrador') throw new Error('Solo se editan bultos en borrador')

  let item = null
  const bultos = (d.bultos || []).map((b) => {
    const items = []
    for (const it of b.items || []) {
      if (it.recambio_id === recambioId) item = it
      else items.push(it)
    }
    return { ...b, items }
  })
  if (!item) throw new Error('Pieza no encontrada en esta devolución')

  const dest = bultos.find((b) => b.id === bultoIdDestino)
  if (!dest) throw new Error('Bulto destino no encontrado')
  dest.items = [...dest.items, item]

  return updateDevolucion(devId, { bultos })
}

export function hacerBultoPropio(devId, recambioId) {
  const d = getDevolucion(devId)
  if (!d) throw new Error('Devolución no encontrada')
  if (d.estado !== 'borrador') throw new Error('Solo se editan bultos en borrador')

  let item = null
  const bultos = (d.bultos || []).map((b) => {
    const items = []
    for (const it of b.items || []) {
      if (it.recambio_id === recambioId) item = it
      else items.push(it)
    }
    return { ...b, items }
  })
  if (!item) throw new Error('Pieza no encontrada')

  bultos.push({
    id: uid('bulto'),
    numero: bultos.length + 1,
    es_pieza_unica: true,
    notas: 'Pieza grande / bulto propio',
    items: [item],
  })
  const cleaned = bultos.filter((b) => (b.items || []).length > 0)
  return updateDevolucion(devId, { bultos: cleaned.length ? cleaned : bultos })
}

export function efectuarDevolucion(devId) {
  const d = getDevolucion(devId)
  if (!d) throw new Error('Devolución no encontrada')
  if (d.estado !== 'borrador') throw new Error('La devolución ya fue efectuada')

  const vacios = (d.bultos || []).filter((b) => !(b.items || []).length)
  if (vacios.length) {
    throw new Error('Hay bultos vacíos. Elimínalos o añade piezas antes de efectuar.')
  }
  if (!(d.bultos || []).length) throw new Error('No hay bultos')

  const errores = []
  const cambios = []

  for (const b of d.bultos) {
    for (const it of b.items || []) {
      const r = getRecambio(it.recambio_id)
      if (!r) {
        errores.push(`Pieza ${it.material || it.recambio_id} no encontrada en el almacén`)
        continue
      }
      if (r.estado === 'devuelto' || r.estado === 'pagado') continue
      if (r.estado === 'en_bulto' || r.estado === 'a_devolver') {
        cambios.push({
          id: r.id,
          estado: 'devuelto',
          origen: `devolucion:${devId}`,
        })
      } else {
        errores.push(
          `${it.material || it.recambio_id} está en «${labelEstado(r.estado)}», no en «En bulto». No se envía el bulto y no se cambia ninguna pieza.`
        )
      }
    }
  }

  if (errores.length) {
    throw new Error(
      'No se han enviado los bultos. Ninguna pieza ha cambiado de estado:\n' +
        errores.slice(0, 5).join('\n') +
        (errores.length > 5 ? `\n… y ${errores.length - 5} más` : '')
    )
  }

  if (cambios.length) aplicarCambiosEstado(cambios)

  return updateDevolucion(devId, {
    estado: 'efectuada',
    fecha_efectuada: now(),
    _validado: true,
    _piezas_cambiadas: cambios.length,
  })
}

/**
 * Dentro de un bulto sin enviar el estado es «En bulto».
 * «A devolver» es lo que todavía no se ha guardado en ninguno.
 * «Devuelto» solo si ese bulto ya se envió.
 * Si la línea se partió en unidades después de enviarla, las unidades
 * siguen siendo de ese bulto: no pueden quedarse en «A devolver».
 */
export function sincronizarEstadoConBultos() {
  const devs = loadAll()
  const recs = listRecambios()
  const enBorrador = new Set()
  const destino = new Map()

  for (const d of devs) {
    if (d.estado !== 'borrador') continue
    for (const b of d.bultos || []) {
      for (const it of b.items || []) {
        if (it.recambio_id) enBorrador.add(String(it.recambio_id))
      }
    }
  }

  const anadir = []
  for (const d of devs) {
    if (d.estado !== 'efectuada' && d.estado !== 'cerrada') continue
    for (const b of d.bultos || []) {
      const extra = []
      for (const it of b.items || []) {
        const id = String(it.recambio_id || '')
        if (!id || enBorrador.has(id)) continue
        const want = it.pagado ? 'pagado' : 'devuelto'
        if (destino.get(id) !== 'pagado') destino.set(id, want)
        if (it.unidad || it.unidades_grupo) continue
        for (const r of recs) {
          const rid = String(r.id)
          if (!rid.startsWith(`${id}-u`)) continue
          if (enBorrador.has(rid) || r.estado === 'utilizado') continue
          if (destino.get(rid) !== 'pagado') destino.set(rid, want)
          const yaEnBulto = (b.items || []).some((x) => String(x.recambio_id) === rid)
            || extra.some((x) => String(x.recambio_id) === rid)
          if (!yaEnBulto) {
            extra.push({
              ...it,
              recambio_id: r.id,
              cantidad: 1,
              unidad: r.unidad || null,
              unidades_grupo: r.unidades_grupo || null,
              valor_neto: r.valor_neto ?? it.valor_neto,
              pagado: Boolean(it.pagado),
            })
          }
        }
      }
      if (extra.length) anadir.push({ devId: d.id, bultoId: b.id, extra })
    }
  }

  for (const t of anadir) {
    const d = getDevolucion(t.devId)
    if (!d) continue
    const bultos = (d.bultos || []).map((b) => {
      if (b.id !== t.bultoId) return b
      const ids = new Set((b.items || []).map((it) => String(it.recambio_id)))
      const items = [...(b.items || [])]
      for (const it of t.extra) {
        if (ids.has(String(it.recambio_id))) continue
        items.push(it)
        ids.add(String(it.recambio_id))
      }
      return { ...b, items }
    })
    updateDevolucion(d.id, { bultos })
  }

  const cambios = []
  for (const r of listRecambios()) {
    const id = String(r.id)
    if (destino.has(id) && !enBorrador.has(id)) {
      const want = destino.get(id)
      if (r.estado === 'utilizado') continue
      if (r.estado === want) continue
      if (r.estado === 'pagado') continue
      cambios.push({
        id: r.id,
        estado: want,
        origen: want === 'pagado' ? 'abono-bulto' : 'bultos-enviados',
        forzar: true,
      })
      continue
    }
    if (enBorrador.has(id)) {
      if (r.estado !== 'en_bulto' && puedeCambiarEstado(r.estado, 'en_bulto')) {
        cambios.push({ id: r.id, estado: 'en_bulto', origen: 'en-bulto' })
      }
      continue
    }
    if (r.estado === 'en_bulto') {
      cambios.push({ id: r.id, estado: 'a_devolver', origen: 'fuera-de-bulto' })
      continue
    }
    if (r.estado !== 'devuelto') continue
    const hist = Array.isArray(r.historial_estados) ? r.historial_estados : []
    const last = [...hist].reverse().find((h) => h.estado === 'devuelto')
    const origen = String(last?.origen || '')
    if (!origen.startsWith('devolucion:')) continue
    const dev = devs.find((d) => d.id === origen.slice('devolucion:'.length))
    if (dev && dev.estado === 'borrador') {
      cambios.push({ id: r.id, estado: 'a_devolver', origen: 'bultos-no-enviados' })
    }
  }

  if (!cambios.length) return { changed: 0, reenganchadas: anadir.reduce((n, t) => n + t.extra.length, 0) }
  aplicarCambiosEstado(cambios)
  return { changed: cambios.length, reenganchadas: anadir.reduce((n, t) => n + t.extra.length, 0) }
}

export function setItemPagado(devId, recambioId, pagado = true) {
  const d = getDevolucion(devId)
  if (!d) throw new Error('Devolución no encontrada')
  if (d.estado === 'borrador') {
    throw new Error('Primero debes marcar la devolución como efectuada.')
  }

  const bultos = (d.bultos || []).map((b) => ({
    ...b,
    items: (b.items || []).map((it) => {
      if (it.recambio_id !== recambioId) return it
      return {
        ...it,
        pagado: Boolean(pagado),
        fecha_pago: pagado ? now() : null,
      }
    }),
  }))

  const r = getRecambio(recambioId)
  if (r) {
    try {
      if (pagado && r.estado !== 'pagado') {
        if (r.estado !== 'devuelto' && puedeCambiarEstado(r.estado, 'devuelto')) {
          setEstadoRecambio(recambioId, 'devuelto', { origen: `pago:${devId}` })
        }
        const ahora = getRecambio(recambioId)
        if (ahora && ahora.estado === 'devuelto') {
          setEstadoRecambio(recambioId, 'pagado', { origen: `pago:${devId}` })
        }
      } else if (!pagado && r.estado === 'pagado') {
        setEstadoRecambio(recambioId, 'devuelto', { origen: `pago-revert:${devId}` })
      }
    } catch (e) {
      console.warn('[setItemPagado estado]', e)
    }
  }

  let next = updateDevolucion(devId, { bultos })
  const st = statsDevolucion(next)
  if (st.pendientesPago === 0 && st.piezas > 0) {
    next = updateDevolucion(devId, { estado: 'cerrada' })
  } else if (next.estado === 'cerrada' && st.pendientesPago > 0) {
    next = updateDevolucion(devId, { estado: 'efectuada' })
  }
  return next
}

export function marcarTodosPagados(devId) {
  const d = getDevolucion(devId)
  if (!d) throw new Error('Devolución no encontrada')
  let last = d
  for (const b of d.bultos || []) {
    for (const it of b.items || []) {
      if (!it.pagado) last = setItemPagado(devId, it.recambio_id, true)
    }
  }
  return last
}

export function listadoPendientePago() {
  const out = []
  for (const d of listDevoluciones()) {
    if (d.estado === 'borrador') continue
    for (const b of d.bultos || []) {
      for (const it of b.items || []) {
        if (!it.pagado) {
          out.push({
            ...it,
            devolucion_id: d.id,
            bulto_numero: b.numero,
            bulto_total: totalBultos(d),
            bulto_label: labelBulto(b, totalBultos(d)),
            fecha_efectuada: d.fecha_efectuada,
          })
        }
      }
    }
  }
  return out
}

export function listadoPagados() {
  const out = []
  for (const d of listDevoluciones()) {
    for (const b of d.bultos || []) {
      for (const it of b.items || []) {
        if (it.pagado) {
          out.push({
            ...it,
            devolucion_id: d.id,
            bulto_label: labelBulto(b, totalBultos(d)),
            fecha_efectuada: d.fecha_efectuada,
          })
        }
      }
    }
  }
  return out
}

function tsOf(d) {
  const t = Date.parse(d?.actualizado || d?.creado || '')
  return Number.isFinite(t) ? t : 0
}

export function replaceAllDevoluciones(list) {
  const arr = Array.isArray(list) ? list : []
  saveAll(arr)
  return listDevoluciones()
}

export function mergeDevolucionesLists(localList, remoteList) {
  const map = new Map()
  for (const d of [...(localList || []), ...(remoteList || [])]) {
    if (!d || !d.id) continue
    const prev = map.get(d.id)
    if (!prev || tsOf(d) >= tsOf(prev)) map.set(d.id, d)
  }
  return [...map.values()].sort((a, b) => tsOf(b) - tsOf(a))
}

export function applyRemoteDevoluciones(remoteList) {
  const merged = mergeDevolucionesLists(listDevoluciones(), remoteList)
  saveAll(merged)
  return {
    total: merged.length,
    remote: Array.isArray(remoteList) ? remoteList.length : 0,
  }
}
