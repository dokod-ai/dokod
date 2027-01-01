# Avatar delivery contract

## Scope

This file applies to the shared `Avatar` primitive in this directory. Product capabilities may
consume it only through the stable `@dokod/ui-system/components/avatar` entrypoint.

## Usage

The caller provides a stable, accessible `label` and an image URL that the browser can use directly:

```tsx
<Avatar label={user.displayName} size={40} src={user.avatarUrl} />
```

By default, `Avatar` requests `src` unchanged and uses `referrerPolicy="no-referrer"`. When the
source contract requires it, the caller may override the referrer policy through `imageProps`. When
the caller knows that the URL supports image-delivery query parameters, it passes `transform`:

```tsx
<Avatar
  label={user.displayName}
  size={40}
  src={user.avatarUrl}
  transform={user.avatarClientTransform}
/>
```

When `transform` is true, `Avatar` does the following:

- measures the rendered avatar box;
- requests an image at twice the width and twice the height;
- rounds each requested dimension up to `32`, `48`, `64`, `96`, `128`, `192`, `256`, `384`, or `512`;
- sets `format=webp` and `fit=inside`;
- appends the delivery parameters without rewriting, reordering, or removing the source query string.

When `transform` is false or omitted, the component adds no delivery parameters. Even when
`transform` is true, `data:`, `blob:`, `file:`, relative, and other non-HTTP(S) sources stay
unchanged.

## URL contract

- `src` must already be directly consumable by the browser.
- In production, server-generated image previews are delivered through Cloud CDN and imgproxy.
- Append `width`, `height`, `format`, and `fit` only to URLs that declare support for client-side
  transformation. The server writes the imgproxy processing parameters into the signed path.
- The caller may pass `transform` only when its resource descriptor or delivery metadata declares
  support for client-side transformation.
- The caller must not pass a bucket, object key, storage credential, or business-specific resource
  locator to this component.
- Do not persist the generated transformed URL. Persist only the resource identity or original
  delivery URL that the service contract owns.

When transformed delivery fails, `Avatar` retries the unmodified `src` once. If the delivery service
provides an original URL that can be consumed on its own, pass it as `fallbackSrc`:

```tsx
<Avatar
  fallbackSrc={user.avatarFallbackUrl}
  label={user.displayName}
  src={user.avatarUrl}
/>
```

If the unmodified URL also fails, `Avatar` tries `fallbackSrc` and then uses the requested initial or
empty fallback.

## Component boundary

Identity lookup, API calls, authorization, signing, storage selection, and resource lifecycle
management stay in the host or the service. This primitive owns only render sizing, URL derivation,
image loading, and the visual fallback.

Never add:

- calls to any control-plane/server, account, daemon, Electron, router, or application store;
- bucket or object-key parsing;
- user-specific caches or persistence;
- business copy or identity-resolution rules.

## Required tests

When you change this component, cover:

- 2x sizing and bucket selection;
- the WebP and `fit=inside` query parameters;
- preservation of unrelated query parameters;
- the response to rendered-size updates through `ResizeObserver`;
- the default original mode and non-HTTP(S) sources;
- transformed-image failure, the original retry, and the final fallback.

Run:

```bash
cd web && corepack pnpm verify
```
