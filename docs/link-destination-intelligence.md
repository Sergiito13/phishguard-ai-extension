# Inteligencia local de destino

El escáner conserva el consentimiento, la exclusión por origen, el modo privado,
el límite de 150 enlaces y 20 orígenes, y el protocolo de análisis por origen.
No hay permisos nuevos. Las observaciones pertenecen al enlace concreto, nunca
a la caché remota. El texto se limita a 256 caracteres para el análisis local.

El sello original distingue **Posible phishing** (modelo) de **Revisar destino**
(observaciones locales, sin veredicto). El tooltip y la pausa al clic enumeran
los motivos; no se inventa una puntuación. Un dominio internacionalizado o un
acortador no demuestra fraude, y la lista de marcas no es exhaustiva.
No se sigue ninguna redirección ni se visita ningún enlace para analizarlo.

El alojamiento compartido es una limitación: el API actual analiza orígenes.
No se envía la ruta, ni su hash, ni identificadores de páginas o tenants: podrían
exponer datos de correo o identidades y el modelo no acepta ese contrato.
Se mantiene la clasificación actual y se informa de la limitación cuando hay
otra señal. No se afirma detectar phishing específico de una ruta.

Las pruebas usan páginas y respuestas sintéticas; no validan enlaces reales ni
miden la capacidad predictiva del modelo E0.
