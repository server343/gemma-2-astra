# Gemma 2.1-Astra

Chat web de Gemma AI con un servidor local Node.js y enrutamiento entre modelos de OpenRouter, NVIDIA y Groq.

El servidor intenta, en orden, Gemma 4 31B, Gemma 4 26B A4B, Nemotron 3.5 Super VL, Nemotron 3 Ultra, Nemotron 3.5 Lightning y `openrouter/free`. Cuando el historial incluye imágenes, omite Ultra y Lightning. Cada respuesta guarda el identificador comunicado por OpenRouter o, si se omite, la ruta utilizada.

Un límite de modelo activa una pausa por ruta según `Retry-After` o de un minuto si falta la cabecera. Los límites compartidos de OpenRouter activan los respaldos de NVIDIA y Groq. Groq utiliza `openai/gpt-oss-20b` para mensajes y archivos de texto. Las pausas se comparten entre los chats del servidor y se reinician al cerrar el proceso.

## Ejecutar

1. Instala Node.js 22.13 o posterior.
2. Configura `OPENROUTER_API_KEY`, `NVIDIA_API_KEY` y `GROQ_API_KEY` en el archivo `.env` de esta carpeta. Puedes usar `.env.example` como plantilla.
3. Ejecuta `npm ci` para instalar las dependencias.
4. Ejecuta `npm start` y abre la dirección que aparece en la terminal. El puerto predeterminado es 3000 y se puede cambiar con la variable `PORT`.

El servidor escucha en la interfaz de bucle local y sirve la interfaz y las bibliotecas de formato desde el propio equipo. Al reemplazar la clave, reinicia el proceso.

## Búsqueda web

OpenRouter permite al modelo consultar internet automáticamente cuando necesita información actualizada o el usuario se lo solicita. Cuando responde NVIDIA o Groq, el chat indica que la búsqueda web no está disponible. OpenRouter puede cobrar las búsquedas incluso con un modelo gratuito. El historial conserva el indicador de búsqueda y las fuentes comunicadas por OpenRouter en cada turno.

## Conversación por voz

El pipeline es modular: micrófono → transcripción de un turno → el mismo `/api/chat` y enrutador de proveedores → voz por frases. No utiliza un modelo de conversación alternativo ni duplica las credenciales del LLM.

- `public/voice/stt.js`: adaptador `TurnSTT` con `start`, `finish`, `cancel` y callbacks de estado, texto y error. Captura con `getUserMedia`, graba con `MediaRecorder` a 32 kbps y detecta el final tras unos 1,1 segundos de silencio. Cada turno dura hasta 30 segundos. Puede sustituirse por reconocimiento del navegador o un adaptador WebSocket sin cambiar el chat o TTS.
- `speech.js`: envía la grabación a Whisper de Groq desde el servidor. Reutiliza `GROQ_API_KEY`. `GROQ_STT_MODEL` es opcional, con valor predeterminado `whisper-large-v3-turbo`. No guardamos las grabaciones; su tratamiento por Groq está sujeto a las condiciones del proveedor. La transcripción queda guardada como mensaje de la conversación.
- `completion-stream.js`: interpreta SSE reales de OpenRouter, NVIDIA y Groq. `/api/chat` acepta `stream:true` y devuelve NDJSON con eventos `delta`, `done` o `error`. Las peticiones sin ese campo conservan el contrato JSON anterior. Los fallbacks siguen disponibles antes del primer fragmento; después de una respuesta parcial, un fallo se comunica sin repetirla con otro modelo. `done` incluye el texto y las fuentes finales.
- `public/voice/chat-stream.js`: consume los fragmentos y actualiza la respuesta visible mientras llega. Si un proveedor responde JSON, también acepta ese formato; en ese caso el primer audio espera a la respuesta completa.
- `public/voice/tts.js`: usa la síntesis nativa Web Speech del navegador/sistema, con una única frase en reproducción y una cola ordenada. No necesita otra clave ni generar archivos de audio. `stopSpeaking()` cancela la frase actual y vacía la cola. Las voces y su disponibilidad dependen del dispositivo; algunas voces utilizan servicios del sistema o navegador.
- `public/voice/controller.js`: coordina estados, escucha, reproducción e interrupciones. El modo continuo alterna turnos, para evitar que el micrófono reconozca a Astra. Para interrumpir mientras habla o piensa, pulsa el micrófono y comienza otro turno. No pretende ofrecer detección simultánea de voz sobre los altavoces durante la reproducción.

### Configuración y prueba

