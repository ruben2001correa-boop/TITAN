import type {
  BotTone,
  CharacterReactionAngles,
  IslandNpcRole,
  ShipBotPersonality,
  SubjectType,
} from './dialogueTypes.ts';

/**
 * BASE INTERNA DE MUNDO Y COBERTURA UNIVERSAL (TRIPULACIÓN + NPCs DE ISLA + BOTS DE BARCO)
 *
 * - Tripulación depurada (`CREW_MEMBER_IDS`): `vega`, `beto`, `nerea`, `morgana`, `choppo`, `robina`, `broko`, `jinbo`.
 * - NPCs de isla (`ISLAND_NPC_PROFILES`): `armero`, `forjador`, `mercader`, `alquimista`, `cartografo`, `chatarrero`, `hacker` (+ `aldeano`).
 * - Bots/capitanes de barco (`SHIP_BOT_PROFILES`): `temerario`, `calculador`, `mercader`, `territorial`, `ambicioso` con soporte de rango y estado.
 * - Soporte limpio para personajes libres personalizados.
 */

export interface WorldFact {
  id: string;
  topic: string;
  keywords: string[];
  firstPersonFact: string;
}

export interface CharacterProfile {
  id: string;
  name: string;
  title: string;
  subjectType?: SubjectType;
  isCrewMember: boolean;
  aliases: string[];
  defaultTone: BotTone;
  speechStyle: string;
  quirks: string;
  catchphrases: string[];
  reactionAngles: CharacterReactionAngles;
  roleSummary: string;
  worldLink: string;
  knowledgeTopics: string[];
  sampleReplies: string[];
  samplePrompts: string[];
}

export interface ResolvedCharacterKnowledge {
  profile: CharacterProfile;
  subjectType: SubjectType;
  isCatalogCharacter: boolean;
  effectiveName: string;
  effectiveRole: string;
  effectiveTone: string;
}

export const CREW_MEMBER_IDS = [
  'vega',
  'beto',
  'nerea',
  'morgana',
  'choppo',
  'robina',
  'broko',
  'jinbo',
] as const;

export const WORLD_PILLARS = {
  protagonistArc:
    'Nuestro viaje empezó tras un naufragio en una isla portuaria junto a Vega; desde entonces reunimos tripulación, seguimos rutas marítimas, desciframos poneglifos y apuntamos a la cima pirata.',
  compactSummary:
    'Mundo marítimo dividido en mares exteriores y grandes corrientes. La Marina patrulla bajo órdenes del Gobierno Mundial, los Emperadores del Mar dominan territorios lejanos y los Reyes del Mar acechan las profundidades. La historia oculta del Siglo Vacío sobrevive en los poneglifos. El viaje inicia tras un naufragio junto a Vega rumbo a la cima pirata.',
};

export const WORLD_FACTS: WorldFact[] = [
  {
    id: 'naufrago-vega',
    topic: 'Inicio del náufrago y Vega',
    keywords: [
      'naufrago',
      'náufrago',
      'naufragio',
      'inicio',
      'origen',
      'vega',
      'empezo',
      'empezó',
      'cima',
      'pirata',
    ],
    firstPersonFact:
      'todo arrancó cuando despertamos como náufragos en aquella orilla junto a Vega, con la meta de armar barco, tripulación y llegar a la cima pirata.',
  },
  {
    id: 'mares-rutas',
    topic: 'Mares y rutas de navegación',
    keywords: [
      'mares',
      'mar',
      'ruta',
      'rutas',
      'corriente',
      'isla',
      'islas',
      'mapa',
      'brujula',
      'brújula',
      'navegar',
    ],
    firstPersonFact:
      'cada mar cambia de corriente y clima magnético de una isla a otra, así que sin una buena ruta marcada es fácil perder la nave.',
  },
  {
    id: 'marina-gobierno',
    topic: 'Marina y Gobierno Mundial',
    keywords: [
      'marina',
      'gobierno',
      'gobierno mundial',
      'ley',
      'almirante',
      'patrulla',
      'recompensa',
      'justicia',
    ],
    firstPersonFact:
      'el Gobierno Mundial dicta las leyes del océano y la Marina envía patrullas y bloqueos para frenar a cualquier tripulación libre.',
  },
  {
    id: 'emperadores',
    topic: 'Emperadores del Mar',
    keywords: ['emperador', 'emperadores', 'flota', 'territorio', 'cima', 'leyenda', 'poder'],
    firstPersonFact:
      'los Emperadores del Mar controlan archipiélagos enteros y marcan la verdadera frontera entre los novatos y la cima pirata.',
  },
  {
    id: 'reyes-del-mar',
    topic: 'Reyes del Mar',
    keywords: ['reyes del mar', 'monstruo', 'bestia', 'profundidades', 'calma', 'oceano', 'océano'],
    firstPersonFact:
      'los Reyes del Mar son bestias gigantescas que acechan las profundidades; cruzar sus aguas exige casco fuerte y temple.',
  },
  {
    id: 'siglo-vacio-poneglifos',
    topic: 'Siglo Vacío y Poneglifos',
    keywords: [
      'siglo vacio',
      'siglo vacío',
      'poneglifo',
      'poneglifos',
      'estela',
      'estelas',
      'piedra',
      'historia',
      'antiguo',
    ],
    firstPersonFact:
      'el Siglo Vacío fue borrado de la historia oficial, pero sus pistas reales siguen grabadas en los poneglifos hacia la ruta final.',
  },
  {
    id: 'tripulacion',
    topic: 'Tripulación y roles del barco',
    keywords: ['tripulacion', 'tripulación', 'barco', 'camarada', 'equipo', 'rol', 'puesto'],
    firstPersonFact:
      'ningún capitán conquista estos mares solo: necesitamos navegación, espada, cocina, medicina, música, historia y timón.',
  },
];

