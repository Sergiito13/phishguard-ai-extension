# BVR-003 — Firefox: validación asistida del popup real

Base `91d0df52bb9c28932b844c9032122fda080b958a` (BVR-002), rama
`feature/resilience-hardening`. El preflight automatizado conserva 717 tests en
44 archivos, ambos builds y los presupuestos. No cambia producción, manifiesto,
permisos, dependencias, el fixture BVR-001 ni el runner Chromium BVR-002.
La matriz F01–F13 replica C01–C13 para comparar ambos navegadores.

## Por qué asistida

El runner automatiza el arranque y cierre de sus propios fixtures, los cambios
 de modo, el recuento de peticiones aceptadas, las esperas de cooldown y el registro
 JSON. El operador usa el popup de la barra de herramientas de un navegador real
 y confirma las observaciones. Abrir popup.html en una pestaña normal no equivale
 al popup asociado a activeTab. No se simula la concesión del permiso ni se abre
 un puerto de depuración remota. No es una suite E2E desatendida.

## Preparación

1. Aplicar y ejecutar Validate-BVR-003.ps1. Cerrar el backend real o los fixtures
   anteriores si ocupan 8000–8002; no matar procesos ajenos. El runner inicia sus
   propias instancias; no arrancar las de BVR-001 por separado.
2. Desde la raíz ejecutar `bun scripts/browser-validation/firefox.mjs`.
   Imprime una ruta nueva de perfil de pruebas y de la extensión compilada.
3. En otra terminal PowerShell, usar la ruta de perfil **nueva y vacía** que
   imprime el runner (creada fuera del repositorio). Ajustar la ubicación de
   Firefox si se instaló en otro lugar:

   ```powershell
   $profile = 'RUTA-EXACTA-IMPRESA-POR-EL-RUNNER'
   $firefox = Join-Path $env:ProgramFiles 'Mozilla Firefox\firefox.exe'
   & $firefox -no-remote -profile "$profile" 'about:debugging#/runtime/this-firefox'
   ```

4. Desde `about:support`, comprobar que el perfil usado coincide exactamente
   con el que indica el runner y anotar la versión (solo el número y, si
   corresponde, el sufijo esr). El manifiesto de PhishGuard exige Firefox
   140.0 o posterior. No usar la cuenta ni el perfil personal.
5. En `about:debugging` > This Firefox, cargar temporalmente la extensión
   seleccionando `.output/firefox-mv2/manifest.json`. Verificar ID
   `phishguard-ai@sergiito13`, fijar su icono a la barra y utilizar ese popup.
   La carga temporal desaparece al cerrar/reiniciar Firefox; no recargar
   el complemento durante la secuencia. No cambiar las políticas de firma,
   permisos de seguridad ni preferencias avanzadas del navegador. Si Firefox
   no permite la instalación de prueba, abortar.
6. Antes de abrir las páginas loopback, comprobar en configuración de
   PhishGuard que analizar al abrir y analizar durante navegación están
   desactivados. No activar avisos, notificaciones ni conceder permisos
   opcionales. Registrar versión y confirmar READY en el runner.
   Cualquier solicitud de análisis aceptada antes de READY invalida la
   preparación: empezar otra vez con un perfil limpio.

Referencia Mozilla: [instalación temporal en Firefox](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/).

Colocar Firefox y la terminal lado a lado: al cambiar el foco, el popup real
puede cerrarse. Observar cada caso en el popup antes de responder en terminal.

## Casos guiados

| ID | Modo | Invariante | Peticiones aceptadas |
| --- | --- | --- | ---: |
| F01 | ok | Resultado experimental y detalles | 1 |
| F02 | flagged | Posible phishing, no amenaza confirmada | 1 |
| F03 | offline | Error de conexión, sin resultado | 0 (API detenida) |
| F04 | ok | Recuperación explícita de conexión | 1 |
| F05 | timeout | Deadline HTTP sin resultado tardío | 1 |
| F06 | ok | Recuperación explícita del timeout | 1 |
| F07 | invalid-json | Error de validación sin clasificación | 1 |
| F08 | rate-limit | 429, nuevo intento dentro del cooldown sin HTTP | 1 |
| F09 | ok | Recuperación después de esperar 21 s | 1 |
| F10 | unavailable | 503 sin clasificación | 1 |
| F11 | ok | Recuperación después de esperar 21 s | 1 |
| F12 | ok | Autoanálisis al reabrir, caché del mismo origen | 1 |
| F13 | timeout | Doble inicio y navegación/cierre durante solicitud | 1 |

Seguir las instrucciones de cada caso impresas por el runner (en inglés para
compatibilidad con terminales). Usar el botón real de la extensión. El clic
manual fuerza actualización, por lo que la prueba de caché usa autoanálisis
al reabrir y una ruta distinta del mismo origen. El caso F08 exige repetir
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
el defecto. No confundir el self-test del runner con pruebas reales de Firefox.

## Criterios de aceptación

- Preflight: self-tests BVR-001, BVR-002 y BVR-003, compile, lint, Vitest 717/717,
  builds, manifiestos, assets y benchmark sin incrementos frente a RES-010.
- Navegador: 13 casos PASS observados, contador de solicitudes aceptadas conforme,
  versión registrada, ID, SHA-256 del manifiesto y archivo de evidencia. Cualquier discrepancia se investiga
  antes de afirmar que Firefox está validado.
- No se certifican reinicios de Firefox, persistencia tras reinicio, modo privado,
  historial, permisos opcionales, notificaciones ni memoria de navegador;
  quedan en fases siguientes. Chromium tiene evidencia independiente.
- No hacer commit/push automático ni merge. No se han ejecutado los casos reales
  al preparar este documento.

## Follow-up observation (2026-12-29)

The live Firefox 162.0.2 browser-action validation and supplemental protection
center/private-window checks are recorded in
[the observed results](browser-validation-firefox-observed.md). The fixture
now provides the Firefox UUID-origin CORS preflight required by the actual
browser while preserving the original synthetic allowlist.
