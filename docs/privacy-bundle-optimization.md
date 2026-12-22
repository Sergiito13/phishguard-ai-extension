# PRIV-005 — Optimización del bundle sin reducir las protecciones

Base: `18b7c0ee5725b91edd539c287a975f37fb5d1c3a` (PRIV-004).
Rama: `feature/resilience-hardening`.

## Motivación y cambio

PRIV-004 pasó los presupuestos existentes con solo 177 bytes de margen
JavaScript. El background importaba por defecto los diccionarios completos
de español e inglés, pero únicamente consume dos grupos de traducciones:
`threatAlert` e `inPageAlert`.

Se cambian exclusivamente esas importaciones a los exports nombrados de
cada JSON. Vite soporta esta forma de importación para facilitar el
tree-shaking de los campos no utilizados:
https://v8.vite.dev/guide/features#json

Se mantiene una única fuente de traducciones, sin duplicarlas ni editar
los dos JSON, ni modificar la inicialización de i18n del popup. Los
mismos objetos y la selección por idioma se conservan. No se toca
la red, el historial, caché, análisis privado, permisos, avisos,
configuración del manifiesto, modelo o políticas de recuperación.

Como indicación del potencial, la representación JSON compacta UTF-8 de
los dos diccionarios ocupa 19072 bytes, frente a 1761 bytes de los dos
grupos utilizados por el background. La diferencia de 17311 bytes no es
una medición del bundle: depende del empaquetador y la minificación.

## Validación y criterio de optimización

| Métrica | Chrome base | Firefox base |
| --- | ---: | ---: |
| Bundle total | 637835 B | 637952 B |
| JavaScript | 429823 B | 429823 B |
| Inicio popup | 335911 B | 335911 B |

Se mantienen intactos los presupuestos de `benchmarks/budgets.ts` y los
contadores de concurrencia existentes. Además de cumplir el límite de
430000 bytes de JavaScript, esta fase exige ahorrar al menos 1024 bytes
respecto de PRIV-004 en cada navegador (máximo 428799 B para esta fase).
Si el resultado no lo consigue, la validación falla; no se amplían los
límites para simular una mejora.

Se conserva la suite de 821 pruebas/49 archivos, incluidas las 22
pruebas de aislamiento privado. El nuevo script de auditoría tiene cinco
escenarios sintéticos y comprueba cuatro marcadores de avisos y seis
marcadores exclusivamente del popup en ambos builds. Los avisos deben
seguir presentes en el background y los textos del popup deben seguir
presentes en sus chunks sin aparecer en background.js. Los marcadores
ASCII evitan confundir el efecto de escapes Unicode con una mejora.
El resultado se guarda en `bundle-localization.json`, junto con
`stats-performance.json`, informe Vitest y demás evidencias.

Es un control estático por marcadores, no una prueba exhaustiva de
traducciones, memoria del navegador o comportamiento en ejecución.
La validación real de notificaciones, avisos en página, idioma y
navegación privada sigue pendiente en perfiles de prueba Chromium y
Firefox. No se realizan solicitudes a sitios reales para esta fase.

## Ejecución

Desde el repositorio limpio en la rama indicada:
`Apply-PRIV-005.ps1` y después `Validate-PRIV-005.ps1`.
No hacen commit, push ni merge. No cambian los presupuestos existentes.
