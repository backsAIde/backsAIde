<h1 align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/bilder/schriftzug-dunkel.svg"><img src="docs/bilder/schriftzug-hell.svg" alt="backsAIde" width="560"></picture></h1>

[Deutsch](README.md) · [English](README.en.md) · [Français](README.fr.md) · **Español**

La aplicación y los manuales están disponibles en alemán y en inglés.

Tu Second Brain privado y autoalojado: tu propio servidor de notas con todas tus notas en un solo lugar, cifradas en tu propio dispositivo, sincronizadas con el
navegador, la aplicación móvil y los asistentes de IA. Software libre bajo la licencia AGPL-3.0-or-later.

## Novedades de esta versión

<details open>
<summary><b>9.2.1</b> (29.12.2026): página de inicio de sesión tras un reinicio</summary>

- **Corregido:** desde la 9.2.0, un servidor reiniciado mostraba el error 500 en lugar de la página de inicio de sesión y
  no se podía desbloquear en el navegador. Actualízalo antes del próximo reinicio.
- **Agente del ordenador (Windows):** nuevo instalador, porque un antivirus marcaba el anterior por error. Instálalo
  encima; el emparejamiento se conserva.
- **Actualizar desde la 9.2.0:** instala sobre el servidor existente; las notas no cambian. Después inicia sesión una vez
  como administrador. Detalles en `docs/versionen/9.2.1.md` y `CHANGELOG.md` (en alemán).

</details>

<details>
<summary><b>9.2.0</b> (19.12.2026): invitar con un enlace, vídeos de ayuda, almacenamiento por caja fuerte</summary>

- **Invitar con un enlace:** Administración › Invitaciones crea un enlace (válido una vez, de 1 a 7 días). La persona
  solo escribe su nombre y recibe una cuenta, un código QR para la app y un código de emparejamiento para el navegador.
  Del enlace solo se guarda un valor de control. Si se desea, la nueva caja fuerte recibe cuatro notas de ejemplo.
- **Vídeos de ayuda:** «Primeros pasos» muestra los pasos pendientes con vídeos cortos. Cada pestaña tiene un sitio para
  un vídeo; un admin sube los suyos en Administración › Vídeos de ayuda, sin compilar de nuevo. No entran en la copia de
  seguridad. Se pueden desactivar como módulo.
- **Almacenamiento por caja fuerte:** Administración › Almacenamiento muestra el espacio usado; se puede fijar un límite
  de adjuntos por caja fuerte, por defecto no hay ninguno.
- **Correo en el menú**, activado en el navegador con un botón; la app explica la configuración en el PC.
- **App móvil:** «Iniciar sesión en el PC» obtiene un código de emparejamiento único para el navegador; la app conoce la
  dirección del servidor desde el que se descargó; el emparejamiento con verificación en dos pasos funciona ahora también
  en servidores accesibles desde internet.
- **Servidores nuevos:** todos los módulos activados (los comandos y el agente real siguen desactivados); opcionalmente
  un correo al admin ante una nueva solicitud. Código del autenticador para iniciar agentes solo una vez por inicio de
  sesión en el navegador (30 minutos como máximo).
- **Corregido:** mensajes de emparejamiento más claros, aviso al abrir por dirección IP, `pair` como root en Docker,
  instalador de Linux con el puerto 80 ocupado, agente de Windows con una clave rechazada.
- **Actualizar desde 9.1.3:** instalar el servidor encima, las notas no cambian. El operador confirma una vez el aviso
  de privacidad modificado. Llevar la app Android y el agente de Windows a 9.2.0. Los manuales de 9.1.2 siguen valiendo.
  Detalles en `docs/versionen/9.2.0.md` y `CHANGELOG.md` (en alemán).

</details>

<details>
<summary><b>9.1.3</b> (14.12.2026): voz de lectura a elegir, logotipo</summary>

- **Voz de lectura a elegir:** Ajustes › General › Voz de lectura, con una muestra. «Automático» usa la voz ajustada
  en la síntesis de voz de tu equipo.
- **App móvil:** lee con la síntesis de voz ajustada en el teléfono. Así funcionan también voces libres como Piper con
  VoxSherpa (Play Store) o SherpaTTS (F-Droid), sin Internet.
- **Voces en línea** con un interruptor, desactivado de fábrica. Si está activado, el texto leído va al proveedor de
  la voz (casi siempre Google); ver `DATENSCHUTZ.md`.