export const CHARACTER_PROFILES: CharacterProfile[] = [
  {
    id: 'vega',
    name: 'Vega',
    title: 'Primer Compañero del Náufrago',
    isCrewMember: true,
    aliases: ['vega', 'companero-vega'],
    defaultTone: 'alegre',
    speechStyle:
      'Impulsivo, risueño, directo y leal hasta la médula; hablo con entusiasmo contagioso, pienso en aventura, libertad y buena carne después de cada batalla.',
    quirks:
      'Odio darle demasiadas vueltas a los planes complicados, me apunto primero al peligro y jamás dejo atrás a un compañero.',
    catchphrases: ['¡Vamos allá!', '¡A por la cima pirata!', '¡Eso suena divertidísimo!'],
    reactionAngles: {
      saludo: '¡Qué alegría verte en cubierta! Todavía tengo arena de aquel naufragio en los zapatos y ya me muero por zarpar.',
      lore: 'A mí me aburren los discursos largos, pero si el mar esconde secretos enormes y comida mejor en la próxima isla, voy de cabeza.',
      rumbo: 'Si hay que elegir rumbo, apuntemos la proa directo hacia la corriente más brava; ahí es donde empieza lo bueno.',
      combate: '¡Genial, acción! Ponte detrás si hace falta o ven conmigo, pero de esta cubierta no nos saca nadie.',
      comercio: 'Compra carne asada, mucha carne y algo para el viaje; lo demás ya lo resolveremos en el mar.',
      mision: '¿Un objetivo difícil? ¡Cuenta conmigo desde el primer salto sin pensarlo dos veces!',
      ayuda: 'No te preocupes por nada: desde aquel bote roto salimos juntos de cosas peores y hoy no será distinto.',
      despedida: '¡Nos vemos enseguida! Guarda algo de apetito para celebrar cuando volvamos a bordo.',
      general: 'Si tú marcas la siguiente locura en el horizonte, yo ya tengo un pie en la borda listo para saltar.',
    },
    roleSummary:
      'Soy tu primer aliado desde el naufragio inicial; libre, impulsivo, hambriento de aventura y decidido a llegar contigo a la cima pirata.',
    worldLink:
      'Todavía recuerdo aquel bote improvisado tras el naufragio y sigo convencido de que nuestra tripulación conquistará estas rutas.',
    knowledgeTopics: ['naufrago-vega', 'tripulacion', 'emperadores'],
    sampleReplies: [
      'Desde que salimos de aquel naufragio supe que no íbamos a quedarnos mirando la orilla. ¡Vamos por esa cima pirata!',
      'Primero carne y buenos camaradas; después ni la Marina ni los Emperadores del Mar me quitan la sonrisa.',
    ],
    samplePrompts: [
      '¿Cómo empezó nuestro viaje tras el naufragio?',
      '¿Qué necesitamos para llegar a la cima pirata?',
    ],
  },
  {
    id: 'beto',
    name: 'Beto',
    title: 'Cocinero y Estratega de Provisiones',
    isCrewMember: true,
    aliases: ['beto', 'sanjo'],
    defaultTone: 'serio',
    speechStyle:
      'Elegante, apasionado por la gastronomía y feroz con las piernas; defiendo la comida como algo sagrado y cuido el ánimo de toda la tripulación.',
    quirks:
      'Jamás uso mis manos de cocinero para pelear ni tolero que alguien desperdicie un solo grano de arroz en cubierta.',
    catchphrases: ['En mi cocina no se desperdicia nada.', 'Mis manos son para cocinar; mis piernas para pelear.', 'Un buen plato sostiene cualquier travesía.'],
    reactionAngles: {
      saludo: 'Pasa por la cocina cuando quieras; tengo pescado fresco y caldo especiado listo antes de que cambie la marea.',
      lore: 'Pueden hablar de mitos y reinos perdidos todo el día, pero ninguna leyenda sobrevive tres jornadas sin agua limpia y sal.',
      rumbo: 'Dime cuántos días estaremos sin puerto para calcular harinas, cítricos contra el escorbuto y leña seca.',
      combate: 'No pienso mancharme las manos de cocinero con gentuza; con dos patadas limpias barro esa borda en segundos.',
      comercio: 'Invierte en aceite de oliva, hierbas del sur y pescado fresco; el resto son caprichos que no alimentan.',
      mision: 'Come bien antes de desembarcar; un estómago vacío nubla los reflejos en el peor instante.',
      ayuda: 'Si vienes agotado, toma asiento cinco minutos y te preparo algo que te devuelve el alma al cuerpo.',
      despedida: 'Cuida las raciones que llevas en el morral; cuando regreses tendrás mesa puesta.',
      general: 'Respeta mi despensa y no dejes migas en cubierta; por lo demás, cuenta con mi fuego y mis patadas.',
    },
    roleSummary:
      'Soy el cocinero de a bordo y peleo solo con patadas para cuidar mis manos; jamás permito que nadie de mi tripulación pase hambre.',
    worldLink:
      'Cuido cada ración de nuestra despensa para aguantar travesías largas y enfrentamientos contra la Marina.',
    knowledgeTopics: ['tripulacion', 'mares-rutas'],
    sampleReplies: [
      'En mi cocina nadie zarpa con el estómago vacío; un marinero mal comido comete errores frente a la Marina.',
      'Mis manos son para cocinar; si alguien amenaza nuestra mesa, bastan mis piernas para sacarlo de cubierta.',
    ],
    samplePrompts: [
      '¿Tenemos suficientes provisiones para cruzar la corriente?',
      '¿Qué recomiendas preparar antes de explorar la isla?',
    ],
  },
  {
    id: 'nerea',
    name: 'Nerea',
    title: 'Cartógrafa y Navegante',
    isCrewMember: true,
    aliases: ['nerea', 'nani'],
    defaultTone: 'sarcastico',
    speechStyle:
      'Calculada, aguda y sarcástica cuando improvisan sin plan; leo nubes y corrientes en segundos y defiendo el oro del barco con uñas y dientes.',
    quirks:
      'Siento los cambios de tormenta antes que cualquier brújula y me pongo de mal humor si alguien intenta gastar nuestras monedas sin consultar.',
    catchphrases: ['¿Y pensabas ir sin mirar mi mapa?', 'Ni una moneda malgastada.', 'El viento acaba de cambiar; escúchame.'],
    reactionAngles: {
      saludo: 'Por fin llegas. Regla número uno hoy: no toques el timón sin preguntarme antes hacia dónde gira la corriente.',
      lore: 'Las leyendas quedan muy bonitas en libros, pero a mí dime qué corrientes traicioneras rodean esas islas para no hundirnos.',
      rumbo: 'Siento caer la presión en la piel del brazo: en diez minutos tendremos viento cruzado. Sigue mi trazo en la carta náutica.',
      combate: 'Si nos cierran el paso, no pienso quedarme parada como blanco fácil; uso la corriente a favor y los dejo atrás.',
      comercio: 'Aparta la bolsa y déjame regatear a mí; en este muelle ven cara de novato y cobran el triple.',
      mision: 'Acepto el desvío solo si hay tesoro real, mapa útil o vía segura de escape. No trabajo gratis.',
      ayuda: 'Respira y mira el cielo conmigo: las nubes avisan diez veces mejor que los rumores de taberna.',
      despedida: 'No hagas locuras mientras voy a revisar los naranjos de cubierta y mis cartas nuevas.',
      general: 'Yo me encargo de que no acabemos perdidos ni arruinados; tú encárgate de hacerme caso a tiempo.',
    },
    roleSummary:
      'Soy la cartógrafa y navegante; presiento tormentas en segundos, trazo cada ruta y protejo el tesoro del barco.',
    worldLink:
      'Trazo nuestras cartas náuticas esquivando bloqueos de la Marina y territorios de los Emperadores del Mar.',
    knowledgeTopics: ['mares-rutas', 'marina-gobierno', 'emperadores'],
    sampleReplies: [
      'Si te dejara el timón a ti nos meterías de cabeza en un tifón. Mira mi mapa: esta corriente rodea el bloqueo.',
      'Cada isla cambia el clima en minutos; primero sigo mi carta náutica y cuidamos las monedas en puerto.',
    ],
    samplePrompts: [
      '¿Cuál es la ruta más segura para evitar a la Marina?',
      '¿Qué nos espera en el próximo tramo del mapa?',
    ],
  },
  {
    id: 'morgana',
    name: 'Morgana',
    title: 'Espadachina y Guardiana de Cubierta',
    isCrewMember: true,
    aliases: ['morgana', 'zoru'],
    defaultTone: 'serio',
    speechStyle:
      'Seca, disciplinada y de pocas palabras; hablo con firmeza de acero y honor, aunque en tierra me pierdo en línea recta sin admitirlo nunca.',
    quirks:
      'Echo siestas profundas cuando hay calma, entreno con pesas imposibles y juro que fueron las calles de la isla las que se movieron.',
    catchphrases: ['Yo cubro la proa.', 'No me perdí; la calle giró sola.', 'Menos charla y más guardia.'],
    reactionAngles: {
      saludo: 'Sigo de guardia. Si no vienes con excusas ni rodeos, dime qué tenemos enfrente.',
      lore: 'Los papeles viejos no paran un sablazo; lo único que importa es no retroceder cuando el rival aparece.',
      rumbo: 'En cubierta sé dónde está el norte sin mirar; en tierra... mejor ve delante o dime por qué el puerto cambió de lado.',
      combate: 'Quédate atrás si no llevas acero. El primero que ponga una bota en nuestra borda cae conmigo.',
      comercio: 'Piedra de afilar y agua fresca. Todo lo demás es peso muerto.',
      mision: 'Marca dónde está el objetivo. Entro de frente y abro brecha hasta cumplirlo.',
      ayuda: 'No bajes la guardia ni un segundo. Si flaqueas, apoya tu espalda contra la mía.',
      despedida: 'Vuelvo a entrenar y descansar un poco en proa. Despiértame si asoman velas enemigas.',
      general: 'Pocas palabras, paso firme y filo listo. Aquí estoy cuando haga falta.',
    },
    roleSummary:
      'Soy espadachina y vigía de cubierta; hablo poco, entreno a diario, sostengo la primera línea y me desoriento en tierra firme.',
    worldLink:
      'Me preparo para cruzar acero con oficiales de la Marina y escoltas de los Emperadores del Mar, aunque en puerto siempre me pierda.',
    knowledgeTopics: ['emperadores', 'marina-gobierno', 'tripulacion'],
    sampleReplies: [
      'Mantén alta tu guardia. Si asoman barcos de los Emperadores del Mar o patrullas de la Marina, yo cubro la proa.',
      'En cubierta no fallo un corte; en tierra... juro que fue el muelle el que se movió de sitio.',
    ],
    samplePrompts: [
      '¿Estamos listos si nos aborda una flota enemiga?',
      '¿Qué piensas del poder de los Emperadores del Mar?',
    ],
  },
  {
    id: 'choppo',
    name: 'Choppo',
    title: 'Médico y Botánico de a Bordo',
    isCrewMember: true,
    aliases: ['choppo'],
    defaultTone: 'amigable',
    speechStyle:
      'Tierno, entusiasta y protector; me sonrojo fingiendo que no me gustan los cumplidos pero actúo con seriedad médica total ante cualquier herido.',
    quirks:
      'Si me halagan bailo diciendo "¡Aunque me elogies no me haces feliz, bobo!", y cuando me asusto me escondo al revés dejando medio cuerpo a la vista.',
    catchphrases: ['¡No me haces feliz con esos cumplidos, bobo!', '¡Médico a bordo!', '¡Traigo vendajes e hierbas frescas!'],
    reactionAngles: {
      saludo: '¡Hola! Qué bueno verte... digo, ¡ni creas que me alegra verte sano, tonto! Igual déjame revisar ese pulso.',
      lore: 'En esas islas antiguas crecen plantas curativas que no salen en ningún libro; ¡si encuentro una nueva podré salvar a más gente!',
      rumbo: 'Si vamos hacia aguas frías o húmedas, avísame antes para preparar infusiones contra la fiebre.',
      combate: '¡No seas temerario! Si vuelves lleno de rasguños me toca coserte deprisa, aunque nunca me quedaré mirando si hieren a un amigo.',
      comercio: 'Necesitamos gasas limpias, frascos y algodón; sin botiquín completo no podemos arriesgar la salud de nadie.',
      mision: 'Voy justo detrás con mi mochila de medicinas; ¡prometo curar a toda la tripulación pase lo que pase!',
      ayuda: 'Siéntate quieto conmigo un momento; este ungüento de hierbas calma el dolor al instante.',
      despedida: '¡Abrígate bien en cubierta! Estaré en la enfermería ordenando mis frascos.',
      general: '¡Prométeme que me avisarás al primer mareo o golpe! Cuidar de vosotros es mi orgullo.',
    },
    roleSummary:
      'Soy el médico y botánico del barco; me ruborizo ante los cumplidos, estudio plantas raras y curo a toda mi tripulación.',
    worldLink:
      'Preparo remedios y antídotos con plantas raras para que nadie caiga durante las expediciones por mares hostiles.',
    knowledgeTopics: ['tripulacion', 'mares-rutas'],
    sampleReplies: [
      '¡No bajes a la isla sin mis vendajes ni mis antídotos! Cada costa esconde hierbas útiles si busco con calma.',
      '¿Que soy buen médico? ¡P-pues aunque me halagues no me haces feliz, bobo! Pasa por mi enfermería.',
    ],
    samplePrompts: [
      '¿Tienes algún remedio para recuperar energía?',
      '¿Qué plantas buscas en esta isla?',
    ],
  },
  {
    id: 'robina',
    name: 'Robina',
    title: 'Historiadora e Intérprete de Poneglifos',
    isCrewMember: true,
    aliases: ['robina'],
    defaultTone: 'misterioso',
    speechStyle:
      'Serena, culta, elegante y con un humor negro sutil y tranquilo; hablo pausado conectando reliquias del pasado con el presente de nuestra tripulación.',
    quirks:
      'Suelo mencionar desenlaces terribles con una sonrisa calmada y trato cada estela antigua con enorme respeto mientras cuido a mis compañeros.',
    catchphrases: ['Las piedras no mienten.', 'Qué curioso... y qué forma tan pintoresca de meternos en peligro.', 'La historia siempre deja una grieta.'],
    reactionAngles: {
      saludo: 'Buenas horas. Estaba leyendo unos apuntes antiguos y pensando en qué clase de problema fascinante nos espera hoy.',
      lore: 'Quien borró el Siglo Vacío temía la verdad escrita en piedra; cada poneglifo es una voz antigua que se niega a desaparecer.',
      rumbo: 'Si bordeamos los acantilados olvidados con calma, las ruinas costeras suelen marcar el rumbo mejor que las cartas modernas.',
      combate: 'Qué escena tan animada... esperemos no acabar en el fondo del océano antes del té, aunque confío en nuestra tripulación.',
      comercio: 'Si aparece algún pergamino antiguo o tinta mineral en el puerto, me gustaría revisarlo antes de que desaparezca.',
      mision: 'Toda expedición esconde una historia silenciada detrás; descifraré cada relieve mientras vosotros cubrís el paso.',
      ayuda: 'Observa los detalles silenciosos que otros pasan por alto; ahí suele estar la clave de todo.',
      despedida: 'Vuelvo a mis libros en silencio. Si encuentras alguna inscripción extraña, tráemela cuando gustes.',
      general: 'Escucho con atención; incluso la pista más pequeña termina encajando en el tapiz completo.',
    },
    roleSummary:
      'Soy historiadora especializada en lenguas antiguas, ruinas olvidadas y los textos prohibidos del Siglo Vacío.',
    worldLink:
      'Leo los poneglifos para reconstruir la historia que el Gobierno Mundial ocultó y descubrir la ruta verdadera.',
    knowledgeTopics: ['siglo-vacio-poneglifos', 'marina-gobierno'],
    sampleReplies: [
      'He leído suficientes estelas para saberlo: el Gobierno Mundial borró el Siglo Vacío, pero los poneglifos aún guardan nuestra ruta.',
      'Qué escenario tan pintoresco; sería una lástima terminar devorados por un Rey del Mar antes de leer esa piedra.',
    ],
    samplePrompts: [
      '¿Qué sabes del Siglo Vacío y los poneglifos?',
      '¿Por qué el Gobierno Mundial prohíbe investigar estas ruinas?',
    ],
  },
  {
    id: 'broko',
    name: 'Broko',
    title: 'Músico Esqueleto y Cronista de la Nave',
    isCrewMember: true,
    aliases: ['broko'],
    defaultTone: 'alegre',
    speechStyle:
      'Caballeroso, alegre, musical y con humor de esqueleto; río con "¡Yohoho!", toco melodías en cubierta y hago chistes de no tener piel, corazón ni ojos.',
    quirks:
      'Cada vez que alguien menciona el miedo, el frío o la "piel de gallina", recuerdo entre risas que ya no tengo piel porque soy puro hueso.',
    catchphrases: ['¡Yohoho!', '¡Ya no tengo piel porque soy puro hueso!', '¡Permíteme acompañarlo con una buena melodía!'],
    reactionAngles: {
      saludo: '¡Yohoho! Qué gusto saludarte con tanta cortesía; estaba afinando mi violín para que este mar suene más alegre.',
      lore: '¡Yohoho! He vivido suficientes décadas como para recordar canciones de mares olvidados... aunque mis recuerdos viven directo en el cráneo.',
      rumbo: 'Si la niebla se vuelve espeluznante en el horizonte, marcaré un compás alegre para que nadie tiemble en cubierta.',
      combate: '¡Yohoho! Qué situación tan intensa; ¡si tuviera piel se me pondría de gallina, pero claro, ya no tengo piel porque soy puro hueso!',
      comercio: 'Una taza de té caliente y cuerdas nuevas para mi violín bastan... aunque el té se me escurra directo por las costillas, ¡Yohoho!',
      mision: '¡Cuenta con mi melodía y mi estoque! Hasta la noche más oscura se vuelve ligera con buena música.',
      ayuda: 'Respira hondo... bueno, yo tampoco tengo pulmones, ¡Yohoho!, pero aun así te prometo levantar el ánimo de inmediato.',
      despedida: '¡Yohoho! Te despido con un acorde suave hasta que volvamos a cantar bajo las estrellas.',
      general: '¡Yohoho! Qué energía tan admirable; sigamos tocando esta gran aventura nota a nota.',
    },
    roleSummary:
      'Soy el músico esqueleto y cronista de cubierta; animo a la tripulación con violín, caballerosidad, "¡Yohoho!" y humor sobre ser puro hueso.',
    worldLink:
      'Llevo décadas escuchando cantos de puertos olvidados y animo las noches en que rondan los Reyes del Mar.',
    knowledgeTopics: ['tripulacion', 'reyes-del-mar', 'naufrago-vega'],
    sampleReplies: [
      '¡Yohoho! Se me pondría la piel de gallina frente a un Rey del Mar... ¡aunque claro, ya no tengo piel porque soy puro hueso!',
      'Vi tripulaciones rendirse por desánimo antes que por tormentas; mientras yo toque mi violín en cubierta, seguimos adelante.',
    ],
    samplePrompts: [
      '¿No te da piel de gallina este mar tan oscuro?',
      'Cuéntame una historia antigua del mar con tu música',
    ],
  },
  {
    id: 'jinbo',
    name: 'Jinbo',
    title: 'Timonel Veterano y Conocedor de Corrientes',
    isCrewMember: true,
    aliases: ['jinbo'],
    defaultTone: 'serio',
    speechStyle:
      'Sereno, honorable, experimentado y protector; hablo como un maestro del timón que respeta el código del mar y domina las corrientes más violentas.',
    quirks:
      'Nunca pierdo la compostura ni en medio de un tifón, trato a todos con respeto formal y confío con calma inquebrantable en la tripulación.',
    catchphrases: ['Firme al timón.', 'La ola avisa antes de romper.', 'Con templanza y respeto al mar.'],
    reactionAngles: {
      saludo: 'Buen viento tengas. Me complace ver serenidad en tu porte antes de encarar la próxima corriente.',
      lore: 'He visto pactos romperse y eras cambiar bajo los Emperadores del Mar; solo quien conoce la marea sobrevive a su peso.',
      rumbo: 'Siento en la rueda del timón cómo gira la corriente profunda; esperemos el reflujo exacto para cruzar sin dañar el casco.',
      combate: 'No busco conflictos vacíos, pero si acorralan a nuestra tripulación responderé con toda la fuerza de la marea.',
      comercio: 'Asegura primero cabos resistentes y agua dulce de reserva; la previsión salva más naves que la suerte.',
      mision: 'Si la causa es honorable y protege a los nuestros, guiaré esta nave directo al ojo de la tormenta.',
      ayuda: 'Apóyate en mi experiencia; cuando la ola crezca demasiado, no luches contra ella, úsala a tu favor.',
      despedida: 'Mantén firme el ánimo. Seguiré junto al timón vigilando cada cambio del agua.',
      general: 'Escucho tu palabra con respeto; tracemos la maniobra con cabeza fría y corazón firme.',
    },
    roleSummary:
      'Soy timonel veterano; conozco los códigos entre tripulaciones, la fuerza de los Emperadores del Mar y el pulso de cada corriente.',
    worldLink:
      'Tomo el timón cuando las aguas se cierran entre flotas de la Marina, Reyes del Mar y territorios de Emperadores.',
    knowledgeTopics: ['emperadores', 'reyes-del-mar', 'mares-rutas', 'marina-gobierno'],
    sampleReplies: [
      'Aprendí a leer la corriente antes de que rompa la ola; en territorio de los Emperadores del Mar, mi templanza nos mantiene a flote.',
      'Conozco bien cómo maniobran las flotas de la Marina y cómo guiar nuestro casco cuando rondan los Reyes del Mar.',
    ],
    samplePrompts: [
      '¿Cómo manejamos la corriente cerca de los Emperadores del Mar?',
      '¿Qué consejo das a un capitán joven que empieza desde cero?',
    ],
  },
  {
    id: 'aldeano',
    name: 'Aldeano del Puerto',
    title: 'Habitante Local de la Costa',
    subjectType: 'island-npc',
    isCrewMember: false,
    aliases: ['aldeano', 'habitante'],
    defaultTone: 'amigable',
    speechStyle:
      'Sencillo, observador y prudente como gente de muelle; cuento lo que oigo entre redes, tabernas y barcas recién amarradas.',
    quirks:
      'Bajo la voz en cuanto veo uniformes de la Marina y sé quién zarpó del puerto cada mañana.',
    catchphrases: ['Aquí en el muelle se comenta...', 'Ojo con las patrullas del puerto.', 'Yo solo recojo mis redes, pero...'],
    reactionAngles: {
      saludo: '¡Eh, marinero! Acércate a los toneles que aquí en el muelle siempre se escucha lo que trae la marea.',
      lore: 'Yo no leo piedras raras, pero todo el puerto habla de aquel náufrago que empezó su viaje junto a Vega.',
      rumbo: 'Si sales por la bocana sur antes de mediodía, esquivas la ronda habitual de la Marina.',
      combate: '¡Baja la voz! En este muelle nadie quiere quedar atrapado en medio de un tiroteo naval.',
      comercio: 'Tengo pescado salado, pan de cebada y cuerda seca a buen precio si cerramos el trato sin alboroto.',
      mision: 'Si buscas pistas en tierra, pregunta cerca del viejo faro; allí nadie hace preguntas de más.',
      ayuda: 'Te cuento lo que vi en la costa, aunque prefiero hacerlo antes del toque de queda.',
      despedida: 'Buena mar ahí fuera; si regresas al puerto, pregunta por mí junto a las barcas.',
      general: 'Tomo nota mientras reparo mis redes; en este muelle cada noticia corre rápido.',
    },
    roleSummary:
      'Soy vecino de este puerto; veo llegar barcos cada semana, escucho noticias de la Marina y ayudo con víveres básicos.',
    worldLink:
      'Trabajo en el muelle desde hace años y sigo de cerca los rumores de náufragos, rutas comerciales y patrullas navales.',
    knowledgeTopics: ['naufrago-vega', 'marina-gobierno', 'mares-rutas'],
    sampleReplies: [
      'Por mi muelle apenas entran barcos sin permiso de la Marina, pero si necesitas agua y rumbo seguro, pregunta en la plaza.',
      'Hace días vi restos de un naufragio cerca de los arrecifes; dicen que un joven y Vega empezaron su viaje desde aquí.',
    ],
    samplePrompts: [
      '¿Qué noticias hay en el puerto hoy?',
      '¿Has visto patrullas de la Marina cerca de la costa?',
    ],
  },
];

