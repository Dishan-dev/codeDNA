import { hostedUiRun, hostedUiStatus } from '@/lib/server/hosted-ui';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 45;

export const GET = hostedUiStatus;
export const POST = hostedUiRun;
