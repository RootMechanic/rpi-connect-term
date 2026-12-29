#!/usr/bin/env node
'use strict'

/**
 * rpi-connect-term
 *
 * Abre una terminal interactiva contra una Raspberry Pi usando el "remote shell"
 * de Raspberry Pi Connect (WebRTC + data channel "shell").
 *
 * Uso:
 *   ./rpi-connect.js
 *   ./rpi-connect.js https://connect.raspberrypi.com/devices/<id>/remote-shell-session
 *   ./rpi-connect.js --cookies cookies.json --url ...
 *
 * La cookie del usuario se guarda en ~/.config/rpi-connect-term/session.json (0600)
 * tras una conexión correcta, salvo que se use --no-save.
 */

const fs = require('fs')
const path = require('path')
const os = require('os')
const readline = require('readline')

const APP_NAME = 'rpi-connect-term'
const CONFIG_DIR = path.join(
  process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
  APP_NAME,
)
const CONFIG_FILE = path.join(CONFIG_DIR, 'session.json')

class AuthError extends Error {}
class DeviceTimeoutError extends Error {}
class UsageError extends Error {}

// ---------------------------------------------------------------------------
// Argumentos / ayuda
// ---------------------------------------------------------------------------

const HELP = `
${APP_NAME} — terminal remota para Raspberry Pi Connect

Uso:
  ${APP_NAME} [OPCIONES] [ENLACE]

Sin argumentos te pide el enlace y las cookies de forma interactiva.
El enlace debe tener el formato:
  https://connect.raspberrypi.com/devices/<UUID>/remote-shell-session

Opciones:
  -u, --url <url>        Enlace del dispositivo (o pásalo como argumento posicional)
  -c, --cookies <file>   Archivo con las cookies en JSON (formato de la extensión)
      --new              Ignora la sesión guardada y pide enlace/cookies nuevos
      --forget           Borra la sesión guardada y sale
      --no-save          No guarda las cookies tras conectar
      --check            Comprueba enlace y cookies y sale (sin shell interactivo)
  -h, --help             Muestra esta ayuda

Dentro de la terminal conectada:
  Ctrl-]                 Cierra la sesión localmente y vuelve a tu shell

Con --check se valida el formato del enlace y de las cookies, la autenticación
real contra connect.raspberrypi.com y que la Raspberry Pi responda. Devuelve
código de salida 0 si todo está bien y 1 si algo falla.

La cookie se guarda en: ${CONFIG_FILE}
(permisos 0600; se guarda solo si la conexión funciona)
`

function parseArgs(argv) {
  const opts = {
    url: null,
    cookiesFile: null,
    newSession: false,
    check: false,
    forget: false,
    noSave: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') opts.help = true
    else if (a === '--new') opts.newSession = true
    else if (a === '--check') opts.check = true
    else if (a === '--forget') opts.forget = true
    else if (a === '--no-save') opts.noSave = true
    else if (a === '-u' || a === '--url') {
      if (i + 1 >= argv.length) throw new UsageError(`Falta el valor para ${a}`)
      opts.url = argv[++i]
    } else if (a === '-c' || a === '--cookies') {
      if (i + 1 >= argv.length) throw new UsageError(`Falta el valor para ${a}`)
      opts.cookiesFile = argv[++i]
    } else if (a.startsWith('-')) {
      throw new UsageError(`Opción desconocida: ${a}`)
    } else if (!opts.url) {
      opts.url = a
    } else {
      throw new UsageError(`Argumento inesperado: ${a}`)
    }
  }
  return opts
}

// ---------------------------------------------------------------------------
// Persistencia de la sesión
// ---------------------------------------------------------------------------

function loadConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8')
    const data = JSON.parse(raw)
    if (!data || typeof data !== 'object') return null
    return data
  } catch {
    return null
  }
}

function saveConfig(config) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 })
  try { fs.chmodSync(CONFIG_DIR, 0o700) } catch {}
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 })
  try { fs.chmodSync(CONFIG_FILE, 0o600) } catch {}
}

function removeConfig() {
  try { fs.unlinkSync(CONFIG_FILE) } catch {}
}

