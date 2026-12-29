const test = require('node:test')
const assert = require('node:assert/strict')

const {
  parseArgs,
  parseSessionUrl,
  normalizeCookies,
} = require('../rpi-connect.js')

const DEVICE_ID = '00000000-0000-4000-8000-000000000000'
const DEVICE_URL = `https://connect.raspberrypi.com/devices/${DEVICE_ID}`
const SESSION_URL = `${DEVICE_URL}/remote-shell-session`

test('parseSessionUrl accepts a full remote-shell URL', () => {
  assert.deepEqual(parseSessionUrl(SESSION_URL), {
    deviceId: DEVICE_ID,
    sessionUrl: SESSION_URL,
  })
})

test('parseSessionUrl accepts a device path without scheme', () => {
  assert.deepEqual(parseSessionUrl(`/devices/${DEVICE_ID}`), {
    deviceId: DEVICE_ID,
    sessionUrl: SESSION_URL,
  })
})

test('parseSessionUrl rejects another host', () => {
  assert.throws(
    () => parseSessionUrl(`https://example.com/devices/${DEVICE_ID}/remote-shell-session`),
    /connect\.raspberrypi\.com/,
  )
})

test('parseSessionUrl rejects a URL without a device id', () => {
  assert.throws(
    () => parseSessionUrl('https://connect.raspberrypi.com/devices/'),
    /ID del dispositivo/,
  )
})

test('parseArgs accepts url, cookies and flags', () => {
  assert.deepEqual(
    parseArgs(['--url', SESSION_URL, '--cookies', 'cookies.json', '--no-save', '--new', '--check']),
    {
      url: SESSION_URL,
      cookiesFile: 'cookies.json',
      newSession: true,
      check: true,
      forget: false,
      noSave: true,
      help: false,
    },
  )
})

test('parseArgs accepts a positional URL', () => {
  assert.equal(parseArgs([SESSION_URL]).url, SESSION_URL)
})

test('normalizeCookies accepts the browser-extension array', () => {
  const cookies = normalizeCookies([
    {
      domain: 'connect.raspberrypi.com',
      hostOnly: true,
      httpOnly: true,
      name: '_connect_session',
      path: '/',
      sameSite: 'lax',
      secure: true,
      session: true,
      storeId: null,
      value: 'dummy-cookie-value',
    },
  ], SESSION_URL)

  assert.deepEqual(cookies, [{
    name: '_connect_session',
    value: 'dummy-cookie-value',
    domain: 'connect.raspberrypi.com',
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
  }])
})

test('normalizeCookies accepts a raw cookie value', () => {
  const cookies = normalizeCookies('dummy-cookie-value', SESSION_URL)
  assert.equal(cookies.length, 1)
  assert.equal(cookies[0].name, '_connect_session')
  assert.equal(cookies[0].value, 'dummy-cookie-value')
  assert.equal(cookies[0].domain, 'connect.raspberrypi.com')
})

test('normalizeCookies accepts a Cookie header', () => {
  const cookies = normalizeCookies('Cookie: _connect_session=dummy-value; other=1', SESSION_URL)
  assert.equal(cookies.length, 2)
  assert.equal(cookies[0].name, '_connect_session')
  assert.equal(cookies[0].value, 'dummy-value')
  assert.equal(cookies[1].name, 'other')
})

test('normalizeCookies maps sameSite and expirationDate', () => {
  const cookies = normalizeCookies([
    {
      name: '_connect_session',
      value: 'dummy',
      domain: 'connect.raspberrypi.com',
      sameSite: 'no_restriction',
      expirationDate: 1799999999.5,
    },
  ], SESSION_URL)
  assert.equal(cookies[0].sameSite, 'None')
  assert.equal(cookies[0].expires, 1799999999.5)
})

test('normalizeCookies rejects cookies without _connect_session', () => {
  assert.throws(
    () => normalizeCookies([{ name: 'other', value: 'x' }], SESSION_URL),
    /_connect_session/,
  )
})
