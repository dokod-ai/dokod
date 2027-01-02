import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import {
  parseCustomMCPPaste,
  type CustomMCPAuthMode,
  type CustomMCPProbe,
  type CustomMCPRequest,
  type CustomMCPServer,
  type CustomMCPTransport,
} from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Input } from "@dokod/ui-system/components/input";
import { preventImeSubmit } from "@dokod/ui-system/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@dokod/ui-system/components/select";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { ICustomMCP } from "../contract";

export type EditableServer = Pick<
  CustomMCPServer,
  "id" | "url" | "displayName" | "transport" | "authMode"
> & {
  headerNames?: readonly string[];
};

interface Props {
  open: boolean;
  onOpenChange(open: boolean): void;
  onCreated?(): void;
  server?: EditableServer;
  request?: CustomMCPRequest;
}

export function CustomMCPDialog(props: Props) {
  return props.open ? <CustomMCPForm {...props} /> : null;
}

type Mode = CustomMCPAuthMode | "keep";
const field = "flex min-w-0 flex-col gap-1.5 type-small";
const hint = "m-0 type-meta text-[var(--text-secondary)]";
type KeyScheme = "bearer" | "Authorization" | "X-API-Key" | "custom";

function CustomMCPForm({ server, request, onOpenChange, onCreated }: Props) {
  const { t } = useDokodI18n();
  const service = useService(ICustomMCP);
  const state = useSnapshot(service.store, { sync: true });
  const [url, setUrl] = useState(server?.url ?? request?.requestedUrl ?? "");
  const [name, setName] = useState(server?.displayName ?? request?.requestedName ?? "");
  const [transport, setTransport] = useState<CustomMCPTransport>(server?.transport ?? "auto");
  const [advanced, setAdvanced] = useState(!!server && server.transport !== "auto");
  const [probe, setProbe] = useState<CustomMCPProbe | null>();
  const [mode, setMode] = useState<Mode>(server || request?.serverId ? "keep" : "none");
  const [scheme, setScheme] = useState<KeyScheme>("bearer");
  const [customName, setCustomName] = useState("");
  const [key, setKey] = useState("");
  const [headers, setHeaders] = useState<{ name: string; value: string }[]>([]);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    service.clearActionError();
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [service]);

  const configuring = !!server || probe !== undefined;
  const replacing = !!(server || request?.serverId) && mode !== "keep";
  const authHeader = scheme === "custom" ? customName.trim() : scheme === "bearer" ? "Authorization" : scheme;
  const normalized = headers.map((h) => h.name.trim().toLowerCase()).filter(Boolean);
  const conflict =
    mode !== "keep" &&
    (new Set(normalized).size !== normalized.length ||
      (mode === "oauth" && normalized.includes("authorization")) ||
      (mode === "api_key" && normalized.includes(authHeader.toLowerCase())));
  const canSubmit =
    !pending &&
    !!url.trim() &&
    (!configuring ||
      ((!server ||
        (!!name.trim() &&
          (replacing || name.trim() !== server.displayName || transport !== server.transport))) &&
        (mode !== "api_key" || (!!key.trim() && !!authHeader)) &&
        (mode !== "oauth" || (!clientSecret && !probe?.requiresClientId) || !!clientId.trim()) &&
        !conflict &&
        (mode === "keep" || !headers.some((h) => !h.name.trim() && h.value))));

  function changeAddress(raw: string) {
    const parsed = parseCustomMCPPaste(raw);
    setUrl(parsed?.url ?? raw);
    setTransport(parsed?.transport ?? "auto");
    setName(parsed?.displayName ?? "");
    setHeaders(Object.entries(parsed?.headers ?? {}).map(([name, value]) => ({ name, value })));
    setError("");
  }

  async function submit(event: Pick<FormEvent, "preventDefault">, continueThread = true) {
    event.preventDefault();
    const signal = lifetime.current?.signal;
    if (!canSubmit || !signal || signal.aborted) return;
    setPending(true);
    setError("");
    try {
      if (!configuring) {
        const discovery = await service.probeServer(url.trim(), transport, signal);
        if (signal.aborted) return;
        // Some endpoints reject anonymous discovery until the user supplies headers.
        const result = "error" in discovery ? null : discovery;
        if ("error" in discovery) setError(discovery.error);
        setProbe(result);
        setName(name || result?.displayName || "");
        setAdvanced(!!headers.length || transport !== "auto" || !!result?.requiresClientId);
        if (!request?.serverId) {
          // Routing headers can accompany OAuth. Keep them in the extra header list.
          const authorization = headers.find((h) => /^authorization$/i.test(h.name));
          const credential = authorization ?? headers.find((h) => /^x-api-key$/i.test(h.name));
          if (credential) {
            const bearer = authorization && /^Bearer +/i.test(credential.value);
            setScheme(bearer ? "bearer" : authorization ? "Authorization" : "X-API-Key");
            setKey(bearer ? credential.value.replace(/^Bearer +/i, "") : credential.value);
            setHeaders(headers.filter((h) => h !== credential));
            setMode("api_key");
          } else {
            setMode(result?.oauthAvailable ? "oauth" : result?.authRequired ? "api_key" : "none");
          }
        }
        return;
      }
      const entries = headers.filter((h) => h.name.trim()).map((h) => [h.name.trim(), h.value]);
      if (mode === "api_key")
        entries.push([authHeader, scheme === "bearer" ? "Bearer " + key.trim() : key.trim()]);
      const auth =
        mode === "keep"
          ? {}
          : {
              authMode: mode,
              headers: entries.length ? Object.fromEntries(entries) : undefined,
              oauthClient:
                mode === "oauth" && clientId.trim()
                  ? { clientId: clientId.trim(), clientSecret: clientSecret || undefined }
                  : undefined,
            };
      let ok: boolean;
      if (server) {
        ok = await service.updateServer(
          server.id,
          {
            ...(name.trim() !== server.displayName && { displayName: name.trim() }),
            ...(transport !== server.transport && { transport }),
            ...auth,
          },
          { onAuthorized: onCreated },
        );
      } else if (request) {
        await service.approveRequest(request.id, continueThread, {
          displayName:
            request.serverId && name === request.requestedName ? undefined : name.trim() || undefined,
          transport: request.serverId && transport === "auto" ? undefined : transport,
          ...auth,
        });
        ok = !service.store.forms[request.id]?.error;
      } else {
        ok = await service.createServer({
          url: url.trim(),
          displayName: name.trim() || undefined,
          transport,
          ...auth,
        });
      }
      if (ok && !signal.aborted) {
        onOpenChange(false);
        onCreated?.();
      }
    } catch (e) {
      if (!signal.aborted)
        setError(e instanceof Error ? e.message : t("computers.customMcp.errors.connectFailed"));
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  const modeLabels = {
    none: t("computers.customMcp.panel.noLogin"),
    oauth: probe?.oauthAvailable ? t("computers.customMcp.panel.detectedOAuth") : "OAuth",
    api_key: "API Key",
    keep: t("computers.customMcp.panel.keep"),
  };
  const message = error || (configuring ? (request ? state.forms[request.id]?.error : state.actionError) : undefined);
  const authLabel = t("computers.customMcp.panel.auth");
  const sendLabel = t("computers.customMcp.panel.sendAs");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!pending || !configuring) onOpenChange(open);
      }}
    >
      <DialogContent
        className="dokod-dialog max-h-[90dvh] overflow-y-auto sm:max-w-[480px]"
        closeLabel={t("common.actions.close")}
      >
        <DialogHeader>
          <DialogTitle>
            {server
              ? t("common.actions.edit")
              : configuring
                ? t("computers.customMcp.panel.configure")
                : t("computers.customMcp.panel.addDialogTitle")}
          </DialogTitle>
          <DialogDescription className={configuring ? "break-all" : undefined}>
            {configuring ? url : t("computers.customMcp.panel.addDialogDesc")}
          </DialogDescription>
        </DialogHeader>
        <form
          onKeyDown={preventImeSubmit}
          onSubmit={(e) => void submit(e)}
          className="flex min-w-0 flex-col gap-4"
        >
          {!configuring ? (
            <label className={field}>
              {t("computers.customMcp.panel.urlLabel")}
              <Input
                autoFocus
                value={url}
                onChange={(e) => changeAddress(e.target.value)}
                placeholder="https://mcp.example.com/mcp"
                autoComplete="off"
                spellCheck={false}
                readOnly={!!request}
                disabled={pending}
              />
            </label>
          ) : (
            <>
              <label className={field}>
                {t("computers.customMcp.card.nameLabel")}
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={pending}
                  placeholder={t("computers.customMcp.panel.nameAutoPlaceholder")}
                />
              </label>
              <div className={field}>
                {authLabel}
                <Select
                  value={mode}
                  disabled={pending}
                  onValueChange={(v) => {
                    setMode(v as Mode);
                    setClientId("");
                    setClientSecret("");
                    setKey("");
                    if (v === "keep") setHeaders([]);
                    setAdvanced(
                      headers.length > 0 ||
                        transport !== "auto" ||
                        (v === "oauth" && !!probe?.requiresClientId),
                    );
                  }}
                >
                  <SelectTrigger className="w-full" aria-label={authLabel}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {server || request?.serverId ? (
                      <SelectItem value="keep">
                        {modeLabels.keep}
                        {server?.authMode ? " (" + modeLabels[server.authMode] + ")" : ""}
                      </SelectItem>
                    ) : null}
                    {(["oauth", "api_key", "none"] as const).map((value) => (
                      <SelectItem key={value} value={value}>
                        {modeLabels[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {probe && !probe.authRequired && mode === "none" ? (
                  <p className={hint}>
                    {t("computers.customMcp.panel.publicCatalog", { count: probe.toolCount })}
                  </p>
                ) : null}
                {mode === "oauth" && probe?.requiresClientId ? (
                  <p className={hint}>{t("computers.customMcp.errors.MCP_OAUTH_CLIENT_REQUIRED")}</p>
                ) : null}
                {replacing ? <p className={hint}>{t("computers.customMcp.panel.replace")}</p> : null}
                {server?.headerNames?.length ? (
                  <p className={hint + " break-all"}>{server.headerNames.join(", ")}</p>
                ) : null}
              </div>
              {mode === "api_key" ? (
                <>
                  <label className={field}>
                    API Key
                    <Input
                      type="password"
                      autoComplete="off"
                      value={key}
                      disabled={pending}
                      onChange={(e) => setKey(e.target.value)}
                    />
                  </label>
                  <div className={field}>
                    {sendLabel}
                    <Select
                      value={scheme}
                      disabled={pending}
                      onValueChange={(v) => setScheme(v as typeof scheme)}
                    >
                      <SelectTrigger className="w-full" aria-label={sendLabel}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="bearer">Authorization: Bearer</SelectItem>
                        <SelectItem value="Authorization">
                          {t("computers.customMcp.panel.rawAuthorization")}
                        </SelectItem>
                        <SelectItem value="X-API-Key">X-API-Key</SelectItem>
                        <SelectItem value="custom">{t("computers.customMcp.panel.customHeader")}</SelectItem>
                      </SelectContent>
                    </Select>
                    {scheme === "bearer" ? (
                      <p className={hint}>{t("computers.customMcp.panel.bearerHint")}</p>
                    ) : null}
                    {scheme === "custom" ? (
                      <Input
                        aria-label={t("computers.customMcp.panel.headerNamePlaceholder")}
                        placeholder={t("computers.customMcp.panel.headerNamePlaceholder")}
                        value={customName}
                        disabled={pending}
                        onChange={(e) => setCustomName(e.target.value)}
                      />
                    ) : null}
                  </div>
                </>
              ) : null}
              <div>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-expanded={advanced}
                  onClick={() => setAdvanced(!advanced)}
                >
                  {advanced ? t("common.actions.hideAdvanced") : t("common.actions.showAdvanced")}
                </Button>
              </div>
              {advanced ? (
                <fieldset
                  disabled={pending}
                  className="flex min-w-0 flex-col gap-3 border-t border-[var(--border-1)] pt-3"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="type-small">{t("computers.customMcp.panel.transportLabel")}</span>
                    <Select
                      value={transport}
                      onValueChange={(value) => setTransport(value as CustomMCPTransport)}
                      disabled={pending}
                    >
                      <SelectTrigger
                        size="md"
                        className="w-full"
                        aria-label={t("computers.customMcp.panel.transportLabel")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent align="end">
                        <SelectItem value="auto">{t("computers.customMcp.panel.transportAuto")}</SelectItem>
                        <SelectItem value="streamable_http">Streamable HTTP</SelectItem>
                        <SelectItem value="sse">SSE</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {mode !== "keep" ? (
                    <>
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center justify-between">
                          <span className="type-small">
                            {t("computers.customMcp.panel.customHeadersLabel")}
                          </span>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => setHeaders((prev) => [...prev, { name: "", value: "" }])}
                          >
                            {t("computers.customMcp.panel.addHeaderButton")}
                          </Button>
                        </div>
                        {headers.map((h, i) => (
                          <div key={i} className="flex items-center gap-2">
                            <Input
                              placeholder={t("computers.customMcp.panel.headerNamePlaceholder")}
                              value={h.name}
                              onChange={(e) =>
                                setHeaders((prev) =>
                                  prev.map((row, idx) =>
                                    idx === i ? { ...row, name: e.target.value } : row,
                                  ),
                                )
                              }
                            />
                            <Input
                              type="password"
                              placeholder={t("computers.customMcp.panel.headerValuePlaceholder")}
                              autoComplete="off"
                              value={h.value}
                              onChange={(e) =>
                                setHeaders((prev) =>
                                  prev.map((row, idx) =>
                                    idx === i ? { ...row, value: e.target.value } : row,
                                  ),
                                )
                              }
                            />
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={() => setHeaders((prev) => prev.filter((_, idx) => idx !== i))}
                            >
                              {t("common.actions.remove")}
                            </Button>
                          </div>
                        ))}
                      </div>
                      {mode === "oauth" ? (
                        <div className="flex flex-wrap gap-3">
                          <label className="flex min-w-48 flex-1 flex-col gap-1">
                            <span className="type-small">
                              {probe?.requiresClientId
                                ? "OAuth Client ID *"
                                : t("computers.customMcp.panel.oauthClientIdLabel")}
                            </span>
                            <Input
                              value={clientId}
                              onChange={(e) => setClientId(e.target.value)}
                              autoComplete="off"
                            />
                          </label>
                          <label className="flex min-w-48 flex-1 flex-col gap-1">
                            <span className="type-small">
                              {t("computers.customMcp.panel.oauthClientSecretLabel")}
                            </span>
                            <Input
                              type="password"
                              value={clientSecret}
                              onChange={(e) => setClientSecret(e.target.value)}
                              autoComplete="off"
                            />
                          </label>
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </fieldset>
              ) : null}
            </>
          )}
          {conflict || message ? (
            <WorkbenchError layout="compact" message={conflict ? t("computers.customMcp.panel.duplicateHeader") : message} />
          ) : null}
          <DialogFooter className="flex-wrap gap-2 pt-1">
            {configuring && !server && (!request || probe === null) ? (
              <Button
                type="button"
                variant="ghost"
                disabled={pending}
                onClick={() => {
                  setProbe(undefined);
                  setKey("");
                  setCustomName("");
                  setScheme("bearer");
                  setHeaders([]);
                  setClientId("");
                  setClientSecret("");
                  setAdvanced(false);
                  setError("");
                }}
              >
                {t("computers.customMcp.panel.back")}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              disabled={pending && configuring}
              onClick={() => onOpenChange(false)}
            >
              {t("common.actions.cancel")}
            </Button>
            {request && configuring && request.state === "pending" ? (
              <Button
                type="button"
                variant="secondary"
                disabled={!canSubmit}
                onClick={(e) => void submit(e, false)}
              >
                {t("computers.customMcp.card.connectOnly")}
              </Button>
            ) : null}
            <Button type="submit" disabled={!canSubmit}>
              {pending
                ? t("common.status.loading")
                : !configuring
                  ? t("computers.customMcp.panel.next")
                  : server
                    ? t("common.actions.save")
                    : request
                      ? t("computers.connectors.requestCard.connectAndContinue")
                      : t("computers.customMcp.panel.addAndConnect")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
