import LegalPage from "@/components/LegalPage";
import { site } from "@/lib/site";

export const metadata = {
  title: "Terms of Use",
  description: "The terms for using the Valiant Movement website and the Valiant mobile app.",
};

const sections = [
  ["Membership", ["Membership is open to people aged 18 and over. You must register with your own details, your own phone number and, if you use one, your own NIN. One person, one membership."]],
  [
    "Your conduct",
    [
      "By joining you affirm the Valiant Pledge and agree to the Movement's Code of Ethics and Conduct. Membership may be refused or ended for false information or for conduct that breaches the Code.",
    ],
  ],
  ["Your account", ["Keep your phone and any password you set secure. Never share a sign-in code with anyone, including Movement staff: we will never ask for it."]],
  ["The service", ["We work to keep the website and app available and accurate, but they are provided as they are, and features may change as the Movement grows."]],
  ["Ending your account", ["You can delete your account at any time in the app (Me → Settings → Delete account)."]],
  ["Contact", [`${site.contact.email} · ${site.contact.phone}`]],
];

export default function TermsPage() {
  return <LegalPage kicker="Terms" title="Terms" accent="of use." intro="The simple rules for using the Valiant website and app." updated="11 November 2026" sections={sections} />;
}