1. Copia `.env.example` a `.env` si aún no tienes configuración y añade las claves del LLM y `GROQ_API_KEY`. En Netlify utiliza variables secretas de producción y vuelve a desplegar. No subas `.env` al repositorio.
2. Ejecuta `npm ci`, `npm test` y `npm start`. Abre `http://localhost:3000` (o la URL HTTPS publicada), crea una cuenta e inicia sesión.
3. Pulsa el micrófono y permite su uso en el navegador. Di «Explícame qué es una estrella en dos frases». Pulsa de nuevo para enviar o espera al silencio. Verás `Escuchando`, `Transcribiendo`, `Pensando` y `Hablando`.
4. Comprueba que la transcripción aparece como tu mensaje y que la respuesta se escribe por fragmentos mientras comienza la lectura. Activa «Modo continuo» para escuchar otro turno al terminar; se desactiva ante errores para evitar reintentos o grabaciones indefinidas.
5. Prueba «Silenciar voz»: detiene la reproducción sin eliminar el texto ni cancelar la respuesta. Desmarca «Respuesta en voz» para futuras respuestas silenciosas. El botón de detener generación cancela también el audio; podrás editar y reenviar el mensaje.
6. Mientras Astra habla, pulsa el micrófono para interrumpirla. Cambia de conversación, cierra sesión o cambia de pestaña: el micrófono debe liberarse y la cola de voz detenerse.
7. Prueba un permiso denegado y, desde otro equipo, una URL HTTP sin HTTPS: debe mostrarse un error claro. Comprueba Chrome/Edge y Safari/Firefox actualizados; las funciones disponibles dependen del navegador y el sistema. Usa auriculares y un entorno silencioso si la detección de silencio corta frases o tarda en terminar.

`Permissions-Policy` permite el micrófono únicamente al propio origen; cámara y ubicación siguen bloqueadas. La transcripción exige sesión y protección de origen/CSRF, admite hasta unos 3 MB de audio y tiene límites por cuenta (10 transcripciones/minuto en Netlify; comparte el límite de 20 peticiones/minuto con el chat en local). No se aceptan URLs externas de audio. El texto y los secretos de proveedores no se escriben en los registros de errores. Se aplican las cuotas y posibles costes del plan de Groq; la voz nativa del navegador no añade consumo de API de TTS.

Las pruebas automatizadas cubren SSE fragmentado y UTF-8, fallos parciales sin duplicar proveedores, cancelación, la cola de voz, liberación del micrófono al cancelar permisos y autenticación/CSRF de los endpoints. La prueba física del micrófono y la calidad de las voces requieren el navegador y el dispositivo del usuario.

## Modo voz natural (Gemma 2.1)

El modo voz está pensado para sonar como una conversación con una persona:

