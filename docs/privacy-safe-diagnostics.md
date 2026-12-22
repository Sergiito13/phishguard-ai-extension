# PRIV-006 — Diagnósticos locales y privacidad de registros

Base: `df684e6afff8f99cb4c24ba9488ad73db5be079e` (PRIV-005).
Rama: `feature/resilience-hardening`.

## Alcance e implementación

Se inventariaron las llamadas directas a console del código de producción
en entrypoints, lib, i18n y types. En la revisión de base hay diez llamadas
relevantes: siete en el background, dos en el coordinador de análisis y
una en LanguageSwitcher. Las dos rutas de fallo de historial y la de
sincronización de idioma entregaban la excepción completa al console.

Se concentran todas esas llamadas en `lib/diagnostics/privacyLogger.ts`.
La función logDiagnostic acepta únicamente códigos fijos de evento.
Validación en tiempo de ejecución: un código desconocido, valores no
string y propiedades heredadas se descartan sin convertir o serializar
su contenido. Los argumentos adicionales no se procesan. La función
logAnalysisFailure usa el clasificador RES-006, que devuelve una categoría
local cerrada (por ejemplo timeout, storage, rate_limited o unknown).
Un fallo de clasificación se reduce a unknown.

No se entrega al console el objeto Error ni su message, stack, cause,
interpolación, URL, valor de cabecera, identificador de pestaña o resultado
de análisis. Se emite una sola cadena con el prefijo PhishGuard, código
del evento y, en fallos de análisis, categoría. El nivel debug/warn se
conserva. Un fallo del propio console nunca altera la operación original.

| Evento | Nivel |
| --- | --- |
| background.badge-update-failed | debug |
| background.warning-unavailable | debug |
| background.notification-failed | warn |
| background.analysis-failed | warn, categoría cerrada |
| background.tab-inspection-failed | debug |
| background.tab-read-failed | debug |
| preferences.permission-repair-failed | warn |
| history.write-failed | warn |
| history.consent-read-failed | warn |
| preferences.language-sync-failed | warn |

Se mantiene el comportamiento de recuperación: si leer el consentimiento
del historial o registrar una clasificación falla, el análisis individual
o compartido conserva su resultado según el contrato existente.

## Prevención de regresiones

La configuración ESLint limita las llamadas directas al console en el
código runtime especificado, salvo el propio logger y los archivos de
pruebas. Se rechazan referencias globales directas y las propiedades
console de window, globalThis y self mediante reglas estándar. Los
scripts CLI, benchmarks y pruebas no quedan sujetos a esta restricción.

`scripts/browser-validation/privacy-logging.mjs` usa lintText con la
configuración real y siete snippets sintéticos, sin editar archivos,
para comprobar cinco casos prohibidos y dos excepciones. Complementa
el lint de todo el repositorio. La regla es una defensa de calidad de
código, no un mecanismo de aislamiento de seguridad de JavaScript frente
a código malicioso o construcciones dinámicas.

## Límites deliberados

Los diagnósticos son exclusivamente mensajes al console de la extensión.
No hay telemetría, buffers, persistencia adicional, exportación, red,
identificadores ni permisos nuevos. El navegador, DevTools o librerías
externas pueden emitir o conservar sus propios mensajes; esta fase no
controla esos registros ni los logs del backend. Los códigos pueden
revelar que ocurrió una operación, no se pretende garantizar anonimato.
No se modifica el transporte API, historial, retención, preferencias,
ventanas privadas, traducciones ni el modelo.

## Validación

18 nuevas pruebas Vitest en privacyLogger.test.ts: códigos, niveles,
reproducción de errores sintéticos con marcadores ficticios, argumentos
no permitidos, excepciones de clasificación y del sink, recuperación
real del coordinador con historial simulado y ausencia de logs de éxito.
No se consulta ningún sitio real. Suite prevista: 839 pruebas en 50
archivos, conservando las 821 anteriores y las 22 de aislamiento privado.
Control adicional: siete escenarios ESLint descritos arriba.

Se mantienen los checks BVR, auditoría de localización, manifests,
permisos, assets, ambos builds, estabilidad y benchmark, sin ampliar
presupuestos. Baseline PRIV-005: Chrome 621122 B, Firefox 621239 B,
JavaScript 413110 B y popup startup 335911 B. Se comparan deltas de
tamaño: no se exige otro ahorro de 1024 B porque esa meta de PRIV-005
ya fue alcanzada (16713 B reducidos).

La aceptación en navegadores reales continúa pendiente, incluyendo
verificar los mensajes de consola con fixture local y perfiles de prueba.
No se realiza commit, push ni merge desde los scripts Apply/Validate.
