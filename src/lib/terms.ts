/**
 * What testers agree to before Fettle Pulse starts, as [English, Português (Brasil), Español].
 *
 * This has to match what `src-tauri/src/pulse.rs`, `src-tauri/src/study.rs` and `recorder.ts` really do. When that changes, or when this
 * text changes in meaning, raise `TERMS_VERSION` here and `TERMS` in `pulse.rs`: then everybody is asked again.
 */
export const TERMS_VERSION = 2;
export const TERMS_DATE = "2026-12-08";

type Text = readonly [string, string, string];
export type Section = { title: Text; text?: Text[]; list?: Text[] };

export const DISCORD = "discord.gg/ySFtmwKxXp";

export const TERMS: Section[] = [
  {
    title: ["1. What this is", "1. O que é isto", "1. Qué es esto"],
    text: [
      [
        "Fettle Pulse is a free test edition of Fettle, made by Rubber Duck Studio (“we”). It records what happens inside it, so that we can find problems, fix them, and add controllers to Fettle. Taking part is your choice. If you don't want to be recorded, use the normal Fettle, which has no recorder.",
        "O Fettle Pulse é uma edição de testes gratuita do Fettle, feita pelo Rubber Duck Studio (“nós”). Ele grava o que acontece dentro dele, para podermos encontrar problemas, corrigi-los e adicionar controles ao Fettle. Participar é escolha sua. Se não quiser ser gravado, use o Fettle normal, que não tem gravador.",
        "Fettle Pulse es una edición de prueba gratuita de Fettle, hecha por Rubber Duck Studio (“nosotros”). Graba lo que ocurre dentro de ella para que podamos encontrar problemas, corregirlos y añadir mandos a Fettle. Participar es decisión tuya. Si no quieres que se grabe, usa el Fettle normal, que no tiene grabador.",
      ],
    ],
  },
  {
    title: ["2. What it records", "2. O que ele grava", "2. Qué graba"],
    text: [[
      "While the recording light is on, Pulse writes down, with the time:",
      "Enquanto a luz de gravação está acesa, o Pulse anota, com o horário:",
      "Mientras la luz de grabación está encendida, Pulse anota, con la hora:",
    ]],
    list: [
      [
        "What you do in this app: the pages you open, the buttons you click, the options and settings you change, when its window is in front, and the messages it shows you.",
        "O que você faz neste app: as páginas que abre, os botões em que clica, as opções e configurações que muda, quando a janela dele está na frente e as mensagens que ele mostra.",
        "Lo que haces en esta app: las páginas que abres, los botones en los que haces clic, las opciones y ajustes que cambias, cuándo su ventana está delante y los mensajes que te muestra.",
      ],
      [
        "Your controllers: brand, model, maker, product and version numbers, how they connect, battery, and the movements of sticks, triggers and buttons while one is on the screen.",
        "Seus controles: marca, modelo, números de fabricante, produto e versão, como se conectam, bateria e os movimentos de analógicos, gatilhos e botões enquanto um deles está na tela.",
        "Tus mandos: marca, modelo, números de fabricante, producto y versión, cómo se conectan, batería y los movimientos de sticks, gatillos y botones mientras uno está en pantalla.",
      ],
      [
        "What the app does with them: results of checkups, calibration numbers before and after, and lights, profiles and macros you set, including the names you give them.",
        "O que o app faz com eles: resultados de checkups, números de calibração antes e depois, e luzes, perfis e macros que você configura, incluindo os nomes que der a eles.",
        "Lo que la app hace con ellos: resultados de chequeos, números de calibración antes y después, y luces, perfiles y macros que configuras, incluidos los nombres que les pongas.",
      ],
      [
        "If you use Teach: what Windows knows about that controller, such as its drivers, the raw messages it sends while you press its buttons, and your answers.",
        "Se você usar Ensinar: o que o Windows sabe sobre aquele controle, como os drivers, as mensagens brutas que ele envia enquanto você aperta os botões, e suas respostas.",
        "Si usas Enseñar: lo que Windows sabe de ese mando, como sus controladores, los mensajes sin procesar que envía mientras pulsas sus botones, y tus respuestas.",
      ],
      [
        "Errors, freezes, and how much processor and memory this app uses.",
        "Erros, travamentos e quanto este app usa do processador e da memória.",
        "Errores, bloqueos y cuánto procesador y memoria usa esta app.",
      ],
      [
        "Your Windows version, processor model, app version and language, and when you agreed to these terms.",
        "Sua versão do Windows, modelo do processador, versão e idioma do app, e quando você aceitou estes termos.",
        "Tu versión de Windows, modelo de procesador, versión e idioma de la app, y cuándo aceptaste estos términos.",
      ],
      [
        "What you write when you mark an issue.",
        "O que você escreve ao marcar um problema.",
        "Lo que escribes al marcar un problema.",
      ],
    ],
  },
  {
    title: ["3. What it doesn't record", "3. O que ele não grava", "3. Qué no graba"],
    text: [
      [
        "It doesn't record other programs, your screen, sound, camera, files, passwords, location, or what you type outside this app. It leaves out your Windows user folder name, and the serial numbers and Bluetooth addresses of your controllers.",
        "Ele não grava outros programas, sua tela, som, câmera, arquivos, senhas, localização nem o que você digita fora deste app. Ele deixa de fora o nome da sua pasta de usuário do Windows e os números de série e endereços Bluetooth dos seus controles.",
        "No graba otros programas, tu pantalla, sonido, cámara, archivos, contraseñas, ubicación ni lo que escribes fuera de esta app. Deja fuera el nombre de tu carpeta de usuario de Windows y los números de serie y direcciones Bluetooth de tus mandos.",
      ],
      [
        "Please don't write names, passwords or other personal information in your answers, issues or profile names.",
        "Por favor, não escreva nomes de pessoas, senhas ou outras informações pessoais nas respostas, nos problemas ou nos nomes de perfis.",
        "Por favor, no escribas nombres de personas, contraseñas ni otra información personal en las respuestas, los problemas o los nombres de perfiles.",
      ],
    ],
  },
  {
    title: ["4. You send it, or nobody does", "4. Só você envia", "4. Solo tú lo envías"],
    text: [
      [
        "Recordings stay on your PC, in the folder “FettlePulse Data” next to this app, or in your AppData\\Local folder when it can't write there. Pulse never sends them. You can look at a recording, delete it, or save it as a report and send it to us yourself.",
        "As gravações ficam no seu PC, na pasta “FettlePulse Data” ao lado deste app, ou na sua pasta AppData\\Local quando não dá para gravar ali. O Pulse nunca as envia. Você pode ver uma gravação, apagá-la ou salvá-la como relatório e enviá-la para nós você mesmo.",
        "Las grabaciones se quedan en tu PC, en la carpeta “FettlePulse Data” junto a esta app, o en tu carpeta AppData\\Local cuando no puede escribir ahí. Pulse nunca las envía. Puedes ver una grabación, borrarla o guardarla como informe y enviárnosla tú.",
      ],
      [
        "Send reports with the command /pulse report on our Discord. Our bot, Squeak, puts the file in a private channel that only the head of the studio can see, with your Discord name, the time, your note and a number. Don't post reports in chats, where others can open them. Discord has its own rules.",
        "Envie os relatórios com o comando /pulse report no nosso Discord. Nosso bot, o Squeak, coloca o arquivo em um canal privado que só a chefia do estúdio pode ver, com seu nome do Discord, o horário, sua nota e um número. Não poste relatórios nos chats, onde outras pessoas podem abrir. O Discord tem regras próprias.",
        "Envía los informes con el comando /pulse report en nuestro Discord. Nuestro bot, Squeak, pone el archivo en un canal privado que solo puede ver la dirección del estudio, con tu nombre de Discord, la hora, tu nota y un número. No publiques informes en los chats, donde otros pueden abrirlos. Discord tiene sus propias reglas.",
      ],
    ],
  },
  {
    title: ["5. What we use it for", "5. Para que usamos", "5. Para qué lo usamos"],
    text: [
      [
        "Only to fix and improve Fettle and Fettle Pulse, and to support more controllers. We don't sell reports, use them for advertising, build profiles of people, or share them with others, unless the law requires it. We may publish technical facts learned from them, such as how a controller model works, but nothing about you.",
        "Só para corrigir e melhorar o Fettle e o Fettle Pulse e dar suporte a mais controles. Não vendemos relatórios, não os usamos para publicidade, não criamos perfis de pessoas e não os compartilhamos com outros, a menos que a lei exija. Podemos publicar fatos técnicos aprendidos com eles, como o funcionamento de um modelo de controle, mas nada sobre você.",
        "Solo para corregir y mejorar Fettle y Fettle Pulse, y para admitir más mandos. No vendemos informes, no los usamos para publicidad, no creamos perfiles de personas ni los compartimos con otros, salvo que la ley lo exija. Podemos publicar datos técnicos aprendidos de ellos, como el funcionamiento de un modelo de mando, pero nada sobre ti.",
      ],
      [
        "We may use tools, including AI assistants, to read the reports for this same purpose. You allow us to use your reports and suggestions this way for free.",
        "Podemos usar ferramentas, incluindo assistentes de IA, para ler os relatórios com essa mesma finalidade. Você permite que usemos seus relatórios e sugestões dessa forma, sem custo.",
        "Podemos usar herramientas, incluidos asistentes de IA, para leer los informes con este mismo fin. Nos permites usar tus informes y sugerencias de esta forma, gratis.",
      ],
    ],
  },
  {
    title: ["6. Your choices and rights", "6. Suas escolhas e direitos", "6. Tus opciones y derechos"],
    text: [
      [
        "You can end a recording at any time. “Leave the test” in the Lab withdraws your agreement, deletes the recordings on this PC and closes the app. It can't delete reports you already saved elsewhere or sent.",
        "Você pode encerrar uma gravação a qualquer momento. “Sair do teste”, no Laboratório, retira sua autorização, apaga as gravações deste PC e fecha o app. Isso não apaga relatórios que você já salvou em outro lugar ou enviou.",
        "Puedes terminar una grabación en cualquier momento. “Salir de la prueba”, en el Laboratorio, retira tu autorización, borra las grabaciones de este PC y cierra la app. No puede borrar informes que ya guardaste en otro lugar o enviaste.",
      ],
      [
        `We keep a report you sent only as long as we need it for Fettle. You can ask us to see, correct or delete it at ${DISCORD}. Tell us the number Squeak gave it. You also have the rights that the privacy law where you live gives you, such as the LGPD in Brazil or the GDPR in Europe.`,
        `Guardamos um relatório enviado só enquanto precisarmos dele para o Fettle. Você pode pedir para ver, corrigir ou apagar em ${DISCORD}. Diga o número que o Squeak deu a ele. Você também tem os direitos da lei de privacidade de onde mora, como a LGPD no Brasil ou o GDPR na Europa.`,
        `Guardamos un informe enviado solo mientras lo necesitemos para Fettle. Puedes pedirnos verlo, corregirlo o borrarlo en ${DISCORD}. Dinos el número que le dio Squeak. También tienes los derechos de la ley de privacidad de donde vives, como la LGPD en Brasil o el RGPD en Europa.`,
      ],
    ],
  },
  {
    title: ["7. This is test software", "7. Este é um software de teste", "7. Este es un software de prueba"],
    text: [
      [
        "Pulse can have errors. It can stop, lose what it saved, or make a controller behave in unexpected ways. Some functions change the controller itself, and a saved calibration or profile may not be reversible. Use only controllers that are yours or that you're allowed to test, and don't save changes on one you can't replace.",
        "O Pulse pode ter erros. Ele pode parar, perder o que salvou ou fazer um controle se comportar de forma inesperada. Algumas funções mudam o próprio controle, e uma calibração ou um perfil salvo pode não ter volta. Use só controles que sejam seus ou que você tenha permissão para testar, e não salve mudanças em um que não possa substituir.",
        "Pulse puede tener errores. Puede detenerse, perder lo guardado o hacer que un mando se comporte de forma inesperada. Algunas funciones cambian el propio mando, y una calibración o un perfil guardado puede no ser reversible. Usa solo mandos tuyos o que tengas permiso para probar, y no guardes cambios en uno que no puedas reemplazar.",
      ],
      [
        "It's free and provided “as is”, without any warranty. As far as the law allows, Rubber Duck Studio and the people who work on Fettle aren't responsible for damage or loss caused by using it, including to controllers, PCs, data or warranties. Nothing here limits responsibility or consumer rights that the law doesn't allow to be limited.",
        "Ele é gratuito e fornecido “como está”, sem nenhuma garantia. Até onde a lei permite, o Rubber Duck Studio e as pessoas que trabalham no Fettle não se responsabilizam por danos ou perdas causados pelo uso, inclusive em controles, PCs, dados ou garantias. Nada aqui limita responsabilidades ou direitos do consumidor que a lei não permite limitar.",
        "Es gratis y se ofrece “tal cual”, sin ninguna garantía. Hasta donde la ley lo permite, Rubber Duck Studio y las personas que trabajan en Fettle no se hacen responsables de daños o pérdidas causados por su uso, incluidos los de mandos, PC, datos o garantías. Nada de esto limita responsabilidades o derechos del consumidor que la ley no permite limitar.",
      ],
    ],
  },
  {
    title: ["8. Age, license and changes", "8. Idade, licença e mudanças", "8. Edad, licencia y cambios"],
    text: [
      [
        "If you're under 18, a parent or guardian has to read this and agree for you. If someone else uses Pulse on this PC, tell them that it records.",
        "Se você tem menos de 18 anos, um dos pais ou responsável precisa ler isto e aceitar por você. Se outra pessoa usar o Pulse neste PC, avise que ele grava.",
        "Si tienes menos de 18 años, tu madre, padre o tutor debe leer esto y aceptarlo por ti. Si otra persona usa Pulse en este PC, avísale de que graba.",
      ],
      [
        "Fettle's code is under the GPL-3.0 license. These terms are about this test and its recordings, and take away none of the rights that license gives you. Fettle, its names and its makers aren't connected with the makers of the controllers.",
        "O código do Fettle usa a licença GPL-3.0. Estes termos tratam deste teste e das gravações, e não tiram nenhum direito que essa licença dá a você. O Fettle e quem o faz não têm ligação com os fabricantes dos controles.",
        "El código de Fettle usa la licencia GPL-3.0. Estos términos tratan de esta prueba y sus grabaciones, y no quitan ningún derecho que esa licencia te da. Fettle y quienes lo hacen no tienen relación con los fabricantes de los mandos.",
      ],
      [
        "If these terms change in a way that matters, Pulse asks you again before it records anything more.",
        "Se estes termos mudarem de forma importante, o Pulse pergunta de novo antes de gravar qualquer outra coisa.",
        "Si estos términos cambian de forma importante, Pulse te pregunta de nuevo antes de grabar nada más.",
      ],
    ],
  },
];