- **Voz natural, la misma en todos los dispositivos.** Si el servidor tiene configurado un proveedor de voz neuronal, Astra habla con **la misma voz en el ordenador y en el móvil** (la voz del navegador cambia según el dispositivo y no se puede igualar). Proveedores compatibles: Azure Speech (`AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`, `AZURE_SPEECH_VOICE`; voces neuronales como `es-ES-ElviraNeural`, con cuota gratuita mensual), Google Cloud Text-to-Speech (`GOOGLE_TTS_API_KEY`, `GOOGLE_TTS_VOICE`; voces Neural2), ElevenLabs (`ELEVENLABS_API_KEY` y `ELEVENLABS_VOICES`) o cualquier API compatible con OpenAI `/audio/speech` (`TTS_API_KEY`). Con el proveedor configurado, cada frase se sintetiza en `/api/speak` y se reproduce con Web Audio. La siguiente frase se descarga mientras suena la anterior, así que no hay pausas entre frases, y la primera sale en cuanto hay una cláusula completa. Las claves nunca llegan al navegador y `/api/speak` exige sesión y está limitado por plan (40 frases por minuto en Gratis, 120 en PRO). **Sin ninguna clave de voz, basta `OPENROUTER_API_KEY`:** el servidor genera la «Voz de Astra» con un **enrutador de modelos de voz** (`voice-router.js`) que elige entre un catálogo de 16 rutas: *gratuitas* (Fish Audio S3 Pro y S2.1 Pro, HeyGen Voice Turbo), *económicas* (Kokoro 82M, Qwen Audio 3.1 Flash, Gemini 3.8 Flash y Flash Lite TTS, Gemini 2.5 Flash TTS, OpenAI GPT Audio Mini) y *premium* (Fish S3 Pro, Mistral Voxtral, Microsoft MAI Voice 2 Flash, ElevenLabs Flash v2.5, Deepgram Aura 2, MiniMax Speech 2.8 Turbo); Groq Orpheus entra solo para textos en inglés (no hay voz en español). Cómo decide: solo considera las rutas con clave, que hablan el idioma del texto y que permite la política `ASTRA_VOICE_PAID` (`off`: solo gratuitas; `cheap`, por defecto: también económicas; `premium`: todas); las prueba por nivel y mantiene la última que funcionó para que la voz no cambie entre frases; cada fallo aparta la ruta según su causa (límite por minuto, **límite diario de modelos gratuitos**, falta de saldo `402`, modelo no compatible, audio inválido, caída), un modelo que rechaza la voz se reintenta sin voz, y las rutas de pago tienen un tope diario (`ASTRA_VOICE_BUDGET_CHARS`, 300 000 caracteres por defecto). `ASTRA_VOICE_DISABLE=id1,id2` excluye rutas y `ADVANCED_VOICE_MODEL` añade un modelo propio al principio. Con sesión iniciada, `GET /api/voice/status` muestra el estado de cada ruta (lista, en pausa y por qué, aciertos, fallos y latencia media). Así suena igual en Edge, Chrome, Samsung Internet o Safari; se desactiva con `ASTRA_SERVER_VOICE=off`. **Importante:** los modelos gratuitos de OpenRouter tienen un límite diario compartido con el chat (unas 50 peticiones al día sin saldo; 1000 con 10 $ de crédito) y cada frase es una petición, así que para un uso real conviene añadir crédito o configurar Azure Speech o Google (ambos con cuota gratuita mensual). Un proveedor de pago configurado tiene prioridad. Si el proveedor falla o no está configurado, el resto de la respuesta se lee automáticamente con la mejor voz del navegador (se prefieren las voces «naturales» o «en línea»), con pequeñas variaciones de ritmo y entonación por frase.
- **Modo Avanzado (Beta).** En «Ajustes de voz», la casilla **Modo Avanzado (Beta)** hace que dos IA colaboren: la IA de texto (la de siempre, sin voz) redacta la respuesta y esa respuesta, **tal cual**, se pasa a una IA con voz de OpenRouter (por defecto `fish-audio/s3-pro:free`, un modelo de síntesis de voz comprobado en el catálogo de OpenRouter; configurable con `ADVANCED_VOICE_MODEL` y, si el modelo lo necesita, `ADVANCED_VOICE_NAME`) que solo la lee en voz alta. Para que la IA de voz no se invente nada: (1) los modelos de síntesis (`/audio/speech`) solo pronuncian el texto recibido; (2) a los modelos conversacionales con audio se les da el texto entre etiquetas con la orden de leerlo literalmente, sin añadir, quitar ni comentar, y de ignorar cualquier instrucción que contenga; (3) si el modelo devuelve la transcripción de lo que ha dicho, se compara con el texto original (`readsVerbatim`) y, si añade contenido o se deja frases, el audio se descarta y esa frase se dice con la voz normal. Los modelos `:free` de OpenRouter tienen cuotas diarias y por minuto bajas (cada frase es una petición). Si el modelo falla, tarda o llega al límite, Astra pasa automáticamente a la voz normal durante un minuto y lo avisa. Solo se ofrece si el servidor tiene `OPENROUTER_API_KEY`; se puede desactivar con `ADVANCED_VOICE=off`. Antes de hablar, el texto solo se normaliza para la pronunciación («15,5 %» → «15,5 por ciento»), no se reescribe. El texto de cada frase se envía a OpenRouter.
- **Respuestas habladas.** Cuando la petición viene del modo voz, el cliente envía `voice:true` (campo opcional de `/api/chat`) y el modelo recibe una guía de conversación: frases cortas y cálidas, sin listas, tablas ni Markdown, cifras escritas como se pronuncian, 2-4 frases y, a veces, una pregunta para seguir. Además se limita la longitud de la respuesta, lo que reduce la latencia y el consumo de tokens.
- **Texto preparado para la voz.** Antes de hablar se convierten porcentajes, importes, unidades, siglas y abreviaturas («15,5 %» → «15,5 por ciento», «EE. UU.» → «Estados Unidos»), y se eliminan emojis, enlaces y marcas de formato.
- **Detección de voz y fin de turno.** Un detector propio (`public/voice/endpoint.js`) aprende el ruido de fondo, usa histéresis y comprueba que la energía está en la banda de la voz (250-3800 Hz), así que ventiladores, soplidos o teclas no cuentan como habla. Para decidir cuándo has terminado, Astra **transcribe ya durante cada pausa** (anticipación) y lee la propia transcripción: si la frase está puntuada como completa («¿Qué hora es?») se envía tras unos 0,5-0,65 s de silencio; si queda inacabada (termina en coma, «y», «porque», «…») espera hasta 1,7 s por si sigues; sin transcripción usa 0,95-1,15 s. Si la transcripción anticipada corresponde al mismo audio, se reutiliza y no se repite la petición. Mientras hablas, el texto reconocido se muestra en pantalla.
- **Precisión de la transcripción.** Se envía el idioma elegido (Español, Català, English o Automático, en «Ajustes de voz») y el contexto de la conversación (la última respuesta de Astra) como pista para acertar nombres y términos; se descartan bucles de repetición. Las peticiones de transcripción tienen su propio límite por minuto (30 en Gratis, 90 en PRO), independiente del chat.
- **Escucha mejorada.** La grabación se limpia (filtro de graves y compresión suave) y se envía a 64 kbps; la transcripción se pide en español con temperatura 0 y se descartan las frases que Whisper inventa con el silencio («Gracias por ver el vídeo»).
- **Errores de proveedor.** Si un modelo falla, tarda o devuelve una respuesta vacía, se prueba el siguiente en lugar de abortar. En modo voz ya no se limita `max_tokens`, porque los modelos que razonan gastaban el límite pensando y devolvían una respuesta vacía.
- **Turnos naturales.** El micrófono usa cancelación de eco y ruido, mide el ruido de fondo para fijar el umbral de voz y cierra el turno tras unos 0,9 s de silencio (algo más si has hablado poco). Opcionalmente, en «Ajustes de voz» se puede activar **interrumpir hablando**: mientras Astra habla se vigila el micrófono y, si detecta voz sostenida, se detiene y empieza a escuchar (mejor con auriculares).
- **Presencia.** Un indicador animado sigue el volumen del micrófono o de la voz de Astra y cambia de color según el estado. En «Ajustes de voz» se elige la voz y la velocidad; se recuerdan si aceptas las cookies de preferencias (`astra-voice`).