// ---------------------------------------------------------------------------
// URL y cookies
// ---------------------------------------------------------------------------

function parseSessionUrl(input) {
  let s = String(input || '').trim()
  if (!s) throw new UsageError('El enlace está vacío.')
  if (!/^https?:\/\//i.test(s)) {
    s = 'https://connect.raspberrypi.com' + (s.startsWith('/') ? s : '/' + s)
  }
  let u
  try {
    u = new URL(s)
  } catch {
    throw new UsageError('El enlace no es una URL válida.')
  }
  if (u.hostname !== 'connect.raspberrypi.com') {
    throw new UsageError('El enlace debe pertenecer a connect.raspberrypi.com.')
  }
  const m = u.pathname.match(/^\/devices\/([0-9a-fA-F-]{36})(?:\/|$)/)
  if (!m) {
    throw new UsageError('No se encontró el ID del dispositivo en el enlace.')
  }
  const deviceId = m[1]
  return {
    deviceId,
    sessionUrl: `https://connect.raspberrypi.com/devices/${deviceId}/remote-shell-session`,
  }
}

function mapSameSite(value) {
  if (value === undefined || value === null) return undefined
  const key = String(value).toLowerCase()
  if (key === 'lax') return 'Lax'
  if (key === 'strict') return 'Strict'
  if (key === 'none' || key === 'no_restriction') return 'None'
  return undefined
}

function normalizeCookies(input, sessionUrl) {
  const urlObj = new URL(sessionUrl)
  let raw = input

  if (typeof raw === 'string') {
    const s = raw.trim()
    if (!s) throw new UsageError('No se recibieron cookies.')
    if (s.startsWith('[') || s.startsWith('{')) {
      let parsed
      try {
        parsed = JSON.parse(s)
      } catch (e) {
        throw new UsageError('El JSON de cookies no es válido: ' + e.message)
      }
      raw = Array.isArray(parsed)
        ? parsed
        : (parsed && Array.isArray(parsed.cookies) ? parsed.cookies : [parsed])
    } else if (s.includes('_connect_session=')) {
      // Encabezado Cookie: a=b; c=d
      const header = s.replace(/^cookie\s*:/i, '')
      const parts = header.split(';')
      const map = []
      for (const part of parts) {
        const idx = part.indexOf('=')
        if (idx <= 0) continue
        map.push({
          name: part.slice(0, idx).trim(),
          value: part.slice(idx + 1).trim(),
          domain: urlObj.hostname,
          path: '/',
          httpOnly: true,
          secure: true,
          sameSite: 'lax',
          session: true,
        })
      }
      raw = map
    } else {
      // Valor crudo de la cookie _connect_session
      raw = [{
        name: '_connect_session',
        value: s,
        domain: urlObj.hostname,
        path: '/',
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        session: true,
      }]
    }
  }

  if (!Array.isArray(raw)) raw = [raw]
  const out = []
  for (const c of raw) {
    if (!c || typeof c !== 'object') continue
    if (typeof c.name !== 'string' || !c.name) continue
    if (typeof c.value !== 'string') continue
    const cookie = {
      name: c.name,
      value: c.value,
      domain: c.domain || urlObj.hostname,
      path: c.path || '/',
    }
    if (c.httpOnly !== undefined) cookie.httpOnly = !!c.httpOnly
    if (c.secure !== undefined) cookie.secure = !!c.secure
    const sameSite = mapSameSite(c.sameSite)
    if (sameSite) cookie.sameSite = sameSite
    const expires = (typeof c.expires === 'number')
      ? c.expires
      : (typeof c.expirationDate === 'number' ? c.expirationDate : undefined)
    if (expires !== undefined) cookie.expires = expires
    out.push(cookie)
  }
  if (!out.length) throw new UsageError('No se encontraron cookies válidas.')
  if (!out.some((c) => c.name === '_connect_session')) {
    throw new UsageError('No se encontró la cookie _connect_session. ¿Pegaste las cookies correctas?')
  }
  return out
}

// ---------------------------------------------------------------------------
// Prompts interactivos
// ---------------------------------------------------------------------------

