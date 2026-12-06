import type { BotTone } from './dialogueTypes.ts';
import { CHARACTER_PROFILES } from './worldKnowledge.ts';

/**
 * Perfiles listos para probar en la interfaz web o en consola,
 * alineados con la tripulación depurada (8 tripulantes + habitante del puerto + personaje libre).
 */

export interface BotPreset {
  id: string;
  botId: string;
  label: string;
  title: string;
  isCatalog: boolean;
  isCrewMember: boolean;
  botName: string;
  role: string;
  tone: BotTone;
  sampleMessages: string[];
}

const EXCLUDED_CATALOG_IDS = new Set(['pipo', 'kiko']);

const CATALOG_PRESETS: BotPreset[] = CHARACTER_PROFILES.filter(
  (profile) => !EXCLUDED_CATALOG_IDS.has(profile.id)
).map((profile) => ({
  id: `catalog-${profile.id}`,
  botId: profile.id,
  label: profile.name,
  title: profile.title,
  isCatalog: true,
  isCrewMember: profile.isCrewMember,
  botName: profile.name,
  role: profile.roleSummary,
  tone: profile.defaultTone,
  sampleMessages: profile.samplePrompts,
}));

export const BOT_PRESETS: BotPreset[] = [
  ...CATALOG_PRESETS,
  {
    id: 'custom-generic',
    botId: 'personaje-libre',
    label: 'Personaje personalizado',
    title: 'Soporte libre conectado al mundo',
    isCatalog: false,
    isCrewMember: false,
    botName: 'Viajero del Puerto',
    role: 'Navegante independiente que busca pistas sobre rutas y poneglifos',
    tone: 'amigable',
    sampleMessages: [
      '¿Qué peligro representan los Emperadores del Mar y la Marina?',
      '¿Cómo empezó la historia del náufrago con Vega?',
    ],
  },
];
