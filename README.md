# rpi-connect-term

Terminal interactiva para el **remote shell de Raspberry Pi Connect** usando WebRTC. Te autenticas con las cookies de tu sesión de `connect.raspberrypi.com` y obtienes un shell real contra tu Raspberry Pi **sin SSH ni abrir puertos**.

> English summary: an interactive terminal for Raspberry Pi Connect's remote shell. It authenticates with your browser session cookies and attaches the WebRTC data channel to your terminal.

## Características

- Shell interactivo real: lo que escribes va a la Raspberry Pi y su salida se muestra en tu terminal.
- No necesita SSH, no abre puertos y no requiere instalar nada en la Raspberry Pi.
- Funciona aunque la IP de la Raspberry Pi cambie: la conexión va por Raspberry Pi Connect.
- Reenvía el tamaño de la terminal (`SIGWINCH`) para que las aplicaciones de pantalla completa se vean bien.
- Guarda la sesión (enlace + cookies) con permisos `0600` para no tener que pegar las cookies en cada ejecución.
- Detecta cookies caducadas o inválidas y te pide unas nuevas.
- Modo `--check` para comprobar si el enlace y las cookies siguen funcionando sin abrir el shell interactivo.
- También acepta la cookie `_connect_session` en valor crudo o como cabecera `Cookie:`.

## Requisitos

Resumen rápido: **Linux + Node.js 20 o superior + Chromium/Chrome + `playwright-core`**.

Los detalles completos están en [REQUIREMENTS.md](REQUIREMENTS.md). En resumen:

| Componente | Requisito |
|---|---|
| Sistema | Linux con terminal interactiva (TTY) |
| Node.js | 20 o superior (probado con 26.15.0) |
| Navegador | Chromium o Google Chrome |
| Dependencia npm | `playwright-core` 1.66.1 (se instala con `npm install`) |
| Red | HTTPS a `connect.raspberrypi.com` y WebRTC (STUN/TURN) |
| Credencial | Cookie `_connect_session` válida de Raspberry Pi Connect |

No hay dependencias nativas, compilador ni paquetes de Python. No hace falta root para ejecutar la herramienta.

## Instalación

```bash
git clone https://github.com/RootMechanic/rpi-connect-term.git
cd rpi-connect-term
npm install
```

`npm install` instala `playwright-core`, pero **no descarga un navegador**. La herramienta busca un Chromium/Chrome ya instalado en el sistema. Si no tienes ninguno, puedes instalar el que espera Playwright:

```bash
npx playwright-core install chromium
```

También puedes indicar un navegador concreto:

```bash
export PLAYWRIGHT_CHROMIUM_EXECUTABLE=/ruta/a/chrome
```

## Uso

```bash
./rpi-connect.js
```

El programa te pide el enlace del dispositivo:

```
https://connect.raspberrypi.com/devices/<UUID>/remote-shell-session
```

y después las cookies exportadas de `connect.raspberrypi.com`. Pega el JSON completo (puede ocupar varias líneas) y pulsa Enter. El programa detecta automáticamente cuándo el JSON está completo.

Formatos de cookies aceptados:

1. El array JSON completo que exporta la extensión del navegador.
2. El valor crudo de la cookie `_connect_session`.
3. Una cabecera `Cookie: _connect_session=...`.

Cuando aparece el mensaje `Conexión establecida`, ya tienes una terminal real contra la Raspberry Pi.

- Para salir localmente: **`Ctrl-]`**.
- Si escribes `exit` en el shell remoto, la sesión también se cierra.

### Opciones

```text
./rpi-connect.js [OPCIONES] [ENLACE]

-u, --url <url>         Enlace del dispositivo (o pásalo como argumento posicional)
-c, --cookies <file>    Archivo con las cookies en JSON
    --new               Ignora la sesión guardada y pide enlace/cookies nuevos
    --forget            Borra la sesión guardada y sale
    --no-save           No guarda las cookies tras conectar
    --check             Comprueba enlace y cookies y sale (sin shell interactivo)
-h, --help              Muestra la ayuda
```

