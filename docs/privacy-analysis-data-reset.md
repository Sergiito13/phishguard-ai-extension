# PRIV-009 — Restablecimiento de datos de análisis

Base: `f6714d65b7742419b2c9ff949b325345b41e3ef5` (PRIV-008).
Rama: `feature/resilience-hardening`.

## Alcance y consentimiento

Configuración > Privacidad y seguridad > Restablecer datos de análisis.
Se pide una segunda acción explícita de confirmación, que se puede
cancelar antes de iniciar. El control solo aparece en un contexto
regular; la autorización real se verifica en el background.

Restablece la configuración de análisis a los valores seguros iniciales:
- autoAnalyzeOnOpen, backgroundAnalysisEnabled, threatNotificationsEnabled,
  inPageWarningsEnabled y saveAnalysisHistory: false;
- historyRetentionDays: 0 (sin límite de edad, límite de 50 cuando el
  usuario habilite de nuevo el historial);
- analysisHistory: lista vacía;
- caché de análisis regular en memoria y, cuando está disponible y
  responde, en almacenamiento de sesión.

No revoca permisos del navegador, no cambia el idioma ni vacía
storage.local o storage.session completos. Conserva el circuit breaker
y sus plazos, pues son protecciones operativas. No toca instalación,
backend, archivos JSON ya exportados, historial del navegador ni datos
de otros servicios. No garantiza eliminar notificaciones ya entregadas,
resultados mostrados por otros documentos ni borrado físico de soportes.
Se intenta detener el análisis de fondo y ocultar badges/avisos existentes;
se borran los estados temporales de deduplicación/dismissal disponibles
en memoria; los mensajes ya enviados pueden subsistir. El popup que
solicita el reset cancela y olvida su propia clasificación.

El alcance no equivale a un restablecimiento de fábrica de todo el
navegador. El usuario puede volver a activar opciones explícitamente,
usar análisis manual y generar nuevas entradas temporales; no se
deshabilita la protección manual ni se alteran los permisos.

## Coordinación, autorización y fallos

El nuevo comando cerrado phishguard:data:reset recibe exclusivamente
tabId/windowId. Reutiliza el handler autorizado de caché (remitente
exacto popup y pestaña regular activa antes de la acción y antes de
la confirmación); no recibe claves ni valores elegidos por el emisor.

RegularCacheControl conserva la exclusión por ticket/generación y
publica la compuerta antes del callback de reset. Cancela el trabajo
regular anterior mediante lifecycle y coordinator. AnalysisHistoryService
invalida los tickets de consentimiento, suspende el registro y encola
una única escritura de las siete claves permitidas junto con las
mutaciones de historial existentes. El deadline de almacenamiento
no confirma escrituras rechazadas, expiradas o aún pendientes.
Solo después de la escritura se solicita clearForPrivacy de la caché.
La compuerta permanece activa durante las dos etapas. Una petición
de reset no se confunde con un borrado de caché concurrente ni con
otro reset: se rechaza y el usuario puede reintentar. Un clear de
caché concurrente con un reset ya autorizado comparte la purga.

Se distingue reset confirmado con caché de sesión, reset confirmado
de datos locales y memoria con sesión no verificable, y reset no
confirmado (posibles cambios parciales). No hay rollback automático
de datos eliminados. Si falla la escritura inicial no se confirma ni
se inicia la purga de caché; el registro permanece suspendido en esa
instancia hasta una habilitación explícita. Si falla la purga después
de guardar los defaults, las preferencias/historial ya pueden estar
restablecidos. El cambio de contexto o cierre del popup puede ocultar
la confirmación de una acción ya autorizada, sin revertirla.

La recuperación de preferencias serializa el reset con los cambios
del popup solicitante y no muestra defaults confirmados hasta recibir
un resultado válido. Ante fallo pasa a estado de error y requiere
lectura fresca o reintento explícito. Las mutaciones de historial
y la exportación propias quedan deshabilitadas mientras las preferencias
están guardándose. La sincronización existente vuelve a leer el
historial cuando cambian sus claves. No se modifican los permisos.

No es una transacción global frente a varias ventanas que escriban
preferencias o historial simultáneamente. Una acción explícita
posterior de otra ventana puede volver a habilitar opciones; la
instantánea del popup refleja el resultado reconocido del reset.
Una exportación iniciada previamente puede terminar con datos de la
instantánea anterior; el reset no borra archivos externos. No se
promete éxito de borrado físico, ni continuidad frente a cierre
del proceso durante operaciones nativas no confirmadas.

## Presupuesto y validación

El arranque del popup difiere también HistoryViews, con el boundary de
carga/error existente; al alternar las dos vistas secundarias se
mantiene la sesión de historial compartida. Las hojas de estilo
principales no se reordenan. No se aumentan los presupuestos.
Baseline PRIV-008: Chrome 631088 B, Firefox 631205 B, JavaScript
423076 B, popup startup 338896 B. El impacto real se mide en builds
de ambos navegadores, no se presupone una reducción sin evidencia.

25 pruebas sintéticas nuevas: escritura acotada, invalidación de
consentimiento, habilitación explícita posterior, fallos y reintentos,
timeout y fencing, compuerta, operaciones concurrentes, confirmación
parcial, purga, autorización IPC y estados de preferencias del popup.
Suite prevista: 912 pruebas en 53 archivos. Se preservan las pruebas
anteriores y los controles completos RES/BVR/PRIV. La automatización
no equivale a aceptación de navegador real.

Pendiente en Chromium y Firefox con fixture local: probar confirmación
y cancelación, reset con historial, cache y opt-ins activos, cambiar
de ventana/pestaña durante la acción, comprobar falta de acceso en
privado, fallo parcial, reintento, preservar idioma y permisos,
revisar las vistas diferidas y sus estados de carga/error, reactivar
opciones y analizar de nuevo. No usar datos de navegación reales.
Apply/Validate no realizan commit, push ni merge.
