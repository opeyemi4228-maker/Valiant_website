import PageHero from "@/components/PageHero";

/** A plain, readable page of numbered sections, for the privacy policy and terms. */
export default function LegalPage({ kicker, title, accent, intro, updated, sections }) {
  return (
    <>
      <PageHero kicker={kicker} title={title} accent={accent} intro={intro} image="/images/gallery/g20.jpg" imageAlt="Members of the Valiant Movement at a gathering" />
      <section className="bg-cream py-20 sm:py-28">
        <div className="container-x max-w-3xl">
          <p className="text-sm font-semibold text-stone">Last updated {updated}</p>
          <div className="mt-10 space-y-12">
            {sections.map(([heading, paragraphs], i) => (
              <section key={heading}>
                <h2 className="text-2xl font-extrabold">
                  <span className="text-rust">{i + 1}.</span> {heading}
                </h2>
                <div className="mt-4 space-y-4 text-lg leading-relaxed text-stone">
                  {paragraphs.map((p) =>
                    Array.isArray(p) ? (
                      <ul key={p.join()} className="list-disc space-y-2 pl-6">
                        {p.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    ) : (
                      <p key={p}>{p}</p>
                    )
                  )}
                </div>
              </section>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