Ejemplos:

```bash
# Enlace como argumento
./rpi-connect.js "https://connect.raspberrypi.com/devices/<UUID>/remote-shell-session"

# Enlace y cookies desde archivo
./rpi-connect.js \
  --url "https://connect.raspberrypi.com/devices/<UUID>/remote-shell-session" \
  --cookies cookies.json

# Forzar que pida enlace y cookies de nuevo
./rpi-connect.js --new

# No guardar la sesión
./rpi-connect.js --no-save

# Borrar la sesión guardada
./rpi-connect.js --forget

# Comprobar si el enlace y las cookies siguen valiendo
./rpi-connect.js --check
```

## Sesión guardada

Si la conexión funciona, el programa guarda el enlace y las cookies en:

```text
~/.config/rpi-connect-term/session.json
```

con permisos `0600` (solo tu usuario). La siguiente ejecución sin argumentos usa esa sesión y conecta directamente, sin volver a pedir el enlace ni las cookies.

Si las cookies caducan, el programa lo detecta y te pide unas nuevas. También puedes usar `--new` para forzarlo o `--no-save` para no guardar nada.

## Comprobar si el enlace y las cookies siguen funcionando

El enlace del dispositivo (la URL con el UUID) no caduca por sí solo: sigue
siendo válido mientras el dispositivo esté en tu cuenta de Raspberry Pi Connect.
Lo que caduca es la cookie de sesión. Si el dispositivo se elimina de la cuenta o
se usa otra cuenta, el enlace también deja de funcionar. En ambos casos el
síntoma puede ser parecido.

Para saber qué falla sin abrir el shell interactivo:

```bash
./rpi-connect.js --check
```

Este modo:

1. Valida el formato del enlace y de las cookies.
2. Comprueba la autenticación real contra `connect.raspberrypi.com`.
3. Espera hasta 30 segundos a que la Raspberry Pi abra el remote shell.

Resultados:

| Situación | Mensaje | Código de salida |
|---|---|---|
| Enlace y cookies válidos; la Pi responde | `✓ Enlace y cookies válidos.` y `Comprobación correcta.` | `0` |
| Cookie caducada o inválida | `Las cookies no son válidas o han caducado.` | `1` |
| Cookie válida, pero la Pi no responde | `Las cookies son válidas, pero la Raspberry Pi no respondió a tiempo...` | `1` |
| Enlace inválido, dispositivo inexistente o de otra cuenta | `No se pudo abrir el remote shell...` | `1` |

También se puede usar sin interacción:

```bash
./rpi-connect.js --check --no-save \
  --url "https://connect.raspberrypi.com/devices/<UUID>/remote-shell-session" \
  --cookies cookies.json
```

El modo normal ya detecta una cookie caducada al conectar y te pide una nueva.
`--check` sirve para comprobarlo antes, para diagnosticar qué ha fallado o para
usarlo desde un script. Si la comprobación es correcta, actualiza la sesión
guardada (salvo que uses `--no-save`). El código de salida es `0` si todo está
bien y `1` si algo falla.

La fecha exacta de caducidad de la cookie la controla el servidor de Raspberry
Pi Connect; la cookie de sesión no lleva una fecha local fiable. Por eso la
comprobación se hace contra el servidor.

## Cómo funciona

```text
Tu terminal  ──(stdin/stdout)──  rpi-connect-term
                                          │
                                          └── Chromium headless (Playwright)
                                                 │  carga connect.raspberrypi.com
                                                 │  con tus cookies
                                                 ▼
                                      data channel "shell" (WebRTC)
                                                 │
                                                 ▼
                                      Raspberry Pi (remote shell)
```

