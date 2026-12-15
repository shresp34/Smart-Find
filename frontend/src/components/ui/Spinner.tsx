interface SpinnerProps {
  label?: string;
  className?: string;
}

export function Spinner({ label = 'Loading...', className = '' }: SpinnerProps) {
  return (
    <div className={`inline-flex items-center gap-2 text-sm text-slate-600 ${className}`} role="status">
      <span
        aria-hidden="true"
        className="h-4 w-4 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent"
      />
      <span>{label}</span>
    </div>
  );
}

