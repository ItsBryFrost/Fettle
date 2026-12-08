import type { Model } from "../src/lib/models.ts";

export const LANGS = ["en", "pt", "es"] as const;
export type Lang = (typeof LANGS)[number];
/** English, Portuguese, Spanish. */
export type Text = readonly [string, string, string];

/** Portuguese and Spanish for what's written in `index.html`. */
export const PAGE: Record<string, readonly [string, string]> = {
  nav: ["Nesta página", "En esta página"],
  language: ["Idioma", "Idioma"],
  links: ["Links", "Enlaces"],
  navCheckup: ["Checkup", "Chequeo"],
  navCenter: ["Drift", "Drift"],
  navInstall: ["Instalar", "Instalar"],
  navNotes: ["Novidades", "Novedades"],
  navQuestions: ["Perguntas", "Preguntas"],
  h1: ["Seu controle está em boa forma?", "¿Tu mando está en buena forma?"],
  sub: [
    "O Fettle é um app grátis para Windows que descobre isso e corrige o que dá. Ele testa cada analógico, gatilho e botão, dá um novo centro aos analógicos de PS4 e PS5 com drift e muda luzes e perfis.",
    "Fettle es una app gratis para Windows que lo averigua y corrige lo que puede. Prueba cada stick, gatillo y botón, da un nuevo centro a los sticks de PS4 y PS5 con drift y cambia luces y perfiles.",
  ],
  download: ["Baixar para Windows", "Descargar para Windows"],
  turn: ["O controle em 3D. Gire com as setas do teclado.", "El mando en 3D. Gíralo con las flechas del teclado."],
  which: ["Qual é o seu?", "¿Cuál tienes?"],
  checkup: ["Um checkup em cerca de um minuto", "Un chequeo en más o menos un minuto"],
  checkupText: [
    "Siga cinco testes curtos. O Fettle mede enquanto você faz, depois dá uma nota ao controle e diz o que está gasto. Repita daqui a alguns meses e compare.",
    "Sigue cinco pruebas cortas. Fettle mide mientras las haces, luego le da una nota al mando y dice qué está gastado. Repítelo en unos meses y compara.",
  ],
  rest: ["Tire as mãos, para ver onde os analógicos param", "Suéltalo, para ver dónde descansan los sticks"],
  release: ["Empurre e solte, para ver se eles voltam", "Empuja y suelta, para ver si vuelven"],
  roll: ["Gire os analógicos, para ver até onde chegam", "Gira los sticks, para ver hasta dónde llegan"],
  triggers: ["Aperte os gatilhos até o fim", "Aprieta los gatillos hasta el fondo"],
  buttons: ["Aperte todos os botões", "Pulsa todos los botones"],
  center: ["Teste um novo centro antes de ficar com ele", "Prueba un nuevo centro antes de quedártelo"],
  centerText: [
    "Um analógico com drift ainda funciona. Ele só esqueceu onde é o centro. Pelo cabo, o Fettle pode dar um novo aos analógicos de PS4 e PS5. Primeiro você joga com ele e, até salvar, reiniciar o controle traz o antigo de volta.",
    "Un stick con drift todavía funciona. Solo olvidó dónde está su centro. Por cable, Fettle puede dar uno nuevo a los sticks de PS4 y PS5. Primero juegas con él y, hasta que guardes, reiniciar el mando trae de vuelta el anterior.",
  ],
  centerLimit: [
    "Num controle normal de PS5, dá para voltar ao original mesmo depois de salvar. Num controle de PS4, salvar é permanente. Se o analógico para em um lugar diferente a cada vez, é desgaste. Aí um novo centro só ajuda um pouco, e o Fettle avisa.",
    "En un mando normal de PS5 puedes volver al original incluso después de guardar. En un mando de PS4, guardar es permanente. Si el stick para en un lugar distinto cada vez, es desgaste. Entonces un nuevo centro solo ayuda un poco, y Fettle te avisa.",
  ],
  install: ["Instale", "Instálalo"],
  get: ["Baixe o instalador", "Descarga el instalador"],
  warn: ["Passe pelo aviso do Windows", "Pasa el aviso de Windows"],
  warnText: [
    "O Windows ainda não conhece o Fettle, porque não pagamos por um certificado. Clique em Mais informações e depois em Executar assim mesmo. Treine aqui:",
    "Windows todavía no conoce Fettle, porque no pagamos un certificado. Haz clic en Más información y luego en Ejecutar de todas formas. Practica aquí:",
  ],
  blueTitle: ["O Windows protegeu o computador", "Windows protegió su PC"],
  blueText: [
    "O Microsoft Defender SmartScreen impediu a inicialização de um aplicativo não reconhecido.",
    "SmartScreen de Microsoft Defender impidió el inicio de una aplicación desconocida.",
  ],
  more: ["Mais informações", "Más información"],
  plug: ["Conecte seu controle", "Conecta tu mando"],
  plugText: [
    "Use um cabo, o receptor dele ou Bluetooth. O Fettle o encontra sozinho e coloca na bancada. Sem conta e sem permissão de administrador.",
    "Usa un cable, su receptor o Bluetooth. Fettle lo encuentra solo y lo pone en el banco. Sin cuenta y sin permisos de administrador.",
  ],
  notes: ["Novidades de cada versão", "Novedades de cada versión"],
  notesText: ["O Fettle oferece as novas versões sozinho e instala quando você mandar.", "Fettle ofrece las versiones nuevas por sí solo y las instala cuando tú digas."],
  questions: ["Perguntas", "Preguntas"],
  q1: ["É grátis mesmo?", "¿De verdad es gratis?"],
  a1: ["É. Não tem anúncios nem nada para comprar, e o código está no GitHub para qualquer um ler.", "Sí. No hay anuncios ni nada que comprar, y el código está en GitHub para que cualquiera lo lea."],
  q2: ["O que ele envia pela internet?", "¿Qué envía por internet?"],
  a2: [
    "Nada sobre você nem sobre seus controles. O Fettle só pergunta ao GitHub se há uma nova versão e a baixa quando você clica. Esta página também não envia o que seu controle faz.",
    "Nada sobre ti ni sobre tus mandos. Fettle solo le pregunta a GitHub si hay una versión nueva y la descarga cuando haces clic. Esta página tampoco envía lo que hace tu mando.",
  ],
  q3: ["Por que esta página não vê meu controle?", "¿Por qué esta página no ve mi mando?"],
  a3: [
    "Os navegadores escondem o controle até você apertar um botão dele com a página aberta. Se nada acontecer, use o Chrome ou o Edge e feche programas que tomam conta do controle, como a Steam. O Fettle não precisa de nada disso.",
    "Los navegadores esconden el mando hasta que pulsas uno de sus botones con la página abierta. Si no pasa nada, usa Chrome o Edge y cierra programas que se adueñan del mando, como Steam. Fettle no necesita nada de eso.",
  ],
  q4: ["Ele precisa ficar aberto?", "¿Tiene que quedarse abierto?"],
  a4: [
    "Só para o que o controle esquece ao desligar, como a cor da luz de um controle de PS4 ou PS5. Calibrações e perfis ficam salvos dentro do controle.",
    "Solo para lo que el mando olvida al apagarse, como el color de la luz de un mando de PS4 o PS5. Las calibraciones y los perfiles se guardan dentro del mando.",
  ],
  q5: ["Algo não funciona. Onde eu aviso?", "Algo no funciona. ¿Dónde lo digo?"],
  a5: [
    "No Fettle, abra Configurações e clique em Relatar um problema. Você vê tudo o que vai junto antes de enviar. Também dá para perguntar no nosso Discord.",
    "En Fettle, abre Configuración y haz clic en Informar de un problema. Ves todo lo que incluye antes de enviarlo. También puedes preguntar en nuestro Discord.",
  ],
  source: ["Código", "Código"],
  models: ["Créditos dos modelos 3D", "Créditos de los modelos 3D"],
  legal: ["Os nomes e logos dos controles são das empresas deles, que não têm nada a ver com o Fettle.", "Los nombres y logos de los mandos son de sus empresas, que no tienen nada que ver con Fettle."],
};