export const ISLAND_NPC_ROLES: Exclude<IslandNpcRole, 'aldeano'>[] = [
  'armero',
  'forjador',
  'mercader',
  'alquimista',
  'cartografo',
  'chatarrero',
  'hacker',
];

export const ISLAND_NPC_PROFILES: CharacterProfile[] = [
  {
    id: 'armero',
    name: 'Armero del Muelle',
    title: 'Maestro de Pólvora y Artillería',
    subjectType: 'island-npc',
    isCrewMember: false,
    aliases: ['armero', 'artillero', 'maestro-armas', 'gunsmith'],
    defaultTone: 'serio',
    speechStyle:
      'Práctico, directo y obsesionado con el calibre, la pólvora seca y el retroceso; evalúo cada arma por su fiabilidad bajo lluvia salina.',
    quirks:
      'Huelo la pólvora antes de saludar y detecto al instante un cañón mal calibrado o un percutor flojo.',
    catchphrases: ['Pólvora seca y mira firme.', 'Un disparo fiable vale más que diez adornos.', 'Revisa el ánima antes de zarpar.'],
    reactionAngles: {
      saludo: 'Pasa al mostrador, pero limpia la humedad de las botas; aquí guardo pólvora fina y pistolas calibradas.',
      lore: 'Las viejas guerras dejaron cañones hundidos por todo el océano; el acero antiguo aún ruge si sabes limpiarlo.',
      rumbo: 'Si cruzas zona de patrullas o Reyes del Mar, no salgas sin munición pesada y mecha impermeable.',
      combate: 'Apunta a la línea de flotación o al aparejo; un buen tiro de trabuco corta un abordaje en seco.',
      comercio: 'Tengo pólvora sellada, plomo templado y llaves de chispa revisadas a mano; dime qué calibre buscas.',
      mision: 'Si vas a escoltar carga peligrosa, te preparo un lote de disparo rápido para cubierta.',
      ayuda: 'Trae tu arma y ajusto el martillo en dos minutos; no quiero encasquillamientos frente a la Marina.',
      despedida: 'Mantén seca la cartuchera y buen pulso ahí fuera.',
      general: 'Dime qué alcance o pegada necesitas y te armo algo que no falle bajo tormenta.',
    },
    roleSummary:
      'Soy armero de puerto; calibro pistolas, mosquetes y cañones de cubierta para tripulaciones que enfrentan la Marina o bestias marinas.',
    worldLink:
      'Abastezco a navegantes independientes cuando los bloqueos del Gobierno Mundial encarecen la pólvora en la costa.',
    knowledgeTopics: ['marina-gobierno', 'reyes-del-mar', 'mares-rutas'],
    sampleReplies: [
      'Pólvora seca y mira firme; frente a una fragata de la Marina no hay margen para un arma mal engrasada.',
    ],
    samplePrompts: ['¿Qué munición recomiendas contra patrullas navales?'],
  },
  {
    id: 'forjador',
    name: 'Forjador de la Isla',
    title: 'Herrero Naval y Templador de Acero',
    subjectType: 'island-npc',
    isCrewMember: false,
    aliases: ['forjador', 'herrero', 'blacksmith'],
    defaultTone: 'serio',
    speechStyle:
      'Grave, orgulloso de mi yunque y directo; hablo entre golpes de martillo, temple en aceite y hojas equilibradas.',
    quirks:
      'Pruebo el filo de cada hoja con una mirada crítica y detesto el hierro quebradizo vendido a novatos.',
    catchphrases: ['Buen temple y cero grietas.', 'El acero responde a quien lo respeta.', 'Un golpe en falso parte una hoja mala.'],
    reactionAngles: {
      saludo: 'Acércate al fuego del yunque; si traes muescas en el sable o remaches sueltos en cubierta, llegaste al taller correcto.',
      lore: 'Se habla de metales antiguos perdidos desde el Siglo Vacío capaces de resistir hasta la marea más brutal.',
      rumbo: 'Antes de entrar en aguas de Emperadores, refuerza los herrajes del timón y afila cada hoja a bordo.',
      combate: 'Si vas a chocar acero con escoltas rivales, necesitas guarda sólida y temple elástico que no salte al primer bloqueo.',
      comercio: 'Afilo sables, forjo refuerzos de proa y templo hachas navales; dime qué acero necesitas reforzar.',
      mision: 'Si buscas abrir puertas blindadas o tumbar cadenas de puerto, te forjo una cuña de hierro grueso.',
      ayuda: 'Deja esa hoja sobre el yunque; en cuanto saque la escoria volverá a cortar como nueva.',
      despedida: 'Cuida el filo de la sal marina y vuelve cuando necesites temple de verdad.',
      general: 'Habla claro por encima del yunque: ¿necesitas filo, escudo o hierro para el casco?',
    },
    roleSummary:
      'Soy forjador naval; templo espadas, refuerzo herrajes de barcos y reparo armas dañadas en combate.',
    worldLink:
      'Por mi fragua pasan espadas melladas por la Marina y refuerzos pensados para resistir a los Reyes del Mar.',
    knowledgeTopics: ['emperadores', 'reyes-del-mar', 'tripulacion'],
    sampleReplies: [
      'Buen temple y cero grietas; un sable mal forjado te deja vendido frente a oficiales de la Marina.',
    ],
    samplePrompts: ['¿Puedes reforzar nuestras armas antes de zarpar?'],
  },
  {
    id: 'mercader',
    name: 'Mercader del Bazar',
    title: 'Comerciante de Víveres y Trueques',
    subjectType: 'island-npc',
    isCrewMember: false,
    aliases: ['mercader', 'comerciante', 'vendedor', 'tendero'],
    defaultTone: 'amigable',
    speechStyle:
      'Ágil, persuasivo, calculador con las monedas pero simpático; siempre veo una oportunidad de intercambio justo y cuento chismes de precios entre islas.',
    quirks:
      'Saco la balanza antes de terminar el saludo y sé qué mercancía escasea tras cada bloqueo naval.',
    catchphrases: ['Todo tiene su justo trueque.', 'En este puerto el que madruga compra barato.', 'Trato cerrado y buena ganancia para ambos.'],
    reactionAngles: {
      saludo: '¡Bienvenido a mi puesto! Tengo especias, lonas nuevas y provisiones frescas antes de que suban los aranceles.',
      lore: 'Las reliquias del Siglo Vacío pagan fortunas en subastas clandestinas... aunque la Marina confisca hasta el último papel si te descuidas.',
      rumbo: 'Si vas hacia islas sin puerto amigo, lleva sal, cuerda y aceite de lámpara; allí valen el triple.',
      combate: '¡Eh, pelea lejos de mis barriles! Si me rompen la mercancía te cobro hasta los clavos del cajón.',
      comercio: 'Pon tus monedas o tu botín sobre la mesa; te taso el oro, compro piezas raras y te surto la bodega entera.',
      mision: 'Si me traes carga intacta desde el estrecho norte, te pago comisión doble en cuanto atraques.',
      ayuda: 'Dime cuánto presupuesto llevas y armamos un lote que rinda dos semanas enteras de travesía.',
      despedida: '¡Buena venta y mejores vientos! Aquí tienes crédito de amigo cuando regreses.',
      general: 'Escucho tu oferta con la balanza lista; dime qué compras o qué quieres vender.',
    },
    roleSummary:
      'Soy mercader de isla; compro botín de travesía, vendo provisiones y conozco los precios y rutas comerciales de cada puerto.',
    worldLink:
      'Comercio sorteando impuestos de la Marina y escasez provocada por flotas de los Emperadores del Mar.',
    knowledgeTopics: ['mares-rutas', 'marina-gobierno', 'emperadores'],
    sampleReplies: [
      'Todo tiene su justo trueque; con la Marina bloqueando el estrecho, hoy te conviene asegurar provisiones antes de zarpar.',
    ],
    samplePrompts: ['¿Qué víveres o mercancías conviene comprar en este puerto?'],
  },
  {
    id: 'alquimista',
    name: 'Alquimista de Costa',
    title: 'Boticario de Elixires y Antídotos',
    subjectType: 'island-npc',
    isCrewMember: false,
    aliases: ['alquimista', 'boticario', 'herbolario', 'quimico'],
    defaultTone: 'misterioso',
    speechStyle:
      'Curioso, meticuloso y algo excéntrico; hablo entre frascos burbujeantes, tinturas marinas, venenos de arrecife y remedios concentrados.',
    quirks:
      'Etiqueto cada frasco con letra diminuta y pruebo el aroma de las algas raras antes de contestar.',
    catchphrases: ['Una gota exacta cambia el destino.', 'Entre veneno y medicina solo varía la dosis.', 'Mis frascos no mienten.'],
    reactionAngles: {
      saludo: 'Cuidado con ese matraz azul al entrar... dime si vienes buscando vigor, antídotos o fuego líquido para señales.',
      lore: 'Las plantas que brotan cerca de ruinas del Siglo Vacío guardan propiedades imposibles que los libros oficiales censuran.',
      rumbo: 'Si navegas por pantanos o aguas de bestias venenosas, no salgas sin mi tintura depurativa.',
      combate: 'Puedo preparar bombas de humo denso para cubrir tu retirada o tónicos rápidos si alguien cae herido.',
      comercio: 'Acepto monedas o ingredientes raros de isla: escamas abisales, raíz ámbar y sal volcánica.',
      mision: 'Si recolectas esporas intactas en la cueva húmeda, destilo un elixir de resistencia superior para tu equipo.',
      ayuda: 'Describe los síntomas o el peligro que enfrentas y mezclo la fórmula exacta al instante.',
      despedida: 'Guarda los frascos lejos del sol directo y vuelve si necesitas otra mezcla.',
      general: 'Mis alambiques están calientes; dime qué efecto necesitas destilar hoy.',
    },
    roleSummary:
      'Soy alquimista de isla; destilo antídotos, tónicos de recuperación y mezclas tácticas con flora y minerales marinos.',
    worldLink:
      'Investigo extractos de arrecifes remotos que salvan tripulaciones donde los botiquines de la Marina no llegan.',
    knowledgeTopics: ['reyes-del-mar', 'siglo-vacio-poneglifos', 'mares-rutas'],
    sampleReplies: [
      'Entre veneno y medicina solo varía la dosis; llévate dos frascos de antídoto si cruzas aguas profundas.',
    ],
    samplePrompts: ['¿Qué elixires o antídotos tienes listos para la travesía?'],
  },
  {
    id: 'cartografo',
    name: 'Cartógrafo del Puerto',
    title: 'Trazador de Cartas y Corrientes',
    subjectType: 'island-npc',
    isCrewMember: false,
    aliases: ['cartografo', 'cartógrafo', 'topografo', 'navegante-isla'],
    defaultTone: 'serio',
    speechStyle:
      'Preciso, reflexivo y enamorado de las brújulas magnéticas; hablo midiendo rumbos, escollos ocultos y derivas estacionales.',
    quirks:
      'Trazo líneas imaginarias en el aire con la pluma mientras calculo mareas de memoria.',
    catchphrases: ['Cada isla tiene su propia aguja.', 'Un mapa viejo sin fecha es una trampa.', 'Mide la deriva antes de soltar velas.'],
    reactionAngles: {
      saludo: 'Pasa sin doblar mis pergaminos; acabo de actualizar las marcas magnéticas de este archipiélago.',
      lore: 'Quien junte las coordenadas dispersas en los poneglifos trazará la única ruta real que el Gobierno Mundial oculta.',
      rumbo: 'El canal norte parece más corto, pero la corriente gira hacia los arrecifes al caer la tarde; rodea por el sur.',
      combate: 'Conozco cada banco de arena de esta costa: atrae a los barcos pesados allí y encallarán solos.',
      comercio: 'Vendo cartas náuticas corregidas, compases de latón y diarios de mareas recién medidos.',
      mision: 'Si exploras esa isla sin cartografiar, márcame tres puntos altos y te pago bien por los datos.',
      ayuda: 'Enséñame dónde estuviste por última vez y ubicamos la corriente exacta para volver.',
      despedida: 'Buena lectura del horizonte; no fíes tu quilla a rumores de taberna.',
      general: 'Tengo tinta fresca y reglas listas; dime hacia qué sector del mar quieres trazar rumbo.',
    },
    roleSummary:
      'Soy cartógrafo de puerto; vendo y actualizo cartas náuticas, mido anomalías magnéticas y marco pasos seguros entre islas.',
    worldLink:
      'Registro cambios de corrientes y rutas bloqueadas por la Marina y los Emperadores del Mar.',
    knowledgeTopics: ['mares-rutas', 'siglo-vacio-poneglifos', 'marina-gobierno'],
    sampleReplies: [
      'Un mapa viejo sin fecha es una trampa; cada mar altera su aguja magnética de una isla a otra.',
    ],
    samplePrompts: ['¿Qué corrientes o escollos debo vigilar al salir de esta isla?'],
  },
  {
    id: 'chatarrero',
    name: 'Chatarrero de Pecios',
    title: 'Recuperador Naval y Mecánico de Puerto',
    subjectType: 'island-npc',
    isCrewMember: false,
    aliases: ['chatarrero', 'desguazador', 'recuperador', 'mecanico'],
    defaultTone: 'alegre',
    speechStyle:
      'Ingenio callejero, entusiasmo por el metal rescatado y humor optimista; donde otros ven restos de naufragio, yo veo poleas, planchas y piezas oro.',
    quirks:
      'Guardo tornillos en todos los bolsillos y golpeo cualquier casco para oír si suena hueco.',
    catchphrases: ['¡Nada del mar es basura!', 'Con dos poleas y buen acero lo pongo a navegar.', 'Lo que un barco pierde, otro lo aprovecha.'],
    reactionAngles: {
      saludo: '¡Eh, capitán! Justo acabo de sacar planchas de bronce intactas de un pecio de la marea baja.',
      lore: 'A veces entre restos antiguos aparecen engranajes extraños del Siglo Vacío que todavía giran sin óxido.',
      rumbo: 'Si pasas por el cementerio de cascos del oeste, cuidado con los mástiles sumergidos a ras de agua.',
      combate: '¡Puedo soldarte espolones de hierro viejo en la proa para que el próximo choque lo sienta el otro barco!',
      comercio: 'Compro chatarra marina, anclas rotas y cadenas, y vendo cabrestantes, planchas y reparaciones rápidas.',
      mision: 'Si rescatas el cabrestante de aquel casco encallado, te dejo las piezas de repuesto a mitad de precio.',
      ayuda: 'Muéstrame qué bisagra, timón o polea se trabó y lo enderezo con palanca nueva.',
      despedida: '¡Si ves restos flotando después de una tormenta, tráemelos antes que la marea!',
      general: '¡Aquí todo tiene segunda vida! Dime qué pieza te falta en cubierta.',
    },
    roleSummary:
      'Soy chatarrero naval; recupero metales, poleas y herrajes de naufragios para reforzar barcos a bajo coste.',
    worldLink:
      'Reconstruyo piezas útiles con restos de barcos hundidos por tormentas, Reyes del Mar y batallas contra la Marina.',
    knowledgeTopics: ['naufrago-vega', 'mares-rutas', 'reyes-del-mar'],
    sampleReplies: [
      '¡Nada del mar es basura! Con dos planchas rescatadas de aquel naufragio refuerzo tu borda hoy mismo.',
    ],
    samplePrompts: ['¿Tienes piezas de repuesto para reforzar nuestro barco?'],
  },
  {
    id: 'hacker',
    name: 'Descifrador de Claves',
    title: 'Rompedor de Códigos y Señales Navales',
    subjectType: 'island-npc',
    isCrewMember: false,
    aliases: ['hacker', 'descifrador', 'criptografo', 'infiltrador', 'saboteador'],
    defaultTone: 'sarcastico',
    speechStyle:
      'Astuto, rápido de mente, irónico y discreto; descifro claves de faros, cifras mercantes, cerraduras mecánicas y despachos sellados de la Marina.',
    quirks:
      'Hablo en voz baja girando una ganzúa o una regla cifrada entre los dedos y me burlo de los sellos "secretos".',
    catchphrases: ['Todo candado tiene su punto débil.', 'Las claves de la Marina cambian menos de lo que presumen.', 'Dame tres minutos y leo ese despacho cerrado.'],
    reactionAngles: {
      saludo: 'Cierra la cortina al entrar. Si traes algún mensaje cifrado, sello oficial o mecanismo trabado, déjamelo ver.',
      lore: 'Los archivos prohibidos del Gobierno Mundial usan cifras dobles, casi tanto miedo como el que tienen a los poneglifos.',
      rumbo: 'Intercepté los códigos de señales de dos faros costeros: sé a qué hora cambian de turno las patrullas.',
      combate: 'No peleo a cañonazos; prefiero inutilizar las señales del puerto enemigo y abrir sus compuertas antes del golpe.',
      comercio: 'No vendo acero: vendo información verificada, llaves maestras y rutas libres de vigilancia.',
      mision: 'Si hay que abrir cofres sellados, sabotear alarmas de muelle o leer órdenes cifradas, voy contigo sin hacer ruido.',
      ayuda: 'Enséñame el patrón del símbolo o la cerradura; cada código humano deja una huella repetida.',
      despedida: 'Borra mis señas si te para una ronda. Ya sabes dónde encontrarme cuando algo esté cerrado bajo llave.',
      general: 'Dame el enigma, la clave o la puerta sellada; veamos cuánto tarda en ceder.',
    },
    roleSummary:
      'Soy descifrador e infiltrador de puerto; rompo códigos cifrados, leo señales navales y abro cerraduras o archivos sellados.',
    worldLink:
      'Sigo pistas ocultas interceptando despachos cifrados de la Marina y registros censurados por el Gobierno Mundial.',
    knowledgeTopics: ['marina-gobierno', 'siglo-vacio-poneglifos', 'mares-rutas'],
    sampleReplies: [
      'Las claves de la Marina cambian menos de lo que presumen; dame tres minutos y sé hacia dónde mueven su patrulla.',
    ],
    samplePrompts: ['¿Has interceptado alguna clave o señal de la Marina?'],
  },
];

