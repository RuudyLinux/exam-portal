import { Toaster as Sonner, toast } from 'sonner';

/** Mount once near the root. */
export function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      richColors
      closeButton
      toastOptions={{ className: 'font-sans' }}
    />
  );
}

export { toast };
