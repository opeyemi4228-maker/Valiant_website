import clsx from "clsx";
import { site } from "@/lib/site";

function AppleLogo(props) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden {...props}>
      <path d="M16.37 12.62c-.02-2.33 1.9-3.45 1.99-3.5-1.09-1.59-2.78-1.8-3.38-1.83-1.44-.15-2.81.85-3.54.85-.73 0-1.86-.83-3.06-.81-1.57.02-3.02.92-3.83 2.33-1.63 2.83-.42 7.02 1.17 9.32.78 1.12 1.7 2.39 2.91 2.34 1.17-.05 1.61-.76 3.02-.76s1.81.76 3.05.73c1.26-.02 2.06-1.14 2.83-2.27.89-1.3 1.26-2.56 1.28-2.62-.03-.01-2.45-.94-2.48-3.73ZM14.04 5.78c.64-.78 1.08-1.86.96-2.94-.93.04-2.05.62-2.71 1.39-.6.69-1.12 1.79-.98 2.85 1.04.08 2.09-.53 2.73-1.3Z" />
    </svg>
  );
}

function PlayLogo(props) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden {...props}>
      <path d="M3.6 2.3c-.3.3-.4.7-.4 1.3v16.8c0 .6.1 1 .4 1.3l9.3-9.7L3.6 2.3Z" fill="#00D7FE" />
      <path d="m16 15.2-3.1-3.2L16 8.8l3.7 2.1c1.1.6 1.1 1.6 0 2.2L16 15.2Z" fill="#FFD400" />
      <path d="M16 15.2 12.9 12l-9.3 9.7c.4.4 1 .4 1.7 0L16 15.2Z" fill="#FF3A44" />
      <path d="M16 8.8 5.3 2.7c-.7-.4-1.3-.3-1.7.1l9.3 9.2L16 8.8Z" fill="#48FF48" />
    </svg>
  );
}

function AndroidLogo(props) {
  return (
    <svg viewBox="0 0 24 24" fill="#3DDC84" aria-hidden {...props}>
      <path d="M17.6 9.48 19.44 6.3a.38.38 0 0 0-.66-.38l-1.87 3.23a11.43 11.43 0 0 0-9.82 0L5.22 5.92a.38.38 0 1 0-.66.38L6.4 9.48A10.78 10.78 0 0 0 1 18h22a10.78 10.78 0 0 0-5.4-8.52ZM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Z" />
    </svg>
  );
}

/** Until Google Play is live, Android phones install the app directly. */
const ANDROID = { Logo: AndroidLogo, top: "Download for", name: "Android", label: "Download the Valiant App for Android", url: "/download/android" };

const STORES = [
  { key: "appStore", Logo: AppleLogo, top: "Download on the", name: "App Store", label: "Download the Valiant App on the App Store" },
  { key: "playStore", Logo: PlayLogo, top: "Get it on", name: "Google Play", label: "Get the Valiant App on Google Play" },
];

/**
 * App Store and Google Play buttons. A store without a listing yet shows as
 * "Coming soon" and links nowhere, so nobody taps through to a dead page.
 * `tone` is "dark" (black badges, for light sections) or "light" (white badges).
 */
export default function StoreBadges({ tone = "dark", className, note = true }) {
  const stores = STORES.map((s) => (s.key === "playStore" && !site.links.playStore && site.links.androidApk ? { ...s, ...ANDROID } : { ...s, url: site.links[s.key] }));
  const live = stores.filter((s) => s.url);
  const direct = stores.some((s) => s.url === ANDROID.url);
  return (
    <div className={className}>
      <div className="flex flex-wrap gap-3 max-sm:grid max-sm:grid-cols-2 max-sm:gap-2.5">
        {stores.map(({ key, Logo, top, name, label, url }) => {
          // Live: a solid badge. Not live yet: an outline, so it reads as "soon", not as broken.
          const classes = clsx(
            "inline-flex h-[60px] items-center gap-3 rounded-2xl px-5 transition-transform duration-300 sm:min-w-[188px] max-sm:h-14 max-sm:gap-2.5 max-sm:px-3.5",
            url
              ? tone === "dark"
                ? "bg-ink text-white ring-1 ring-white/10 hover:-translate-y-0.5"
                : "bg-white text-ink ring-1 ring-ink/10 hover:-translate-y-0.5"
              : tone === "dark"
                ? "cursor-default border-[1.5px] border-dashed border-ink/35 text-ink"
                : "cursor-default border-[1.5px] border-dashed border-white/30 bg-white/[0.04] text-white"
          );
          const body = (
            <>
              <Logo className="size-7 shrink-0 max-sm:size-6" />
              <span className="text-left leading-none">
                <span className="block text-[11px] font-semibold opacity-75 max-sm:text-[10px]">{url ? top : "Coming soon to"}</span>
                <span className="mt-1 block whitespace-nowrap text-[19px] font-extrabold tracking-tight max-sm:text-[16px]">{name}</span>
              </span>
            </>
          );
          return url ? (
            <a key={key} href={url} {...(url.startsWith("/") ? {} : { target: "_blank", rel: "noopener noreferrer" })} aria-label={label} className={classes}>
              {body}
            </a>
          ) : (
            <span key={key} aria-label={`The Valiant App is coming soon to ${name}`} className={classes}>
              {body}
            </span>
          );
        })}
      </div>
      {note && direct && (
        <p className={clsx("mt-4 max-w-md text-sm", tone === "dark" ? "text-stone" : "text-white/60")}>
          On Android, the app downloads straight away (about 170 MB, so Wi-Fi helps). Open the file and tap Install; if your phone asks, allow installs from your browser. On iPhone, the App Store version is coming soon.
        </p>
      )}
      {note && !live.length && (
        <p className={clsx("mt-4 max-w-md text-sm", tone === "dark" ? "text-stone" : "text-white/60")}>
          The app opens soon on the App Store and Google Play. Register now, and sign in with the same phone number the day it opens.
        </p>
      )}
    </div>
  );
}
