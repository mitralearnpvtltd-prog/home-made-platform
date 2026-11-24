/**
 * Consistent admin section layout for routed modules without a management API yet.
 * Never fabricates business data.
 */
export function AdminSectionPage({
  title,
  description,
  emptyTitle = "No data available",
  emptyMessage = "This admin page is ready in the console, but there is no connected management API for this view yet. Nothing is fabricated here — live lists and actions will appear when the corresponding backend is approved and shipped.",
}: {
  title: string;
  description?: string;
  emptyTitle?: string;
  emptyMessage?: string;
}) {
  return (
    <section className="ad-section" aria-labelledby="ad-section-title">
      <header className="ad-section__head">
        <h2 id="ad-section-title">{title}</h2>
        {description ? <p>{description}</p> : null}
      </header>
      <div className="ad-section__empty">
        <strong>{emptyTitle}</strong>
        <p>{emptyMessage}</p>
      </div>
    </section>
  );
}
