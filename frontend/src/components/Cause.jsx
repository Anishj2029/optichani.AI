// What the backend worked out about a delay. It names a cause only when there is enough evidence.
export function CauseLine({ cause, details = false }) {
  if (!cause) return null;
  const [summary, ...reasons] = cause.explanation;
  return (
    <div className="mt-2 text-sm">
      <p className={cause.name ? "text-sky-300" : "text-gray-400"}>{summary}</p>
      {details && reasons.map((line) => <p key={line} className="mt-1 text-gray-500">{line}</p>)}
    </div>
  );
}