function createPrompter() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: process.stdin.isTTY,
  })
  const iterator = rl[Symbol.asyncIterator]()
  async function next() {
    const { value, done } = await iterator.next()
    return done ? null : value
  }
  return {
    rl,
    next,
    async ask(question) {
      process.stdout.write(question)
      return next()
    },
    close() {
      try { rl.close() } catch {}
    },
  }
}

async function askUrl(prompter) {
  for (;;) {
    const line = await prompter.ask('Enlace del dispositivo: ')
    if (line === null) throw new UsageError('Entrada cancelada.')
    const s = line.trim()
    if (!s) continue
    try {
      parseSessionUrl(s)
      return s
    } catch (e) {
      console.error('  ' + e.message)
    }
  }
}

async function collectCookiesText(prompter) {
  console.log('Pega las cookies (JSON de la extensión) y pulsa Enter.')
  console.log('Si el JSON ocupa varias líneas se detecta automáticamente.')
  const lines = []
  for (;;) {
    const line = await prompter.next()
    if (line === null) break
    if (line.trim() === '' && lines.length) break
    lines.push(line)
    const text = lines.join('\n').trim()
    if (!text) continue
    if (text.startsWith('[') || text.startsWith('{')) {
      try {
        JSON.parse(text)
        break
      } catch {}
    } else {
      // Una cookie cruda de una sola línea: se acepta tal cual.
      break
    }
  }
  return lines.join('\n').trim()
}

async function askCookies(prompter, sessionUrl) {
  for (;;) {
    const text = await collectCookiesText(prompter)
    if (!text) {
      console.error('  No se recibió nada.')
      continue
    }
    try {
      return normalizeCookies(text, sessionUrl)
    } catch (e) {
      console.error('  ' + e.message)
    }
  }
}

// ---------------------------------------------------------------------------
// Playwright / Chromium
// ---------------------------------------------------------------------------

function loadPlaywright() {
  const candidates = []
  if (process.env.RPI_CONNECT_PLAYWRIGHT) candidates.push(process.env.RPI_CONNECT_PLAYWRIGHT)
  candidates.push('playwright-core')
  for (const spec of candidates) {
    try {
      return require(spec)
    } catch {}
  }
  throw new UsageError(
    'No se encontró playwright-core. Ejecuta "npm install" en ' + path.dirname(__filename),
  )
}

function findChromium(chromium) {
  const paths = []
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) paths.push(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE)
  try {
    const p = chromium.executablePath()
    if (p) paths.push(p)
  } catch {}

  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright')
  try {
    const entries = fs.readdirSync(cacheDir)
      .filter((e) => /^chromium-\d+$/.test(e))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const entry of entries) {
      paths.push(path.join(cacheDir, entry, 'chrome-linux64', 'chrome'))
      paths.push(path.join(cacheDir, entry, 'chrome-linux', 'chrome'))
    }
  } catch {}

  paths.push(
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/snap/bin/chromium',
  )

  for (const p of paths) {
    try {
      if (p && fs.existsSync(p)) return p
    } catch {}
  }
  throw new UsageError(
    'No se encontró Chromium/Chrome. Instala uno o define PLAYWRIGHT_CHROMIUM_EXECUTABLE.',
  )
}

// ---------------------------------------------------------------------------
// Script que se ejecuta dentro de la página de Connect
// ---------------------------------------------------------------------------

