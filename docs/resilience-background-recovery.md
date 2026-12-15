# RES-005 — Recuperación del background

Windows, Bun 1.2.5, rama `feature/resilience-hardening`, base `385297f`.
Línea base reproducida en el árbol limpio antes de editar: 583 pruebas en 38 archivos (2,54 s).

## Diseño

Tras revisar los cuatro documentos de resiliencia, WXT, TypeScript, ESLint, el
background, el coordinador, el cliente y las pruebas de recuperación y storage,
se conserva el registro síncrono de listeners. Cada cliente normal inicia una
única lectura al construirse. Los análisis concurrentes comparten su promesa
antes de decidir si pueden enviar HTTP. La caché sigue pudiendo responder sin
esperarla. Cancelar un consumidor no cancela la hidratación. El coordinador
mantiene la deduplicación y la cancelación por consumidor.

El cliente normal recibe exclusivamente storage.session. El coordinador privado
sigue usando el cliente por defecto en memoria, ahora separado del normal.
No existe copia en local. El arranque no consulta el backend, reproduce mensajes
ni programa solicitudes. Se conservan 30 s de IPC y 15 s de HTTP de RES-001/003.

El registro phishguard:breaker:v1 admite exactamente cuatro propiedades propias
de datos enumerables sobre un objeto plano. Todos los valores son enteros seguros.

- version vale 1. at es la fecha Unix en ms de la transición, positiva y sin futuro.
- failures vale 1 o 2 con delay cero para conservar el umbral entre reinicios.
  Un 3 representa OPEN, incluso por 429/503 inmediato, con delay de 15 000 a
  300 000 ms según RES-003. El estado sano se representa por ausencia.
- No se serializan origen, URL, credenciales, contenido, identificadores, modo
  de navegación, generación ni ocupación del único puesto HALF_OPEN.
- Al restaurar se resta el tiempo transcurrido y se usa performance.now() desde
  ese momento. Un plazo cumplido permite una única prueba a petición del siguiente
  llamante. Interrumpirla deja la apertura anterior recuperable. La cancelación
  libera el puesto sin escribir. Un éxito limpia el registro y un fallo de la
  prueba vuelve a abrir según RES-003.
- Se descarta el registro al cumplir cinco minutos desde la elegibilidad o desde
  el último fallo parcial. Es una ventana adicional igual al máximo de RES-003
  para recuperar una prueba interrumpida sin arrastrar incidentes antiguos.
  La antigüedad máxima al restaurar es diez minutos. La expiración se evalúa
  al leer, sin temporizadores de limpieza ni cambios a la política en memoria.
  Los registros inválidos o caducados se eliminan en segundo plano.

## Fallos y límites

StorageDeadline de RES-004 limita la espera a 1000 ms por operación. Ausencia,
denegación, excepción, rechazo o lectura tardía dejan operativo el breaker en
memoria. La lectura tardía se ignora. Las escrituras no bloquean la respuesta.
Cada transición captura su fecha al producirse. Una operación nativa pendiente
mantiene la exclusión incluso tras timeout y acumula solo el último cambio,
incluidas eliminaciones. Al finalizar solo se despacha ese cambio si existe.
No se reintenta una revisión fallida ni se escribe por éxitos consecutivos.

La exclusión y las generaciones viven en un worker. Si termina antes de persistir,
puede perderse una transición o completarse una escritura anterior en otra vida
del worker. La API usada carece de cancelación y comparación atómica de versiones.
Una operación que nunca termina impide nuevas escrituras durante esa vida.
La caducidad limita la restauración de datos obsoletos. Cambios del reloj civil
entre instancias pueden alterar el tiempo restante y la suspensión puede retrasar
los timers. No se garantiza persistencia al finalizar la sesión del navegador.

## Validación observada

- `bun run compile` y `bun run lint` sin diagnósticos.
- `bun run test:run` con 605 pruebas correctas en 39 archivos, 1,95 s.
  Las 22 nuevas usan fetch simulado, almacenamiento de sesión simulado y relojes
  falsos. Cubren reinicios, umbral, Retry-After, prueba interrumpida, cancelación,
  concurrencia, caché, datos anómalos, ausencia, denegación, cuota, timeout,
  lectura tardía y ambos órdenes de escritura y eliminación.
- `bun run build` produjo Chrome MV3 (WXT indicó Built en 2,285 s).
  `bun run build:firefox` produjo Firefox MV2 (Finished en 1,796 s).
- `bun scripts/validate-manifests.mjs` pasó permisos obligatorios y opcionales,
  orígenes, identidad y declaración de Firefox. Con
  `Get-FileHash .output/*-mv?/manifest.json` los SHA-256 coincidieron antes y
  después con los artefactos existentes, sin reconstrucción previa de la base.
  Chrome `B30430412BCA99CC6DF5653A90948B017DECE7136C195D0B5EEFADA95B645021`,
  Firefox `84C58A278067C16E0925981A305E180D904CF02AE082BC904CFA757107A64BB9`.
- `bun run assets:validate` pasó en ambos con cuatro WOFF2, PNG y licencias.
- `bun run benchmark:check` pasó sin infracciones ni ajustes de presupuestos.

| Bytes             | Chrome | Firefox | Límite |
| ----------------- | -----: | ------: | -----: |
| Total             | 627915 |  628032 | 650000 |
| Inicio del popup  | 331108 |  331108 | 340000 |
| Entrada del popup | 266784 |  266784 | 280000 |
| JavaScript        | 420498 |  420498 | 430000 |
| Fuentes           | 138892 |  138892 | 140000 |

En 100 muestras, p95 en ms de lectura de caché 0,00182, escritura 0,00224,
ocho consumidores 0,0656, análisis en caché 0,0092 y sesión con flush 0,01496.
Incluido calentamiento, 120 llamadas sintéticas para 120 grupos de ocho, cero
llamadas por análisis en caché, 2400 lecturas de sesión, 120 escrituras y cero
eliminaciones. Cero solicitudes y consumidores pendientes tras la limpieza.
Estas cargas no miden el arranque real. No se validaron suspensión, reinicio,
aislamiento privado ni latencia extremo a extremo en navegadores reales.
No se contactaron servicios de la extensión.
