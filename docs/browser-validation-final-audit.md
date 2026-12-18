# BVR-008 — Final audit of automated browser validation

Base: `d76013717791351038ad0fca9ec292019bd780da` (BVR-007).
Branch: `feature/resilience-hardening`.

## Alcance

Cierra la serie de preflight automatizado mediante una consolidación reproducible
de los informes RES/BVR. No cambia la extensión, los permisos, el backend,
el modelo de IA ni el corpus. No ejecuta navegadores reales ni utiliza datos
reales de usuarios. BVR-004 real sigue aplazada.

| Bloque | Evidencia automatizada exigida |
| --- | --- |
| RES-001–010 | Regresión completa: 737/737 tests, 45 archivos, TypeScript y ESLint |
| BVR-001 | Self-test del fixture local |
| BVR-002–004 | Self-tests de casos y comparación, no 26 casos reales |
| BVR-005 | 44 comprobaciones sintéticas de manifiesto, 17 escenarios simulados de permisos y auditoría de ambos builds |
| BVR-006 | Los 20 tests de privacidad e historial están incluidos en los 737 |
| BVR-007 | Carga reproducible de caché, 1.440 consumidores sintéticos, cancelación, restauración y limpieza |
| BVR-008 | Self-test del consolidador (1 caso válido, 25 rechazos), validación de evidencias y separación de aceptación |

Se conservan los tamaños de RES-010:

| Build | Total (bytes) | JavaScript (bytes) | Inicio popup (bytes) |
| --- | ---: | ---: | ---: |
| Chromium MV3 | 633935 | 426518 | 334591 |
| Firefox MV2 | 634052 | 426518 | 334591 |

Los contadores deterministas de BVR-007 se contrastan con los esperados
(240 llamadas sintéticas al analizador, 960 cancelaciones, cero trabajos
pendientes tras limpieza); los tiempos y snapshots de memoria no son un
límite dependiente de hardware ni una prueba de ausencia de fugas.

## Ejecutar y conservar evidencias

1. Desde la raíz del repositorio limpio, ejecutar `Apply-BVR-008.ps1`.
2. Ejecutar `Validate-BVR-008.ps1`. Repite los self-tests, todo el preflight
   y genera una carpeta temporal nueva. Si alguna orden falla, no continúa
   al PASS final.
3. Revisar `final-audit.json`. Debe indicar `automatedStatus: PASS` y
   `releaseStatus: BLOCKED`. El script no realiza commit, push ni merge.
4. Si se hace commit de los dos archivos, volver a ejecutar el validador
   desde ese commit limpio (hijo directo de BVR-007) para registrar un
   informe con el hash nuevo y `dirty: false`.

El agregador recibe `vitest.json`, `permission-audit.json`,
`stats-performance.json`, `stability-results.json` y
`validation-steps.json`. Comprueba revisión/estado declarado, pasos
completados, resultados y contadores, presupuesto y bytes exactos, y
SHA-256 de los dos manifiestos de los builds actuales. Registra los hashes
de los cinco archivos de evidencia. No sobreescribe informes finales.
Si falta un informe, es inválido o contradictorio, el agregador falla.
Un fallo anterior al agregador puede dejar una carpeta parcial sin informe
final; eso tampoco es PASS.

Los hashes permiten identificar los informes y manifiestos usados, no
autentican resultados humanos ni todo el contenido de los bundles. La
preflight genera evidencia nueva en una carpeta única; un agregado manual
de JSON suministrados solo comprueba consistencia. No se convierte una
ejecución previa, parcial o sintética en aceptación real.

## Bloqueos de aceptación y orden recomendado

| ID | Estado | Acción de cierre |
| --- | --- | --- |
| BVR-004-REAL | PENDIENTE | Ejecutar 13 casos reales por navegador y la comparación en una revisión actual; revisar discrepancias. |
| PRIVACY-LEGACY | ABIERTO | Corregir `parseHistoryEntries` para devolver solo propiedades permitidas; definir limpieza persistente controlada y probar datos antiguos sin usar datos de usuarios. |
| BROWSER-LIFECYCLE | PENDIENTE | Verificar concesión, denegación y revocación reales, reinicio/suspensión de background, modo privado, persistencia/borrado de historial y notificaciones. |
| BROWSER-STABILITY | PENDIENTE | Medir una sesión real prolongada y revisar memoria y recuperación con perfiles de prueba. |
| RELEASE-REVIEW | PENDIENTE | Revisar la revisión definitiva, resultados de CI, limitaciones y cualquier regresión antes de decidir merge/publicación. |

Propuesta: corregir la minimización del historial antiguo en una fase
separada, con tests propios; validar de nuevo sobre la revisión resultante,
ejecutar las pruebas reales aplazadas y entonces revisar la integración
a develop. Si se modifica producción, establecer de nuevo los tamaños y
contadores esperados solo después de comprobar el cambio. El trabajo futuro
de feedback debe conservar el opt-in y mantenerse separado del cierre de
resiliencia.

**Un PASS automatizado no equivale a aprobación de lanzamiento.**