function pageInit() {
  const state = {
    open: false,
    closed: false,
    dc: null,
    resize: null,
    pendingResize: null,
  }
  window.__rpi = state

  function notify(evt) {
    try {
      const fn = window.__rpiNotify
      if (typeof fn === 'function') {
        const p = fn(evt)
        if (p && typeof p.catch === 'function') p.catch(() => {})
      }
    } catch {}
  }

  function emitOut(u8) {
    try {
      const fn = window.__rpiOut
      if (typeof fn !== 'function') return
      let s = ''
      const chunk = 0x8000
      for (let i = 0; i < u8.length; i += chunk) {
        s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk))
      }
      const p = fn(btoa(s))
      if (p && typeof p.catch === 'function') p.catch(() => {})
    } catch {}
  }

  state.send = function (b64) {
    const ch = state.dc
    if (!ch || ch.readyState !== 'open') return false
    const bin = atob(b64)
    const u = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
    ch.send(u)
    return true
  }

  state.sendResize = function (size) {
    const json = JSON.stringify({ cols: size.cols, rows: size.rows })
    const rc = state.resize
    if (rc && rc.readyState === 'open') {
      try { rc.send(json) } catch {}
    } else {
      state.pendingResize = json
    }
  }

  const nativeCreate = RTCPeerConnection.prototype.createDataChannel
  RTCPeerConnection.prototype.createDataChannel = function (label, options) {
    const ch = nativeCreate.call(this, label, options)
    if (label === 'shell') {
      state.dc = ch
      try { ch.binaryType = 'arraybuffer' } catch {}

      ch.addEventListener('open', () => {
        state.open = true
        notify({ type: 'open' })
      })
      ch.addEventListener('close', () => {
        state.closed = true
        notify({ type: 'close' })
      })
      ch.addEventListener('message', (ev) => {
        const d = ev.data
        if (typeof d === 'string') {
          const u = new TextEncoder().encode(d)
          emitOut(u)
        } else if (d instanceof ArrayBuffer) {
          emitOut(new Uint8Array(d))
        } else if (d && typeof d.arrayBuffer === 'function') {
          d.arrayBuffer().then((buf) => emitOut(new Uint8Array(buf))).catch(() => {})
        }
      })

      // El servidor abre un data channel "resize" para que el cliente envíe
      // el tamaño de la terminal.
      const pc = this
      pc.addEventListener('datachannel', (ev) => {
        const rc = ev.channel
        if (rc && rc.label === 'resize') {
          state.resize = rc
          rc.addEventListener('open', () => {
            if (state.pendingResize) {
              try { rc.send(state.pendingResize) } catch {}
              state.pendingResize = null
            }
            notify({ type: 'resize-open' })
          })
        }
      })
    }
    return ch
  }
}

// ---------------------------------------------------------------------------
// Conexión y terminal interactiva
// ---------------------------------------------------------------------------