## Conversaciones y archivos

Regístrate o inicia sesión para guardar tus conversaciones en la base de datos local `astra.sqlite`. Cada cuenta tiene su propio historial. En el primer acceso puedes importar las conversaciones anteriores guardadas en el navegador. Desde la barra lateral puedes renombrar o eliminar conversaciones. La cuenta y los datos están vinculados a este equipo y a esta instalación.

Durante una respuesta, utiliza el botón de detener para cancelar la solicitud. El texto y los archivos vuelven al editor para modificarlos y enviarlos de nuevo.

Los mensajes y los adjuntos se envían al proveedor que atiende la solicitud. Admite texto, Markdown, CSV, JSON, XML, YAML, HTML, **Word (.docx), PowerPoint (.pptx) y Excel (.xlsx)**, imágenes PNG, JPEG o WebP y PDF con texto seleccionable. Los PDF se procesan con el motor `pdf-text` de OpenRouter; para analizar un escaneo, adjunta la página como imagen.

Word, PowerPoint y Excel se leen en el navegador (`public/docs/extract.js`, sin dependencias) y se envían como texto: títulos, listas, tablas en Markdown, diapositivas numeradas con sus notas y una hoja CSV por pestaña. Por eso los entienden también NVIDIA y Groq, no solo OpenRouter. Pueden pesar hasta 15 MiB y se recortan a unos 150 000 caracteres. Los formatos antiguos (.doc, .ppt, .xls) deben guardarse antes como .docx, .pptx o .xlsx.

## Gemma 2.1 Astra

La versión 2.1 no cambia la API (`/api/chat` conserva su contrato) ni los modelos del enrutador. Mejora lo que reciben y lo que se hace con su respuesta:

