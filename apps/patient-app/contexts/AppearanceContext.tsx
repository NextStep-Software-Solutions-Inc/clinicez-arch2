import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { storage as SecureStore } from '../utils/storage';

const THEME_PREFERENCE_KEY = 'theme_preference';
const TEXT_SCALE_PREFERENCE_KEY = 'text_scale_preference';

export type ThemePreference = 'system' | 'light' | 'dark';
export type TextScalePreference = 'small' | 'default' | 'large' | 'xlarge';

export const TEXT_SCALE_MULTIPLIERS: Record<TextScalePreference, number> = {
  small: 0.9,
  default: 1,
  large: 1.12,
  xlarge: 1.25,
};

export const TEXT_SCALE_LABELS: Record<TextScalePreference, string> = {
  small: 'Small',
  default: 'Default',
  large: 'Large',
  xlarge: 'Extra Large',
};

function isTextScalePreference(value: string | null): value is TextScalePreference {
  return value === 'small' || value === 'default' || value === 'large' || value === 'xlarge';
}

interface AppearanceContextType {
  themePreference: ThemePreference;
  setThemePreference: (pref: ThemePreference) => Promise<void>;
  textScale: TextScalePreference;
  textScaleMultiplier: number;
  setTextScale: (scale: TextScalePreference) => Promise<void>;
  isLoading: boolean;
}

const AppearanceContext = createContext<AppearanceContextType | undefined>(undefined);

export const AppearanceProvider = ({ children }: { children: ReactNode }) => {
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>('system');
  const [textScale, setTextScaleState] = useState<TextScalePreference>('default');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      SecureStore.getItemAsync(THEME_PREFERENCE_KEY),
      SecureStore.getItemAsync(TEXT_SCALE_PREFERENCE_KEY),
    ]).then(([themeVal, scaleVal]) => {
      if (themeVal === 'light' || themeVal === 'dark' || themeVal === 'system') {
        setThemePreferenceState(themeVal);
      }
      if (isTextScalePreference(scaleVal)) {
        setTextScaleState(scaleVal);
      }
      setIsLoading(false);
    });
  }, []);

  const setThemePreference = async (pref: ThemePreference) => {
    await SecureStore.setItemAsync(THEME_PREFERENCE_KEY, pref);
    setThemePreferenceState(pref);
  };

  const setTextScale = async (scale: TextScalePreference) => {
    await SecureStore.setItemAsync(TEXT_SCALE_PREFERENCE_KEY, scale);
    setTextScaleState(scale);
  };

  return (
    <AppearanceContext.Provider
      value={{
        themePreference,
        setThemePreference,
        textScale,
        textScaleMultiplier: TEXT_SCALE_MULTIPLIERS[textScale],
        setTextScale,
        isLoading,
      }}
    >
      {children}
    </AppearanceContext.Provider>
  );
};

export const useAppearance = () => {
  const context = useContext(AppearanceContext);
  if (context === undefined) {
    throw new Error('useAppearance must be used within an AppearanceProvider');
  }
  return context;
};