1. Lanza un Chromium headless mediante Playwright.
2. Carga la página `remote-shell-session` de Raspberry Pi Connect con tus cookies.
3. La página de Connect negocia la conexión WebRTC con la Raspberry Pi.
4. La herramienta captura el data channel `shell` (y el canal `resize`) y los conecta a tu terminal.
5. Al salir con `Ctrl-]`, se cierra el navegador y la sesión.

No se implementa el protocolo SSH de Connect. Esta herramienta usa el modo de shell directo (**protocolo `0`**), que es el que usa la página de remote shell. Si un dispositivo usara el protocolo `1` (SSH sobre WebRTC), la herramienta lo detecta y muestra un error en lugar de enviar datos incorrectos.

## Seguridad y privacidad

- Las cookies de Raspberry Pi Connect son credenciales de acceso a tu cuenta. **No las compartas** ni las subas a ningún repositorio.
- Al pegarlas, el terminal las muestra en pantalla. Evita hacer capturas o grabaciones que las incluyan.
- El archivo `~/.config/rpi-connect-term/session.json` contiene esas cookies y se crea con permisos `0600`. Puedes borrarlo con `./rpi-connect.js --forget`.
- La herramienta solo envía las cookies a `connect.raspberrypi.com`; no las manda a ningún otro servidor.
- El navegador se ejecuta en tu propia máquina. No se usa `--no-sandbox`.
- La herramienta no incluye telemetría propia. La propia página de Connect puede cargar sus propios recursos, igual que si la abrieras en tu navegador.
- No uses la herramienta con cookies de una cuenta que no sea tuya.

## Solución de problemas

| Problema | Solución |
|---|---|
| `No se encontró Chromium/Chrome` | Instala Chromium/Chrome o ejecuta `npx playwright-core install chromium`. También puedes definir `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. |
| `npm install` falla con un error de caché de solo lectura | Usa `npm install --cache ./.npm-cache` o define `npm_config_cache` en un directorio escribible. |
| `Las cookies no son válidas o han caducado` | Vuelve a iniciar sesión en `connect.raspberrypi.com` y exporta cookies nuevas. |
| `Las cookies son válidas, pero la Raspberry Pi no respondió a tiempo` | Comprueba que la Raspberry Pi está encendida, con Raspberry Pi Connect activo y conexión a internet. |
| `No se pudo abrir el remote shell` | Revisa el enlace y el UUID del dispositivo; debe existir y pertenecer a tu cuenta de Connect. |
| `Este dispositivo usa el protocolo 1` | Esta herramienta solo soporta el protocolo 0 del remote shell. |
| `Esta herramienta necesita una terminal interactiva` | Ejecútala directamente en una terminal; no la uses con la entrada/salida redirigida a una tubería. |
| El prompt se muestra repetido al conectar | Es cosmético: la página y la herramienta envían eventos de tamaño iniciales. No afecta al uso. |

## Limitaciones

- Requiere una Raspberry Pi encendida, con Raspberry Pi Connect activo y conectada a internet.
- Requiere una cookie `_connect_session` válida. Si el servicio la invalida o caduca, hay que pegar una nueva.
- La sesión de Connect puede cerrarse por inactividad o por límites del servicio; en ese caso la terminal se cierra y puedes volver a ejecutar el programa.
- El remote shell debe estar disponible en la página del dispositivo y usar el protocolo 0.
- Es una herramienta no oficial: no está afiliada a Raspberry Pi Ltd. “Raspberry Pi” y “Raspberry Pi Connect” son marcas de sus propietarios.

## Desarrollo y pruebas

```bash
npm test
```

Las pruebas unitarias están en `test/parse.test.js` y cubren el parseo de enlaces y de cookies. No requieren conexión a Raspberry Pi Connect ni contienen credenciales reales.

Estructura del proyecto:

```text
rpi-connect-term/
├── rpi-connect.js        # programa principal
├── test/parse.test.js    # pruebas unitarias
├── REQUIREMENTS.md       # requisitos detallados
├── README.md
├── LICENSE
├── package.json
└── package-lock.json
```

## Licencia

[MIT](LICENSE).