/** What the page says as things happen. */
export const SAYS = {
  title: ["Fettle: check, calibrate and tune game controllers on Windows", "Fettle: teste, calibre e ajuste controles no Windows", "Fettle: revisa, calibra y ajusta mandos en Windows"],
  about: ["Version {v}, 7 MB, for Windows 10 and 11", "Versão {v}, 7 MB, para Windows 10 e 11", "Versión {v}, 7 MB, para Windows 10 y 11"],
  file: ["It's called {f}, and it's 7 MB.", "Ele se chama {f} e tem 7 MB.", "Se llama {f} y pesa 7 MB."],
  left: ["Left stick", "Analógico esquerdo", "Stick izquierdo"],
  right: ["Right stick", "Analógico direito", "Stick derecho"],
  off: ["{n} from center", "{n} do centro", "{n} del centro"],
  move: ["{side}. Move it with the arrow keys.", "{side}. Mova com as setas do teclado.", "{side}. Muévelo con las flechas del teclado."],
  show: [
    "This one drifts: nobody is touching its left stick, and it isn't in the center. To see how yours does, connect it and press any button.",
    "Este tem drift: ninguém está tocando no analógico esquerdo, e ele não está no centro. Para ver como está o seu, conecte e aperte qualquer botão.",
    "Este tiene drift: nadie toca su stick izquierdo, y no está en el centro. Para ver cómo está el tuyo, conéctalo y pulsa cualquier botón.",
  ],
  real: ["Now it copies yours. Let go of both sticks for a second.", "Agora ele copia o seu. Solte os dois analógicos por um segundo.", "Ahora copia el tuyo. Suelta los dos sticks un segundo."],
  fine: [
    "Yours rest {l} and {r} from the center, which games don't notice. Fettle's checkup also tests how they return and reach, the triggers and every button.",
    "Os seus param a {l} e {r} do centro, o que os jogos não percebem. O checkup do Fettle também testa se eles voltam, até onde chegam, os gatilhos e cada botão.",
    "Los tuyos descansan a {l} y {r} del centro, algo que los juegos no notan. El chequeo de Fettle también prueba si vuelven, hasta dónde llegan, los gatillos y cada botón.",
  ],
  drifts: [
    "Yours rest {l} and {r} from the center. Over 5%, some games start to move by themselves. Fettle's checkup can tell you how bad it is.",
    "Os seus param a {l} e {r} do centro. Acima de 5%, alguns jogos começam a se mexer sozinhos. O checkup do Fettle diz se é grave.",
    "Los tuyos descansan a {l} y {r} del centro. Por encima del 5%, algunos juegos empiezan a moverse solos. El chequeo de Fettle te dice si es grave.",
  ],
  strange: [
    "Your browser doesn't know how this controller is laid out, so some parts may not match.",
    "Seu navegador não sabe como são os botões deste controle, então algumas partes podem não bater.",
    "Tu navegador no sabe cómo están los botones de este mando, así que algunas partes pueden no coincidir.",
  ],
  shot: [
    "A checkup result in Fettle, with the score and what was found on each stick",
    "O resultado de um checkup no Fettle, com a nota e o que foi encontrado em cada analógico",
    "El resultado de un chequeo en Fettle, con la nota y lo que se encontró en cada stick",
  ],
  can: ["With {it}, Fettle can", "Com {it}, o Fettle pode", "Con {it}, Fettle puede"],
  tryOld: [
    "It rests {n} from the center. Outside the 5% ring, some games start to move by themselves.",
    "Ele para a {n} do centro. Fora do círculo de 5%, alguns jogos começam a se mexer sozinhos.",
    "Descansa a {n} del centro. Fuera del círculo del 5%, algunos juegos empiezan a moverse solos.",
  ],
  tryNew: ["Now it rests {n} from the center. It isn't saved yet.", "Agora ele para a {n} do centro. Ainda não foi salvo.", "Ahora descansa a {n} del centro. Aún no está guardado."],
  trySaved: ["Saved. It stays like this, also without Fettle.", "Salvo. Ele fica assim, também sem o Fettle.", "Guardado. Se queda así, también sin Fettle."],
  tryIt: ["Try a new center", "Testar um novo centro", "Probar un nuevo centro"],
  save: ["Save it", "Salvar", "Guardar"],
  back: ["Go back", "Voltar", "Volver"],
  again: ["Start over", "Começar de novo", "Empezar de nuevo"],
  unknown: ["App: {f}", "Aplicativo: {f}", "Aplicación: {f}"],
  run: ["Run anyway", "Executar assim mesmo", "Ejecutar de todas formas"],
  ran: ["That's it. The installer starts.", "É só isso. O instalador abre.", "Eso es todo. Se abre el instalador."],
  version: ["Version {v}", "Versão {v}", "Versión {v}"],
} satisfies Record<string, Text>;