- **Logotipo:** las páginas de inicio de sesión y de configuración muestran «AI» a tamaño completo y con su degradado;
  en el ordenador, la cabeza aparece en grande encima. El botón «Notas» muestra un cuaderno.
- **Actualizar desde 9.1.2:** instalar el servidor encima, las notas no cambian. Llevar la app Android y el agente de
  Windows a 9.1.3. Los manuales de 9.1.2 siguen valiendo. Detalles en `docs/versionen/9.1.3.md` (en alemán).

</details>

<details>
<summary><b>9.1.2</b> (10.12.2026): agente para Windows con un instalador normal</summary>

- **Por qué el cambio:** el agente para Windows se rehízo **únicamente por los numerosos mensajes de error y falsas
  alarmas de los antivirus**. Tomaban por error el instalador anterior (un script que inicia PowerShell) por software
  malicioso y eliminaban partes del agente. Las funciones no cambian.
- **Nuevo:** un instalador normal `backsAIde-Rechner-9.1.2-Setup.exe`. Instala solo para tu usuario, sin derechos de
  administrador, con entrada en Aplicaciones y en el menú Inicio. Se quita en Configuración de Windows › Aplicaciones.
  El programa aún no tiene firma digital; Windows puede avisar en el primer inicio («Más información», «Ejecutar de
  todas formas»).
- **Tras reiniciar el servidor**, el agente indica claramente que el servidor está bloqueado (globo en el icono) en
  lugar de «no accesible». Al iniciar sesión se vuelve a conectar solo.
- **Corregido:** en algunos idiomas del teléfono, la app no volvía a encontrar los cambios hechos sin conexión.
- **Actualizar desde 9.1.1:** instalar el servidor encima, las notas no cambian. Agente: ejecutar el nuevo instalador,
  retira la versión anterior y el emparejamiento se mantiene. Manuales nuevos. Detalles en `docs/versionen/9.1.2.md` (en alemán).

</details>

<details>
<summary><b>9.1.1</b> (09.12.2026): actualización de seguridad, instálala</summary>

- **Corregido: bloquear el servidor con una nota manipulada (ReDoS).** Líneas muy largas, construidas a propósito,
  podían bloquear el servidor para todos, también tras cada reinicio. 34 patrones en el servidor, las consultas y la
  importación funcionan ahora en tiempo lineal, 14 en el navegador y las extensiones también. Encontrado en una
  revisión de código externa.
- **Refuerzo:** las rutas WebSocket se comprueban como las peticiones normales, la protección del correo reconoce
  direcciones NAT64, los instaladores de Linux y Mac comprueban Node.js con una suma fija y solo descargan por HTTPS.
- **Corregido:** la página de inicio de sesión que se recargaba en bucle tras caducar una sesión, los fallos al
  guardar notas compartidas se reintentan, certificado nuevo tras cambiar de dominio, orden con diéresis.
- **Actualizar desde 9.1.0:** instala el servidor encima, las notas no cambian. Lleva la app Android a 9.1.1.
  Detalles en `docs/versionen/9.1.1.md` (en alemán).

</details>

<details>
<summary><b>9.1.0</b> (09.12.2026): texto desde una foto, servidor de prueba por invitación, entrada de la cabina como en Claude</summary>

- **Texto desde una foto** (funciona con Claude Code, desactivado de fábrica): haz una foto o elige una imagen; Claude
  Code en tu propio ordenador lee letra manuscrita e impresa y propone una nota con fechas, que solo se crea tras tu
  confirmación. Claude lee solo esa foto; el servidor elimina antes los datos de ubicación. Requiere el agente Rechner
  9.1.0.
- **Servidor de prueba** (desactivado de fábrica): otras personas prueban backsAIde en tu servidor con un enlace de
  invitación personal. Las cuentas de prueba caducan, la bóveda se restablece tras inactividad; correo, Claude,
  cabina, extensiones y administración están bloqueados para ellas.
- **Cabina de agentes en el móvil:** entrada como en Claude; «+» adjunta imágenes y archivos (PDF, Word, Excel,
  PowerPoint, texto, hasta 10 MB cada uno), un botón redondo envía y detiene.
