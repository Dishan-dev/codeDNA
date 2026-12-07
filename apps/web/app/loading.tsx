import { LogoLoader } from '@/components/ui';

/** Shown while a page loads: the logo, alive. */
export default function Loading() {
  return (
    <div className="grid min-h-[80vh] place-items-center px-4">
      <LogoLoader />
    </div>
  );
}
