import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "../../../shared/errors";
import {
  peekHtmlPreviewEndpoint,
  resolveHtmlPreviewEndpoint,
  validateHtmlPreviewTarget,
} from "../../../shared/htmlPreview";
import { useDokodI18n } from "../../../i18n";

/**
 * The address of the page that shows an HTML file in the preview panel: known at once when the web
 * config is loaded, otherwise after loading it.
 */
export function useHtmlPreviewAddress({
  htmlTargetKey,
  htmlMode,
  url,
  sizeBytes,
}: {
  /** The file link and its reload count; empty when the panel shows no HTML. */
  htmlTargetKey: string;
  htmlMode: boolean;
  url: string;
  sizeBytes?: string | number;
}) {
  const { t } = useDokodI18n();
  const [asyncHtmlState, setAsyncHtmlState] = useState<{
    key: string;
    endpoint: string;
    loading: boolean;
    error: string;
  }>({ key: "", endpoint: "", loading: false, error: "" });
  const syncHtmlResolution = useMemo(() => {
    if (!htmlMode || !url) return null;
    const candidate = peekHtmlPreviewEndpoint();
    if (!candidate) return null;
    try {
      validateHtmlPreviewTarget(candidate, url, sizeBytes);
      return { endpoint: candidate, error: "" };
    } catch (err) {
      return {
        endpoint: "",
        error: errorMessage(err, t("workspaces.preview.attachment.htmlEndpointUnavailable")),
      };
    }
  }, [htmlMode, sizeBytes, t, url]);

  useEffect(() => {
    if (!htmlMode || !url || syncHtmlResolution !== null) {
      return;
    }
    const controller = new AbortController();
    const key = htmlTargetKey;
    setAsyncHtmlState({ key, endpoint: "", loading: true, error: "" });
    void resolveHtmlPreviewEndpoint(controller.signal)
      .then((endpoint) => {
        if (controller.signal.aborted) return;
        validateHtmlPreviewTarget(endpoint, url, sizeBytes);
        setAsyncHtmlState({ key, endpoint, loading: false, error: "" });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setAsyncHtmlState({
          key,
          endpoint: "",
          loading: false,
          error: errorMessage(err, t("workspaces.preview.attachment.htmlEndpointUnavailable")),
        });
      });
    return () => controller.abort();
  }, [htmlMode, htmlTargetKey, sizeBytes, syncHtmlResolution, t, url]);

  const resolvedHtmlEndpoint = syncHtmlResolution
    ? syncHtmlResolution.endpoint
    : asyncHtmlState.key === htmlTargetKey
      ? asyncHtmlState.endpoint
      : "";
  const resolvedHtmlInitError = syncHtmlResolution
    ? syncHtmlResolution.error
    : asyncHtmlState.key === htmlTargetKey
      ? asyncHtmlState.error
      : "";
  const htmlActive = htmlMode && Boolean(url) && (syncHtmlResolution !== null || asyncHtmlState.key === htmlTargetKey);
  const htmlLoading =
    htmlMode &&
    Boolean(url) &&
    syncHtmlResolution === null &&
    (asyncHtmlState.key !== htmlTargetKey || asyncHtmlState.loading);
  const htmlError = htmlActive ? resolvedHtmlInitError : "";

  return { resolvedHtmlEndpoint, htmlActive, htmlLoading, htmlError };
}
