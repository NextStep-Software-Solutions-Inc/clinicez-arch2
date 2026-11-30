import { useState, useEffect, useMemo } from 'react';
import type { EhrOptionDescriptor } from '@shared/safe';
import { optionsService } from '../services/api/optionsService';

export interface UseEhrOptionsConfig {
  /**
   * Which descriptor property becomes `SelectOption.value`.
   * Defaults to `'label'` for existing profile screens; pass `'code'` for
   * code/enum-backed fields such as `address_type`.
   */
  valueField?: 'label' | 'code';
}

export function mapEhrOptionsToSelectOptions(
  options: readonly EhrOptionDescriptor[],
  valueField: 'label' | 'code' = 'label',
): Array<{ label: string; value: string }> {
  if (options.length === 0) return [];
  return options.map((o) => {
    if (valueField === 'code') {
      return {
        label: o.label,
        value: o.code,
      };
    }
    let val = o.label;
    if (o.label === 'High School') val = 'HighSchool';
    else if (o.label === 'Post Graduate') val = 'PostGraduate';
    return {
      label: o.label,
      value: val,
    };
  });
}

export function useEhrOptions(optionSet: string, config?: UseEhrOptionsConfig) {
  const [options, setOptions] = useState<EhrOptionDescriptor[]>([]);
  const [loading, setLoading] = useState(true);
  const valueField = config?.valueField ?? 'label';

  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    optionsService.getOptionSet(optionSet).then((data) => {
      if (isMounted) {
        setOptions(data);
        setLoading(false);
      }
    }).catch(() => {
      if (isMounted) setLoading(false);
    });
    return () => {
      isMounted = false;
    };
  }, [optionSet]);

  const selectOptions = useMemo(
    () => mapEhrOptionsToSelectOptions(options, valueField),
    [options, valueField],
  );

  return { options, selectOptions, loading };
}
