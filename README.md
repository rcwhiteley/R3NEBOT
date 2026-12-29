# Bot de sorteos para Discord

Bot en TypeScript con Discord.js, SQLite y Drizzle ORM. Los sorteos y sus botones siguen funcionando después de reiniciar el proceso.

## Funcionamiento

- `/sorteo crear`: nombre, premios, duración en minutos (1 a 43 200), cantidad de ganadores (1 a 100), tipo con o sin peso, canal opcional y **repartidor** opcional. Requiere el rol **SORTEOS** en ese servidor. Si eliges repartidor, el bot lo etiqueta al publicar.
- `/sorteo cerrar id`: cierre anticipado desde el **mismo canal** del sorteo, usando su número visible. Solo puede usarlo quien creó ese sorteo y conserva el rol **SORTEOS** en ese servidor.
- Botones **Entrar**, **Salir**, **Participantes** y **Mis posibilidades**. Las listas y posibilidades son visibles solo para quien pulsa el botón.
- `/historial`: tabla del **canal actual** con participaciones, victorias y ratio (`victorias / participaciones`) de sorteos **con peso**. Muestra el nombre actual del perfil de cada miembro en el servidor, con botones para cambiar de página. Es privada para quien ejecuta el comando.

El mensaje público muestra **Sorteo #N** en el título, el número de participantes y la fecha de cierre con tiempo relativo (`<t:...:R>`), que Discord actualiza automáticamente. La numeración empieza en **#1 en cada canal**, independientemente de otros canales o servidores. El número visible sirve para `/sorteo cerrar` en ese canal. El número de participantes se actualiza al entrar o salir alguien. Al finalizar, el bot edita el mensaje original y publica otro mensaje con los ganadores (o indica que no hubo participantes).

En el mensaje principal de un sorteo cerrado, `☐` indica premio pendiente y `☑` premio entregado. El repartidor elegido puede cambiar el estado de cada ganador desde los menús del mensaje; si no se eligió repartidor, puede hacerlo el creador. Cada cambio queda guardado en SQLite y puede deshacerse desde el mismo menú. Los menús cubren hasta 100 ganadores.

El peso comienza en 1 para cada usuario y canal. Al cerrar un sorteo **con peso**, los participantes que no ganan suman 1 y cada ganador vuelve a 1. Salir antes del cierre no cuenta como participación. Los sorteos **sin peso** eligen de manera uniforme, y no afectan ni al peso ni al historial. Si hay menos participantes que premios, ganan todos los participantes. Se eligen ganadores distintos.

Cada ganador se elige con una ruleta ponderada: el bot multiplica cada peso por 10, suma los valores y obtiene con `crypto.randomInt` un entero desde 0 hasta el total menos 1. Recorre los intervalos acumulados, selecciona al ganador, lo retira y repite con los restantes. En sorteos sin peso, todos tienen 10 números. Multiplicar por 10 no cambia las probabilidades.

El botón de posibilidades muestra la probabilidad exacta para un ganador o sorteos sin peso. Con varios ganadores y pesos, muestra una estimación de la probabilidad de ganar al menos un premio y la probabilidad exacta de salir primero.

## Instalación

