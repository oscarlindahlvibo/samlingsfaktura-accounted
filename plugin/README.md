# Plugin: collective-invoice

Source of the Accounted extension, laid out as in a self-hosted Accounted checkout whose code lives under `src/`.
If your checkout has the code at the repository root, drop the `src/` prefix.

| Here | Copy to |
| --- | --- |
| `src/extensions/general/collective-invoice/` | `extensions/general/collective-invoice/` |
| `src/components/extensions/general/CollectiveInvoiceWorkspace.tsx` | `components/extensions/general/` |
| `supabase/migrations/*.sql` | `supabase/migrations/` (new migrations, do not edit existing ones) |
| `messages-sv.json`, `messages-en.json` | merge the `collective_invoice` block into `messages/sv.json` and `messages/en.json` |

Then:

1. Add `collective-invoice` to `extensions.config.json` and run `npm run setup:extensions`.
2. Register the page route `/e/general/collective-invoice` and the nav row (under Sales, after Autogiro), gated on the extension being enabled.
3. Apply the two migrations, take a database backup first.
4. `npx vitest run extensions/general/collective-invoice` (112 unit tests).

The extension never imports from core internals beyond public helpers (`@/lib/invoices/pdf/*`, `@/lib/payments/swish`, the bookkeeping engine), and core runs without it.
