import { SettingsRow, SettingsSection } from '@ui/SettingsItem';
import { useAppTheme } from 'contexts/ThemeContext';
import { pluralizeCount as plural } from '@utils/pluralize';
import {
  getReproductiveHealthFooter,
  getReproductiveHealthVisibility,
} from '@utils/reproductiveHealthVisibility';

export interface ReproductiveHealthSectionProps {
  sex: string | null;
  hasLoadedSex: boolean;
  pregnancyCount: number | null;
  onPressObstetricProfile: () => void;
  onPressMaleReproductive: () => void;
}

export default function ReproductiveHealthSection({
  sex,
  hasLoadedSex,
  pregnancyCount,
  onPressObstetricProfile,
  onPressMaleReproductive,
}: ReproductiveHealthSectionProps) {
  const { colors } = useAppTheme();
  const visibility = getReproductiveHealthVisibility(sex);
  const footer = getReproductiveHealthFooter(sex, hasLoadedSex);

  return (
    <SettingsSection title="Reproductive Health" footer={footer}>
      {visibility.showObstetricProfile ? (
        <SettingsRow
          title="Obstetric Profile"
          subtitle="Menstrual history, pregnancies"
          icon={{ android: 'pregnant_woman', ios: 'waveform.path.ecg' }}
          iconColor={colors.purple}
          right={
            pregnancyCount !== null
              ? { type: 'value', label: plural(pregnancyCount, 'pregnancy') }
              : { type: 'loading' }
          }
          onPress={onPressObstetricProfile}
        />
      ) : null}
      {visibility.showMaleReproductive ? (
        <SettingsRow
          title="Male Reproductive Health"
          icon={{ android: 'male', ios: 'person.fill' }}
          iconColor={colors.primary}
          right={{ type: 'chevron' }}
          onPress={onPressMaleReproductive}
        />
      ) : null}
    </SettingsSection>
  );
}
