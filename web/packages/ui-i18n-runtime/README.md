# @dokod/ui-i18n-runtime

Host-agnostic i18n runtime helpers for shared dokod frontend packages.

This is a private workspace package consumed through its source exports.

Use it to compose reusable locale resources into one application-level runtime,
then scope that runtime for shared package surfaces when needed.

`createI18nRuntime` resolves keys from dictionaries with plural forms and
`{{param}}` interpolation; `createScopedI18nRuntime` reads one namespace of a
shared runtime.
