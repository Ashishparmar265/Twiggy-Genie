'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { UtensilsCrossed } from 'lucide-react';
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
      <div className="min-h-screen bg-[#FAFAFA] flex flex-col items-center justify-center gap-3 text-sm text-slate-600">
        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#FC8019] to-[#FF5200] text-white flex items-center justify-center shadow-sm animate-pulse">
          <UtensilsCrossed className="w-5 h-5" />
        </div>
        <span className="font-semibold text-slate-700">
          Loading Twiggy Genie...
        </span>
      </div>
    );
  }

  if (connectionError) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-rose-200 bg-white p-6 shadow-lg space-y-4 text-center">
          <h2 className="text-base font-bold text-slate-900">
            API Connection Issue
          </h2>
          <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">
            {connectionError}
          </p>
          <div className="flex justify-center gap-2">
            <button
              type="button"
              onClick={verifySavedSession}
              className="px-4 py-2 rounded-xl bg-[#FC8019] hover:bg-[#FF5200] text-xs font-bold text-white transition-colors"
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
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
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
        const currentToken = token;
        if (currentToken) {
          void fetch(`${API_BASE}/api/auth/logout`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${currentToken}` },
          }).catch(() => {});
        }
        window.localStorage.removeItem(TOKEN_STORAGE_KEY);
        setToken(null);
        setProfile(null);
      }}
    />
  );
}
