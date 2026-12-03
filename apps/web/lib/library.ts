import type { ConceptId } from '@codedna/shared';

/**
 * The Explore library: real open-source Next.js apps worth learning from, easiest first. Each one
 * is imported from GitHub like any public repo, so its lessons come from its real code at the
 * latest commit. The path below is the suggested order of ideas; the lessons themselves are built
 * when the repo is opened.
 */
export interface LibraryRepo {
  owner: string;
  repo: string;
  title: string;
  /** One sentence: what the app is. */
  about: string;
  level: 1 | 2 | 3;
  /** The ideas to look for, in the order to learn them. */
  path: { concept: ConceptId; focus: string }[];
}

export const LIBRARY: readonly LibraryRepo[] = [
  {
    owner: 'vercel',
    repo: 'nextjs-postgres-auth-starter',
    title: 'Postgres auth starter',
    about: 'A small Next.js starter with sign up and sign in (NextAuth), a Postgres database through Drizzle, and Tailwind.',
    level: 1,
    path: [
      { concept: 'component', focus: 'how the pages are built from components' },
      { concept: 'server-action', focus: 'what runs on the server when a form is sent' },
      { concept: 'authentication', focus: 'how signing in is checked' },
      { concept: 'database', focus: 'how a new user is saved' },
      { concept: 'navigation', focus: 'where people are sent afterwards' },
    ],
  },
  {
    owner: 'steven-tey',
    repo: 'precedent',
    title: 'Precedent',
    about: 'A collection of components, hooks and utilities for Next.js projects: a good place to see props, state and events.',
    level: 1,
    path: [
      { concept: 'component', focus: 'small reusable components' },
      { concept: 'props', focus: 'how components are configured' },
      { concept: 'state', focus: 'what a component remembers' },
      { concept: 'event-handler', focus: 'what happens on a click' },
      { concept: 'conditional-rendering', focus: 'what is shown only sometimes' },
    ],
  },
  {
    owner: 'nextjs',
    repo: 'saas-starter',
    title: 'SaaS starter',
    about: 'A Next.js SaaS starter with Postgres, Stripe payments, teams and sign-in, built with server actions.',
    level: 2,
    path: [
      { concept: 'server-action', focus: 'forms that run code on the server' },
      { concept: 'validation', focus: 'checking form data with schemas' },
      { concept: 'authentication', focus: 'who may do what' },
      { concept: 'database', focus: 'reading and writing teams and users' },
      { concept: 'api-call', focus: 'talking to Stripe' },
    ],
  },
  {
    owner: 'shadcn-ui',
    repo: 'taxonomy',
    title: 'Taxonomy',
    about: 'An open-source app built with the App Router and server components: auth, a database, API routes and subscriptions.',
    level: 2,
    path: [
      { concept: 'component', focus: 'server and client components side by side' },
      { concept: 'api-call', focus: 'route handlers the pages call' },
      { concept: 'async-await', focus: 'waiting for data' },
      { concept: 'authentication', focus: 'protected pages' },
      { concept: 'database', focus: 'posts saved with Prisma' },
    ],
  },
  {
    owner: 'vercel',
    repo: 'chatbot',
    title: 'AI chatbot',
    about: 'Vercel’s full-featured Next.js AI chatbot: streaming answers, chat history, sign-in and file uploads.',
    level: 3,
    path: [
      { concept: 'state', focus: 'messages kept while you chat' },
      { concept: 'api-call', focus: 'sending a message and streaming the answer' },
      { concept: 'async-await', focus: 'answers that arrive bit by bit' },
      { concept: 'database', focus: 'saving the chat history' },
      { concept: 'authentication', focus: 'whose chats are whose' },
    ],
  },
];

export const LEVEL_LABEL = { 1: 'Beginner', 2: 'Intermediate', 3: 'Advanced' } as const;