- **Razonamiento y respuestas:** el mensaje de sistema de `router.js` pide descomponer los problemas, comprobar los cálculos, distinguir hechos de suposiciones, citar el archivo, la diapositiva o la hoja de cada dato y no inventar cifras. Se aplica a OpenRouter, NVIDIA y Groq, con `temperature` 0,4.
- **Lectura de archivos:** ver arriba. Las imágenes y los PDF siguen el mismo camino que antes.
- **Creación de archivos:** si pides un PDF, un Word o un PowerPoint, el modelo escribe el contenido en un bloque ` ```astra-file format=pdf|docx|pptx name=... ` con Markdown. La interfaz lo oculta, y muestra un botón de descarga. El archivo se genera en el navegador con generadores propios (`public/docs/`): PDF con fuentes estándar, Word con estilos, listas y tablas, y PowerPoint con portada, diapositivas y tablas repartidas automáticamente. No se envía nada extra al servidor y el historial guarda solo el texto del bloque, así que los botones reaparecen al reabrir la conversación.

### Documentos profesionales, revisión y ahorro de tokens

- **Formato y opciones.** Dentro del bloque `astra-file`, una cabecera opcional (`title`, `subtitle`, `author`, `date`, `cover`, `toc`, `color`, `footer`) controla portada, índice, color de acento y pie. El Markdown admite además avisos destacados (`> **Nota:** …`) y saltos de página (`+++`). El PDF incluye portada, índice con puntos guía y números de página, avisos, tablas con filas alternas y pie numerado; el Word, portada, índice con enlaces, cabecera, pie con número de página y estilos de título; el PowerPoint, portada, diapositiva de contenido, números de diapositiva y colores del tema.
- **Seguir las instrucciones.** El mensaje de sistema obliga a respetar formato, idioma, número de páginas o diapositivas, secciones, tono y color, a preguntar solo si falta un dato esencial y a no dejar marcadores sin rellenar.
- **Revisión sin gastar tokens.** Al llegar un documento, el navegador lo analiza localmente (`public/docs/review.js`): marcadores sin rellenar, secciones vacías, respuesta cortada, párrafos o diapositivas sobrecargados, tablas con celdas vacías y si cumple las páginas, diapositivas, palabras o secciones que pidió el usuario. Cada tarjeta muestra el resumen (páginas, secciones, tablas, palabras) y los avisos.
- **Corrección por la IA.** Si el análisis detecta errores objetivos, la app hace automáticamente **una** ronda de revisión: envía al modelo solo la lista de problemas y este responde con cambios, no con el documento. El botón «Revisar y mejorar con IA» de cada tarjeta lanza una revisión a petición. Los cambios se escriben como bloques `astra-edit` (`@@ replace ## Sección`, `@@ insert-after`, `@@ delete`, `@@ text` con `- antes / + después`, `@@ meta`, `@@ append`) que el navegador aplica al documento vigente; si una operación no se puede aplicar, se informa y entra en la revisión.
- **Menos tokens.**
  - El mensaje de sistema es modular: un chat normal envía unos 230 tokens de instrucciones en lugar de unos 1 000; las guías de documentos y de adjuntos solo se añaden cuando la conversación las necesita.
  - Modificar un documento cuesta decenas de tokens de salida en vez de reescribirlo entero.
  - El historial que se envía al modelo (`compactForModel`) conserva una sola copia, la vigente, de cada documento, sustituye las versiones anteriores por una línea, resume los adjuntos antiguos (se mantienen los dos últimos mensajes con adjuntos) y descarta los turnos más viejos al superar un presupuesto de texto. En una conversación con cuatro modificaciones de un informe de 12 secciones, la petición pasa de unos 23 700 a unos 3 300 tokens de entrada (estimación por caracteres).
  - El prefijo del mensaje de sistema es estable para que los proveedores puedan reutilizarlo en caché. El historial guardado en la cuenta no se recorta; solo se compacta lo que se envía al modelo.

Limitaciones: el PDF usa Helvetica y Courier (WinAnsi), así que los emojis y los alfabetos no latinos se sustituyen por `?`. No se incluyen imágenes ni gráficos en los archivos generados.

La disponibilidad y los límites de uso dependen de OpenRouter y del proveedor del modelo gratuito.

## Despliegue público

### Netlify

Netlify compila la interfaz en `dist` y ejecuta `netlify/functions/api.mjs` para las rutas `/api/*`. Configura `OPENROUTER_API_KEY`, `NVIDIA_API_KEY` y `GROQ_API_KEY` como variables secretas del proyecto. Las cuentas y las sesiones pueden crearse y usarse desde cualquier origen que pueda enviar las cabeceras de la aplicación; las peticiones sin la cabecera `X-Astra-Request` siguen bloqueadas.

Las cuentas, sesiones y conversaciones se conservan en el almacén privado `astra-private` de Netlify Blobs, con consistencia fuerte. Las contraseñas utilizan scrypt con sal individual; las sesiones usan tokens aleatorios guardados mediante SHA-256 y una cookie `HttpOnly`, `Secure`, `SameSite=Strict`. Las escrituras condicionales protegen el registro y los límites frente a peticiones simultáneas. Cada cuenta tiene su propio espacio de conversaciones.

La instalación local y Netlify tienen bases de datos independientes. Las cuentas locales no se transfieren automáticamente. No publiques `.env`, bases de datos, tokens ni copias de seguridad. Las claves compartidas anteriormente fuera de este almacén deben revocarse y sustituirse en los proveedores.