const live: Text = ["Show every stick, trigger and button live", "Mostrar cada analógico, gatilho e botão ao vivo", "Mostrar cada stick, gatillo y botón en vivo"];
const checkup: Text = ["Give it a checkup and a score", "Fazer um checkup e receber uma nota", "Hacerle un chequeo y darle una nota"];
const rumble: Text = ["Test its rumble", "Testar a vibração", "Probar su vibración"];
const light: Text = ["Change its light color", "Mudar a cor da luz", "Cambiar el color de su luz"];
const battery: Text = ["Warn you when the battery is at 10%", "Avisar quando a bateria chegar a 10%", "Avisarte cuando la batería llegue al 10%"];
const noCenter: Text = ["Its sticks can't be given a new center yet.", "Ainda não dá para dar um novo centro aos analógicos dele.", "Todavía no se puede dar un nuevo centro a sus sticks."];

/** What Fettle does with each one. Only what the README says, with its limits. */
export const CONTROLLERS: { model: Model; name: string | Text; it?: Text; does: Text[]; note: Text }[] = [
  {
    model: "dualsense", name: "PS5 DualSense",
    does: [
      live, checkup,
      ["Give its sticks a new center, by cable", "Dar um novo centro aos analógicos, pelo cabo", "Dar un nuevo centro a sus sticks, por cable"],
      ["Make the triggers firm, clicky or buzzing", "Deixar os gatilhos firmes, com clique ou vibrando", "Poner los gatillos firmes, con clic o vibrando"],
      light, rumble,
      ["Turn your PC's sound into vibration, by cable", "Transformar o som do PC em vibração, pelo cabo", "Convertir el sonido de tu PC en vibración, por cable"],
      battery,
    ],
    note: ["The DualSense Edge can't be calibrated with Fettle.", "O DualSense Edge não pode ser calibrado com o Fettle.", "El DualSense Edge no se puede calibrar con Fettle."],
  },
  {
    model: "ds4", name: "PS4 DualShock 4",
    does: [live, checkup, ["Give its sticks a new center, by cable", "Dar um novo centro aos analógicos, pelo cabo", "Dar un nuevo centro a sus sticks, por cable"], light, rumble, battery],
    note: [
      "We haven't tried calibrating on a real one yet, and saving is permanent. Don't save on a controller you can't replace.",
      "Ainda não testamos a calibração num controle real, e salvar é permanente. Não salve num controle que você não possa trocar.",
      "Aún no probamos la calibración en uno real, y guardar es permanente. No guardes en un mando que no puedas reemplazar.",
    ],
  },
  { model: "xbox", name: "Xbox", it: ["an Xbox controller", "um controle de Xbox", "un mando de Xbox"], does: [live, checkup, rumble], note: noCenter },
  {
    model: "elite", name: "Xbox Elite Series 2",
    does: [
      live, checkup, rumble,
      ["Show its four paddles live, by cable", "Mostrar as quatro paletas ao vivo, pelo cabo", "Mostrar sus cuatro paletas en vivo, por cable"],
      ["Change what paddles and buttons do in its three profiles, by cable", "Mudar o que paletas e botões fazem nos três perfis, pelo cabo", "Cambiar qué hacen paletas y botones en sus tres perfiles, por cable"],
    ],
    note: [
      "Paddles can copy another button. Keyboard keys aren't possible in Fettle yet.",
      "As paletas podem copiar outro botão. Teclas do teclado ainda não são possíveis no Fettle.",
      "Las paletas pueden copiar otro botón. Las teclas del teclado aún no son posibles en Fettle.",
    ],
  },
  {
    model: "switch", name: "Switch Pro", does: [live, checkup, rumble],
    note: [
      "So far we've only tried it with an 8BitDo controller that acts like one. The Switch 2 Pro is recognized, but doesn't move on the screen yet.",
      "Até agora só testamos com um controle da 8BitDo que se passa por um. O Switch 2 Pro é reconhecido, mas ainda não se mexe na tela.",
      "Hasta ahora solo lo probamos con un mando de 8BitDo que se hace pasar por uno. El Switch 2 Pro se reconoce, pero aún no se mueve en la pantalla.",
    ],
  },
  {
    model: "eightbitdo", name: "8BitDo Ultimate 2",
    does: [
      live, checkup, rumble,
      ["Paint the lights around its sticks", "Pintar as luzes em volta dos analógicos", "Pintar las luces alrededor de sus sticks"],
      ["Make profiles for buttons, sticks and triggers", "Criar perfis para botões, analógicos e gatilhos", "Crear perfiles para botones, sticks y gatillos"],
      ["Record macros", "Gravar macros", "Grabar macros"],
      ["Open files from 8BitDo's own program", "Abrir arquivos do programa da 8BitDo", "Abrir archivos del programa de 8BitDo"],
    ],
    note: [
      "Lights, profiles and macros are for the Ultimate 2 Bluetooth on its USB receiver.",
      "Luzes, perfis e macros são para o Ultimate 2 Bluetooth no receptor USB.",
      "Luces, perfiles y macros son para el Ultimate 2 Bluetooth con su receptor USB.",
    ],
  },
  {
    model: "generic", name: ["Another one", "Outro", "Otro"], it: ["other controllers", "outros controles", "otros mandos"], does: [live, checkup, rumble],
    note: [
      "This works if it has an Xbox mode, sometimes marked X or XInput. Most PC controllers do.",
      "Funciona se ele tiver um modo Xbox, às vezes marcado como X ou XInput. A maioria dos controles de PC tem.",
      "Funciona si tiene un modo Xbox, a veces marcado como X o XInput. La mayoría de los mandos de PC lo tiene.",
    ],
  },
];
