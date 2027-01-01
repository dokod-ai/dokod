import { useContext, useState } from "react";
import { ImageGenerateIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import type { ChoiceQuoteExcerpt, ChoiceQuoteMedia } from "../choiceQuoteHighlight";
import { useArtifactMediaLoader, usePreloadedCoverImage } from "./artifactMediaLoader";
import { AgentMarkdownArtifactContext, ArtifactFileIcon, artifactLoaderKey } from "./context";

/** A small preview in a slot of fixed height, so the card never moves while it loads. */
function ChoiceQuoteImage({
  image,
}: {
  image: Extract<ChoiceQuoteMedia, { kind: "image" }>;
}) {
  const { t } = useDokodI18n();
  const { artifactId, src } = image;
  const scope = useContext(AgentMarkdownArtifactContext)?.scopeId;
  const artifact = useArtifactMediaLoader({ id: artifactId, scope, requireImage: true });
  const [srcFailed, setSrcFailed] = useState(false);
  const displayUrl = artifactId
    ? (artifact.content?.previewUrl ?? artifact.content?.url)
    : src;
  const { isReady, markLoaded, evictCached } = usePreloadedCoverImage(displayUrl, {
    artifactKey: artifactLoaderKey(scope, artifactId),
  });
  const failed = artifactId
    ? artifact.failed || !artifact.canLoad
    : srcFailed || image.failed;
  const handleError = () => {
    evictCached();
    if (artifactId) artifact.handleMediaError();
    else setSrcFailed(true);
  };

  return (
    <span ref={artifact.attachRef} className="chat-choice-quote-card__image">
      {displayUrl && isReady && !failed ? (
        <img
          src={displayUrl}
          alt={t("common.chat.markdown.imageFallback")}
          referrerPolicy="no-referrer"
          onError={handleError}
        />
      ) : (
        <span
          className="chat-media-loading"
          data-media-kind="image"
          data-failed={failed ? "true" : undefined}
        >
          <span className="chat-image-placeholder">
            <ImageGenerateIcon aria-hidden size={16} />
            {failed ? <span>{t("common.chat.markdown.mediaUnavailable")}</span> : null}
          </span>
          {displayUrl && !failed ? (
            <img
              src={displayUrl}
              alt=""
              aria-hidden="true"
              className="chat-media-preload"
              referrerPolicy="no-referrer"
              onLoad={(event) => markLoaded(event.currentTarget)}
              onError={handleError}
            />
          ) : null}
        </span>
      )}
    </span>
  );
}

/** What stands next to the quote in the reply: a sentence, an image or a file. */
export function ChoiceQuoteContext({
  context,
}: {
  context: ChoiceQuoteExcerpt["before"];
}) {
  if (!context) return null;
  if (typeof context === "string") {
    return <span className="chat-choice-quote-card__context">{context}</span>;
  }
  if (context.kind === "image") {
    return <ChoiceQuoteImage key={context.artifactId ?? context.src} image={context} />;
  }
  return (
    <span className="chat-choice-quote-card__context chat-choice-quote-card__file">
      <ArtifactFileIcon name={context.name} size={14} />
      <span className="truncate">{context.name}</span>
    </span>
  );
}
