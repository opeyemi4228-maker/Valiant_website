export default function Loading() {
  return (
    <div className="mx-auto max-w-[90rem] animate-pulse space-y-6" aria-busy="true" aria-label="Loading">
      <div className="h-4 w-32 rounded bg-line/70" />
      <div className="h-9 w-64 rounded-lg bg-line/70" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-44 rounded-[1.5rem] bg-white ring-1 ring-line/60" />
        ))}
      </div>
      <div className="h-96 rounded-[1.5rem] bg-white ring-1 ring-line/60" />
    </div>
  );
}
