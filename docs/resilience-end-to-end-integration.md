# RES-009 — Integración de flujos de resiliencia

Base: `a206a5e` en `feature/resilience-hardening`. RES-008: 712 pruebas en
43 archivos, builds y presupuestos aprobados según la salida local.

## Alcance

Solo pruebas y documentación. Se combinan los módulos de producción del cliente
HTTP, breaker, coordinador, caché de sesión, historial, validación IPC y guía de
recuperación. Los puertos se enlazan en memoria, fetch se sustituye por un mock,
los almacenamientos local y session se simulan por separado y el reloj es virtual.
El pequeño adaptador de prueba delega al coordinador y serializa errores; no
instancia el entrypoint real del background ni monta React.

| Caso | Invariante |
| --- | --- |
| Restauración conjunta | Una nueva instancia conserva caché y cooldown; solo un probe válido añade historial. |
| Aislamiento | El coordinador privado no comparte breaker, caché ni escrituras regulares. |
| Consentimiento | Un fallo de lectura impide registrar; un refresh explícito posterior permite registrar una vez. |
| IPC y timeout | Desconectar popup no cancela otro consumidor; el timeout evita caché e historial tardíos; un nuevo intento recupera. |
| Borrado durante probe | La generación anterior no repuebla el historial; la caché sigue disponible y una nueva petición válida registra. |

Se comprueba el cierre de listeners de los puertos, vuelos, consumidores y
temporizadores. Las pruebas no reproducen suspensión real de workers, selección
de contextos por el navegador ni rendering de React. La validación manual sigue
pendiente. No se contactan servicios externos.

## Validación

- 5 pruebas nuevas; objetivo 717 pruebas en 44 archivos.
- Suite focalizada, compile, lint, suite completa, builds Chrome MV3 y Firefox MV2,
  manifiestos, assets y benchmarks. No modificar presupuestos ni dependencias.
- Comparar con RES-008: Chrome 633935 B, Firefox 634052 B, JavaScript 426518 B,
  startup popup 334591 B. No se espera incremento de producción.
- Si un caso falla, revisar la evidencia antes de modificar expectativas o código.
- Registrar resultados reales; no asumir que la suite pasó antes de ejecutarla.
