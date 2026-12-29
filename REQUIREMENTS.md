# Requisitos

Requisitos para ejecutar `rpi-connect-term` en Linux.

## Resumen

| Componente | Requisito | Probado con |
|---|---|---|
| Sistema operativo | Linux | Linux x86_64 |
| Terminal | TTY interactiva (stdin y stdout) | — |
| Node.js | 20 o superior | 26.15.0 |
| npm | Incluido con Node.js | 12.2.3 |
| Dependencia npm | `playwright-core` 1.66.1 | 1.66.1 |
| Navegador | Chromium o Google Chrome | Chromium 161.0.8219.4 (build 1260) |
| Python | No necesario | — |
| Root | No necesario | — |

## Sistema operativo

- Linux. El código está pensado para Linux; en la práctica debería funcionar en
  cualquier Unix con Node.js y Chromium, pero solo se ha probado en Linux.
- Se necesita una terminal interactiva: `stdin` y `stdout` deben ser un TTY.
  La herramienta usa el modo raw para reenviar las teclas a la Raspberry Pi.
- Se recomienda ejecutarla como usuario normal, no como root.

## Node.js y npm

- Node.js **20 o superior**. El motivo es que `playwright-core` 1.66.1 declara
  `engines.node: ">=20"`. La herramienta se ha probado con Node.js 26.15.0.
- npm se usa para instalar `playwright-core`. No se requiere `pnpm` ni `yarn`.
- Dependencias de Node (`package.json`):

  ```json
  {
    "playwright-core": "1.66.1"
  }
  ```

- `playwright-core` es JavaScript puro: no hay módulos nativos, compilador,
  `node-gyp` ni cabeceras de desarrollo.
- Si `npm install` falla porque la caché de npm está en un sistema de archivos de
  solo lectura, usa una caché escribible:

  ```bash
  npm install --cache ./.npm-cache
  ```

## Navegador

`npm install` no descarga ningún navegador. La herramienta busca un Chromium o
Chrome local en este orden:

1. `PLAYWRIGHT_CHROMIUM_EXECUTABLE` (si está definida).
2. El ejecutable que espera la versión instalada de `playwright-core`
   (`chromium.executablePath()`), si existe.
3. `~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome` y
   `~/.cache/ms-playwright/chromium-*/chrome-linux/chrome` (se elige el build más
   reciente numéricamente).
4. Rutas del sistema: `/usr/bin/chromium`, `/usr/bin/chromium-browser`,
   `/usr/bin/google-chrome`, `/usr/bin/google-chrome-stable`, `/snap/bin/chromium`.

Opciones para conseguir un navegador:

- Usar el Chromium/Chrome que ya tengas instalado en el sistema.
- Instalar el navegador de Playwright:

  ```bash
  npx playwright-core install chromium
  ```

- Instalar el paquete del sistema (ejemplo en Debian/Ubuntu):

  ```bash
  sudo apt install chromium
  ```

- Indicar una ruta concreta:

  ```bash
  export PLAYWRIGHT_CHROMIUM_EXECUTABLE=/ruta/a/chrome
  ```

Se ha probado con Chromium 161.0.8219.4 (build 1260 de Playwright) junto a
`playwright-core` 1.66.1. La herramienta no arranca Chromium con `--no-sandbox`.

## Red

- Acceso HTTPS (puerto 443) a `connect.raspberrypi.com`.
- Acceso a la infraestructura de Raspberry Pi Connect para la negociación
  WebRTC: STUN/TURN. La página de Connect proporciona los servidores ICE; se usa
  la configuración que devuelve el servicio.
- Salida a internet y, preferiblemente, capacidad de conexiones UDP; TURN ofrece
  alternativas TCP y por el puerto 443 si la red bloquea UDP.
- **No** se necesita SSH, ni abrir puertos en la Raspberry Pi, ni que la Pi esté
  en la misma red local que tu equipo. La conexión se hace a través de Raspberry
  Pi Connect.

## Credenciales

- Una cookie `_connect_session` válida de una sesión iniciada en
  `connect.raspberrypi.com`.
- La cookie se puede proporcionar como:
  - array JSON exportado por una extensión de cookies;
  - valor crudo de `_connect_session`;
  - cabecera `Cookie: _connect_session=...`.
- Si la conexión funciona, la herramienta guarda la cookie y el enlace en
  `~/.config/rpi-connect-term/session.json` con permisos `0600`.
  Usa `--no-save` para evitarlo o `--forget` para borrar la sesión guardada.
- La cookie no se incluye en el repositorio ni se envía a ningún servidor
  distinto de `connect.raspberrypi.com`.

## Permisos y rutas

- Lectura/escritura en `~/.config` (o en el valor de `XDG_CONFIG_HOME`).
- Permiso de ejecución sobre `rpi-connect.js` (`chmod +x` si es necesario).
- Acceso a un navegador y a sus bibliotecas del sistema (las habituales de
  Chromium: fuentes, bibliotecas gráficas, etc.).
- No se necesitan permisos de root.

## Variables de entorno

| Variable | Uso |
|---|---|
| `XDG_CONFIG_HOME` | Cambia la base del directorio de configuración; por defecto `~/.config`. La sesión se guarda en `<XDG_CONFIG_HOME>/rpi-connect-term/session.json`. |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE` | Ruta explícita al ejecutable de Chromium/Chrome. |
| `RPI_CONNECT_PLAYWRIGHT` | Ruta o especificador alternativo para cargar `playwright-core` (útil si lo tienes instalado en otra ubicación). |
| `RPI_CONNECT_DEBUG` | Si vale `1`, muestra la traza de error completa (útil para depurar). |

## Instalación

```bash
git clone https://github.com/RootMechanic/rpi-connect-term.git
cd rpi-connect-term
npm install
```

Instalación del navegador (solo si no tienes Chromium/Chrome):

```bash
npx playwright-core install chromium
```

## Comprobación

```bash
npm test
./rpi-connect.js --help
./rpi-connect.js --check
./rpi-connect.js
```

`npm test` ejecuta las pruebas unitarias y no necesita conexión a Raspberry Pi
Connect. `./rpi-connect.js --help` muestra las opciones.
`./rpi-connect.js --check` comprueba el enlace, la autenticación con la cookie y
que la Raspberry Pi responda; devuelve código de salida `0` si todo está bien y
`1` si algo falla. Usa un tiempo de espera de 30 segundos y no necesita TTY si
ya hay una sesión guardada o se pasan `--url` y `--cookies`.

## No incluido en este repositorio

- `node_modules/` (se instala con `npm install`).
- Cookies, sesiones, tokens o credenciales de usuario.
- Un navegador Chromium/Chrome (se usa el del sistema o se instala con
  Playwright).
