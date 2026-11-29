import { Toaster as Sonner, toast } from 'sonner';
import { useResolvedTheme } from '../../lib/useResolvedTheme';

/** Mount once near the root. Follows the app's light/dark choice. */
export function Toaster() {
  const theme = useResolvedTheme();
  return (
    <Sonner
      theme={theme}
      position="bottom-right"
      richColors
      closeButton
      toastOptions={{ className: 'font-sans' }}
    />
  );
}

export { toast };
