'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AuthGate } from '@/components/AuthGate';
import { GenieWorkspace } from '@/components/GenieWorkspace';
import type { UserProfile } from '@/types/twiggy';

const TOKEN_STORAGE_KEY = 'twiggy_bearer_token';
const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') || 'http://localhost:4000';

export default function HomePage() {
  const [token, setToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [checking, setChecking] = useState(true);
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const verifySavedSession = useCallback(() => {
    const saved = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!saved) {
      setChecking(false);
      return;
    }

    setChecking(true);
    setConnectionError(null);

    fetch(`${API_BASE}/api/profile`, {
      headers: { Authorization: `Bearer ${saved}` },
      signal: AbortSignal.timeout(8000),
    })
      .then(async (res) => {
        if (res.status === 401 || res.status === 403) {
          window.localStorage.removeItem(TOKEN_STORAGE_KEY);
          setToken(null);
          setProfile(null);
          return;
        }
        if (!res.ok) {
          throw new Error(`API returned HTTP ${res.status}`);
        }
        const data = (await res.json()) as { user: UserProfile };
        setToken(saved);
        setProfile(data.user);
      })
      .catch((err) => {
        setConnectionError(
          err instanceof Error
            ? `Unable to reach Twiggy API (${API_BASE}): ${err.message}`
            : `Unable to reach Twiggy API (${API_BASE}).`,
        );
      })
      .finally(() => {
        setChecking(false);
      });
  }, []);

  useEffect(() => {
    verifySavedSession();
  }, [verifySavedSession]);

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-400">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (connectionError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-rose-500/30 bg-slate-900 p-6 space-y-4 text-center">
          <h2 className="text-base font-semibold text-white">
            API Connection Issue
          </h2>
          <p className="text-xs text-rose-200">{connectionError}</p>
          <div className="flex justify-center gap-2">
            <button
              type="button"
              onClick={verifySavedSession}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
            >
              Retry Connection
            </button>
            <button
              type="button"
              onClick={() => {
                window.localStorage.removeItem(TOKEN_STORAGE_KEY);
                setConnectionError(null);
                setToken(null);
                setProfile(null);
              }}
              className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
            >
              Switch Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!token || !profile) {
    return (
      <AuthGate
        apiBase={API_BASE}
        onAuthenticated={(newToken, user) => {
          window.localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
          setToken(newToken);
          setProfile(user);
        }}
      />
    );
  }

  return (
    <GenieWorkspace
      apiBase={API_BASE}
      token={token}
      initialProfile={profile}
      onLogout={() => {
        window.localStorage.removeItem(TOKEN_STORAGE_KEY);
        setToken(null);
        setProfile(null);
      }}
    />
  );
}