- **Interfaz:** logotipo arriba, líneas de color muestran la sincronización con el servidor, logotipo fino en las
  pantallas de bienvenida, inicio de sesión y bloqueo. El grafo muestra títulos solo si lo pides. Los avisos ya vistos
  solo vuelven si cambian. Los botones tienen espacio en todas partes.
- **Navegador:** la tecla atrás retrocede paso a paso como en el móvil. Se pueden crear notas nuevas sin conexión (se
  guardan solo en la página abierta hasta que vuelva la conexión). **Android:** avisa una vez, en silencio, cuando el
  agente Rechner lleva un rato ausente.
- **Instaladores de Linux y Mac detrás de tu propio servidor web:** mensaje claro con un certificado autofirmado, ya
  no hay orden certbot para una dirección IP sin dominio.
- **Actualizar desde 9.0.0:** instala el servidor encima, las notas no cambian. Los administradores confirman una vez
  el aviso de privacidad ampliado. Lleva el agente Rechner y la app Android a 9.1.0. Los manuales de 9.0.0 siguen
  valiendo. Detalles en `docs/versionen/9.1.0.md` (en alemán).

</details>

<details>
<summary><b>9.0.0</b> (08.12.2026): nuevo diseño, cabina de agentes en el móvil, una búsqueda para todo</summary>

Primera publicación desde 8.5.1, incluye también 8.6.0, 8.7.0 y 8.8.0 (solo compiladas internamente).

- **Nuevo diseño «papel con violeta»:** papel cálido, violeta solo donde puedes actuar, claro y oscuro legibles según
  WCAG AA. Fuentes servidas por tu propio servidor, ninguna petición a Google. Una cabecera en cada página, como mucho
  un aviso visible (los demás detrás de la campana), la administración muestra primero los problemas, los
  administradores pueden reiniciar el servidor.
- **Cabina de agentes en la app Android:** confirma las sesiones de Claude en tu propio PC con la huella, la cara o el
  PIN en lugar del código. El terminal ocupa la pantalla, línea de entrada propia, desplazamiento atrás deslizando. Si
  un PC no responde, la sesión arranca en el siguiente conectado.
- **Una búsqueda para todo:** encuentra también funciones y ajustes. **El emparejamiento** usa siempre la dirección
  pública. **Valorar** lleva a GitHub Discussions; backsAIde no envía nada.
- **App Android:** claro y oscuro como el móvil, un bloqueo más tranquilo; vuelve a abrir el servidor tras un reinicio.
  Los cambios sin conexión se envían después; ya no se cierra al iniciar en Android 15.
- **Seguridad:** se rechazan las rutas con segmentos de punto o vacíos (antiguo desde 6.3). Agente Rechner: un solo
  interruptor para los comandos (PowerShell y Bash juntos), bloqueado de fábrica.
- **Actualizar desde 8.5.1:** instala el servidor encima, las notas no cambian. Lleva el agente Rechner y la app
  Android a 9.0.0 y revisa después el interruptor de comandos en el icono del agente. **Con Docker:** añade la línea
  `- KILL` bajo `cap_add` en tu propio `compose.yaml`. Manuales nuevos. Detalles en `docs/versionen/8.6.0.md` a
  `9.0.0.md` (en alemán).

</details>

<details>
<summary><b>8.5.1</b> (30.11.2026): el agente Rechner vuelve a conectarse</summary>

- **Agente Rechner:** la versión 8.5.0 ya no se conectaba al servidor y se reiniciaba una y otra vez. Corregido,
  instala el agente Rechner 8.5.1.
- **Servidores anteriores:** la app y el agente Rechner vuelven a conectarse a servidores anteriores a 8.5.0.
- Revisión de seguridad: `rechner status` solo envía la clave tras confirmar la identidad del servidor.
  Detalles en `docs/versionen/8.5.1.md` (en alemán).

</details>

<details>
<summary><b>8.5.0</b> (30.11.2026): identidad del servidor, adjuntos de correo, despertar desde el modo de espera</summary>

- **Identidad del servidor:** antes de enviar nada, la app y el agente Rechner comprueban que responde de verdad tu
  servidor. Si responde otro en tu dirección (por ejemplo en una Wi-Fi ajena), no sale nada. Claude recibe una palabra
  de control. El servidor vigila además los registros públicos de certificados para su dirección.
- **Correo con adjuntos:** desde el dispositivo o las notas, se conservan al reenviar. Más de 14 MB va en varios
  correos; un único archivo mayor va como enlace de descarga tras preguntarte (7 días, revocable).
