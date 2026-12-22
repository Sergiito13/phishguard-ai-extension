# BVR-005 — Browser Permissions & Manifest Compatibility

Base: `42163ba183883443e723801ac674ea26330e9fb1` (BVR-004).
Rama: `feature/resilience-hardening`.

Esta fase añade una auditoría estricta de los manifiestos generados y una
integración simulada del ciclo de consentimiento. No modifica la extensión,
sus dependencias, sus permisos, el backend ni los runners BVR-001 a BVR-004.
No concede, solicita ni revoca permisos de ningún navegador real.

## Contrato de mínimos privilegios

| Capacidad | Obligatoria | Opcional | Motivo |
| --- | --- | --- | --- |
| activeTab | Sí | No | Análisis manual asociado a la pestaña activa |
| storage | Sí | No | Preferencias, caché e historial local |
| http://127.0.0.1:8000/* | Sí | No | API local de PhishGuard |
| tabs | No | Sí | Monitorización en segundo plano previa autorización |
| notifications | No | Sí | Avisos del navegador previa autorización |
| scripting | No | Sí | Aviso en página previa autorización |
| http://*/* y https://*/* | No | Sí | Orígenes del aviso en página, solo tras opt-in |

Se comparan conjuntos exactos (sin entradas extra, ausentes o duplicadas).
Chrome MV3 mantiene hosts en campos separados; Firefox MV2 los incluye en
sus listas de permisos. Se valida el popup y el tipo de entrypoint de
background que utiliza cada build, la identidad de Firefox, su versión
mínima y la declaración de datos existente. No se admiten scripts de
contenido registrados automáticamente en el manifiesto ni una declaración
de mensajería externa o página de herramientas de desarrollo inesperadas.

La declaración de datos de Firefox no demuestra por sí misma el tratamiento
real de la información. Los orígenes opcionales amplios son una característica
existente; no se amplían, y esta auditoría no demuestra por sí misma que las
API del navegador se comporten idénticamente en todas las versiones.

## Pruebas

- `permissions.mjs --self-test`: 44 comprobaciones con manifiestos sintéticos.
  Acepta el contrato y rechaza ampliaciones de permisos (obligatorios y
  opcionales), ausencia del origen local, duplicados, scripts automáticos,
  versiones, entrypoints o declaraciones inesperados.
- `permission-lifecycle.ts`: 17 escenarios que usan los módulos existentes
  `createPreferencesRecovery`, `applyPermissionRevocation` y
  `prepareAutomaticAnalysis` con un adaptador en memoria. Comprueba:
  - Preferencias desactivadas por defecto y cambios manuales sin prompts.
  - Concesión, denegación y revocación independiente de cada opt-in.
  - Revocación conjunta, retirada parcial de orígenes y reparación.
  - Fallos de consulta y solicitud sin reintentos automáticos.
  - Revalidación de autorización antes y después de preparar la caché.
- `permissions.mjs audit <ruta-nueva-json>`: lee exclusivamente los
  manifiestos de los builds locales y produce un informe nuevo con los
  estados, permisos normalizados y SHA-256 de los manifiestos válidos. No
  sobrescribe informes. Sale con código no cero si incumple el contrato.

## Aplicación

Desde la raíz, en PowerShell, aplicar `Apply-BVR-005.ps1` y ejecutar
`Validate-BVR-005.ps1`. Requiere la rama y el HEAD indicados y un árbol
limpio. Las pruebas nuevas son independientes de Vitest; se conserva el
baseline de 717/717 tests en 44 archivos. También se ejecutan los self-tests
de las fases previas, compile, lint, ambos builds, validación de manifiestos,
auditoría exacta, assets y benchmark sin cambios de tamaño frente a RES-010.

La evidencia está en el directorio temporal que imprime el validador;
`permission-audit.json` es un informe estático, no una prueba real de
concesión de permisos. Si hay una discrepancia, revisar el manifiesto
generado y no flexibilizar el contrato sin justificarlo.

Los tres archivos nuevos se pueden revisar mediante git diff --cached antes
del commit. No se hace commit, push ni merge desde los scripts.

## Pendiente antes de integrar a develop

La ejecución interactiva BVR-004 sigue aplazada. Esta fase tampoco reproduce
los prompts reales, el evento real de revocación, las políticas del navegador
ni el registro efectivo de scripts. Comprobar estas situaciones más adelante
en perfiles aislados, usando páginas sintéticas locales:

1. Sin permisos opcionales, verificar que el análisis manual funciona y que
   no aparece monitorización automática, notificación ni aviso en página.
2. En cada navegador, comprobar los flujos de denegación y consentimiento
   explícito de cada opción y observar el estado mostrado por PhishGuard.
3. Retirar permisos previamente concedidos mediante la interfaz del navegador
   y comprobar que las funciones afectadas se detienen.
4. Reabrir la extensión, comprobar las preferencias y ausencia de recuperación
   automática de permisos retirados.
5. Conservar evidencia de resultados observados; no marcar PASS si no se
   ejecutó el caso.

No se necesita navegar a páginas de phishing reales. No se prueban cuentas,
credenciales, sitios externos ni perfiles personales. Si no se puede observar
un resultado real, dejarlo pendiente. La validación en navegadores es un
requisito de cierre distinto del preflight automatizado.
