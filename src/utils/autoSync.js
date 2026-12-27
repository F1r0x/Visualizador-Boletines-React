/**
 * Sincronización automática nube-first.
 * - Local = caché / modo offline
 * - Nube = fuente de verdad entre dispositivos
 * - Si no hay red, se encola y se sube al recuperar conexión
 * - Conflictos: last-write-wins + fusión de piezas/checklist/adjuntos
 */

import { isSupabaseConfigured, cloudUpsertPreparacion, cloudSyncMeta, cloudSaveBatch, cloudListBatches, cloudLoadBatch } from './db'
import { listPreparaciones, getPreparacion, updatePreparacion } from './preparaciones'
import { isOnline } from './offlineCache'
import { listRecambios, applyRemoteRecambios } from './recambios'
import { cloudListRecambios, cloudUpsertRecambiosBatch } from './recambiosCloud'
import { listDevoluciones, applyRemoteDevoluciones, sincronizarEstadoConBultos } from './devoluciones'
import { cloudListDevoluciones, cloudUpsertDevolucionesBatch } from './devolucionesCloud'

const QUEUE_KEY = 'boletines-sync-queue-v1'
const DEBOUNCE_MS = 900

function loadQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY)
    if (!raw) return { preps: [], meta: false, batches: [], recambios: false, devoluciones: false }
    const q = JSON.parse(raw)
    return {
      preps: Array.isArray(q.preps) ? q.preps : [],
      meta: !!q.meta,
      batches: Array.isArray(q.batches) ? q.batches : [],
      recambios: !!q.recambios,
      devoluciones: !!q.devoluciones,
    }
  } catch {
    return { preps: [], meta: false, batches: [], recambios: false, devoluciones: false }
  }
}

function saveQueue(q) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q))
  } catch {}
}

function enqueuePrep(id) {
  if (!id) return
  const q = loadQueue()
  if (!q.preps.includes(id)) q.preps.push(id)
  saveQueue(q)
}

function enqueueMeta() {
  const q = loadQueue()
  q.meta = true
  saveQueue(q)
}

function enqueueBatch(nombre, avisos) {
  if (!avisos?.length) return
  const q = loadQueue()
  q.batches.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    nombre: nombre || `Boletín ${new Date().toLocaleString('es-ES')}`,
    avisos,
  })
  q.batches = q.batches.slice(-5)
  saveQueue(q)
}

const timers = { prep: new Map(), meta: null, recambios: null, devoluciones: null }

function markQueue(flag) {
  const q = loadQueue()
  q[flag] = true
  saveQueue(q)
}

export function scheduleRecambiosCloudSync() {
  if (!isSupabaseConfigured) return
  markQueue('recambios')
  if (timers.recambios) clearTimeout(timers.recambios)
  timers.recambios = setTimeout(() => {
    timers.recambios = null
    flushRecambios()
  }, DEBOUNCE_MS)
}

export function scheduleDevolucionesCloudSync() {
  if (!isSupabaseConfigured) return
  markQueue('devoluciones')
  if (timers.devoluciones) clearTimeout(timers.devoluciones)
  timers.devoluciones = setTimeout(() => {
    timers.devoluciones = null
    flushDevoluciones()
  }, DEBOUNCE_MS)
}

async function flushRecambios() {
  if (!isSupabaseConfigured) return { ok: false, reason: 'no-config' }
  if (!isOnline()) return { ok: false, reason: 'offline' }
  const local = listRecambios()
  if (!local.length) {
    const q = loadQueue()
    q.recambios = false
    saveQueue(q)
    return { ok: true, skipped: 'empty' }
  }
  try {
    const remote = await cloudListRecambios()
    if (remote.length) applyRemoteRecambios(remote)
    const local = listRecambios()
    if (!local.length) {
      const q = loadQueue()
      q.recambios = false
      saveQueue(q)
      return { ok: true, skipped: 'empty' }
    }
    const res = await cloudUpsertRecambiosBatch(local)
    const q = loadQueue()
    q.recambios = false
    saveQueue(q)
    return { ok: true, count: res.upserted, omitidas: res.omitidas }
  } catch (err) {
    console.warn('[autoSync recambios]', err?.message || err)
    return { ok: false, error: err }
  }
}

async function flushDevoluciones() {
  if (!isSupabaseConfigured) return { ok: false, reason: 'no-config' }
  if (!isOnline()) return { ok: false, reason: 'offline' }
  const local = listDevoluciones()
  if (!local.length) {
    const q = loadQueue()
    q.devoluciones = false
    saveQueue(q)
    return { ok: true, skipped: 'empty' }
  }
  try {
    const remote = await cloudListDevoluciones()
    if (remote.length) applyRemoteDevoluciones(remote)
    const local = listDevoluciones()
    if (!local.length) {
      const q = loadQueue()
      q.devoluciones = false
      saveQueue(q)
      return { ok: true, skipped: 'empty' }
    }
    const res = await cloudUpsertDevolucionesBatch(local)
    const q = loadQueue()
    q.devoluciones = false
    saveQueue(q)
    return { ok: true, count: res.upserted, omitidas: res.omitidas }
  } catch (err) {
    console.warn('[autoSync devoluciones]', err?.message || err)
    return { ok: false, error: err }
  }
}

