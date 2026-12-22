# BVR-007 — Performance & Stability

Base: `1c3186ce0cf4b66e33212c8cd5a41e8e85927b7a` (BVR-006).
Rama: `feature/resilience-hardening`.

Esta fase añade una carga sintética acotada y repetible sobre los módulos
reales de caché, coordinación y persistencia de sesión, con analizador y
almacenamiento en memoria. No modifica producción, permisos, dependencias,
backend ni modelo. No inicia servidor, no utiliza fetch, no visita dominios
reales y no solicita datos del usuario. Los identificadores bajo example.test
son exclusivamente claves de trabajo en memoria.

## Contrato de carga

| Escenario | Operaciones | Invariantes deterministas |
| --- | ---: | --- |
| Cache churn | 2.000 inserciones y 2.000 lecturas | Máximo 100 entradas; LRU y expiración; 0 entradas después del TTL simulado |
| Concurrent cycles | 120 grupos × 8 consumidores | 120 análisis sintéticos, 480 completados, 480 cancelados, 40 vuelos abortados, 80 aciertos de caché posteriores |
| Global clear cycles | 20 ciclos × 6 orígenes × 4 consumidores | 120 análisis sintéticos, 480 cancelaciones, sin resultados tardíos ni operaciones pendientes |
| Session persistence | 40 lotes × 8 modificaciones | 320 inserciones, 41 escrituras nativas simuladas, 2 lecturas, 2 eliminaciones, una escritura a la vez, máximo 100 entradas |

Los grupos de concurrencia alternan entre éxito completo, cancelación parcial
y cancelación total. El analizador inyectado resuelve de forma controlada
incluso después de cancelarse, de modo que se comprueba que las resoluciones
tardías no restauran una caché invalidada. No se generan peticiones reales.

La prueba global verifica los contadores de vuelos y consumidores tras
cada limpieza. El escenario de sesión restaura desde un almacenamiento
simulado y comprueba la eliminación de la clave al final. Los recuentos se
verifican mediante aserciones; no se prueba la implementación nativa de
almacenamiento de Chromium o Firefox.

## Mediciones e interpretación

El runner genera `stability-results.json` con los contadores, runtime,
HEAD de Git, tiempos p50, p95, p99, máximo y media en milisegundos por lote,
más instantáneas de heap y RSS del proceso antes/después.

- Los tiempos incluyen operaciones reales del módulo, aserciones y, donde
  corresponde, espera de planificación del event loop. No son la latencia
  del servidor de IA ni el tiempo de respuesta del popup.
- Los percentiles usan nearest-rank sobre los lotes; no hay umbrales de
  tiempo absolutos dependientes de la máquina. Comparar tendencias solo
  con el mismo equipo, versión, configuración y carga.
- Las instantáneas de heap/RSS son observaciones sin GC forzado.
  No demuestran ausencia de fugas ni estiman memoria real del navegador.
- El PASS del runner depende de invariantes deterministas. El benchmark
  anterior mantiene sus presupuestos de bundle y contadores obligatorios.
  La carga repetida no constituye una prueba de larga duración en un navegador.

Un archivo de informe preexistente se rechaza; cada ejecución crea uno nuevo.
Si se interrumpe antes de finalizar puede quedar INCOMPLETE. Cualquier aserción
fallida da un informe FAIL y salida no cero.

## Aplicación

Aplicar `Apply-BVR-007.ps1` desde el directorio extraído, en la raíz y rama
indicadas, con árbol limpio y el HEAD de BVR-006. Ejecutar después
`Validate-BVR-007.ps1`.

El preflight mantiene los **737/737 tests en 45 archivos**, los self-tests
previos, TypeScript, ESLint, ambos builds, auditoría de permisos, assets,
benchmark y los tamaños de RES-010, y añade el runner. Todos los resultados
se conservan en el directorio temporal de evidencia impreso por el validador.

Para repetir solo esta carga en Windows con salida nueva:

```powershell
$out = Join-Path $env:TEMP ('phishguard-stability-' + [guid]::NewGuid().ToString('N') + '.json')
bun scripts/browser-validation/stability.ts run "$out"
```

No se hace commit, push o merge automático.

## Pendientes de aceptación final

- Ejecutar los 26 casos reales BVR-004 y los flujos reales de permisos,
  almacenamiento, modo privado e historial.
- Medir estabilidad durante sesiones prolongadas de ambos navegadores,
  incluyendo suspensión/reanudación de background y memoria observada.
- Saneamiento de propiedades adicionales de registros históricos preexistentes
  (limitación documentada en BVR-006).
- BVR-008: auditoría de cierre; revisar evidencias y bloqueos antes de
  solicitar integración en develop. No considerar el preflight equivalente
  a una aprobación de publicación.
