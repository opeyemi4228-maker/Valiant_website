import LegalPage from "@/components/LegalPage";
import { site } from "@/lib/site";

export const metadata = {
  title: "Privacy Policy",
  description: "How the Valiant Movement collects, uses and protects members' information, on the website and in the Valiant app.",
};

const sections = [
  [
    "Who we are",
    [
      `This policy covers the Valiant Movement website (${site.url}) and the Valiant mobile app for iPhone and Android. Both use the same membership register. "We" means the Valiant Movement, ${site.contact.location}.`,
    ],
  ],
  [
    "What we collect",
    [
      [
        "Your name, phone number, occupation, and your date of birth (if you register with your details) or your age (if you register with your NIN, worked out from the NIN record).",
        "Your home placement: state, local government area, ward and polling unit, chosen from INEC's register.",
        "Your National Identification Number (NIN), if you register with it. We never store the NIN itself: we keep a one-way keyed fingerprint, used only to stop the same NIN registering twice, and its last four digits so a coordinator can confirm you on the phone. With your agreement we look it up with the National Identity Management Commission (NIMC) through Prembly. If the phone number you give is the one linked to your NIN, we show you the name, age, occupation and home state and LGA that come back so you don't have to type them. We keep your name, your age, the result, when it was checked and whatever you then submit. Your photo, home address and next of kin are never read or kept.",
        "If you open a wallet account number: your NIN, which we pass to Monnify, our payment provider, and do not store. We keep when you agreed and your account numbers. We never ask for your Bank Verification Number (BVN).",
        "Your wallet records: deposits, dues, gifts and withdrawals, including the name on a bank account that sends you money and any bank account you withdraw to.",
        "In the app: a record of the devices you are signed in on (device name, platform, network address and when it was last used), so you can be signed out and sessions can be ended.",
      ],
    ],
  ],
  [
    "How we use it",
    [
      [
        "To register you as a member and place you in your polling unit, ward, LGA and state communities.",
        "To confirm your membership: a NIN that matches the national register approves it automatically. Otherwise a coordinator decides, and may call the number you gave. If you think a decision is wrong, contact us and a person will review it.",
        "To open your own account number, as banking rules require, and to record money in and out of your wallet.",
        "To sign you in, by sending a one-time code to your phone by SMS.",
        "To show you, and the coordinators responsible for your area, how many members each community has.",
      ],
      "We do not sell your information, and we do not use it for advertising. The app contains no advertising or third-party tracking.",
    ],
  ],
  [
    "Who can see it",
    [
      "Movement staff and coordinators see members' records through a protected dashboard. A state coordinator sees only members in their own state. Every sign-in, verification and export is recorded in an activity log.",
      "Prembly, an identity verification company, receives your NIN so it can look up your NIMC record, and handles it under its own legal duties.",
      "Monnify receives your name, your NIN, and the details of payments and withdrawals you make, and handles them under its own legal duties as a payment provider.",
      "We use service providers to run the platform: Neon (database hosting), Vercel (website hosting) and an SMS provider to deliver sign-in codes. They process data only on our instructions.",
    ],
  ],
  [
    "How we protect it",
    [
      "Data travels over encrypted connections. Sign-in codes and session tokens are stored only as hashes, passwords are salted and hashed with scrypt, and in the app your session token is kept in your phone's secure storage (Keychain or Keystore).",
    ],
  ],
  [
    "Your choices and rights",
    [
      "Under the Nigeria Data Protection Act 2023 you may ask to see, correct or delete your information. You can delete your account at any time in the app (Me → Settings → Delete account), which removes your membership record and signs out every device. If a membership was rejected, we keep the fingerprint of its NIN so it can't be approved automatically if it joins again. You can also write to us at " +
        site.contact.email +
        ".",
    ],
  ],
  ["How long we keep it", [`We keep your record while you are a member. When you delete your account it is removed at once. Payment records stay, without your name, because the law requires them; messages you sent in chats stay in those chats without your name; and our activity log notes that a deletion happened, with the membership reference. Full details: ${site.url}/delete-account.`]],
  ["Children", ["Membership is for people aged 18 and over. We do not knowingly register anyone younger."]],
  ["Changes", ["If we change this policy we will update the date above, and tell members in the app when the change matters to them."]],
  ["Contact", [`${site.contact.email} · ${site.contact.phone}`]],
];

export default function PrivacyPage() {
  return (
    <LegalPage
      kicker="Privacy"
      title="Your information,"
      accent="kept with care."
      intro="What we collect when you join the Movement, why, and how you stay in control of it."
      updated="5 December 2026"
      sections={sections}
    />
  );
}