- **Despertar:** el agente Rechner y la app despiertan un servidor dormido en la red doméstica y avisan si está apagado;
  fuera de casa ayuda un puesto de despertar o el router.
- **Cabina de agentes:** una sesión en el PC sobrevive a un corte de conexión de hasta 10 minutos.
- Incluye todos los cambios de 8.4.0 a 8.4.2. Instala el agente Rechner 8.5.0. Manuales nuevos.
  Detalles en `docs/versionen/8.5.0.md` (en alemán).

</details>

<details>
<summary><b>8.4.2</b> (29.11.2026): el Rechner-Agent se reconecta tras reiniciar el servidor, mensaje correcto</summary>

- El Rechner-Agent sigue activo cuando el servidor se reinicia (por ejemplo para una actualización) y se vuelve a
  conectar. Hasta ahora podía cerrarse sin avisar.
- Si el Rechner-Agent no está conectado y Claude no está instalado en el servidor, el cockpit lo dice tal cual y qué
  hacer (antes, un mensaje erróneo sobre las notas).
- Instala el Rechner-Agent 8.4.2. Detalles en `docs/versionen/8.4.2.md`.

</details>

<details>
<summary><b>8.4.1</b> (29.11.2026): correcciones de la primera prueba real</summary>

- El navegador cierra la sesión solo tras 10 minutos sin actividad (antes 5).
- Las propuestas de inicio de la configuración son tarjetas en lugar de óvalos; el texto ya no toca el borde.
- Rechner-Agent: el emparejamiento con huella también funciona con un certificado de Let's Encrypt.
- Un mensaje claro cuando se rechaza el código de la app de autenticación.

- Detalles en `docs/versionen/8.4.1.md`.

</details>

<details>
<summary><b>8.4.0</b> (29.11.2026): cockpit de agentes: un aviso en lugar de errores, límite de sesiones</summary>



- En servidores sin carpeta de agentes, el cockpit muestra un aviso en lugar de errores; los arranques simultáneos
  respetan el límite de sesiones.
- Pi y Linux: ejecutar una vez `sudo backsaide-systemteile`. El chat en el PC necesita el Rechner-Agent 8.4.0.
- Avisos de privacidad y de licencias ampliados (detalles en `docs/versionen/8.4.0.md`).

</details>

<details>
<summary><b>8.3.1</b> (28.11.2026): actualización desde la interfaz reparada en Pi y Linux</summary>

- En la Raspberry Pi y en Linux, «Instalar ahora» se detenía hasta ahora sin aviso: los ajustes de protección del servicio impedían copiar el programa anterior. A partir de ahora las actualizaciones se instalan de verdad.
- Si el endurecimiento prohíbe alguna vez una llamada al sistema, el servidor informa de un error en lugar de cerrarse sin aviso.
- Los servidores con 8.2.x o 8.3.0 en Pi o Linux necesitan una vez un pequeño ajuste adicional (órdenes en `docs/versionen/8.3.1.md`) o el instalador.
- Código de doble factor: el cursor está en el campo del código en cuanto se pide, también tras un código erróneo.

</details>

<details>
<summary><b>8.3.0</b> (28.11.2026): red doméstica para la cabina, actualización automática, señal de vida, «Was ist neu»</summary>

- Reinicio sin bloqueos: el servidor se detiene ahora en segundos, aunque haya un navegador o la app conectados (hasta
  ahora hasta 90 segundos).
