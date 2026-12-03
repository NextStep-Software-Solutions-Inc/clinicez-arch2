import React from 'react';
import { EmptyState } from '../ui';

export interface AuditEmptyStateProps {
  onResetFilters: () => void;
  filterSummary?: string;
}

export function AuditEmptyState({ onResetFilters, filterSummary }: AuditEmptyStateProps) {
  const description = filterSummary
    ? `No forensic events found matching "${filterSummary}". Try adjusting your category pills, search terms, or date range.`
    : 'Try adjusting your search keywords, category pills, or date range filters.';

  return (
    <EmptyState
      icon="search"
      title="No audit records found"
      description={description}
      actionTitle="Reset Filters"
      onAction={onResetFilters}
    />
  );
}

export default AuditEmptyState;
