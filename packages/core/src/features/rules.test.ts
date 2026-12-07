import { describe, expect, it } from 'vitest';
import type { Feature } from '@codedna/shared';
import { loadFixture } from '../../fixtures/load.js';
import { analyzeRepository } from '../analyze.js';

const snap = (files: Record<string, string>) => ({
  schemaVersion: '1.0' as const,
  id: 'demo',
  files: Object.entries(files).map(([path, content]) => ({ id: path, path, content })),
  manifests: [{ path: 'package.json', content: '{ "dependencies": { "next": "15.0.0", "zod": "3.0.0" } }' }],
});
const rulesOf = (feature: Feature | undefined) => (feature?.rules ?? []).map((rule) => [rule.field, rule.kind, rule.value ?? null]);

describe('rules the code puts on the data', () => {
  it('reads the zod schema a flow validates with, from its own file', () => {
    const shop = analyzeRepository(loadFixture('shop-app'));
    const order = shop.features.find((item) => item.title === 'Place order');
    expect(rulesOf(order)).toEqual([
      ['productId', 'required', null],
      ['quantity', 'required', null],
      ['quantity', 'min', 1],
    ]);
    expect(order?.rules?.[2]).toMatchObject({ source: 'quantity: z.coerce.number().min(1)', code: { path: 'lib/validation.ts', highlightLine: 5 } });
  });

  it('reads lengths, formats and optional fields, and guard ifs that stop the flow', () => {
    const analysis = analyzeRepository(
      snap({
        'lib/schema.ts': "import { z } from 'zod';\nexport const SignupSchema = z.object({\n  email: z.string().email(),\n  password: z.string().min(8).max(64),\n  nickname: z.string().max(20).optional(),\n});\n",
        'app/actions.ts':
          "'use server';\nimport { SignupSchema } from '@/lib/schema';\nexport async function signUp(formData: FormData) {\n  const name = String(formData.get('name'));\n  if (name.length < 2) return { error: 'Too short' };\n  const parsed = SignupSchema.safeParse(Object.fromEntries(formData));\n  if (!parsed.success) return { error: 'Check the form' };\n}\n",
        'app/signup/page.tsx': "import { signUp } from '@/app/actions';\nexport default function Page() {\n  return <form action={signUp}><input name=\"email\" /><button type=\"submit\">Sign up</button></form>;\n}\n",
        'tsconfig.json': '{ "compilerOptions": { "jsx": "preserve", "paths": { "@/*": ["./*"] } } }',
      }),
    );
    const signUp = analysis.features.find((item) => item.entryKind === 'form-action');
    expect(rulesOf(signUp)).toEqual([
      ['name', 'min-length', 2],
      ['email', 'required', null],
      ['email', 'email', null],
      ['password', 'required', null],
      ['password', 'min-length', 8],
      ['password', 'max-length', 64],
      ['nickname', 'max-length', 20],
    ]);
  });
});
