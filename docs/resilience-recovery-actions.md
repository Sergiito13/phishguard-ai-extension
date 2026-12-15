# RES-007 — Acciones de recuperación

Base: `f3d2ecf`, rama `feature/resilience-hardening`. RES-006 se validó con
665 pruebas en 41 archivos. Esta fase consume su clasificación en el popup;
no redefine la política HTTP ni implementa un segundo Circuit Breaker.

## Comportamiento

- Conexión y timeout: conservar el mensaje y ofrecer un nuevo análisis manual.
- 429, cooldown y modelo no disponible: explicar que hay que esperar. No
  estimar una cuenta atrás: el popup no conoce el plazo monotónico del breaker
  ni el Retry-After efectivo. Un clic manual nunca omite el breaker.
- 5xx: explicar el fallo del servicio y permitir un nuevo intento manual.
- 401/403 y otros 4xx: indicar que se revise autorización/configuración; no
  sugerir un reintento inmediato. La acción normal sigue disponible para que
  se pueda volver a analizar después de solucionar la causa.
- URL inválida/no compatible: preservar el mensaje existente. Respuesta
  inválida: indicar que se revise el servicio; no presentar una clasificación.
- Cancelación local reconocida: volver a idle si la petición aún es vigente.
  Las peticiones obsoletas/abortadas conservan su guardia de publicación.
  Un error genérico recibido por IPC no prueba que exista una cancelación.
- Storage: mantener el fallback de RES-004/005; si aflora un fallo tipado al
  popup, mostrar el error genérico, no un fallo de conectividad inferido.

El botón existente muestra «Analizar de nuevo» para errores recuperables, sin
nuevo diseño, temporizador, sondeo, reintento automático ni cuenta atrás.
El hook rechaza inicios repetidos para el mismo contexto vivo antes de que
React vuelva a renderizar; una nueva navegación puede reemplazar la anterior.
No se cambia el significado de `forceRefresh`, la política de análisis al abrir
el popup, el coordinador, el historial, caché, privacidad o permisos.

Las traducciones nuevas son locales al popup. El esquema IPC, claves del wire,
validación de respuestas, endpoint, snapshot y política del breaker no cambian.
No se exponen mensajes brutos ni datos de navegación. Una clasificación fallida
no genera un resultado seguro ni una entrada de historial.

## Validación requerida

- 35 pruebas nuevas de política, traducciones, frontera IPC y guardia de inicio.
- Ejecutar compile, lint, suite completa, builds Chrome MV3 y Firefox MV2,
  manifiestos, assets y benchmarks. Mantener todos los presupuestos existentes.
- Prueba manual pendiente: caída/reinicio del backend local; errores sintéticos
  con fixtures locales; doble clic, navegación durante análisis y cierre/reapertura
  del popup. Verificar traducciones y que el resultado anterior no aparece como
  una nueva clasificación. No utilizar sitios de phishing ni servicios externos.
- Registrar resultados reales; la suite automatizada no reemplaza las pruebas
  manuales de ciclo de vida de los navegadores.
