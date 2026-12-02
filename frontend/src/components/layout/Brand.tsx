export function Brand({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <span className="brand-mark" aria-label="KKMovies">
        <span>KK</span>
        <i aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="brand" aria-label="KKMovies">
      KK<span>MOVIES</span>
      <i aria-hidden="true" />
    </span>
  );
}
