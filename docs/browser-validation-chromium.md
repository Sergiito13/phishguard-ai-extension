# BVR-002 — Chromium: validación asistida del popup real

Base `ef62af7b5c9e5b491294d590ea75ddcbed2950bd` (BVR-001), rama
`feature/resilience-hardening`. El preflight automatizado conserva 717 tests en
44 archivos, ambos builds y los presupuestos. No cambia producción, manifiesto,
permisos, dependencias ni el fixture BVR-001.

## Por qué asistida

El runner automatiza el arranque y cierre de sus propios fixtures, los cambios
 de modo, el recuento de peticiones aceptadas, las esperas de cooldown y el registro
 JSON. El operador usa el popup de la barra de herramientas de un navegador real
 y confirma las observaciones. Abrir popup.html en una pestaña normal no equivale
 al popup asociado a activeTab. No se simula la concesión del permiso ni se abre
 un puerto de depuración remota. No es una suite E2E desatendida.

## Preparación

1. Aplicar y ejecutar Validate-BVR-002.ps1. Cerrar el backend real o los fixtures
   anteriores si ocupan 8000–8002; no matar procesos ajenos. El runner inicia sus
   propias instancias; no arrancar las de BVR-001 por separado.
2. Desde la raíz ejecutar `bun scripts/browser-validation/chromium.mjs`.
   Imprime una ruta nueva de perfil de pruebas y de la extensión compilada.
3. En una segunda terminal PowerShell, sustituir la ruta de perfil por la que
   imprime el runner. Ajustar la ubicación de Chrome si se instaló en otro lugar:

   ```powershell
   $profile = 'RUTA-EXACTA-IMPRESA-POR-EL-RUNNER'
   $chrome = Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'
   & $chrome "--user-data-dir=$profile" --no-first-run --no-default-browser-check 'chrome://extensions/'
   ```

   Alternativamente usar Chromium y su ejecutable local. No usar el perfil personal.
4. En `chrome://extensions` activar modo desarrollador y cargar sin empaquetar
   `.output/chrome-mv3`. Fijar el icono en la barra. No iniciar sesión. Abrir
   `chrome://version` para registrar versión y confirmar que Profile Path cuelga
   del perfil indicado por el runner. Si la carga no está disponible, marcar
   bloqueado; no desactivar políticas del equipo ni usar el perfil habitual.
5. Abrir exclusivamente las páginas loopback indicadas. En configuración de la
   extensión, desactivar analizar al abrir y analizar durante navegación. No
   conceder permisos opcionales de avisos/notificaciones en esta fase. Volver a
   la pestaña local y confirmar READY en el runner.

## Casos guiados

| ID | Modo | Invariante | Peticiones aceptadas |
| --- | --- | --- | ---: |
| C01 | ok | Resultado experimental y detalles | 1 |
| C02 | flagged | Posible phishing, no amenaza confirmada | 1 |
| C03 | offline | Error de conexión, sin resultado | 0 (API detenida) |
| C04 | ok | Recuperación explícita de conexión | 1 |
| C05 | timeout | Deadline HTTP sin resultado tardío | 1 |
| C06 | ok | Recuperación explícita del timeout | 1 |
| C07 | invalid-json | Error de validación sin clasificación | 1 |
| C08 | rate-limit | 429, nuevo intento dentro del cooldown sin HTTP | 1 |
| C09 | ok | Recuperación después de esperar 21 s | 1 |
| C10 | unavailable | 503 sin clasificación | 1 |
| C11 | ok | Recuperación después de esperar 21 s | 1 |
| C12 | ok | Autoanálisis al reabrir, caché del mismo origen | 1 |
| C13 | timeout | Doble inicio y navegación/cierre durante solicitud | 1 |

Seguir las instrucciones de cada caso impresas por el runner (en inglés para
compatibilidad con terminales). Usar el botón real de la extensión. El clic
manual fuerza actualización, por lo que la prueba de caché usa autoanálisis
al reabrir y una ruta distinta del mismo origen. El caso C08 exige repetir
inmediatamente, antes de 20 segundos; si no se pudo, registrar BLOCKED. La
espera posterior es conservadora; no garantiza precisión del reloj del navegador.
Los recuentos se basan en líneas del fixture (solicitudes aceptadas), no en todas
las solicitudes HTTP ni en métricas del navegador. En offline no hay contador
remoto; la observación de error es manual. No hacer POST de diagnóstico mientras
corre la suite, porque altera el contador. No usar servicios ni páginas externas.

Registrar PASS solo si se observaron todos los resultados esperados del caso.
FAIL o BLOCKED detienen la secuencia para no contaminar los siguientes casos.
El runner conserva `browser-results.json` tras cada caso, logs de sus fixtures
 y el perfil aislado fuera del repositorio. Al finalizar cierra solo los procesos
 de fixture que creó; cerrar el navegador de pruebas manualmente. No publicar
 el perfil ni logs que incluyan rutas personales. Si se interrumpe, el resultado
queda INCOMPLETE (no PASS). Empezar de nuevo con un perfil nuevo tras resolver
el defecto. No confundir el self-test del runner con pruebas reales de Chrome.

## Criterios de aceptación

- Preflight: self-tests BVR-001 y BVR-002, compile, lint, Vitest 717/717,
  builds, manifiestos, assets y benchmark sin incrementos frente a RES-010.
- Navegador: 13 casos PASS observados, contador de solicitudes aceptadas conforme,
  versión registrada y archivo de evidencia. Cualquier discrepancia se investiga
  antes de afirmar que Chromium está validado.
- No se certifica suspensión de service worker, modo privado, historial,
  permisos, notificaciones, memoria ni Firefox; quedan en las fases siguientes.
- No hacer commit/push automático ni merge. No se han ejecutado los casos reales
  al preparar este documento.
