import { useEffect, useRef } from "react";
import { X } from "lucide-react";

// A panel over the page. Closes with its button, with Escape, or with a click beside it.
export default function SidePanel({ title, subtitle, onClose, children }) {
  const closeButton = useRef(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const opener = document.activeElement;
    closeButton.current.focus();
    const onKey = (e) => e.key === "Escape" && close.current();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex justify-end" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-2xl h-full bg-gray-950 border-l border-gray-800 flex flex-col text-white">
        <header className="flex items-start justify-between gap-4 px-6 py-5 border-b border-gray-800">
          <div>
            <h2 className="text-lg font-semibold">{title}</h2>
            {subtitle && <p className="text-sm text-gray-400 mt-1">{subtitle}</p>}
          </div>
          <button ref={closeButton} onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-white p-1">
            <X size={18} />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </section>
    </div>
  );
}
