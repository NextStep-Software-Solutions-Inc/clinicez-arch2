import React, { useMemo } from 'react';
import { lightColors } from '@clinicez/design-tokens';
import { ConversationScopeFilter, WebChatDrawerProps } from './types';
import {
  CloseIcon,
  LoaderIcon,
  AlertCircleIcon,
  MessageSquareIcon,
  ArchiveIcon,
  CheckCheckIcon
} from './icons';

const SCOPES: ConversationScopeFilter[] = [
  'All',
  'Unread',
  'PatientFacility',
  'StaffContext',
  'Facility',
  'Direct',
  'Archived'
];

export const ChatDrawer: React.FC<WebChatDrawerProps> = ({
  isOpen,
  onClose,
  items,
  activeConversationId,
  onSelectConversation,
  selectedScope,
  onSelectScope,
  unreadFilterCount,
  searchQuery,
  onSearchChange,
  onNewConversation,
  connectionState = 'Connected',
  loading = false,
  error = null,
  className = ''
}) => {
  const resolvedUnreadFilterCount = useMemo(() => {
    if (typeof unreadFilterCount === 'number') {
      return Math.max(0, unreadFilterCount);
    }
    if (selectedScope === 'All' || selectedScope === 'Unread') {
      return items.reduce(
        (count, item) => (!item.isArchived && item.unreadCount > 0 ? count + 1 : count),
        0
      );
    }
    return 0;
  }, [items, selectedScope, unreadFilterCount]);

  if (!isOpen) return null;

  return (
    <aside
      className={`flex flex-col h-full w-full max-w-[380px] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 ${className}`}
      aria-label="Communications Workstation"
    >
      {/* Header */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Communications</h2>
          <div className="flex items-center gap-1.5">
            {onNewConversation && (
              <button
                type="button"
                onClick={onNewConversation}
                className="min-h-[44px] px-3 text-xs font-semibold rounded bg-teal-700 text-white hover:bg-teal-800 transition-colors"
                aria-label="Start new conversation"
              >
                + New
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Close drawer"
            >
              <CloseIcon size={18} />
            </button>
          </div>
        </div>

        {/* Offline / Reconnecting Banner */}
        {connectionState !== 'Connected' && (
          <div
            className={`p-2 mb-2 rounded text-xs flex items-center gap-1.5 ${
              connectionState === 'Reconnecting'
                ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200 border border-amber-300'
                : 'bg-red-100 dark:bg-red-950 text-red-800 dark:text-red-200 border border-red-300'
            }`}
            role="status"
          >
            {connectionState === 'Reconnecting' ? (
              <LoaderIcon size={14} className="animate-spin" />
            ) : (
              <AlertCircleIcon size={14} />
            )}
            <span>
              {connectionState === 'Reconnecting'
                ? 'Reconnecting to comms hub...'
                : 'Disconnected from comms'}
            </span>
          </div>
        )}

        {/* Search */}
        <div className="relative mb-3">
          <span className="absolute left-3 top-3 text-sm text-slate-400">Search</span>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search conversations..."
            className="w-full min-h-[44px] pl-9 pr-3 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700"
            aria-label="Search conversations"
          />
        </div>

        {/* Scope Tabs */}
        <div className="flex gap-1 overflow-x-auto pb-1" role="tablist">
          {SCOPES.map((scope) => {
            const isSelected = selectedScope === scope;
            const scopeLabel =
              scope === 'Unread'
                ? resolvedUnreadFilterCount > 0
                  ? `Unread (${resolvedUnreadFilterCount > 99 ? '99+' : resolvedUnreadFilterCount})`
                  : 'Unread'
                : scope === 'PatientFacility'
                  ? 'Triage'
                  : scope === 'StaffContext'
                    ? 'Care Team'
                    : scope;
            return (
              <button
                key={scope}
                type="button"
                role="tab"
                data-testid={`scope-chip-${scope}`}
                aria-selected={isSelected}
                onClick={() => onSelectScope(scope)}
                className={`min-h-[30px] px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                  isSelected
                    ? 'bg-teal-700 text-white font-semibold'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {scopeLabel}
              </button>
            );
          })}
        </div>
      </div>

      {/* Content States */}
      {loading ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-slate-400" role="status">
          <LoaderIcon size={24} className="animate-spin mb-2" />
          <p className="text-sm">Loading conversations...</p>
        </div>
      ) : error ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center" role="alert">
          <AlertCircleIcon size={32} className="mb-2 text-red-600" />
          <p className="text-sm font-semibold text-red-600 dark:text-red-400 mb-1">
            Error Loading Conversations
          </p>
          <p className="text-xs text-slate-500">{error}</p>
        </div>
      ) : items.length === 0 ? (
        selectedScope === 'Archived' ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-500">
            <ArchiveIcon size={32} className="mb-2 text-slate-400" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">
              No Archived Conversations
            </p>
            <p className="text-xs text-slate-400">No closed or archived conversations found.</p>
          </div>
        ) : selectedScope === 'Unread' ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-500">
            <CheckCheckIcon size={32} className="mb-2 text-teal-600 dark:text-teal-400" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">
              No Unread Conversations
            </p>
            <p className="text-xs text-slate-400">
              {searchQuery.trim()
                ? 'No unread conversations match your search.'
                : 'You are all caught up. No unread conversations.'}
            </p>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-500">
            <MessageSquareIcon size={32} className="mb-2 text-slate-400" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">
              No Conversations
            </p>
            <p className="text-xs text-slate-400 mb-4">No communication threads match this view.</p>
            {onNewConversation && (
              <button
                type="button"
                onClick={onNewConversation}
                className="min-h-[44px] px-4 rounded bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
              >
                Start Conversation
              </button>
            )}
          </div>
        )
      ) : (
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800" role="list">
          {items.map((item) => {
            const isActive = item.id === activeConversationId;
            const isUnread = !item.isArchived && item.unreadCount > 0;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`conversation-row-${item.id}`}
                onClick={() => onSelectConversation(item.id)}
                className={`w-full text-left p-3.5 min-h-[44px] transition-colors ${
                  isActive
                    ? 'bg-teal-50 dark:bg-teal-950/40 border-l-4 border-teal-700'
                    : isUnread
                      ? 'bg-slate-50 dark:bg-slate-800/40 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
                role="listitem"
                aria-current={isActive ? 'true' : undefined}
              >
                <div className="flex justify-between items-baseline mb-1 gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {isUnread && (
                      <span
                        data-testid={`unread-dot-${item.id}`}
                        className="inline-block w-2 h-2 rounded-full bg-teal-600 dark:bg-teal-400 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span
                      className={`text-sm truncate ${
                        isUnread ? 'font-bold' : 'font-normal'
                      } ${
                        isActive ? 'text-teal-700 dark:text-teal-400' : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {item.title}
                    </span>
                  </div>
                  {item.lastMessageAtUtc && (
                    <span
                      className={`text-xs ml-2 whitespace-nowrap ${
                        isUnread
                          ? 'font-semibold text-teal-700 dark:text-teal-400'
                          : 'font-normal text-slate-400'
                      }`}
                    >
                      {new Date(item.lastMessageAtUtc).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </span>
                  )}
                </div>

                {item.subtitle && (
                  <p className="text-xs font-medium text-teal-700 dark:text-teal-400 truncate mb-0.5">
                    {item.subtitle}
                  </p>
                )}

                {item.lastMessageSnippet && (
                  <p
                    className={`text-xs truncate mb-1.5 ${
                      isUnread
                        ? 'font-semibold text-slate-900 dark:text-slate-100'
                        : 'font-normal text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {item.lastMessageSnippet}
                  </p>
                )}

                <div className="flex items-center gap-1.5">
                  {item.isArchived && (
                    <span
                      data-testid={`badge-archived-${item.id}`}
                      className="px-1.5 py-0.5 rounded text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700"
                    >
                      Closed / Archived
                    </span>
                  )}
                  {item.isMuted && (
                    <span
                      data-testid={`badge-muted-${item.id}`}
                      className="px-1.5 py-0.5 rounded text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700"
                    >
                      Muted
                    </span>
                  )}
                  {item.isEmergency && (
                    <span className="px-1.5 py-0.5 rounded text-xs font-bold bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200 border border-red-200 dark:border-red-800">
                      Emergency
                    </span>
                  )}
                  {item.urgentCount !== undefined && item.urgentCount > 0 && !item.isEmergency && (
                    <span className="px-1.5 py-0.5 rounded text-xs font-bold bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200 border border-orange-200 dark:border-orange-800">
                      Urgent
                    </span>
                  )}
                  {isUnread && (
                    <span
                      data-testid={`unread-badge-${item.id}`}
                      className="ml-auto px-2 py-0.5 rounded-full text-xs font-bold bg-teal-700 text-white"
                    >
                      {item.unreadCount > 99 ? '99+' : item.unreadCount}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
};