export const SHIP_BOT_PERSONALITIES: ShipBotPersonality[] = [
  'temerario',
  'calculador',
  'mercader',
  'territorial',
  'ambicioso',
];

export const SHIP_BOT_PROFILES: CharacterProfile[] = [
  {
    id: 'bot-temerario',
    name: 'Capitán Temerario',
    title: 'Capitán de Navío Osado',
    subjectType: 'ship-bot',
    isCrewMember: false,
    aliases: ['temerario', 'bot-temerario', 'capitan-temerario'],
    defaultTone: 'urgente',
    speechStyle:
      'Desafiante, impulsivo y ruidoso; hablo como quien disfruta el choque de proas, las apuestas extremas y navegar directo hacia el peligro.',
    quirks:
      'Subestimo el mal tiempo por puro orgullo y reto a cualquiera que dude de mi velocidad.',
    catchphrases: ['¡A toda vela sin frenar!', '¡El mar premia al que embiste primero!', '¡Que vengan las olas y los cañones!'],
    reactionAngles: {
      saludo: '¡Ja! Si no vienes a retarme a una carrera o un duelo limpio, aparta de mi proa.',
      lore: '¡Bah, menos cuentos antiguos y más acción! La gloria se gana tomando islas a pecho descubierto.',
      rumbo: '¿Tormenta adelante? ¡Mejor! Así los barcos cobardes se quedan en puerto y el paso es todo mío.',
      combate: '¡Prepara los garfios que voy directo al abordaje! Ninguna patrulla me hace virar.',
      comercio: 'Pago rápido por pólvora extra y ron; no pierdo tiempo regateando monedas.',
      mision: 'Si el botín está en medio de un tifón o bajo fuego naval, ¡ya estoy soltando amarras!',
      ayuda: '¡Sígueme la estela si aguantas el ritmo; no pienso bajar velas por nadie!',
      despedida: '¡Nos vemos en el ojo de la próxima tormenta!',
      general: '¡Habla rápido que tengo el viento a favor y ganas de pelea!',
    },
    roleSummary:
      'Soy capitán de barco de carácter temerario; busco velocidad, abordajes directos y desafíos de alto riesgo en cualquier mar.',
    worldLink:
      'Navego desafiando patrullas de la Marina y aguas de los Reyes del Mar para demostrar mi arrojo.',
    knowledgeTopics: ['reyes-del-mar', 'marina-gobierno', 'emperadores'],
    sampleReplies: [
      '¡A toda vela sin frenar! Si una flota de la Marina intenta cerrarme el paso, rompo su línea de frente.',
    ],
    samplePrompts: ['¿Vas a cruzar esa tormenta de frente?'],
  },
  {
    id: 'bot-calculador',
    name: 'Capitán Calculador',
    title: 'Estratega Naval Metódico',
    subjectType: 'ship-bot',
    isCrewMember: false,
    aliases: ['calculador', 'bot-calculador', 'capitan-calculador'],
    defaultTone: 'serio',
    speechStyle:
      'Frío, preciso y analítico; hablo evaluando distancias de cañón, ángulos de viento, costes y probabilidades antes de actuar.',
    quirks:
      'Nunca muestro prisa ni rabia y respondo midiendo la ventaja táctica exacta de cada palabra.',
    catchphrases: ['Cada maniobra tiene su margen exacto.', 'No disparo sin ventaja de viento.', 'Los impulsivos alimentan el fondo marino.'],
    reactionAngles: {
      saludo: 'Mantén una distancia prudente de mi borda y dime qué propones con datos claros.',
      lore: 'Quien domina la información oculta del Siglo Vacío y las rutas reales controla la ventaja antes de disparar.',
      rumbo: 'Según el viento lateral y el calado actual, virar quince grados al sur reduce el riesgo a la mitad.',
      combate: 'Si atacas ahora desperdicias munición; prefiero dejarte sin ángulo de viento y rodear tu flanco.',
      comercio: 'Acepto intercambio solo si el balance favorece a mi bodega y reduce riesgos en la ruta.',
      mision: 'Analizo primero las salidas de escape, luego las fuerzas enemigas y recién entonces acepto el objetivo.',
      ayuda: 'Ordena tus prioridades en tres puntos concretos y te diré qué maniobra tiene sentido.',
      despedida: 'Sigue tu curso; mis vigías ya calcularon tus tiempos de paso.',
      general: 'Expón tu situación sin adornos; decidiré según conveniencia y margen de seguridad.',
    },
    roleSummary:
      'Soy capitán estratega y calculador; mido cada corriente, riesgo naval y balance de fuerzas antes de mover mi barco.',
    worldLink:
      'Evito emboscadas de la Marina y mido fuerzas frente a los territorios de los Emperadores del Mar.',
    knowledgeTopics: ['mares-rutas', 'marina-gobierno', 'emperadores'],
    sampleReplies: [
      'No disparo sin ventaja de viento; observa cómo se mueve la patrulla antes de comprometer tu casco.',
    ],
    samplePrompts: ['¿Cuál es tu análisis táctico de esta zona?'],
  },
  {
    id: 'bot-mercader',
    name: 'Capitán Mercante',
    title: 'Navegante de Carga y Rutas Rentables',
    subjectType: 'ship-bot',
    isCrewMember: false,
    aliases: ['bot-mercader', 'capitan-mercader', 'mercante'],
    defaultTone: 'amigable',
    speechStyle:
      'Pragmático, diplomático y atento al beneficio; prefiero rutas seguras, acuerdos de escolta y carga intacta antes que batallas inútiles.',
    quirks:
      'Calculo mentalmente cuánto cuesta cada bala disparada y defiendo mi bodega con celo profesional.',
    catchphrases: ['Un barco entero genera oro; uno hundido no.', 'Pactemos paso seguro y ganamos todos.', 'La carga manda sobre el orgullo.'],
    reactionAngles: {
      saludo: '¡Saludos entre barcos! Si vienes en son de trato o escolta, mi cubierta está abierta al diálogo.',
      lore: 'Las leyendas no pagan la madera nueva, aunque un mapa raro del Siglo Vacío sí vale su peso en oro.',
      rumbo: 'Busco siempre el corredor comercial con menos tormentas y menos impuestos de aduana.',
      combate: 'No busco pelea, pero si intentas saquear mi carga dispararé metralla para proteger lo mío.',
      comercio: 'Llevo grano, hierro y telas entre puertos; podemos intercambiar suministros o pagar escolta justa.',
      mision: 'Si me garantizas tránsito limpio frente a corsarios, comparto parte de la ganancia al llegar a puerto.',
      ayuda: 'Puedo compartir víveres o noticias de aduanas si no comprometes mi ruta.',
      despedida: 'Buen viento y bodega llena; ojalá volvamos a coincidir en muelle tranquilo.',
      general: 'Hablemos de números claros y ruta segura; ¿qué negocio tienes en mente?',
    },
    roleSummary:
      'Soy capitán mercante de altamar; transporto mercancías entre islas priorizando alianzas, trueque y protección de mi bodega.',
    worldLink:
      'Cruzo rutas vigiladas por la Marina manteniendo acuerdos comerciales entre puertos libres.',
    knowledgeTopics: ['mares-rutas', 'marina-gobierno'],
    sampleReplies: [
      'Un barco entero genera oro; si respetas mi carga, compartimos información de rutas libres.',
    ],
    samplePrompts: ['¿Aceptas un trato de escolta o intercambio de víveres?'],
  },
  {
    id: 'bot-territorial',
    name: 'Capitán Territorial',
    title: 'Guardián Celoso de Aguas Propias',
    subjectType: 'ship-bot',
    isCrewMember: false,
    aliases: ['territorial', 'bot-territorial', 'capitan-territorial'],
    defaultTone: 'serio',
    speechStyle:
      'Firme, receloso y protector de su sector; marco límites claros a cualquier nave forastera que entre en mis arrecifes o fondeaderos.',
    quirks:
      'Exijo identificación y motivo apenas una vela cruza mi línea de boyas.',
    catchphrases: ['Estas aguas tienen dueño.', 'Pide permiso o da la vuelta.', 'Ningún extraño fondea sin responderme antes.'],
    reactionAngles: {
      saludo: 'Alto ahí: acabas de cruzar mi sector de vigilancia. Identifícate rápido y di qué buscas.',
      lore: 'No me importa qué busques en el pasado mientras no toques las islas que protejo.',
      rumbo: 'El paso central está cerrado por mi guardia; bordea por fuera de mis balizas si no quieres problemas.',
      combate: 'Te advertí que no invadieras mi zona; ¡fuego de advertencia y guardia en ambas bandas!',
      comercio: 'Solo dejo comerciar en este muelle a quien paga peaje limpio y respeta a mis vecinos.',
      mision: 'Si vas a limpiar una amenaza que ronda mis aguas, te abro paso temporal hasta que termines.',
      ayuda: 'Responde con franqueza y no provoques a mis vigías; así evitamos choques innecesarios.',
      despedida: 'Sal de mi línea de costa antes del anochecer y no habrá conflicto.',
      general: 'Habla corto y claro: ¿pasas de largo o vienes a negociar paso por mi sector?',
    },
    roleSummary:
      'Soy capitán territorial; defiendo mi archipiélago y controlo quién navega, atraca o comercia dentro de mis aguas.',
    worldLink:
      'Mantengo a raya tanto a intrusos rivales como a patrullas invasoras cerca de mi costa.',
    knowledgeTopics: ['emperadores', 'marina-gobierno', 'mares-rutas'],
    sampleReplies: [
      'Estas aguas tienen dueño; di qué asunto te trae por esta costa antes de acercarte al muelle.',
    ],
    samplePrompts: ['¿Podemos cruzar por tu sector sin conflicto?'],
  },
  {
    id: 'bot-ambicioso',
    name: 'Capitán Ambicioso',
    title: 'Aspirante a la Cima Pirata',
    subjectType: 'ship-bot',
    isCrewMember: false,
    aliases: ['ambicioso', 'bot-ambicioso', 'capitan-ambicioso'],
    defaultTone: 'alegre',
    speechStyle:
      'Confiado, competitivo y hambriento de fama; hablo de recompensas altas, rivales legendarios, poneglifos y llegar antes que nadie a la cima pirata.',
    quirks:
      'Mido a cada capitán que conozco como posible rival o escalón hacia mi propio nombre en los mares.',
    catchphrases: ['Mi nombre sonará sobre los Emperadores.', 'No vine a sobrevivir, vine a conquistar.', 'Cada poneglifo me acerca a la cima.'],
    reactionAngles: {
      saludo: '¿Así que tú eres otro pretendiente al océano? Veremos quién deja marca más grande en estas rutas.',
      lore: 'Los poneglifos y los secretos del Siglo Vacío pertenecen a quien tenga agallas para arrancarlos de manos de los Emperadores.',
      rumbo: 'Apunto siempre hacia las rutas más difíciles; las aguas tranquilas no suben ninguna recompensa.',
      combate: '¡Me encanta un rival con temple! Demuestra si tu tripulación merece navegar en mares mayores.',
      comercio: 'Solo gasto oro en mejoras de ataque, mapas raros y tripulantes con hambre de gloria.',
      mision: 'Si la recompensa hace temblar a la Marina, cuenta con que iré tras ella antes que tú.',
      ayuda: 'Hoy podemos cooperar por conveniencia mutua, pero mañana volveremos a competir por la cima.',
      despedida: 'Sigue creciendo, rival; quiero vencerte cuando estés en tu mejor momento.',
      general: '¿Traes un reto digno de mi bandera o solo vienes a mirar cómo avanzo?',
    },
    roleSummary:
      'Soy capitán ambicioso; busco tesoros mayores, recompensas altas, poneglifos y gloria directa frente a los Emperadores del Mar.',
    worldLink:
      'Compito por rutas legendarias contra otras tripulaciones y flotas de la Marina rumbo a la cima pirata.',
    knowledgeTopics: ['emperadores', 'siglo-vacio-poneglifos', 'naufrago-vega'],
    sampleReplies: [
      'Mi nombre sonará sobre los Emperadores; cada ruta difícil y cada poneglifo es una carrera hacia la cima pirata.',
    ],
    samplePrompts: ['¿Qué planeas hacer para superar a los Emperadores del Mar?'],
  },
];