/** Carga avisos, recambios y devoluciones desde Supabase y deja la nube al día. */
export async function hydrateFromDatabase() {
  if (!isSupabaseConfigured || !isOnline()) return { ok: false }
  const result = { ok: true, avisos: null, batchNombre: '', recambios: 0, devoluciones: 0 }

  const avisosPromise = (async () => {
    try {
      const batches = await cloudListBatches()
      if (batches[0]?.id) {
        result.avisos = await cloudLoadBatch(batches[0].id)
        result.batchNombre = batches[0].nombre || ''
      }
    } catch (err) {
      console.warn('[hydrate avisos]', err?.message || err)
      result.avisosError = err?.message || String(err)
    }
  })()

  const recambiosPromise = (async () => {
    try {
      const remote = await cloudListRecambios()
      if (remote.length) applyRemoteRecambios(remote)
      result.recambios = listRecambios().length
    } catch (err) {
      console.warn('[hydrate recambios]', err?.message || err)
      result.recambiosError = err?.message || String(err)
    }
  })()

  const devolucionesPromise = (async () => {
    try {
      const remote = await cloudListDevoluciones()
      if (remote.length) applyRemoteDevoluciones(remote)
      result.devoluciones = listDevoluciones().length
    } catch (err) {
      console.warn('[hydrate devoluciones]', err?.message || err)
      result.devolucionesError = err?.message || String(err)
    }
  })()

  await Promise.all([recambiosPromise, devolucionesPromise, avisosPromise])

  try {
    const synced = sincronizarEstadoConBultos()
    if (synced.changed) result.estadosAlineados = synced.changed
  } catch (err) {
    console.warn('[hydrate estados bultos]', err?.message || err)
  }

  // La subida de lo ya guardado no bloquea la primera pantalla.
  void (async () => {
    try {
      const piezas = listRecambios()
      if (piezas.length) await cloudUpsertRecambiosBatch(piezas)
    } catch (err) {
      console.warn('[hydrate subir recambios]', err?.message || err)
    }
    try {
      const devs = listDevoluciones()
      if (devs.length) await cloudUpsertDevolucionesBatch(devs)
    } catch (err) {
      console.warn('[hydrate subir devoluciones]', err?.message || err)
    }
  })()

  return result
}

export function schedulePrepCloudSync(prepOrId) {
  const id = typeof prepOrId === 'string' ? prepOrId : prepOrId?.id
  if (!id || !isSupabaseConfigured) return
  enqueuePrep(id)
  const prev = timers.prep.get(id)
  if (prev) clearTimeout(prev)
  timers.prep.set(
    id,
    setTimeout(() => {
      timers.prep.delete(id)
      flushPrep(id)
    }, DEBOUNCE_MS)
  )
}

async function flushPrep(id) {
  if (!isSupabaseConfigured) return { ok: false, reason: 'no-config' }
  if (!isOnline()) return { ok: false, reason: 'offline' }

  const prep = getPreparacion(id)
  if (!prep) {
    const q = loadQueue()
    q.preps = q.preps.filter((x) => x !== id)
    saveQueue(q)
    return { ok: true }
  }
  try {
    const saved = await cloudUpsertPreparacion(prep)
    if (saved && saved._conflict?.winner === 'remote') {
      try {
        updatePreparacion(id, {
          titulo: saved.titulo,
          marca: saved.marca,
          modelo: saved.modelo,
          tipo: saved.tipo,
          avisoRef: saved.avisoRef,
          citaFecha: saved.citaFecha || '',
          citaHora: saved.citaHora || '',
          notas: saved.notas,
          piezas: saved.piezas || [],
          checklist: saved.checklist || [],
          adjuntos: saved.adjuntos || [],
          completada: !!saved.completada,
          completadaEn: saved.completadaEn || '',
          actualizado: saved.actualizado,
        })
      } catch {}
      if (typeof window !== 'undefined' && saved._conflict) {
        window.dispatchEvent(
          new CustomEvent('boletines-conflict-resolved', {
            detail: {
              tipo: 'preparacion',
              id,
              winner: saved._conflict.winner,
              summary: saved._conflict.summary,
            },
          })
        )
      }
    }
    const q = loadQueue()
    q.preps = q.preps.filter((x) => x !== id)
    saveQueue(q)
    return { ok: true, conflict: saved?._conflict }
  } catch (err) {
    console.warn('[autoSync prep]', err?.message || err)
    return { ok: false, error: err }
  }
}

