# RES-006 — Clasificación de errores

Base: `feature/resilience-hardening` tras RES-005 (605 pruebas en 39 archivos
según el informe previo). La identidad de `AnalysisApiError`, las claves i18n,
el contrato de FastAPI, el esquema IPC y el snapshot del breaker no cambian.

## Política

| Error | Categoría | Acción en CLOSED | Recuperación posterior |
| --- | --- | --- | --- |
| Conexión | connection | Contar | Sí |
| Deadline HTTP | timeout | Contar | Sí |
| HTTP 429 | rate_limited | Abrir de inmediato | Sí, tras cooldown |
| HTTP 503 / modelo no disponible | model_unavailable | Abrir de inmediato | Sí, tras cooldown |
| Otros 5xx | server | Contar | Sí |
| HTTP 401/403 | authorization | Ignorar | Requiere corregir autorización |
| Otros 4xx (incluido 408) | http_client | Ignorar | No automático |
| HTTP 422 convertido por el cliente | invalid_url | Ignorar | Corregir URL |
| URL inválida/no compatible | invalid_url/unsupported_url | Ignorar | Corregir entrada |
| JSON o contrato inválido | invalid_response | Ignorar | No automático |
| Cooldown | cooldown | Ignorar | Siguiente llamada elegible |
| Cancelación | cancelled | Ignorar | Sin reintento |
| StorageDeadlineError | storage | Ignorar | Mantener fallback RES-004/005 |
| Desconocido o status inválido | unknown | Ignorar | No automático |

`retryable` es una indicación interna de posible recuperación en una llamada
posterior, no un permiso para programar reintentos. Se conservan tres fallos
transitorios, Retry-After acotado, generaciones, hidratación y el único probe.
En HALF_OPEN una respuesta fallida no demuestra recuperación: conserva la
apertura y el cooldown. Cancelar libera el probe sin persistir otra transición.
Los errores permanentes no aumentan ni reinician el contador de CLOSED.

El background serializa únicamente claves conocidas y, para `errors.http`, un
status entero entre 100 y 599. No se serializan `cause`, mensajes arbitrarios,
URLs, ni campos adicionales. `parseAnalysisReply` sigue siendo el validador del
wire. El puerto mantiene sus deadlines y claves; sus errores no alimentan el
breaker HTTP. No se intenta inferir un fallo de storage de un Error genérico:
los fallos best-effort siguen contenidos en su límite de origen. Un fallo nunca
se convierte en clasificación segura ni en resultado cacheable.

## Validación requerida antes del commit

- Clasificación y serialización, estados HTTP inválidos, cancelación, storage y
  claves no reconocidas; pruebas del breaker con respuestas sintéticas.
- Ejecutar la suite completa, compile, lint, builds de ambos navegadores,
  validación de manifests y recursos, benchmarks y presupuestos existentes.
- No se añaden permisos, dependencias, traducciones, llamadas de red, reintentos,
  polling, almacenamiento, cambios de interfaz ni nuevas acciones de recuperación.
- Registrar resultados reales y cualquier limitación antes de cerrar RES-006.
  Las pruebas de navegador real y la suspensión efectiva del worker quedan fuera
  de este parche. No marcar esas validaciones como ejecutadas sin evidencia.