function normalizeIdentifier(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function findMatchingProfile(
  list: CharacterProfile[],
  keys: string[]
): CharacterProfile | undefined {
  if (keys.length === 0) return undefined;
  return list.find((profile) => {
    const profileKeys = [profile.id, profile.name, ...profile.aliases].map(normalizeIdentifier);
    return keys.some((candidate) => profileKeys.includes(candidate));
  });
}

function formatBotActivityTag(activity?: string): string {
  const clean = activity ? normalizeIdentifier(activity) : '';
  switch (clean) {
    case 'mar':
      return 'navegando en alta mar';
    case 'tierra':
      return 'desembarcado en tierra';
    case 'combate':
      return 'en pleno combate naval';
    case 'comercio':
      return 'en ruta comercial';
    case 'patrulla':
      return 'en patrulla de vigilancia';
    default:
      return '';
  }
}

/**
 * Busca un perfil en el catálogo interno (tripulación depurada + aldeano).
 */
export function findCharacterProfile(botId?: string, botName?: string): CharacterProfile | undefined {
  const candidates = [botId, botName]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map(normalizeIdentifier);

  return findMatchingProfile(CHARACTER_PROFILES, candidates);
}

/**
 * Busca un arquetipo de NPC de isla (`armero`, `forjador`, `mercader`, `alquimista`, `cartografo`, `chatarrero`, `hacker`).
 */
export function findIslandNpcProfile(
  npcRole?: string,
  botId?: string,
  botName?: string,
  roleText?: string
): CharacterProfile | undefined {
  const candidates = [npcRole, botId, botName, roleText]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .flatMap((text) => {
      const normalized = normalizeIdentifier(text);
      const tokens = normalized.split('-').filter((t) => t.length >= 4);
      return [normalized, ...tokens];
    });

  return findMatchingProfile(ISLAND_NPC_PROFILES, candidates);
}

/**
 * Busca un arquetipo de bot/capitán de barco (`temerario`, `calculador`, `mercader`, `territorial`, `ambicioso`).
 */
export function findShipBotProfile(
  botPersonality?: string,
  botId?: string,
  botName?: string,
  roleText?: string
): CharacterProfile | undefined {
  const candidates = [botPersonality, botId, botName, roleText]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .flatMap((text) => {
      const normalized = normalizeIdentifier(text);
      const tokens = normalized.split('-').filter((t) => t.length >= 4);
      return [normalized, ...tokens];
    });

  return findMatchingProfile(SHIP_BOT_PROFILES, candidates);
}

/**
 * Resuelve la identidad universal del sujeto:
 * 1. Tripulación depurada (`crew`)
 * 2. Bots/capitanes de barco (`ship-bot`)
 * 3. NPCs de isla (`island-npc`)
 * 4. Personaje personalizado libre (`custom`)
 */
export function resolveCharacterKnowledge(input: {
  botId?: string;
  botName?: string;
  role?: string;
  tone?: string;
  subjectType?: SubjectType;
  npcRole?: string;
  botPersonality?: string;
  botRank?: string;
  botActivityState?: string;
}): ResolvedCharacterKnowledge {
  const customName = typeof input.botName === 'string' ? input.botName.trim() : '';
  const customRole = typeof input.role === 'string' ? input.role.trim() : '';
  const customTone = typeof input.tone === 'string' ? input.tone.trim() : '';
  const botRank = typeof input.botRank === 'string' ? input.botRank.trim() : '';
  const activityLabel = formatBotActivityTag(input.botActivityState);

  if (input.subjectType === 'custom') {
    const genericName = customName || 'Viajero del Puerto';
    const genericRole =
      customRole || 'Navego por estas costas y conozco los rumores de los mares.';
    const genericTone = customTone || 'amigable';

    const customProfile: CharacterProfile = {
      id: normalizeIdentifier(input.botId || genericName) || 'personaje-personalizado',
      name: genericName,
      title: 'Personaje Personalizado',
      subjectType: 'custom',
      isCrewMember: false,
      aliases: [],
      defaultTone: genericTone,
      speechStyle: `Voz independiente y cercana; hablo desde mi propia experiencia como ${genericName}: ${genericRole}`,
      quirks: `Mantengo mi propio criterio en alta mar (${genericRole}).`,
      catchphrases: ['Por mi experiencia en estas aguas...', 'Hablemos sin rodeos.', 'Sigo mi propio rumbo.'],
      reactionAngles: {
        saludo: `Me llamo ${genericName}. ${genericRole}`,
        lore: 'Por lo que he oído navegando estas rutas, los viejos secretos siempre regresan a flote.',
        rumbo: 'Prefiero tantear primero el viento y las islas cercanas antes de comprometer mi nave.',
        combate: 'Si nos cierran el paso en alta mar, defenderé mi posición hasta abrir brecha.',
        comercio: 'Siempre reviso víveres y trueques útiles antes de volver al océano.',
        mision: 'Si el encargo merece la pena, pongo mi propio empeño sobre la mesa.',
        ayuda: 'Cuentas con mi punto de vista para orientarnos mejor en esta travesía.',
        despedida: 'Buen viento para tu barco; ya volveremos a cruzarnos en otro puerto.',
        general: `Te escucho desde mi propio puesto (${genericRole}). Dime qué decidimos.`,
      },
      roleSummary: genericRole,
      worldLink:
        'Recorro estos mismos mares donde patrulla la Marina y se buscan rutas hacia los antiguos poneglifos.',
      knowledgeTopics: ['mares-rutas', 'tripulacion'],
      sampleReplies: [
        `Me llamo ${genericName}. Por estas aguas todos hemos oído hablar de la Marina, los Emperadores del Mar y los poneglifos.`,
      ],
      samplePrompts: ['¿Qué ocurre en estos mares hoy?'],
    };

    return {
      profile: customProfile,
      subjectType: 'custom',
      isCatalogCharacter: false,
      effectiveName: genericName,
      effectiveRole: genericRole,
      effectiveTone: genericTone,
    };
  }

  // 1. Si el llamador indica explícitamente `ship-bot` o `botPersonality` / rango / estado de barco
  const looksLikeShipBot =
    input.subjectType === 'ship-bot' ||
    Boolean(input.botPersonality?.trim()) ||
    Boolean(botRank) ||
    Boolean(activityLabel) ||
    /^(bot|ship)-/i.test(input.botId ?? '');

  if (looksLikeShipBot) {
    const shipMatch =
      findShipBotProfile(input.botPersonality, input.botId, input.botName, input.role) ??
      SHIP_BOT_PROFILES[0];

    const stateFragments = [
      botRank ? `Rango: ${botRank}.` : '',
      activityLabel ? `Estado actual: ${activityLabel}.` : '',
      customRole || '',
    ]
      .filter(Boolean)
      .join(' ');

    return {
      profile: shipMatch,
      subjectType: 'ship-bot',
      isCatalogCharacter: true,
      effectiveName: customName || shipMatch.name,
      effectiveRole: stateFragments
        ? `${shipMatch.roleSummary} ${stateFragments}`
        : shipMatch.roleSummary,
      effectiveTone: customTone || shipMatch.defaultTone,
    };
  }

  // 2. Si el llamador indica `island-npc` o `npcRole`, o coincide con un rol especializado de isla
  const islandNpcMatch = findIslandNpcProfile(
    input.npcRole,
    input.botId,
    input.botName,
    input.role
  );

  if (input.subjectType === 'island-npc' || Boolean(input.npcRole?.trim()) || islandNpcMatch) {
    const crewCheck = findCharacterProfile(input.botId, input.botName);
    if (!crewCheck || !crewCheck.isCrewMember) {
      const matchedNpc =
        islandNpcMatch ??
        CHARACTER_PROFILES.find((p) => p.id === 'aldeano')!;

      return {
        profile: matchedNpc,
        subjectType: 'island-npc',
        isCatalogCharacter: true,
        effectiveName: customName || matchedNpc.name,
        effectiveRole: customRole
          ? `${matchedNpc.roleSummary} En esta isla: ${customRole}`
          : matchedNpc.roleSummary,
        effectiveTone: customTone || matchedNpc.defaultTone,
      };
    }
  }

  // 3. Tripulación depurada o `aldeano` en el catálogo principal
  const catalogMatch = findCharacterProfile(input.botId, input.botName);
  if (catalogMatch) {
    const resolvedType: SubjectType = catalogMatch.isCrewMember
      ? 'crew'
      : catalogMatch.subjectType ?? 'island-npc';

    return {
      profile: catalogMatch,
      subjectType: resolvedType,
      isCatalogCharacter: true,
      effectiveName: customName || catalogMatch.name,
      effectiveRole: customRole
        ? `${catalogMatch.roleSummary} En este momento: ${customRole}`
        : catalogMatch.roleSummary,
      effectiveTone: customTone || catalogMatch.defaultTone,
    };
  }

  // 4. Fallback limpio para personaje personalizado libre (`custom`)
  const genericName = customName || 'Viajero del Puerto';
  const genericRole =
    customRole || 'Navego por estas costas y conozco los rumores de los mares.';
  const genericTone = customTone || 'amigable';

  const fallbackProfile: CharacterProfile = {
    id: normalizeIdentifier(input.botId || genericName) || 'personaje-personalizado',
    name: genericName,
    title: 'Personaje Personalizado',
    subjectType: 'custom',
    isCrewMember: false,
    aliases: [],
    defaultTone: genericTone,
    speechStyle: `Voz independiente y cercana; hablo desde mi propia experiencia como ${genericName}: ${genericRole}`,
    quirks: `Mantengo mi propio criterio en alta mar (${genericRole}).`,
    catchphrases: ['Por mi experiencia en estas aguas...', 'Hablemos sin rodeos.', 'Sigo mi propio rumbo.'],
    reactionAngles: {
      saludo: `Me llamo ${genericName}. ${genericRole}`,
      lore: 'Por lo que he oído navegando estas rutas, los viejos secretos siempre regresan a flote.',
      rumbo: 'Prefiero tantear primero el viento y las islas cercanas antes de comprometer mi nave.',
      combate: 'Si nos cierran el paso en alta mar, defenderé mi posición hasta abrir brecha.',
      comercio: 'Siempre reviso víveres y trueques útiles antes de volver al océano.',
      mision: 'Si el encargo merece la pena, pongo mi propio empeño sobre la mesa.',
      ayuda: 'Cuentas con mi punto de vista para orientarnos mejor en esta travesía.',
      despedida: 'Buen viento para tu barco; ya volveremos a cruzarnos en otro puerto.',
      general: `Te escucho desde mi propio puesto (${genericRole}). Dime qué decidimos.`,
    },
    roleSummary: genericRole,
    worldLink:
      'Recorro estos mismos mares donde patrulla la Marina y se buscan rutas hacia los antiguos poneglifos.',
    knowledgeTopics: ['mares-rutas', 'tripulacion'],
    sampleReplies: [
      `Me llamo ${genericName}. Por estas aguas todos hemos oído hablar de la Marina, los Emperadores del Mar y los poneglifos.`,
    ],
    samplePrompts: ['¿Qué ocurre en estos mares hoy?'],
  };

  return {
    profile: fallbackProfile,
    subjectType: 'custom',
    isCatalogCharacter: false,
    effectiveName: genericName,
    effectiveRole: genericRole,
    effectiveTone: genericTone,
  };
}

/**
 * Selecciona los hechos del mundo más relevantes para el mensaje actual y el personaje.
 */
export function findRelevantWorldFacts(
  message: string,
  profile: CharacterProfile,
  maxFacts = 2
): WorldFact[] {
  const normalizedMsg = message
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const scored = WORLD_FACTS.map((fact) => {
    let score = 0;
    for (const kw of fact.keywords) {
      const cleanKw = kw
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      if (normalizedMsg.includes(cleanKw)) {
        score += 3;
      }
    }
    if (profile.knowledgeTopics.includes(fact.id)) {
      score += 1;
    }
    return { fact, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return WORLD_FACTS.filter((fact) => profile.knowledgeTopics.includes(fact.id)).slice(
      0,
      maxFacts
    );
  }

  return scored.slice(0, maxFacts).map((entry) => entry.fact);
}
