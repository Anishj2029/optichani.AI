// What the backend worked out about a delay. It names a cause only when there is enough evidence.
export function CauseLine({ cause, details = false }) {
  if (!cause) return null;
  const [summary, ...reasons] = cause.explanation;
  return (
    <div className="mt-2 text-sm">
      <p className={cause.name ? "text-sky-300" : "text-gray-400"}>{summary}</p>
      {details && reasons.map((line) => <p key={line} className="mt-1 text-gray-500">{line}</p>)}
      {details && <WhatToDo action={cause.action} />}
    </div>
  );
}

// Answers saved before Phase 7 have no suggestion
export function WhatToDo({ action }) {
  if (!action) return null;
  return (
    <p className="mt-3 text-sm text-gray-200">
      <strong className="font-semibold text-white">What to do:</strong> {action}
    </p>
  );
}
