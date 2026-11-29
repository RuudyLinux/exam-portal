import { PortalLogin, faviconFor, type PortalBrand } from './PortalLogin';

// Deliberately minimal: no marketing copy on the administration entrance.
const BRAND: PortalBrand = {
  eyebrow: 'Restricted',
  heading: 'Administration',
  identifierLabel: 'Username',
  panelClass:
    'bg-[#0f172a] bg-[linear-gradient(rgb(255_255_255/0.04)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255/0.04)_1px,transparent_1px)] bg-[size:32px_32px]',
  buttonClass:
    'bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white',
  docTitle: 'Administrator Sign In · Exam Portal',
  favicon: faviconFor('#334155'),
};

export default function AdminLoginPage() {
  return <PortalLogin role="ADMIN" brand={BRAND} />;
}