1. Crea una aplicación y un bot en el [Discord Developer Portal](https://discord.com/developers/applications). Copia el **token** del bot y el **Application ID**.
2. Instala la aplicación en tu servidor con los scopes `bot` y `applications.commands`. Dale al bot permisos para **Ver canales**, **Enviar mensajes**, **Insertar enlaces** y **Leer historial de mensajes** en los canales de sorteos. Crea un rol llamado exactamente **SORTEOS** y asígnalo a quienes puedan crear y cerrar sorteos. `/historial` y los botones de participación siguen disponibles para los demás miembros.
3. Copia `.env.example` a `.env` y completa:

   ```env
   DISCORD_TOKEN=token_del_bot
   DISCORD_CLIENT_ID=application_id
   DISCORD_GUILD_ID=id_de_servidor_de_prueba
   DATABASE_PATH=./data/sorteos.sqlite
   ```

   `DISCORD_GUILD_ID` es opcional. Si lo configuras, los comandos se registran solo en ese servidor; sin él, se registran globalmente.

4. Usa Node.js **22 o superior**. Ejecuta `npm ci` y `npm start`. El arranque compila TypeScript, aplica las migraciones de Drizzle y conecta el bot. Para probar sin Discord: `npm run build` y `npm test`.

## Cybrancee

Sube `index.js`, `package.json`, `package-lock.json`, `tsconfig.json`, `src/` y `drizzle/` (o usa la integración Git). En **Files**, comprueba que `index.js` y `package.json` estén directamente en `/home/container`, junto a `src/` y `drizzle/`. Crea `.env` en el panel con las variables anteriores. En **Switch Loader**, selecciona **NodeJS**. En **Startup**, selecciona una imagen de Node.js 22 o superior, activa **NPM Install** y usa `index.js` como archivo de inicio. `index.js` compila TypeScript y carga `dist/index.js` automáticamente. El bot crea `data/sorteos.sqlite` automáticamente. Conserva `data/` entre despliegues y respalda la base de datos; para copiar el archivo SQLite de forma manual, detén el bot primero.

Si el panel muestra `Cannot find module './index.js'` y el error menciona `ts-node`, verifica el loader **NodeJS** y la ubicación de `index.js` en `/home/container`. Si falta el archivo, sincroniza el repositorio o súbelo a esa carpeta. Si los archivos quedaron dentro de una subcarpeta, coloca el contenido del proyecto en la raíz del contenedor.

El bot revisa cierres y avisos pendientes con una consulta cada minuto y recupera los sorteos que vencieron mientras estuvo desconectado. Las migraciones incluidas se aplican al iniciar.

Referencias: [hosting de Cybrancee](https://cybrancee.com/discord-bot-hosting#features), [selección de loader](https://cybrancee.com/learn/knowledge-base/how-to-change-your-discord-bots-language/), [archivo de inicio en su panel](https://cybrancee.com/learn/knowledge-base/changing-discord-bot-startup-file-on-pterodactyl/), [versión de Node.js](https://cybrancee.com/learn/knowledge-base/how-to-change-the-nodejs-version-of-your-discord-bot/), [instalación de aplicaciones de Discord](https://docs.discord.com/developers/quick-start/getting-started).

## Pella y respaldo de datos

Configura el servidor con runtime **NodeJS**, archivo principal `index.js` y `DATABASE_PATH=./data/sorteos.sqlite` (esta última ruta ya es la predeterminada). Todos los sorteos, pesos e historiales se guardan en `data/sorteos.sqlite`; la carpeta `data/` está excluida de Git.

Pella conserva los archivos creados por el bot durante los despliegues y las restauraciones de código. Al actualizar con un ZIP, incluye el código y las migraciones, sin la carpeta `data/`; deja `replace_data` en su valor predeterminado `false`. Antes de una actualización importante, detén el bot, crea un respaldo en Pella y comprueba que aparezca confirmado en la lista de respaldos. Conserva además una copia fuera de Pella si necesitas protegerte ante la pérdida de la cuenta o del servidor. La base usa SQLite en modo WAL: si copias archivos manualmente, detén el bot y conserva también `sorteos.sqlite-wal` si existe.

Si vienes de otro hosting con datos existentes, detén ambos bots y respalda las dos bases antes de elegir cuál conservar en `data/sorteos.sqlite`. Si ya hubo sorteos en Pella, no sobrescribas su base sin revisar esos datos. Evita tener dos instancias activas con copias distintas de la misma base. Referencias: [archivos y cargas en Pella](https://www.pella.app/docs/reference/files/), [respaldos en Pella](https://www.pella.app/docs/reference/backups/), [despliegues y restauraciones](https://www.pella.app/docs/reference/deploys/), [SQLite WAL](https://sqlite.org/wal.html).
