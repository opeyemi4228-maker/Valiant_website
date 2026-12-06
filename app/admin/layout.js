export const metadata = {
  title: { default: "Admin", template: "%s · Valiant Admin" },
  robots: { index: false, follow: false },
};

export default function AdminRoot({ children }) {
  return <div className="min-h-svh bg-[#f6f2ed] text-ink">{children}</div>;
}
