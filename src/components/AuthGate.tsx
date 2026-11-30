import React, { useState } from 'react';
import { FileSpreadsheet, Lock, ShieldCheck, ArrowRight } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api.ts';
import type { UserAccount } from '../types/production.ts';

interface AuthGateProps {
  needsInitialAdminClaim: boolean;
  passcodeModeEnabled: boolean;
  onAuthenticated: (user: UserAccount) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  needsInitialAdminClaim,
  passcodeModeEnabled,
  onAuthenticated,
}) => {
  const [name, setName] = useState('Plant Administrator');
  const [email, setEmail] = useState('jenabikash93k@gmail.com');
  const [password, setPassword] = useState('');
  const [initializeSampleData, setInitializeSampleData] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (needsInitialAdminClaim) {
        const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/bootstrap-admin', {
          method: 'POST',
          body: JSON.stringify({ name, email, password, initializeSampleData }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 tracking-tight">
              Smart Excel Production Manager
            </h1>
            <p className="text-xs text-slate-500">
              Excel-to-Excel Automation & Manufacturing Operations
            </p>
          </div>
        </div>

        {needsInitialAdminClaim ? (
          <div className="mb-6 p-3.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-slate-700 leading-relaxed">
            <div className="flex items-center gap-1.5 font-semibold text-blue-900 mb-1">
              <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
              <span>Initial Administrator Setup</span>
            </div>
            Claim the primary Administrator account for this workspace. Once claimed, additional team roles
            (Production Manager, Supervisor, Operator, Viewer) can be created under User Management.
          </div>
        ) : (
          <div className="mb-6">
            <h2 className="text-base font-semibold text-slate-900">Sign in to your workspace</h2>
            <p className="text-xs text-slate-500 mt-1">
              {passcodeModeEnabled
                ? 'Enter your email and server passcode or user password.'
                : 'Enter your registered email and password to access production controls.'}
            </p>
          </div>
        )}

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {needsInitialAdminClaim && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Administrator Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Work Email
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="operator@plant.com"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              {needsInitialAdminClaim ? 'Create Admin Password (min 6 chars)' : 'Password'}
            </label>
            <div className="relative">
              <input
                type="password"
                required
                minLength={needsInitialAdminClaim ? 6 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 pr-9"
              />
              <Lock className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
            </div>
          </div>

          {needsInitialAdminClaim && (
            <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={initializeSampleData}
                onChange={(e) => setInitializeSampleData(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <span className="text-xs text-slate-600 leading-snug">
                Initialize starter monthly production plan & shift logs for immediate dashboard review
              </span>
            </label>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            <span>
              {submitting
                ? 'Verifying...'
                : needsInitialAdminClaim
                  ? 'Claim Admin Account & Enter'
                  : 'Sign In'}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
