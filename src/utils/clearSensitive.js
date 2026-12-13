/**
 * Limpia del navegador todos los datos sensibles de clientes.
 * Se llama al cerrar sesión para que no queden nombres, teléfonos,
 * NIFs, direcciones, recambios, preparaciones, etc.
 */
const SENSITIVE_PREFIXES = ['boletines-']

const KEEP = [
  'boletines-theme', // por si existiera
]

export function clearSensitiveLocalData() {
  if (typeof localStorage === 'undefined') return
  try {
    const keys = Object.keys(localStorage)
    for (const k of keys) {
      if (KEEP.includes(k)) continue
      if (SENSITIVE_PREFIXES.some((p) => k.startsWith(p))) {
        localStorage.removeItem(k)
      }
    }
  } catch {
    /* ignore */
  }
}
