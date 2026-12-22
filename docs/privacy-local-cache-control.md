# PRIV-007 — Control de la caché local de análisis

Base: `28c36d61fabe53c240a65e72abdf5df2155fc7c3` (PRIV-006).
Rama: `feature/resilience-hardening`.

## Control de usuario

En Configuración > Privacidad > Caché de análisis, el usuario puede
solicitar borrar los resultados temporales de clasificación. Se usa una
acción explícita independiente de las opciones de historial y permisos.
Solo se ofrece en un contexto de pestaña regular verificado; en privado
o contexto desconocido no está disponible. Se elimina también el resultado
mostrado por el popup solicitante y se cancela su solicitud pendiente.

El estado de la acción distingue:

- borrado confirmado de memoria y almacenamiento de sesión;
- borrado de memoria sin poder comprobar el almacenamiento de sesión
  (no se presenta como un borrado persistente confirmado);
- operación pendiente o borrado no confirmado, con reintento explícito.

Se conservan las preferencias, historial, retención, permisos, circuit
breaker persistido y sus plazos, y el backend. No se eliminan avisos
ya mostrados ni notificaciones del sistema. El resultado no es un
borrado general del navegador. La caché podrá volver a contener nuevos
resultados de análisis autorizados después de finalizar la acción.

## Autorización y consistencia

El nuevo comando cerrado `phishguard:cache:clear` recibe exclusivamente
el contexto tabId/windowId. Reutiliza la autorización de remitente popup
y pestaña/ventana activa regular que ya protege el historial. No recibe
claves de almacenamiento ni URIs elegidas por el remitente. El background
revalida el contexto antes de devolver una confirmación. Un cambio de
contexto puede ocultar la confirmación de una acción que ya fue autorizada;
no revierte una eliminación ya efectuada.

RegularCacheControl publica una compuerta de generación antes de
cancelar los consumidores automáticos y todas las solicitudes regulares
del coordinador. Los tickets emitidos antes o durante el borrado no
pueden iniciar ni devolver una clasificación regular. Se comprueban
también los tickets de eventos automáticos que esperaban consultar
permisos/preferencias. Los análisis manuales privados conservan la ruta
aislada existente. Las solicitudes simultáneas de borrado comparten una
misma operación.

SessionCache.clearForPrivacy separa el borrado confirmado del flush de
mejor esfuerzo. Vacía la memoria, avanza la revisión, invalida una
restauración antigua y evita restaurar una sesión aún no inicializada.
Espera los intentos de escritura encolados y realiza una eliminación
confirmada de SESSION_CACHE_KEY usando el fence y deadline existentes.
Si una operación nativa anterior sigue pendiente o el remove falla o
expira, la solicitud se rechaza; no se declara éxito. La reconciliación
de una escritura tardía sigue activa y el usuario puede reintentar.
No se vacía todo storage.session ni se toca storage.local.
Una mutación que eluda la compuerta durante la eliminación también hace
fallar la confirmación.

El éxito lógico de storage.remove no garantiza borrado físico de
soportes ni de registros externos. Si el almacenamiento no responde y
el background se reinicia antes de que termine la reconciliación, puede
subsistir el snapshot anterior; el error se comunica como no confirmado.
Las escrituras de historial ya autorizadas e iniciadas antes del borrado
no se revierten; este control se limita a la caché. Los resultados
efímeros de otros documentos y los logs del backend tampoco forman parte
de la caché de sesión.

## Pruebas y aceptación

23 nuevas pruebas en cacheControl.test.ts para borrado frío y caliente,
memoria sin sesión, rechazo y reintento, restauración concurrente,
escrituras anteriores y tardías, timeout de remove, mutaciones durante
borrado, invalidación de tickets, solicitudes simultáneas, cancelación
de vuelos compartidos, nuevas solicitudes, autorización IPC y respuestas
falsas. Usan almacenamiento y analizadores sintéticos; no contactan con
sitios reales.

Suite prevista: 862 tests en 51 archivos; se preservan todos los controles
RES, BVR y PRIV anteriores, incluidos los tests de diagnóstico y
aislamiento privado. Se mantienen los presupuestos originales.
Baseline PRIV-006: Chrome 622093 B, Firefox 622210 B, JS 414081 B,
inicio del popup 336476 B.

Validación real pendiente en Chromium y Firefox con fixture local:
borrar desde Configuración con historial habilitado y deshabilitado,
verificar un nuevo análisis tras borrar, cambio de contexto durante
la acción, indisponibilidad en privado, resultado memoria-solo
cuando procede, y comportamiento ante suspensión/reinicio. Solo se
registran estados y contadores del fixture.

Los scripts Apply/Validate, incluido el guard de directorios raíz de
Apply, no realizan commit, push ni merge.
