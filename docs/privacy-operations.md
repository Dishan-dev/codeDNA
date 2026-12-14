# Publishing CodeDNA's privacy information

The product has public `/docs` and `/privacy` pages. Both remain available when developer mode closes the rest of the app. The landing page, Explore, Projects, and repository sidebar link to them. Hosted import entry points link directly to the source-code disclosure.

## Operator details

Set these public details in the web deployment environment:

| Variable | Value to supply |
| --- | --- |
| `CODEDNA_OPERATOR_NAME` | The actual person or legal entity responsible for this deployment. |
| `CODEDNA_OPERATOR_COUNTRY` | The operator's country of establishment. |
| `CODEDNA_PRIVACY_EMAIL` | A monitored address for private enquiries and data requests. |

Do not put credentials in these fields: their values are displayed publicly. Redeploy after changing deployment environment variables. The privacy route reads them on the server. Until all three are present and the email has a valid shape, the page displays a draft notice and requests that search engines not index it. Setting them removes that draft indicator; it is not an automatic legal compliance check.

Review the policy's purposes, legal bases, providers, international processing, and rights against the actual operating entity and markets before finalizing it. Add any jurisdiction-specific information that applies, including an address, representative, or regulator contact where required. The source of the notice is `apps/web/app/privacy/page.tsx`; update its revision date when practices change.

## Practices verified in this release

| Area | Actual behavior | Source |
| --- | --- | --- |
| Hosted imports | Public repository files are downloaded, analyzed, and included in a bundle. The bundle API requires no login. | `apps/web/lib/server/github-import.ts`, `apps/web/app/api/github/bundle/[id]/route.ts` |
| Import cache | Vercel Runtime Cache entries are set to expire after about one day. Single-server installs use memory and temporary files. The ten-minute reuse window controls repeated imports. | `apps/web/lib/server/github-import.ts`, `apps/web/lib/server/github-bundle-cache.ts` |
| Rate limits | Forwarded IP address used as the visitor key; timestamps and keys remain in process memory with pruning on use. | `apps/web/app/api/github/import/route.ts`, `apps/web/lib/server/github-import.ts` |
| Progress and recent projects | IndexedDB and local storage. Removing a project card does not remove its lessons, tokens, or server cache. | `apps/web/lib/progress-store.ts`, `apps/web/lib/projects.ts` |
| GitHub sign-in | Ten-minute HttpOnly state cookie; server exchanges the authorization code and hands the user token to the browser. | `apps/web/app/api/github/auth/` |
| GitHub QA | Tokens stored in browser session/local storage; the results proxy receives a token and reads reports/screenshots in request memory. | `apps/web/lib/github-qa.ts`, `apps/web/lib/server/github-qa.ts` |
| AI | Optional local helper sends the consent dialog's context to Anthropic. Separate wording can use Anthropic or local Ollama. AI exploration sends page context. | `apps/web/components/ai-helper.tsx`, `apps/cli/src/ai.ts`, `packages/node/src/explain.ts` |
| Analytics | No advertising or product analytics integration found in the application source during this review. | `apps/web/app/layout.tsx`, source search across `apps/` and `packages/` |

Do not describe hosted imports as “code never leaves your computer,” public bundles as private, or the cache as automatically deleted after ten minutes. Local-only statements must preserve the exceptions for optional AI, remote testing, and integrations.

## Deployment details to confirm

- Check Vercel runtime/request-log retention for the actual plan and any log drains. The app cannot infer this from source. Document a concrete duration when agreed; do not promise one that is not enforced.
- Check deployment-level analytics or injected scripts before publishing the no-product-analytics statement. If added, update the notice and implement the choices required for the deployment's users before collecting optional analytics.
- Choose and implement a hosted-bundle retention period if the product needs a guaranteed deletion deadline. The current notice deliberately describes the existing cache rather than inventing that guarantee.
- Confirm the contact mailbox works and who handles requests. Identify the relevant public repo, deployment, support record, or log entry without requesting tokens or passwords. Browser-only data must be cleared by its owner; server caches and provider records are separate.

For a removal request, inspect every relevant deployment/cache instance and any configured external log storage. An in-memory bundle can remain after its temporary file is removed. Replacing a deployment may clear memory, but does not prove that other instances, files, logs, GitHub artifacts, or third-party copies were deleted. Do not promise erasure until the actual stores are checked. The product currently has no server-side deletion API or import suppression list; a public repo can be imported again.

## References checked on 8 December 2026

- [ICO: information to include in a privacy notice](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/the-right-to-be-informed/what-privacy-information-should-we-provide/) — identity/contact, purposes, retention, recipients, and rights. Applicability depends on the operator and users; this is a drafting reference, not a claim of compliance.
- [Vercel runtime logs](https://vercel.com/docs/logs/runtime) and [Vercel privacy notice](https://vercel.com/legal/privacy-notice) — hosting/logging information must match the deployed account configuration.
- [GitHub privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) — provider information for repository access, authorization, and Actions.

Recheck this document and the public policy when adding accounts, payments, analytics, private imports, durable storage, new AI providers, or new data flows.
