# PRIV-010 — Auditoría automatizada final de privacidad

Base: `ca42a4d59d0fcbabb79ba15983557a6c18f6772d` (PRIV-009).
Rama: `feature/resilience-hardening`.

## Alcance

Cierra el bloque de ingeniería de privacidad **automatizado**. No cambia
ningún módulo de producción, dependencias, manifiesto, permisos,
presupuesto, backend, corpus o modelo. No habilita nuevas funciones.
BVR-008 sigue siendo evidencia histórica de su propia revisión; su
hallazgo de proyección/limpieza de historial se aborda en PRIV-001,
no se reescribe aquel informe. La aceptación en navegadores instalados
y la revisión de publicación permanecen bloqueadas.

| Control | Evidencia automatizada exigida |
| --- | --- |
| PRIV-001 | 18 pruebas de migración, esquema cerrado y eliminación de datos antiguos |
| PRIV-002 | 24 pruebas de retención, deduplicación, límite y cambios de política |
| PRIV-003 | 20 pruebas de contrato y transporte API minimizado |
| PRIV-004 | 22 pruebas de aislamiento regular/privado |
| PRIV-005 | 5 casos del self-test de localización, auditoría de ambos bundles (4 marcadores de aviso y 6 de popup por build) |
| PRIV-006 | 18 pruebas de diagnósticos y 7 escenarios de lint de privacidad |
| PRIV-007 | 23 pruebas de borrado y control de caché |
| PRIV-008 | 25 pruebas de exportación local y minimización |
| PRIV-009 | 25 pruebas de restablecimiento de datos y preferencias |
| RES/BVR | Suite completa, TypeScript, ESLint, self-tests BVR, 44 controles sintéticos de manifiesto, 17 escenarios simulados de permisos, 20 pruebas BVR-006 y contadores de estabilidad |

Total esperado: 912/912 pruebas en 53 archivos. Las ocho suites PRIV
aportan 175 pruebas (PRIV-005 no añadió suite Vitest). Las otras pruebas
y self-tests se conservan; los contadores no son pruebas con navegadores
instalados. El nuevo consolidador no es una suite Vitest.

## Invariantes de datos y límites

- Solo el origen HTTP(S) normalizado se transmite al endpoint loopback
  existente para clasificación; la salud no recibe datos de navegación.
  Se preservan las opciones de transporte de PRIV-003. El servicio local
  sí conoce el origen y puede registrar metadatos o solicitudes; no se
  declara anonimato ni se certifica el backend.
- El análisis manual privado mantiene la ruta aislada y puede enviar
  el origen al backend. No reutiliza la caché regular ni escribe su
  historial; no activar análisis automático ni avisos privados.
- Historial opcional, desactivado por defecto: máximo 50 entradas,
  retención 0/7/30/90 días y limpieza al utilizar el servicio. No se
  promete borrado físico ni exactitud de relojes externos.
- El borrado de caché distingue confirmación de sesión y memoria.
  Una operación nativa tardía no equivale a una confirmación persistente.
- Exportar es una acción explícita regular; JSON local sin cifrar,
  orígenes y tiempos sensibles, sin IDs internos, credenciales, rutas,
  query, fragmentos o caché. El navegador decide si se guarda.
- Reset en contexto regular con confirmación: siete claves de análisis
  e historial y purga de caché. Conserva idioma, permisos y breaker.
  Puede tener cambios parciales cuando una etapa falla. No revierte
  acciones previamente autorizadas, borra archivos exportados ni
  constituye una transacción global frente a otras ventanas.
- El logger usa eventos cerrados y se mantiene el lint preventivo.
  No se certifican logs del backend, navegador ni sistema operativo.

Ver las nueve documentaciones de fase para el alcance detallado. Estas
son condiciones a revisar, no una declaración de cumplimiento legal.

## Presupuesto congelado

No se elevan los límites de benchmarks/budgets.ts. Además, sin cambios
en producción, se prohíbe crecimiento respecto a la validación PRIV-009
del equipo Windows de desarrollo:

| Build | Total B | JS B | Popup startup B | Popup entry B | Fuentes B |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chromium MV3 | 635240 | 427143 | 335407 | 270969 | 138892 |
| Firefox MV2 | 635357 | 427143 | 335407 | 270969 | 138892 |