async function connect(args, session, cookies) {
  const { chromium } = loadPlaywright()
  const executablePath = findChromium(chromium)

  console.log(args.check
    ? `Comprobando el dispositivo ${session.deviceId}...`
    : `Conectando con el dispositivo ${session.deviceId}...`)
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--disable-dev-shm-usage'],
  })

  let page
  let statusTimer = null
  let statusBusy = false
  let lastStatus = ''
  let rawMode = false
  let terminalActive = false
  let ending = false
  let inputChain = Promise.resolve()
  let outQueue = []
  let resolveEnd
  const endPromise = new Promise((resolve) => { resolveEnd = resolve })
  let openDone = false

  function restoreRaw() {
    if (!rawMode) return
    rawMode = false
    try { process.stdin.setRawMode(false) } catch {}
    try { process.stdin.pause() } catch {}
    try { process.stdin.removeListener('data', onStdin) } catch {}
    try { process.stdout.removeListener('resize', onResize) } catch {}
  }

  function onEnd(reason) {
    if (ending) return
    ending = true
    if (statusTimer) {
      clearInterval(statusTimer)
      statusTimer = null
    }
    restoreRaw()
    if (reason) {
      try {
        process.stdout.write('\n[' + reason + ']\n')
      } catch {}
    }
    resolveEnd()
  }

  function sendResize() {
    if (!page) return
    const size = {
      cols: process.stdout.columns || 80,
      rows: process.stdout.rows || 24,
    }
    page.evaluate((p) => window.__rpi.sendResize(p), size).catch(() => {})
  }

  function onResize() {
    sendResize()
  }

  function onStdin(buf) {
    if (buf.length === 1 && buf[0] === 0x1d) {
      onEnd('Sesión cerrada')
      return
    }
    const b64 = buf.toString('base64')
    inputChain = inputChain
      .then(() => page.evaluate((s) => window.__rpi.send(s), b64))
      .catch(() => {})
  }

  const signalHandlers = {}
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    signalHandlers[sig] = () => {
      if (rawMode) {
        onEnd('Señal ' + sig)
      } else {
        restoreRaw()
        process.exit(sig === 'SIGINT' ? 130 : 143)
      }
    }
    process.on(sig, signalHandlers[sig])
  }

  try {
    let openPromiseResolve
    let openPromiseReject
    const openPromise = new Promise((resolve, reject) => {
      openPromiseResolve = resolve
      openPromiseReject = reject
    })
    // La página puede cerrarse antes de que lleguemos a esperar esta promesa
    // (por ejemplo, si la autenticación falla). Mantener un handler evita un
    // unhandled rejection y deja que el error real se propague con normalidad.
    openPromise.catch(() => {})

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await context.addCookies(cookies)

    page = await context.newPage()
    page.on('close', () => {
      if (!openDone) openPromiseReject(new Error('La página se cerró antes de abrir la terminal.'))
      onEnd('Conexión cerrada')
    })
    browser.on('disconnected', () => {
      if (!openDone) openPromiseReject(new Error('El navegador se desconectó antes de abrir la terminal.'))
      onEnd('Navegador desconectado')
    })

    await page.exposeBinding('__rpiOut', (_source, b64) => {
      const buf = Buffer.from(b64, 'base64')
      if (terminalActive) process.stdout.write(buf)
      else outQueue.push(buf)
    })

    await page.exposeBinding('__rpiNotify', (_source, evt) => {
      if (!evt || typeof evt !== 'object') return
      if (evt.type === 'open') {
        if (!openDone) {
          openDone = true
          openPromiseResolve && openPromiseResolve()
        }
      } else if (evt.type === 'close') {
        if (!openDone) openPromiseReject(new Error('La conexión se cerró antes de abrirse.'))
        onEnd('Conexión cerrada')
      } else if (evt.type === 'resize-open') {
        sendResize()
      }
    })

    await page.addInitScript(pageInit)


    const response = await page.goto(session.sessionUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    })
    if (!response) throw new Error('No se recibió respuesta de connect.raspberrypi.com.')

    const info = await page.evaluate(() => {
      const shell = document.querySelector('[data-controller="shell"]')
      return {
        hasShell: !!shell,
        protocol: shell ? shell.getAttribute('data-shell-protocol-version-value') : null,
        path: location.pathname,
        title: document.title,
        text: (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 300),
      }
    })

    if (!info.hasShell) {
      const lower = (info.text || '').toLowerCase()
      if (info.path.includes('sign-in') || lower.includes('sign in') || lower.includes('sign-in')) {
        throw new AuthError('Las cookies no son válidas o han caducado.')
      }
      throw new Error(
        'No se pudo abrir el remote shell (' + info.title + '). ' +
        'El enlace puede no ser válido o el dispositivo no pertenece a esta cuenta.',
      )
    }
    if (info.protocol && info.protocol !== '0') {
      throw new Error(
        'Este dispositivo usa el protocolo ' + info.protocol +
        ' (SSH sobre WebRTC); esta herramienta solo soporta el protocolo 0 (shell directo).',
      )
    }

    statusTimer = setInterval(async () => {
      if (statusBusy) return
      statusBusy = true
      try {
        const st = await page.evaluate(() => {
          const el = document.querySelector('[data-shell-target="status"]')
          return el ? (el.textContent || '').trim() : ''
        })
        if (st && st !== lastStatus) {
          lastStatus = st
          console.log('· ' + st)
        }
      } catch {}
      statusBusy = false
    }, 1500)

    const timeoutMs = args.check ? 30000 : 150000
    let timeoutId
    const timeoutPromise = new Promise((_resolve, reject) => {
      timeoutId = setTimeout(() => {
        reject(new DeviceTimeoutError(
          'Las cookies son válidas, pero la Raspberry Pi no respondió a tiempo. ' +
          'Comprueba que esté encendida y con Raspberry Pi Connect activo.',
        ))
      }, timeoutMs)
    })

    try {
      await Promise.race([openPromise, timeoutPromise])
    } finally {
      clearTimeout(timeoutId)
      if (statusTimer) {
        clearInterval(statusTimer)
        statusTimer = null
      }
    }

    // Conexión establecida.
    if (!args.noSave) {
      try {
        saveConfig({
          version: 1,
          url: session.sessionUrl,
          deviceId: session.deviceId,
          savedAt: new Date().toISOString(),
          cookies,
        })
        console.log('Sesión guardada en ' + CONFIG_FILE)
      } catch (e) {
        console.error('No se pudo guardar la sesión: ' + (e && e.message ? e.message : String(e)))
      }
    }

    if (args.check) {
      console.log('✓ Enlace y cookies válidos.')
      console.log('✓ La Raspberry Pi responde y el remote shell está disponible.')
      console.log('Comprobación correcta.')
      return
    }

    console.log('Conexión establecida. Pulsa Ctrl-] para salir.')
    terminalActive = true

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true)
      rawMode = true
      process.stdin.resume()
      process.stdin.on('data', onStdin)
    }
    process.stdout.on('resize', onResize)

    // Vaciar la salida recibida mientras aún no estaba activo el terminal.
    for (const buf of outQueue) process.stdout.write(buf)
    outQueue = []

    await endPromise
  } finally {
    ending = true
    if (statusTimer) {
      clearInterval(statusTimer)
      statusTimer = null
    }
    restoreRaw()
    for (const sig of Object.keys(signalHandlers)) {
      try { process.removeListener(sig, signalHandlers[sig]) } catch {}
    }
    try { await browser.close() } catch {}
  }
}

