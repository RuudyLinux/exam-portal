import { PortalLogin, faviconFor, type PortalBrand } from './PortalLogin';

// Copy here must never name another portal (see portals.test.tsx).
const BRAND: PortalBrand = {
  eyebrow: 'Staff portal',
  heading: 'Good to see you',
  tagline: (
    <>
      Build papers.
      <br />
      Run exams.
      <br />
      Review results.
    </>
  ),
  subline: 'Question bank, live monitoring and analytics for your classes.',
  identifierLabel: 'Username',
  panelClass:
    'bg-[#042f2e] bg-[radial-gradient(at_20%_15%,#0d9488_0,transparent_50%),radial-gradient(at_80%_35%,#2563eb_0,transparent_45%),radial-gradient(at_30%_95%,#0891b2_0,transparent_50%)]',
  buttonClass: 'bg-teal-600 hover:bg-teal-700 text-white',
  docTitle: 'Staff Sign In · Exam Portal',
  favicon: faviconFor('#0d9488'),
};

export default function StaffLoginPage() {
  return <PortalLogin role="STAFF" brand={BRAND} />;
}
