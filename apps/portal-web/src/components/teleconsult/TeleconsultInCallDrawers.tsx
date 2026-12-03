"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { CallStageParticipant, ThreadMessage } from "@clinicez/comms-sdk/web-ui";
import {
  AlertCircle,
  Check,
  CheckCheck,
  Eye,
  EyeOff,
  Lock,
  Mic,
  MicOff,
  MonitorUp,
  Send,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";

function extractInitials(name?: string | null): string {
  if (!name) return "??";
  const cleaned = name
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/^(dr|dra|prof|mr|mrs|ms|mx)\.\s+/i, "")
    .trim();
  const parts = cleaned.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return "??";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatMessageTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export interface PortalInCallChatDrawerProps {
  conversationId?: string;
  conversationTitle?: string;
  conversationScope?: string;
  showHeader?: boolean;
  messages: ThreadMessage[];
  currentUserId: string;
  privacyBlurEnabled: boolean;
  onTogglePrivacyBlur: () => void;
  onSendMessage: (text: string, isInternal: boolean) => Promise<void>;
  onResendMessage: (messageId: string) => Promise<void>;
  onClose?: () => void;
  canWriteInternalNotes?: boolean;
}

export const PortalInCallChatDrawer: React.FC<PortalInCallChatDrawerProps> = ({
  showHeader = true,
  messages,
  currentUserId,
  privacyBlurEnabled,
  onTogglePrivacyBlur,
  onSendMessage,
  onResendMessage,
  onClose,
  canWriteInternalNotes = false,
}) => {
  const [inputText, setInputText] = useState("");
  const [isInternal, setIsInternal] = useState(false);
  const [hoveredMessageId, setHoveredMessageId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSendMessage(trimmed, isInternal);
      setInputText("");
      setIsInternal(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className={
        showHeader
          ? "fixed inset-0 z-40 sm:static sm:z-auto w-full sm:w-80 lg:w-96 sm:border-l border-border bg-card text-card-foreground flex flex-col h-full pb-[env(safe-area-inset-bottom)] sm:pb-0"
          : "flex-1 min-h-0 flex flex-col bg-card text-card-foreground"
      }
    >
      {/* Header (rendered when standalone; TeleconsultGuestFlow renders canonical header directly) */}
      {showHeader && (
        <>
          <div className="flex items-center justify-between gap-2 px-4 py-3 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-sm font-semibold text-foreground truncate">Messages</h2>
              <Badge variant="secondary" className="text-xs font-medium">
                In-Call
              </Badge>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Button
                type="button"
                variant={privacyBlurEnabled ? "secondary" : "ghost"}
                size="icon-sm"
                data-testid="btn-toggle-privacy-blur"
                onClick={onTogglePrivacyBlur}
                aria-pressed={privacyBlurEnabled}
                aria-label={privacyBlurEnabled ? "Turn off privacy blur" : "Turn on privacy blur"}
                title={privacyBlurEnabled ? "Show messages" : "Blur messages"}
                className="cursor-pointer"
              >
                {privacyBlurEnabled ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </Button>
              {onClose && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={onClose}
                  aria-label="Close messages"
                  title="Close messages"
                  className="cursor-pointer"
                >
                  <X className="size-4" />
                </Button>
              )}
            </div>
          </div>
          <Separator />
        </>
      )}

      {/* Messages List */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3 bg-muted/20">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4 gap-2">
            <div className="size-10 rounded-full bg-muted border border-border flex items-center justify-center text-muted-foreground">
              <Lock className="size-4" />
            </div>
            <p className="text-sm font-semibold text-foreground">Private In-Call Chat</p>
            <p className="text-xs text-muted-foreground max-w-xs">
              Messages shared here stay private between you and your clinician during this visit.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMe = Boolean(msg.senderId)
              ? msg.senderId === currentUserId
              : msg.senderType === "Patient";
            const isPeeking = hoveredMessageId === msg.id;
            const isObscured = privacyBlurEnabled && !isPeeking;
            const isInternalNote = msg.visibility === "Internal";

            if (isInternalNote) {
              return (
                <div
                  key={msg.id}
                  onMouseEnter={() => setHoveredMessageId(msg.id)}
                  onMouseLeave={() => setHoveredMessageId(null)}
                  className="rounded-xl border border-border bg-muted/60 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline" className="text-xs">
                      <Lock className="size-3" />
                      Internal Note
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {formatMessageTime(msg.clientSentAtUtc)}
                    </span>
                  </div>
                  <p className={`text-sm text-foreground leading-relaxed ${isObscured ? "blur-sm select-none" : ""}`}>
                    {msg.contentText}
                  </p>
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                onMouseEnter={() => setHoveredMessageId(msg.id)}
                onMouseLeave={() => setHoveredMessageId(null)}
                className={`flex items-end gap-2 ${isMe ? "justify-end" : "justify-start"}`}
              >
                {!isMe && (
                  <Avatar className="size-7 border border-border shrink-0">
                    <AvatarFallback className="bg-muted text-foreground text-xs font-semibold">
                      {extractInitials(msg.senderDisplayName)}
                    </AvatarFallback>
                  </Avatar>
                )}

                <div className={`flex flex-col max-w-[80%] gap-1 ${isMe ? "items-end" : "items-start"}`}>
                  {!isMe && (
                    <span className="text-xs text-muted-foreground px-1">
                      {msg.senderDisplayName}
                    </span>
                  )}

                  <div
                    className={`px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap transition-colors ${
                      isMe
                        ? "bg-primary text-primary-foreground rounded-br-sm"
                        : "bg-card text-foreground border border-border rounded-bl-sm"
                    }`}
                  >
                    <span className={isObscured ? "blur-sm select-none" : ""}>
                      {msg.contentText}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
                    <span>{formatMessageTime(msg.clientSentAtUtc)}</span>
                    {isMe && msg.state === "Received" && (
                      <span className="inline-flex items-center gap-0.5 text-primary font-medium">
                        <CheckCheck className="size-3.5" />
                        Delivered
                      </span>
                    )}
                    {isMe && msg.state === "Waiting" && (
                      <span className="inline-flex items-center gap-0.5">
                        <Check className="size-3.5" />
                        Sent
                      </span>
                    )}
                    {isMe && msg.state === "NotReceived" && (
                      <span className="inline-flex items-center gap-1 text-destructive">
                        <AlertCircle className="size-3.5" />
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => void onResendMessage(msg.id)}
                          className="h-5 px-1.5 text-xs text-destructive"
                        >
                          Resend
                        </Button>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      <Separator />

      {/* Composer */}
      <form onSubmit={(e) => void handleSubmit(e)} className="p-3 bg-card shrink-0 space-y-2">
        {canWriteInternalNotes && (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant={isInternal ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setIsInternal((prev) => !prev)}
              className="cursor-pointer"
            >
              <Lock className="size-3" />
              {isInternal ? "Internal Note: Active" : "Internal Note"}
            </Button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={isInternal ? "Write internal note..." : "Type a message..."}
            rows={1}
            aria-label="Message text input"
            className="min-h-9 max-h-24 resize-none text-sm bg-muted/40 border-border"
          />
          <Button
            type="submit"
            variant="default"
            size="icon"
            disabled={!inputText.trim() || isSubmitting}
            aria-label="Send message"
            title="Send message"
            className="shrink-0 cursor-pointer"
          >
            <Send className="size-4" />
          </Button>
        </div>
      </form>
    </div>
  );
};

const AnimatedSidebarMic: React.FC<{ active: boolean; speaking?: boolean }> = ({
  active,
  speaking = false,
}) => {
  if (!active) {
    return (
      <span className="inline-flex size-6 items-center justify-center rounded-full">
        <MicOff className="size-4 text-muted-foreground" aria-label="Microphone muted" />
      </span>
    );
  }
  return (
    <span
      data-speaking={speaking ? "true" : "false"}
      className="inline-flex size-6 items-center justify-center text-primary"
      aria-label={speaking ? "Speaking" : "Microphone active"}
    >
      <Mic
        className={`size-4 transition-transform duration-150 ${
          speaking ? "[&_rect]:fill-current animate-pulse scale-105" : ""
        }`}
      />
    </span>
  );
};

export interface PortalParticipantsSidebarProps {
  selfName: string;
  participantName: string;
  participants: CallStageParticipant[];
  hasRemoteParticipant: boolean;
  isMicEnabled: boolean;
  isCameraEnabled: boolean;
  isScreenSharing: boolean;
  isLocalSpeaking?: boolean;
  onClose: () => void;
}

export const PortalParticipantsSidebar: React.FC<PortalParticipantsSidebarProps> = ({
  selfName,
  participantName,
  participants,
  hasRemoteParticipant,
  isMicEnabled,
  isCameraEnabled,
  isScreenSharing,
  isLocalSpeaking = false,
  onClose,
}) => {
  const deduplicatedRemotes = useMemo(() => {
    const seen = new Set<string>();
    const list: CallStageParticipant[] = [];
    for (const p of participants) {
      if (p.isLocal) continue;
      if (seen.has(p.identity)) continue;
      seen.add(p.identity);
      list.push(p);
    }
    return list;
  }, [participants]);

  const localRole = useMemo(
    () => participants.find((p) => p.isLocal)?.role,
    [participants],
  );

  const totalCount =
    participants.length > 0 ? 1 + deduplicatedRemotes.length : hasRemoteParticipant ? 2 : 1;

  return (
    <div className="flex flex-col h-full bg-card text-card-foreground">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 shrink-0">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">Participants</h2>
          <Badge variant="secondary" className="text-xs font-semibold">
            {totalCount}
          </Badge>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          data-testid="btn-close-participants"
          onClick={onClose}
          aria-label="Close participants roster"
          title="Close participants"
          className="cursor-pointer"
        >
          <X className="size-4" />
        </Button>
      </div>

      <Separator />

      {/* Attendees List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-muted/20">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          In Room
        </p>

        {/* Local Self */}
        <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-border bg-card">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar className="size-8 shrink-0">
              <AvatarFallback className="bg-primary text-primary-foreground text-xs font-semibold">
                {extractInitials(selfName)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-medium text-foreground truncate">{selfName} (You)</p>
              <div className="flex flex-wrap items-center gap-1">
                <Badge variant="secondary" className="text-xs">
                  In call
                </Badge>
                {localRole && (
                  <Badge variant="outline" className="text-xs">
                    {localRole}
                  </Badge>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <AnimatedSidebarMic active={isMicEnabled} speaking={isLocalSpeaking} />
            {isCameraEnabled ? (
              <Video className="size-4 text-primary" aria-label="Camera active" />
            ) : (
              <VideoOff className="size-4 text-muted-foreground" aria-label="Camera off" />
            )}
            {isScreenSharing && (
              <MonitorUp className="size-4 text-primary" aria-label="Screen sharing active" />
            )}
          </div>
        </div>

        {/* Remote Participants */}
        {deduplicatedRemotes.length > 0 ? (
          deduplicatedRemotes.map((p) => {
            const isWaiting = p.status === "Waiting to join";
            const micActive = Boolean(
              p.isMicActive ?? (p as { isMicEnabled?: boolean }).isMicEnabled
            );
            const camActive = Boolean(
              p.isCameraActive ?? (p as { isCameraEnabled?: boolean }).isCameraEnabled
            );
            return (
              <div
                key={p.identity}
                className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-border bg-card"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar className="size-8 border border-border shrink-0">
                    <AvatarFallback className="bg-muted text-foreground text-xs font-semibold">
                      {extractInitials(p.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium text-foreground truncate">{p.name}</p>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge
                        variant={isWaiting ? "outline" : "secondary"}
                        className="text-xs"
                      >
                        {p.status || "In call"}
                      </Badge>
                      {p.role && (
                        <Badge variant="outline" className="text-xs">
                          {p.role}
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <AnimatedSidebarMic active={micActive} speaking={Boolean(p.isSpeaking)} />
                  {camActive ? (
                    <Video className="size-4 text-primary" aria-label="Camera active" />
                  ) : (
                    <VideoOff className="size-4 text-muted-foreground" aria-label="Camera off" />
                  )}
                  {p.isScreenSharing && (
                    <MonitorUp className="size-4 text-primary" aria-label="Screen sharing active" />
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-border bg-card">
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar className="size-8 border border-border shrink-0">
                <AvatarFallback className="bg-muted text-foreground text-xs font-semibold">
                  {extractInitials(participantName)}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium text-foreground truncate">{participantName}</p>
                <Badge variant={hasRemoteParticipant ? "secondary" : "outline"} className="text-xs">
                  {hasRemoteParticipant ? "In call" : "Waiting to join"}
                </Badge>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {hasRemoteParticipant ? (
                <Mic className="size-4 text-primary" aria-label="Microphone active" />
              ) : (
                <MicOff className="size-4 text-muted-foreground" aria-label="Microphone muted" />
              )}
              {hasRemoteParticipant ? (
                <Video className="size-4 text-primary" aria-label="Camera active" />
              ) : (
                <VideoOff className="size-4 text-muted-foreground" aria-label="Camera off" />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