export function scheduleMetaCloudSync(avisos) {
  if (!isSupabaseConfigured) return
  enqueueMeta()
  if (timers.meta) clearTimeout(timers.meta)
  timers.meta = setTimeout(async () => {
    timers.meta = null
    if (!isOnline()) return
    try {
      if (avisos?.length) await cloudSyncMeta(avisos)
      const q = loadQueue()
      q.meta = false
      saveQueue(q)
    } catch (err) {
      console.warn('[autoSync meta]', err?.message || err)
    }
  }, DEBOUNCE_MS)
}

export async function autoSaveBatch(nombre, avisos) {
  if (!avisos?.length || !isSupabaseConfigured) return { ok: false, reason: 'skip' }
  if (!isOnline()) {
    enqueueBatch(nombre, avisos)
    return { ok: false, reason: 'offline', queued: true }
  }
  try {
    const batch = await cloudSaveBatch(nombre, avisos)
    return { ok: true, batch }
  } catch (err) {
    console.warn('[autoSync batch]', err?.message || err)
    enqueueBatch(nombre, avisos)
    return { ok: false, error: err, queued: true }
  }
}

export async function flushSyncQueue(opts = {}) {
  if (!isSupabaseConfigured || !isOnline()) {
    return { flushed: false, reason: !isOnline() ? 'offline' : 'no-config' }
  }
  const q = loadQueue()
  const results = { preps: 0, batches: 0, meta: false, errors: [] }

  for (const id of [...q.preps]) {
    const r = await flushPrep(id)
    if (r.ok) results.preps += 1
    else if (r.error) results.errors.push(String(r.error?.message || r.error))
  }

  if (q.batches.length) {
    const remaining = []
    for (const b of q.batches) {
      try {
        await cloudSaveBatch(b.nombre, b.avisos)
        results.batches += 1
      } catch (err) {
        remaining.push(b)
        results.errors.push(err?.message || String(err))
      }
    }
    const q2 = loadQueue()
    q2.batches = remaining
    saveQueue(q2)
  }

  if (q.meta && opts.avisos?.length) {
    try {
      await cloudSyncMeta(opts.avisos)
      const q3 = loadQueue()
      q3.meta = false
      saveQueue(q3)
      results.meta = true
    } catch (err) {
      results.errors.push(err?.message || String(err))
    }
  }

  const qRec = loadQueue()
  if (qRec.recambios) {
    const r = await flushRecambios()
    results.recambios = r.ok ? r.count || 0 : 0
    if (r.error) results.errors.push(String(r.error?.message || r.error))
  }
  if (loadQueue().devoluciones) {
    const r = await flushDevoluciones()
    results.devoluciones = r.ok ? r.count || 0 : 0
    if (r.error) results.errors.push(String(r.error?.message || r.error))
  }

  return { flushed: true, ...results }
}

export async function syncAllPreparacionesNow() {
  if (!isSupabaseConfigured || !isOnline()) return { ok: false }
  const list = listPreparaciones()
  let n = 0
  for (const p of list) {
    try {
      await cloudUpsertPreparacion(p)
      n += 1
    } catch (err) {
      console.warn('[autoSync all preps]', err?.message || err)
    }
  }
  const q = loadQueue()
  q.preps = []
  saveQueue(q)
  return { ok: true, count: n }
}

export function pendingSyncCount() {
  const q = loadQueue()
  return q.preps.length + q.batches.length + (q.meta ? 1 : 0) + (q.recambios ? 1 : 0) + (q.devoluciones ? 1 : 0)
}

export function startAutoSyncListeners(getAvisos) {
  if (typeof window === 'undefined') return () => {}

  const onOnline = () => {
    const avisos = typeof getAvisos === 'function' ? getAvisos() : []
    flushSyncQueue({ avisos }).then((r) => {
      if (r.flushed && (r.preps || r.batches || r.meta)) {
        window.dispatchEvent(
          new CustomEvent('boletines-sync-flushed', { detail: r })
        )
      }
    })
  }

  const onPrep = (ev) => {
    const id = ev.detail?.id || ev.detail?.despues?.id || ev.detail?.antes?.id
    if (id) schedulePrepCloudSync(id)
  }

  const onMeta = () => {
    const avisos = typeof getAvisos === 'function' ? getAvisos() : []
    scheduleMetaCloudSync(avisos)
  }

  window.addEventListener('online', onOnline)
  window.addEventListener('boletines-prep-changed', onPrep)
  window.addEventListener('boletines-meta-changed', onMeta)
  window.addEventListener('boletines-recambios-changed', scheduleRecambiosCloudSync)
  window.addEventListener('boletines-devoluciones-changed', scheduleDevolucionesCloudSync)

  if (isOnline()) onOnline()

  return () => {
    window.removeEventListener('online', onOnline)
    window.removeEventListener('boletines-prep-changed', onPrep)
    window.removeEventListener('boletines-meta-changed', onMeta)
    window.removeEventListener('boletines-recambios-changed', scheduleRecambiosCloudSync)
    window.removeEventListener('boletines-devoluciones-changed', scheduleDevolucionesCloudSync)
  }
}
