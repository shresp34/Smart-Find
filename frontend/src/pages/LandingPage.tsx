import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, ShieldCheck, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Alert } from '../components/ui/Alert';
import { Badge } from '../components/ui/Badge';
import { Card, CardBody } from '../components/ui/Card';
import { Spinner } from '../components/ui/Spinner';
import { fetchHealth } from '../lib/api';

export function LandingPage() {
  const healthQuery = useQuery({
    queryKey: ['system-health'],
    queryFn: fetchHealth,
    retry: 1,
  });

  return (
    <div className="space-y-12">
      <section className="rounded-2xl border border-slate-200 bg-white p-8 shadow-xs sm:p-12">
        <div className="max-w-3xl space-y-5">
          <Badge tone="indigo">Campus Lost &amp; Found MVP</Badge>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Reunite lost campus belongings with AI semantic matching and verified handovers.
          </h1>
          <p className="text-base leading-relaxed text-slate-600 sm:text-lg">
            SmartFind centralizes lost and found reports across campus, surfaces likely matches
            even when descriptions are worded differently, protects private item details, and
            verifies physical handovers with one-time passcodes.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              to="/report/lost"
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
            >
              <span>Report Lost Item</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              to="/report/found"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <span>Report Found Item</span>
            </Link>
            <Link
              to="/browse"
              className="inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium text-indigo-700 hover:bg-indigo-50"
            >
              <span>Browse Reports</span>
            </Link>
          </div>
        </div>
      </section>

      <section className="grid gap-6 md:grid-cols-3">
        <Card>
          <CardBody className="space-y-2">
            <Sparkles className="h-6 w-6 text-indigo-600" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">AI Semantic Matching</h2>
            <p className="text-sm text-slate-600">
              Uses MiniLM sentence embeddings combined with category, campus location, and date
              signals to rank potential matches.
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="space-y-2">
            <ShieldCheck className="h-6 w-6 text-emerald-600" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">Ownership Verification</h2>
            <p className="text-sm text-slate-600">
              Founders can keep identifying traits private and review claimant proof before
              approving a claim.
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="space-y-2">
            <CheckCircle2 className="h-6 w-6 text-sky-600" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">OTP Physical Handover</h2>
            <p className="text-sm text-slate-600">
              Approved claims generate a short-lived hashed OTP to confirm in-person return and
              atomically resolve reports.
            </p>
          </CardBody>
        </Card>
      </section>

      <section aria-label="Backend connectivity status">
        <Card>
          <CardBody className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">System Connectivity</h2>
              <p className="text-xs text-slate-500">
                Live API v1 health status from Express backend
              </p>
            </div>

            <div>
              {healthQuery.isLoading && <Spinner label="Checking backend..." />}
              {healthQuery.isError && (
                <Alert tone="warning" title="Backend offline">
                  Start the Express server on port 4000 to verify live API connectivity.
                </Alert>
              )}
              {healthQuery.data && (
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={healthQuery.data.status === 'ok' ? 'emerald' : 'amber'}>
                    API: {healthQuery.data.status.toUpperCase()}
                  </Badge>
                  <Badge
                    tone={healthQuery.data.dependencies.database === 'up' ? 'emerald' : 'neutral'}
                  >
                    DB: {healthQuery.data.dependencies.database}
                  </Badge>
                  <Badge
                    tone={healthQuery.data.dependencies.aiService === 'up' ? 'emerald' : 'neutral'}
                  >
                    AI: {healthQuery.data.dependencies.aiService}
                  </Badge>
                </div>
              )}
            </div>
          </CardBody>
        </Card>
      </section>
    </div>
  );
}

