import LegalPage from "@/components/LegalPage";
import { site } from "@/lib/site";

export const metadata = {
  title: "Delete your account",
  description: "How to delete your Valiant Movement membership and account, in the Valiant app or by asking us, and what is removed.",
};

/**
 * The account deletion page the Play Store asks for: how a member deletes
 * their account and data, from the app or without it, and what is kept.
 */
const sections = [
  [
    "In the Valiant app",
    [
      [
        "Open the Valiant app and sign in.",
        "Go to Me, then Settings, then Delete account.",
        "Type DELETE and enter your password to confirm.",
      ],
      "Your account is deleted at once and every device you were signed in on is signed out.",
    ],
  ],
  [
    "Without the app",
    [
      `Email ${site.contact.email}, or call or WhatsApp ${site.contact.phone}, from the phone number you registered with. Tell us your name and membership reference (it starts with VM-). We confirm it is you, then delete your account within 7 days and tell you when it is done.`,
    ],
  ],
  [
    "Before you delete",
    [
      "If your wallet holds money, withdraw it to your bank first. An account can't be deleted while money is in its wallet or a withdrawal is still on its way, so nothing you own is lost.",
    ],
  ],
  [
    "What is deleted",
    [
      [
        "Your membership record: name, phone number, email, date of birth or age, occupation and where you vote.",
        "Your password, sign-in sessions and devices.",
        "Your NIN fingerprint and its last four digits, and the result of your NIN check.",
        "Your photos, posts, comments, stories and reactions, and your notifications.",
        "Your own bank account number with Monnify, which is closed.",
      ],
    ],
  ],
  [
    "What is kept, and why",
    [
      [
        "Records of payments, dues and withdrawals, no longer linked to your name, because the law requires financial records to be kept.",
        "Messages and voice notes you sent in chats, what you said in meeting transcripts, and reports you made about others stay where they are, without your name, so other members' conversations still make sense.",
        "A note in our activity log that an account was deleted, with its membership reference.",
        "If a coordinator had rejected the membership, the NIN fingerprint, so the same NIN can't be approved automatically by joining again.",
      ],
      "Nothing else is kept. Ask us if you want a particular message removed too.",
    ],
  ],
  ["Questions", [`${site.contact.email} · ${site.contact.phone}`]],
];

export default function DeleteAccountPage() {
  return (
    <LegalPage
      kicker="Your account"
      title="Delete your"
      accent="account."
      intro="You can leave the Movement and delete your account at any time, in the app or by asking us."
      updated="5 December 2026"
      sections={sections}
    />
  );
}
