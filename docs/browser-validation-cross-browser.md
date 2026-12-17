# BVR-004 — Validacion cruzada de Chromium y Firefox

Base: `c4a9e2e1fd0dfb1cf9d796801af944234b196a4c` (BVR-003).
Rama: `feature/resilience-hardening`.

Esta fase añade un coordinador y comparador de evidencias, sin cambiar el fixture
BVR-001, los runners BVR-002/003, código de producción, permisos, dependencias
ni manifiestos. Los 13 casos de Firefox y Chromium son equivalentes por índice.

## 1. Instalación y preflight

Aplicar el ZIP desde la raíz del repositorio con `Apply-BVR-004.ps1`. Requiere
la rama y revisión base correctas y el árbol limpio. No sobrescribe archivos
ni hace commit o push.

Ejecutar `Validate-BVR-004.ps1`. Comprueba los self-tests del fixture y los
tres runners/comparadores, TypeScript, ESLint, 717/717 tests en 44 archivos,
builds, manifiestos, assets y presupuestos de rendimiento. Verifica que los
tamaños de RES-010 no cambien. Un preflight PASS no es un resultado de navegador.

Revisar los dos archivos nuevos y hacer un commit antes de la sesión real:

```powershell
git add docs/browser-validation-cross-browser.md scripts/browser-validation/cross-browser.mjs
git diff --cached --check
git commit -m "test(browser): consolidate cross-browser runtime evidence (BVR-004)"
git push origin feature/resilience-hardening
```

## 2. Sesión real guiada (requiere ambos navegadores instalados)

Desde el repositorio limpio, en PowerShell interactivo:

```powershell
bun scripts/browser-validation/cross-browser.mjs run
```

El coordinador recompila Chrome MV3 y Firefox MV2, valida los manifiestos y
ejecuta primero BVR-002. Lee las instrucciones que imprime el runner y usa otra
terminal para abrir el perfil de pruebas indicado, nunca tu perfil personal.
No iniciar sesión ni visitar sitios externos. Los fixtures son locales en
127.0.0.1:8000–8002 y contienen únicamente datos sintéticos. Antes de empezar,
cerrar el backend real o fixtures anteriores que ocupen esos puertos; no
matar procesos ajenos. El runner gestiona sus propias instancias.

Realizar cada acción en el popup real de la barra de herramientas; no abrir
popup.html en una pestaña independiente como sustituto. Mantener el
autoanálisis desactivado salvo donde el caso lo exige. No manipular contadores
ni responder PASS si el comportamiento real no coincide con lo esperado.
El runner registra la observación humana y el contador de peticiones aceptadas.

Cuando finalice Chromium, cerrar **solo** su navegador de prueba. Si todos los
casos fueron PASS, el coordinador pide CONTINUE y ejecuta Firefox; seguir las
instrucciones de instalación temporal y perfil nuevo de BVR-003. Cerrar
también el Firefox de pruebas al finalizar. Cualquier fallo, bloqueo, salida
no satisfactoria o ausencia de evidencia detiene la secuencia; los restantes
casos no se consideran ejecutados. Si se cancela la terminal, puede quedar
únicamente la evidencia parcial del runner; nunca interpretarla como PASS.

Los perfiles, logs y JSON quedan en el directorio temporal de sesión que
imprime el coordinador. No publicar perfiles ni logs sin revisión. El informe
`cross-browser-results.json` contiene la matriz, estados, versiones, commit,
recuentos, los SHA-256 de los JSON leídos y los hashes de manifiestos observados
en la sesión. No incluye los paths de perfil. El coordinador no realiza
navegación automática, no instala complementos y no envía datos a terceros.

## 3. Comparación independiente (opcional)

Si se ejecutan los runners directamente, usar informes de la misma revisión:
`bun scripts/browser-validation/chromium.mjs` y
`bun scripts/browser-validation/firefox.mjs`.
No combinar informes de commits diferentes. Indicar los dos archivos exactos
que imprimen los runners, en el orden Chromium, Firefox, y una ruta de salida
nueva (no sobrescribe ningún archivo existente):

```powershell
$c = 'C:\ruta\evidencia-chromium\browser-results.json'
$f = 'C:\ruta\evidencia-firefox\browser-results.json'
$out = Join-Path $env:TEMP ('phishguard-comparison-' + [guid]::NewGuid().ToString('N') + '.json')
bun scripts/browser-validation/cross-browser.mjs compare "$c" "$f" "$out"
```

Esta modalidad lee los JSON suministrados y compara el commit declarado por
ambos, no el checkout actual ni los builds instalados. No tiene las
verificaciones adicionales de sesión del coordinador. Preferir `run` para
la aceptación de BVR-004.

## 4. Matriz comparativa

| Chromium | Firefox | Escenario | Solicitudes aceptadas por navegador |
| --- | --- | --- | ---: |
| C01 | F01 | Resultado experimental benigno | 1 |
| C02 | F02 | Posible phishing sintético | 1 |
| C03 | F03 | API offline | 0 |
| C04 | F04 | Recuperación de conexión | 1 |
| C05 | F05 | Deadline | 1 |
| C06 | F06 | Recuperación del timeout | 1 |
| C07 | F07 | JSON inválido | 1 |
| C08 | F08 | 429 y cooldown | 1 |
| C09 | F09 | Recuperación del 429 | 1 |
| C10 | F10 | 503 sin clasificación | 1 |
| C11 | F11 | Recuperación del 503 | 1 |
| C12 | F12 | Caché del mismo origen | 1 |
| C13 | F13 | Doble inicio y cancelación al navegar | 1 |

La matriz espera exactamente ese orden, modos y recuentos, identifica
duplicados, casos omitidos o reordenados, comprueba los estados declarados
contra las observaciones y rechaza PASS si faltan casos o hay contradicciones.
MATCH solo significa coincidencia de estado y recuento en un par evaluado;
dos FAIL también pueden coincidir. NOT_RUN significa que no hay observación
válida para ese caso. Los recuentos corresponden al fixture y no constituyen
telemetría del navegador ni prueba de que no hubo otras solicitudes.

Estado global:

- PASS: ambos informes válidos, mismo commit, 26 casos PASS y sin errores de sesión.
- FAIL: algún caso falla de acuerdo con su evidencia.
- INCOMPLETE: falta un runner/caso, hay un caso BLOCKED o no terminó el runner.
- INVALID: evidencia contradictoria, JSON incorrecto, revisión distinta o
  error de sesión. INVALID tiene precedencia sobre FAIL e INCOMPLETE.

El proceso finaliza con código 0 solo para PASS. El informe conserva su estado
aunque algunos casos individuales hayan pasado.

## 5. Alcance y limitaciones

El self-test utiliza registros sintéticos en memoria para probar el comparador.
No se ejecutan navegadores en el preflight. El comparador comprueba consistencia
de informes, no autenticidad criptográfica de observaciones humanas. Firefox
incluye hash de manifiesto en su informe original; Chromium BVR-002 no lo
incluye. En modo run se registra el hash de ambos manifiestos antes de iniciar
los runners y se verifica que no cambien; no se demuestra qué bytes cargó el
navegador ni se certifica el resto de los artefactos mediante esos hashes.

Se requiere ver los 26 resultados reales y revisar cualquier discrepancia
antes de declarar BVR-004 aprobada. No se valida aún reinicio de navegador,
persistencia, modo privado, privacidad de datos, permisos opcionales,
notificaciones ni memoria real del navegador. No fusionar a develop basándose
únicamente en el preflight.