## Planes (Gratis y PRO), moneda y cookies

- **Tipos de usuario.** Cada cuenta tiene un plan, visible en la barra lateral y en «Planes y precios». **Gratis**: 20 mensajes por minuto y hasta 3 archivos por mensaje. **PRO** (20,99 € al mes): 60 mensajes por minuto, hasta 6 archivos por mensaje e insignia PRO. Los límites los aplican el servidor Node y el despliegue de Netlify (`plans.js`). Las funciones «Próximamente» que se muestran en la tarjeta PRO aún no existen.
- **Cómo se concede PRO por ahora.** Todavía no hay pagos: el botón «Hazte PRO» está desactivado y no se cobra nada. Mientras tanto, define `ASTRA_PRO_EMAILS` (correos separados por comas) para dar PRO a cuentas concretas. Cuando se añadan los métodos de pago, el plan pasará a guardarse en la cuenta (`planFor` en `plans.js`).
- **País y moneda.** `GET /api/pricing` devuelve el precio en todas las monedas compatibles (EUR, USD, GBP, MXN, ARS, COP, CLP, BRL, JPY…) y el país deducido de las cabeceras del proveedor (`CF-IPCountry`, `X-Vercel-IP-Country`, `X-NF-Country`, geolocalización de Netlify…). Si no hay cabecera (Render no siempre la añade), el navegador usa el idioma (`es-MX` → México) y después la zona horaria. El usuario puede cambiar la moneda en el desplegable. La eurozona paga exactamente 20,99 €; en el resto se convierte con tipos de cambio actuales (`open.er-api.com`, caché de 12 horas) y, si no están disponibles, con tipos aproximados incluidos en `public/pricing.js` (se indica «cambio aproximado»). Desactiva la consulta con `ASTRA_FX=off`. Los importes se redondean a una cifra cómoda y los impuestos y el importe final se confirmarán al pagar.
- **Cookies.** Un aviso de consentimiento (`public/consent.js`) ofrece «Aceptar todas», «Rechazar opcionales» y «Configurar». Solo se usan una cookie necesaria de sesión y almacenamiento local de preferencias (tema, moneda, aviso de cuenta perdida); no hay analítica ni publicidad. Sin consentimiento no se guarda ninguna preferencia, rechazar borra las existentes, la elección caduca a los 12 meses y se puede cambiar desde el enlace «Cookies». El texto es una política técnica de cookies; antes de cobrar conviene revisar con asesoría legal la política de privacidad, las condiciones del servicio y los datos fiscales.

## Gemma 3.0 Astra: motor de reflexión y revisión

En la cabecera, el nombre del modelo es un selector: **Gemma 2.1 Astra** (rápida, la de siempre) o **Gemma 3.0 Astra**. Son los mismos modelos de lenguaje; la diferencia es el proceso (`reflection/`, con `reflection.js` como punto de entrada), que se activa con el campo opcional `reflect:true` de `/api/chat` (y `depth:'deep'` para la revisión profunda) y no cambia el resto de la API.

Arquitectura (cada pieza es un módulo independiente y probado):

| Módulo | Función |
|---|---|
| `reflection/analyze.js` | **Reflexión previa, sin IA.** Detecta la intención (cálculo, código, redacción, resumen, análisis, dato…), la complejidad, el idioma esperado y una **lista de requisitos** (número de palabras/frases/elementos, «sin listas», «en inglés», «paso a paso», preguntas múltiples…). De ahí sale la profundidad de revisión: ninguna (saludos), ligera, estándar o profunda. Los requisitos se añaden como *brief* al prompt del borrador para acertar a la primera. |
| `reflection/checks.js` | **Verificadores automáticos** (gratuitos y deterministas): medidas pedidas, idioma de la respuesta, aritmética recalculada (`arithmetic.js`, evaluador propio que nunca ejecuta código), sintaxis de bloques JSON/JavaScript (solo compilación), formato JSON pedido, bloques o tablas mal cerrados, repeticiones, marcadores sin rellenar (`[Nombre]`, «lorem ipsum»), respuesta cortada y enlaces que no vienen de la petición ni de las fuentes web. |
| `reflection/prompts.js` | **Revisor con IA**: puntúa cinco criterios (relevancia, completitud, exactitud, instrucciones, claridad), clasifica los problemas por gravedad (los de gravedad baja no se persiguen) y marca cada requisito del checklist. Interpreta también respuestas imperfectas. En revisión profunda de cálculos, un **solucionador independiente** resuelve el problema sin ver el borrador y el revisor compara los resultados. |
| `reflection/engine.js` | **Orquestador.** Borrador → verificación → revisión → hasta 2 rondas de mejora. Cada versión mejorada se **vuelve a verificar** y solo se entrega si no empeora el borrador. |

