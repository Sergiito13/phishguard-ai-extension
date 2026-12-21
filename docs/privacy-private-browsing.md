# PRIV-004 — Aislamiento de navegación privada

Base: `4f1f12420c9041f09d029b1974564e066800e051` (PRIV-003).
Rama: `feature/resilience-hardening`.

## Cambios

- La clasificación del contexto usa exclusivamente los metadatos de
  pestaña proporcionados por el navegador. Incognito debe ser un booleano
  explícito. Ausencia, datos no válidos o una pestaña regular reportada
  por un proceso privado no autorizan acceso al flujo regular. Un proceso
  spanning puede gestionar una pestaña privada.
- El análisis manual valida pestaña activa, ventana, origen y modo de
  privacidad antes de elegir el coordinador. Revalida el mismo contexto
  después de preparar la caché regular y antes de responder. Los listeners
  de cancelación existentes siguen activos.
- En privado, el popup no activa el autoanálisis al abrir aunque la
  preferencia regular esté habilitada. El usuario conserva el análisis
  manual cuando el navegador permite usar la extensión en privado.
- La ruta manual privada crea un coordinador con caché efímera por petición,
  sin el servicio de historial ni la caché de sesión regular. Conserva
  el cliente API sin persistencia y sus límites de resiliencia en memoria.
  En un proceso privado separado no se restaura el breaker de sesión
  regular al inicializar el background.
  No reutiliza resultados privados o regulares ni registra el origen en
  el historial de la extensión.
- Los eventos automáticos rechazan pestañas que no sean explícitamente
  regulares; una actualización con contexto no autorizado cancela el
  trabajo previo asociado a esa pestaña. Notificaciones, badges y avisos
  conservan las comprobaciones regulares existentes.
- El background deniega asimismo el IPC de historial desde un proceso
  privado y mantiene la autorización de pestaña/ventana regular existente.
  El popup no publica respuestas que no correspondan a su modo inicial.

## Alcance

No se modifican permisos, configuración de manifiesto, contratos IPC,
backend, modelo, política de retención ni preferencias globales de
la extensión. Las preferencias y el idioma siguen siendo compartidos
según el comportamiento existente. Este cambio no habilita por sí mismo
el acceso de la extensión a incógnito, ni desactiva el servicio de salud.
Un análisis manual privado **sí** envía el origen mínimo al servicio API
local existente: no implica anonimato frente a ese servicio ni garantía
sobre sus logs, almacenamiento o metadata del navegador. Se conserva el
circuit breaker privado en memoria para no eliminar límites de resiliencia.
Una clasificación inicialmente autorizada en contexto regular sigue
siendo un resultado regular aunque después se cierre o cambie la pestaña;
se rechaza su publicación en un contexto distinto, no se revierte una
solicitud ya enviada o una escritura regular ya autorizada.

## Validación automatizada

22 pruebas nuevas en `lib/analysis/privateBrowsingIsolation.test.ts`:
metadatos explícitos, spanning y contexto privado, fallos cerrados,
cambios de ventana/privacidad/origen, historial inaccesible, caché
regular intacta, dos peticiones privadas sin reutilizar resultados y
cancelación. Se usan coordinadores reales y un fetch simulado, sin tráfico
real hacia dominios de prueba. Los checks de contexto se prueban como
funciones; no reproducen los eventos nativos del navegador o la UI real.

Preflight previsto: 821/821 tests en 49 archivos, TypeScript, ESLint,
self-tests BVR, ambos builds, auditoría de permisos, assets, benchmark
y estabilidad. Presupuesto existente sin cambios. Comparar deltas con
PRIV-003: Chrome 637164 B, Firefox 637281 B, JS 429152 B, inicio popup
335650 B. El margen restante de JS es estrecho; no aceptar un exceso
del presupuesto.

## Aceptación real pendiente (perfil de prueba)

Para Chromium y Firefox con fixture local BVR y permisos vigentes:
- Verificar apertura de popup regular con autoanálisis permitido y privado
  sin autoanálisis; manual privado sigue disponible.
- Con historial regular habilitado y una clasificación preexistente,
  verificar que un análisis privado del mismo origen no reutiliza ni
  altera aquella clasificación, no agrega historial y no activa avisos
  automáticos. Repetir tras cerrar y reabrir el perfil privado.
- Verificar cambio de pestaña/ventana y cancelación durante una solicitud;
  no publicar el resultado en otro contexto.
- Verificar el comportamiento cuando el navegador no concede acceso a
  incógnito y cuando se revoca durante la sesión. No solicitar permisos
  nuevos para realizar la prueba.
- Registrar únicamente contadores y estados del fixture, sin URLs reales.

Ejecutar Apply-PRIV-004.ps1 y Validate-PRIV-004.ps1 desde el repositorio
limpio. No realizan commit, push ni merge. PASS automatizado no equivale
a aceptación para publicación.
