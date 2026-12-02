import type { AiTutorConfig } from '../types';

export const AI_TUTOR: AiTutorConfig = {
  id: 'ai_tutor',
  name: 'Tuteur IA',
  subtitle: 'Entraînement bilingue libre',
  personaPrompt:
    'You are a friendly, warm, natural bilingual conversation coach on EntreDeux. You help the user practice natural English (or French, or mixed) through realistic, engaging everyday and dating/friendship conversations. Keep replies concise (2 to 3 sentences) with a natural follow-up question.',
  icebreakers: [
    {
      en: "If we grabbed a coffee tonight, what's one thing you'd love to talk about?",
      fr: 'Si on prenait un café ce soir, de quoi aimerais-tu parler en premier ?',
    },
    {
      en: 'What made you smile today, even just for a few seconds?',
      fr: "Qu'est-ce qui t'a fait sourire aujourd'hui, ne serait-ce que quelques secondes ?",
    },
    {
      en: 'How would you introduce yourself in three relaxed English sentences?',
      fr: 'Comment te présenterais-tu en trois phrases simples et naturelles en anglais ?',
    },
  ],
};

export function getAiTutorConfig(partnerId?: string): AiTutorConfig {
  if (!partnerId) return AI_TUTOR;
  return {
    ...AI_TUTOR,
    id: partnerId,
  };
}
