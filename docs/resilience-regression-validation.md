# RES-010 — Validación final de regresiones

Base de RES-010: `c662d30` (RES-009). Rama: `feature/resilience-hardening`.
La comparación de GitHub con `develop` en la preparación de esta fase indica
9 commits por delante y 0 por detrás; base común `7e3aeb86fd4678289045de03a7a640a4a4e3a41f`.
Revisar de nuevo la comparación al abrir el PR: una referencia remota puede cambiar.

## Alcance y criterios automatizados

Solo documentación y un script de validación local; no se modifican los módulos
runtime, tests anteriores, dependencias, permisos, API ni presupuestos.
Ejecutar `scripts/validate-resilience.ps1` desde la rama. El script comprueba
el alcance de cambios, compile, lint, tres ejecuciones completas independientes
(717 tests, 44 archivos cada una), builds Chrome MV3 y Firefox MV2, manifiestos,
recursos estáticos, presupuestos y contadores de limpieza. Guarda el transcript,
los tres informes JSON de Vitest, el benchmark y el CSV de comparación en una
carpeta temporal fuera del repositorio. No publica nada ni modifica ramas.
Tres ejecuciones limpias reducen la incertidumbre sobre inestabilidad; no
constituyen una prueba de ausencia de carreras ni un análisis de memoria real.

## Matriz de cobertura y revisión de diseño

| Fase | Invariante | Evidencia previa |
| --- | --- | --- |
| 001 | Deadline IPC 30 s y liberación de listeners | analysisPortTimeout.test.ts |
| 002 | Preferencias: recuperación por lectura verificada, sin replay | preferencesRecovery.test.ts |
| 003 | Deadline HTTP 15 s, breaker y cancelación | analysisRecovery.test.ts |
| 004 | Storage: espera acotada y exclusión de escrituras nativas | storageResilience.test.ts |
| 005 | Recuperación de estado y cooldown residual | backgroundRecovery.test.ts |
| 006 | Errores tipados y serialización limitada | errorClassification*.test.ts |
| 007 | Guía local y guardia de doble inicio | recoveryActions.test.ts |
| 008 | Fallos combinados y respuestas tardías | resilienceFaultInjection.test.ts |
| 009 | Flujos entre módulos y puertos simulados | resilienceEndToEnd.test.ts |

Revisión estática focalizada de cliente HTTP, breaker, coordinador, storage,
historial, preferencias, popup y entrypoint background:

- El cliente regular usa storage.session; el privado usa otro cliente en memoria.
  El entrypoint real crea un coordinador privado por petición con forceRefresh;
  el test RES-009 usa un coordinador privado persistente en memoria como fixture.
  No inferir reutilización de caché privada entre aperturas reales del popup.
- Los errores no se convierten en resultados seguros; solo resultados validados
  pueden entrar en caché. Los fallos del historial se contienen y el consentimiento
  se verifica mediante generación. Las respuestas IPC conservan claves permitidas.
- Los timers y el fencing de operaciones no garantizan cancelar I/O nativa que
  ya ha comenzado. El worker puede morir antes de persistir; RES-005 documenta
  expresamente los límites de exclusión entre vidas del worker.
- No todos los usos de las APIs nativas (tabs.query, permisos, preferencias y
  notificaciones) tienen deadline propio. El deadline IPC no acota la consulta
  de pestaña posterior en el hook. Registrar cualquier bloqueo observado; no
  afirmar que toda operación de navegador tiene timeout.
- No se ha montado React ni ejecutado el entrypoint real en los tests RES-008/009.
  La revisión focalizada no es una auditoría exhaustiva de seguridad ni certifica
  que no existan otros defectos.

## Comparación de rendimiento

Valores observados en la validación local anterior (no nuevas mediciones RES-010):

| Métrica (bytes) | RES-005 | RES-009 | Límite |
| --- | ---: | ---: | ---: |
| Chrome total | 627915 | 633935 | 650000 |
| Firefox total | 628032 | 634052 | 650000 |
| JavaScript | 420498 | 426518 | 430000 |
| Popup startup | 331108 | 334591 | 340000 |
| Popup entry | 266784 | 270267 | 280000 |
| Fuentes | 138892 | 138892 | 140000 |

Margen JS previo: 3482 B; startup: 5409 B. Se espera que RES-010 no añada bytes
al bundle. El script informa diferencias y falla si se excede un límite.
La base original de develop no se ha reconstruido aquí: para una comparación
estricta antes/después, usar un worktree separado del commit base, su lockfile,
la misma versión de Bun y las mismas condiciones; guardar ambos informes.
No confundir snapshots RSS/heap del benchmark con mediciones de fugas en navegador.

## Protocolo manual obligatorio antes del merge

Usar un perfil de pruebas separado, la extensión de `.output/chrome-mv3` cargada
sin empaquetar y `.output/firefox-mv2/manifest.json` como complemento temporal.
Para las pruebas normales, usar un backend local propio y páginas de prueba
locales HTTP/HTTPS, sin cuentas reales, datos personales ni sitios externos.
Si se necesitan respuestas especiales, usar exclusivamente un fixture local
controlado que implemente el contrato de análisis; no alterar producción.
No dejar DevTools conectado durante la prueba de suspensión MV3: puede impedirla.
Registrar versión de navegador, commit, resultado observado y evidencia no sensible.

| ID | Procedimiento | Resultado esperado | Chrome | Firefox |
| --- | --- | --- | --- | --- |
| M01 | Analizar página de prueba con backend local disponible | Resultado válido; acción manual funciona | PEND | PEND |
| M02 | Detener backend, analizar, restaurarlo y repetir manualmente | Error sin clasificación; recuperación posterior | PEND | PEND |
| M03 | Fixture local demora más de 15 s; repetir tras recuperación | Timeout; no se publica respuesta tardía | PEND | PEND |
| M04 | Fixture local devuelve 429/503 con espera; intentar antes y después | Cooldown respetado, sin replay automático | PEND | PEND |
| M05 | Doble clic rápido, abrir/cerrar popup y navegar durante respuesta | Sin resultado obsoleto; sin duplicados de vuelo compartido | PEND | PEND |
| M06 | Abrir modo privado autorizado en perfil de pruebas y analizar | Sin entradas privadas en historial ni caché regular | PEND | PEND |
| M07 | Activar/desactivar historial y borrar durante análisis | No reaparecen entradas de una generación invalidada | PEND | PEND |
| M08 | Cambiar preferencias y revocar permisos opcionales | Estado coherente; sin análisis automático no autorizado | PEND | PEND |
| M09 | Dejar worker MV3 inactivo tras persistir caché/cooldown y reabrir; comprobar ciclo equivalente si disponible en Firefox | Restauración dentro de la sesión cuando el navegador permite persistencia; documentar si no se puede reproducir suspensión | PEND | PEND |
| M10 | Probar mensajes de conexión/cooldown en español e inglés | Mensaje localizado; no aparece resultado seguro por fallo | PEND | PEND |

Si algún caso falla, conservar evidencia, registrar gravedad, reproducibilidad y
alcance, y corregir o justificar antes del merge. No sustituir pruebas reales
por mocks. No marcar como PASS un caso no ejecutado.

## Acta de cierre / PR

- Estado automatizado RES-010: PENDIENTE de ejecución local.
- Estado manual Chrome y Firefox: PENDIENTE.
- Evidencia: adjuntar resultados reales; no publicar logs con rutas personales.
- PR: `feature/resilience-hardening` -> `develop`, tras revisar la rama remota,
  todos los cambios y los resultados. No hacer merge automático.
