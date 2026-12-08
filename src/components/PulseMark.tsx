/** The sign of Fettle Pulse: Fettle's ring, with a signal going through it. The same as `pulse-icon.svg`. */
export const PulseMark = () => (
  <svg className="mark" viewBox="0 0 24 24" aria-hidden>
    <circle className="mark-ring" cx="12" cy="12" r="10.5" />
    <path className="mark-signal" d="M1.5 12h5.2l2.2-5.2 4.2 10.6 2.5-7.4 1.2 2h5.7" />
  </svg>
);
