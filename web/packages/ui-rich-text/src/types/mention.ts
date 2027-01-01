export interface RichTextMentionIdentity {
  providerId: string;
  entityId: string;
  label: string;
  scope?: Readonly<Record<string, string>>;
}

export interface RichTextMentionRenderActions {
  readonly editable: boolean;
  readonly remove: () => void;
}

export interface RichTextMentionPresentation {
  /** Identity image; generic entity/file images should keep using iconUrl. */
  avatar?: {
    url?: string;
    fallbackUrl?: string;
    clientTransform?: boolean;
  };
  agentProviderId?: string;
  agentIconUrl?: string;
  iconUrl?: string;
  thumbnailUrl?: string;
  subtitle?: string;
  description?: string;
  participant?: string;
  status?: string;
  statusDataStatus?: string;
  statusLabel?: string;
  statusPulse?: string;
  userAvatarPlaceholderUrl?: string;
}

export interface RichTextMentionAttrs extends RichTextMentionIdentity {
  trigger: "@";
  presentation?: RichTextMentionPresentation;
}
