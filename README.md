# Gemma 2.0-Astra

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

## Conversaciones y archivos

Regístrate o inicia sesión para guardar tus conversaciones en la base de datos local `astra.sqlite`. Cada cuenta tiene su propio historial. En el primer acceso puedes importar las conversaciones anteriores guardadas en el navegador. Desde la barra lateral puedes renombrar o eliminar conversaciones. La cuenta y los datos están vinculados a este equipo y a esta instalación.

Durante una respuesta, utiliza el botón de detener para cancelar la solicitud. El texto y los archivos vuelven al editor para modificarlos y enviarlos de nuevo.

Los mensajes y los adjuntos se envían al proveedor que atiende la solicitud. NVIDIA y Groq reciben mensajes y archivos de texto. Los PDF y las imágenes se envían mediante OpenRouter. Admite texto, Markdown, CSV, JSON, imágenes PNG, JPEG o WebP y PDF con texto seleccionable. Los PDF se procesan con el motor `pdf-text`. Para analizar un escaneo, adjunta la página como imagen.

La disponibilidad y los límites de uso dependen de OpenRouter y del proveedor del modelo gratuito.

## Despliegue público

### Netlify

Netlify compila la interfaz en `dist` y ejecuta `netlify/functions/api.mjs` para las rutas `/api/*`. Configura `OPENROUTER_API_KEY`, `NVIDIA_API_KEY` y `GROQ_API_KEY` como variables secretas del proyecto. `APP_ORIGIN` puede contener URLs adicionales permitidas, separadas por comas y sin barra final; el origen que sirve cada petición (incluidas vistas previas, ramas y dominios personalizados) siempre se acepta sin configuración adicional.

Las cuentas, sesiones y conversaciones se conservan en el almacén privado `astra-private` de Netlify Blobs, con consistencia fuerte. Las contraseñas utilizan scrypt con sal individual; las sesiones usan tokens aleatorios guardados mediante SHA-256 y una cookie `HttpOnly`, `Secure`, `SameSite=Strict`. Las escrituras condicionales protegen el registro y los límites frente a peticiones simultáneas. Cada cuenta tiene su propio espacio de conversaciones.

La instalación local y Netlify tienen bases de datos independientes. Las cuentas locales no se transfieren automáticamente. No publiques `.env`, bases de datos, tokens ni copias de seguridad. Las claves compartidas anteriormente fuera de este almacén deben revocarse y sustituirse en los proveedores.

### Servidor con disco persistente

El proyecto incluye un Dockerfile para un servicio Node.js con disco persistente. Configura las claves como secretos del alojamiento y monta un volumen en /data para conservar las cuentas y conversaciones. `APP_ORIGIN` es opcional y admite varias URLs separadas por comas; el origen que sirve cada petición se acepta automáticamente. La comprobación de salud está en /health.

El contenedor escucha en 0.0.0.0 y utiliza cookies de sesión Secure. El archivo .dockerignore excluye las claves y los datos locales de la imagen. El despliegue crea su propia base de datos en el volumen.
