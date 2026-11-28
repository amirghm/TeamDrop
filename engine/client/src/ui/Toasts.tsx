import { useStore } from '../store';

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>      {/* prefixed: a bare "error" class picks up other screens' styles */}
          <div>
            <div className="toast-title" dir="auto">{t.title}</div>
            {t.body && <div className="toast-body" dir="auto">{t.body}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}