// ---------------------------------------------------------------------------
// Flujo principal
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log(HELP.trim())
    return
  }
  if (args.forget) {
    removeConfig()
    console.log('Sesión guardada eliminada.')
    return
  }

  const interactive = !!(process.stdin.isTTY && process.stdout.isTTY)
  if (!interactive && !args.check) {
    throw new UsageError(
      'Esta herramienta necesita una terminal interactiva (stdin y stdout deben ser un TTY).',
    )
  }

  const saved = args.newSession ? null : loadConfig()

  let urlInput = args.url || (saved && saved.url) || null
  let cookiesInput = null
  if (args.cookiesFile) {
    try {
      cookiesInput = fs.readFileSync(args.cookiesFile, 'utf8')
    } catch (e) {
      throw new UsageError('No se pudo leer el archivo de cookies: ' + e.message)
    }
  } else if (saved && Array.isArray(saved.cookies)) {
    cookiesInput = saved.cookies
  }

  let prompter = null
  const getPrompter = () => {
    if (!prompter) {
      if (!process.stdin.isTTY) {
        throw new UsageError(
          'Faltan el enlace o las cookies y no hay una terminal interactiva para pedirlos.',
        )
      }
      prompter = createPrompter()
    }
    return prompter
  }

  let session
  for (;;) {
    if (!urlInput) {
      urlInput = await askUrl(getPrompter())
    }
    try {
      session = parseSessionUrl(urlInput)
      break
    } catch (e) {
      console.error(e.message)
      urlInput = null
    }
  }

  let cookies
  for (;;) {
    if (cookiesInput === null) {
      cookies = await askCookies(getPrompter(), session.sessionUrl)
      break
    } else {
      try {
        cookies = normalizeCookies(cookiesInput, session.sessionUrl)
        break
      } catch (e) {
        console.error(e.message)
        cookiesInput = null
      }
    }
  }

  if (prompter) {
    prompter.close()
    prompter = null
  }

  let attempts = 0
  for (;;) {
    try {
      await connect(args, session, cookies)
      break
    } catch (e) {
      if (e instanceof AuthError && !args.check && attempts < 2) {
        attempts++
        console.error(e.message)
        console.error('Pega unas cookies nuevas para reintentar.')
        const p2 = createPrompter()
        try {
          cookies = await askCookies(p2, session.sessionUrl)
        } finally {
          p2.close()
        }
        continue
      }
      throw e
    }
  }
}

if (require.main === module) {
  main().catch((e) => {
    if (e instanceof Error) {
      console.error('\nError: ' + e.message)
      if (process.env.RPI_CONNECT_DEBUG === '1' && e.stack) console.error(e.stack)
      process.exitCode = 1
      return
    }
    console.error('\nError: ' + String(e))
    process.exitCode = 1
  })
}

module.exports = {
  parseArgs,
  parseSessionUrl,
  normalizeCookies,
  loadConfig,
  CONFIG_FILE,
}
