import { dateRange, highlights, splitEvents } from "@/lib/events";
/** The Movement's calendar and highlights, as the app's Home shows them. Public. */
export function GET(request) {
  // Photos come from the same server that answered, so they always exist there.
  const origin = new URL(request.url).origin;
  const abs = (path) => (path ? new URL(path, origin).toString() : null);
  const shape = (e) => ({
    title: e.title,
    start: e.start,
    end: e.end ?? null,
    when: dateRange(e),
    time: e.time ?? null,
    venue: e.venue ?? null,
    city: e.city ?? null,
    summary: e.summary ?? "",
    image: abs(e.image),
    link: e.link ?? null,
  });
  const { upcoming, past } = splitEvents();
  return Response.json(
    {
      upcoming: upcoming.map(shape),
      past: past.slice(0, 5).map(shape),
      highlights: highlights.map((h) => ({ title: h.title, summary: h.summary, image: abs(h.image) })),
    },
    { headers: { "Cache-Control": "public, max-age=300, stale-while-revalidate=3600" } }
  );
}
