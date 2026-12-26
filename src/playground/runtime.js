import loader from 'pyodide/pyodide.mjs?url'
import asm from 'pyodide/pyodide.asm.mjs?url'
import wasm from 'pyodide/pyodide.asm.wasm?url'
import stdlib from 'pyodide/python_stdlib.zip?url'
import lock from 'pyodide/pyodide-lock.json?url'

/* global __PYTHON_HASHES__ */
const hashes = __PYTHON_HASHES__
const files = Object.entries({loader, asm, wasm, stdlib, lock})
const cacheName = 'natural-reader-python-runtime'

export function supportsOffline() {
  try {
    return !!(globalThis.caches && globalThis.crypto?.subtle)
  } catch {
    return false
  }
}

async function verified(cache, key, url) {
  const response = await cache.match(url)
  if (!response) return null
  const bytes = await response.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return btoa(String.fromCharCode(...new Uint8Array(digest))) === hashes[key] ? bytes : null
}

export async function offlineStatus() {
  if (!supportsOffline()) return 'unavailable'
  if (!await caches.has(cacheName)) return 'empty'
  const cache = await caches.open(cacheName)
  if (!(await cache.keys()).length) return 'empty'
  for (const [key, url] of files) {
    if (!await verified(cache, key, url)) return 'incomplete'
  }
  return 'ready'
}

function request(key, url, signal) {
  return new Request(url, {
    mode: 'same-origin', credentials: 'omit', redirect: 'error', signal,
    integrity: 'sha256-' + hashes[key],
  })
}

export async function saveRuntime(signal) {
  const cache = await caches.open(cacheName)
  // addAll commits the five responses together. Never accept a caller's URL.
  await cache.addAll(files.map(([key, url]) => request(key, url, signal)))
  const current = new Set(files.map(([, url]) => new URL(url, location.href).href))
  for (const old of await cache.keys()) {
    if (!current.has(old.url)) await cache.delete(old)
  }
}

export function removeRuntime() {
  return caches.delete(cacheName)
}

export async function loadRuntime(signal) {
  let cache
  try {
    if (supportsOffline() && await caches.has(cacheName)) cache = await caches.open(cacheName)
  } catch { /* Storage can be disabled even in a secure context. */ }
  const entries = await Promise.all(files.map(async ([key, url]) => {
    const bytes = cache && await verified(cache, key, url).catch(() => null)
    if (bytes) return [key, bytes]
    const response = await fetch(request(key, url, signal))
    if (!response.ok) throw new Error()
    return [key, await response.arrayBuffer()]
  }))
  return Object.fromEntries(entries)
}
