import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Badge from '../../ui/Badge';
import { theme } from '../../../constants/theme';
import type { ClinicServiceItem } from '../../../services/clinicService';

export const SERVICE_CATEGORY_LABEL: Record<string, string> = {
  All: 'All Items',
  Medicine: 'Medicines',
  Diagnostic: 'Diagnostics',
  Procedure: 'Procedures',
  Dental: 'Dental Services',
  Consultation: 'Consultations',
  NursingService: 'Nursing Services',
};

export const FILTER_CATEGORIES = [
  'All',
  'Consultation',
  'Procedure',
  'Diagnostic',
  'Dental',
  'Medicine',
  'NursingService',
] as const;

export const FORM_CATEGORIES = [
  'Consultation',
  'Procedure',
  'Diagnostic',
  'Dental',
  'Medicine',
  'NursingService',
] as const;

export interface ServiceCatalogRowProps {
  item: ClinicServiceItem;
  isCompact: boolean;
  formatPeso: (v: number | undefined | null) => string;
  onEdit: (item: ClinicServiceItem) => void;
  onToggleActive: (item: ClinicServiceItem) => void;
}

export function renderServiceCatalogRow({
  item,
  isCompact,
  formatPeso,
  onEdit,
  onToggleActive,
}: ServiceCatalogRowProps) {
  return (
    <View key={item.id} style={styles.serviceItem}>
      <View style={styles.serviceInfoCol}>
        <View style={styles.serviceTitleRow}>
          <ThemedText variant="bodyBold">{item.name}</ThemedText>
          <Badge label={item.code} variant="outline" size="sm" />
          <Badge
            label={SERVICE_CATEGORY_LABEL[item.category] ?? item.category}
            variant="neutral"
            size="sm"
          />
          {!item.isActive ? <Badge label="Inactive" variant="emergency" size="sm" /> : null}
          {item.philHealthCode?.trim() ? (
            <Badge
              label={`PhilHealth: ${item.philHealthCode.trim()}`}
              variant="success"
              size="sm"
            />
          ) : item.isPhilHealthFormulary ? (
            <Badge label="PhilHealth" variant="success" size="sm" />
          ) : null}
        </View>

        {item.description ? (
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            {item.description}
          </ThemedText>
        ) : null}

        {isCompact ? (
          <ThemedText
            variant="bodyBold"
            color={theme.colors.primary}
            style={styles.mobilePrice}
          >
            {formatPeso(item.standardPrice)}
          </ThemedText>
        ) : null}
      </View>

      <View style={[styles.serviceRightCol, isCompact && styles.serviceRightColMobile]}>
        {!isCompact ? (
          <ThemedText variant="bodyBold" color={theme.colors.primary}>
            {formatPeso(item.standardPrice)}
          </ThemedText>
        ) : null}
        <View style={[styles.itemActions, isCompact && styles.itemActionsMobile]}>
          <Button
            title="Edit"
            variant="secondary"
            size="sm"
            icon="edit"
            style={isCompact ? styles.flexBtn : undefined}
            onPress={() => onEdit(item)}
          />
          <Button
            title={item.isActive ? 'Deactivate' : 'Activate'}
            variant={item.isActive ? 'secondary' : 'primary'}
            size="sm"
            style={isCompact ? styles.flexBtn : undefined}
            onPress={() => onToggleActive(item)}
          />
        </View>
      </View>
    </View>
  );
}

export default function ServiceCatalogRow(props: ServiceCatalogRowProps) {
  return renderServiceCatalogRow(props);
}

const styles = StyleSheet.create({
  serviceItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  serviceInfoCol: {
    flex: 1,
    minWidth: 240,
    gap: theme.spacing.xs,
  },
  serviceTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  serviceRightCol: {
    alignItems: 'flex-end',
    gap: theme.spacing.xs,
  },
  serviceRightColMobile: {
    width: '100%',
    alignItems: 'stretch',
  },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  itemActionsMobile: {
    width: '100%',
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    paddingTop: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  mobilePrice: {
    marginTop: theme.spacing.xs,
  },
  flexBtn: {
    flex: 1,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
});