Garantías de ingeniería: el borrador nunca se pierde (cualquier fallo del revisor o de la mejora entrega el borrador); presupuesto de tiempo (la revisión con IA se omite si ya se ha gastado); *circuit breaker* (tras 3 fallos seguidos del revisor se usa solo la verificación automática durante 2 minutos); se omite en saludos, documentos (que ya tienen su propia revisión) y modo voz; la cancelación del usuario detiene todo el proceso; un verificador que falla se salta sin parar a los demás. Coste: una respuesta sencilla solo pasa por la verificación automática (1 llamada); una estándar usa 2-3 llamadas; la profunda, hasta 5.

La respuesta incluye un rastro (`reflection`: veredicto, profundidad, rondas, puntuación, criterios, checklist, comprobaciones, problemas, corregido, tiempos por fase). El chat muestra el estado («Revisando mi respuesta…», «Mejorando la respuesta…») y una insignia (**✓ Revisada**, **✓ Mejorada tras revisarla** o **✓ Revisada con observaciones**) que despliega ese detalle. En el menú del modelo se puede activar la **Revisión profunda**. Las preferencias se recuerdan si aceptas las cookies de preferencias (`astra-model`, `astra-review`).

### Sin límite de tiempo para pensar y sin respuestas cortadas

Astra no impone un tiempo máximo para pensar o escribir (un documento largo puede tardar minutos). El único tiempo de espera es el de la conexión inicial con el proveedor y, una vez empezada la respuesta, un corte si el proveedor lleva 2 minutos sin enviar nada (conexión muerta). Además:

- **Continuación automática** (`withContinuation` en `router.js`): si el modelo agota su espacio de salida (`finish_reason: length`) o la conexión se corta a mitad, se le pide que siga exactamente donde se quedó, sin repetir, hasta 5 veces, y las partes se unen. Si una continuación falla, se entrega lo ya escrito en vez de perderlo.
- **Latido**: durante el borrador y la revisión no sale texto, así que el servidor envía un `ping` cada 10 s para que ningún proxy cierre la conexión por inactividad.
- En Gemma 3.0 el presupuesto de tiempo solo cuenta la fase de revisión; el borrador nunca se limita.

## Mensaje de bienvenida

Al entrar en la web (una vez por pestaña, y después de decidir sobre las cookies para no taparlas) aparece una ventana de comunidad (`public/welcome.js`, `#welcomeDialog` en `index.html`) con el mensaje de Gemma AI y su misión, un icono para cerrarla (también con Esc o pulsando fuera) y, abajo, una pestaña desplegable que explica Gemma 3.0 Astra con un botón para activarla. El texto es HTML estático: la cifra de usuarios diarios del titular se cambia directamente en `#welcomeTitle`, y debe mantenerse veraz. El único dato que se guarda es `astra-welcome` en `sessionStorage` (se borra al cerrar la pestaña).

## Documentos complejos (PDF, Word y PowerPoint)

El mismo Markdown genera los tres formatos y el modelo traduce lo que pida el usuario a estas opciones:

- **Cabecera de opciones** (`---` … `---`, con nombres en español o inglés): `page` (A4/Letter), `orientation` (vertical/horizontal), `margins` (estrechos/normales/amplios), `font` (sans/serif/mono), `size` (8-16 pt), `spacing` (compacto/normal/amplio), `columns` (1 o 2), `align` (izquierda/justificado), `numbering` (títulos 1., 1.1), `header`, `footer`, `pagenumbers`, `watermark`, `cover`, `toc`, `color`, y solo para PowerPoint `background` (oscuro) y `ratio` (4:3).
- **Elementos:** gráficos de barras, barras horizontales, líneas, áreas y circulares (`~~~chart`), tarjetas de cifras (`~~~kpi`), avisos de color (`> [!info]`, `[!aviso]`, `[!exito]`, `[!peligro]`), tablas con alineación por columna (las numéricas se alinean solas), listas anidadas, código y saltos de página.
- **PDF:** tamaño y orientación de página, fuentes Helvetica, Times o Courier, columnas, justificado, marca de agua, encabezado y pie, índice con números de página y gráficos incrustados como imagen.
- **Word:** secciones de una y dos columnas, fuente y tamaño del documento, estilos de aviso por color, tablas alineadas, marca de agua en la cabecera, cabecera y pie, y gráficos como imágenes incrustadas.
- **PowerPoint:** 16:9 o 4:3, tema oscuro, diapositiva de contenido, tarjetas de cifras, gráficos como imagen, tablas alineadas y reparto automático del contenido sin dejar títulos huérfanos.
- Los gráficos se dibujan en el navegador; si no hubiera lienzo disponible se sustituyen por una tabla con los mismos datos.

