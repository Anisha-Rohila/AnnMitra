/**
 * Live pickup — **non-working preview** of docs/Warm Saffron Live pickup@1x.png (owner choice
 * (a), 2026-12-22). Pickup, allocation and handover are Phase 5/6 and have no backend yet, so
 * this component takes no data, makes no request, and is not routed. Everything shown is sample
 * data and says so; the call and message actions are disabled. Decorative motion runs only
 * behind `motion-safe:` (reduced motion stops it, ADR-0010).
 */

export const PREVIEW_LABELS = Object.freeze({
  sample: 'Sample data',
  notLive: 'Preview only: live pickups are not available yet.',
  title: 'Dal chawal, 25 servings',
  posted: 'Posted 40 min ago.',
  timeLeft: 'Pickup by 3:30 PM',
  mapLabel: 'Sample route from the donor to the volunteer to the NGO',
  legend: { donor: 'Donor', volunteer: 'Volunteer', ngo: 'Asha NGO' },
  volunteer: 'Ravi K., volunteer',
  eta: 'Arriving in 12 min · 2.4 km away',
  code: 'Pickup code',
  call: 'Call',
  message: 'Message',
  progress: 'Progress',
  steps: [
    ['done', 'Posted', '2:10 PM, can feed 25 people'],
    ['done', 'Claimed by Ravi K.', '2:16 PM, delivering to Asha NGO'],
    ['current', 'On the way to pickup', 'Show the code when they arrive'],
    ['todo', 'Delivered', 'NGO confirms people served'],
  ],
});

const STEP_STATUS = { done: 'completed', current: 'current step', todo: 'not started' };

function SampleMap() {
  return (
    <div className="relative overflow-hidden rounded-[1.25rem] border border-line bg-[#f5ede2]">
      <svg
        viewBox="0 0 600 420"
        role="img"
        aria-label={PREVIEW_LABELS.mapLabel}
        className="block h-auto w-full"
      >
        <g fill="#fff">
          <rect x="130" y="0" width="18" height="420" />
          <rect x="430" y="0" width="18" height="420" />
          <rect x="0" y="112" width="600" height="18" />
          <rect x="0" y="290" width="600" height="18" />
          <path d="M0 205c200-14 400 6 600-6v18c-200 12-400-8-600 6z" />
        </g>
        <rect x="170" y="140" width="240" height="140" rx="10" fill="#e4efe6" />
        <path
          d="M100 330 L280 210 L500 100"
          fill="none"
          stroke="#c2541c"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray="1 13"
          className="motion-safe:animate-[route_1.2s_linear_infinite]"
        />
        <circle cx="100" cy="330" r="15" fill="#d99a1e" stroke="#fff" strokeWidth="4" />
        <circle
          cx="280"
          cy="210"
          r="15"
          fill="#c2541c"
          stroke="#fff"
          strokeWidth="4"
          className="origin-[280px_210px] motion-safe:animate-[pulse-dot_2s_ease-in-out_infinite]"
        />
        <circle cx="500" cy="100" r="15" fill="#1f5c40" stroke="#fff" strokeWidth="4" />
      </svg>
      <ul className="absolute bottom-4 left-4 flex flex-wrap gap-2 text-sm font-semibold">
        <li className="rounded-lg bg-white px-3 py-1.5 text-[#8a5a00]">
          • {PREVIEW_LABELS.legend.donor}
        </li>
        <li className="rounded-lg bg-white px-3 py-1.5 text-primary-700">
          • {PREVIEW_LABELS.legend.volunteer}
        </li>
        <li className="rounded-lg bg-white px-3 py-1.5 text-success">
          • {PREVIEW_LABELS.legend.ngo}
        </li>
      </ul>
    </div>
  );
}

export function LivePickupPreview() {
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-3xl font-bold text-ink">{PREVIEW_LABELS.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-ink-muted">
            {PREVIEW_LABELS.posted}
            <span className="rounded-full bg-success-bg px-2.5 py-0.5 text-xs font-semibold text-success">
              {PREVIEW_LABELS.sample}
            </span>
          </p>
        </div>
        <p className="inline-flex items-center gap-2 rounded-full bg-panel px-4 py-2 font-semibold text-primary-800">
          <span aria-hidden="true" className="size-2.5 rounded-full bg-[#e7a13c]" />
          {PREVIEW_LABELS.timeLeft}
        </p>
      </div>
      <p role="note" className="mt-4 rounded-xl bg-info-bg px-4 py-3 text-ink">
        {PREVIEW_LABELS.notLive}
      </p>
      <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_23rem] lg:items-start">
        <SampleMap />
        <div className="space-y-4">
          <section
            aria-label={PREVIEW_LABELS.volunteer}
            className="rounded-[1.25rem] border border-line bg-cream p-5"
          >
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="flex size-12 items-center justify-center rounded-full bg-panel font-heading text-lg font-bold text-primary-700"
              >
                RK
              </span>
              <div>
                <p className="font-semibold text-ink">{PREVIEW_LABELS.volunteer}</p>
                <p className="text-sm text-ink-muted">{PREVIEW_LABELS.eta}</p>
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between rounded-xl border border-dashed border-primary/50 bg-white px-4 py-4">
              <span className="text-sm text-ink-muted">{PREVIEW_LABELS.code}</span>
              <span className="font-heading text-2xl font-bold tracking-[0.35em] text-primary-700">
                4729
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {[PREVIEW_LABELS.call, PREVIEW_LABELS.message].map((label) => (
                <button
                  key={label}
                  type="button"
                  disabled
                  className="min-h-11 rounded-xl border border-line bg-white font-semibold text-ink disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
          <section
            aria-labelledby="pickup-progress"
            className="rounded-[1.25rem] border border-line bg-cream p-5"
          >
            <h2 id="pickup-progress" className="font-heading text-xl font-bold text-ink">
              {PREVIEW_LABELS.progress}
            </h2>
            <ol className="mt-4 space-y-4">
              {PREVIEW_LABELS.steps.map(([state, title, detail]) => (
                <li
                  key={title}
                  aria-current={state === 'current' ? 'step' : undefined}
                  className="flex gap-3"
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                      state === 'done'
                        ? 'bg-success text-white'
                        : state === 'current'
                          ? 'bg-primary text-white'
                          : 'border border-line bg-white'
                    }`}
                  >
                    {state === 'done' ? '✓' : state === 'current' ? '•' : ''}
                  </span>
                  <div>
                    <p
                      className={`font-semibold ${state === 'todo' ? 'text-ink-muted' : 'text-ink'}`}
                    >
                      {title}
                      <span className="sr-only"> ({STEP_STATUS[state]})</span>
                    </p>
                    <p className="text-sm text-ink-muted">{detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}
