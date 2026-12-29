# Centro de protección por pestaña

- Entrada en el popup para la pestaña HTTP(S) normal. No habilita el escáner ni solicita permisos: usa una sesión activa del escaneo opt-in existente.
- Cada fila se refiere a un enlace visible elegible (hasta 150, 20 orígenes, 2.000 candidatos), no a un sitio seguro. Los resultados del modelo se reutilizan por origen; las observaciones locales se calculan por ancla. Los recuentos se solapan deliberadamente: revisados, marcado por modelo, cautelas locales, pendiente, no disponible/límite. Un resultado caducado o una respuesta ausente no equivale a «no marcado».
- Actualización explícita; no polling ni peticiones de análisis nuevas. El contenido entrega únicamente ordinal, origen normalizado, estado y claves finitas de señales. No texto, ruta, consulta, fragmento, credenciales ni historial de escaneos.
- El background autentica la URL del popup, verifica ventana/pestaña activa, privacidad, sesión, consentimiento, exclusiones y token antes y después del mensaje al frame principal. El contenido valida remitente/token/origen; el popup valida la proyección acotada. Las ubicaciones son una instantánea temporal en memoria, vinculada a anclas y nonce; una mutación de href o retirada invalida la localización. El escáner se detiene por navegación, cierre, exclusiones o permisos. Localizar solo desplaza la vista y dibuja un borde temporal sin navegación ni cambio de layout.
- Las señales locales sólidas (desajuste/imitación) se etiquetan como precauciones; el destino oculto, dominio internacional y alojamiento compartido como contexto. No se inventan causas ni puntuaciones del modelo.
- El popup carga sus traducciones ES/EN comprimidas desde el propio paquete (sin instalación ni red externa). Al editar las traducciones, ejecutar `bun scripts/generate-popup-locales.mjs`; `bun run assets:validate` comprueba igualdad semántica y las copias compiladas. Se conservan límites del benchmark anterior y fuentes/iconos originales.

## Verificación

```powershell
bun run test:run -- --maxWorkers=2
bun run compile
bun run lint
bun run build
bun run build:firefox
bun scripts/validate-manifests.mjs
bun run assets:validate
bun scripts/browser-validation/bundle-localization.mjs audit .output/localization-audit.json
bun run benchmark:check
bun scripts/browser-validation/page-links.mjs "$HOME\Downloads\PhishGuard-Protection-Center"
```

El último comando usa Edge real en un perfil temporal y una API 127.0.0.1 sintética; no lee correo, historial o navegación reales. Rechaza sustituir un servicio ya en 8000. Otorga las mismas autorizaciones opcionales únicamente a una copia temporal del manifest, mantiene el producto sin permisos nuevos, y habilita explícitamente el análisis en la fixture. Comprueba el popup auténtico, resumen y filtro, localización sin navegar/petición nueva, privacidad de orígenes, alertas, caída de API y señales locales, análisis manual no marcado/marcado, detalles, historial voluntario y ajustes. Las capturas son de Edge, no de un mockup; en Firefox se verifican build/manifest y suite, no ejecución real de su popup.
