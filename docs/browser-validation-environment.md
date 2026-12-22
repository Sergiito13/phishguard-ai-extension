# BVR-001 — Entorno de validación en navegadores

Base: `0a32d52208b23ecb5c8c924107ce391af6e9284c` (RES-010), rama
`feature/resilience-hardening`. RES-010 obtuvo 717/717 pruebas en tres
ejecuciones, 44 archivos, builds y presupuestos aprobados. BVR-001 prepara
un entorno de pruebas; no certifica todavía Chrome ni Firefox.

## Arquitectura

- `scripts/browser-validation/fixture.mjs` utiliza exclusivamente módulos
  integrados de Node compatibles con Bun. No añade dependencias.
- API sintética `http://127.0.0.1:8000/api/v1`, con el contrato actual de
  `/health` y `/analyze`. Solo acepta los orígenes sintéticos normalizados
  `http://127.0.0.1:8001/` y `http://127.0.0.1:8002/`.
- Dos páginas locales independientes en los puertos 8001 y 8002. Ambas
  tienen una segunda ruta del mismo origen para verificar normalización.
- La API y las páginas se ejecutan en procesos independientes: se puede parar
  la API sin cerrar las páginas. No se hacen solicitudes a servicios externos.
- No se almacenan URLs, contenido, credenciales ni datos de usuarios. La consola
  del fixture muestra solo el número de peticiones aceptadas y el modo.
- No se instala un servidor en el paquete de la extensión; no se cambia código
  runtime, manifiestos, permisos, API de producción ni presupuestos.

## Inicio (Windows, PowerShell)

Cierra primero el backend real de desarrollo si está usando el puerto 8000.
No se detienen procesos automáticamente. Si cualquier puerto está ocupado,
identifica el proceso y libera el puerto solo si te pertenece.

Desde la raíz del repositorio, en una terminal:

```powershell
bun scripts/browser-validation/fixture.mjs pages
```

En otra terminal, desde la misma raíz:

```powershell
bun scripts/browser-validation/fixture.mjs api ok
```

Comprueba desde una tercera terminal:

```powershell
Invoke-RestMethod 'http://127.0.0.1:8000/api/v1/health'
Invoke-RestMethod 'http://127.0.0.1:8000/api/v1/analyze' -Method Post `
  -ContentType 'application/json' -Body '{"url":"http://127.0.0.1:8001/"}'
```

Ese POST de diagnóstico incrementa el contador; reinicia el fixture antes de
medir el número de solicitudes del navegador. La respuesta no procede del
modelo real. Usa perfiles de navegador separados sin cuentas personales.

## Modos de la API

Para cambiar de modo, detén solo la terminal de API con Ctrl+C y vuelve a
lanzar `bun scripts/browser-validation/fixture.mjs api <modo>`. Las páginas
continúan disponibles. El modo se fija al arrancar; no hay endpoint de control.

| Modo | Resultado sintético | Uso previsto |
| --- | --- | --- |
| ok | HTTP 200, not_flagged, 0.1 | Análisis normal y caché |
| flagged | HTTP 200, potential_phishing, 0.9 | Avisos locales con permisos autorizados |
| timeout | Respuesta prevista a los 18 s, si la conexión sigue abierta | Deadline HTTP de 15 s |
| rate-limit | HTTP 429, Retry-After: 20 | Cooldown y recuperación manual |
| unavailable | HTTP 503, Retry-After: 20 | Modelo no disponible |
| invalid-json | HTTP 200, cuerpo JSON incorrecto | Rechazo de una respuesta inválida |
| API detenida | Conexión no disponible | Recuperación de conexión |

Health sigue siendo healthy en los seis modos: se simula el fallo de análisis,
no la caída del proceso. Para simular una caída completa detén el proceso API.
La caché y el breaker de la extensión pueden sobrevivir al cambio de modo;
usa el refresh explícito o un origen nuevo y respeta el cooldown. Para casos
independientes utiliza un perfil nuevo o reinicia su estado de prueba. No se
requiere que una respuesta tardía llegue tras el aborto de la conexión.

## Carga de builds reales

1. `bun run build` y `bun run build:firefox`.
2. Chrome: abre `chrome://extensions`, habilita modo desarrollador y carga sin
   empaquetar `.output/chrome-mv3` desde un perfil de pruebas separado.
3. Firefox (mínimo 140 según el manifiesto): abre `about:debugging#/runtime/this-firefox`,
   carga temporalmente `.output/firefox-mv2/manifest.json` desde un perfil de pruebas.
4. Abre `http://127.0.0.1:8001/` o `http://127.0.0.1:8002/` y prueba el popup.
   No navegues por sitios externos con este fixture activo; devuelve 422 para
   cualquier URL ajena a las páginas de prueba. Los resultados son sintéticos.
5. Detén los dos procesos con Ctrl+C y retira los complementos de prueba al acabar.

## Criterios de aceptación BVR-001

- Self-test en puertos loopback efímeros: seis modos, página, health y rechazo
  de orígenes externos y rutas no normalizadas; timeout abreviado a 20 ms en
  el self-test. No requiere Chrome/Firefox ni el puerto 8000.
- Compile, lint, 717 pruebas/44 archivos, ambos builds, manifiestos, assets y
  presupuestos de rendimiento. Comparar tamaños con RES-010: 633935 B Chrome,
  634052 B Firefox, 426518 B JS, 334591 B inicio popup. No modificar límites.
- Los únicos cambios de esta fase son este documento y fixture.mjs. No se
  autoriza merge ni push automático. Registrar resultados observados.

## Registro para BVR-002 y posteriores

Usar la matriz M01–M10 de `docs/resilience-regression-validation.md` como base.
Por caso anotar: ID, commit, navegador y versión, perfil, modo del fixture,
resultado esperado, resultado observado, PASS/FAIL/BLOCKED y evidencia sin
información sensible. No marcar PASS si no se ejecutó en navegador real.

BVR-001 no mide memoria, no ejecuta el entrypoint en un navegador, no reproduce
la suspensión del service worker y no demuestra ausencia de fugas. Estas tareas
pertenecen a las siguientes fases de Browser Validation.