- Nuevo: «Was ist neu» (What's new). Tras cada actualización, cada persona ve una vez qué ha cambiado, marcado como
  actualización de seguridad o como nuevas funciones. Más tarde en Menü › Über (Menu › About).
- Nuevo, opcional y desactivado de fábrica: actualización automática. Solo el propietario la activa
  (Einstellungen › Update, Settings › Update). Solo se instalan actualizaciones firmadas que lleven publicadas al menos
  48 horas, de noche entre las 3 y las 5, tras una copia de seguridad reciente y solo sin ninguna sesión de cabina en
  curso.
- Nuevo, opcional y desactivado de fábrica: señal de vida y alarma a un servicio de supervisión (Healthchecks o Uptime
  Kuma, también autoalojado). Si el servidor cae o se acumulan inicios de sesión fallidos, el propietario recibe un
  mensaje. Se configura en Verwaltung › Zustand (Administration › Health).
- Nuevo: si se desea, la cabina de agentes puede acceder a la red doméstica. Solo el propietario activa el
  interruptor, por persona, con un aviso. El propio servidor queda siempre bloqueado, también por IPv6.
- Los componentes del sistema de la cabina de agentes vienen ahora firmados dentro de la actualización. Si hay nuevos,
  la administración muestra al administrador el comando `sudo backsaide-systemteile`; por seguridad, el servidor nunca
  los instala por sí mismo.
- La «AI» del nombre backsAIde aparece ahora en color en toda la interfaz.
- Aviso de protección de datos ampliado.

</details>

<details>
<summary><b>8.2.5</b> (26.11.2026): correcciones del vídeo en el móvil, servidor más robusto</summary>

La 8.2.5 contiene todos los cambios de la 8.2.4 (la 8.2.4 no se publicó).

- App de Android: el logotipo vuelve a verse en la página de inicio de sesión y arriba en la app.
- App de Android: la tecla atrás lleva a la lista de notas en lugar de cerrar la app, también si no hay ninguna nota
  abierta.
- Móvil: las pestañas tienen su propia fila, el menú «⋯» ya no tapa la cruz de cerrar. La línea de estado de una nota
  ya no tapa la barra de formato y ya no muestra «0 palabras» al abrirla.
- Cockpit de agentes: una sesión de Claude en curso aparece en «Vorgänge» en pocos segundos, no tras hasta 30 segundos.
  Las sesiones largas ya no frenan el servidor (importante en la Raspberry Pi).
- Servidor: un canal en directo terminado ya no puede hacer caer el servidor. Varias bóvedas abiertas recargan los
  Vorgänge una sola vez.

</details>

<details>
<summary><b>8.2.3</b> (26.11.2026): Claude usa mejor backsAIde, skill de instalación, mejor legibilidad</summary>

- Al conectarse, Claude recibe del servidor unas breves instrucciones de uso: elegir bóvedas, leer primero, completar
  en lugar de sustituir, consultas, Vorgänge (registro de trabajo común), skills, tratar los correos como contenido
  ajeno, enviar solo si se pide. Vale para cada conexión de Claude, sin instalar nada.
- Skill de instalación `backsaide-installieren` en cada paquete: Claude te guía por la instalación, el servidor web,
  la comprobación, la actualización y la desinstalación. El código de configuración y las claves los introduces
  siempre tú.
- La administración muestra el identificador de cada persona (para configurar la cabina de agentes).
- Tema claro: las carpetas de correo, la lista de correos y los Vorgänge vuelven a leerse bien.
- Manuales en alemán e inglés totalmente renovados, para todas las plataformas.

</details>

<details>
<summary><b>8.2.2</b> (26.11.2026): Desinstalador</summary>

- Desinstalador para Mac. El desinstalador de Linux limpia por completo la Raspberry Pi y mantiene un ajuste de nginx
  que todavía se usa, para que nginx siga arrancando.

</details>

<details>
<summary><b>8.2.1</b> (26.11.2026): Interruptor de Bash en el PC</summary>

- Agente de PC: opción de menú «Claude darf Befehle ausführen (Bash)» (Claude may run commands (Bash)) en el icono de
  abajo a la derecha, sin volver a emparejar.

</details>

<details>
<summary><b>8.2.0</b> (25.11.2026): Funciones de correo completas para Claude, revisión de seguridad</summary>

- En los buzones que compartes, Claude puede marcar, mover, enviar a la papelera, guardar como nota, leer adjuntos y
  enviar. El envío espera a tu clic, salvo que lo permitas expresamente para un buzón.
- Renombrar y mover carpetas enteras; renovar la clave principal.
- Revisión de seguridad completa con control independiente: código 2FA nuevo para nuevas claves de Claude y
  emparejamientos, protección contra sitios ajenos, nuevas claves de usuario al bloquear un dispositivo, secreto de
  proxy contra direcciones de remitente falsas, bloqueo de red más estricto para la cabina de agentes.

</details>

<details>
<summary><b>8.1</b> (25.11.2026): Módulo de correo electrónico</summary>

- Leer, responder, reenviar y guardar como nota tus propios buzones (por ejemplo AOL, GMX, mail.de).

</details>

<details>
<summary><b>8.0</b> (25.11.2026): Núcleo y módulos</summary>

- 14 módulos para activar y desactivar (el administrador los habilita, cada persona elige por sí misma), sugerencias
  de inicio tras la configuración, más servidores MCP para Claude en la cabina de agentes.

</details>

Todas las versiones: [`CHANGELOG.md`](CHANGELOG.md), detalles de cada versión en [`docs/versionen/`](docs/versionen/).

## ¿Qué es backsAIde?

backsAIde es un servidor autoalojado para notas en formato Markdown. Funciona en una Raspberry Pi, un servidor Linux,
un NAS, un Mac o un ordenador con Windows. Abres tus notas en el navegador o en la aplicación Android; varias personas
pueden escribir a la vez en la misma nota. El manejo se inspira en programas de notas conocidos; el código es
totalmente propio.

**Sin telemetría:** el programa no envía por sí mismo ningún dato al titular de los derechos ni a terceros. Tus notas
se quedan en tu servidor.

## Funciones (estado 8.5)

- **Varios usuarios y bóvedas:** administradores y miembros, bóvedas personales y compartidas, roles (propietario,
  editor, lector) y excepciones por carpeta o nota. Cada bóveda tiene su propia clave; las notas se guardan cifradas
  en el disco.
- **Inicio de sesión sin contraseña:** clave de acceso (passkey) por dispositivo, inicio de sesión en dos pasos, claves
  de reserva, emparejamiento de nuevos dispositivos por código o código QR.
- **Editor:** vista previa en directo, vista de código fuente y de lectura, enlaces wiki, incrustaciones, callouts,
  tareas, tablas, propiedades, fórmulas (KaTeX), diagramas (Mermaid), visor de PDF.
- **Colaboración en tiempo real:** escritura simultánea sin copias de conflicto (Yjs), indicador de presencia,
  versiones y papelera.
- **Espacio de trabajo:** pestañas y grupos de pestañas, grafo, enlaces entrantes, esquema, marcadores, calendario,
  tablón (JSON Canvas), vistas de base de datos (`.base`), búsqueda con operadores, plantillas y notas diarias.
- **Módulos:** núcleo más 14 módulos para activar y desactivar, por ejemplo correo electrónico, cabina de agentes,
  agente de PC, skills, extensiones. Desactivar nunca borra datos.
- **Correo electrónico:** leer y responder tus propios buzones, enviar adjuntos (archivos grandes como enlace de descarga), guardar como nota; Claude solo en los buzones que tú
  compartes.
- **Conexión de IA (MCP):** con tu permiso, Claude u otro asistente lee y escribe notas, usa consultas, tareas, skills
  y Vorgänge (registro de trabajo común). Permisos por bóveda y carpeta. Lo que lee el asistente llega a su proveedor.
- **Cabina de agentes:** Claude Code en el navegador y en el móvil, cada persona en su propia área aislada (Linux y
  Raspberry Pi). Acceso a la red doméstica si se desea, activado solo por el propietario para cada persona.
- **Agente de PC:** Claude trabaja en tu propio PC con Windows y se comunica con backsAIde; comandos solo si los
  permites en el PC.
- **Importación y exportación:** importación desde Obsidian, Evernote, Notion, Joplin, Google Keep y otros programas.
  Exportación como ZIP de Markdown, Word y Excel, traslado de una bóveda entera.
- **Aplicación Android:** la misma interfaz que en el navegador, copia sin conexión con sincronización posterior.
- **Identidad del servidor:** la app y el agente Rechner comprueban antes de cada envío que hablan con tu servidor;
  palabra de control para Claude; aviso ante certificados ajenos para tu dirección.
- **Despertar:** el agente Rechner y la app despiertan servidores dormidos (PC, Mac, NAS) en la red doméstica, un puesto
  de despertar fuera de casa.
- **Funcionamiento:** HTTPS con Let's Encrypt o certificado de red doméstica, copia de seguridad diaria,
  restauración en el navegador, actualizaciones firmadas, desinstaladores para todas las plataformas, «Was ist neu»
  tras cada actualización. Opcional y desactivado de fábrica: actualización automática y señal de vida y alarma a un
  servicio de supervisión.

## Instalación

Paquetes listos: [Releases](https://github.com/backsAIde/backsAIde/releases). Cada paquete contiene un manual en PDF y
el skill `backsaide-installieren`, con el que Claude te guía por la instalación.

| Plataforma | Carpeta | Nota |
| --- | --- | --- |
| Raspberry Pi 4 (configurada desde el PC con Windows) | `installer/windows`, `installer/pi` | escribe la tarjeta de memoria y configura la Pi |
| Linux (Debian, Ubuntu; x64 y arm64) | `installer/linux` | también para servidores en la nube |
| NAS con Docker | `installer/nas` | guía `ANLEITUNG-NAS.md`, en inglés `NAS-GUIDE-EN.md` |
| Mac | `installer/mac` | macOS 12 o más reciente, **sin probar en absoluto** |
| Windows como servidor | `installer/windows-server` | |

> **Nota sobre el Mac:** la versión para Mac no se ha probado en absoluto. Nunca se ha instalado ni usado en un Mac real. Úsala solo para probar y comunica los problemas en los issues.

Opcional y desactivado de fábrica: actualización automática (solo versiones firmadas, 48 horas de espera, de noche) y
señal de vida a un servicio de supervisión (Healthchecks o Uptime Kuma). Ambas cosas solo las activa el propietario del
servidor; el titular de los derechos no recibe ningún dato con ello.

Desde el código fuente (Node.js 22.13 o más reciente):

```
npm ci
npm run check         # build UI, type check, lint, tests
npm start             # start a development server
npm run build:server  # build the server bundle into dist/
```

Documentación para desarrolladores: `docs/ENTWICKLUNG.md`.

## Relacionado: tokenspAIre

[tokenspAIre](https://github.com/backsAIde/tokenspAIre) es una herramienta gratuita e independiente para Claude Code (licencia MIT). Mide la carga base fija de tokens que lee cada paso, la reduce sin borrar nada y compara el consumo antes y después. Cada cambio se puede deshacer. También funciona sin backsAIde.

## Licencia

Copyright (C) 2026 Timo Kaepplinger.

backsAIde es software libre: puedes usarlo, compartirlo y modificarlo según los términos de la GNU Affero General
Public License, versión 3 o (a tu elección) cualquier versión posterior, de forma privada o comercial y sin coste.
Texto de la licencia: `LICENSE.txt`, aviso de derechos de autor: `NOTICE`, licencias de los componentes de terceros:
`LIZENZEN.md`. Quien ofrezca una versión modificada a través de una red debe ofrecer su código fuente a los usuarios
(AGPL sección 13). Quien modifique backsAIde debe poner para ello `SOURCE_URL` en `packages/core/src/index.ts` con su
propio repositorio; a él apuntan los enlaces al código fuente en la aplicación y en la página `/download`.

Timo Kaepplinger usa el nombre backsAIde para el proyecto original. Por favor, distribuye las versiones modificadas con
otro nombre; esto no limita los derechos que otorga la AGPL.

Obsidian, Evernote, Notion, Joplin, Google Keep, Logseq, Claude, Anthropic, Raspberry Pi, GitHub, Healthchecks, Uptime
Kuma y otros nombres citados aquí son marcas de sus titulares. Solo se mencionan de forma descriptiva (por ejemplo como fuente de importación);
backsAIde no tiene ninguna relación con ellos.



**Sin garantía:** backsAIde se ofrece de forma gratuita y sin garantía, en la medida en que la ley lo permita (AGPL
secciones 15 y 16). La responsabilidad legal por dolo y negligencia grave, por daños a la vida, al cuerpo o a la salud
y según la ley alemana de responsabilidad por productos defectuosos (Produkthaftungsgesetz) no se ve afectada.

**Sin promesa de soporte:** no hay soporte garantizado. Las actualizaciones se publican de forma voluntaria, sin
compromiso. Esto vale también para la actualización automática: es una comodidad, no una promesa de que se publiquen
actualizaciones ni de que estén libres de errores.

## Participar y seguridad

- Contribuciones: `CONTRIBUTING.md` (Developer Certificate of Origin, regla de sala limpia).
- Por favor, informa de las vulnerabilidades de forma confidencial: `SECURITY.md`.
- Protección de datos del software: `DATENSCHUTZ.md`. Aviso legal: `IMPRESSUM.md`.
- ¿Usas backsAIde en una asociación o en una empresa? Cuéntanoslo con gusto en info@backsAIde.de. Es voluntario, no se
  informa de nada automáticamente.

Las versiones anteriores hasta la 6.x se conservan solo para lectura en el archivo; solo se sigue desarrollando la 8.x.
