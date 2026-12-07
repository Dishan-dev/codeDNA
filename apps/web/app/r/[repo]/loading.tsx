import { LogoLoader } from '@/components/ui';

/** Shown inside the app's sidebar while one of its pages loads. */
export default function Loading() {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <LogoLoader size={72} />
    </div>
  );
}
