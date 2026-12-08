export type EmojiCategoryId = 'smileys' | 'gestures' | 'health' | 'symbols';

export interface EmojiCategoryMeta {
  id: EmojiCategoryId;
  label: string;
}

export interface EmojiOption {
  id: string;
  char: string;
  label: string;
  category: EmojiCategoryId;
}

export const EMOJI_CATEGORIES: readonly EmojiCategoryMeta[] = [
  { id: 'smileys', label: 'Smileys' },
  { id: 'gestures', label: 'Gestures' },
  { id: 'health', label: 'Care' },
  { id: 'symbols', label: 'Symbols' },
] as const;

const cp = (...codes: number[]): string => String.fromCodePoint(...codes);

export const COMPOSER_EMOJIS: readonly EmojiOption[] = [
  // Smileys
  { id: 'smile', char: cp(0x1f60a), label: 'Smiling face', category: 'smileys' },
  { id: 'grin', char: cp(0x1f600), label: 'Grinning face', category: 'smileys' },
  { id: 'warm-smile', char: cp(0x1f642), label: 'Slightly smiling face', category: 'smileys' },
  { id: 'relieved', char: cp(0x1f60c), label: 'Relieved face', category: 'smileys' },
  { id: 'thinking', char: cp(0x1f914), label: 'Thinking face', category: 'smileys' },
  { id: 'worried', char: cp(0x1f61f), label: 'Worried face', category: 'smileys' },
  { id: 'frown', char: cp(0x1f615), label: 'Confused face', category: 'smileys' },
  { id: 'sad', char: cp(0x1f614), label: 'Pensive face', category: 'smileys' },
  { id: 'thermometer-face', char: cp(0x1f912), label: 'Face with thermometer', category: 'smileys' },
  { id: 'sneeze', char: cp(0x1f927), label: 'Sneezing face', category: 'smileys' },
  { id: 'dizzy', char: cp(0x1f635), label: 'Dizzy face', category: 'smileys' },
  { id: 'nauseated', char: cp(0x1f922), label: 'Nauseated face', category: 'smileys' },

  // Gestures
  { id: 'thumbs-up', char: cp(0x1f44d), label: 'Thumbs up', category: 'gestures' },
  { id: 'folded-hands', char: cp(0x1f64f), label: 'Thank you', category: 'gestures' },
  { id: 'wave', char: cp(0x1f44b), label: 'Waving hand', category: 'gestures' },
  { id: 'clap', char: cp(0x1f44f), label: 'Clapping hands', category: 'gestures' },
  { id: 'ok-hand', char: cp(0x1f44c), label: 'OK hand', category: 'gestures' },
  { id: 'raised-hand', char: cp(0x270b), label: 'Raised hand', category: 'gestures' },
  { id: 'handshake', char: cp(0x1f91d), label: 'Handshake', category: 'gestures' },
  { id: 'flex', char: cp(0x1f4aa), label: 'Strength', category: 'gestures' },

  // Care / Health
  { id: 'stethoscope', char: cp(0x1fa7a), label: 'Stethoscope', category: 'health' },
  { id: 'pill', char: cp(0x1f48a), label: 'Medication pill', category: 'health' },
  { id: 'syringe', char: cp(0x1f489), label: 'Syringe', category: 'health' },
  { id: 'bandage', char: cp(0x1fa79), label: 'Adhesive bandage', category: 'health' },
  { id: 'thermometer', char: cp(0x1f321, 0xfe0f), label: 'Thermometer', category: 'health' },
  { id: 'heart', char: cp(0x2764, 0xfe0f), label: 'Heart', category: 'health' },
  { id: 'green-heart', char: cp(0x1f49a), label: 'Green heart', category: 'health' },
  { id: 'hospital', char: cp(0x1f3e5), label: 'Clinic or hospital', category: 'health' },
  { id: 'clipboard', char: cp(0x1f4cb), label: 'Medical record', category: 'health' },
  { id: 'test-tube', char: cp(0x1f9ea), label: 'Lab test', category: 'health' },
  { id: 'water-drop', char: cp(0x1f4a7), label: 'Hydration drop', category: 'health' },
  { id: 'sleep', char: cp(0x1f634), label: 'Rest and sleep', category: 'health' },

  // Symbols
  { id: 'check-mark', char: cp(0x2705), label: 'Check mark', category: 'symbols' },
  { id: 'calendar', char: cp(0x1f4c5), label: 'Calendar date', category: 'symbols' },
  { id: 'clock', char: cp(0x1f552), label: 'Time', category: 'symbols' },
  { id: 'paperclip', char: cp(0x1f4ce), label: 'Attachment', category: 'symbols' },
  { id: 'sparkles', char: cp(0x2728), label: 'Sparkles', category: 'symbols' },
  { id: 'bell', char: cp(0x1f514), label: 'Reminder bell', category: 'symbols' },
  { id: 'memo', char: cp(0x1f4dd), label: 'Note', category: 'symbols' },
  { id: 'warning', char: cp(0x26a0, 0xfe0f), label: 'Important', category: 'symbols' },
] as const;