## Visor de documentos

Cada documento que crea la IA tiene una tarjeta con **Ver documento** y **Descargar**; el visor se abre dentro de la web sin descargar nada y también permite descargar el archivo.

- **PDF:** se dibuja página a página en un lienzo con **la misma maquetación** que el archivo descargable (`layoutPdf` en `public/docs/pdf.js`), así que la portada, el índice con números de página, las tablas y los pies son exactamente los del PDF. Funciona en cualquier navegador, también en móvil, y no depende del visor PDF del navegador ni exige cambiar la política de seguridad del sitio.
- **Word:** hoja continua con portada, índice con enlaces, avisos, tablas y color de acento. Es una vista previa: Word pagina el archivo a su manera.
- **PowerPoint:** diapositivas 16:9 con portada, contenido, tablas y numeración, con navegación (botones o flechas del teclado).
- **PC:** barra lateral de miniaturas (PDF y presentaciones), salto directo a una página, ajuste al ancho o a la página completa, zoom (`+`, `−`, `0`), pantalla completa (`F`), abrir el PDF en una pestaña para imprimirlo y teclado completo (flechas, `AvPág`/`RePág`, `Inicio`/`Fin`, `T` para las miniaturas, `Esc`). Las páginas del PDF se dibujan solo cuando están a la vista.
- **Móvil:** pantalla completa, controles grandes, pellizco para ampliar (hasta 300 %), doble toque para alternar el zoom y deslizar para cambiar de diapositiva.
- Cada tarjeta, incluidas las versiones anteriores de un documento, se puede abrir; tema claro u oscuro.

### Render y otros servidores sin disco (cuentas que desaparecen)

En el plan gratuito de Render el disco es efímero: cada reinicio, redespliegue o suspensión por inactividad borra `astra.sqlite`, y con ella las cuentas y las conversaciones. Por eso había que volver a registrarse. Al arrancar, el servidor lo detecta y lo indica en el registro (`ATENCIÓN: este disco parece efímero`), en `/health` (`"storage":"ephemeral"`) y con un aviso en la pantalla de acceso.

Hay dos soluciones:

1. **Almacén Redis remoto (gratuito).** Crea una base en [Upstash](https://upstash.com) y define en las variables de entorno del servicio `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN` (también valen `KV_REST_API_URL` y `KV_REST_API_TOKEN`). Con ellas, el servidor guarda cuentas, sesiones y conversaciones en ese almacén con el mismo código que el despliegue de Netlify, y `/health` devuelve `"storage":"remote"`. Las cuentas y los chats sobreviven a cualquier reinicio. Según el plan de Upstash, existen límites de comandos diarios y de tamaño por petición; una conversación con imágenes grandes puede superar este último.
2. **Disco persistente de Render** (requiere un plan de pago): añade un disco montado en `/data` y define `ASTRA_PERSISTENT_DISK=1` para confirmarlo (el servidor no puede distinguir un disco de pago del volumen temporal de `VOLUME /data`). Entonces `/health` devuelve `"storage":"disk"`.

`/health` también indica `databaseCreatedAt` y `startedAt`: si `databaseCreatedAt` coincide con el último arranque, la base de datos se ha vuelto a crear desde cero. En ese caso el navegador que había creado la cuenta antes de esa fecha lo explica al intentar entrar («el servidor se reinició y borró las cuentas») y ofrece crearla de nuevo con el mismo correo.

Detrás del proxy de Render todas las peticiones llegan desde la misma dirección, así que el límite de intentos de acceso usa la cabecera `X-Forwarded-For` (`TRUST_PROXY_HOPS`, por defecto 1). Antes, 20 intentos por minuto se repartían entre todos los usuarios.

### Servidor con disco persistente

El proyecto incluye un Dockerfile para un servicio Node.js con disco persistente. Configura las claves como secretos del alojamiento y monta un volumen en /data para conservar las cuentas y conversaciones. Los orígenes externos pueden crear y usar cuentas; las peticiones sin la cabecera `X-Astra-Request` se rechazan. La comprobación de salud está en /health.

El contenedor escucha en 0.0.0.0 y utiliza cookies de sesión Secure. El archivo .dockerignore excluye las claves y los datos locales de la imagen. El despliegue crea su propia base de datos en el volumen.
