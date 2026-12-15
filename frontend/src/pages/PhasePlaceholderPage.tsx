import { Link } from 'react-router-dom';
import { EmptyState } from '../components/ui/EmptyState';

interface PhasePlaceholderPageProps {
  title: string;
  phase: string;
  description: string;
}

export function PhasePlaceholderPage({
  title,
  phase,
  description,
}: PhasePlaceholderPageProps) {
  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-semibold tracking-wider text-indigo-600 uppercase">{phase}</p>
        <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
      </div>
      <EmptyState
        title={`${title} is scheduled for ${phase}`}
        description={description}
        action={
          <Link
            to="/"
            className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Back to Home
          </Link>
        }
      />
    </div>
  );
}