Diferencias de herramienta/entorno que provoquen crecimiento deben
investigarse; no se amplían los límites para hacer pasar esta auditoría.
Se contrastan los tamaños declarados con el inventario real de archivos
de los builds, suma total/JS/fuentes, y las entradas y archivos de
arranque enumerados por el benchmark. No se sustituye la medición del
grafo de arranque existente. Se comprueban los hashes actuales de los
manifiestos, el tamaño del background, contadores deterministas de
benchmark y estabilidad. Los tiempos y snapshots de memoria no prueban
ausencia de fugas en un navegador real.

## Evidencias y ejecución

1. Ejecutar Apply-PRIV-010.ps1 desde la raíz limpia de la rama esperada.
   Únicamente añade este documento y privacy-final-audit.mjs.
2. Ejecutar Validate-PRIV-010.ps1. Repite 21 pasos de preflight,
   crea un directorio temporal nuevo, y solo registra cada paso si
   termina correctamente. No usa informes previos ni ejecuta navegadores.
3. Revisar privacy-final-audit.json: automatedStatus PASS,
   releaseStatus BLOCKED, realBrowserCasesVerifiedHere 0.
4. Si se hace commit, repetir el validador desde el hijo directo limpio
   para asociar la evidencia al commit final y dirty false.
   No hay commit, push ni merge automáticos.

El consolidador compara los 53 resultados individuales de Vitest y
912 assertions, las suites obligatorias (incluido BVR-006), la evidencia
de manifiestos/localización, benchmark, estabilidad, revisión, lista de
pasos y SHA-256 de los dos archivos de auditoría. Verifica que los únicos
cambios respecto a la base sean esos archivos. Registra los hashes
de los seis JSON de entrada y archivos generados de ambos builds. No
sobrescribe un informe final; error, informe ausente, incoherencia o
paso omitido no equivale a PASS. El self-test tiene un caso válido y
42 rechazos sintéticos; no incluye datos de navegación real.

Los hashes identifican los bytes examinados; no autentican informes
humanos ni vuelven imposible que un administrador local falsee
evidencia. La ejecución guiada genera informes nuevos. No subir JSON
brutos, rutas personales, historial ni exportaciones reales al repo.

## Aceptación real pendiente (perfiles aislados y fixture local)

Utilizar las guías BVR existentes, exclusivamente datos sintéticos.
Registrar navegador y versión, commit limpio, hash de build, resultado
PASS/FAIL/BLOCKED por caso, fecha UTC, pasos observados y contadores
del fixture. No se necesita visitar sitios de phishing reales.

| ID | Comprobar en Chromium y Firefox |
| --- | --- |
| REAL-01 | Instalar los builds correctos y ejecutar los 26 casos comparativos BVR-004 |
| REAL-02 | Histórico antiguo con campos ajenos, limpieza, deduplicación, retención, reinicio y persistencia |
| REAL-03 | Contrato de loopback, cabeceras gestionadas por el transporte, redirecciones rechazadas y errores; no destinos externos |
| REAL-04 | Ventanas privadas, aislamiento de caché e historial, manual privado, revocación del acceso a privado |
| REAL-05 | Permisos opcionales: grant, denegación, revocación y preferencias relacionadas sin solicitudes nuevas involuntarias |
| REAL-06 | Diagnósticos sin datos reales innecesarios, traducciones, carga diferida y fallback de error del popup |
| REAL-07 | Borrado de caché, análisis en curso, cambio de contexto y alcance de memoria/sesión, nuevo análisis posterior |
| REAL-08 | Exportar JSON vacío/lleno, con registro desactivado, cancelar descarga, retención, indisponibilidad privada y formato minimizado |
| REAL-09 | Reset: cancelar/confirmar, cambios parciales, reintento, preservar permisos/idioma, analizar de nuevo |
| REAL-10 | Suspensión/reinicio del background, estabilidad y memoria real, sesiones prolongadas |

No se infiere que casos pendientes sean PASS a partir de simulaciones.
Además, revisar configuración de servicio, política de retención de
backend, declaraciones de datos de las tiendas, privacidad pública,
licencias, CI y revisión final del commit. Los requisitos externos
pueden cambiar y deben verificarse antes de publicar; este documento
no es una certificación legal ni autorización de publicación.

**Decisión:** se puede registrar el trabajo de PRIV-010 cuando pasa
el preflight. La publicación y aceptación final no se habilitan
automáticamente. Mantener `releaseStatus: BLOCKED` hasta revisar de
forma independiente toda la evidencia pendiente.
