import type { Metadata } from 'next';
import { DocLink, PublicDocument, type DocumentSection } from '@/components/public-document';
import { privacyDetails } from '@/lib/server/privacy';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return { title: 'Privacy policy', description: 'How CodeDNA handles repository code, browser storage, GitHub connections, optional AI, and your privacy choices.', robots: { index: privacyDetails().ready, follow: true } };
}

export default function PrivacyPage() {
  const details = privacyDetails();
  const sections: DocumentSection[] = [
    { id: 'scope', title: 'Who this policy covers', content: <>
      <p>This policy describes CodeDNA’s hosted website, local command-line tool, and VS Code integration. It explains the data used to provide maps, lessons, and testing features. A separately hosted copy may use a different operator, hosting provider, or configuration.</p>
      {details.operator ? <p><strong>Operator:</strong> {details.operator}{details.country ? `, ${details.country}` : ''}. See <DocLink href="#contact">Contact and requests</DocLink> for privacy enquiries.</p> : <p>The operator’s identity and privacy contact must be confirmed before this draft becomes the published policy.</p>}
      <p>You can explore starter apps without creating a CodeDNA account. Connecting GitHub and enabling AI are optional features with additional data use.</p>
    </> },
    { id: 'repository-data', title: 'Repository code and imports', content: <>
      <p><strong>Hosted GitHub imports.</strong> We receive the repository URL you submit, fetch supported files from its public default branch, and analyze them on the server. This includes source code, file paths, repository identifiers, and supported project configuration and README files. Those files may contain personal information, such as names or email addresses written into the source.</p>
      <p>Importing reads the repository; it does not install or execute its code. We generate a bundle containing source excerpts, maps, lessons, and diagnostics. Vercel deployments keep it in the shared Runtime Cache. Single-server installs use memory and temporary storage. <strong>Imported bundles are accessible without authentication to anyone who knows or guesses the repository’s CodeDNA URL while the cache exists.</strong> Hosted imports are for public repositories.</p>
      <p><strong>Local analysis.</strong> The CLI and extension read the selected project on your computer. The local server provides its bundle to your browser through localhost. Local analysis does not upload that bundle to CodeDNA’s hosted server. Environment files, ignored paths, build output, and symlinks are excluded from the local snapshot. Data embedded in supported source files can still appear in maps, lessons, or reports.</p>
      <p>Optional AI, GitHub Actions, and browser tests can transmit information as described below. Do not include secrets or personal data that you are not entitled to process.</p>
    </> },
    { id: 'browser-storage', title: 'Browser storage and cookies', content: <>
      <p>CodeDNA uses browser storage to provide the features you choose. Learning progress and preferences are not synchronized to a CodeDNA account.</p>
      <div role="region" aria-label="Browser storage details" tabIndex={0} className="overflow-x-auto rounded-xl border border-line focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
        <table className="w-full min-w-[540px] text-left text-[13px] leading-6">
          <caption className="sr-only">What CodeDNA stores in your browser, why, and for how long</caption>
          <thead className="bg-surface text-ink"><tr><th scope="col" className="p-4">Information</th><th scope="col" className="p-4">Purpose and storage</th><th scope="col" className="p-4">Duration</th></tr></thead>
          <tbody className="divide-y divide-line">
            {[
              ['Learning progress', 'IndexedDB, with a local storage fallback, to resume lessons.', 'Until you clear site data or the browser removes it.'],
              ['Projects, preferences, and loaded reports', 'Local storage for recent projects, map settings, test URLs, journey edits, and reports you load.', 'Until removed through the relevant control, cleared as site data, or evicted by the browser.'],
              ['GitHub connection', 'GitHub App tokens in local storage; pasted tokens in session storage, or local storage when you choose to remember them.', 'Until disconnected or cleared. App tokens are rejected locally after their recorded expiry; expired stored values are removed when the connection is checked.'],
              ['AI consent', 'Session storage when you choose to remember approval for the local AI helper.', 'For the tab’s browser session; browser session restoration may preserve it.'],
              ['GitHub sign-in cookie', 'The HttpOnly codedna_gh_auth cookie checks the authorization round trip and remembers the return page.', 'Up to 10 minutes; cleared on the callback.'],
              ['Hosted testing cookie', 'An HttpOnly cookie links this browser to its website verifications.', 'Up to 30 days.'],
            ].map(([information, purpose, duration]) => <tr key={information}><th scope="row" className="p-4 align-top font-medium text-ink">{information}</th><td className="p-4 align-top">{purpose}</td><td className="p-4 align-top">{duration}</td></tr>)}
          </tbody>
        </table>
      </div>
      <p>This release’s application code does not include advertising trackers or product analytics scripts. Fonts are served with the app rather than fetched from Google by visitors’ browsers. Hosting diagnostics and any separately configured deployment integrations are distinct from these browser features.</p>
    </> },
    { id: 'github-testing', title: 'GitHub connections and testing', content: <>
      <p>If you connect the GitHub App, CodeDNA’s server exchanges GitHub’s authorization code for a token and returns the token to your browser. The application does not save that token in its server-side bundle cache. If you paste a token instead, it is stored in the browser according to your remember choice.</p>
      <p>Your browser sends the token to GitHub to check access, start the configured QA workflow, and poll its status. To retrieve results, it also sends the token, repository identifier, and run ID to CodeDNA’s server. The server downloads and reads the report and screenshots, returns them to your browser, and does not deliberately persist the token or downloaded artifact.</p>
      <p>Repository tests run on your computer or in your GitHub Actions environment. Reports, screenshots, request details, page content, and test values can include personal information. Full tests can submit data to the target app. Test accounts are handled by your local or CI configuration; they are not needed for a normal public-repo import. GitHub and the target application also process requests under their own policies.</p>
      <p>Deployed-site checks send the URL to the configured Playwright runner, which opens pages on the approved site. CodeDNA returns page paths and the outcomes of the checks. The hosted check leaves forms unsubmitted.</p>
      <p>When self-service verification is configured, CodeDNA uses a shared Redis store for the verification code, its association with your browser and site, and usage counters. Pending codes expire after 30 minutes and verified sites expire after 30 days. Shared testing counters use hashed keys for their 15-minute window.</p>
    </> },
    { id: 'ai', title: 'Optional AI providers', content: <>
      <p>Core analysis and lesson generation work without an AI provider. The local AI helper is off by default. When enabled, it sends the traced facts and any learner message shown in the consent dialog to Gemini, Anthropic, or Ollama on your computer. The facts can include file names and line numbers. CodeDNA hides recognizable credentials before sending. Remembering approval allows later requests in that tab without repeating the dialog.</p>
      <p>When the operator enables hosted explanations, the hosted server can send the traced facts from a starter or public GitHub project and any learner message shown in the consent dialog to Google Gemini. The deployment supplies the provider key. The hosted service keeps a short-lived request count and may reuse answers in memory. Gemini’s handling of those requests is covered by the <DocLink href="https://ai.google.dev/gemini-api/terms">Gemini API terms</DocLink>.</p>
      <p>AI wording is separately enabled and sends structured facts to the provider you choose. Google Gemini is used first when its key is set. You can choose Anthropic or a local Ollama service. Wording for a confirmed QA failure uses facts such as the recorded step, HTTP status, file location, and field names. That request leaves out raw errors, code excerpts, query values, and submitted values. Answers are kept in your project’s git-ignored <code>.codedna/ai-cache.json</code> file. AI-assisted browser exploration separately can send visible page text, control names, and errors to your chosen provider. These transfers use your configured local or CI environment. API keys are read from your environment and are not stored or logged by CodeDNA.</p>
      <p>To turn AI off, set <code>CODEDNA_AI=off</code>, remove your key, or switch off AI wording and the AI helper on the More page. CodeDNA then uses its own wording everywhere.</p>
      <p>Review the displayed context and your provider’s terms before sending data. CodeDNA does not control a provider’s retention or training practices. See <DocLink href="https://privacy.claude.com/en/">Anthropic’s privacy information</DocLink> and the <DocLink href="https://ai.google.dev/gemini-api/terms">Gemini API terms</DocLink>. Turning AI off stops future optional requests; it does not delete data already received by a provider.</p>
    </> },
    { id: 'service-data', title: 'Service operation and sharing', content: <>
      <p>The hosted service receives technical request information, including IP addresses, requested URLs, timestamps, and error information. The import service uses a forwarded IP address, where available, for per-visitor rate limits. Hosting infrastructure may keep request and runtime logs to operate, secure, and diagnose the service.</p>
      <p>We use information to deliver the features you request, prevent abuse, investigate failures, and respond to support enquiries. Where applicable law requires a legal basis, requested services rely on performance of the service arrangement; security and reliability rely on legitimate interests; optional processing that requires consent relies on your consent. You can decline optional connections and AI features.</p>
      <p>CodeDNA does not sell personal information or use it for advertising. Providers involved in selected features include:</p>
      <ul><li><strong>Vercel:</strong> hosting and request processing for the CodeDNA-hosted website. <DocLink href="https://vercel.com/legal/privacy-notice">Vercel privacy notice</DocLink>.</li><li><strong>GitHub:</strong> repository downloads, optional authorization, workflows, and artifacts. <DocLink href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub privacy statement</DocLink>.</li><li><strong>Anthropic:</strong> only when you choose the applicable AI features with an Anthropic key.</li><li><strong>Google (Gemini API):</strong> only when you choose the applicable AI features with a Gemini key. Google’s terms let it use content sent with a free-tier key to improve its products. <DocLink href="https://ai.google.dev/gemini-api/terms">Gemini API terms</DocLink>.</li><li>Local Ollama wording does not require a cloud AI provider.</li></ul>
      <p>Providers may process information in countries outside your own. Their processing locations and safeguards depend on the service and account configuration. Support information is received through the channel you choose; GitHub issues are public. Information may also need to be disclosed where required by applicable law.</p>
      <p>CodeDNA generates technical learning material and findings; it does not use that analysis to make decisions about people that have legal or similarly significant effects.</p>
    </> },
    { id: 'retention', title: 'How long information remains', content: <>
      <ul><li><strong>Hosted repository bundles:</strong> Vercel’s shared cache entries are set to expire after about one day and may be evicted sooner. On single-server installs, bundles stay in memory or temporary files until replaced, removed, or cleared by the host. The 10-minute reuse window controls repeated imports. Changing or deleting the original GitHub repo does not automatically remove an existing bundle.</li><li><strong>In-memory rate-limit records:</strong> held in server process memory. Checks discard old timestamps as they are used; remaining records can last until the process ends.</li><li><strong>Hosting logs:</strong> retained according to the host’s plan and configured log exports. CodeDNA’s repository code does not set a universal retention period for these logs.</li><li><strong>Local data:</strong> remains in your browser or project folder until removed. The CLI keeps reports and screenshots under the project’s .codedna folder; screenshot cleanup keeps the latest five run folders.</li><li><strong>GitHub artifacts:</strong> retained according to your workflow and GitHub settings. CodeDNA’s generated QA workflow requests 14-day artifact retention.</li><li><strong>Support requests:</strong> retained in the support channel’s history to resolve and follow up on the issue, subject to that channel’s controls and applicable requirements.</li></ul>
      <p>Hosted bundles are a cache, not a permanent backup. Removing browser data does not remove a hosted bundle, GitHub artifact, support message, or provider log.</p>
    </> },
    { id: 'your-choices', title: 'Your choices and rights', content: <>
      <ul><li>Use starter apps or local analysis without connecting GitHub or enabling AI.</li><li>Revoke any earlier CodeDNA token or application authorization in GitHub settings to invalidate access.</li><li>Use your browser’s site-data controls for this CodeDNA address to remove local storage, IndexedDB, and cookies. This resets saved progress, preferences, and connections. Repeat for any localhost address or other CodeDNA deployment you used.</li><li>Remove local reports through your project’s files and GitHub artifacts through GitHub. Removing a project card only removes the recent-project list entry.</li><li>Depending on your location and the applicable law, you may have rights to access, correct, delete, restrict, object to processing, or receive a portable copy of your personal information, and to withdraw consent without changing the lawfulness of earlier processing.</li></ul>
      <p>Use the privacy contact below for information handled by the service. We may need enough information to identify the relevant data and verify a request. We cannot recover browser-only progress that has already been cleared. You may also complain to the data protection authority responsible for your location.</p>
    </> },
    { id: 'contact', title: 'Contact and requests', content: <>
      {details.email ? <p>Contact {details.operator ?? 'the CodeDNA operator'} at <DocLink href={`mailto:${details.email}`}>{details.email}</DocLink> for privacy questions or personal-data requests. Include the feature involved and the relevant public repository URL if applicable. Do not email passwords, access tokens, or API keys.</p> : <p><strong>A private privacy-contact address has not yet been supplied.</strong> This policy remains a draft until the operator publishes its identity and a working contact address. Do not send personal-data requests or sensitive information to the public issue tracker.</p>}
      <p>For general product problems that contain no personal information, use the <DocLink href="/docs#support">support guide</DocLink>.</p>
    </> },
    { id: 'changes', title: 'Policy updates', content: <>
      <p>We will update this page when the product’s data practices change and revise the date below. Material changes will be described here. A new feature requiring a separate choice will present that choice in the relevant flow.</p>
      <p>Last updated: <time dateTime="2026-12-08">8 December 2026</time>.</p>
    </> },
  ];
  return <PublicDocument title="Privacy policy" eyebrow="Your code. Your choices." description="What CodeDNA processes, where it goes, and how you can manage it. Local analysis, hosted imports, and optional integrations have different data flows." sections={sections}>
    <p className="mt-5 text-xs text-muted">Last updated 8 December 2026</p>
    {!details.ready ? <p className="mt-5 max-w-2xl rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm leading-relaxed text-ink"><strong>Draft — operator details pending.</strong> The technical practices below describe this release. The operator’s name, country, and privacy contact must be confirmed before this policy is finalized.</p> : null}
  </PublicDocument>;
}
