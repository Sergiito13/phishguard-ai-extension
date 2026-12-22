# PRIV-003 — Minimización de datos y comunicaciones API

Base: `f968bd90c1c47e94ede2ccdc58454f00466869f1` (PRIV-002).
Rama: `feature/resilience-hardening`.

## Contrato de datos mantenido

- POST a la ruta local existente `/api/v1/analyze`: JSON con una sola
  propiedad `url`, que contiene esquema HTTP(S), hostname y puerto no
  predeterminado del origen, más una barra final. Se excluyen credenciales
  de la URL, ruta, parámetros y fragmento (comportamiento ya existente).
  La extensión no solicita el sitio analizado desde el cliente de API.
- GET a la ruta local existente `/api/v1/health`: sin cuerpo ni datos
  del historial o sitio analizado.
- Se preserva la lista cerrada de campos del resultado de análisis, la
  validación de origen y el contrato de estado/versión de salud. No se
  reenvían campos adicionales. Los strings de versión válidos conservan
  su semántica y no se cambia el modelo.
- No se añaden permisos, destinos, identificadores, telemetría ni
  configuración de red. No se alteran backend, corpus o modelo.

## Política explícita de transporte

Ambos clientes usan un único conjunto de opciones RequestInit:

| Opción | Valor | Intención |
| --- | --- | --- |
| credentials | omit | No enviar las credenciales gestionadas por fetch |
| cache | no-store | No utilizar ni actualizar la caché HTTP del navegador |
| redirect | error | Rechazar cualquier redirección automática |
| referrerPolicy | no-referrer | No enviar Referer |

Referencia técnica: https://developer.mozilla.org/en-US/docs/Web/API/RequestInit.

La política de redirección impide que fetch siga un Location que devuelva
el servidor. Se verifica también response.redirected como defensa
adicional para transportes sustituidos; esa comprobación posterior no
revierte una transferencia que ya haya ocurrido. Un error de redirección
nativo se clasifica como error de conexión, con el circuit breaker y
deadline existentes, sin nuevo reintento automático. Si el servidor local
redirige por una barra final o un proxy, debe usar directamente las rutas
canónicas existentes; no se amplía la política para seguir redirecciones.

Los errores de red no retienen la excepción original como cause (puede
contener una URL o detalles privados). El background registra mensajes
fijos o la clave estable de error de análisis, sin imprimir excepciones
crudas. Se preserva la clasificación y recuperación previas; se renuncia
deliberadamente al detalle de excepciones en estos registros.

## Alcance y límites

- No es anonimato: el backend sigue conociendo el origen analizado y puede
  registrar solicitudes. Fetch puede enviar otros metadatos de protocolo
  como Origin y cabeceras gestionadas por el navegador. No se intenta
  ocultarlos ni se simula el comportamiento de un sitio real.
- no-store es para caché HTTP, no para el caché de análisis local, historial
  opt-in ni logs del backend. Los mecanismos de aplicación siguen intactos.
- El endpoint HTTP loopback no se sustituye por HTTPS ni se habilita un
  endpoint remoto; no se certifica cifrado, autenticación del servicio local
  ni comportamiento de proxies o extensiones externas.
- La minimización de logs se limita a este background y clientes. No
  garantiza borrado físico, ausencia de registros del navegador ni ausencia
  de información en campos permitidos de un backend no confiable.
- La verificación de transmisión real de cabeceras, redirecciones y
  almacenamiento HTTP en Chromium/Firefox queda pendiente de las pruebas
  de navegador con fixture local y perfiles de prueba.

## Validación automatizada

20 pruebas nuevas en `lib/api/apiPrivacyTransport.test.ts` (14 de análisis,
6 de salud): destino fijo, cuerpo mínimo, opciones de privacidad, esquema
de respuesta, URLs no válidas, cancelación, rechazo de redireccionamientos
simulados, errores sin causas privadas y recuperación del circuit breaker
y caché de salud. No hay peticiones reales ni tráfico a dominios de prueba;
se sustituye fetch en los tests y se emplean dominios example.test.

Preflight previsto: 799/799 tests en 48 archivos con 20 nuevas pruebas
verificadas, TypeScript, ESLint, self-tests BVR, ambos builds, auditoría de
permisos, assets, benchmark y estabilidad. Se mantienen los presupuestos
originales sin aumentarlos; los deltas de tamaño se comparan con PRIV-002
optimizado (Chrome 636953 B, Firefox 637070 B, JS 428941 B, inicio popup
335557 B). El informe anterior BVR-008 se conserva como evidencia histórica.

Ejecutar Apply-PRIV-003.ps1 y Validate-PRIV-003.ps1 desde el repositorio
limpio. No realizan commit, push ni merge. PASS automatizado no equivale
a aceptación de publicación. Quedan pendientes pruebas en navegadores
instalados y validación visual y de persistencia de PRIV-002.
