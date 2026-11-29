import { PortalLogin, faviconFor, type PortalBrand } from './PortalLogin';

const BRAND: PortalBrand = {
  eyebrow: 'Welcome back',
  heading: 'Ready when you are',
  tagline: (
    <>
      Fair exams.
      <br />
      Calm minds.
      <br />
      Clear results.
    </>
  ),
  subline: 'Your exams, results and progress — all in one place.',
  identifierLabel: 'Username',
  identifierPlaceholder: 'Your student code',
  panelClass:
    'bg-[#1e1b4b] bg-[radial-gradient(at_15%_20%,#6366f1_0,transparent_50%),radial-gradient(at_85%_25%,#a855f7_0,transparent_45%),radial-gradient(at_40%_95%,#0ea5e9_0,transparent_50%)]',
  buttonClass: 'bg-brand-gradient hover:brightness-110',
  docTitle: 'Student Sign In · Exam Portal',
  favicon: faviconFor('#6366f1'),
};

export default function StudentLoginPage() {
  return <PortalLogin role="STUDENT" brand={BRAND} />;
}
