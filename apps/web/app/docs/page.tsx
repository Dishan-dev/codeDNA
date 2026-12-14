import type { Metadata } from 'next';
import { DocLink, PublicDocument, type DocumentSection } from '@/components/public-document';
import { ButtonLink } from '@/components/ui';

export const metadata: Metadata = { title: 'Documentation', description: 'Get started with CodeDNA: import a repo, explore flows, learn from code, run tests, and manage your data.' };

const sections: DocumentSection[] = [
  { id: 'quick-start', title: 'Start with a real app', content: <>
    <p>CodeDNA reads a project and turns the flows it can trace into maps and lessons. You can explore a starter without an account or a GitHub token.</p>
    <ol><li><DocLink href="/r/snackshop">Open the Snackshop sample</DocLink> to try a small, ready-made project.</li><li>On <strong>Home</strong>, open a flow on the app map. Follow it from the screen through the server to the data it uses.</li><li>Select a station to see its file and the code behind it. Open <strong>Learn</strong> for the learning path and challenges.</li><li>Return through <DocLink href="/projects">My projects</DocLink>. Your project list and learning progress stay in that browser.</li></ol>
  </> },
  { id: 'github-import', title: 'Import a GitHub repo', content: <>
    <p>On the <DocLink href="/#start">start page</DocLink>, paste a public repository URL such as <code className="break-all text-ink">https://github.com/owner/repo</code> and choose <strong>Learn this repo</strong>. CodeDNA reads the latest commit on the default branch.</p>
    <ol><li><strong>Connect to GitHub:</strong> validate the link and check that the server can accept an import.</li><li><strong>Download the code:</strong> fetch supported source files. The import does not install dependencies or run the repository.</li><li><strong>Find the flows and build lessons:</strong> trace routes, calls, data access, and checks, then create lessons from those findings.</li><li><strong>Open the app:</strong> show the generated map and learning path.</li></ol>
    <p>Hosted imports download code to CodeDNA’s server. Generated bundles include source code and are accessible without signing in while cached. Use this route only for public material; use local analysis for private projects. <DocLink href="/privacy#repository-data">Read how repository data is handled</DocLink>.</p>
    <p>A GitHub token is not required from visitors for public imports. Connecting your GitHub account for testing is a separate feature.</p>
  </> },
  { id: 'local-analysis', title: 'Use your own computer', content: <>
    <p>Local analysis reads your project on your computer and serves its lessons on localhost. It skips environment files, ignored paths, build output, and symlinks. Optional AI and testing have their own data flows, described below.</p>
    <p>To run from the CodeDNA source checkout, install the Node.js and pnpm versions listed in the <DocLink href="https://github.com/Dishan-dev/codeDNA#readme">installation guide</DocLink>, then run:</p>
    <pre className="overflow-x-auto rounded-xl border border-line bg-code p-4 font-mono text-[13px] leading-6 text-ink"><code>{'pnpm install\npnpm build\npnpm codedna ../your-app --no-test'}</code></pre>
    <p>Open the localhost address printed in the terminal. Remove <code>--no-test</code> to allow the default look-only checks when CodeDNA finds your app running locally.</p>
    <p>The <DocLink href="https://github.com/Dishan-dev/codeDNA/tree/main/apps/vscode">VS Code extension guide</DocLink> covers opening flows in the editor and installing the extension from source.</p>
  </> },
  { id: 'maps', title: 'Read the map', content: <>
    <p>Each coloured line is a flow. Each station is a source file or data the flow uses. A shared station means several flows touch the same file or data; connections follow the traced code.</p>
    <ul><li><strong>Large repos:</strong> start with the overview, choose a part, or search by flow, page, or file. Opening a flow lays it out separately with the same colour.</li><li><strong>All lines:</strong> see the full network when you want to compare flows.</li><li><strong>Move and zoom:</strong> drag the canvas; use the zoom buttons or Ctrl + scroll. Fit frames the visible map. Full screen gives you more room.</li><li><strong>Keyboard:</strong> Tab to a station, then use the arrow keys to walk the route. Escape closes full screen.</li><li><strong>Unknown parts:</strong> a question mark means the analysis could not establish what happens there. It is not a confirmed connection.</li></ul>
  </> },
  { id: 'lessons', title: 'Learn from the code', content: <>
    <p>Open <strong>Learn</strong> in the repository sidebar for short lessons and challenges. The flow explorer shows the route through the files; details and code links explain individual steps. The glossary explains the programming ideas used in the project.</p>
    <p>Progress is saved in this browser, without an account or cross-device sync. Clearing site data removes it. Removing a project from My projects only removes that list entry; it does not erase all related data.</p>
    <p>CodeDNA works best with JavaScript and TypeScript projects using the Next.js App Router. Other JavaScript and TypeScript apps may produce incomplete maps or few lessons. Unsupported languages, runtime decisions, and database rules can leave gaps. Findings from static analysis are leads to investigate, not proof of a bug or a security audit.</p>
  </> },
  { id: 'testing', title: 'Check whether flows work', content: <>
    <p>Reading a repository and testing a running app are different actions. Use <strong>Testing</strong> to inspect available runs, cases, screenshots, and failures.</p>
    <ul><li><strong>On your computer:</strong> the CLI can run project tests and browser checks. Look-only mode avoids submitting application forms. A configured test account can still be used to sign in during journeys.</li><li><strong>Full tests:</strong> <code>--for-real</code> can submit data and change the target app. Use a test environment and an account intended for tests. Review the plan before approving.</li><li><strong>On the hosted site:</strong> testing starts a configured CodeDNA workflow in your repository’s GitHub Actions. CodeDNA’s hosted server does not run a browser against your app.</li></ul>
    <p>For hosted tests, connect the GitHub App when available, or use a fine-grained token scoped to the intended repository with Actions read and write access. The workflow must already exist; the <DocLink href="https://github.com/Dishan-dev/codeDNA/tree/main/apps/cli">CLI guide</DocLink> explains <code>codedna ci</code>.</p>
    <p>Reports and screenshots can contain test data and page content. Review them before sharing. Disconnecting GitHub clears CodeDNA’s saved connection in this browser; revoke access on GitHub to invalidate it.</p>
  </> },
  { id: 'ai', title: 'Optional AI', content: <>
    <p>The core maps and lessons work without AI. The local AI helper is off by default and requires your own provider setup. Its consent dialog shows the question and code context before sending it to your chosen provider (Anthropic or Google Gemini); you can choose to remember consent for that tab.</p>
    <p>When hosted AI is enabled, select <strong>Ask AI to explain this flow</strong> on a starter or public GitHub lesson. The consent dialog shows the traced facts before the hosted service sends them to Google Gemini using the deployment’s key. If the service is busy, CodeDNA shows the traced explanation.</p>
    <p>AI wording has a separate switch and sends facts to the configured provider. A local Ollama setup keeps that wording on your computer. Optional AI exploration sends visible page text, control names, and errors to help choose browser actions. Review the <DocLink href="/privacy#ai">AI privacy details</DocLink> before enabling these features.</p>
  </> },
  { id: 'troubleshooting', title: 'Troubleshoot an import', content: <>
    <div className="space-y-3">
      {[
        ['Cannot connect or a 500 error', 'Confirm the public repo URL and retry once. A 500 means the server failed; adding a GitHub token alone may not fix it. Include the failing step and exact message when asking for help.'],
        ['Stopped at “Find the flows and build lessons”', 'The download has reached analysis. Large or complex projects may hit time or resource limits. Note the file count and error, retry once, then try local analysis if the hosted import cannot finish.'],
        ['GitHub limit reached', 'Wait before retrying. Hosted imports have per-visitor and server limits, and GitHub has its own API limits.'],
        ['Few lessons or missing flows', 'Check the supported languages and framework. Open Developer for diagnostics, skipped files, and analysis limits. Dynamic behaviour may not be traceable from source.'],
        ['An imported project no longer opens', 'Hosted bundles are a temporary cache, not permanent project storage. Re-import the repo. A local project needs its CodeDNA process running.'],
        ['ERR_BLOCKED_BY_CLIENT in the browser console', 'A browser extension or privacy setting blocked a request. Check the request address: a blocked analytics request is separate from a failing CodeDNA import API request.'],
      ].map(([title, text]) => <details key={title} className="rounded-xl border border-line bg-surface px-5 py-3"><summary className="cursor-pointer rounded font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">{title}</summary><p className="pt-3">{text}</p></details>)}
    </div>
  </> },
  { id: 'support', title: 'Get help', content: <>
    <p>Report a reproducible problem in <DocLink href="https://github.com/Dishan-dev/codeDNA/issues">CodeDNA’s issue tracker</DocLink>. Include whether you use the hosted site, CLI, or extension, the failing step, and the exact error. Include a repository URL only if it is public and safe to share.</p>
    <p>Do not post tokens, API keys, credentials, private source code, or unredacted screenshots in an issue. For personal-data requests, use the contact information in the <DocLink href="/privacy#contact">privacy policy</DocLink>.</p>
  </> },
];

export default function DocumentationPage() {
  return <PublicDocument title="Documentation" eyebrow="The CodeDNA guide" description="From your first repository to a readable map, useful lessons, and a tested flow. Start here, then explore at your own pace." sections={sections}>
    <div className="mt-6 flex flex-wrap gap-3"><ButtonLink href="/r/snackshop" icon="play">Try the sample app</ButtonLink><ButtonLink href="#github-import" variant="secondary" icon="github">Import your repo</ButtonLink></div>
  </PublicDocument>;
}
