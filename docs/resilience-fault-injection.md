# RES-008 — Inyección de fallos determinista

Base: `0377928`, rama `feature/resilience-hardening`. RES-007: 700 pruebas en
42 archivos, builds y presupuestos aprobados según la validación local.

## Alcance

Solo se añaden documentación y una suite de integración. No se modifican
módulos de producción, permisos, dependencias, endpoints ni presupuestos.
Todas las llamadas fetch se sustituyen por mocks; se usan dominios de ejemplo,
almacenamiento en memoria, promesas controladas y reloj simulado. No se
contactan servicios externos ni se instalan mecanismos de fallo en la extensión.

## Matriz de pruebas (12 casos nuevos)

| Casos | Fallo y comprobación |
| --- | --- |
| 6 | HTTP 401, 403, 422, 429, 500, 503 compartidos por dos consumidores; una sola llamada, guía de recuperación tras serializar y validar el error, sin caché ni registro de historial fallidos, sin reintento automático, recuperación manual posterior. |
| 3 | JSON inválido, origen de respuesta incorrecto y predicción desconocida; no se cachean ni registran, siguiente solicitud válida recupera el servicio. |
| 1 | Lectura y escritura del breaker rechazadas, dos consumidores, cancelación parcial, timeout y respuesta tardía; el cliente sigue operativo y no publica el resultado tardío. |
| 1 | HTTP 429 con Retry-After mientras otro análisis sigue en curso; un éxito antiguo no limpia el breaker nuevo, caché válida sigue disponible, reinicio simulado respeta el tiempo residual y un probe posterior limpia el snapshot. |
| 1 | Cancelación de todos los consumidores y nueva solicitud antes de que llegue la respuesta antigua; no se sobrescribe la clasificación ni se duplica el historial. |

Cada prueba verifica que no quedan vuelos, consumidores ni temporizadores
pendientes al finalizar. Las promesas tardías controladas se resuelven
explícitamente. El historial es un observador simulado, no storage.local real;
el round trip de errores llama a las funciones de serialización y parsing, no
crea un puerto de navegador. Los reinicios son nuevas instancias del cliente,
no suspensiones reales de service workers. Estas pruebas complementan las
existentes, no sustituyen pruebas manuales de Chrome y Firefox.

## Validación antes del commit

- Ejecutar la suite focalizada (12 casos), TypeScript, ESLint y la suite completa
  (712 pruebas esperadas en 43 archivos), builds Chrome y Firefox, manifiestos,
  recursos y benchmarks. No modificar presupuestos para forzar un PASS.
- Revisar que solo se añaden los dos archivos de RES-008. Comparar tamaños con
  RES-007: Chrome 633935 B, Firefox 634052 B, JavaScript 426518 B, startup del
  popup 334591 B. Se espera no añadir código al bundle; diferencias de build
  requieren investigar, no son prueba automática de una regresión funcional.
- Si algún caso falla, conservar la evidencia y revisar la causa antes de
  modificar producción o las expectativas. No hacer commit hasta revisarlo.
- Registrar resultados reales; no se presupone que los tests han pasado.
